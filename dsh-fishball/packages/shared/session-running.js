/**
 * fishball-shared's session-running rule: whether a connector `sessions_list` summary counts as
 * running, the one rule core's running-session sidebar list (core targets/sessions.js) and
 * fishball-taskboard's session state (taskboard src/sessions.js) both apply, so the board never
 * wakes Fishball for a session the sidebar still shows as running. It lives in the library because
 * an amenity never imports fishball-core (R-FB-06); it imports nothing.
 *
 * DSH's sidebar spinner rule (the user, 2026-11-29; connector RUNNING-SUBAGENTS amendment): a
 * session is running while its own root turn runs (`running` true) or any of its direct subagents
 * runs (`runningSubagents`, DSH's `runningChildCount`, above 0). Background jobs do not count, as
 * they do not for DSH's spinner. A connector that predates the field sends none, which reads 0; any
 * value that is not an integer reads 0 too.
 */

/** The summary fields the rule reads (connector K1 `sessions_list` session summaries). */
export const SESSION_RUNNING = Object.freeze({
  runningField: 'running',
  subagentsField: 'runningSubagents',
  /** No subagent runs at this count or below. */
  noSubagents: 0,
})

/** Whether one `sessions_list` session summary counts as running (see the module header). */
export function sessionRunning(summary) {
  const subagents = summary?.[SESSION_RUNNING.subagentsField]
  return summary?.[SESSION_RUNNING.runningField] === true
    || (Number.isInteger(subagents) && subagents > SESSION_RUNNING.noSubagents)
}
