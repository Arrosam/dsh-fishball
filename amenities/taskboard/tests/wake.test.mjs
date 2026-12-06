// wake.js (C §5): eligibility partitions and the exact fixed entry texts; see USE-CASES.md (WK-*).
// NTW (the user, 2026-12-02): by status alone only in_progress is eligible (WAKING); a todo task wakes only while an
// owner instruction stands (PW, a system row); WAIT W4: never while a session waits. PW R1 b: an unlocked blocked task
// is eligible on its own (WK-DT-02).
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { ENTRY_HEAD, HOSTILE_TITLE, PERCENT, SESSION_MIXES, SESSION_STATE, STATUS, STATUSES, TASK_ID, WAKE_TEXT, WAKING, sessionsOf, taskOf, unlockedBlock } from './unit/constants.mjs'
import { wake } from './unit/subject.mjs'

const json = (v) => JSON.stringify(v)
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

// EP: the fixed entry texts (V3: the head "- Task <id> <title> (<status>):", no percent).
const ENTRIES = Object.freeze([
  ['todo', STATUS.todo, {}, [], WAKE_TEXT.todo, [WAKE_TEXT.inProgress, WAKE_TEXT.noAttachment]],
  ['unlocked blocked', STATUS.blocked, { block: unlockedBlock() }, [], WAKE_TEXT.blocked, [WAKE_TEXT.todo, WAKE_TEXT.inProgress]],
  ['in_progress attached', STATUS.inProgress, {}, [SESSION_STATE.idle], WAKE_TEXT.inProgress, [WAKE_TEXT.todo, WAKE_TEXT.noAttachment]],
  ['in_progress none', STATUS.inProgress, {}, [], WAKE_TEXT.inProgress + WAKE_TEXT.noAttachment, [WAKE_TEXT.todo]],
])
for (const [label, status, extra, states, text, absent] of ENTRIES) {
  caseTest('WK-EP-04', label, 'the ' + label + ' entry: the head with the quoted title and exactly ' + json(text), () => {
    const entry = wake.wakeEntry({ task: taskOf(status, { title: HOSTILE_TITLE, ...extra }), sessions: sessionsOf(states) })
    assert.equal(typeof entry, 'string')
    assert.ok(entry.includes(ENTRY_HEAD(TASK_ID, HOSTILE_TITLE, status)), 'the head: ' + entry)
    assert.ok(!entry.includes(PERCENT), 'no percent: ' + entry)
    assert.equal(entry.split(text).length - 1, 1, 'the fixed text once: ' + entry)
    for (const other of absent) assert.ok(!entry.includes(other), 'not the other instruction: ' + json(other))
  })
}
