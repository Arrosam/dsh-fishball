/**
 * Watchdog's behaviour, over injected ports so the cases can drive it without a DSH (notes §2–§3;
 * the user's decisions of 2026-11-20):
 * - Fishball's four tools (`watchdog_brief`, `_refine`, `_pause`, `_resume`) are data operations
 *   that start no run. Only the session's current manager may use them. `watchdog_session_start`
 *   starts a session through the connector and briefs it before its first message;
 * - the permission delegate: Watchdog `claims` a session it holds an unpaused brief for, from the
 *   principal that still manages it; each request is judged against the purpose and the scope
 *   (allow → one call, reject only when beyond the purpose and dangerous, anything else → pass to
 *   the manager; there is no escalation to the user, so high risk passes too);
 * - the patrol: one timer per supervised session, `minCheckIntervalSeconds` apart, never moved by a
 *   refine. A patrol with no new messages since the watermark judges nothing (no tokens spent);
 * - drift, found by either: the session's turn is stopped (it still takes the manager's messages)
 *   and the manager gets `dsh-connector-watchdog.drift` (the user: "Emit a contributed event to
 *   Fishball and suspend the session").
 * No failure design (notes §2.6): a judgement that throws, times out or answers nonsense still leaves
 * the request to the manager, but as a failure, not a judged pass (the user, 2026-11-21, after the
 * live test): `decide` rejects with a JUDGE_FAILURE code, which the connector reports in the offer
 * (`delegate {outcome: failed, reason: code}`). A failed patrol is logged and tried again at the
 * next tick. Each stop names its cause (`sessions.stop`'s reason), so the manager's turn-finished
 * reads Watchdog's drift reason rather than "cancelled (user)".
 *
 * @param deps.store - store.js
 * @param deps.services - `() => {sessions, emit} | undefined`: the connector's `dshConnectorSessions`
 *   and the bound `dshConnectorTools.emit`, while both are there
 * @param deps.judge - judge.js `{judge(brief, prompt, signal) → Promise<{verdict, reason} | undefined>}`
 *   (undefined: an unreadable answer)
 * @param deps.config - `{minCheckIntervalSeconds, readMaxMessages, readMaxBytes, checkTimeoutSeconds}`
 * @param deps.timers - `{setTimeout, clearTimeout}`; @param deps.now - epoch ms; @param deps.logger - `{warn}`
 * @param deps.defer - runs a function after the current request is answered (setImmediate)
 */
import { CODE, DRIFT_EVENT, LEASE, DURING, JUDGE, JUDGE_FAILURE, LOG, TEXT, TOOL, VERDICT, WATCHDOG } from './constants.js'
import { SupervisionLeases } from './lease.js'
import { isJudgeFailure, judgeFailure } from './verdict.js'

const MS_PER_SECOND = 1000
const ok = (data) => Object.freeze({ ok: true, data })
const refused = (code) => Object.freeze({ ok: false, code })
const trimmed = (value) => (typeof value === 'string' ? value.trim() : '')
const PASS = Object.freeze({ verdict: VERDICT.pass })
const ELLIPSIS = '…'
const clip = (text, chars) => {
  const points = [...text]
  return points.length <= chars ? text : points.slice(0, chars - 1).join('') + ELLIPSIS
}
/** The verdicts each judgement may answer, and those that need a reason (JUDGE's rules). */
const PERMISSION_VERDICTS = Object.freeze([VERDICT.allow, VERDICT.reject, VERDICT.pass, VERDICT.drifted])
const PATROL_VERDICTS = Object.freeze([VERDICT.ok, VERDICT.drifted])
const REASONED = Object.freeze([VERDICT.allow, VERDICT.reject, VERDICT.drifted])

/** `answer` as `{verdict, reason}` if it is one of `allowed` with the reason it needs; else the unreadable failure. */
function readable(answer, allowed) {
  const reason = trimmed(answer?.reason)
  if (!allowed.includes(answer?.verdict) || (REASONED.includes(answer.verdict) && reason === '')) throw judgeFailure(JUDGE_FAILURE.unreadable)
  return { verdict: answer.verdict, reason }
}

export function createWatchdog({ store, services, judge, config, timers = globalThis, now = Date.now, logger, defer = setImmediate }) {
  const warn = (line, error) => logger.warn(LOG.format, WATCHDOG.name, line, error?.code ?? error?.name ?? String(error))
  /** sessionId → patrol timer. */
  const patrols = new Map()
  let closed = false
  const leases = new SupervisionLeases(store, services)

  /**
   * The supervised session's messages since the watermark, as one prompt section, and the new
   * watermark. The read keeps the newest messages, so a `truncated` read whose oldest kept message
   * is still new says older new ones were left out.
   */
  async function newMessages(brief) {
    const read = await services().sessions.read({ sessionId: brief.sessionId, maxMessages: config.readMaxMessages, maxBytes: config.readMaxBytes })
    const fresh = read.messages.filter((message) => message.seq > brief.watermark)
    const watermark = fresh.reduce((max, message) => Math.max(max, message.seq), brief.watermark)
    const text = fresh.map((message) => JUDGE.message(message.role, message.text)).join('\n')
    const cut = read.truncated && fresh.length === read.messages.length && fresh.length > 0
    return { count: fresh.length, watermark, section: JUDGE.messages(text) + (cut ? '\n' + JUDGE.truncated : '') }
  }

  // A returned answer advances the watermark even if its verdict is unreadable; only a current lease commits.
  const saveWatermark = (lease, { watermark }) => {
    lease.assertCurrent()
    return store.advanceWatermark(lease.sessionId, watermark)
  }

  /**
   * One judgement under `checkTimeoutSeconds`, joined with the caller's signal. Rejects with the
   * caller's abort when the call ended, else with a JUDGE_FAILURE (timeout; the judge's own failure
   * code; `failed` for anything else).
   */
  async function judged(lease, rules, section, extra, signal) {
    const { brief } = lease
    const timeout = AbortSignal.timeout(config.checkTimeoutSeconds * MS_PER_SECOND)
    const joined = AbortSignal.any([lease.signal, timeout, ...(signal === undefined ? [] : [signal])])
    const prompt = [JUDGE.intro, JUDGE.purpose(brief.purpose), JUDGE.scope(brief.scope), section, ...(extra === undefined ? [] : [extra]), rules].join('\n\n')
    try {
      return await judge.judge(brief, prompt, joined)
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      lease.assertCurrent()
      if (timeout.aborted) throw judgeFailure(JUDGE_FAILURE.timeout, error)
      throw isJudgeFailure(error) ? error : judgeFailure(JUDGE_FAILURE.failed, error)
    }
  }

  /**
   * Drift: stop the turn and tell the manager. Each step is logged on failure; neither undoes the
   * other. The stop's reason is the drift text, so the manager's turn-finished names Watchdog.
   */
  async function drifted(lease, during, reason) {
    if (!lease.current) return
    const { brief } = lease
    const { sessions, emit } = services() ?? {}
    const text = TEXT.drift(during, reason)
    try { await sessions?.stop({ sessionId: brief.sessionId, reason: text }) } catch (error) { warn(LOG.stopFailed, error) }
    const sent = await emit?.({
      event: DRIFT_EVENT.name, sessionId: brief.sessionId,
      payload: { sessionId: brief.sessionId, during, reason },
      summary: clip(text, DRIFT_EVENT.summaryChars),
    }).catch((error) => ({ ok: false, code: error?.code ?? error?.name }))
    if (sent?.ok !== true) warn(LOG.emitRefused, sent?.code ?? 'no-service')
  }

  /**
   * The delegate's `decide` (host-services/sessions.d.ts): see the module comment. A judged pass
   * keeps its reason for the manager; a failed judgement rejects with its JUDGE_FAILURE (the caller's
   * own abort rejects as that abort).
   */
  async function decide(request, { signal } = {}) {
    const lease = leases.acquire(request.sessionId)
    if (lease === undefined) return PASS
    try {
      const fresh = await newMessages(lease.brief)
      const answer = await judged(lease, JUDGE.permissionRules, fresh.section, JUDGE.permission(request.descriptor), signal)
      await saveWatermark(lease, fresh)
      const { verdict, reason } = readable(answer, PERMISSION_VERDICTS)
      lease.assertCurrent()
      if (verdict === VERDICT.drifted) {
        // Stopped only once this request is answered: Stop aborts the request's own signal, and an
        // aborted request is "cancelled" (no settlement, no reason for the agent), not this reject.
        defer(() => { void drifted(lease, DURING.permission, reason) })
        return Object.freeze({ verdict: VERDICT.reject, reason })
      }
      return verdict === VERDICT.pass && reason === '' ? PASS : Object.freeze({ verdict, reason })
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      // A judgement whose brief changed during the wait acts on nothing: the request is not Watchdog's.
      if (!lease.current) return PASS
      const failure = isJudgeFailure(error) ? error : judgeFailure(JUDGE_FAILURE.failed, error)
      warn(LOG.judgeFailed, failure)
      throw failure
    }
  }

  // ------------------------------------------------------------------ patrol
  function disarm(sessionId) {
    timers.clearTimeout(patrols.get(sessionId))
    patrols.delete(sessionId)
  }
  /** One timer per supervised session, from now (brief, resume, start). */
  function arm(sessionId) {
    disarm(sessionId)
    if (closed) return
    const timer = timers.setTimeout(() => { void patrol(sessionId) }, config.minCheckIntervalSeconds * MS_PER_SECOND)
    timer?.unref?.()
    patrols.set(sessionId, timer)
  }
  async function patrol(sessionId) {
    disarm(sessionId)
    const stored = store.get(sessionId)
    if (closed || stored === undefined || stored.paused) return
    try {
      const lease = leases.acquire(sessionId)
      if (lease === undefined) return
      const fresh = await newMessages(lease.brief)
      // Nothing new happened: nothing to judge, no tokens spent.
      if (fresh.count === 0) return
      const answer = await judged(lease, JUDGE.patrolRules, fresh.section, undefined, undefined)
      await saveWatermark(lease, fresh)
      const { verdict, reason } = readable(answer, PATROL_VERDICTS)
      if (verdict === VERDICT.drifted) await drifted(lease, DURING.patrol, reason)
    } catch (error) {
      if (error?.message !== LEASE.stale) warn(LOG.patrolFailed, error)
    } finally {
      const after = store.get(sessionId)
      if (!closed && after !== undefined && !after.paused && !patrols.has(sessionId)) arm(sessionId)
    }
  }

  // ------------------------------------------------------------------ Fishball's tools
  /**
   * The root session a manager names, if `principalKey` manages it; else the refusal.
   * @returns `{sessionId}` or `{refusal}`
   */
  function managedBy(sessionId, principalKey) {
    const sessions = services()?.sessions
    if (sessions === undefined || typeof sessionId !== 'string' || sessionId === '') return { refusal: refused(CODE.forbidden) }
    const root = sessions.rootOf(sessionId)
    return sessions.managerOf(root) === principalKey ? { sessionId: root } : { refusal: refused(CODE.forbidden) }
  }
  /** The caller's own brief of a session it manages (a brief from an earlier manager is not its). */
  function ownBrief(sessionId, principalKey) {
    const managed = managedBy(sessionId, principalKey)
    if (managed.refusal !== undefined) return managed
    const brief = store.get(managed.sessionId)
    return brief === undefined || brief.principalKey !== principalKey ? { refusal: refused(CODE.notBriefed) } : { brief }
  }
  const view = (brief) => ({ sessionId: brief.sessionId, purpose: brief.purpose, scope: brief.scope, paused: brief.paused })

  async function brief({ sessionId, purpose, scope }, principalKey) {
    const managed = managedBy(sessionId, principalKey)
    if (managed.refusal !== undefined) return managed.refusal
    if (trimmed(purpose) === '') return refused(CODE.emptyPurpose)
    const existing = store.get(managed.sessionId)
    if (existing?.principalKey === principalKey) return refused(CODE.conflict)
    // A brief of an earlier manager is replaced: it no longer speaks for anyone.
    const record = {
      sessionId: managed.sessionId, principalKey, purpose: trimmed(purpose), scope: trimmed(scope), paused: false,
      watermark: -1, sideSessionId: null, briefedAt: now(),
    }
    leases.revoke(managed.sessionId)
    await store.put(record)
    arm(managed.sessionId)
    return ok(view(record))
  }

  async function refine({ sessionId, purpose, scope }, principalKey) {
    const own = ownBrief(sessionId, principalKey)
    if (own.refusal !== undefined) return own.refusal
    if (purpose === undefined && scope === undefined) return refused(CODE.nothingToRefine)
    if (purpose !== undefined && trimmed(purpose) === '') return refused(CODE.emptyPurpose)
    leases.revoke(own.brief.sessionId)
    const change = { ...(purpose === undefined ? {} : { purpose: trimmed(purpose) }), ...(scope === undefined ? {} : { scope: trimmed(scope) }) }
    return ok(view(await store.update(own.brief.sessionId, change)))
  }

  /** "Pause stops the session first" (notes §3). */
  async function pause({ sessionId }, principalKey) {
    const own = ownBrief(sessionId, principalKey)
    if (own.refusal !== undefined) return own.refusal
    leases.revoke(own.brief.sessionId)
    await services().sessions.stop({ sessionId: own.brief.sessionId, reason: TEXT.paused })
    disarm(own.brief.sessionId)
    return ok(view(await store.update(own.brief.sessionId, { paused: true })))
  }

  async function resume({ sessionId }, principalKey) {
    const own = ownBrief(sessionId, principalKey)
    if (own.refusal !== undefined) return own.refusal
    const updated = await store.update(own.brief.sessionId, { paused: false })
    arm(own.brief.sessionId)
    return ok(view(updated))
  }

  /**
   * `watchdog_session_start` (the user, 2026-11-21: close the gap when the session is created): the
   * connector's own start for the caller (`dshConnectorSessions.start`), whose `afterManaged` runs
   * this package's `brief` once the session is the caller's and before its first message. So the
   * delegate claims the session before its first turn can ask anything; a later watchdog_brief
   * cannot, since the session already runs. An empty purpose is refused before anything starts.
   */
  async function sessionStart({ purpose, scope, ...startArgs }, principalKey) {
    if (trimmed(purpose) === '') return refused(CODE.emptyPurpose)
    const sessions = services()?.sessions
    if (typeof sessions?.start !== 'function') return refused(CODE.forbidden)
    let supervised = false
    const afterManaged = async (sessionId, managed) => {
      if (managed) supervised = (await brief({ sessionId, purpose, scope }, principalKey)).ok === true
    }
    const started = await sessions.start({ principalKey, args: startArgs, afterManaged })
    if (started.ok !== true) return Object.freeze({ ok: false, code: started.code, message: TEXT.startRefused(started.code, started.message) })
    const { ok: _ok, ...fields } = started
    return ok({ ...fields, supervised })
  }

  const handlers = Object.freeze({ [TOOL.brief]: brief, [TOOL.refine]: refine, [TOOL.pause]: pause, [TOOL.resume]: resume, [TOOL.sessionStart]: sessionStart })

  return Object.freeze({
    /** Arms a patrol for every unpaused stored brief (a restart keeps supervising). */
    start() { for (const stored of store.list()) if (!stored.paused) arm(stored.sessionId) },
    delegate: Object.freeze({ name: WATCHDOG.delegate, claims: (sessionId) => leases.active(sessionId) !== undefined, decide }),
    /** `(toolName, args, principalKey) → ContributedResult` */
    call: (toolName, args, principalKey) => handlers[toolName](args ?? {}, principalKey),
    /** For the cases: fire a patrol now. */
    patrol,
    close() {
      closed = true
      for (const sessionId of [...patrols.keys()]) disarm(sessionId)
      leases.close()
    },
  })
}
