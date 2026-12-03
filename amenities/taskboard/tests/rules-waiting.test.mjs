// WAIT (the user's decisions of 2026-11-30, relayed by the lead, W4–W6; the status table of the same day): the pure
// rules with a waiting attached session (SESSION_STATE.waiting): on an OPEN task every manual change refused
// SESSIONS_WAITING_FOR_OWNER (allowed = the row's closing targets, ST31; a hint, sessions = the waiting ones), except
// a closing move the row lists (done / dropped, ST31: closing detaches every session), ahead of SESSIONS_STILL_RUNNING; a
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
  // Updated, NTW (the user, 2026-12-02: "todo tasks should not wake Fishball"): the idle contrast holds for in_progress
  // only; a todo task is not eligible with idle sessions either.
  const eligible = status === STATUS.inProgress
  caseTest('RW-EP-02', status + ' blockedReason', (eligible ? 'contrast: a ' + status + ' task with only idle sessions is eligible' : '(updated, NTW) a todo task with only idle sessions is not eligible either'), () => {
    assert.equal(wake.isEligible({ task: taskOf(status), sessions: sessionsOf([S.idle]), now: 0 }), eligible)
  })
}
// W5 contrast: once no session waits, the ordinary table applies again (the same oracle as RL-DT-01).
caseTest('RW-ST-01', 'wait ends', '(updated, ST31) one blocked task: waiting → every change but closing SESSIONS_WAITING_FOR_OWNER (done / dropped allowed); the wait ends (idle) → the table again; running → SESSIONS_STILL_RUNNING on awaiting_review', () => {
  const step = (to, states) => rules.transitionRefusal({ task: taskOf(STATUS.blocked), to, sessions: sessionsOf(states) })
  // Updated, ST31: the locks hold awaiting_review; done / dropped (closing) stay allowed under every lock.
  assert.equal(step(STATUS.awaitingReview, [S.waiting])?.code, CODE.waitingForOwner)
  assert.equal(step(STATUS.done, [S.waiting]), undefined, 'closing while waiting')
  assert.equal(step(STATUS.awaitingReview, [S.running, S.waiting])?.code, CODE.waitingForOwner, 'waiting takes precedence over running')
  assert.equal(step(STATUS.awaitingReview, [S.idle]), expectedCode(STATUS.blocked, STATUS.awaitingReview, [S.idle]))
  assert.deepEqual(sorted(rules.allowedTargets(taskOf(STATUS.blocked), sessionsOf([S.idle]))), sorted(expectedAllowed(STATUS.blocked, [S.idle])))
  assert.equal(step(STATUS.awaitingReview, [S.running])?.code, CODE.stillRunning)
  assert.equal(step(STATUS.dropped, [S.running]), undefined, 'closing while running')
})
