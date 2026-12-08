import { randomUUID } from 'node:crypto'
import { LIMITS, TIME, boundedInteger, codedError as error, limitOf } from './config-values.js'
import { createDelivery, headOf } from './delivery.js'
import { ownerView } from './store.js'
import { STATE, budgetDay, callsToday, canSeal, importantDueAt, isRetry, nextDigestAt, plan, readVerdict, senderOf, subjectOf } from './plans.js'

const CODE = Object.freeze({ idle: 'idle', ready: 'ready', noIdle: 'no-idle', rate: 'rate-limited', epoch: 'epoch-changed', auth: 'auth', tls: 'tls', busy: 'storage-pressure',
  model: 'model-unavailable', invalid: 'invalid-output', missing: 'body-unavailable', budget: 'budget-exhausted',
  // The model port's refusal of `ignore` for a body it clipped (src/model.js CODE.clipped).
  clipped: 'body-clipped', insufficient: 'insufficient_evidence' })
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
export function createShadow({ config, store, mail, model, wake, now = Date.now, jitter = Math.random }) {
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

  /**
   * `classified`: the model answered (health turns ready). `billed`: the hold follows a billed request that the model
   * answered or answered invalidly; past heldRetries such a row is parked (retryAt null), so no further request is made
   * and only the digest or a piggyback slot takes it.
   */
  async function outcome(row, state, reason, revision, retryMs = null, { classified = false, billed = false } = {}) {
    const at = now()
    await patch(draft => {
      const current = draft.rows.find(item => item.email_id === row.email_id)
      if (!current || current.state !== row.state || draft.ownerSettings?.revision !== revision) return
      if (classified) Object.assign(draft.health, { model: 'ready', nextModelAt: null, lastClassificationAt: at })
      const parked = billed && (current.calls ?? 0) > limitOf(config, 'heldRetries')
      if (state === STATE.held) hold(current, reason, at, retryMs === null || parked ? null : at + retryMs)
      else Object.assign(current, { state, reason, ...(state === STATE.eligible ? { eligibleAt: at } : { settledAt: at }) })
    })
  }

  // Only the rows this tick may work on are copied, not the journal.
  const queueOf = at => store.read(({ rows }) => {
    const pending = rows.filter(r => r.state === STATE.pending)
    const retries = rows.filter(r => r.state === STATE.held && r.retryAt !== null && r.retryAt <= at).sort((a, b) => a.heldAt - b.heldAt)
    return [...pending.slice(0, LIMITS.workPerTick - Number(retries.length > 0)), ...retries.slice(0, LIMITS.workPerTick)].slice(0, LIMITS.workPerTick)
  })
  // Everything one row's decision reads: the row itself and the small top-level records, never the other rows.
  const rowView = id => ({ rows, health, budget, rules, ownerSettings }) =>
    ({ current: rows.find(item => item.email_id === id), health, budget, rules, ownerSettings })

  async function classify() {
    for (const row of queueOf(now())) {
      await planDue()
      await delivery.dispatch()
      // One snapshot serves this whole synchronous decision: nothing awaits between its reads.
      const state = store.read(rowView(row.email_id))
      if (!on(state)) return
      const active = generation.signal
      const { current } = state
      if (current?.state !== row.state) continue // A due digest may have just consumed this retry.
      const at = now()
      const { health, budget, rules, ownerSettings } = state
      const revision = ownerSettings?.revision
      if (health.nextModelAt !== null && health.nextModelAt > at) { await outcome(row, STATE.held, health.model, revision, TIME.modelProbeMs); continue }
      const date = budgetDay(ownerSettings, at)
      const retry = isRetry(current)
      if (callsToday(budget, date, retry) >= limitOf(config, retry ? 'dailyRetryCalls' : 'dailyCalls')) {
        // A spent retry budget only defers the retry: the row keeps the reason it is held for.
        await outcome(row, STATE.held, retry ? current.reason : CODE.budget, revision, TIME.retryHeldMs)
        continue
      }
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
      // The transport reads at most what the token budget can carry; the model port clips by tokens and refuses
      // `ignore` for any clipped body, as this check does for one the transport already clipped.
      const clipped = body.truncated === true
      try {
        const reserved = await patch(draft => {
          const target = draft.rows.find(item => item.email_id === row.email_id)
          if (active.aborted || draft.ownerSettings?.revision !== revision) return false
          // A digest consumed the row meanwhile: nothing to bill, the next row goes on.
          if (target?.state !== row.state) return null
          const today = draft.budget.date === date
          draft.budget = { date, calls: today ? draft.budget.calls : 0, retryCalls: today ? draft.budget.retryCalls ?? 0 : 0 }
          draft.budget[retry ? 'retryCalls' : 'calls'] += 1
          target.calls = (target.calls ?? 0) + 1
          return true
        })
        if (reserved === null) continue
        if (!reserved || active.aborted) return
        const answer = readVerdict(await model.classify({ mail: { sender: row.sender, subject: row.subject, body: body.text, bodyClipped: clipped, bodyUnavailable: false }, rules, signal: cancellable(active) }))
        if (active.aborted) return
        const answered = { classified: true, billed: true }
        if (!answer) await outcome(row, STATE.held, CODE.invalid, revision, TIME.retryHeldMs, answered)
        else if (answer.verdict === 'wake') await outcome(row, STATE.eligible, answer.reason, revision, null, answered)
        else if (answer.verdict === 'ignore' && !clipped) await outcome(row, STATE.routine, answer.reason, revision, null, answered)
        else await outcome(row, STATE.held, answer.verdict === 'uncertain' ? answer.reason : CODE.insufficient, revision, TIME.retryHeldMs, answered)
      } catch (cause) {
        if (superseded(cause, active)) return
        if (PROBE_CODES.has(cause?.code)) await holdModel(row, cause, revision)
        // `ignore` on a body only the port clipped: held for lack of evidence, as for a body the transport clipped.
        else if (cause?.code === CODE.clipped) await outcome(row, STATE.held, CODE.insufficient, revision, TIME.retryHeldMs, { classified: true, billed: true })
        // An invalid answer (the port's own refusal included) was billed like any other.
        else await outcome(row, STATE.held, CODE.invalid, revision, TIME.retryHeldMs, { billed: true })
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

  /**
   * The watcher's own status: counts and the next timer, computed inside one projection so no row or batch text is
   * copied. `batches` lists each retained batch's id, kind, time, delivery and entry count.
   */
  function status() {
    const at = now()
    const view = store.read(state => {
      const counts = Object.fromEntries(Object.values(STATE).map(kind => [kind, 0]))
      let nextRetryAt = null
      for (const row of state.rows) {
        counts[row.state] += 1
        if (row.state === STATE.held && row.retryAt !== null && (nextRetryAt === null || row.retryAt < nextRetryAt)) nextRetryAt = row.retryAt
      }
      const enabled = on(state)
      // Timers are read only while the switch is on, as before: a never-configured row has no saved settings, and
      // so no digest time.
      return { enabled, cursor: state.cursor, health: state.health, counts, nextRetryAt,
        batches: state.batches.map(({ id, kind, at: sealedAt, delivery: handoff, entries }) => ({ id, kind, at: sealedAt, delivery: handoff, count: entries.length })),
        lastDigest: state.lastDigest, evictedBatches: state.evictedBatches ?? 0,
        digestAt: enabled ? nextDigestAt(state, state.ownerSettings, at) : null,
        importantAt: enabled && canSeal(state) ? importantDueAt(state) : null,
        handoffAt: enabled && headOf(state) ? delivery.dueAt(state, at) : null }
    })
    const { enabled, cursor, health, counts, batches, nextRetryAt } = view
    // Left-over work keeps its own time now that no poll tick picks it up: unread pending rows (while the Inbox
    // can be read) and the earliest held retry.
    const classifiable = !BACKOFF_CODES.has(health.watch)
    const timer = enabled && !controller.signal.aborted ? [authenticationPaused ? null : nextPollAt ?? (inboxChanged ? at : null),
      classifiable && counts.pending ? at : null, classifiable ? nextRetryAt : null,
      view.digestAt, view.importantAt, view.handoffAt].filter(n => n !== null) : []
    return { enabled, cursor, health, counts, batches, lastDigest: view.lastDigest,
      evictedBatches: view.evictedBatches, nextPollAt, nextTickAt: timer.length ? Math.min(...timer) : null }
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
