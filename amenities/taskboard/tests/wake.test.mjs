// wake.js (C §5): eligibility partitions and the exact fixed entry texts; see unit/USE-CASES.md (WK-*).
// NTW (the user, 2026-12-02: "todo tasks should not wake Fishball"): only in_progress is eligible; a todo task never
// is, with or without a routine (WAKING = [in_progress]).
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { HOSTILE_TITLE, SESSION_MIXES, SESSION_STATE, STATUS, STATUSES, TASK_ID, WAKE_TEXT, WAKING, sessionsOf, taskOf } from './unit/constants.mjs'
import { constants, wake } from './unit/subject.mjs'

const json = (v) => JSON.stringify(v)
const eligible = (task, sessions = []) => wake.isEligible({ task, sessions })

// DT: status × session mix (no hold)
for (const status of STATUSES) {
  for (const [mix, states] of Object.entries(SESSION_MIXES)) {
    const expected = WAKING.includes(status) && !states.includes(SESSION_STATE.waiting) && !states.includes(SESSION_STATE.running) && !states.includes(SESSION_STATE.unknown)
    caseTest('WK-DT-01', status + ' / ' + mix, 'a ' + status + ' task with sessions ' + mix + ' is ' + (expected ? '' : 'not ') + 'eligible', () => {
      assert.equal(eligible(taskOf(status), sessionsOf(states)), expected)
    })
  }
}
// Explicitly unlocking a block creates active work; holding an imported task prevents waking.
caseTest('WK-EP-01', 'hold', 'an imported in-progress task with hold is ineligible', () => {
  assert.equal(eligible(taskOf(STATUS.inProgress, { hold: true })), false)
})
const unlocked = taskOf(STATUS.blocked, { block: { unlockedAt: 1 } })
caseTest('WK-EP-03', 'unlocked', 'a satisfied authored block is active even while its status remains blocked', () => {
  assert.equal(eligible(unlocked, sessionsOf([SESSION_STATE.idle])), true)
  assert.equal(eligible({ ...unlocked, hold: true }), false)
})

// EP: the fixed entry texts
const entryOf = (status, states) => wake.wakeEntry({ task: taskOf(status, { title: HOSTILE_TITLE }), sessions: sessionsOf(states) })
function assertEntry(entry, text, absent) {
  assert.equal(typeof entry, 'string')
  assert.ok(entry.includes(TASK_ID), 'the task id: ' + entry)
  assert.ok(entry.includes(JSON.stringify(HOSTILE_TITLE)), 'the title quoted as a JSON string: ' + entry)
  assert.ok(entry.includes(text), 'the fixed text: ' + entry)
  assert.equal(entry.split(text).length - 1, 1, 'the fixed text once')
  for (const other of absent) assert.ok(!entry.includes(other), 'not the other instruction: ' + json(other))
}
// The todo entry is now carried only by the owner's Reopen wake (NTW); its text is the user's of 2026-12-02.
caseTest('WK-EP-04', 'todo', '(updated, NTW) a todo entry: id, quoted title, exactly the todo instruction ("… to start it; … A todo task does not wake you again. You may also mark it dropped.")', () => assertEntry(entryOf(STATUS.todo, []), WAKE_TEXT.todo, [WAKE_TEXT.inProgress, WAKE_TEXT.noAttachment]))
caseTest('WK-EP-06', 'exported todo text', 'NTW: wake.js exports WAKE_TEXT whose todo entry is the required text verbatim, and constants.js STATUS.todo keys it', () => {
  assert.equal(wake.WAKE_TEXT?.[constants.STATUS.todo], WAKE_TEXT.todo)
  assert.equal(wake.WAKE_TEXT?.[constants.STATUS.inProgress], WAKE_TEXT.inProgress)
})
caseTest('WK-EP-04', 'in_progress attached', 'an in_progress entry with an idle attachment: the in_progress instruction, no "attach first"', () => assertEntry(entryOf(STATUS.inProgress, [SESSION_STATE.idle]), WAKE_TEXT.inProgress, [WAKE_TEXT.todo, WAKE_TEXT.noAttachment]))
caseTest('WK-EP-04', 'in_progress none', 'an in_progress entry with no attachment: the in_progress instruction followed by " Attach a session first if continuing."', () => {
  const entry = entryOf(STATUS.inProgress, [])
  assertEntry(entry, WAKE_TEXT.inProgress + WAKE_TEXT.noAttachment, [WAKE_TEXT.todo])
})
