/**
 * fishball-shared's `./session-running`, the waiting rule (the user's requirement of 2026-11-30, relayed
 * by the lead, "W-A"): a session that waits on the owner (a question, a plan review or a permission
 * prompt) reports `pendingInteraction: true` in its `sessions_list` summary. Rules under test:
 * - `sessionWaiting(summary)` is true exactly when `summary.pendingInteraction === true`, whatever
 *   `running` and `runningSubagents` say; false for malformed or non-object input;
 * - `sessionRunning(summary)` is false whenever `pendingInteraction === true` (warning beats spinning,
 *   DSH's sidebar); otherwise the old rule (`running === true` or `runningSubagents` an integer > 0);
 * - a `pendingInteraction` that is not exactly true (missing, 'true', 1, null, an object) is not waiting;
 * - `runningSubagents` is not reduced for subagents that wait: {running: false, runningSubagents: 2,
 *   pendingInteraction: false} is running;
 * - non-object summaries (null, undefined, a string, an array, even one carrying the fields) are
 *   neither running nor waiting.
 * The decision rows isolate child-only activity; the state walk checks root and idle waiting
 * and that later reads recover from waiting. The running threshold is covered in cases.mjs.
 * Every summary handed in is frozen.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import * as subject from 'fishball-shared/session-running'
import { ABSENT, SUMMARY_BASE } from './constants.mjs'

/** W-A: the summary's waiting field (K1 sessions_list summary). */
const WAITING_FIELD = 'pendingInteraction'
const show = (v) => (v === ABSENT ? 'absent' : JSON.stringify(v) ?? String(v))

/** A frozen summary; ABSENT leaves a field out. */
function summary(pendingInteraction, running, runningSubagents) {
  const s = { ...SUMMARY_BASE }
  if (running !== ABSENT) s.running = running
  if (runningSubagents !== ABSENT) s.runningSubagents = runningSubagents
  if (pendingInteraction !== ABSENT) s[WAITING_FIELD] = pendingInteraction
  return Object.freeze(s)
}
/** Both answers are exactly the expected booleans. */
function assertBoth(input, { running, waiting }, what) {
  assert.equal(subject.sessionRunning(input), running, 'sessionRunning: ' + what)
  assert.equal(subject.sessionWaiting(input), waiting, 'sessionWaiting: ' + what)
}

/** SW-DT-01: waiting overrides independent sources of activity; absence is legacy-compatible. */
const DECISION = Object.freeze([
  { row: 4, pending: true, running: false, count: 2, waiting: true, runs: false },
  { row: 8, pending: false, running: false, count: 2, waiting: false, runs: true },
  { row: 12, pending: ABSENT, running: false, count: 2, waiting: false, runs: true },
])

/** SW-EP-01: pendingInteraction values that are not exactly true (W-A). */
const NOT_TRUE = Object.freeze([['the string "true"', 'true'], ['the number 1', 1], ['null', null], ['an object', Object.freeze({})]])

/** SW-EP-02: non-object summaries; the array carries the fields, so only its kind refuses it. */
const NOT_OBJECTS = Object.freeze([
  [2, 'null', null], [3, 'a string', 'pendingInteraction'], [4, 'the number 1', 1], [5, 'true', true],
  ['symbol', 'a symbol', Symbol('summary')],
  [7, 'an array carrying running and pendingInteraction', Object.freeze(Object.assign([], { running: true, runningSubagents: 2, [WAITING_FIELD]: true }))],
])

export function registerSessionWaitingCases() {
  // ================================================================ SW-DT-01
  // A waiting subagent still contributes to a non-waiting root (row 8).
  DECISION.forEach((d) => {
    caseTest('SW-DT-01', d.row, `pendingInteraction ${show(d.pending)} × running ${d.running} × runningSubagents ${d.count} → ${d.waiting ? 'waiting' : 'not waiting'}, ${d.runs ? 'running' : 'not running'}`, () => {
      assertBoth(summary(d.pending, d.running, d.count), { running: d.runs, waiting: d.waiting }, show(d))
    })
  })

  // ================================================================ SW-EP-01: not exactly true
  NOT_TRUE.forEach(([label, value], i) => {
    caseTest('SW-EP-01', i + 1, `pendingInteraction ${label} is not waiting; the running rule applies as before`, () => {
      assertBoth(summary(value, true, 0), { running: true, waiting: false }, label + ', running true')
    })
  })
  caseTest('SW-EP-01', 'missing', 'a summary without pendingInteraction (an older connector) is never waiting', () => {
    assertBoth(summary(ABSENT, true, 0), { running: true, waiting: false }, 'running')
    assertBoth(summary(ABSENT, false, 0), { running: false, waiting: false }, 'idle')
  })
  caseTest('SW-EP-01', 'malformed counts', 'a malformed fractional child count does not suppress waiting', () => {
    assertBoth(summary(true, false, 0.5), { running: false, waiting: true }, 'fractional child count')
  })

  // ================================================================ SW-EP-02: not an object
  NOT_OBJECTS.forEach(([row, label, value]) => {
    caseTest('SW-EP-02', row, `a summary that is ${label}: neither running nor waiting, no throw`, () => {
      assertBoth(value, { running: false, waiting: false }, label)
    })
  })
  caseTest('SW-EP-02', 'empty object', 'an empty summary {} is neither running nor waiting', () => {
    assertBoth(Object.freeze({}), { running: false, waiting: false }, '{}')
  })

  // ================================================================ SW-ST-01: one session over reads
  caseTest('SW-ST-01', 'walk', 'one session over reads: running → waiting (question) → running (answered) → idle → waiting (idle root) → idle', () => {
    const steps = [
      [summary(false, true, 0), { running: true, waiting: false }, 'its turn runs'],
      [summary(true, true, 0), { running: false, waiting: true }, 'it asks a question'],
      [summary(false, true, 1), { running: true, waiting: false }, 'answered, it runs on'],
      [summary(false, false, 0), { running: false, waiting: false }, 'its turn ended'],
      [summary(true, false, 0), { running: false, waiting: true }, 'a plan review waits'],
      [summary(false, false, 0), { running: false, waiting: false }, 'withdrawn'],
    ]
    for (const [input, expected, why] of steps) assertBoth(input, expected, why)
  })
}
