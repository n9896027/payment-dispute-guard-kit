import test from 'node:test'
import assert from 'node:assert/strict'
import {loadCatalog, verifyCatalog, verifyTrace} from '../lib/catalog.mjs'
import {minor, replay} from '../lib/guard.mjs'

const catalog = loadCatalog()
for (const {sample, expected} of catalog) {
  test(sample.id + ' | ' + sample.title, () => verifyTrace(replay(sample), expected))
}

const example = () => structuredClone(catalog[0].sample)
function changed(edit) {
  const sample = example()
  edit(sample.events, sample)
  return () => replay(sample)
}

test('catalog must have 25 distinct streams and five per family', () => {
  assert.equal(verifyCatalog().length, 25)
  assert.throws(() => verifyCatalog([]), /incomplete/)
  assert.throws(() => verifyCatalog([...catalog.slice(0, -1), catalog[0]]), /incomplete/)
  for (const risk of new Set(catalog.map(row => row.sample.risk))) {
    assert.equal(catalog.filter(row => row.sample.risk === risk).length, 5)
  }
})

test('accept canonical decimal strings only', () => {
  for (const value of [0, 1.5, undefined, null, {}, [], true, '', ' 1.00', '1.00\n',
    '00.01', '+0.10', '1e2', '-0.01', '0.001', '.01', '0', '9'.repeat(31) + '.00']) {
    assert.throws(() => minor(value, 'USD'), /invalid_precision/)
  }
  assert.throws(() => minor('1.00', 'JPY'), /invalid_precision/)
  assert.throws(() => minor('1.00', 'CAD'), /unsupported_currency/)
  for (const currency of ['GBP','EUR','USD']) assert.equal(minor('0.01', currency), 1n)
  assert.equal(minor('90071992547409.93', 'USD'), 9007199254740993n)
  assert.equal(minor('9007199254740993', 'JPY'), 9007199254740993n)
})

for (const [name, edit, error] of [
  ['foreign currency capture', e => e[0].data.object.currency = 'BTC', /unsupported_currency/],
  ['fee over principal', e => e[0].data.object.fee = '120.01', /invalid_capture/],
  ['free capture', e => e[0].data.object.amount = '0.00', /invalid_capture/],
  ['negative fee', e => e[0].data.object.fee = '-1.00', /invalid_precision/],
  ['numeric refund', e => e[2].data.object.amount = 42, /invalid_amount/],
  ['unknown style', (_, s) => s.provider = 'other', /unsupported_provider/],
  ['extra key', e => e[0].secretField = 1, /invalid_shape/],
  ['bad event', e => e[1].type = 'dispute.closed', /unknown_event/],
  ['empty input', e => e.splice(0), /invalid_stream/],
  ['no capture', e => e.shift(), /unmatched_charge/],
  ['second capture', e => e.push({...e[0], id:'new'}), /second_capture/],
  ['charge mismatch', e => e[2].data.object.charge = 'other', /unmatched_charge/],
  ['dispute currency', e => e[1].data.object.currency = 'JPY', /dispute_currency_mismatch/],
  ['fractional revision', e => e[1].data.object.revision = 1.1, /invalid_revision/],
  ['missing id', e => e[0].id = '', /invalid_id/],
  ['duplicate identity collision', e => e[2].id = e[1].id, /delivery_conflict/],
  ['second case', e => {
    const item = structuredClone(e[1])
    item.data.object.dispute = 'other'
    e.push({...item, id:'new'})
  }, /multiple_disputes/],
  ['contradictory revision', e => e.push({...e[1], id:'new', type:'dispute.won'}), /revision_conflict/],
  ['loss after win', e => {
    e[1].type = 'dispute.won'
    e.push({...e[1], id:'new', type:'dispute.lost'})
  }, /conflicting_loss/],
  ['logical refund collision', e => {
    const item = structuredClone(e[2])
    item.data.object.amount = '42.01'
    e.push({...item, id:'new'})
  }, /refund_conflict/]
]) test('stop on ' + name, () => assert.throws(changed(edit), error))

test('same revision, reordered fields and blocked intent survive retries after win', () => {
  const result = changed(e => {
    const won = structuredClone(e[1])
    won.data.object.revision = 2
    e.push({...e[1], id:'again'}, {...won, id:'close', type:'dispute.won'},
      {...e[2], id:'resend'}, {...e[2], data:{object:Object.fromEntries(
        Object.entries(e[2].data.object).reverse())}})
  })()
  assert.deepEqual(result.trace.slice(3).map(x => x.code),
    ['same_revision','won','charge_dispute_open','charge_dispute_open'])
  assert.equal(result.final.refunded, '0')
})

test('zero, negative, then valid refund preserve atomicity', () => {
  const result = changed(e => {
    e.splice(1, 1)
    for (const [i, amount] of ['0.00','-2.00','1.00'].entries()) {
      const item = structuredClone(e[1])
      Object.assign(item.data.object, {amount, refund:'r' + i})
      e.push({...item, id:'a' + i})
    }
  })()
  assert.deepEqual(result.trace.slice(-3).map(x => x.code), ['zero_refund','invalid_precision','refunded'])
  assert.equal(result.final.refunded, '4300')
})

test('detect a hidden intermediate debit even with a correct final receipt', () => {
  const run = replay(example())
  run.trace[1].state.net = '11639'
  assert.throws(() => verifyTrace(run, catalog[0].expected), /balance or policy/)
})

test('every ordering of opening, closing, refund and duplicate is monotone', () => {
  function* permutations(events) {
    if (!events.length) yield []
    for (const [i, event] of events.entries()) {
      for (const rest of permutations(events.filter((_, j) => i !== j))) yield [event, ...rest]
    }
  }
  const sample = example()
  const [capture, open, refund] = sample.events
  let total = 0
  for (const verdict of ['won', 'lost']) {
    const end = structuredClone(open)
    end.id = 'end'
    end.type = 'dispute.' + verdict
    end.data.object.revision = 2
    for (const order of permutations([open, end, refund, refund])) {
      const run = replay({...sample, events:[capture, ...order]})
      assert.equal(run.final.dispute, verdict)
      assert.equal(run.final.manualReview, verdict === 'lost')
      assert.equal(run.final.accountAction, 'none')
      const first = order.indexOf(refund)
      const blocked = order.indexOf(end) < first ? verdict === 'lost' : order.indexOf(open) < first
      assert.equal(run.final.refunded, blocked ? '0' : '4200')
      total++
    }
  }
  assert.equal(total, 48)
})

test('an open dispute takes priority over replay of a previously successful credit', () => {
  const result = changed(e => {
    const [capture, open, refund] = e
    e.splice(0, 3, capture, refund, open, refund, {...refund, id:'again'})
  })()
  for (const step of result.trace.slice(3)) {
    assert.equal(step.status, 409)
    assert.equal(step.code, 'charge_dispute_open')
  }
  assert.equal(result.final.refunded, '4200')
})
