/**
 * UI read-model contract for a watching task. The stored legacy arm and v2 Watch record are never
 * shown raw to the browser: C renders this shape from the board frame built by A (slice C owns UI).
 * `model:'scheduled'` vs `model:'legacy'` is the legacy marker (legacy tasks keep old trigger behavior).
 */
import { WATCH_DOMAIN } from './constants.js'

export const WATCH_RECENT_CHECKS_LIMIT = 20

export const WATCH_STATUS_CHIP = Object.freeze({
  active: 'active', paused: 'paused', stopped: 'stopped', legacy: 'legacy', starting: 'starting', error: 'error',
  /** A removed script watch that never matched: the card needs attention (watch/retirement.js). */
  retired: 'retired',
})

export const WATCH_CHECK_OUTCOME = Object.freeze({ found: 'found', none: 'none', error: 'error', duplicate: 'duplicate' })

/** Runtime field lists, also documented as JSDoc typedefs below. */
export const WATCH_READ_MODEL_SHAPE = Object.freeze({
  summary: Object.freeze(['model', 'watchId', 'statusChip', 'statusReason', 'cadence', 'lastCheck', 'pending']),
  detail: Object.freeze([
    'model', 'watchId', 'statusChip', 'statusReason', 'cadence', 'lastCheck', 'pending',
    'instructions', 'stopRules', 'sources', 'recentChecks', 'legacy',
  ]),
  cadence: Object.freeze(['label', 'everyMinutes', 'window', 'timeZone', 'nextCheckAt']),
  lastCheck: Object.freeze(['at', 'outcome', 'state', 'reason']),
  pending: Object.freeze(['notifications', 'pause', 'deliveryHeld']),
  pendingNotification: Object.freeze(['reportId', 'at']),
  pendingPause: Object.freeze(['reason', 'at']),
  instructions: Object.freeze(['waitFor', 'lookIn', 'replyCriteria', 'note']),
  stopRule: Object.freeze(['kind', 'detail', 'met']),
  source: Object.freeze(['id', 'kind', 'label', 'health', 'selected']),
  recentCheck: Object.freeze(['runId', 'occurrenceAt', 'checkedAt', 'state', 'outcome', 'reason', 'reply']),
  legacy: Object.freeze(['hookTitle', 'hookKind', 'state', 'dueAt', 'firedAt']),
})

/**
 * @typedef {Object} WatchCadenceView
 * @property {string} label - localized cadence label, e.g. "Every hour"
 * @property {number} everyMinutes
 * @property {{start:string,end:string}} window - local wall-clock [start, end)
 * @property {string} timeZone - stored IANA zone
 * @property {number|null} nextCheckAt - epoch ms from live Host schedule, or null (paused/stopped/unavailable)
 *
 * @typedef {Object} WatchLastCheckView
 * @property {number} at - epoch ms of the check
 * @property {'found'|'none'|'error'|'duplicate'} outcome
 * @property {'succeeded'|'error'} state
 * @property {string|null} reason - sanitized error/lifecycle code, never raw provider text
 *
 * @typedef {Object} WatchPendingView
 * @property {{reportId:string,at:number}[]} notifications - pending report intents still awaiting delivery (FIFO)
 * @property {{reason:string,at:number}|null} pause - pending Host pause intent (for example Stop pending)
 * @property {boolean} deliveryHeld - true while at least one found reply report is pending delivery
 *
 * @typedef {Object} WatchSummaryView
 * @property {'scheduled'|'legacy'} model
 * @property {string|null} watchId
 * @property {'active'|'paused'|'stopped'|'legacy'|'starting'|'error'|'retired'} statusChip
 * @property {string|null} statusReason
 * @property {WatchCadenceView|null} cadence - null for legacy watches
 * @property {WatchLastCheckView|null} lastCheck - null when never checked/legacy
 * @property {WatchPendingView|null} pending - safe pending-intent summary; null for legacy
 *
 * @typedef {Object} WatchSourceHealthView
 * @property {string} id - stable source reference (`slack:workspace`)
 * @property {'slack'|'calendar'} kind
 * @property {string} label
 * @property {'available'|'unavailable'|'unclassified'|'missing'} health
 * @property {boolean} selected - chosen by this Watch
 *
 * @typedef {Object} WatchStopRuleView
 * @property {'reply_received'|'task_closed'|'date_reached'} kind
 * @property {string} detail - date/task reference for display
 * @property {boolean} met
 *
 * @typedef {Object} WatchInstructionView
 * @property {string} waitFor
 * @property {{sources:string[],guidance:string}} lookIn
 * @property {string} replyCriteria
 * @property {string} note - task note, sent unchanged with each run
 *
 * @typedef {Object} WatchReplyView
 * @property {string} source
 * @property {string} conversation
 * @property {string} sender
 * @property {string} receivedAt
 * @property {string} excerpt
 * @property {string} evidence
 *
 * @typedef {Object} WatchRecentCheckView
 * @property {string} runId
 * @property {string} occurrenceAt - canonical ISO
 * @property {number} checkedAt - epoch ms
 * @property {'succeeded'|'error'} state
 * @property {'found'|'none'|'error'|'duplicate'} outcome
 * @property {string|null} reason
 * @property {WatchReplyView|null} reply
 *
 * @typedef {Object} WatchLegacyView
 * @property {string} hookTitle
 * @property {'timer'|'time'|'taskDone'|'poll'|null} hookKind - `poll`: a removed script watch, fired earlier or retired
 * @property {'armed'|'fired'|'retired'|'none'} state
 * @property {number|null} dueAt
 * @property {number|null} firedAt
 *
 * @typedef {WatchSummaryView & {
 *   instructions: WatchInstructionView,
 *   stopRules: WatchStopRuleView[],
 *   sources: WatchSourceHealthView[],
 *   recentChecks: WatchRecentCheckView[],
 *   legacy: WatchLegacyView|null
 * }} WatchDetailView
 */

export const WATCH_READ_MODEL = Object.freeze({
  models: Object.freeze({ scheduled: WATCH_DOMAIN.scheduledModel, legacy: WATCH_DOMAIN.legacyModel }),
})
