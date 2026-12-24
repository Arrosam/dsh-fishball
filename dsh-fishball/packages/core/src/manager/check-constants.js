/** The Session of a watch's check (check-session.js), as its tool root (../tool-registry.js) needs to know it too. */
const STATUS = Object.freeze({ nothing: 'nothing', found: 'found', failed: 'failed' })
export const CHECK_SESSION = Object.freeze({
  preset: 'fishball-check', sessionPrefix: 'session-fishball-check-', origin: 'subagent', sandbox: 'read-only', approval: 'never',
  /** The message a check starts with. */
  sourceKind: 'fishball-watch-check',
  status: STATUS,
  /** A check that takes longer is over and failed; then how long its Session may take to stop. */
  limitMs: 600_000, closeMs: 30_000,
  textChars: 4000, noteChars: 1000,
  /** Why a check failed, when DSH named no error code of its own. */
  code: Object.freeze({ timeout: 'check-timeout', noResult: 'check-no-result', cancelled: 'check-cancelled', failed: 'check-failed' }),
  cancel: Object.freeze({ kind: 'hook', reason: 'fishball-watch-check' }),
  host: Object.freeze({ event: 'session/event', turnEnd: 'turn/end', completed: 'completed' }),
  tool: 'watch_result',
  /**
   * The owner's list of connected MCP tools a check may use, by exact public name (`mcp__<server>__<tool>`); none by default. Only
   * such names count, so it can give a check no other tool. No agent tool or board call reads or writes it: core's settings page does.
   */
  setting: 'checkTools', connectedPrefix: 'mcp__',
  /** The owner-only read of the connected tools' names, for that page. */
  route: '/api/fishball/check-tools',
})
