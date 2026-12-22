// Optional acceptance harness. Playwright and Chromium must already be present.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {createServer} from 'node:http'
import {connect} from 'node:net'
import {once} from 'node:events'
import {mkdirSync, readFileSync, writeFileSync, rmSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {verifyCatalog} from '../lib/catalog.mjs'

import {inflateSync} from 'node:zlib'

// Chromium emits 8-bit, non-interlaced RGB or RGBA screenshots.
function pixels(png, width, height) {
  assert.equal(png.readUInt32BE(16), width)
  assert.equal(png.readUInt32BE(20), height)
  assert.equal(png[24], 8)
  assert.equal(png[28], 0)
  const stride = {2:3, 6:4}[png[25]]
  assert.ok(stride)
  const chunks = []
  for (let i = 8; i < png.length;) {
    const size = png.readUInt32BE(i)
    if (png.toString('ascii', i+4, i+8) === 'IDAT') chunks.push(png.subarray(i+8, i+8+size))
    i += 12 + size
  }
  const data = inflateSync(Buffer.concat(chunks))
  const row = width * stride
  assert.equal(data.length, (row + 1) * height)
  let purple = 0, dark = 0
  for (let y = 0; y < height; y++) {
    const start = (row + 1) * y + 1
    const filter = data[start-1]
    assert.ok(filter <= 4)
    for (let i = start; i < start + row; i++) {
      const a = i >= start + stride ? data[i-stride] : 0
      const b = y ? data[i-row-1] : 0
      const c = y && i >= start + stride ? data[i-row-1-stride] : 0
      const pa = Math.abs(b-c), pb = Math.abs(a-c), pc = Math.abs(a+b-2*c)
      const pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      data[i] += [0,a,b,(a+b)>>1,pred][filter]
    }
    for (let i = start; i < start + row; i += stride) {
      const r = data[i], g = data[i+1], b = data[i+2]
      if (r-g >= 12 && b-g >= 12 && Math.max(r,b) >= 48) purple++
      if (Math.max(r,g,b) < 120) dark++
    }
  }
  return {purple,dark}
}

const {chromium} = createRequire(import.meta.url)('playwright')
const name = 'dispute-guard-offline'
mkdirSync('.tmp', {recursive:true})
const session = resolve('.tmp', name)
mkdirSync(session) // Do not interfere with an existing session.
process.env.TMPDIR = process.env.TEMP = process.env.TMP = session
const source = resolve('dist/dashboard.html')
const html = readFileSync(source, 'utf8')
const runs = verifyCatalog()
const report = {name, headless:true, views:[], external:[], errors:[]}
const server = createServer((req, res) => {
  if (req.url !== '/') { res.writeHead(204); res.end(); return }
  res.writeHead(200, {'content-type':'text/html; charset=utf-8'})
  res.end(html)
})
let browser, context, port
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  port = server.address().port
  const origin = 'http://127.0.0.1:' + port
  browser = await chromium.launch({headless:true, args:[
    '--disable-background-networking', '--disable-component-update',
    ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])
  ], env:{...process.env, HOME:session, XDG_CACHE_HOME:session, XDG_CONFIG_HOME:session}})
  report.chromium = browser.version()
  context = await browser.newContext({serviceWorkers:'block', deviceScaleFactor:1})
  const url = pathToFileURL(source).href
  await context.route('**/*', route => {
    const target = route.request().url()
    if (target === url || target === origin + '/') return route.continue()
    report.external.push(target)
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  page.on('console', message => {
    if (message.type() === 'error') report.errors.push(message.text())
  })
  page.on('pageerror', error => report.errors.push(error.message))
  await page.goto(origin)
  assert.equal(await page.textContent('#score'), '25/25 verified')
  await context.setOffline(true)
  for (const [width, height] of [[375,812],[1440,900]]) {
    await page.setViewportSize({width, height})
    await page.goto(url)
    const names = await page.locator('[id]').evaluateAll(elements => elements.map(el => el.id))
    assert.equal(new Set(names).size, names.length, 'duplicate DOM id')
    const mobile = width < 910
    const view = {width, height, cases:0, filters:0, steps:0, overflow:0,
      minTarget:Infinity, han:0, clipped:0, snapshots:[]}
    report.views.push(view)
    async function measure() {
      const metric = await page.evaluate(() => {
        const targets = [...document.querySelectorAll('select,button,summary')]
          .filter(el => el.getClientRects().length)
        return {
          overflow:document.documentElement.scrollWidth - innerWidth,
          minTarget:Math.min(...targets.map(el => Math.min(el.offsetWidth,el.offsetHeight))),
          han:(document.body.textContent.match(/\p{Script=Han}/gu) ?? []).length,
          clipped:targets.filter(el => el.scrollWidth > el.clientWidth + 1).length
        }
      })
      for (const key of ['overflow','han','clipped']) view[key] = Math.max(view[key], metric[key])
      view.minTarget = Math.min(view.minTarget, metric.minTarget)
    }
    async function snap(suffix) {
      const file = 'evidence/' + width + '-' + suffix + '.png'
      await page.screenshot({path:file, animations:'disabled'})
      const stats = pixels(readFileSync(file), width, height)
      assert.equal(stats.purple, 0)
      assert.ok(stats.dark > 1000)
      view.snapshots.push({file,...stats})
    }
    async function browse() {
      if (mobile && !await page.isVisible('#library')) await page.click('#browse')
    }
    assert.equal(await page.textContent('#code'), 'charge_dispute_open')
    assert.equal(await page.textContent('#status'), 'HTTP 409')
    await measure()
    await snap('hold')
    await page.click('#prev')
    assert.equal(await page.textContent('#code'), 'opened')
    await page.click('#next')
    await page.click('#play')
    assert.equal(await page.textContent('#code'), 'captured')
    await page.waitForFunction(() => document.querySelector('#code').textContent === 'charge_dispute_open')
    await page.click('summary')
    assert.equal(JSON.parse(await page.innerText('#payload')).minor, '4200')
    await measure()
    await page.click('summary')
    await browse()
    await measure()
    await page.click('#sort')
    assert.equal(await page.locator('.case').first().getAttribute('data-id'), '25-currency')
    await page.click('#sort')
    for (const risk of ['open','delivery','resolution','balance','currency']) {
      await page.selectOption('#risk', risk)
      for (const style of ['Stripe','Paddle','Creem']) {
        await page.selectOption('#style', style)
        const matches = runs.filter(x => x.provider === style && x.risk === risk)
        assert.deepEqual(await page.locator('.case').evaluateAll(nodes => nodes.map(n => n.dataset.id)),
          matches.map(x => x.id))
        await measure()
        view.filters++
      }
    }
    await page.selectOption('#risk', '')
    await page.selectOption('#style', '')
    for (const run of runs) {
      await browse()
      await page.click('[data-id="' + run.id + '"]')
      assert.equal(await page.textContent('#title'), run.title)
      if (run.id === '12-resolution') {
        assert.ok(await page.isVisible('#review'))
        await page.evaluate(() => scrollTo(0,0))
        await snap('review')
      }
      for (const [index, step] of run.trace.entries()) {
        await page.locator('.step').nth(index).click()
        assert.equal(await page.textContent('#code'), step.code)
        assert.deepEqual(JSON.parse(await page.textContent('#payload')), step)
        const net = await page.locator('dd').last().textContent()
        assert.equal(BigInt(net.replace(/[,.]/g, '').replace('−', '-')), BigInt(step.state.net))
        await measure()
        view.steps++
      }
      view.cases++
    }
    assert.equal(view.overflow, 0)
    assert.equal(view.clipped, 0)
    assert.equal(view.han, 0)
    assert.ok(view.minTarget >= 44)
  }
  assert.deepEqual(report.external, [])
  assert.deepEqual(report.errors, [])
} finally {
  try {
    try { await context?.close() } finally { await browser?.close() }
    report.browserClosed = !!browser && !browser.isConnected()
  } finally {
    if (server.listening) {
      await new Promise(resolveClose => server.close(resolveClose))
      report.portAfterClose = await new Promise(resolveCheck => {
        const socket = connect(port, '127.0.0.1')
        socket.once('connect', () => { socket.destroy(); resolveCheck('OPEN') })
        socket.once('error', err => resolveCheck(err.code))
      })
    }
    rmSync(session, {recursive:true, force:true})
    console.log(JSON.stringify(report, null, 2))
    assert.equal(report.portAfterClose, 'ECONNREFUSED')
  }
}
assert.equal(report.browserClosed, true)
writeFileSync('evidence/browser.json', JSON.stringify(report, null, 2) + '\n')
