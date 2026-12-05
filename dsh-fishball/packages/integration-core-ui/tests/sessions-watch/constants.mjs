/**
 * Values of the SESSIONS-WATCH rows (DESIGN §35): the watch interval and one complete sessions_list summary.
 * Harness budgets are marked.
 */
export const WATCH = Object.freeze({
  home: 'fbcu-watch', targetName: 'Office-DSH',
  /** DESIGN §35: TARGET_SESSIONS.watchIntervalMs 15 s; "at once" is well inside one interval (harness margins). */
  intervalMs: 15000, marginMs: 5000, atOnceMs: 5000,
  // A complete sessions_list summary (connector contract sessionSummary: runningSubagents is a
  // required field since d358401e; an incomplete summary is not a valid tool result).
  session: Object.freeze({ sessionId: 'fbtest-self-start', title: 'Started by itself', workspaceId: null, running: true, runningSubagents: 0, pendingInteraction: false }),
  // Harness waits only.
  connectMs: 60000, pollMs: 100, caseMs: 900000,
})
