// rules.js (C §3.1): the full manual status-transition decision table (6 sources × 6 targets × 7
// session mixes), allowedTargets and forcedInProgress; see unit/USE-CASES.md (RL-*).
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { CODE, SESSION_MIXES, SESSION_STATE, STATUS, STATUSES, TASK_ID, sessionsOf, taskOf } from './unit/constants.mjs'
import { expectedAllowed, expectedCode, expectedForced, sorted } from './unit/oracle.mjs'
import { constants, rules } from './unit/subject.mjs'

const json = (v) => JSON.stringify(v)
const MIXES = Object.entries(SESSION_MIXES)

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
      const code = expectedCode(from, to, states)
      caseTest('RL-DT-01', from + ' → ' + to + ' / ' + mix, from + ' → ' + to + ' with sessions ' + mix + ': ' + (code ?? (to === from ? 'no-op (allowed)' : 'allowed')), () => {
        const sessions = sessionsOf(states)
        const out = rules.transitionRefusal({ task: taskOf(from), to, sessions })
        if (code === undefined) { assert.equal(out, undefined, 'allowed: ' + json(out)); return }
        assert.equal(out?.ok, false, json(out))
        assert.equal(out.code, code, json(out))
        assert.deepEqual([out.taskId, out.from, out.to], [TASK_ID, from, to])
        assert.deepEqual(sorted(out.allowed), sorted(expectedAllowed(from, states)), 'allowed: ' + json(out.allowed))
        assert.ok(!out.allowed.includes(STATUS.inProgress), 'allowed never lists in_progress')
        assert.equal(typeof out.hint, 'string')
        assert.ok(out.hint.trim().length > 0, 'a recovery hint')
        if (code === CODE.stillRunning) {
          assert.deepEqual(sorted((out.sessions ?? []).map((s) => s.sessionId)), sorted(sessions.filter((s) => s.state === SESSION_STATE.running).map((s) => s.sessionId)), 'sessions lists exactly the running ones: ' + json(out.sessions))
        }
      })
    }
  }
}

for (const from of STATUSES) {
  for (const [mix, states] of MIXES) {
    caseTest('RL-DT-02', from + ' / ' + mix, 'allowedTargets of a ' + from + ' task with sessions ' + mix + ' = ' + json(expectedAllowed(from, states)), () => {
      const out = rules.allowedTargets(taskOf(from), sessionsOf(states))
      assert.deepEqual(sorted(out), sorted(expectedAllowed(from, states)))
    })
    caseTest('RL-DT-03', from + ' / ' + mix, 'forcedInProgress of a ' + from + ' task with sessions ' + mix + ' = ' + expectedForced(from, states), () => {
      assert.equal(rules.forcedInProgress(taskOf(from), sessionsOf(states)), expectedForced(from, states))
    })
  }
}

// ST: one task's path through the rules (C §3.1 rules 1, 3, 4, 7): todo → (attach, host) in_progress →
// running locks it → stopped, leave to awaiting_review → done → reopen to todo; never in_progress by hand.
caseTest('RL-ST-01', 'path', 'a task path: manual start refused, running lock, leave when stopped, reopen to todo, never in_progress by hand', () => {
  const step = (from, to, states) => rules.transitionRefusal({ task: taskOf(from), to, sessions: sessionsOf(states) })
  assert.equal(step(STATUS.todo, STATUS.inProgress, [])?.code, CODE.startViaAttach)
  assert.equal(rules.forcedInProgress(taskOf(STATUS.todo), sessionsOf([SESSION_STATE.running])), true)
  assert.equal(step(STATUS.inProgress, STATUS.done, [SESSION_STATE.running])?.code, CODE.stillRunning)
  assert.equal(step(STATUS.inProgress, STATUS.awaitingReview, [SESSION_STATE.idle]), undefined)
  assert.equal(step(STATUS.awaitingReview, STATUS.done, [SESSION_STATE.idle]), undefined)
  assert.equal(step(STATUS.done, STATUS.todo, []), undefined)
  assert.equal(step(STATUS.done, STATUS.inProgress, [SESSION_STATE.idle])?.code, CODE.inProgressViaRunning)
  assert.equal(rules.forcedInProgress(taskOf(STATUS.inProgress), sessionsOf([SESSION_STATE.running])), false, 'already in_progress: nothing to force')
})
