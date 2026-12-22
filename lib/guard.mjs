// One synthetic charge, one dispute, ordered by delivery except for dispute revisions.
export const risks = ['open', 'delivery', 'resolution', 'balance', 'currency']
const currencies = new Set(['USD', 'EUR', 'GBP', 'JPY'])

function requireThat(ok, reason) {
  if (!ok) throw new Error(reason)
}

function exact(object, ...keys) {
  requireThat(object && typeof object === 'object' && !Array.isArray(object) &&
    Object.keys(object).length === keys.length && keys.every(k => Object.hasOwn(object, k)),
  'invalid_shape')
}

function identifier(value) {
  requireThat(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value), 'invalid_id')
}

// Never parse a JSON number as money, even if it looks integral.
export function minor(amount, currency) {
  requireThat(currencies.has(currency), 'unsupported_currency')
  const pattern = currency === 'JPY' ? /^(0|[1-9]\d{0,29})$/ : /^(0|[1-9]\d{0,29})\.\d{2}$/
  requireThat(typeof amount === 'string' && pattern.test(amount), 'invalid_precision')
  return BigInt(amount.replace('.', ''))
}

function normalize(provider, envelope) {
  let id, type, body
  switch (provider) {
    case 'Stripe':
      exact(envelope, 'id', 'type', 'data')
      exact(envelope.data, 'object')
      id = envelope.id
      type = envelope.type
      body = envelope.data.object
      break
    case 'Paddle':
      exact(envelope, 'event_id', 'event_type', 'data')
      id = envelope.event_id
      type = envelope.event_type
      body = envelope.data
      break
    case 'Creem':
      exact(envelope, 'id', 'eventType', 'object')
      id = envelope.id
      type = envelope.eventType
      body = envelope.object
      break
    default: throw new Error('unsupported_provider')
  }
  identifier(id)
  const common = ['charge', 'currency']
  switch (type) {
    case 'charge.captured':
      exact(body, ...common, 'amount', 'fee')
      break
    case 'refund.request':
      exact(body, ...common, 'amount', 'refund')
      identifier(body.refund)
      requireThat(typeof body.amount === 'string' && body.amount.length <= 34, 'invalid_amount')
      break
    case 'dispute.open':
    case 'dispute.won':
    case 'dispute.lost':
      exact(body, ...common, 'dispute', 'revision')
      identifier(body.dispute)
      requireThat(Number.isSafeInteger(body.revision) && body.revision > 0, 'invalid_revision')
      break
    default: throw new Error('unknown_event')
  }
  identifier(body.charge)
  requireThat(currencies.has(body.currency), 'unsupported_currency')
  return {id, type, ...body}
}

function snapshot(s) {
  const {gross, fee, refunded, loss, dispute} = s
  const remaining = gross - refunded - loss
  const net = remaining - fee
  requireThat(remaining >= 0n && refunded >= 0n && loss >= 0n &&
    net + fee + refunded + loss === gross, 'ledger_violation')
  return {dispute, gross: String(gross), fee: String(fee), refunded: String(refunded),
    loss: String(loss), net: String(net), manualReview: dispute === 'lost', accountAction: 'none'}
}

function receipt(code, status = 200, amount = null) {
  return {status, code, minor: amount === null ? null : String(amount)}
}

function transition(s, e) {
  if (e.type === 'charge.captured') {
    requireThat(!s.charge, 'second_capture')
    const gross = minor(e.amount, e.currency)
    const fee = minor(e.fee, e.currency)
    requireThat(gross > 0n && fee <= gross, 'invalid_capture')
    Object.assign(s, {gross, fee, charge: e.charge, currency: e.currency})
    return receipt('captured')
  }
  requireThat(s.charge && e.charge === s.charge, 'unmatched_charge')
  if (e.type === 'refund.request') {
    if (e.currency !== s.currency) return receipt('currency_mismatch', 422)
    let amount
    try { amount = minor(e.amount, e.currency) } catch (error) {
      if (error.message !== 'invalid_precision') throw error
      return receipt('invalid_precision', 422)
    }
    if (amount === 0n) return receipt('zero_refund', 422, amount)
    if (s.dispute === 'open') return receipt('charge_dispute_open', 409, amount)
    if (s.dispute === 'lost') return receipt('manual_review', 409, amount)
    if (amount > s.gross - s.refunded) return receipt('exceeds_balance', 409, amount)
    s.refunded += amount
    return receipt('refunded', 200, amount)
  }

  requireThat(e.currency === s.currency, 'dispute_currency_mismatch')
  requireThat(!s.caseId || s.caseId === e.dispute, 'multiple_disputes')
  const next = e.type.slice('dispute.'.length)
  if (s.dispute === 'lost' && next === 'won') return receipt('verdict_conflict', 409)
  // Inconsistent loss after a win must stop the replay before any new refund.
  requireThat(!(s.dispute === 'won' && next === 'lost'), 'conflicting_loss')
  if (e.revision < s.revision) return receipt('stale')
  if (e.revision === s.revision) {
    requireThat(s.dispute === next, 'revision_conflict')
    return receipt('same_revision')
  }
  if (s.dispute === 'lost' || s.dispute === 'won') return receipt('terminal_locked')
  Object.assign(s, {caseId: e.dispute, revision: e.revision, dispute: next})
  if (next === 'lost') s.loss = s.gross - s.refunded
  return receipt(next === 'open' ? 'opened' : next)
}

export function replay(sample) {
  exact(sample, 'id', 'risk', 'title', 'premise', 'provider', 'events')
  const {id, risk, title, premise, provider, events} = sample
  identifier(id)
  requireThat(risks.includes(risk) && [title, premise].every(x =>
    typeof x === 'string' && x.length > 0 && x.length <= 512), 'invalid_metadata')
  requireThat(Array.isArray(events) && events.length >= 1 && events.length <= 1000, 'invalid_stream')
  const state = {revision: 0, dispute: 'none', refunded: 0n, loss: 0n}
  const deliveries = new Map()
  const refunds = new Map()
  const trace = []
  for (const envelope of events) {
    const event = normalize(provider, envelope)
    const {id: eventId, ...payload} = event
    const fingerprint = JSON.stringify(payload, Object.keys(payload).sort())
    const byId = deliveries.get(eventId)
    const byRefund = refunds.get(event.refund)
    const previous = byId ?? byRefund
    let result
    if (previous) {
      requireThat(previous.fingerprint === fingerprint, byId ? 'delivery_conflict' : 'refund_conflict')
      // An active hold takes precedence even on a retry of an earlier credit.
      if (state.dispute === 'open' && previous.result.minor !== null && previous.result.minor !== '0') {
        result = receipt('charge_dispute_open', 409, previous.result.minor)
      } else {
        result = previous.result.status === 200
          ? receipt(byId ? 'duplicate' : 'duplicate_refund', 200, previous.result.minor)
          : previous.result
      }
    } else {
      result = transition(state, event)
    }
    if (!byId) deliveries.set(eventId, {fingerprint, result})
    if (event.refund && !byRefund) refunds.set(event.refund, {fingerprint, result})
    trace.push({event, ...result, state: snapshot(state)})
  }
  return {id, risk, title, premise, provider, currency: state.currency, trace, final: snapshot(state)}
}
