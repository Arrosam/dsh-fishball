import { randomUUID } from 'node:crypto'
import { localDate } from 'fishball-shared/wall-clock'
import { LIMITS, MODE, TIME, boundedInteger, codedError as error, isDue as due } from './config-values.js'
import { createLiveDelivery, dispatchAt, headOf } from './delivery.js'
import { ownerView, unsettled } from './store.js'
import { STATE, bodyOf, importantDueAt, localDay, nextDigestAt, plan, planClock, readVerdict, senderOf, subjectOf } from './plans.js'

const CODE = Object.freeze({ rate: 'rate-limited', epoch: 'epoch-changed', auth: 'auth', tls: 'tls', busy: 'storage-pressure',
  model: 'model-unavailable', privacy: 'privacy-denied', unverified: 'route-unverified', invalid: 'invalid-output', missing: 'body-unavailable', budget: 'budget-exhausted' })
const WATCH_CODES = new Set([CODE.rate, CODE.epoch, CODE.auth, CODE.tls, CODE.busy])
// Credential and certificate failures stop polling until the owner acts; a rate limit only defers it.
const PAUSE_CODES = new Set([CODE.auth, CODE.tls])
const BACKOFF_CODES = new Set([CODE.rate, ...PAUSE_CODES])
const PROBE_CODES = new Set([CODE.rate, CODE.privacy, CODE.unverified, CODE.model, 'unavailable', 'timeout', 'model-failed'])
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

/** UID discovery, classification, reservation and handoff are independently durable steps. */
export function createShadow({ config, store, mail, model, wake, now = Date.now, jitter = Math.random }) {
  const controller = new AbortController()
  const lifetime = store.signal ? AbortSignal.any([controller.signal, store.signal]) : controller.signal
  let generation = new AbortController()
  function effective(state) {
    const saved = state.ownerSettings
    if (!saved || config.mode === MODE.off) return { ...config, mode: config.mode === MODE.off ? MODE.off : MODE.shadow }
    const mode = saved.mode === MODE.live && (!saved.route || !saved.excerptConsent || !saved.wakeConsent || !wake) ? MODE.shadow : saved.mode
    return { ...saved, mode }
  }
  const runtime = () => effective(store.read(ownerView))
  const operation = signal => AbortSignal.any([lifetime, signal, AbortSignal.timeout(TIME.operationMs)])
  let run, closing, authenticationPaused = false
  let interval = runtime().pollIntervalSeconds
  // Healthy cadence is recalculated on attachment; provider cooldowns outlive restart and interval edits.
  let nextPollAt = store.read(({ health }) => health.watch === 'ready' ? null : health.nextPollAt)
  const patch = fn => store.change(state => { lifetime.throwIfAborted(); return fn(state) })
  const delivery = createLiveDelivery({ store, wake, patch, now, signal: controller.signal, live: state => effective(state).mode === MODE.live })
  // Shutdown and store failures end the tick; a newer settings generation only ends this unit of work.
  function superseded(cause, active) {
    if (controller.signal.aborted || storeFailure(cause)) throw cause
    return active.aborted
  }

  async function watch() {
    // An owner Save (Off included) ends this poll: it must not read headers, move the cursor or count a failure.
    const active = generation.signal
    const signal = operation(active)
    try {
      const startedLive = runtime().mode === MODE.live
      const { uidValidity, uidNext } = await mail.snapshot(signal)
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
        const current = effective(state)
        if (current.mode === MODE.off || active.aborted) return
        const pollMs = current.pollIntervalSeconds * TIME.secondMs
        const live = startedLive && current.mode === MODE.live
        const existing = new Set(state.rows.filter(row => row.uidValidity === uidValidity).map(row => row.uid))
        const fresh = fetched.filter(row => !existing.has(row.uid) && (!resetWindow || row.uid > resetWindow || !Number.isFinite(row.receivedAt) || row.receivedAt >= at - TIME.resetOverlapMs))
        if (state.rows.length + fresh.length > LIMITS.rows) throw error(CODE.busy)
        if (reset) for (const row of state.rows) if (row.state === STATE.pending || (row.state === STATE.held && row.retryAt !== null)) hold(row, CODE.epoch, at)
        for (const row of fresh) state.rows.push({ email_id: randomUUID(), uid: row.uid, uidValidity, sender: senderOf(row.sender), subject: subjectOf(row.subject),
          state: STATE.pending, reason: null, discoveredAt: at, live })
        state.cursor = { uidValidity, uid: to }
        state.resetWindow = resetWindow > to ? resetWindow : null
        Object.assign(state.health, { watch: 'ready', failures: 0, nextPollAt: at + pollMs, lastScanAt: at, epochChanged: state.health.epochChanged || reset })
      })
      nextPollAt = store.read(state => state.health.nextPollAt)
    } catch (cause) {
      if (superseded(cause, active)) return
      const at = now()
      const health = store.read(state => state.health)
      const pollMs = runtime().pollIntervalSeconds * TIME.secondMs
      const code = WATCH_CODES.has(cause?.code) ? cause.code : 'unavailable'
      const failures = Math.min(health.failures + 1, Math.ceil(Math.log2(TIME.pollBackoffMaxMs / pollMs)) + 1)
      const delay = Math.round(Math.min(TIME.pollBackoffMaxMs, pollMs * (2 ** failures) * (1 + Math.max(0, Math.min(1, jitter())) / 4)))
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
      const settings = effective(state)
      if (!monitoring(settings)) return
      const active = generation.signal
      const current = state.rows.find(item => item.email_id === row.email_id)
      if (current?.state !== row.state) continue // A due digest may have just consumed this retry.
      const at = now()
      const { health, budget, rules, ownerSettings } = state
      const revision = ownerSettings?.revision
      if (health.nextModelAt !== null && health.nextModelAt > at) { await outcome(row, STATE.held, health.model, revision, TIME.modelProbeMs); continue }
      const date = localDay(localDate(at, settings.timeZone))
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
        const answer = readVerdict(await model.classify({ mail: { sender: row.sender, subject: row.subject, body: excerpt, bodyClipped: clipped, bodyUnavailable: false }, rules, signal: operation(active) }))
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
    const code = cause?.code === CODE.rate ? CODE.rate : [CODE.privacy, CODE.unverified].includes(cause?.code) ? CODE.privacy : CODE.model
    const wait = Math.max(TIME.modelProbeMs, hint(cause))
    await patch(state => {
      if (state.ownerSettings?.revision === revision) Object.assign(state.health, { model: code, nextModelAt: now() + wait })
    })
    await outcome(row, STATE.held, code, revision, wait)
  }

  const monitoring = settings => settings.mode !== MODE.off && !!settings.timeZone
  function status() {
    const state = store.read()
    const { cursor, health, batches } = state
    const config = effective(state)
    const live = config.mode === MODE.live
    const clock = planClock(state, live)
    const counts = Object.fromEntries(Object.values(STATE).map(kind => [kind, 0]))
    for (const row of state.rows) counts[row.state] += 1
    const at = now()
    const timer = monitoring(config) && !controller.signal.aborted ? [authenticationPaused ? null : nextPollAt ?? at,
      clock ? nextDigestAt(clock, config, at) : null, clock && (!live || state.batches.filter(unsettled).length < LIMITS.evidence) ? importantDueAt(state, live, clock) : null,
      live && headOf(state) ? dispatchAt(state) ?? at : null].filter(n => n !== null) : []
    return { mode: monitoring(config) ? config.mode : MODE.off, cursor, health, counts, batches, lastDigest: clock?.lastDigest ?? null,
      evictedBatches: state.evictedBatches ?? 0, nextPollAt, nextTickAt: timer.length ? Math.min(...timer) : null }
  }

  const planDue = () => patch(state => {
    const config = effective(state)
    if (monitoring(config)) plan(state, config, now())
  })

  function settingsChanged() {
    delivery.revoke()
    generation.abort()
    generation = new AbortController()
    const settings = runtime()
    if (settings.pollIntervalSeconds !== interval && store.read(state => state.health.watch) === 'ready') {
      nextPollAt = now() + settings.pollIntervalSeconds * TIME.secondMs
    }
    interval = settings.pollIntervalSeconds
  }

  async function step() {
    if (!monitoring(runtime()) || controller.signal.aborted) return status()
    await planDue()
    await delivery.dispatch()
    if (monitoring(runtime()) && due(nextPollAt, now()) && !authenticationPaused) await watch()
    if (monitoring(runtime()) && !BACKOFF_CODES.has(store.read(state => state.health.watch))) await classify()
    await planDue()
    await delivery.dispatch()
    return status()
  }

  return Object.freeze({
    tick() { return run ??= step().finally(() => { run = undefined }) },
    status, settingsChanged, allowWake: delivery.allow,
    close() {
      controller.abort()
      return closing ??= (async () => { try { await run } catch { /* stopped generation */ } await mail.close?.() })()
    },
  })
}
