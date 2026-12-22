import {readFileSync, readdirSync, statSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {deepStrictEqual, equal, ok} from 'node:assert/strict'
import {replay, risks} from './guard.mjs'

const directory = fileURLToPath(new URL('../scenarios/', import.meta.url))
export const ids = Array.from({length: 25}, (_, i) =>
  String(i + 1).padStart(2, '0') + '-' + risks[Math.floor(i / 5)])

export function readJSON(path) {
  const info = statSync(path)
  ok(info.isFile() && info.size <= 1024 * 1024, 'expected a regular file up to 1 MiB')
  return JSON.parse(readFileSync(path, 'utf8'))
}

export function loadCatalog(dir = directory) {
  const files = readdirSync(dir).filter(file => file.endsWith('.json')).sort()
  deepStrictEqual(files, [...ids.map(id => id + '.json'), 'truth.json'], 'unexpected scenario inventory')
  const truth = readJSON(join(dir, 'truth.json'))
  deepStrictEqual(Object.keys(truth).sort(), ids, 'truth inventory mismatch')
  return ids.map(id => {
    const sample = readJSON(join(dir, id + '.json'))
    equal(sample.id, id, 'scenario id mismatch')
    equal(sample.risk, id.split('-')[1], id + ': wrong group')
    return {sample, expected: truth[id]}
  })
}

// Independent check: reconstruct balances from expected decisions, never from engine deltas.
export function verifyTrace(run, expected) {
  const {provider, currency, deliveries, final} = expected
  equal(run.provider, provider, run.id + ': provider mismatch')
  equal(run.currency, currency, run.id + ': currency mismatch')
  equal(run.trace.length, deliveries.length, run.id + ': event count mismatch')
  let refunded = 0n
  let loss = 0n
  let dispute = 'none'
  const gross = BigInt(final.gross)
  const fee = BigInt(final.fee)
  for (const [i, step] of run.trace.entries()) {
    const label = run.id + ' delivery ' + (i + 1)
    const {status, code, minor, event, state} = step
    if (dispute === 'open' && event.type === 'refund.request' && minor !== null && BigInt(minor) > 0n) {
      deepStrictEqual([status, code], [409, 'charge_dispute_open'], label + ': open guard bypass')
    }
    deepStrictEqual([status, code, minor], deliveries[i], label + ': decision mismatch')
    const [, decision, amount] = deliveries[i]
    if (decision === 'refunded') refunded += BigInt(amount)
    if (decision === 'opened') dispute = 'open'
    if (decision === 'won') dispute = 'won'
    if (decision === 'lost') {
      dispute = 'lost'
      loss = gross - refunded
    }
    deepStrictEqual(state, {gross: final.gross, fee: final.fee, refunded: String(refunded),
      loss: String(loss), net: String(gross - fee - refunded - loss), dispute,
      manualReview: dispute === 'lost', accountAction: 'none'}, label + ': balance or policy mismatch')
  }
  deepStrictEqual(run.final, final, run.id + ': final mismatch')
}

export function verifyCatalog(catalog = loadCatalog()) {
  deepStrictEqual(catalog.map(({sample}) => sample.id), ids, 'incomplete catalog')
  return catalog.map(({sample, expected}) => {
    const run = replay(sample)
    verifyTrace(run, expected)
    return run
  })
}
