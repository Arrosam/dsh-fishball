/**
 * fishball-shared's `./session-running`: whether a connector `sessions_list` summary counts as running
 * (DSH's sidebar spinner) and whether it waits on the owner (DSH's warning dot, which beats the
 * spinner), the one rule fishball-core's running-session list and fishball-taskboard's session state
 * both apply. Black box: the module is imported by its published name; every expected value is in
 * constants.mjs with its source. Every summary is frozen, so a write to it would throw, and each
 * row checks both predicates for exactly `true` / `false`. Row labels keep the old case ids.
 *
 * - SR-UC-01: exports, SESSION_RUNNING's frozen fields, imports nothing;
 * - SR-DT-01: activity without waiting: running × runningSubagents (omitted fields, the count's
 *   boundaries, malformed counts and root flags, background jobs);
 * - SW-DT-01: waiting precedence: pendingInteraction exactly true beats every activity source;
 * - SW-EP-02: malformed input is neither running nor waiting;
 * - SW-ST-01: one session over successive reads.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import * as subject from 'fishball-shared/session-running'
import { EXPORTS, FIELD, JOB_FIELDS, SESSION_RUNNING, SUMMARY_BASE } from './constants.mjs'
import { PublishedModule, assertDeepFrozen } from '../support/module.mjs'

/**
 * A frozen summary from named fields (`running`, `subagents`, `pending`); a field not named is
 * absent, as from an older connector. `extra` adds other members.
 */
function summary({ running, subagents, pending } = {}, extra = {}) {
  const fields = { ...SUMMARY_BASE, ...extra }
  for (const [name, value] of [[FIELD.running, running], [FIELD.subagents, subagents], [FIELD.pending, pending]]) {
    if (value !== undefined) fields[name] = value
  }
  return Object.freeze(fields)
}

/** Outcomes: [running, waiting]. */
const IDLE = Object.freeze([false, false])
const RUNS = Object.freeze([true, false])
const WAITS = Object.freeze([false, true])

/** Each row is [label, input, [running, waiting]]; asserts the whole table, listing every mismatch. */
function assertTable(rows) {
  const wrong = rows.flatMap(([label, input, [running, waiting]]) => {
    const actual = [subject.sessionRunning(input), subject.sessionWaiting(input)]
    return actual[0] === running && actual[1] === waiting ? [] : [`${label}: [running, waiting] = ${actual}`]
  })
  assert.deepEqual(wrong, [])
}

export function registerSessionRunningCases() {
  // ================================================================ SR-UC-01: the module
  caseTest('SR-UC-01', 'module', `session-running exports exactly ${EXPORTS.join(', ')}; SESSION_RUNNING has R2's fields, deeply frozen; it imports nothing`, () => {
    assert.deepEqual(Object.keys(subject).sort(), [...EXPORTS].sort())
    for (const [key, value] of Object.entries(SESSION_RUNNING)) assert.equal(subject.SESSION_RUNNING[key], value, key)
    assertDeepFrozen(subject.SESSION_RUNNING, 'SESSION_RUNNING')
    new PublishedModule('session-running').assertImportsNothing()
  })

  // ================================================================ SR-DT-01: activity, nothing waiting
  caseTest('SR-DT-01', 'activity', 'running === true or an integer runningSubagents > 0 runs; omitted fields read 0; malformed values and job members never count', () => {
    assertTable([
      ['DT row 1: root runs, count omitted', summary({ running: true }), RUNS],
      ['DT row 4: root idle, count omitted', summary({ running: false }), IDLE],
      ['DT row 9: root flag omitted, count 1', summary({ subagents: 1 }), RUNS],
      ['BVA: count -1', summary({ running: false, subagents: -1 }), IDLE],
      ['BVA: count 0', summary({ running: false, subagents: 0 }), IDLE],
      ['BVA: count 1', summary({ running: false, subagents: 1 }), RUNS],
      ['BVA: count MAX_SAFE_INTEGER', summary({ running: false, subagents: Number.MAX_SAFE_INTEGER }), RUNS],
      ['BVA: count 0.5', summary({ running: false, subagents: 0.5 }), IDLE],
      ...[['"1"', '1'], ['NaN', Number.NaN], ['true', true], ['null', null], ['Infinity', Number.POSITIVE_INFINITY], ['an object', Object.freeze({ count: 1 })], ['[1]', Object.freeze([1])]]
        .map(([label, value]) => [`EP-01: count ${label}`, summary({ running: false, subagents: value }), IDLE]),
      ['EP-01: a running root with a malformed count', summary({ running: true, subagents: 0.5 }), RUNS],
      ...[['1', 1], ['"true"', 'true'], ['null', null], ['an object', Object.freeze({})]]
        .map(([label, value]) => [`EP-02: root flag ${label}`, summary({ running: value, subagents: 0 }), IDLE]),
      ['EP-04: job members on an idle summary', summary({ running: false, subagents: 0 }, JOB_FIELDS), IDLE],
      ['EP-04: job members beside a running subagent', summary({ running: false, subagents: 1 }, JOB_FIELDS), RUNS],
    ])
  })

  // ================================================================ SW-DT-01: waiting beats running
  caseTest('SW-DT-01', 'waiting', 'pendingInteraction exactly true waits and is never running; any other value leaves the running rule as before', () => {
    assertTable([
      ['child-only activity, waiting', summary({ pending: true, running: false, subagents: 2 }), WAITS],
      ['root running, waiting', summary({ pending: true, running: true, subagents: 0 }), WAITS],
      ['fractional count, waiting', summary({ pending: true, running: false, subagents: 0.5 }), WAITS],
      ['child-only activity, pending false (a waiting child still counts)', summary({ pending: false, running: false, subagents: 2 }), RUNS],
      ['child-only activity, pending omitted', summary({ running: false, subagents: 2 }), RUNS],
      ['idle, pending omitted', summary({ running: false, subagents: 0 }), IDLE],
      ...[['"true"', 'true'], ['1', 1], ['null', null], ['an object', Object.freeze({})]]
        .map(([label, value]) => [`EP-01: pending ${label}, root running`, summary({ pending: value, running: true, subagents: 0 }), RUNS]),
    ])
  })

  // ================================================================ SW-EP-02: malformed input
  caseTest('SW-EP-02', 'malformed', 'no summary, a scalar, a symbol, an array carrying the fields, or {} is neither running nor waiting, without throwing', () => {
    const fieldArray = Object.freeze(Object.assign([], { [FIELD.running]: true, [FIELD.subagents]: 2, [FIELD.pending]: true }))
    assertTable([
      ['no argument', undefined, IDLE],
      ['null', null, IDLE],
      ['a string', FIELD.pending, IDLE],
      ['the number 1', 1, IDLE],
      ['true', true, IDLE],
      ['a symbol', Symbol('summary'), IDLE],
      ['an array carrying running and pendingInteraction', fieldArray, IDLE],
      ['{}', Object.freeze({}), IDLE],
    ])
  })

  // ================================================================ SW-ST-01: one session over reads
  caseTest('SW-ST-01', 'walk', 'one session over reads: running → waiting (question) → running (answered) → idle → waiting (idle root) → idle', () => {
    assertTable([
      ['its turn runs', summary({ pending: false, running: true, subagents: 0 }), RUNS],
      ['it asks a question', summary({ pending: true, running: true, subagents: 0 }), WAITS],
      ['answered, it runs on', summary({ pending: false, running: true, subagents: 1 }), RUNS],
      ['its turn ended', summary({ pending: false, running: false, subagents: 0 }), IDLE],
      ['a plan review waits', summary({ pending: true, running: false, subagents: 0 }), WAITS],
      ['withdrawn', summary({ pending: false, running: false, subagents: 0 }), IDLE],
    ])
  })
}
