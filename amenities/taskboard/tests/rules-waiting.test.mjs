// WAIT (the user's decisions of 2026-11-30, relayed by the lead, W4–W6; the status table of the same day): the pure
// rules with a waiting attached session (SESSION_STATE.waiting): on an OPEN task every manual change refused
// SESSIONS_WAITING_FOR_OWNER (allowed [], a hint, sessions = the waiting ones), ahead of SESSIONS_STILL_RUNNING; a
// requested in_progress keeps its own codes; a CLOSED task has no session lock (its table row applies);
// allowedTargets accordingly; rule 1 (forcedInProgress) off while one waits; never eligible to wake. See
// USE-CASES.md (RW-*). Oracle derived from the requirements only (unit/oracle.mjs).
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { CODE, SESSION_STATE, STATUS, STATUSES, sessionsOf, taskOf } from './unit/constants.mjs'
import { assertTransition, expectedAllowed, expectedCode, sorted } from './unit/oracle.mjs'
import { rules, wake } from './unit/subject.mjs'

const json = (v) => JSON.stringify(v)
const S = SESSION_STATE
/** The mixes with a waiting session (W1: waiting beats running). */
const WAITING_MIXES = Object.freeze({
  waiting: [S.waiting], 'idle+waiting': [S.idle, S.waiting], 'running+waiting': [S.running, S.waiting],
  'unknown+waiting': [S.unknown, S.waiting], 'waiting+waiting': [S.waiting, S.waiting],
})

for (const from of STATUSES) {
  for (const [mix, states] of Object.entries(WAITING_MIXES)) {
    for (const to of STATUSES) {
      caseTest('RW-DT-01', from + ' → ' + to + ' / ' + mix, from + ' → ' + to + ' with sessions ' + mix + ': ' + (expectedCode(from, to, states) ?? (to === from ? 'no-op' : 'allowed')), () => {
        assertTransition(rules, from, to, states)
      })
    }
    caseTest('RW-DT-02', from + ' / ' + mix, 'allowedTargets of a ' + from + ' task with sessions ' + mix + ' = ' + json(expectedAllowed(from, states)), () => {
      assert.deepEqual(sorted(rules.allowedTargets(taskOf(from), sessionsOf(states))), sorted(expectedAllowed(from, states)))
    })
    caseTest('RW-DT-03', from + ' / ' + mix, 'forcedInProgress of a ' + from + ' task with sessions ' + mix + ' is false (rule 1 off while one waits)', () => {
      assert.equal(rules.forcedInProgress(taskOf(from), sessionsOf(states)), false)
    })
  }
}
// W4: a task with a waiting session is not eligible, even before the scheduler moved it (todo / in_progress).
for (const status of [STATUS.todo, STATUS.inProgress]) {
  for (const [mix, states] of Object.entries(WAITING_MIXES)) {
    caseTest('RW-EP-01', status + ' / ' + mix, 'a ' + status + ' task with sessions ' + mix + ' is not eligible to wake', () => {
      assert.equal(wake.isEligible({ task: taskOf(status), sessions: sessionsOf(states), now: 0 }), false)
    })
  }
  caseTest('RW-EP-02', status + ' blockedReason', 'contrast: a ' + status + ' task with only idle sessions is eligible (a stale blockedReason waiting_for_owner on a non-blocked task is no expiry)', () => {
    assert.equal(wake.isEligible({ task: taskOf(status), sessions: sessionsOf([S.idle]), now: 0 }), true)
  })
}
// W5 contrast: once no session waits, the ordinary table applies again (the same oracle as RL-DT-01).
caseTest('RW-ST-01', 'wait ends', 'one blocked task: waiting → every change SESSIONS_WAITING_FOR_OWNER; the wait ends (idle) → blocked → done allowed; running → SESSIONS_STILL_RUNNING', () => {
  const step = (to, states) => rules.transitionRefusal({ task: taskOf(STATUS.blocked), to, sessions: sessionsOf(states) })
  assert.equal(step(STATUS.done, [S.waiting])?.code, CODE.waitingForOwner)
  assert.equal(step(STATUS.done, [S.running, S.waiting])?.code, CODE.waitingForOwner, 'waiting takes precedence over running')
  assert.equal(step(STATUS.done, [S.idle]), expectedCode(STATUS.blocked, STATUS.done, [S.idle]))
  assert.deepEqual(sorted(rules.allowedTargets(taskOf(STATUS.blocked), sessionsOf([S.idle]))), sorted(expectedAllowed(STATUS.blocked, [S.idle])))
  assert.equal(step(STATUS.done, [S.running])?.code, CODE.stillRunning)
})
