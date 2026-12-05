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
import { DURING, JUDGE, JUDGE_FAILURE, LOG, MS_PER_SECOND, VERDICT } from './constants.js'
import { isJudgeFailure, judgeFailure, PATROL_VERDICTS, PERMISSION_VERDICTS, readable } from './verdict.js'

const PASS = Object.freeze({ verdict: VERDICT.pass })

/**
 * @param ports.leases - lease.js; @param ports.read - `(brief) → Promise<{count, watermark, section}>`
 * @param ports.judge - judge.js; @param ports.store - store.js; @param ports.config - the settings
 * @param ports.warn - `(line, error)`; @param ports.drift - `(lease, during, reason) → Promise`
 * @param ports.defer - runs a function after the current request is answered
 */
class JudgementHelper {
  constructor(ports) { this.ports = ports }

  /** Judges `fresh` and commits its watermark; `{verdict, reason}`, or undefined when nothing was judged. */
  async check(lease, fresh, signal, extra) {
    const { brief } = lease
    const prompt = [JUDGE.intro, JUDGE.purpose(brief.purpose), JUDGE.scope(brief.scope), fresh.section, ...(extra === undefined ? [] : [extra]), this.rules].join('\n\n')
    const answer = await this.ports.judge.judge(brief, prompt, signal)
    lease.assertCurrent()
    // A returned answer consumes the messages even if its verdict is unreadable.
    await this.ports.store.advanceWatermark(lease.sessionId, fresh.watermark)
    return readable(answer, this.verdicts)
  }

  /**
   * `{lease, verdict, reason}`, or undefined when Watchdog holds no current lease on the session
   * (none, or it went stale during the wait) or `check` judged nothing.
   */
  async run(sessionId, callerSignal, extra) {
    const lease = this.ports.leases.acquire(sessionId)
    if (lease === undefined) return undefined
    let timeout
    try {
      const fresh = await this.ports.read(lease.brief)
      timeout = AbortSignal.timeout(this.ports.config.checkTimeoutSeconds * MS_PER_SECOND)
      const signal = AbortSignal.any([lease.signal, timeout, ...(callerSignal === undefined ? [] : [callerSignal])])
      const judged = await this.check(lease, fresh, signal, extra)
      lease.assertCurrent()
      return judged === undefined ? undefined : { lease, ...judged }
    } catch (error) {
      if (callerSignal?.aborted) throw callerSignal.reason
      if (!lease.current) return undefined
      if (timeout?.aborted) throw judgeFailure(JUDGE_FAILURE.timeout, error)
      throw isJudgeFailure(error) ? error : judgeFailure(JUDGE_FAILURE.failed, error)
    }
  }
}

/** The delegate's `decide` (host-services/sessions.d.ts). A judged pass keeps its reason for the manager. */
export class PermissionCheck extends JudgementHelper {
  rules = JUDGE.permissionRules
  verdicts = PERMISSION_VERDICTS

  async decide(request, { signal } = {}) {
    let judged
    try {
      judged = await this.run(request.sessionId, signal, JUDGE.permission(request.descriptor))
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
