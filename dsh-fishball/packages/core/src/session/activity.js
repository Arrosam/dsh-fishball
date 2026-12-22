/**
 * Each Session's last message time, for the Fishball page's "Project sessions" list
 * (docs/design/sidebar-project-sessions: "most recent activity" is the time of the session's last
 * user or assistant message, background reminders included; the owner, 2026-12-20). DSH's own list
 * `updatedAt` counts only human prompts (and the creation time), so it cannot order these rows.
 *
 * A DSH session projection (`ctx.sessionProjections`): a pure fold over committed events that DSH
 * drives, checkpoints and serves to the client, live for every Session in memory (the control
 * stream's projection frames) and exactly on request for a cold one (`sessions.refreshProjections`).
 * Every user-role message counts: the owner's prompt and every injected one (wake inputs, reminders,
 * board and Project messages), as DSH logs them all as `user/message`. Only an `append` counts: a
 * compaction `replace` rewrites history and is no new message. Clicks, renames, task updates and
 * running-state changes log no message, so they never move it.
 *
 * A second projection, REPLY_FAILED, says whether a Session's latest decided reply failed, for the red
 * light of the same rows (docs/design/sidebar-status-lights). DSH's own `completionFailed` cannot: it ends
 * when the reply is read and is lost when the Host restarts.
 */

/** The last-message projection's wire vocabulary; fishball-page restates `key` (a classic module imports nothing). */
export const SESSION_ACTIVITY = Object.freeze({
  name: 'fishball-core-session-activity',
  inject: Object.freeze(['sessionProjections']),
  key: 'fishballLastMessageAt',
  /** Bump when the fold's meaning changes (DSH drops checkpoints of another version). */
  stateVersion: 1,
  /** DSH's message events (dsh-session `SessionEventMap`) and the surface op of a new message. */
  messageTypes: Object.freeze(['user/message', 'assistant/message']),
  append: 'append',
  invalid: 'fishball session activity: a last message time is null or a finite number',
})

/** The reply-outcome projection's wire vocabulary; fishball-page restates `key` as well. */
export const REPLY_FAILED = Object.freeze({
  key: 'fishballReplyFailed',
  stateVersion: 1,
  turnEnd: 'turn/end',
  /**
   * The turn end reasons (dsh-session `TurnEndReasonMap`) that decide the outcome. Every other one (a stop,
   * a crash, a blocked or cut-off turn) proves neither a failure nor a recovery, so it keeps the last.
   */
  outcomes: Object.freeze({ error: true, completed: false }),
  invalid: 'fishball session activity: a reply outcome is a boolean',
})

/**
 * A state and view schema: DSH reads only `parse` of either (dsh-session-data's checkpoint seed,
 * dsh-session-projection's view publication), and core carries no zod of its own (package.json
 * `//bundleDependencies`), so this object implements just that method.
 */
const schemaOf = (valid, invalid) => Object.freeze({
  parse(value) {
    if (!valid(value)) throw new TypeError(invalid)
    return value
  },
})
const timeSchema = schemaOf((value) => value === null || Number.isFinite(value), SESSION_ACTIVITY.invalid)
const failedSchema = schemaOf((value) => typeof value === 'boolean', REPLY_FAILED.invalid)

/** The projection definition: null until the first message, then that message's epoch milliseconds. */
export function lastMessageProjection() {
  return Object.freeze({
    key: SESSION_ACTIVITY.key,
    stateSchema: timeSchema,
    stateVersion: SESSION_ACTIVITY.stateVersion,
    init: () => null,
    // An event that is not a new message keeps the same reference, so DSH does no downstream work. A
    // time that is not a finite number is never taken: DSH parses the view inside its event drive
    // and its Host-wide control baseline, where a throw would break every Session's stream.
    apply: (state, event) => (SESSION_ACTIVITY.messageTypes.includes(event?.type) && event.surfaceOp === SESSION_ACTIVITY.append
      && Number.isFinite(event.time) ? event.time : state),
    wire: Object.freeze({ viewSchema: timeSchema, view: (state) => state }),
  })
}

/** The projection definition: whether the last turn that failed or completed failed; false before either. */
export function replyFailedProjection() {
  return Object.freeze({
    key: REPLY_FAILED.key,
    stateSchema: failedSchema,
    stateVersion: REPLY_FAILED.stateVersion,
    init: () => false,
    apply(state, event) {
      const kind = event?.type === REPLY_FAILED.turnEnd ? event.data?.reason?.kind : undefined
      return typeof kind === 'string' && Object.hasOwn(REPLY_FAILED.outcomes, kind) ? REPLY_FAILED.outcomes[kind] : state
    },
    wire: Object.freeze({ viewSchema: failedSchema, view: (state) => state }),
  })
}

export const name = SESSION_ACTIVITY.name
export const inject = SESSION_ACTIVITY.inject

/** Registers both projections on this row's fiber; disposing the row releases them. */
export async function apply(ctx) {
  await Promise.all([lastMessageProjection(), replyFailedProjection()].map((definition) => ctx.sessionProjections.register(definition)))
}
