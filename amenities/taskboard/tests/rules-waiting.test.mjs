// WAIT (the user's decisions of 2026-11-30, relayed by the lead, W4–W6): the pure rules with a waiting
// attached session (SESSION_STATE.waiting): every manual change refused SESSIONS_WAITING_FOR_OWNER (allowed [],
// a hint, sessions = the waiting ones), ahead of SESSIONS_STILL_RUNNING; a requested in_progress keeps its own
// codes; allowedTargets []; rule 1 (forcedInProgress) off while one waits; never eligible to wake. See
// USE-CASES.md (RW-*). Oracle derived from the requirements only.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { CODE, SESSION_STATE, STATUS, STATUSES, TASK_ID, sessionsOf, taskOf } from './unit/constants.mjs'
import { expectedAllowed, expectedCode, sorted } from './unit/oracle.mjs'
import { rules, wake } from './unit/subject.mjs'

const json = (v) => JSON.stringify(v)
const S = SESSION_STATE
/** The mixes with a waiting session (W1: waiting beats running), and the contrast mixes without one. */
const WAITING_MIXES = Object.freeze({
  waiting: [S.waiting], 'idle+waiting': [S.idle, S.waiting], 'running+waiting': [S.running, S.waiting],
  'unknown+waiting': [S.unknown, S.waiting], 'waiting+waiting': [S.waiting, S.waiting],
})

/** W5: the code a manual from → to gets while a session waits. */
function waitingCode(from, to) {
  if (to === from) return undefined
  if (to === STATUS.inProgress) return from === STATUS.todo ? CODE.startViaAttach : CODE.inProgressViaRunning
  return CODE.waitingForOwner
}

for (const from of STATUSES) {
  for (const [mix, states] of Object.entries(WAITING_MIXES)) {
    for (const to of STATUSES) {
      const code = waitingCode(from, to)
      caseTest('RW-DT-01', from + ' → ' + to + ' / ' + mix, from + ' → ' + to + ' with sessions ' + mix + ': ' + (code ?? 'no-op'), () => {
        const sessions = sessionsOf(states)
        const out = rules.transitionRefusal({ task: taskOf(from), to, sessions })
        if (code === undefined) { assert.equal(out, undefined, 'a no-op: ' + json(out)); return }
        assert.equal(out?.ok, false, json(out))
        assert.equal(out.code, code, json(out))
        assert.deepEqual([out.taskId, out.from, out.to], [TASK_ID, from, to])
        assert.deepEqual(out.allowed, [], 'allowed is [] while a session waits: ' + json(out.allowed))
        assert.equal(typeof out.hint, 'string')
        assert.ok(out.hint.trim().length > 0, 'a recovery hint')
        if (code === CODE.waitingForOwner) {
          const waiting = sessions.filter((s) => s.state === S.waiting).map((s) => ({ bindingId: s.bindingId, sessionId: s.sessionId }))
          const got = (out.sessions ?? []).map((s) => ({ bindingId: s.bindingId, sessionId: s.sessionId }))
          assert.deepEqual(sorted(got.map(json)), sorted(waiting.map(json)), 'sessions are exactly the waiting ones: ' + json(out.sessions))
        }
      })
    }
    caseTest('RW-DT-02', from + ' / ' + mix, 'allowedTargets of a ' + from + ' task with sessions ' + mix + ' is []', () => {
      assert.deepEqual([...rules.allowedTargets(taskOf(from), sessionsOf(states))], [])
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
