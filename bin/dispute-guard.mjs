#!/usr/bin/env node
import {ids, readJSON, loadCatalog, verifyCatalog, verifyTrace} from '../lib/catalog.mjs'
import {replay} from '../lib/guard.mjs'

const help = `dispute-guard | synthetic refund and dispute simulator

  dispute-guard replay <id|file.json> [--json]
  dispute-guard verify [--json]
  dispute-guard bench [--rounds 100] [--json]

Example: dispute-guard replay 01-open
Named replays check the built-in truth table. A file replay has no oracle.
All ledger values are strings in minor units. HTTP codes are simulated.
A denied request is a trace outcome. Invalid input or a failed check exits 1.`

function main(args) {
  const json = args.includes('--json')
  const argv = args.filter(arg => arg !== '--json')
  const [command, target, count] = argv
  if (args.length - argv.length > 1) throw new Error('duplicate flag')
  if (argv.length === 1 && ['--help', '-h'].includes(command)) {
    return [help, {help}]
  }
  if (command === 'replay' && argv.length === 2) {
    const named = ids.includes(target)
    if (!named && (!target.endsWith('.json') || target.startsWith('-'))) {
      throw new Error('expected a scenario id or a JSON file')
    }
    const item = named ? loadCatalog().find(row => row.sample.id === target) : null
    const run = replay(named ? item.sample : readJSON(target))
    if (item) verifyTrace(run, item.expected)
    const lines = [run.id + ' | ' + run.provider + ' | ' + run.currency + ' | ' +
      (named ? 'verified' : 'unverified file')]
    for (const [index, step] of run.trace.entries()) {
      lines.push([index + 1, step.event.type, 'HTTP', step.status, step.code,
        'amount=' + (step.minor ?? '-'), 'net=' + step.state.net].join(' '))
    }
    lines.push(JSON.stringify(run.final))
    return [lines.join('\n'), {...run, verified: named}]
  }
  if (command === 'verify' && argv.length === 1) {
    const runs = verifyCatalog()
    const events = runs.reduce((n, run) => n + run.trace.length, 0)
    const rows = runs.map(({id, provider, currency, final}) => ({id, provider, currency, ...final}))
    return [runs.length + '/' + ids.length + ' scenarios matched, ' + events + ' deliveries',
      {ok: true, passed: runs.length, total: ids.length, events, rows}]
  }
  if (command === 'bench' && (argv.length === 1 || (argv.length === 3 &&
      target === '--rounds' && /^[1-9]\d{0,3}$/.test(count)))) {
    const rounds = Number(count ?? '100')
    const catalog = loadCatalog()
    verifyCatalog(catalog)
    let events = 0
    const start = process.hrtime.bigint()
    for (let round = 0; round < rounds; round++) {
      for (const row of catalog) events += replay(row.sample).trace.length
    }
    const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6
    const eventsPerSecond = Math.round(events * 1000 / elapsedMs)
    const result = {node: process.version, rounds, scenarios: rounds * catalog.length,
      events, elapsedMs, eventsPerSecond}
    return [events + ' deliveries in ' + elapsedMs.toFixed(2) + ' ms, ' +
      eventsPerSecond + ' events/s (in memory)', result]
  }
  throw new Error('invalid arguments, use --help')
}

const args = process.argv.slice(2)
try {
  const [text, result] = main(args)
  console.log(args.includes('--json') ? JSON.stringify(result, null, 2) : text)
} catch (error) {
  const message = error.code === 'ERR_ASSERTION' ? error.message.split('\n')[0]
    : error instanceof SyntaxError ? 'invalid JSON' : error.code ?? error.message
  if (args.includes('--json')) console.log(JSON.stringify({ok: false, error: message}))
  else console.error('Error: ' + message)
  process.exitCode = 1
}
