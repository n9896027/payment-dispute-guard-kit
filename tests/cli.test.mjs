import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'

const cwd = fileURLToPath(new URL('../', import.meta.url))
function run(script, args = [], exit = 0) {
  const result = spawnSync(process.execPath, [script, ...args], {cwd, encoding:'utf8'})
  assert.equal(result.status, exit, result.stderr + result.stdout.slice(0, 200))
  return result.stdout
}
const cli = (...args) => run('bin/dispute-guard.mjs', args)
test('help and readable receipts', () => {
  assert.match(cli('--help'), /replay/)
  assert.match(cli('verify'), /25\/25/)
  assert.match(cli('replay','01-open'), /HTTP 409 charge_dispute_open/)
  assert.match(cli('bench','--rounds','1'), /102 deliveries/)
})
test('named replay verifies, arbitrary file does not claim a match', () => {
  const named = JSON.parse(cli('replay','01-open','--json'))
  const file = JSON.parse(cli('--json','replay','scenarios/01-open.json'))
  assert.equal(named.verified, true)
  assert.equal(file.verified, false)
  assert.deepEqual(named.trace, file.trace)
})
test('verify and bench counts are positive and exact', () => {
  const report = JSON.parse(cli('verify','--json'))
  assert.equal(report.passed, 25)
  assert.equal(report.rows.length, report.total)
  const bench = JSON.parse(cli('bench','--rounds','2','--json'))
  assert.equal(bench.scenarios, 50)
  assert.equal(bench.events, report.events * 2)
  assert.ok(bench.eventsPerSecond > 0)
})
test('invalid commands and malformed files exit 1 with JSON failure', () => {
  for (const args of [[], ['verify','bad'], ['bench','--rounds','0'], ['bench','--rounds','1e3'],
    ['replay','26-open'], ['replay','missing.json'], ['replay','package.json'], ['verify','--json']]) {
    const data = JSON.parse(run('bin/dispute-guard.mjs', [...args,'--json'], 1))
    assert.equal(data.ok, false)
    assert.ok(data.error)
  }
})
test('all 50 independent negative controls are detected', () => {
  const checks = JSON.parse(run('scripts/negative.mjs'))
  assert.equal(checks.attempted, 50)
  assert.equal(checks.detected, checks.attempted)
  assert.deepEqual(checks.counts, {open_bypass:8, one_cent:34, one_yen:8})
})
test('offline dashboard is an exact build of the verified data', () => {
  run('scripts/build.mjs', ['--check'])
})

test('CLI rejects an actual guard bypass, a one-cent edit and a missing stream', () => {
  const scratch = join(cwd, '.tmp')
  mkdirSync(scratch, {recursive: true})
  const dir = mkdtempSync(join(scratch, 'mutation-'))
  try {
    for (const part of ['lib','bin','scenarios']) cpSync(join(cwd, part), join(dir, part), {recursive:true})
    const cliPath = join(dir, 'bin', 'dispute-guard.mjs')
    const verify = exit => JSON.parse(run(cliPath, ['verify','--json'], exit))
    assert.equal(verify(0).passed, 25)
    const engine = join(dir, 'lib', 'guard.mjs')
    const src = readFileSync(engine, 'utf8')
    const mutant = src.replace("if (s.dispute === 'open')", "if (false)")
    assert.notEqual(mutant, src)
    writeFileSync(engine, mutant)
    assert.match(verify(1).error, /open guard bypass/)
    writeFileSync(engine, src)
    const fixture = join(dir, 'scenarios', '16-balance.json')
    const altered = JSON.parse(readFileSync(fixture, 'utf8'))
    altered.events[1].data.object.amount = '20.01'
    writeFileSync(fixture, JSON.stringify(altered))
    assert.match(verify(1).error, /decision mismatch/)
    rmSync(fixture)
    assert.match(verify(1).error, /unexpected scenario inventory/)
  } finally {
    rmSync(dir, {recursive:true, force:true})
  }
})
