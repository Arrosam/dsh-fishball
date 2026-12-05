import { randomUUID } from 'node:crypto'
import { localDate } from 'fishball-shared/wall-clock'
import { LIMITS, MODE, TIME } from './config-values.js'
import { RuleConfirmation } from './rules.js'
import { DELIVERY, outstanding, unsettled } from './store.js'
import { KIND, STATE, bodyOf, importantDueAt, localDay, nextDigestAt, plan, planClock, readVerdict, senderOf, subjectOf } from './plans.js'

const CODE = Object.freeze({ rate: 'rate-limited', epoch: 'epoch-changed', auth: 'auth', tls: 'tls', busy: 'storage-pressure',
  model: 'model-unavailable', privacy: 'privacy-denied', unverified: 'route-unverified', invalid: 'invalid-output', missing: 'body-unavailable', budget: 'budget-exhausted' })
const WATCH_CODES = new Set([CODE.rate, CODE.epoch, CODE.auth, CODE.tls, CODE.busy])
const PROBE_CODES = new Set([CODE.rate, CODE.privacy, CODE.unverified, CODE.model, 'unavailable', 'timeout', 'model-failed'])
const boundedUid = (value, low, high) => Number.isSafeInteger(value) && value >= low && value <= high
const error = (code) => Object.assign(new Error(code), { code })
// DOM abort errors carry a numeric code; only the store's own string codes end a tick.
const storeFailure = cause => typeof cause?.code === 'string' && cause.code.startsWith('store-')
const due = (at, now) => at === null || at <= now
const hint = error => Number.isSafeInteger(error?.retryAfterMs) && error.retryAfterMs > 0 ? error.retryAfterMs : 0
const hold = (row, reason, at, retryAt = null) => Object.assign(row, { state: STATE.held, reason, heldAt: row.heldAt ?? at, retryAt })
const itemOf = (row) => ({ email_id: row.email_id, uid: row.uid, uidValidity: row.uidValidity, sender: row.sender, subject: row.subject, state: row.state, reason: row.reason })
const uidRows = (rows, from, to) => {
  if (!Array.isArray(rows)) throw error('invalid-headers')
  const items = new Map()
  for (const row of rows) {
    if (!boundedUid(row?.uid, 1, LIMITS.uid)) throw error('invalid-headers')
    if (row.uid < from || row.uid > to) continue // Unsolicited out-of-snapshot replies are not discoveries.
    if (!items.has(row.uid)) items.set(row.uid, row)
  }
  return [...items.values()]
}

const WAKE = Object.freeze({ pluginId: 'fishball-mail-triage', queued: 'queued', duplicate: 'duplicate', held: 'held' })
const keyOf = batch => WAKE.pluginId + ':' + batch.id
// Park sealed digests while disabled without dropping their mail or blocking important batches.
const headOf = state => state.batches.find(batch => outstanding(batch) &&
  (batch.kind !== KIND.digest || state.ownerSettings?.digestEnabled !== false))
const dispatchAt = state => state.livePlan?.lastDispatchAt == null ? null : state.livePlan.lastDispatchAt + TIME.minuteMs

/** UID discovery, classification, reservation and handoff are independently durable steps. */
export function createShadow({ config, store, mail, model, wake, now = Date.now, jitter = Math.random }) {
  const controller = new AbortController()
  const lifetime = store.signal ? AbortSignal.any([controller.signal, store.signal]) : controller.signal
  let generation = new AbortController()
  let permittedKey
  function effective(state) {
    const saved = state.ownerSettings
    if (!saved || config.mode === MODE.off) return { ...config, mode: config.mode === MODE.off ? MODE.off : MODE.shadow }
    const mode = saved.mode === MODE.live && (!saved.route || !saved.excerptConsent || !saved.wakeConsent || !wake) ? MODE.shadow : saved.mode
    return { ...saved, mode }
  }
  const runtime = () => effective(store.read())
  const operation = signal => AbortSignal.any([lifetime, signal, AbortSignal.timeout(TIME.operationMs)])
  let run, closing, authenticationPaused = false
  let interval = runtime().pollIntervalSeconds
  // Healthy cadence is recalculated on attachment; provider cooldowns outlive restart and interval edits.
  let nextPollAt = store.read().health.watch === 'ready' ? null : store.read().health.nextPollAt
  const patch = fn => store.change(state => { lifetime.throwIfAborted(); return fn(state) })

  async function watch() {
    // An owner Save (Off included) ends this poll: it must not read headers, move the cursor or count a failure.
    const active = generation.signal
    const signal = operation(active)
    try {
      const startedLive = runtime().mode === MODE.live
      const { uidValidity, uidNext } = await mail.snapshot(signal)
      active.throwIfAborted()
      if (!boundedUid(uidValidity, 1, LIMITS.uid) || !boundedUid(uidNext, 1, LIMITS.uid + 1)) throw error('invalid-snapshot')
      const snapshot = store.read()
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
      if (controller.signal.aborted || storeFailure(cause)) throw cause
      if (active.aborted) return
      const at = now()
      const health = store.read().health
      const pollMs = runtime().pollIntervalSeconds * TIME.secondMs
      const code = WATCH_CODES.has(cause?.code) ? cause.code : 'unavailable'
      const failures = Math.min(health.failures + 1, Math.ceil(Math.log2(TIME.pollBackoffMaxMs / pollMs)) + 1)
      const delay = Math.round(Math.min(TIME.pollBackoffMaxMs, pollMs * (2 ** failures) * (1 + Math.max(0, Math.min(1, jitter())) / 4)))
      authenticationPaused = code === CODE.auth || code === CODE.tls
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
      await dispatch()
      const settings = runtime()
      if (!monitoring(settings)) return
      const active = generation.signal
      const current = store.read().rows.find(item => item.email_id === row.email_id)
      if (current?.state !== row.state) continue // A due digest may have just consumed this retry.
      const at = now()
      const { health, budget, rules, ownerSettings } = store.read()
      const revision = ownerSettings?.revision
      if (health.nextModelAt !== null && health.nextModelAt > at) { await outcome(row, STATE.held, health.model, revision, TIME.modelProbeMs); continue }
      const date = localDay(localDate(at, settings.timeZone))
      if (budget.date === date && budget.calls >= LIMITS.dailyCalls) { await outcome(row, STATE.held, CODE.budget, revision, TIME.retryHeldMs); continue }
      try {
        if (!await (model.probe ?? model.available)(operation(active))) throw error(CODE.model)
        if (active.aborted) return
      } catch (cause) {
        if (controller.signal.aborted) throw cause
        if (active.aborted) return
        await holdModel(row, cause, revision)
        continue
      }
      let body
      try { body = await mail.body({ uid: row.uid, uidValidity: row.uidValidity, signal: operation(active) }) }
      catch (cause) {
        if (controller.signal.aborted) throw cause
        if (active.aborted) return
        const code = cause?.code === CODE.epoch ? CODE.epoch : CODE.missing
        const watchCode = cause?.code
        const paused = watchCode === CODE.auth || watchCode === CODE.tls
        if (paused || watchCode === CODE.rate) {
          authenticationPaused = paused
          nextPollAt = paused ? null : Math.max(nextPollAt ?? at, at + Math.max(TIME.modelProbeMs, hint(cause)))
          await patch(state => Object.assign(state.health, { watch: watchCode, nextPollAt }))
        }
        await outcome(row, STATE.held, code, revision, code === CODE.epoch ? null : TIME.retryHeldMs)
        if (paused || watchCode === CODE.rate) break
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
        if (controller.signal.aborted || storeFailure(cause)) throw cause
        if (active.aborted) return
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

  function allowWake({ dedupeKey, phase }) {
    if (controller.signal.aborted || (phase !== 'admission' && dedupeKey !== permittedKey)) return false
    const state = store.read()
    const head = headOf(state)
    return effective(state).mode === MODE.live && !!head && keyOf(head) === dedupeKey
  }

  async function settleDelivery(batch, delivery) {
    if (![DELIVERY.admitted, DELIVERY.dismissed, DELIVERY.unresolved].includes(delivery)) return false
    await patch(state => {
      const current = state.batches.find(entry => entry.id === batch.id)
      if (!current || !outstanding(current)) return
      current.delivery = delivery
      const members = new Set(current.entries.map(entry => entry.email_id))
      for (const row of state.rows) if (members.has(row.email_id)) row.settledAt = now()
    })
    return true
  }

  async function dispatch() {
    if (!wake) return
    const before = store.read()
    const head = headOf(before)
    if (!head) return
    if (head.attemptedAt !== undefined && wake.status) {
      let delivery
      try { delivery = await wake.status(keyOf(head)) } catch { /* Reconcile through the same-key handoff. */ }
      if (await settleDelivery(head, delivery)) return
    }
    if (effective(before).mode !== MODE.live || !due(dispatchAt(before), now())) return
    const batch = await patch(state => {
      if (effective(state).mode !== MODE.live || !due(dispatchAt(state), now())) return
      const head = headOf(state)
      if (!head) return
      // Reserve the global rate slot before crossing the core boundary. A crash
      // after handoff cannot bypass pacing; even ambiguous attempts use the slot.
      state.livePlan.lastDispatchAt = now()
      head.attemptedAt ??= state.livePlan.lastDispatchAt
      return structuredClone(head)
    })
    if (!batch) return
    const dedupeKey = keyOf(batch)
    permittedKey = dedupeKey
    try {
      if (!allowWake({ dedupeKey })) return
      let result
      try { result = await wake.submit({ dedupeKey, text: batch.text }) }
      catch { return } // Unknown acceptance: keep this same key and retry, never mint another.
      if (controller.signal.aborted) return
      if (!await settleDelivery(batch, result?.delivery) && (result?.status === WAKE.queued || result?.status === WAKE.duplicate)) {
        await patch(state => {
          const current = state.batches.find(entry => entry.id === batch.id)
          if (current && outstanding(current)) current.delivery = DELIVERY.accepted
        })
      }
    } finally { permittedKey = undefined }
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
    permittedKey = undefined
    generation.abort()
    generation = new AbortController()
    const settings = runtime()
    if (settings.pollIntervalSeconds !== interval && store.read().health.watch === 'ready') {
      nextPollAt = now() + settings.pollIntervalSeconds * TIME.secondMs
    }
    interval = settings.pollIntervalSeconds
  }

  async function step() {
    if (!monitoring(runtime()) || controller.signal.aborted) return status()
    await planDue()
    await dispatch()
    if (monitoring(runtime()) && due(nextPollAt, now()) && !authenticationPaused) await watch()
    const afterWatch = store.read().health
    if (monitoring(runtime()) && ![CODE.rate, CODE.auth, CODE.tls].includes(afterWatch.watch)) await classify()
    await planDue()
    await dispatch()
    return status()
  }

  return Object.freeze({
    tick() { return run ??= step().finally(() => { run = undefined }) },
    status, settingsChanged, allowWake,
    lookup(id) { const row = store.read().rows.find(item => item.email_id === id); return row ? itemOf(row) : null },
    getRules: () => store.read().rules,
    setRules({ instruction, expectedRevision, confirmation }) {
      if (controller.signal.aborted || typeof instruction !== 'string' || Buffer.byteLength(instruction) > LIMITS.ruleBytes ||
          !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return Promise.resolve({ ok: false, code: 'invalid-rule' })
      return store.change(state => {
        if (state.rules.revision !== expectedRevision || expectedRevision === Number.MAX_SAFE_INTEGER) return { ok: false, code: 'revision-conflict' }
        if (confirmation !== undefined && RuleConfirmation.consumed(state.lastRuleConfirmation, confirmation)) return { ok: false, code: 'owner-confirmation-required' }
        state.rules = { instruction, revision: expectedRevision + 1 }
        state.lastRuleConfirmation = confirmation === undefined ? null : RuleConfirmation.marker(confirmation)
        return { ok: true, rules: structuredClone(state.rules) }
      })
    },
    close() {
      controller.abort()
      return closing ??= (async () => { try { await run } catch { /* stopped generation */ } await mail.close?.() })()
    },
  })
}
