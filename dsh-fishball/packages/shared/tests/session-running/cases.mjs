/**
 * fishball-shared's `./session-running`: the one rule for whether a connector `sessions_list` summary
 * counts as running (DSH's sidebar spinner rule: `running === true` or `runningSubagents` an integer
 * > 0), which fishball-core's running-session list and fishball-taskboard's session state both apply
 * (the user, 2026-11-29: R1, R2). Black box: the module is imported by its published name
 * (`fishball-shared/session-running`) and its manifest export is read; every expected value is in
 * constants.mjs with its source. Every summary handed in is frozen, so a write to it would throw.
 * The index of ids and techniques is ../README.md.
 *
 * - SR-UC-01: the export, the exports, SESSION_RUNNING's frozen value, data only (imports nothing);
 * - SR-DT-01: running (true / false / absent) × runningSubagents (absent / 0 / 1);
 * - SR-BVA-01: runningSubagents -1, 0, 1, 2, MAX_SAFE_INTEGER, 0.5, under running false and true;
 * - SR-EP-01: malformed runningSubagents kinds count as 0 (running false: false; running true: true);
 * - SR-EP-02: a `running` other than true does not count;
 * - SR-EP-03: non-object summaries, and no argument, are false;
 * - SR-EP-04: background-job members do not count.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { caseTest } from 'fishball-test-helpers/cases'
import * as subject from 'fishball-shared/session-running'
import { ABSENT, BOUNDS, DECISION, EXPORTS, JOB_FIELDS, MALFORMED_COUNTS, NOT_OBJECTS, NOT_TRUE_RUNNING, SESSION_RUNNING, SUBJECT, SUMMARY_BASE } from './constants.mjs'
// The same "imports nothing" source check as UI-UC-07 (one definition of an import form).
import { DATA_ONLY } from '../ui-seam/constants.mjs'

const FUNCTION = 'function'
const label = (value) => (value === ABSENT ? 'absent' : typeof value === 'symbol' ? String(value) : JSON.stringify(value) ?? String(value))

/** A frozen sessions_list summary with the oracle's field names; ABSENT leaves a field out. */
function summary(running, runningSubagents, extra = {}) {
  const s = { ...SUMMARY_BASE, ...extra }
  if (running !== ABSENT) s[SESSION_RUNNING.runningField] = running
  if (runningSubagents !== ABSENT) s[SESSION_RUNNING.subagentsField] = runningSubagents
  return Object.freeze(s)
}
/** sessionRunning(input) is exactly the boolean `expected` (not merely truthy/falsy). */
function assertRunning(input, expected, what) {
  assert.equal(typeof subject.sessionRunning, FUNCTION, 'sessionRunning is a function')
  assert.equal(subject.sessionRunning(input), expected, what)
}
/** Paths of every object reachable from `value` that is not frozen. */
const unfrozen = (value, at) => (value === null || typeof value !== 'object' ? [] : [...(Object.isFrozen(value) ? [] : [at]), ...Object.entries(value).flatMap(([k, v]) => unfrozen(v, at + '.' + k))])

export function registerSessionRunningCases() {
  // ================================================================ SR-UC-01: the module
  caseTest('SR-UC-01', 'main', `fishball-shared exports ${SUBJECT.exportKey} → ${SUBJECT.exportFile}`, () => {
    const manifest = JSON.parse(fs.readFileSync(SUBJECT.manifest, 'utf8'))
    assert.equal(manifest.exports?.[SUBJECT.exportKey], SUBJECT.exportFile)
  })
  caseTest('SR-UC-01', 'exports', `session-running exports exactly ${EXPORTS.join(', ')}; sessionRunning is a function`, () => {
    assert.deepEqual(Object.keys(subject).sort(), [...EXPORTS].sort())
    assert.equal(typeof subject.sessionRunning, FUNCTION)
  })
  // W-A (2026-11-30): SESSION_RUNNING may gain the field name 'pendingInteraction'; only these three are asserted.
  caseTest('SR-UC-01', 'SESSION_RUNNING', 'SESSION_RUNNING has runningField running, subagentsField runningSubagents, noSubagents 0, deeply frozen', () => {
    for (const [key, value] of Object.entries(SESSION_RUNNING)) assert.equal(subject.SESSION_RUNNING[key], value, key)
    assert.deepEqual(unfrozen(subject.SESSION_RUNNING, 'SESSION_RUNNING'), [])
  })
  caseTest('SR-UC-01', 'immutable', 'a write to SESSION_RUNNING is refused (strict mode) and changes nothing', () => {
    assert.throws(() => { subject.SESSION_RUNNING.noSubagents = 1 }, TypeError)
    assert.throws(() => { subject.SESSION_RUNNING.extra = SESSION_RUNNING.runningField }, TypeError)
    for (const [key, value] of Object.entries(SESSION_RUNNING)) assert.equal(subject.SESSION_RUNNING[key], value, key)
  })
  caseTest('SR-UC-01', 'data only', 'session-running imports nothing', () => {
    const code = fs.readFileSync(SUBJECT.file, 'utf8').replace(DATA_ONLY.blockComment, '').replace(DATA_ONLY.lineComment, '')
    assert.deepEqual(DATA_ONLY.importForms.filter((form) => form.test(code)).map(String), [])
  })

  // ================================================================ SR-DT-01: running × runningSubagents
  DECISION.forEach((d, i) => {
    caseTest('SR-DT-01', i + 1, `running ${d.runLabel} × runningSubagents ${d.countLabel} → ${d.expected ? 'running' : 'not running'}`, () => {
      assertRunning(summary(d.running, d.runningSubagents), d.expected, `running ${d.runLabel}, runningSubagents ${d.countLabel}`)
    })
  })

  // ================================================================ SR-BVA-01: the count's edges
  let bva = 0
  for (const running of [false, true]) {
    for (const b of BOUNDS) {
      const expected = running || b.counts
      caseTest('SR-BVA-01', ++bva, `running ${running} × runningSubagents ${b.label} → ${expected ? 'running' : 'not running'}`, () => {
        assertRunning(summary(running, b.value), expected, `runningSubagents ${b.label}`)
      })
    }
  }

  // ================================================================ SR-EP-01: malformed counts
  MALFORMED_COUNTS.forEach((m, i) => {
    caseTest('SR-EP-01', i + 1, `running false × runningSubagents ${m.label} does not count (reads 0): not running`, () => {
      assertRunning(summary(false, m.value), false, m.label)
    })
  })
  caseTest('SR-EP-01', 'root runs', 'running true is running whatever malformed runningSubagents it carries', () => {
    for (const m of MALFORMED_COUNTS) assertRunning(summary(true, m.value), true, m.label)
  })
  caseTest('SR-EP-01', 'field only', 'a summary with no running flag runs on runningSubagents alone: 1 → running, a malformed one → not', () => {
    assertRunning(summary(ABSENT, 1), true, 'runningSubagents 1')
    for (const m of MALFORMED_COUNTS) assertRunning(summary(ABSENT, m.value), false, m.label)
  })

  // ================================================================ SR-EP-02: running other than true
  NOT_TRUE_RUNNING.forEach((r, i) => {
    caseTest('SR-EP-02', i + 1, `running ${r.label} (not true) with runningSubagents 0 or absent: not running`, () => {
      assertRunning(summary(r.value, 0), false, r.label + ', 0')
      assertRunning(summary(r.value, ABSENT), false, r.label + ', absent')
    })
  })

  // ================================================================ SR-EP-03: not an object
  NOT_OBJECTS.forEach((n, i) => {
    caseTest('SR-EP-03', i + 1, `a summary that is ${n.label} is tolerated: false, no throw`, () => {
      assertRunning(n.value, false, label(n.value))
    })
  })
  caseTest('SR-EP-03', 'no argument', 'sessionRunning() with no argument is false', () => {
    assert.equal(subject.sessionRunning(), false)
  })
  caseTest('SR-EP-03', 'empty object', 'an empty summary {} (neither field) is not running', () => {
    assertRunning(Object.freeze({}), false, '{}')
  })

  // ================================================================ SR-EP-04: background jobs
  caseTest('SR-EP-04', 'jobs', 'job members on an idle summary (running false, runningSubagents 0 or absent) do not make it running', () => {
    assertRunning(summary(false, 0, JOB_FIELDS), false, 'running false, runningSubagents 0, jobs')
    assertRunning(summary(false, ABSENT, JOB_FIELDS), false, 'running false, no runningSubagents, jobs')
  })
  caseTest('SR-EP-04', 'jobs and a subagent', 'job members change nothing when a subagent runs: still running', () => {
    assertRunning(summary(false, 1, JOB_FIELDS), true, 'running false, runningSubagents 1, jobs')
  })
}
