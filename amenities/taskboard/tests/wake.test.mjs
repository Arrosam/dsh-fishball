// wake.js (C §5): eligibility partitions and the exact fixed entry texts; see USE-CASES.md (WK-*).
// NTW (the user, 2026-12-02): by status alone only in_progress is eligible (WAKING = [in_progress]); a todo task wakes
// only while an owner instruction stands (PW, the owner, 2026-12-05: a system row). PW R1 b: an unlocked blocked task
// is eligible on its own (WK-DT-02).
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { ENTRY_HEAD, HOSTILE_TITLE, PERCENT, SESSION_MIXES, SESSION_STATE, STATUS, STATUSES, TASK_ID, WAKE_GAP_MS, WAKE_TEXT, WAKING, sessionsOf, taskOf, unlockedBlock } from './unit/constants.mjs'
import { constants, wake } from './unit/subject.mjs'

const json = (v) => JSON.stringify(v)
const eligible = (task, sessions = []) => wake.isEligible({ task, sessions })

/** C §5: a running, waiting or unknown attached session suppresses the task's wake. */
const unattended = (states) => !states.includes(SESSION_STATE.waiting) && !states.includes(SESSION_STATE.running) && !states.includes(SESSION_STATE.unknown)
// DT: status × session mix
for (const status of STATUSES) {
  for (const [mix, states] of Object.entries(SESSION_MIXES)) {
    const expected = WAKING.includes(status) && unattended(states)
    caseTest('WK-DT-01', status + ' / ' + mix, 'a ' + status + ' task with sessions ' + mix + ' is ' + (expected ? '' : 'not ') + 'eligible', () => {
      assert.equal(eligible(taskOf(status), sessionsOf(states)), expected)
    })
  }
}
// PW R1 b, R5 b (DT): blocked × hook resolved × session mix. WK-DT-01's blocked rows are the unresolved column.
for (const [mix, states] of Object.entries(SESSION_MIXES)) {
  const expected = unattended(states)
  caseTest('WK-DT-02', 'unlocked blocked / ' + mix, 'a blocked task whose hook resolved, with sessions ' + mix + ', is ' + (expected ? '' : 'not ') + 'eligible', () => {
    assert.equal(eligible(taskOf(STATUS.blocked, { block: unlockedBlock() }), sessionsOf(states)), expected)
  })
}

// EP: the fixed entry texts
const entryOf = (status, states) => wake.wakeEntry({ task: taskOf(status, { title: HOSTILE_TITLE }), sessions: sessionsOf(states) })
function assertEntry(entry, status, text, absent) {
  assert.equal(typeof entry, 'string')
  assert.ok(entry.includes(ENTRY_HEAD(TASK_ID, HOSTILE_TITLE, status)), 'V3: the head "- Task <id> <title> (<status>):": ' + entry)
  assert.ok(!entry.includes(PERCENT), 'V3: no percent: ' + entry)
  assert.ok(entry.includes(text), 'the fixed text: ' + entry)
  assert.equal(entry.split(text).length - 1, 1, 'the fixed text once')
  for (const other of absent) assert.ok(!entry.includes(other), 'not the other instruction: ' + json(other))
}
// The todo entry is carried while an owner instruction stands (PW, the owner, 2026-12-05; the lead's wording).
caseTest('WK-EP-04', 'todo', '(updated, PW) a todo entry: id, quoted title, exactly the todo instruction ("… Until it leaves todo, the owner\'s instruction wakes you again after each of your turns. You may also mark it dropped.")', () => assertEntry(entryOf(STATUS.todo, []), STATUS.todo, WAKE_TEXT.todo, [WAKE_TEXT.inProgress, WAKE_TEXT.noAttachment]))
caseTest('WK-EP-04', 'unlocked blocked', 'PW R1 b: an unlocked blocked entry: the blocked head and exactly "' + WAKE_TEXT.blocked + '"', () => {
  const entry = wake.wakeEntry({ task: taskOf(STATUS.blocked, { title: HOSTILE_TITLE, block: unlockedBlock() }), sessions: [] })
  assertEntry(entry, STATUS.blocked, WAKE_TEXT.blocked, [WAKE_TEXT.todo, WAKE_TEXT.inProgress])
})
caseTest('WK-EP-06', 'exported texts', '(updated, PW) wake.js exports WAKE_TEXT whose todo, in_progress and blocked entries are the required texts verbatim, keyed by constants.js STATUS; constants.js SCHEDULE.wakeGapMs is ' + WAKE_GAP_MS, () => {
  assert.equal(wake.WAKE_TEXT?.[constants.STATUS.todo], WAKE_TEXT.todo)
  assert.equal(wake.WAKE_TEXT?.[constants.STATUS.inProgress], WAKE_TEXT.inProgress)
  assert.equal(wake.WAKE_TEXT?.[constants.STATUS.blocked], WAKE_TEXT.blocked)
  assert.equal(constants.SCHEDULE?.wakeGapMs, WAKE_GAP_MS)
})
caseTest('WK-EP-04', 'in_progress attached', 'an in_progress entry with an idle attachment: the in_progress instruction, no "attach first"', () => assertEntry(entryOf(STATUS.inProgress, [SESSION_STATE.idle]), STATUS.inProgress, WAKE_TEXT.inProgress, [WAKE_TEXT.todo, WAKE_TEXT.noAttachment]))
caseTest('WK-EP-04', 'in_progress none', 'an in_progress entry with no attachment: the in_progress instruction followed by " Attach a session first if continuing."', () => {
  const entry = entryOf(STATUS.inProgress, [])
  assertEntry(entry, STATUS.inProgress, WAKE_TEXT.inProgress + WAKE_TEXT.noAttachment, [WAKE_TEXT.todo])
})