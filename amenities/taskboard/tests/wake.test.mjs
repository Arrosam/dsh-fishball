// wake.js (C §5): eligibility partitions; see USE-CASES.md (WK-*). The entry texts: wake-notice.test.mjs (TBWN-*).
// NTW (the user, 2026-12-02): by status alone only in_progress is eligible (WAKING); a todo task wakes only while an
// owner instruction stands (PW, a system row); WAIT W4: never while a session waits. PW R1 b: an unlocked blocked task
// is eligible on its own (WK-DT-02).
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { SESSION_MIXES, SESSION_STATE, STATUS, STATUSES, WAKING, sessionsOf, taskOf, unlockedBlock } from './unit/constants.mjs'
import { wake } from './unit/subject.mjs'

const eligible = (task, sessions = []) => wake.isEligible({ task, sessions })

/** C §5: a running, waiting or unknown attached session suppresses the task's wake. */
const unattended = (states) => !states.includes(SESSION_STATE.waiting) && !states.includes(SESSION_STATE.running) && !states.includes(SESSION_STATE.unknown)
for (const [mix, states] of Object.entries(SESSION_MIXES)) {
  for (const status of STATUSES) {
    const expected = WAKING.includes(status) && unattended(states)
    caseTest('WK-DT-01', status + ' / ' + mix, 'a ' + status + ' task with sessions ' + mix + ' is ' + (expected ? '' : 'not ') + 'eligible', () => {
      assert.equal(eligible(taskOf(status), sessionsOf(states)), expected)
    })
  }
  // PW R1 b, R5 b: blocked × hook resolved × session mix. WK-DT-01's blocked rows are the unresolved column.
  caseTest('WK-DT-02', 'unlocked blocked / ' + mix, 'a blocked task whose hook resolved, with sessions ' + mix + ', is ' + (unattended(states) ? '' : 'not ') + 'eligible', () => {
    assert.equal(eligible(taskOf(STATUS.blocked, { block: unlockedBlock() }), sessionsOf(states)), unattended(states))
  })
}

// WK-EP-04 (the fixed per-status entry texts) is retired: the wake prompt optimization (2026-12-08) replaced them with a
// "Why:" line and options by unit kind, observed at the scheduler seam in wake-notice.test.mjs (TBWN-*).
