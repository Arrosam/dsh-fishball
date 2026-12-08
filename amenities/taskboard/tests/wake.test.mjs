// wake.js (C §5 as v4 §5.1 rewrites it): eligibility partitions; see USE-CASES.md (WK-*). The entry texts:
// wake-notice.test.mjs (TBWN-*). v4 (the owner, 2026-12-09): there is no todo; by status alone only a work task's
// in_progress is eligible (WAKING); WAIT W4: never while a session waits. PW R1 b: an unlocked blocked task is eligible
// on its own (WK-DT-02). A watching task wakes when its watch fired or it has no arm (reopened), never while armed;
// its sessions only keep the wake quiet (WK-DT-03).
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { KIND, KIND_STATUSES, SESSION_MIXES, SESSION_STATE, STATUS, WAKING, kindTaskOf, sessionsOf, taskOf, unlockedBlock } from './unit/constants.mjs'
import { wake } from './unit/subject.mjs'

const eligible = (task, sessions = []) => wake.isEligible({ task, sessions })

/** C §5: a running, waiting or unknown attached session suppresses the task's wake. */
const unattended = (states) => !states.includes(SESSION_STATE.waiting) && !states.includes(SESSION_STATE.running) && !states.includes(SESSION_STATE.unknown)

/** Test data: a watching task's arm per watch state (v4 §2.1: {id, hookId, title, kind, state, armedAt, firedAt?}). */
const ARM = Object.freeze({ id: 'wa_fbtest', hookId: 'wh_fbtest', title: 'fbtest signal', kind: 'timer', armedAt: 0, dueAt: 1 })
const WATCH_STATES = Object.freeze({
  armed: Object.freeze({ watch: { ...ARM, state: 'armed' } }),
  fired: Object.freeze({ watch: { ...ARM, state: 'fired', firedAt: 1 } }),
  'no arm (reopened)': Object.freeze({}),
})
/** v4 §5.1: a watching task wakes while its watch fired or it has no arm; an armed one is quiet. */
const WATCH_WAKES = Object.freeze(['fired', 'no arm (reopened)'])

for (const [mix, states] of Object.entries(SESSION_MIXES)) {
  for (const status of KIND_STATUSES[KIND.work]) {
    const expected = WAKING.includes(status) && unattended(states)
    caseTest('WK-DT-01', status + ' / ' + mix, 'a ' + status + ' work task with sessions ' + mix + ' is ' + (expected ? '' : 'not ') + 'eligible', () => {
      assert.equal(eligible(taskOf(status), sessionsOf(states)), expected)
    })
  }
  // PW R1 b, R5 b: blocked × hook resolved × session mix. WK-DT-01's blocked rows are the unresolved column.
  caseTest('WK-DT-02', 'unlocked blocked / ' + mix, 'a blocked task whose hook resolved, with sessions ' + mix + ', is ' + (unattended(states) ? '' : 'not ') + 'eligible', () => {
    assert.equal(eligible(taskOf(STATUS.blocked, { block: unlockedBlock() }), sessionsOf(states)), unattended(states))
  })
  // v4 §1.2, §5.1: a watching task's status × watch state × session mix (a dropped one never wakes, whatever its arm).
  for (const status of KIND_STATUSES[KIND.watching]) {
    for (const [arm, extra] of Object.entries(WATCH_STATES)) {
      const expected = status === STATUS.watching && WATCH_WAKES.includes(arm) && unattended(states)
      caseTest('WK-DT-03', status + ' ' + arm + ' / ' + mix, 'a ' + status + ' watching task (' + arm + ') with sessions ' + mix + ' is ' + (expected ? '' : 'not ') + 'eligible', () => {
        assert.equal(eligible(kindTaskOf(KIND.watching, status, extra), sessionsOf(states)), expected)
      })
    }
  }
}

// WK-EP-04 (the fixed per-status entry texts) is retired: the wake prompt optimization (2026-12-08) replaced them with a
// "Why:" line and options by unit kind, observed at the scheduler seam in wake-notice.test.mjs (TBWN-*).
