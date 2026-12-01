// wake.js (C §5): eligibility partitions and the exact fixed entry texts; see unit/USE-CASES.md (WK-*).
// NTW (the user, 2026-12-02: "todo tasks should not wake Fishball"): only in_progress is eligible; a todo task never
// is, with or without a routine (WAKING = [in_progress]).
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { HOSTILE_TITLE, ROUTINE_DATA as D, SESSION_MIXES, SESSION_STATE, STATUS, STATUSES, TASK_ID, WAKE_TEXT, WAKING, sessionsOf, taskOf } from './unit/constants.mjs'
import { constants, wake } from './unit/subject.mjs'

const json = (v) => JSON.stringify(v)
const unlimited = Object.freeze({ maxWakesPerDay: D.smallest, minIntervalSeconds: null, durationSeconds: null, startAt: D.now, expiresAt: null, period: D.period })
const expiring = Object.freeze({ ...unlimited, durationSeconds: D.durationSeconds, expiresAt: D.now })
const eligible = ({ task, sessions = [], routine, now = D.now }) => wake.isEligible({ task, sessions, routine, now })
const ROUTINES = Object.freeze({ none: undefined, unlimited, 'not yet expired': expiring })

// DT: status × session mix (no hold, no routine)
for (const status of STATUSES) {
  for (const [mix, states] of Object.entries(SESSION_MIXES)) {
    const expected = WAKING.includes(status) && !states.includes(SESSION_STATE.running) && !states.includes(SESSION_STATE.unknown)
    caseTest('WK-DT-01', status + ' / ' + mix, 'a ' + status + ' task with sessions ' + mix + ' is ' + (expected ? '' : 'not ') + 'eligible', () => {
      assert.equal(eligible({ task: taskOf(status), sessions: sessionsOf(states) }), expected)
    })
  }
}
// EP: hold, routine, blockedReason
for (const status of WAKING) {
  caseTest('WK-EP-01', status + ' hold', 'an imported ' + status + ' task with hold is not eligible', () => assert.equal(eligible({ task: taskOf(status, { hold: true }) }), false))
  for (const [label, routine] of Object.entries(ROUTINES)) {
    caseTest('WK-EP-02', status + ' ' + label, 'a ' + status + ' task with routine ' + label + ' (before expiry) is eligible', () => assert.equal(eligible({ task: taskOf(status), routine, now: D.now - 1 }), true))
  }
  caseTest('WK-BVA-01', status + ' at expiry', 'a ' + status + ' task whose routine expires at now is not eligible', () => assert.equal(eligible({ task: taskOf(status), routine: expiring, now: D.now }), false))
  caseTest('WK-BVA-01', status + ' after expiry', 'a ' + status + ' task 1 ms after expiry is not eligible', () => assert.equal(eligible({ task: taskOf(status), routine: expiring, now: D.now + 1 }), false))
}
// Updated, NTW: on in_progress (todo is never eligible, so a todo row would not isolate the reason).
caseTest('WK-EP-03', 'blockedReason', '(updated, NTW) an in_progress task carrying blockedReason routine_expired is not eligible', () => assert.equal(eligible({ task: taskOf(STATUS.inProgress, { blockedReason: 'routine_expired' }) }), false))

// NTW EP: a todo task is never eligible, whatever its routine (none / unlimited / expiring), its sessions (none /
// idle) or the clock (before the expiry, at it); contrast: an in_progress task in the same cell is eligible unless expired.
for (const [label, routine] of Object.entries(ROUTINES)) {
  for (const [mix, states] of [['none', SESSION_MIXES.none], ['idle', SESSION_MIXES.idle]]) {
    for (const [when, now] of [['before expiry', D.now - 1], ['at now', D.now]]) {
      // C §6: a routine with an expiresAt at or before now is expired; then in_progress is not eligible either.
      const expired = typeof routine?.expiresAt === 'number' && now >= routine.expiresAt
      caseTest('WK-EP-05', label + ' / ' + mix + ' / ' + when, 'a todo task with routine ' + label + ', sessions ' + mix + ', ' + when + ' is never eligible (contrast: an in_progress task in the same cell is ' + (expired ? 'not ' : '') + 'eligible)', () => {
        assert.equal(eligible({ task: taskOf(STATUS.todo), sessions: sessionsOf(states), routine, now }), false)
        assert.equal(eligible({ task: taskOf(STATUS.inProgress), sessions: sessionsOf(states), routine, now }), !expired, 'contrast: in_progress')
      })
    }
  }
}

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
