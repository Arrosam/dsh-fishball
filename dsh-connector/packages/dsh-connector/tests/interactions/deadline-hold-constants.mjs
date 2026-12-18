/**
 * Fixture data of deadline-hold-cases.mjs and its worker extension (deadline-hold-extension.mjs): DSH
 * 0.3.0-rc.4's Host-side question deadline as these tests simulate it on an SDK without it.
 */
export const DEADLINE = Object.freeze({
  /** The root service the extension stubs `holdTimeout` on (rc.4: `userQuestions.holdTimeout(agent, id): boolean`). */
  service: 'userQuestions',
  method: 'holdTimeout',
  /** How the stubbed `holdTimeout` behaves: hold (rc.4 for a live id), false (rc.4 for an unknown id), throw, absent (rc.2). */
  mode: Object.freeze({ hold: 'hold', false: 'false', throw: 'throw', absent: 'absent' }),
  /** rc.4's codes: the deadline's own abort, and what a throwing holdTimeout carries here (a non-live caller). */
  timedOutCode: 'ASK_TIMED_OUT',
  throwCode: 'CALLER_NOT_LIVE',
  timedOutMessage: 'the question deadline passed before anyone held it (simulated rc.4 deadline)',
  throwMessage: 'simulated rc.4 holdTimeout failure',
  idPrefix: 'fbdl-deadline-',
  /** A deadline this suite lets pass (BVA: checked at twice its length), and one no case reaches. */
  shortMs: 1000,
  pastFactor: 2,
  longMs: 60000,
  scenario: 'ix-deadline-hold',
  extensionFile: 'deadline-hold-extension.mjs',
  /** The connector's warning style (logger.warn('%s (%s)', line, code)); the worker logs the format first. */
  warnType: 'warn',
  warnFormat: '%s (%s)',
  /** The deadline-hold failure line (the lead, 2026-12-19); its diagnostic is the thrown error's code. */
  holdFailedLine: "domain: a question's Host deadline could not be held",
  /** How the worker's log records logger.warn(format, line, code): the arguments joined by spaces. */
  loggedWarn: (line, code) => [DEADLINE.warnFormat, line, code].join(' '),
})

/** The CUA question shapes rc.4 asks with timeoutMs (dsh-cua's app-access approval; the first-use notice: one question, no intent). */
export const CUA = Object.freeze({
  allow: 'Allow for this session', deny: 'Deny', alwaysAllow: 'Always allow', alwaysDeny: 'Always deny',
  appAccess(name) {
    const options = [CUA.allow, CUA.deny, CUA.alwaysAllow, CUA.alwaysDeny].map((label) => ({ label }))
    return [{
      id: 'cua-app-access',
      question: `Allow computer use to launch if needed, read, capture, and control ${name}?`,
      detail: 'Computer use may read and control this application for this session.',
      options,
      intent: { kind: 'approval', approve: CUA.allow, reject: CUA.deny, remember: { approve: CUA.alwaysAllow, reject: CUA.alwaysDeny }, subject: { name } },
    }]
  },
  notice: (text) => [{ id: 'cua-first-use', question: 'Computer use is about to start ' + text, detail: 'The agent can see and operate your apps.', options: [{ label: 'OK' }] }],
  noticeAnswer: Object.freeze([{ id: 'cua-first-use', selected: ['OK'] }]),
  allowAnswer: Object.freeze([{ id: 'cua-app-access', selected: ['Allow for this session'] }]),
})
