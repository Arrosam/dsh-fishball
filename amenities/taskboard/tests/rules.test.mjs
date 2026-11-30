// rules.js (C §3.1, the user's status table of 2026-11-30): the full manual status-transition decision table
// (6 sources × 6 targets × 7 session mixes), allowedTargets and forcedInProgress; see USE-CASES.md (RL-*).
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { CODE, SESSION_MIXES, SESSION_STATE, STATUS, STATUSES, sessionsOf, taskOf } from './unit/constants.mjs'
import { assertTransition, expectedAllowed, expectedCode, expectedForced, sorted } from './unit/oracle.mjs'
import { constants, rules } from './unit/subject.mjs'

const json = (v) => JSON.stringify(v)
const MIXES = Object.entries(SESSION_MIXES)
const outcome = (from, to, states) => expectedCode(from, to, states) ?? (to === from ? 'no-op (allowed)' : 'allowed')

caseTest('RL-EP-01', 'constants', 'src/constants.js exports STATUS, SESSION_STATE and TRANSITION_CODE with the contract values', () => {
  assert.deepEqual({ ...constants.STATUS }, { ...STATUS })
  assert.deepEqual({ ...constants.SESSION_STATE }, { ...SESSION_STATE })
  assert.deepEqual(sorted(Object.values(constants.TRANSITION_CODE)), sorted(Object.values(CODE)))
  // WAIT (the user, 2026-11-30): a task blocked by a waiting session carries blockedReason waiting_for_owner.
  assert.equal(constants.BLOCKED_REASON?.waitingForOwner, 'waiting_for_owner', 'BLOCKED_REASON.waitingForOwner')
  assert.equal(constants.BLOCKED_REASON?.routineExpired, 'routine_expired', 'BLOCKED_REASON.routineExpired')
})

for (const from of STATUSES) {
  for (const [mix, states] of MIXES) {
    for (const to of STATUSES) {
      caseTest('RL-DT-01', from + ' → ' + to + ' / ' + mix, from + ' → ' + to + ' with sessions ' + mix + ': ' + outcome(from, to, states), () => {
        assertTransition(rules, from, to, states)
      })
    }
    caseTest('RL-DT-02', from + ' / ' + mix, 'allowedTargets of a ' + from + ' task with sessions ' + mix + ' = ' + json(expectedAllowed(from, states)), () => {
      assert.deepEqual(sorted(rules.allowedTargets(taskOf(from), sessionsOf(states))), sorted(expectedAllowed(from, states)))
    })
    caseTest('RL-DT-03', from + ' / ' + mix, 'forcedInProgress of a ' + from + ' task with sessions ' + mix + ' = ' + expectedForced(from, states), () => {
      assert.equal(rules.forcedInProgress(taskOf(from), sessionsOf(states)), expectedForced(from, states))
    })
  }
}

// ST: one task's path through the rules (C §3.1 rules 1-5, the 2026-11-30 table): todo → (attach, host)
// in_progress → running locks it → stopped, leave to awaiting_review → done ⇄ dropped; a closed task never goes
// back to an open status by hand (only the owner's Reopen does), never in_progress by hand.
caseTest('RL-ST-01', 'path', '(updated, ST31) a task path: manual start refused, todo → blocked refused (allowed [dropped]), running lock (closing still allowed), leave when stopped, done ⇄ dropped, no manual way back to open', () => {
  const step = (from, to, states) => rules.transitionRefusal({ task: taskOf(from), to, sessions: sessionsOf(states) })
  assert.equal(step(STATUS.todo, STATUS.inProgress, [])?.code, CODE.startViaAttach)
  // The user's table of 2026-11-30 (later revision): todo leaves by hand only to dropped.
  const toBlocked = step(STATUS.todo, STATUS.blocked, [])
  assert.deepEqual([toBlocked?.code, toBlocked?.allowed], [CODE.notAllowed, [STATUS.dropped]], 'no manual todo → blocked: ' + json(toBlocked))
  assert.equal(step(STATUS.todo, STATUS.dropped, []), undefined)
  assert.equal(rules.forcedInProgress(taskOf(STATUS.todo), sessionsOf([SESSION_STATE.running])), true)
  // Updated, ST31: closing is never locked; leaving to awaiting_review is (allowed then lists only done, dropped).
  assert.equal(step(STATUS.inProgress, STATUS.done, [SESSION_STATE.running]), undefined, 'in_progress → done while running (closing)')
  const locked = step(STATUS.inProgress, STATUS.awaitingReview, [SESSION_STATE.running])
  assert.deepEqual([locked?.code, sorted(locked?.allowed ?? [])], [CODE.stillRunning, sorted([STATUS.done, STATUS.dropped])], json(locked))
  assert.equal(step(STATUS.inProgress, STATUS.awaitingReview, [SESSION_STATE.idle]), undefined)
  assert.equal(step(STATUS.awaitingReview, STATUS.done, [SESSION_STATE.idle]), undefined)
  assert.equal(step(STATUS.done, STATUS.dropped, [SESSION_STATE.running]), undefined, 'a closed task has no session lock')
  assert.equal(step(STATUS.dropped, STATUS.done, [SESSION_STATE.idle]), undefined)
  assert.equal(step(STATUS.done, STATUS.todo, [])?.code, CODE.notAllowed, 'back to todo only by the owner\'s Reopen')
  assert.equal(step(STATUS.done, STATUS.inProgress, [SESSION_STATE.idle])?.code, CODE.inProgressViaRunning)
  assert.equal(rules.forcedInProgress(taskOf(STATUS.inProgress), sessionsOf([SESSION_STATE.running])), false, 'already in_progress: nothing to force')
  assert.equal(rules.forcedInProgress(taskOf(STATUS.done), sessionsOf([SESSION_STATE.running])), false, 'running never moves a closed task')
})
