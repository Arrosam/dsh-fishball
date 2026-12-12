/**
 * One judgement of a supervised session: JudgementHelper owns the order (lease → read → judge under
 * `checkTimeoutSeconds` → re-check the lease → commit the watermark → read the verdict), and its two
 * variants add what differs. A permission judges even an empty read and answers the delegate; a
 * patrol skips an empty read (no tokens spent) and stops a drifting session itself.
 *
 * No failure design (notes §2.6), but a failure is distinguishable from a judged pass (the user,
 * 2026-11-21): the caller's own abort rejects as that abort; any other failure as a JUDGE_FAILURE
 * (timeout; the judge's own code; `failed` for anything else), which the connector reports in the
 * offer (`delegate {outcome: failed, reason: code}`). A judgement whose lease went stale during the
 * wait acts on nothing: no verdict, no watermark, no stop.
 */
import { untilAborted } from './abort.js'
import { DURING, JUDGE, JUDGE_DATA, JUDGE_FAILURE, LOG, MS_PER_SECOND, VERDICT } from './constants.js'
import { clip, jsonLine, trimmed } from './text.js'
import { isJudgeFailure, judgeFailure, PATROL_VERDICTS, PERMISSION_VERDICTS, readable } from './verdict.js'

const PASS = Object.freeze({ verdict: VERDICT.pass })
const FIELD = JUDGE_DATA.field

/**
 * The brief's approvable scope; '' when it has none. A whitespace-only scope (such as one in a
 * hand-edited briefs file) is none, so the prompt and the decision boundary read it alike.
 */
const scopeOf = (brief) => trimmed(brief.scope)

/** The fenced data block (JUDGE_DATA): its markers on lines of their own around one JSON line. */
const dataBlock = (data) => [JUDGE_DATA.begin, jsonLine(data), JUDGE_DATA.end].join('\n')

/**
 * The permission request as data: only the fields the judge needs, all written by the supervised
 * session (the connector has already clipped `arguments`); an absent reason or arguments is null.
 */
const requestData = (d) => ({ toolName: d.toolName, reason: d.reason || null, arguments: d.arguments ?? null, argumentsStatus: d.argumentsStatus })

/**
 * @param ports.leases - lease.js; @param ports.read - `(brief) → Promise<{count, watermark, messages, omitted}>`
 * @param ports.judge - judge.js; @param ports.store - store.js; @param ports.config - the settings
 * @param ports.warn - `(line, error)`; @param ports.drift - `(lease, during, reason) → Promise`
 * @param ports.defer - runs a function after the current request is answered
 */
class JudgementHelper {
  constructor(ports) { this.ports = ports }

  /**
   * Asks the judge about `fresh` (and a permission `request`, data from requestData):
   * `{answer, watermark}`, or undefined when nothing is to be judged. Only the manager's purpose and
   * scope are prompt text; what the supervised session wrote is inside the data block.
   */
  async check(lease, fresh, signal, request) {
    const { brief } = lease
    const data = { [FIELD.messages]: fresh.messages, [FIELD.omitted]: fresh.omitted, ...(request === undefined ? {} : { [FIELD.permission]: request }) }
    const prompt = [JUDGE.intro, JUDGE.purpose(brief.purpose), JUDGE.scope(scopeOf(brief)), JUDGE.dataGuide(request !== undefined), dataBlock(data), this.rules].join('\n\n')
    return { answer: await this.ports.judge.judge(brief, prompt, signal), watermark: fresh.watermark }
  }

  /**
   * `{lease, verdict, reason}`, or undefined when Watchdog holds no current lease on the session
   * (none, or it went stale during the wait) or `check` judged nothing. Only the judge call is under
   * `checkTimeoutSeconds` (as before); the caller's signal and the lease bound the read too.
   */
  async run(sessionId, callerSignal, request) {
    const lease = this.ports.leases.acquire(sessionId)
    if (lease === undefined) return undefined
    const bounds = [lease.signal, ...(callerSignal === undefined ? [] : [callerSignal])]
    let timeout, judged
    try {
      const fresh = await untilAborted(this.ports.read(lease.brief), AbortSignal.any(bounds))
      timeout = AbortSignal.timeout(this.ports.config.checkTimeoutSeconds * MS_PER_SECOND)
      judged = await this.check(lease, fresh, AbortSignal.any([...bounds, timeout]), request)
    } catch (error) {
      if (callerSignal?.aborted) throw callerSignal.reason
      if (!lease.current) return undefined
      if (timeout?.aborted) throw judgeFailure(JUDGE_FAILURE.timeout, error)
      throw isJudgeFailure(error) ? error : judgeFailure(JUDGE_FAILURE.failed, error)
    }
    if (judged === undefined || !lease.current) return undefined
    // A returned answer consumes the messages even if its verdict is unreadable.
    await this.ports.store.advanceWatermark(lease.sessionId, judged.watermark)
    if (!lease.current) return undefined
    // The reason goes back to the supervised session (a reject) and to the manager (an offer, a drift
    // stop and event), so it is clipped once here (judgeReasonMaxChars; review 2026-12-08 finding 1).
    const { verdict, reason } = readable(judged.answer, this.verdicts)
    return { lease, verdict, reason: clip(reason, this.ports.config.judgeReasonMaxChars) }
  }
}

/** The delegate's `decide` (host-services/sessions.d.ts). A judged pass keeps its reason for the manager. */
export class PermissionCheck extends JudgementHelper {
  rules = JUDGE.permissionRules
  verdicts = PERMISSION_VERDICTS

  async decide(request, { signal } = {}) {
    let judged
    try {
      judged = await this.run(request.sessionId, signal, requestData(request.descriptor))
    } catch (error) {
      if (!signal?.aborted) this.ports.warn(LOG.judgeFailed, error)
      throw error
    }
    if (judged === undefined) return PASS
    const { lease, verdict, reason } = judged
    if (verdict === VERDICT.drifted) {
      // Stopped only once this request is answered: Stop aborts the request's own signal, and an
      // aborted request is "cancelled" (no settlement, no reason for the agent), not this reject.
      this.ports.defer(() => { void this.ports.drift(lease, DURING.permission, reason) })
      return Object.freeze({ verdict: VERDICT.reject, reason })
    }
    // An allow decides the call for the manager (host-services/sessions.d.ts), so it needs a scope the
    // manager granted: a brief without one (every session_start while Watchdog supervises new
    // sessions, a brief given without one, a scope refined away) never approves, whatever the judge answered
    // despite JUDGE.scope's "You may not allow any request". The request then goes to the manager
    // undecided; the judge's reason is dropped because it argues for an approval nobody granted.
    if (verdict === VERDICT.allow && scopeOf(lease.brief) === '') return PASS
    return verdict === VERDICT.pass && reason === '' ? PASS : Object.freeze({ verdict, reason })
  }
}

/** A patrol tick's judgement; a failure is logged and the scheduler tries again at the next tick. */
export class PatrolCheck extends JudgementHelper {
  rules = JUDGE.patrolRules
  verdicts = PATROL_VERDICTS

  /** Nothing new happened: nothing to judge, no tokens spent. */
  check(lease, fresh, signal) { return fresh.count === 0 ? undefined : super.check(lease, fresh, signal) }

  async patrol(sessionId) {
    try {
      const judged = await this.run(sessionId)
      if (judged?.verdict === VERDICT.drifted) await this.ports.drift(judged.lease, DURING.patrol, judged.reason)
    } catch (error) {
      this.ports.warn(LOG.patrolFailed, error)
    }
  }
}
