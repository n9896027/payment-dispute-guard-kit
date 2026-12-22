import assert from 'node:assert/strict'
import {loadCatalog, verifyTrace} from '../lib/catalog.mjs'
import {replay} from '../lib/guard.mjs'

const tests = []
function challenge(kind, id, step, check, match) {
  assert.throws(check, match, id + ': negative control was not detected')
  tests.push({kind, id, step: step + 1})
}

for (const {sample, expected} of loadCatalog()) {
  const run = replay(sample)
  verifyTrace(run, expected)
  for (const [i, [, code, amount]] of expected.deliveries.entries()) {
    if (code === 'charge_dispute_open') {
      const fake = structuredClone(run)
      Object.assign(fake.trace[i], {status: 200, code: 'refunded'})
      challenge('open_bypass', sample.id, i, () => verifyTrace(fake, expected), /open guard bypass/)
    }
    if (amount === null) continue
    const copy = structuredClone(sample)
    const raw = copy.events[i]
    const body = raw.object ?? raw.data.object ?? raw.data
    const increased = BigInt(amount) + 1n
    body.amount = expected.currency === 'JPY' ? String(increased)
      : String(increased / 100n) + '.' + String(increased % 100n).padStart(2, '0')
    challenge(expected.currency === 'JPY' ? 'one_yen' : 'one_cent', sample.id, i,
      () => verifyTrace(replay(copy), expected), /decision mismatch|delivery_conflict|refund_conflict/)
  }
}
const counts = Object.fromEntries(['open_bypass', 'one_cent', 'one_yen'].map(kind =>
  [kind, tests.filter(t => t.kind === kind).length]))
assert.ok(counts.open_bypass >= 5 && counts.one_cent >= 10 && counts.one_yen >= 1)
console.log(JSON.stringify({detected: tests.length, attempted: tests.length, counts, tests}, null, 2))
