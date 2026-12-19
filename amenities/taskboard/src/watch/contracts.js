/**
 * Shared JSDoc contract for the Watch v2 record, the Host watch service port and finish requests.
 * Runtime validation belongs to slice A (record/service) and slice B (watch_finish/source manifests).
 */
import { WATCH_HOST_PORT, WATCH_LIMITS } from './constants.js'

/**
 * @typedef {Object} WatchFrequency
 * @property {number} everyMinutes - one of WATCH_CADENCES
 * @property {{start:string,end:string}} window - local [start,end), whole hours, start < end
 * @property {string} timeZone - stored IANA zone
 *
 * @typedef {Object} WatchStop
 * @property {boolean} [whenReplyReceived]
 * @property {string} [whenTaskClosed] - another work task id
 * @property {{date:string}} [notAfter] - YYYY-MM-DD in Watch timezone, inclusive
 *
 * @typedef {Object} WatchReplyRecord
 * @property {string} fingerprint - sha256:... computed from trusted tool ids/fallback
 * @property {string} source
 * @property {string} conversation
 * @property {string} sender
 * @property {string} receivedAt
 * @property {string} excerpt - <= WATCH_LIMITS.excerptChars
 * @property {string} evidence
 *
 * @typedef {Object} WatchRunRecord
 * @property {string} runId - coordinator-issued wr_...
 * @property {number} occurrenceAt - epoch ms (identity also keeps canonical ISO)
 * @property {number|null} deliveredAt
 * @property {string|null} sessionId - DSH fresh session id from receipt
 * @property {number|null} completedAt
 * @property {'succeeded'|'error'} state
 * @property {'found'|'none'|'duplicate'|'error'} outcome
 * @property {string|null} reason
 * @property {WatchReplyRecord} [reply]
 *
 * @typedef {Object} WatchPendingIntent
 * @property {{reportId:string,fingerprint:string,at:number}} [notification]
 * @property {{reason:string,at:number}} [pause]
 *
 * @typedef {Object} WatchV2Record
 * @property {2} schema
 * @property {string} id - coordinator-issued w_...
 * @property {WatchFrequency & {frequency: {everyMinutes:number}, window: {start:string,end:string}, timeZone: string}} schedule
 * @property {string} waitFor
 * @property {{sources:string[],guidance?:string}} lookIn
 * @property {string} replyCriteria
 * @property {WatchStop} stop
 * @property {{scheduleId:string}} [hostSchedule] - committed DSH schedule id
 * @property {{state:'starting'|'active'|'paused'|'stopped'|'error',reason:string,changedAt:number}} lifecycle
 * @property {number} [firstReplyAt]
 * @property {WatchRunRecord} [lastRun]
 * @property {WatchRunRecord[]} runs - bounded latest WATCH_LIMITS.recentRuns
 * @property {{fingerprint:string,runId:string,at:number}[]} notified - bounded WATCH_LIMITS.notifiedFingerprints
 * @property {WatchPendingIntent} pending
 *
 * @typedef {Object} WatchFinishIdentity - trusted, never model input
 * @property {string} scheduleId
 * @property {string} occurrenceAt - canonical ISO
 * @property {string} key - WATCH_RUN_IDENTITY.key(identity)
 *
 * @typedef {Object} WatchFinishRequest
 * @property {WatchFinishIdentity} identity - from host schedule message lines in exec.agent.session events
 * @property {string} sessionId - exec.agent.session.id
 * @property {string} messageId - schedule-sourced user/message data.id
 * @property {Object} result - validated WATCH_FINISH_RESULT_SCHEMA report (ids ignored)
 * @property {AbortSignal} [signal] - abort bounded receipt wait
 *
 * @typedef {Object} WatchRefusal
 * @property {false} ok
 * @property {string} code - WATCH_FINISH_REFUSAL code / board refusal code
 * @property {string} [field]
 * @property {boolean} [retryable]
 *
 * @typedef {Object} WatchFinishAck
 * @property {true} ok
 * @property {string} watchId
 * @property {string} taskId
 * @property {string} runId
 * @property {WatchFinishIdentity} identity
 * @property {'found'|'none'|'duplicate'|'error'} outcome
 * @property {{state:string,reason:string}|null} stop
 *
 * @typedef {Object} WatchInspectQuery
 * @property {string} [taskId]
 * @property {string} [watchId]
 * @property {string} [scheduleId]
 *
 * @typedef {Object} WatchReconcileRequest
 * @property {string} [scheduleId]
 * @property {string} [taskId]
 * @property {number} [now]
 */

/** Host-scope port contract provided as `fishballWatch`; methods may return refusals, never model text. */
export const WATCH_SERVICE_PORT = Object.freeze({
  service: WATCH_HOST_PORT.service,
  methods: Object.freeze({
    finish: Object.freeze({
      name: WATCH_HOST_PORT.methods.finish,
      signature: 'finish(request: WatchFinishRequest): Promise<WatchFinishAck | WatchRefusal>',
      doc: 'Verify the history receipt for request identity/session/message (bounded wait/retry), bind schedule id to the board Watch, reject unknown/paused/stopped/duplicate/invalid or out-of-source results, commit the run, and enqueue deduped notification/pause intents. Never reads ids from model args.',
    }),
    inspect: Object.freeze({
      name: WATCH_HOST_PORT.methods.inspect,
      signature: 'inspect(query: WatchInspectQuery): Promise<{ok:true, detail: WatchDetailView | null} | WatchRefusal>',
      doc: 'Read the summary/detail read-model for a task, watch id or Host schedule id, including source health and bounded recent checks. Pure read: never creates notifications or changes schedules.',
    }),
    reconcile: Object.freeze({
      name: WATCH_HOST_PORT.methods.reconcile,
      signature: 'reconcile(request?: WatchReconcileRequest): Promise<{ok:true, checked:number} | WatchRefusal>',
      doc: 'Re-read Host schedule catalog/view/history and pending board intents: bind missing hostSchedule ids by prompt watch_id marker, record delivered run receipts, detect ended/lost/overlapped schedules, retry pending notification/pause idempotently, and evaluate stop rules.',
    }),
  }),
  limits: WATCH_LIMITS,
})
