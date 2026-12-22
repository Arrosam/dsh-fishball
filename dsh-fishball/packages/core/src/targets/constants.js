/**
 * Values of core's target collection (task MULTI-1; PLAN-MULTI §3–§5; MULTI-0 freeze
 * `contracts/targets.d.ts`). The frozen values are `contracts/constants.js` `TARGETS` (ids, keys,
 * credentials, tool names, storage) and `fishball-shared/ui-seam` `SEAM_TARGETS` (states, kinds,
 * routes, refusals); what is here is the module's own: its log lines, its route's HTTP words and
 * the running-sessions read.
 */
import { MCP } from '../../contracts/constants.js'

export const TARGET_LOG = Object.freeze({
  name: 'fishball-core-targets',
  failed: '%s failed (%s)',
  save: 'saving a target record',
  saveBinding: 'saving a tool-name binding',
  forget: 'deleting a removed target\'s token material',
  binding: 'tool %s is not offered: its name is bound to another target or endpoint',
  intake: 'taking a polled event',
  page: 'taking a polled page',
  parentDuplicate: 'the instance points the parent at an endpoint an added target already has; both connect to it',
  sessions: 'listing a target\'s running managed sessions',
  refused: 'the connector refused core\'s %s offer (%s)',
})

/**
 * A target's running managed sessions (sessions.js):
 * - `listLimit`: the connector's own maximum for `sessions_list` `limit` (K1 `PAYLOAD_LIMITS.sessionsListed`,
 *   100; a larger value is refused `limit-exceeded`, never clamped). One page is all core reads: the
 *   list is the caller's managed root sessions only, so a manager holding more is not expected;
 * - `refreshOn`: the mailbox event types the connector pushes for a managed session whose running
 *   or waiting state or management may have changed (agent status, a finished turn, handover,
 *   take-back, retirement; and since waiting is listed, 2026-11-30, the offers that start a wait,
 *   `question` / `plan-review` (DSH's own card opens beside the offer) and `permission` (Fishball's
 *   alone to answer), and the `settlement` that ends one, the
 *   `retirement` of a withdrawn one); a polled page holding one of them asks for a new list. A wait
 *   that ends with no such event (a question kept open after its call ended, then closed in its card
 *   by the session's own end) is seen at the next watch poll; `state` stays for a connector before WAKE-REDUCE
 *   (dsh-connector 44a414c, 2026-11-21), which no longer produces it;
 * - `refreshAfter`: the connector tools whose answer reports a session as running (WAKE-REDUCE:
 *   "running" is now told by these tools' results, not by an event), and Fishball's own answers that
 *   can end a wait (`question_answer`, `approval_answer`), so the bridge's answer to Fishball's own
 *   call asks for a new list;
 * - `unexpected`: the code logged for an answer that is neither a success with `sessions` nor a refusal.
 * Which summary is listed (running: `running` or `runningSubagents` above 0; waiting:
 * `pendingInteraction`, which beats running) is fishball-shared's `session-running` rule, shared
 * with fishball-taskboard.
 */
export const TARGET_SESSIONS = Object.freeze({
  limitArgument: 'limit',
  listLimit: 100,
  refreshOn: Object.freeze([
    MCP.eventTypes.state, MCP.eventTypes.turnFinished, MCP.eventTypes.handover, MCP.eventTypes.takeback, MCP.eventTypes.retirement,
    MCP.eventTypes.question, MCP.eventTypes.planReview, MCP.eventTypes.permission, MCP.eventTypes.settlement,
  ]),
  refreshAfter: Object.freeze([
    MCP.tools.sessionStart, MCP.tools.sessionMessage, MCP.tools.sessionRedirect, MCP.tools.sessionStop, MCP.tools.sessionRelease,
    MCP.tools.questionAnswer, MCP.tools.approvalAnswer,
  ]),
  unexpected: 'unexpected-answer',
  /**
   * How often a target's running sessions are read while a Fishball page watches (sessions.js). The
   * connector sends no event when a session starts running, so this bounds how long a session that
   * started by itself stays missing from the sidebar. 15 s: the implementer's choice (the user asked
   * for a modest interval and gave no number), one `sessions_list` per target every 15 s, only while
   * a page is open.
   */
  watchIntervalMs: 15000,
})

/**
 * A volatile offer to a target (offer.js) by its kind (`runtime.offers`): the quick access URL (K1
 * `set_access_url({url})`) and main's identity (embed-UI `identity.set({icon, appearance?})`: its self-drawn icon,
 * amenities/taskboard/docs/project-icon.md, and its look, docs/design/connected-look).
 */
export const OFFER = Object.freeze({
  kind: Object.freeze({ quickAccess: 'quickAccess', mainIcon: 'mainIcon' }),
  /** `set_access_url`'s one argument; `identity.set`'s are main-icon/look.js's. */
  urlArgument: 'url',
  /** A refusal without a string code, as `refused` reports it (offer.js). */
  unknownCode: 'unknown',
})

/** The target routes' own HTTP words (the statuses and the unavailable code are `SEAM_TARGETS.http`). */
export const TARGET_HTTP = Object.freeze({
  /** The `ConnectBegin` members each outcome carries besides `outcome` (connect.d.ts); any other outcome is not answered. */
  beginMembers: Object.freeze({
    authorized: Object.freeze([]),
    'approval-url': Object.freeze(['url']),
    'needs-configuration': Object.freeze(['code']),
  }),
})

/** Programming errors (TypeError) of the collection's in-process members. */
export const TARGET_MISUSE = Object.freeze({
  record: 'fishball-core targets: malformed target record',
  binding: 'fishball-core targets: malformed tool binding',
})
