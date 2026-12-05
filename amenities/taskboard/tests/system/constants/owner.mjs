/**
 * The owner's decisions and the closes they cause (ST31, Q E/F/G, AP, V3 Send back): close ends, Drop / Reopen,
 * Approve, Send back and the review-decision refusals.
 */
import { unique } from './harness.mjs'

/**
 * ST31 (the user, 2026-11-30: "As soon as a task enters done or dropped, automatically detach ALL its sessions, even if
 * they are still running. Stop the ones that can be stopped before detaching. Detaching also releases them"; C §3.1;
 * the lead's update of the same day): the closing targets, and the endReason of a binding a close ended (Fishball's
 * update and the start-up sweep: closed; the owner's Drop: dropped).
 */
export const CLOSING = Object.freeze(['done', 'dropped'])
export const CLOSE_END = Object.freeze({ closed: 'closed', dropped: 'dropped' })
/**
 * Q (the lead's requirements of 2026-11-30): the owner's Drop (E) and Reopen (F), and Fishball's guide (G).
 * - Drop's per-binding outcomes; the activity's owner kind and status line;
 * - Reopen's instruction bound (Unicode code points after trimming) and the reopen wake's parts;
 * - the guide section's name and the facts it must state.
 */
export const OWNER = Object.freeze({
  outcome: Object.freeze({ released: 'released', stopped: 'stopped', detached: 'detached', failed: 'failed' }),
  ownerKind: 'owner',
  statusLine: (from, to) => from + ' → ' + to,
  sessionKeys: Object.freeze(['bindingId', 'outcome', 'sessionId', 'targetId']),
  instructionMax: 500,
  /** B (the user, 2026-11-30): the reopen's activity line carries the instruction. */
  reopenedLine: (instruction) => 'reopened by the owner: ' + instruction,
  field: Object.freeze({ taskId: 'taskId', expectedVersion: 'expectedVersion', instruction: 'instruction', reviewId: 'reviewId' }),
  /** The user's table (2026-11-30, later revision): the reopen wake's todo text ends so (was "blocked or dropped"). */
  reopenWakeEnd: 'You may also mark it dropped.', oldReopenWakeEnd: 'blocked or dropped',
  guideSection: 'fishball-taskboard',
  guide: Object.freeze([
    ['names taskboard_read', /taskboard_read/],
    ['speaks of quotes', /quot/i],
    ['names the id', /\bid\b/],
    ['names the title', /\btitle\b/i],
    ['speaks of dropping', /drop/i],
    ['speaks of reopening', /reopen/i],
  ]),
  /** Test data: an emoji is one code point and two UTF-16 units. */
  emoji: '🐟',
  instruction: (label) => 'fbtest continue ' + label + ' ' + unique(),
  hostileInstruction: 'fbtest say "hi" to <b>them</b> \\ now',
  lineBreaks: Object.freeze([['\n', 'a line feed'], ['\r', 'a carriage return']]),
  /** Test data: whitespace only (blank after trimming). */
  blank: '   ',
  /**
   * C §3.1 (the lead, 2026-11-30): the host's fixed text per close outcome, the same for every close (Drop, Approve,
   * Fishball's close), and the per-session line "session <sessionId> on <targetId>: <text>" the owner line and the
   * notice carry.
   */
  outcomeText: Object.freeze({
    released: 'stopped and released to the user',
    stopped: 'stopped, but it could not be released (it is no longer attached; it is still yours to manage)',
    detached: 'detached only (it still serves another open task, or was attached while the task closed)',
    failed: 'could not be stopped or released, so it may still be running; detached',
  }),
  sessionLine: (sessionId, targetId, outcome) => 'session ' + sessionId + ' on ' + targetId + ': ' + OWNER.outcomeText[outcome],
})
/** Code points of a string (an emoji counts once). */
export const codePoints = (s) => [...s].length
/**
 * AP: the owner's Approve (C §3.1 "Approve", §4 Approve and its routes row; the approved design
 * docs/proposals/taskboard-approve/ on taskboard-approve-design @5227ccf1; the lead's requirements of 2026-11-30):
 * - its route (C §4 routes table);
 * - a refusal's fixed `to` (the target status of an approve);
 * - the task's owner activity line, verbatim;
 * - Fishball's one notice, verbatim, the title JSON-quoted;
 * - the line Fishball's guide (system prompt section fishball-taskboard) gains, verbatim (the lead's wording of
 *   2026-11-30, second revision).
 */
export const APPROVE = Object.freeze({
  route: '/api/fishball-taskboard/approve',
  to: 'done',
  /** V3 (the lead, 2026-12-04): reviewId is mandatory; test data for a task that has no review (any id is refused by status). */
  noReview: 'r_fbtest_none',
  ownerText: 'approved by the owner',
  notice: (title, id) => 'Task board: Owner approved ' + JSON.stringify(title) + ' (task ' + id + '). Task is done. This is information only; no further work is requested.',
  /**
   * C §3.1 Approve (the lead, 2026-11-30): with sessions, the owner line is "approved by the owner" then "; " and each
   * OWNER.sessionLine joined by "; "; the notice is its first line then "\n  · " and each line (none without a session).
   */
  ownerLine: (lines) => [APPROVE.ownerText, ...lines].join('; '),
  decisionNotice: (title, id) => 'Task board: Review approved ' + JSON.stringify(title) + ' (task ' + id + '). Task is done. This is information only; no further work is requested.',
  guideLine: '- Besides drop and reopen (below), the user can approve a task that is awaiting_review from the board: it becomes done and you are told once. That notice is information only; do not start more work on the task because of it.',
  /** Test data: a title JSON must escape (quotes, a backslash, markup). */
  hostileTitle: () => 'fbtest "approve" \\ <b>me</b> ' + unique(),
})
/**
 * V3 (the lead, 2026-12-04): the refusals of an owner review decision, Send back's and Approve's alike (REVIEW_STALE is
 * gone; Approve's version mismatch is the ordinary stale).
 */
export const REVIEW_DECISION = Object.freeze({ statusChanged: 'REVIEW_STATUS_CHANGED', replaced: 'REVIEW_REPLACED', busy: 'REVIEW_SESSION_BUSY', unavailable: 'REVIEW_UNAVAILABLE' })
/**
 * V3 Send back (the lead's contract, "Owner routes"): the route, the feedback bound (code points after trimming), the
 * refusal codes, the wake's dedupe-key ending and the waiting panel's source and row keys.
 */
export const SEND_BACK = Object.freeze({
  route: '/api/fishball-taskboard/send-back',
  feedbackMax: 500, field: 'feedback',
  code: REVIEW_DECISION,
  dedupeEnd: (reviewId) => 'owner:' + reviewId,
  source: 'fishball-taskboard',
  rowKeys: Object.freeze(['id', 'review', 'sessions', 'taskId', 'title', 'version']),
  sessionKeys: Object.freeze(['bindingId', 'sessionId', 'state', 'title']),
  feedback: (label) => 'fbtest feedback ' + label + ' ' + unique(),
})
