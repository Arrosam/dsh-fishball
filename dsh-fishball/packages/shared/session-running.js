/**
 * fishball-shared's session-running rule: whether a connector `sessions_list` summary counts as
 * running, and whether it waits on the owner. Core's managed-session sidebar list (core
 * targets/sessions.js) and fishball-taskboard's session state (taskboard src/sessions.js) both apply
 * it, so the board never wakes Fishball for a session the sidebar still shows as running. It lives in
 * the library because an amenity never imports fishball-core (R-FB-06); it imports nothing.
 *
 * DSH's sidebar row rule (0.2.2-rc.3 dsh-client-ui-workspace Rows.tsx `sessionStatuses`; the user,
 * 2026-11-29 and 2026-11-30):
 * - a session waits while it has a pending interaction (`pendingInteraction` true: a question, a
 *   plan review or a permission prompt shown to the user). DSH then shows its amber warning dot,
 *   not the spinner: the pending interaction is primary, so a waiting session is NOT running, even
 *   while its turn or a subagent is still live (the user, 2026-11-30: "for the animation it doesn't
 *   count");
 * - otherwise it runs while its own root turn runs (`running` true) or any of its direct subagents
 *   runs (`runningSubagents`, DSH's `runningChildCount`, above 0). Background jobs do not count, as
 *   they do not for DSH's spinner. A connector that predates the field sends none, which reads 0; any
 *   value that is not an integer reads 0 too.
 * `runningSubagents` is not reduced for a child that waits, following DSH exactly: a subagent cannot
 * ask the user a question or submit a plan for review (DSH refuses it, DELEGATED_CALLER), and a
 * child's permission prompt is the child's own pending interaction (DSH draws the warning on the
 * child's row) while `runningChildCount` still counts the child as running, so the root's dot keeps
 * spinning.
 * The connector's `pendingInteraction` is DSH's own passive `pendingInput` of the root, counting only
 * the kinds DSH's row warns for (a forwarded question, plan review or permission prompt), so it is
 * true where DSH shows the warning dot. A managed session's permission that waits on its manager
 * alone (not shown to the user) is not a pending input there: it waits on the manager, not on the owner.
 */

/** The summary fields the rule reads (connector K1 `sessions_list` session summaries). */
export const SESSION_RUNNING = Object.freeze({
  runningField: 'running',
  subagentsField: 'runningSubagents',
  pendingField: 'pendingInteraction',
  /** No subagent runs at this count or below. */
  noSubagents: 0,
})

/** A summary is a plain object; anything else (null, an array, a scalar) is malformed and neither runs nor waits. */
const isSummary = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

const isWaiting = (summary) => summary[SESSION_RUNNING.pendingField] === true

/** Whether one `sessions_list` session summary waits on the owner (see the module header). */
export function sessionWaiting(summary) {
  return isSummary(summary) && isWaiting(summary)
}

/** Whether one `sessions_list` session summary counts as running (see the module header). */
export function sessionRunning(summary) {
  if (!isSummary(summary) || isWaiting(summary)) return false
  const subagents = summary[SESSION_RUNNING.subagentsField]
  return summary[SESSION_RUNNING.runningField] === true
    || (Number.isInteger(subagents) && subagents > SESSION_RUNNING.noSubagents)
}
