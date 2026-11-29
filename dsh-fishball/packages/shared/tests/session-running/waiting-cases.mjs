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
 * Techniques: UC (SW-UC-01), DT (SW-DT-01: pendingInteraction × running × runningSubagents), EP
 * (SW-EP-01 not-exactly-true flags, SW-EP-02 non-objects, SW-EP-03 waiting subagents), BVA (SW-BVA-01
 * runningSubagents 0 / 1 under pendingInteraction true and false), ST (SW-ST-01 one session over reads).
 * Every summary handed in is frozen.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import * as subject from 'fishball-shared/session-running'
import { ABSENT, SUMMARY_BASE } from './constants.mjs'

const FUNCTION = 'function'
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
  assert.equal(typeof subject.sessionWaiting, FUNCTION, 'sessionWaiting is a function')
  assert.equal(subject.sessionRunning(input), running, 'sessionRunning: ' + what)
  assert.equal(subject.sessionWaiting(input), waiting, 'sessionWaiting: ' + what)
}

/** SW-DT-01: pendingInteraction (true / false / absent) × running (true / false) × runningSubagents (0 / 2). */
const DECISION = Object.freeze([true, false, ABSENT].flatMap((pending) => [true, false].flatMap((running) => [0, 2].map((count) => Object.freeze({
  pending, running, count,
  waiting: pending === true,
  // W-A: waiting beats running; otherwise the old rule.
  runs: pending !== true && (running === true || count > 0),
})))))

/** SW-EP-01: pendingInteraction values that are not exactly true (W-A). */
const NOT_TRUE = Object.freeze([['the string "true"', 'true'], ['the number 1', 1], ['null', null], ['an object', Object.freeze({})], ['false', false]])

/** SW-EP-02: non-object summaries; the array carries the fields, so only its kind refuses it. */
const NOT_OBJECTS = Object.freeze([
  ['undefined', undefined], ['null', null], ['a string', 'pendingInteraction'], ['the number 1', 1], ['true', true],
  ['an empty array', Object.freeze([])],
  ['an array carrying running and pendingInteraction', Object.freeze(Object.assign([], { running: true, runningSubagents: 2, [WAITING_FIELD]: true }))],
])

export function registerSessionWaitingCases() {
  // ================================================================ SW-UC-01: the export
  caseTest('SW-UC-01', 'export', 'session-running exports sessionWaiting, a function answering a boolean', () => {
    assert.equal(typeof subject.sessionWaiting, FUNCTION)
    assert.equal(subject.sessionWaiting(summary(true, false, 0)), true)
    assert.equal(subject.sessionWaiting(summary(false, false, 0)), false)
  })
  caseTest('SW-UC-01', 'question', 'a session asking the owner (running false, no subagents, pendingInteraction true): waiting, not running', () => {
    assertBoth(summary(true, false, 0), { running: false, waiting: true }, 'asking')
  })
  caseTest('SW-UC-01', 'warning beats spinning', 'a session whose root turn runs and that waits on a permission prompt: waiting, not running', () => {
    assertBoth(summary(true, true, ABSENT), { running: false, waiting: true }, 'running and waiting')
  })
  caseTest('SW-UC-01', 'no argument', 'sessionWaiting() with no argument is false', () => {
    assert.equal(subject.sessionWaiting(), false)
  })

  // ================================================================ SW-DT-01
  DECISION.forEach((d, i) => {
    caseTest('SW-DT-01', i + 1, `pendingInteraction ${show(d.pending)} × running ${d.running} × runningSubagents ${d.count} → ${d.waiting ? 'waiting' : 'not waiting'}, ${d.runs ? 'running' : 'not running'}`, () => {
      assertBoth(summary(d.pending, d.running, d.count), { running: d.runs, waiting: d.waiting }, show(d))
    })
  })

  // ================================================================ SW-BVA-01: the "> 0" edge under both flags
  for (const pending of [true, false]) {
    for (const [label, count, counts] of [['0', 0, false], ['1', 1, true], ['MAX_SAFE_INTEGER', Number.MAX_SAFE_INTEGER, true], ['-1', -1, false]]) {
      const runs = pending !== true && counts
      caseTest('SW-BVA-01', `pending ${pending} × ${label}`, `running false × runningSubagents ${label} × pendingInteraction ${pending} → ${runs ? 'running' : 'not running'}, ${pending ? 'waiting' : 'not waiting'}`, () => {
        assertBoth(summary(pending, false, count), { running: runs, waiting: pending }, label)
      })
    }
  }

  // ================================================================ SW-EP-01: not exactly true
  NOT_TRUE.forEach(([label, value], i) => {
    caseTest('SW-EP-01', i + 1, `pendingInteraction ${label} is not waiting; the running rule applies as before`, () => {
      assertBoth(summary(value, true, 0), { running: true, waiting: false }, label + ', running true')
      assertBoth(summary(value, false, 1), { running: true, waiting: false }, label + ', subagents 1')
      assertBoth(summary(value, false, 0), { running: false, waiting: false }, label + ', idle')
    })
  })
  caseTest('SW-EP-01', 'missing', 'a summary without pendingInteraction (an older connector) is never waiting', () => {
    assertBoth(summary(ABSENT, true, 0), { running: true, waiting: false }, 'running')
    assertBoth(summary(ABSENT, false, 0), { running: false, waiting: false }, 'idle')
  })
  caseTest('SW-EP-01', 'malformed counts', 'pendingInteraction true with a malformed runningSubagents (missing, "1", NaN, null): waiting, not running', () => {
    for (const count of [ABSENT, '1', Number.NaN, null, 0.5]) assertBoth(summary(true, false, count), { running: false, waiting: true }, show(count))
  })

  // ================================================================ SW-EP-02: not an object
  NOT_OBJECTS.forEach(([label, value], i) => {
    caseTest('SW-EP-02', i + 1, `a summary that is ${label}: neither running nor waiting, no throw`, () => {
      assertBoth(value, { running: false, waiting: false }, label)
    })
  })
  caseTest('SW-EP-02', 'empty object', 'an empty summary {} is neither running nor waiting', () => {
    assertBoth(Object.freeze({}), { running: false, waiting: false }, '{}')
  })

  // ================================================================ SW-EP-03: waiting subagents still count
  caseTest('SW-EP-03', 'subagents', '{running: false, runningSubagents: 2, pendingInteraction: false} is running (a child waiting on a permission still runs)', () => {
    assertBoth(summary(false, false, 2), { running: true, waiting: false }, 'two subagents')
  })
  caseTest('SW-EP-03', 'independent', 'sessionWaiting depends on pendingInteraction alone: every running / runningSubagents mix gives the same answer', () => {
    for (const running of [true, false, ABSENT]) {
      for (const count of [0, 1, 5, ABSENT, -1]) {
        assert.equal(subject.sessionWaiting(summary(true, running, count)), true, show([running, count]))
        assert.equal(subject.sessionWaiting(summary(false, running, count)), false, show([running, count]))
      }
    }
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
