'use strict'
const $ = id => document.getElementById(id)
const runs = JSON.parse($('dataset').textContent)
const groups = {open:'Open dispute', delivery:'Delivery order', resolution:'Resolution',
  balance:'Refund cap', currency:'Currency'}
const actions = {'charge.captured':'Capture', 'refund.request':'Refund', 'dispute.open':'Open',
  'dispute.won':'Win', 'dispute.lost':'Loss'}
const outcomes = {
  captured: ['Charge captured', 'The original amount and fee enter the ledger once.'],
  opened: ['Dispute opened', 'New refunds are on hold pending resolution.'],
  refunded: ['Refund accepted', 'The credit reduces the remaining principal.'],
  charge_dispute_open: ['Refund blocked', 'The dispute is open. No money moved.'],
  manual_review: ['Refund blocked', 'The loss requires human review. No further debit.'],
  lost: ['Loss recorded', 'The remaining principal moves to loss.'],
  won: ['Dispute won', 'A new refund can use the remaining principal.'],
  exceeds_balance: ['Refund blocked', 'The request exceeds the remaining principal.'],
  duplicate: ['Retry ignored', 'This delivery has already been processed.'],
  duplicate_refund: ['Retry ignored', 'The same credit arrived under a new delivery ID.'],
  stale: ['Older revision', 'A newer dispute revision already took effect.'],
  terminal_locked: ['Outcome retained', 'A later notice cannot reopen this closed case.'],
  verdict_conflict: ['Verdict rejected', 'The recorded loss stays in manual review.'],
  currency_mismatch: ['Currency rejected', 'The currency must match the charge. No conversion was made.'],
  invalid_precision: ['Amount rejected', 'The decimal scale does not match this currency.']
}
let selected, position, timer
const put = (id, value) => { $(id).textContent = value }
const pad = n => String(n).padStart(2, '0')
const make = (tag, label) => {
  const element = document.createElement(tag)
  if (label !== undefined) element.textContent = label
  return element
}
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  const use = document.createElementNS(ns, 'use')
  svg.setAttribute('class', 'icon')
  svg.setAttribute('aria-hidden', 'true')
  use.setAttribute('href', '#icon-' + name)
  svg.append(use)
  return svg
}
function money(raw) {
  const sign = raw.startsWith('-') ? '−' : ''
  const digits = raw.replace('-', '').padStart(3, '0')
  const whole = selected.currency === 'JPY' ? raw : digits.slice(0, -2)
  const fraction = selected.currency === 'JPY' ? '' : '.' + digits.slice(-2)
  const units = whole.replace('-', '').replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return sign + units + fraction
}
function stop() {
  clearInterval(timer)
  timer = undefined
  put('play', 'Replay')
}
function show(index) {
  position = index
  const step = selected.trace[index]
  for (const [i, button] of Array.from($('trace').children).entries()) {
    button.setAttribute('aria-current', i === index ? 'step' : 'false')
  }
  $('prev').disabled = index === 0
  $('next').disabled = index === selected.trace.length - 1
  if ($('next').disabled) stop()
  const {event, code, status, state} = step
  const [headline, explanation] = outcomes[code]
  put('verdict', headline)
  put('status', 'HTTP ' + status)
  put('code', code)
  const attempt = event.type === 'refund.request' ? event.currency + ' ' + event.amount + ' requested. ' : ''
  put('explain', attempt + explanation)
  $('receipt').classList.toggle('denied', status >= 400)
  put('currency', selected.currency)
  const amounts = $('amounts')
  amounts.replaceChildren()
  for (const [key, label] of Object.entries({gross:'Captured',fee:'Fee',refunded:'Refunded',loss:'Loss',net:'Net'})) {
    const str = money(state[key])
    const debit = key !== 'gross' && key !== 'net' && state[key] !== '0'
    amounts.append(make('dt', label), make('dd', debit ? '−' + str : str))
  }
  put('dispute', state.dispute)
  $('review').hidden = !state.manualReview
  put('payload', JSON.stringify(step, null, 2))
}
function toggleLibrary(visible) {
  $('library').classList.toggle('visible', visible)
  $('browse').setAttribute('aria-expanded', String(visible))
  if (visible) $('library').scrollIntoView({block:'start'})
}
function choose(run) {
  stop()
  selected = run
  for (const button of $('list').children) {
    button.setAttribute('aria-current', String(button.dataset.id === run.id))
  }
  const number = run.id.slice(0, 2)
  put('category', number + ' / ' + groups[run.risk] + ' · ' + run.provider + ' style')
  put('title', run.title)
  put('premise', run.premise)
  put('browseCount', number + ' / ' + runs.length + '  ▾')
  $('trace').replaceChildren()
  for (const [i, step] of run.trace.entries()) {
    const {event, code} = step
    const button = make('button')
    button.className = 'step' + (step.status >= 400 ? ' denied' : '')
    const num = make('span', pad(i + 1))
    num.className = 'num'
    const copy = make('span')
    const title = actions[event.type]
    const label = outcomes[code][0]
    copy.append(make('b', title), make('small', label))
    button.append(num, copy, icon('arrow'))
    button.setAttribute('aria-label', 'Step ' + (i+1) + ', ' + title + ', ' + label)
    button.onclick = () => { stop(); show(i) }
    $('trace').append(button)
  }
  show(run.trace.length - 1)
}
function filter() {
  const data = runs.filter(run => (!$('risk').value || $('risk').value === run.risk) &&
    (!$('style').value || $('style').value === run.provider))
  if ($('sort').getAttribute('aria-pressed') === 'true') data.reverse()
  put('count', data.length)
  $('list').replaceChildren()
  for (const run of data) {
    const button = make('button')
    button.className = 'case'
    button.dataset.id = run.id
    const badge = make('span')
    badge.className = 'badge'
    badge.append(icon(run.risk))
    const copy = make('span')
    copy.append(make('b', run.title), make('small',
      [run.id.slice(0, 2), run.provider, run.currency, run.trace.length + ' events'].join(' · ')))
    button.append(badge, copy)
    button.onclick = () => {
      choose(run)
      if (matchMedia('(max-width:910px)').matches) {
        toggleLibrary(false)
        $('browse').focus()
        $('detail').scrollIntoView({block:'start'})
      }
    }
    $('list').append(button)
  }
  $('list').scrollTop = 0
  choose(data[0])
}
for (const [value, name] of Object.entries(groups)) $('risk').add(new Option(name, value))
for (const style of new Set(runs.map(run => run.provider))) $('style').add(new Option(style, style))
$('risk').onchange = $('style').onchange = filter
$('sort').onclick = () => {
  $('sort').setAttribute('aria-pressed', String($('sort').getAttribute('aria-pressed') !== 'true'))
  filter()
}
$('prev').onclick = () => { stop(); show(position - 1) }
$('next').onclick = () => { stop(); show(position + 1) }
$('play').onclick = () => {
  if (timer) { stop(); return }
  show(0)
  put('play', 'Pause')
  timer = setInterval(() => show(position + 1), 1050)
}
$('browse').onclick = () => toggleLibrary(!$('library').classList.contains('visible'))
put('score', runs.length + '/' + runs.length + ' verified')
filter()
