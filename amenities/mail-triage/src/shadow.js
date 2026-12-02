import { randomUUID } from 'node:crypto'
import { localDate } from 'fishball-shared/wall-clock'
import { LIMITS, MODE, TIME } from './config-values.js'
import { STATE, bodyOf, importantDueAt, localDay, nextDigestAt, plan, readVerdict, senderOf, subjectOf, syncDigestSchedule } from './plans.js'

const CODE = Object.freeze({ rate: 'rate-limited', epoch: 'epoch-changed', auth: 'auth', tls: 'tls', busy: 'storage-pressure',
  model: 'model-unavailable', privacy: 'privacy-denied', unverified: 'route-unverified', invalid: 'invalid-output', missing: 'body-unavailable', budget: 'budget-exhausted' })
const WATCH_CODES = new Set([CODE.rate, CODE.epoch, CODE.auth, CODE.tls, CODE.busy])
const PROBE_CODES = new Set([CODE.rate, CODE.privacy, CODE.unverified, CODE.model, 'unavailable', 'timeout', 'model-failed'])
const boundedUid = (value, low, high) => Number.isSafeInteger(value) && value >= low && value <= high
const error = (code) => Object.assign(new Error(code), { code })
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

/** UID discovery, classification and simulated delivery are independently durable steps. */
export function createShadow({ config, store, mail, model, now = Date.now, jitter = Math.random }) {
  const controller = new AbortController()
  const pollMs = config.pollIntervalSeconds * TIME.secondMs
  const clockDay = (at) => localDay(localDate(at, config.timeZone))
  const operation = () => AbortSignal.any([controller.signal, AbortSignal.timeout(TIME.operationMs)])
  let run, closing, authenticationPaused = false
  // Healthy cadence is recalculated on attachment; provider cooldowns outlive restart and interval edits.
  let nextPollAt = store.read().health.watch === 'ready' ? null : store.read().health.nextPollAt
  const patch = (fn) => { controller.signal.throwIfAborted(); return store.change(fn) }

  async function watch() {
    const signal = operation()
    try {
      const { uidValidity, uidNext } = await mail.snapshot(signal)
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
        const existing = new Set(state.rows.filter(row => row.uidValidity === uidValidity).map(row => row.uid))
        const fresh = fetched.filter(row => !existing.has(row.uid) && (!resetWindow || row.uid > resetWindow || !Number.isFinite(row.receivedAt) || row.receivedAt >= at - TIME.resetOverlapMs))
        if (state.rows.length + fresh.length > LIMITS.rows) throw error(CODE.busy)
        if (reset) for (const row of state.rows) if (row.state === STATE.pending || (row.state === STATE.held && row.retryAt !== null)) hold(row, CODE.epoch, at)
        for (const row of fresh) state.rows.push({ email_id: randomUUID(), uid: row.uid, uidValidity, sender: senderOf(row.sender), subject: subjectOf(row.subject),
          state: STATE.pending, reason: null, discoveredAt: at })
        state.cursor = { uidValidity, uid: to }
        state.resetWindow = resetWindow > to ? resetWindow : null
        Object.assign(state.health, { watch: 'ready', failures: 0, nextPollAt: at + pollMs, lastScanAt: at, epochChanged: state.health.epochChanged || reset })
      })
      nextPollAt = at + pollMs
    } catch (cause) {
      if (controller.signal.aborted) throw cause
      const at = now()
      const health = store.read().health
      const code = WATCH_CODES.has(cause?.code) ? cause.code : 'unavailable'
      const failures = Math.min(health.failures + 1, Math.ceil(Math.log2(TIME.pollBackoffMaxMs / pollMs)) + 1)
      const delay = Math.round(Math.min(TIME.pollBackoffMaxMs, pollMs * (2 ** failures) * (1 + Math.max(0, Math.min(1, jitter())) / 4)))
      authenticationPaused = code === CODE.auth || code === CODE.tls
      nextPollAt = authenticationPaused ? null : at + Math.min(Math.max(delay, hint(cause)), Number.MAX_SAFE_INTEGER - at)
      await patch(state => Object.assign(state.health, { watch: code, failures, nextPollAt }))
    }
  }

  async function outcome(row, state, reason, retryMs = null) {
    const at = now()
    await patch(draft => {
      const current = draft.rows.find(item => item.email_id === row.email_id)
      if (!current) return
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
      const current = store.read().rows.find(item => item.email_id === row.email_id)
      if (current?.state !== row.state) continue // A due digest may have just consumed this retry.
      const at = now()
      const { health, budget, rules } = store.read()
      if (health.nextModelAt !== null && health.nextModelAt > at) { await outcome(row, STATE.held, health.model, TIME.modelProbeMs); continue }
      const date = clockDay(at)
      if (budget.date === date && budget.calls >= LIMITS.dailyCalls) { await outcome(row, STATE.held, CODE.budget, TIME.retryHeldMs); continue }
      try {
        if (!await (model.probe ?? model.available)(operation())) throw error(CODE.model)
      } catch (cause) {
        if (controller.signal.aborted) throw cause
        await holdModel(row, cause)
        continue
      }
      let body
      try { body = await mail.body({ uid: row.uid, uidValidity: row.uidValidity, signal: operation() }) }
      catch (cause) {
        if (controller.signal.aborted) throw cause
        const code = cause?.code === CODE.epoch ? CODE.epoch : CODE.missing
        const watchCode = cause?.code
        const paused = watchCode === CODE.auth || watchCode === CODE.tls
        if (paused || watchCode === CODE.rate) {
          authenticationPaused = paused
          nextPollAt = paused ? null : Math.max(nextPollAt ?? at, at + Math.max(TIME.modelProbeMs, hint(cause)))
          await patch(state => Object.assign(state.health, { watch: watchCode, nextPollAt }))
        }
        await outcome(row, STATE.held, code, code === CODE.epoch ? null : TIME.retryHeldMs)
        if (paused || watchCode === CODE.rate) break
        continue
      }
      if (typeof body?.text !== 'string' || body.text.trim() === '') { await outcome(row, STATE.held, CODE.missing); continue }
      const excerpt = bodyOf(body.text)
      const clipped = body.truncated === true || excerpt !== body.text
      try {
        await patch(state => { state.budget = { date, calls: (state.budget.date === date ? state.budget.calls : 0) + 1 } })
        const answer = readVerdict(await model.classify({ mail: { sender: row.sender, subject: row.subject, body: excerpt, bodyClipped: clipped, bodyUnavailable: false }, rules, signal: operation() }))
        await patch(state => Object.assign(state.health, { model: 'ready', nextModelAt: null, lastClassificationAt: now() }))
        if (!answer) await outcome(row, STATE.held, CODE.invalid, TIME.retryHeldMs)
        else if (answer.verdict === 'wake') await outcome(row, STATE.eligible, answer.reason)
        else if (answer.verdict === 'ignore' && !clipped) await outcome(row, STATE.routine, answer.reason)
        else await outcome(row, STATE.held, answer.verdict === 'uncertain' ? answer.reason : 'insufficient_evidence', TIME.retryHeldMs)
      } catch (cause) {
        if (controller.signal.aborted || cause?.code?.startsWith('store-')) throw cause
        if (PROBE_CODES.has(cause?.code)) await holdModel(row, cause)
        else await outcome(row, STATE.held, CODE.invalid, TIME.retryHeldMs)
      }
    }
  }

  async function holdModel(row, cause) {
    const code = cause?.code === CODE.rate ? CODE.rate : [CODE.privacy, CODE.unverified].includes(cause?.code) ? CODE.privacy : CODE.model
    const wait = Math.max(TIME.modelProbeMs, hint(cause))
    await patch(state => Object.assign(state.health, { model: code, nextModelAt: now() + wait }))
    await outcome(row, STATE.held, code, wait)
  }

  function status() {
    const state = store.read()
    const { cursor, health, batches, lastDigest } = state
    const counts = Object.fromEntries(Object.values(STATE).map(kind => [kind, 0]))
    for (const row of state.rows) counts[row.state] += 1
    const active = config.mode === MODE.shadow && !controller.signal.aborted
    const at = now()
    const timer = active ? [authenticationPaused ? null : nextPollAt ?? at, nextDigestAt(state, config, at), importantDueAt(state)].filter(n => n !== null) : []
    return { mode: config.mode, cursor, health, counts, batches, lastDigest, evictedBatches: state.evictedBatches ?? 0, nextPollAt, nextTickAt: timer.length ? Math.min(...timer) : null }
  }

  const planDue = () => patch(state => plan(state, config, now()))

  async function step() {
    if (config.mode !== MODE.shadow || controller.signal.aborted) return status()
    await patch(state => syncDigestSchedule(state, config, now()))
    await planDue()
    if (due(nextPollAt, now()) && !authenticationPaused) await watch()
    const afterWatch = store.read().health
    if (afterWatch.watch !== CODE.rate && afterWatch.watch !== CODE.auth && afterWatch.watch !== CODE.tls) await classify()
    await planDue()
    return status()
  }

  return Object.freeze({
    tick() { return run ??= step().finally(() => { run = undefined }) },
    status,
    lookup(id) { const row = store.read().rows.find(item => item.email_id === id); return row ? itemOf(row) : null },
    getRules: () => store.read().rules,
    setRules({ instruction, expectedRevision, confirmation }) {
      if (controller.signal.aborted || typeof instruction !== 'string' || Buffer.byteLength(instruction) > LIMITS.ruleBytes ||
          !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return Promise.resolve({ ok: false, code: 'invalid-rule' })
      return store.change(state => {
        if (state.rules.revision !== expectedRevision || expectedRevision === Number.MAX_SAFE_INTEGER) return { ok: false, code: 'revision-conflict' }
        if (confirmation !== undefined && confirmation === state.lastRuleConfirmation) return { ok: false, code: 'owner-confirmation-required' }
        state.rules = { instruction, revision: expectedRevision + 1 }
        state.lastRuleConfirmation = confirmation ?? null
        return { ok: true, rules: structuredClone(state.rules) }
      })
    },
    close() {
      controller.abort()
      return closing ??= (async () => { try { await run } catch { /* stopped generation */ } await mail.close?.() })()
    },
  })
}
