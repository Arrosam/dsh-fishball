/**
 * Oracle values of fishball-shared's `./session-running` cases. Sources, never session-running.js's code:
 * - R1 (the user, 2026-11-29, relayed by the lead): the connector's `sessions_list` summaries carry
 *   `running` (boolean: the root turn runs) and `runningSubagents` (integer: the session's direct
 *   subagents running now). DSH's sidebar spinner rule: a session counts as running when
 *   `running === true` OR `runningSubagents` is an integer > 0. A missing field reads 0; a
 *   non-integer value (0.5, '1', NaN, true, null) does not count, nor does a negative one. Background
 *   jobs are not reported and do not count;
 * - R2: the rule lives once in fishball-shared, export `./session-running` (session-running.js):
 *   `sessionRunning(summary) → boolean` and the frozen data `SESSION_RUNNING` =
 *   {runningField: 'running', subagentsField: 'runningSubagents', noSubagents: 0}. It imports nothing.
 *   sessionRunning tolerates undefined / null / non-object summaries (false);
 * - fishball-shared's README ("Today there are three" modules) and core's contracts/targets.d.ts
 *   (`runningSessions`: "`running` or `runningSubagents` > 0, as DSH's sidebar spinner").
 */
import path from 'node:path'

/** fishball-shared's own folder (tests/session-running/ → the package root). */
const PACKAGE_DIR = path.join(import.meta.dirname, '..', '..')

export const SUBJECT = Object.freeze({
  specifier: 'fishball-shared/session-running',
  exportKey: './session-running',
  exportFile: './session-running.js',
  file: path.join(PACKAGE_DIR, 'session-running.js'),
  manifest: path.join(PACKAGE_DIR, 'package.json'),
})

/** R2 and W-A (2026-11-30: the new export sessionWaiting): the module's exports. */
export const EXPORTS = Object.freeze(['SESSION_RUNNING', 'sessionRunning', 'sessionWaiting'])
/** R2: SESSION_RUNNING's exact value. */
export const SESSION_RUNNING = Object.freeze({ runningField: 'running', subagentsField: 'runningSubagents', noSubagents: 0 })

/** A field the summary does not carry (an older connector, or no root flag). */
export const ABSENT = Symbol('field absent')

/** The `running` flag's classes (R1: only `true` counts). */
const RUN = Object.freeze({ yes: Object.freeze(['true', true]), no: Object.freeze(['false', false]), absent: Object.freeze(['absent', ABSENT]) })

/**
 * SR-DT-01: running (true / false / absent) × runningSubagents (absent / 0 / 1). Running iff
 * running is true or the count is 1.
 */
export const DECISION = Object.freeze([RUN.yes, RUN.no, RUN.absent].flatMap(([runLabel, running]) => [['absent', ABSENT], ['0', 0], ['1', 1]].map(([countLabel, runningSubagents]) => Object.freeze({
  runLabel, running, countLabel, runningSubagents, expected: running === true || runningSubagents === 1,
}))))

/** SR-BVA-01: the "> 0" edge and the integer edge (R1 / the task's BVA list). `counts`: true iff a positive integer. */
export const BOUNDS = Object.freeze([
  Object.freeze({ label: '-1', value: -1, counts: false }),
  Object.freeze({ label: '0', value: 0, counts: false }),
  Object.freeze({ label: '1', value: 1, counts: true }),
  Object.freeze({ label: '2', value: 2, counts: true }),
  Object.freeze({ label: 'MAX_SAFE_INTEGER', value: Number.MAX_SAFE_INTEGER, counts: true }),
  Object.freeze({ label: '0.5', value: 0.5, counts: false }),
])

/** SR-EP-01: malformed runningSubagents kinds (R1: a non-integer value does not count). */
export const MALFORMED_COUNTS = Object.freeze([
  ['numeric string "1"', '1'],
  ['NaN', Number.NaN],
  ['boolean true', true],
  ['null', null],
  ['1.5', 1.5],
  ['Infinity', Number.POSITIVE_INFINITY],
  ['an object', Object.freeze({ count: 1 })],
  ['an array [1]', Object.freeze([1])],
  ['empty string', ''],
].map(([label, value]) => Object.freeze({ label, value })))

/** SR-EP-02: `running` values other than true (R1: `running === true`), with no subagents. */
export const NOT_TRUE_RUNNING = Object.freeze([
  ['the number 1', 1],
  ['the string "true"', 'true'],
  ['null', null],
  ['an object', Object.freeze({})],
].map(([label, value]) => Object.freeze({ label, value })))

/** SR-EP-03: summaries that are not objects (R2: tolerated, false). `noArgument` is the call with no argument. */
export const NOT_OBJECTS = Object.freeze([
  ['undefined', undefined],
  ['null', null],
  ['a string', 'running'],
  ['the number 1', 1],
  ['true', true],
  ['false', false],
  ['a symbol', Symbol('summary')],
].map(([label, value]) => Object.freeze({ label, value })))

/**
 * SR-EP-04 (R1: background jobs do not count): test data, field names the connector does not define,
 * standing for job activity a summary might carry; none makes an otherwise idle session running.
 */
export const JOB_FIELDS = Object.freeze({ runningJobs: 3, backgroundJobs: 2, jobs: Object.freeze([Object.freeze({ id: 'fbtest-job', running: true })]) })

/** Test data: a summary's other members (K1 sessions_list summary). */
export const SUMMARY_BASE = Object.freeze({ sessionId: 'session-fbtest-running', title: 'fbtest session' })
