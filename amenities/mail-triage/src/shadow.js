import { randomUUID } from 'node:crypto'
import { localDate } from 'fishball-shared/wall-clock'
import { LIMITS, SETTINGS, TIME, boundedInteger, codedError as error } from './config-values.js'
import { createDelivery, dispatchAt, headOf } from './delivery.js'
import { ownerView } from './store.js'
import { STATE, bodyOf, canSeal, importantDueAt, localDay, nextDigestAt, plan, readVerdict, senderOf, subjectOf } from './plans.js'

const CODE = Object.freeze({ idle: 'idle', ready: 'ready', noIdle: 'no-idle', rate: 'rate-limited', epoch: 'epoch-changed', auth: 'auth', tls: 'tls', busy: 'storage-pressure',
  model: 'model-unavailable', invalid: 'invalid-output', missing: 'body-unavailable', budget: 'budget-exhausted' })
const WATCH_CODES = new Set([CODE.rate, CODE.epoch, CODE.auth, CODE.tls, CODE.busy])
const CONNECTED = new Set([CODE.ready, CODE.noIdle])
// Credential and certificate failures stop reading the Inbox until the owner acts; a rate limit only defers it.
const PAUSE_CODES = new Set([CODE.auth, CODE.tls])
const BACKOFF_CODES = new Set([CODE.rate, ...PAUSE_CODES])
const PROBE_CODES = new Set([CODE.rate, CODE.model, 'unavailable', 'timeout', 'model-failed'])
// DOM abort errors carry a numeric code; only the store's own string codes end a tick.
const storeFailure = cause => typeof cause?.code === 'string' && cause.code.startsWith('store-')
const hint = error => Number.isSafeInteger(error?.retryAfterMs) && error.retryAfterMs > 0 ? error.retryAfterMs : 0
const hold = (row, reason, at, retryAt = null) => Object.assign(row, { state: STATE.held, reason, heldAt: row.heldAt ?? at, retryAt })
const uidRows = (rows, from, to) => {
  if (!Array.isArray(rows)) throw error('invalid-headers')
  const items = new Map()
  for (const row of rows) {
    if (!boundedInteger(row?.uid, 1, LIMITS.uid)) throw error('invalid-headers')
    if (row.uid < from || row.uid > to) continue // Unsolicited out-of-snapshot replies are not discoveries.
    if (!items.has(row.uid)) items.set(row.uid, row)
  }
  return [...items.values()]
}

/** The owner's one switch; nothing saved is Off. */
const on = state => state.ownerSettings?.enabled === true

/** UID discovery, classification, reservation and handoff are independently durable steps. */
export function createShadow({ store, mail, model, wake, now = Date.now, jitter = Math.random }) {
  const controller = new AbortController()
  const lifetime = store.signal ? AbortSignal.any([controller.signal, store.signal]) : controller.signal
  let generation = new AbortController()
  const running = () => on(store.read(ownerView))
  // Mailbox and probe calls keep a fixed deadline; classification is bounded by the owner's model timeout in the model port.
  const cancellable = signal => AbortSignal.any([lifetime, signal])
  const operation = signal => AbortSignal.any([cancellable(signal), AbortSignal.timeout(TIME.operationMs)])
  let run, closing, authenticationPaused = false
  // No polling: the Inbox is read on attachment, when the server announces mail or a connection drops (mailChanged),
  // and at nextPollAt, the reconnect retry after a failure (provider cooldowns outlive restart).
  let nextPollAt = store.read(({ health }) => CONNECTED.has(health.watch) ? null : health.nextPollAt)
  let inboxChanged = nextPollAt === null
  // A pending reconnect backoff wins over an announcement, so a server that drops every pass is not retried at once.
  const watchDue = () => !authenticationPaused && (nextPollAt !== null ? nextPollAt <= now() : inboxChanged)
  const patch = fn => store.change(state => { lifetime.throwIfAborted(); return fn(state) })
  const delivery = createDelivery({ store, wake, patch, now, signal: controller.signal, on })
  // Shutdown and store failures end the tick; a newer settings generation only ends this unit of work.
  function superseded(cause, active) {
    if (controller.signal.aborted || storeFailure(cause)) throw cause
    return active.aborted
  }

  async function watch() {
    // An owner Save (Off included) ends this read: it must not read headers, move the cursor or count a failure.
    const active = generation.signal
    const signal = operation(active)
    // Cleared before reading, so mail announced during this pass is read by the next one.
    inboxChanged = false
    try {
      const { uidValidity, uidNext, push } = await mail.snapshot(signal)
      active.throwIfAborted()
      if (!boundedInteger(uidValidity, 1, LIMITS.uid) || !boundedInteger(uidNext, 1, LIMITS.uid + 1)) throw error('invalid-snapshot')
      const snapshot = store.read(({ cursor, resetWindow }) => ({ cursor, resetWindow }))
      const ceiling = uidNext - 1
      const reset = snapshot.cursor !== null && snapshot.cursor.uidValidity !== uidValidity
      if (snapshot.cursor !== null && !reset && ceiling < snapshot.cursor.uid) throw error('invalid-snapshot')
      const from = reset ? Math.max(1, ceiling - LIMITS.epochResetUids + 1) : (snapshot.cursor?.uid ?? ceiling) + 1
      const to = Math.min(ceiling, from + LIMITS.scope - 1)
      const resetWindow = reset ? ceiling : snapshot.resetWindow
      const fetched = from <= to ? uidRows(await mail.headers({ from, to, uidValidity, signal }), from, to) : []
      const at = now()
      await patch(state => {
        if (!on(state) || active.aborted) return
        const existing = new Set(state.rows.filter(row => row.uidValidity === uidValidity).map(row => row.uid))
        const fresh = fetched.filter(row => !existing.has(row.uid) && (!resetWindow || row.uid > resetWindow || !Number.isFinite(row.receivedAt) || row.receivedAt >= at - TIME.resetOverlapMs))
        if (state.rows.length + fresh.length > LIMITS.rows) throw error(CODE.busy)
        if (reset) for (const row of state.rows) if (row.state === STATE.pending || (row.state === STATE.held && row.retryAt !== null)) hold(row, CODE.epoch, at)
        for (const row of fresh) state.rows.push({ email_id: randomUUID(), uid: row.uid, uidValidity, sender: senderOf(row.sender), subject: subjectOf(row.subject),
          state: STATE.pending, reason: null, discoveredAt: at })
        state.cursor = { uidValidity, uid: to }
        state.resetWindow = resetWindow > to ? resetWindow : null
        // Without IDLE the transport falls back to a slow NOOP check; the status says so.
        Object.assign(state.health, { watch: push === false ? CODE.noIdle : CODE.ready, failures: 0, nextPollAt: null, lastScanAt: at,
          epochChanged: state.health.epochChanged || reset })
      })
      nextPollAt = null
      // More than one page of new UIDs: read the next page at once instead of waiting for another arrival.
      if (to < ceiling) inboxChanged = true
    } catch (cause) {
      if (superseded(cause, active)) return
      const at = now()
      const health = store.read(state => state.health)
      const code = WATCH_CODES.has(cause?.code) ? cause.code : 'unavailable'
      const failures = Math.min(health.failures + 1, Math.ceil(Math.log2(TIME.reconnectMaxMs / TIME.reconnectMs)) + 1)
      const delay = Math.round(Math.min(TIME.reconnectMaxMs, TIME.reconnectMs * (2 ** (failures - 1)) * (1 + Math.max(0, Math.min(1, jitter())) / 4)))
      authenticationPaused = PAUSE_CODES.has(code)
      nextPollAt = authenticationPaused ? null : at + Math.min(Math.max(delay, hint(cause)), Number.MAX_SAFE_INTEGER - at)
      await patch(state => Object.assign(state.health, { watch: code, failures, nextPollAt }))
    }
  }

  async function outcome(row, state, reason, revision, retryMs = null, classified = false) {
    const at = now()
    await patch(draft => {
      const current = draft.rows.find(item => item.email_id === row.email_id)
      if (!current || current.state !== row.state || draft.ownerSettings?.revision !== revision) return
      if (classified) Object.assign(draft.health, { model: 'ready', nextModelAt: null, lastClassificationAt: at })
      if (state === STATE.held) hold(current, reason, at, retryMs === null ? null : at + retryMs)
      else Object.assign(current, { state, reason, ...(state === STATE.eligible ? { eligibleAt: at } : { settledAt: at }) })
    })
  }

  async function classify() {
    const start = store.read()
    const pending = start.rows.filter(r => r.state === STATE.pending)
    const retries = start.rows.filter(r => r.state === STATE.held && r.retryAt !== null && r.retryAt <= now()).sort((a, b) => a.heldAt - b.heldAt)
    const queue = [...pending.slice(0, LIMITS.workPerTick - Number(retries.length > 0)), ...retries.slice(0, LIMITS.workPerTick)].slice(0, LIMITS.workPerTick)
    for (const row of queue) {
      await planDue()
      await delivery.dispatch()
      // One snapshot serves this whole synchronous decision: nothing awaits between its reads.
      const state = store.read()
      if (!on(state)) return
      const active = generation.signal
      const current = state.rows.find(item => item.email_id === row.email_id)
      if (current?.state !== row.state) continue // A due digest may have just consumed this retry.
      const at = now()
      const { health, budget, rules, ownerSettings } = state
      const revision = ownerSettings?.revision
      if (health.nextModelAt !== null && health.nextModelAt > at) { await outcome(row, STATE.held, health.model, revision, TIME.modelProbeMs); continue }
      // Without a zone (it serves only the digest) the daily budget counts UTC days.
      const date = localDay(localDate(at, ownerSettings.timeZone ?? SETTINGS.budgetZone))
      if (budget.date === date && budget.calls >= LIMITS.dailyCalls) { await outcome(row, STATE.held, CODE.budget, revision, TIME.retryHeldMs); continue }
      try {
        if (!await (model.probe ?? model.available)(operation(active))) throw error(CODE.model)
        if (active.aborted) return
      } catch (cause) {
        if (superseded(cause, active)) return
        await holdModel(row, cause, revision)
        continue
      }
      let body
      try { body = await mail.body({ uid: row.uid, uidValidity: row.uidValidity, signal: operation(active) }) }
      catch (cause) {
        if (superseded(cause, active)) return
        const code = cause?.code === CODE.epoch ? CODE.epoch : CODE.missing
        const watchCode = cause?.code
        const paused = PAUSE_CODES.has(watchCode)
        if (BACKOFF_CODES.has(watchCode)) {
          authenticationPaused = paused
          nextPollAt = paused ? null : Math.max(nextPollAt ?? at, at + Math.max(TIME.modelProbeMs, hint(cause)))
          await patch(state => Object.assign(state.health, { watch: watchCode, nextPollAt }))
        }
        await outcome(row, STATE.held, code, revision, code === CODE.epoch ? null : TIME.retryHeldMs)
        if (BACKOFF_CODES.has(watchCode)) break
        continue
      }
      if (active.aborted) return
      if (typeof body?.text !== 'string' || body.text.trim() === '') { await outcome(row, STATE.held, CODE.missing, revision); continue }
      const excerpt = bodyOf(body.text)
      const clipped = body.truncated === true || excerpt !== body.text
      try {
        const reserved = await patch(state => {
          if (active.aborted || state.ownerSettings?.revision !== revision) return false
          state.budget = { date, calls: (state.budget.date === date ? state.budget.calls : 0) + 1 }
          return true
        })
        if (!reserved || active.aborted) return
        const answer = readVerdict(await model.classify({ mail: { sender: row.sender, subject: row.subject, body: excerpt, bodyClipped: clipped, bodyUnavailable: false }, rules, signal: cancellable(active) }))
        if (active.aborted) return
        if (!answer) await outcome(row, STATE.held, CODE.invalid, revision, TIME.retryHeldMs, true)
        else if (answer.verdict === 'wake') await outcome(row, STATE.eligible, answer.reason, revision, null, true)
        else if (answer.verdict === 'ignore' && !clipped) await outcome(row, STATE.routine, answer.reason, revision, null, true)
        else await outcome(row, STATE.held, answer.verdict === 'uncertain' ? answer.reason : 'insufficient_evidence', revision, TIME.retryHeldMs, true)
      } catch (cause) {
        if (superseded(cause, active)) return
        if (PROBE_CODES.has(cause?.code)) await holdModel(row, cause, revision)
        else await outcome(row, STATE.held, CODE.invalid, revision, TIME.retryHeldMs)
      }
    }
  }

  async function holdModel(row, cause, revision) {
    const code = cause?.code === CODE.rate ? CODE.rate : CODE.model
    const wait = Math.max(TIME.modelProbeMs, hint(cause))
    await patch(state => {
      if (state.ownerSettings?.revision === revision) Object.assign(state.health, { model: code, nextModelAt: now() + wait })
    })
    await outcome(row, STATE.held, code, revision, wait)
  }

  function status() {
    const state = store.read()
    const { cursor, health, batches } = state
    const enabled = on(state)
    const counts = Object.fromEntries(Object.values(STATE).map(kind => [kind, 0]))
    for (const row of state.rows) counts[row.state] += 1
    const at = now()
    // Left-over work keeps its own time now that no poll tick picks it up: unread pending rows (while the Inbox
    // can be read) and the earliest held retry.
    const classifiable = !BACKOFF_CODES.has(health.watch)
    const retries = state.rows.filter(row => row.state === STATE.held && row.retryAt !== null).map(row => row.retryAt)
    const timer = enabled && !controller.signal.aborted ? [authenticationPaused ? null : nextPollAt ?? (inboxChanged ? at : null),
      classifiable && counts.pending ? at : null, classifiable && retries.length ? Math.min(...retries) : null,
      nextDigestAt(state, state.ownerSettings, at), canSeal(state) ? importantDueAt(state) : null,
      headOf(state) ? dispatchAt(state) ?? at : null].filter(n => n !== null) : []
    return { enabled, cursor, health, counts, batches, lastDigest: state.lastDigest,
      evictedBatches: state.evictedBatches ?? 0, nextPollAt, nextTickAt: timer.length ? Math.min(...timer) : null }
  }

  const planDue = () => patch(state => { if (on(state)) plan(state, state.ownerSettings, now()) })

  /** The server announced mail or the connection dropped; a reconnect backoff in progress keeps its own retry time. */
  function mailChanged() { if (nextPollAt === null) inboxChanged = true }

  function settingsChanged() {
    delivery.revoke()
    generation.abort()
    generation = new AbortController()
    // Off holds no connection; on again reconnects and catches up from the stored cursor (any Save while on also
    // reads the Inbox once, which is harmless).
    if (running()) return mailChanged()
    mail.disconnect?.()
    // Off holds no connection, so the status must not keep saying Connected.
    void patch(state => { if (!on(state)) state.health.watch = CODE.idle }).catch(() => {})
  }

  async function step() {
    if (!running() || controller.signal.aborted) return status()
    await planDue()
    await delivery.dispatch()
    if (running() && watchDue()) await watch()
    if (running() && !BACKOFF_CODES.has(store.read(state => state.health.watch))) await classify()
    await planDue()
    await delivery.dispatch()
    return status()
  }

  return Object.freeze({
    tick() { return run ??= step().finally(() => { run = undefined }) },
    status, settingsChanged, mailChanged, allowWake: delivery.allow,
    close() {
      controller.abort()
      return closing ??= (async () => { try { await run } catch { /* stopped generation */ } await mail.close?.() })()
    },
  })
}
