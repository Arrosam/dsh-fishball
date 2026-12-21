/**
 * PS1 native-open compose world: the fixed names both sides use (data only; the child imports it before DSH starts).
 * Test data is marked `fbtest`; the product words restated here come from the requirements of the fix (the reserved
 * Project-session prefix, the direct-reply record types) and DSH's own names (row ids, preset ids, log types).
 */
export const PSC = Object.freeze({
  label: 'fbtest-psc',
  /** The reserved Project-session id prefix (Project Sessions are ordinary DSH sessions under it). */
  prefix: 'session-fishball-project-',
  /** An ordinary DSH session id prefix (DSH mints `session-<uuid>`). */
  ordinaryPrefix: 'session-',
  preset: Object.freeze({ project: 'fishball-project', main: 'fishball' }),
  record: Object.freeze({ cutover: 'plugin:fishball/direct-reply-cutover', reply: 'plugin:fishball/direct-reply' }),
  tool: Object.freeze({ message: 'message_user', card: 'ask_user', cardWithdraw: 'ask_user_withdraw', unknown: 'fbtest_unknown_tool' }),
  event: Object.freeze({ turnStart: 'turn/start', turnEnd: 'turn/end', assistant: 'assistant/message', toolCall: 'tool/call', userMessage: 'user/message' }),
  reason: Object.freeze({ completed: 'completed' }),
  /** Rows: core's main row and the board row (both rows of core's bundle patch). */
  row: Object.freeze({ core: 'fishball-core', board: 'fishball-taskboard' }),
  /** The words of core's agent/created diagnostic the requirements name. */
  diagnostic: Object.freeze({ unresolved: 'unresolved', missing: 'missing' }),
  log: Object.freeze({ warn: 'warn', info: 'info' }),
  notComposed: /not composed/i,
  /** DSH's default coding-agent prompt wording (the existing PS1 native-open row's oracle). */
  dshDefault: /\bcoding agent\b/i,
  modelFailure: 'STREAM_CLOSED',
  env: Object.freeze({ coreOff: 'FBTEST_PSC_CORE_OFF' }),
  services: Object.freeze({ instance: 'fishballInstance' }),
  textBlock: 'text',
  /** Harness waits only; none is a product oracle. */
  budget: Object.freeze({ waitMs: 30_000, pollMs: 100, settleMs: 1_500, heldMs: 15_000 }),
})
