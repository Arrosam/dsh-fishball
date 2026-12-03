// System rows of the user's status decisions of 2026-11-30 (C §3.1 table, rules 0-6, §6 expiry): Fishball's manual
// moves cell by cell (6 × 6, idle sessions) and the board view's allowed list; closed tasks never moved by running or
// waiting sessions and still movable by hand between done and dropped; the host's moves of every open status by a
// running or a waiting session, the wait's end, rework from awaiting_review; routine expiry per status (only
// in_progress changes, one notice "<from> → <to> …" or "stays <status> …", done / dropped silent) and expiry after a
// wait. One booted DSH with the fake core; see USE-CASES.md (TBT-*). Oracle values from system/constants.mjs only.
import assert from 'node:assert/strict'
import { sleep, until } from 'fishball-test-helpers/wait'
import { BLOCKED_REASON, CLOSED_STATUSES, CODE, EXPIRY, FIXTURE, MS_PER_SECOND, OPEN_STATUSES, SESSION_STATE, STATUS, TABLE, TARGET, TOOL, WAIT, WAITING, WAKE_TEXT } from './system/constants.mjs'
import { statusChange, refused, row, setWorker } from './system/cases.mjs'
import { answered, ask, blockedByWait, stateIs, taskAt, todoWith, waitingFrom, whenBlocked } from './system/waiting.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-status-table')
const ALL = Object.freeze([...OPEN_STATUSES, ...CLOSED_STATUSES])
const sorted = (list) => [...list].sort()
/** C §3.1 rule 2 / rule 5: the code of a manual from → to with no lock, or undefined when allowed or a no-op. */
function codeOf(from, to) {
  if (to === from) return undefined
  if (to === STATUS.inProgress) return from === STATUS.todo ? CODE.startViaAttach : CODE.inProgressViaRunning
  return TABLE[from].includes(to) ? undefined : CODE.notAllowed
}
/** The session `s` runs (pendingInteraction false) and the task reads it running. */
async function run(tb, id, s) {
  await setWorker(tb, s, { running: true, pendingInteraction: false })
  return tb.taskWhen(id, stateIs(s, SESSION_STATE.running), 'the session runs')
}
/** The session `s` waits on the owner and the task reads it waiting. */
async function wait(tb, id, s) {
  await ask(tb, s)
  return tb.taskWhen(id, stateIs(s, SESSION_STATE.waiting), 'the session waits')
}
const SESSION_MOVES = Object.freeze([['running', run], ['waiting', wait]])
/** The task's status, version and activity length: what a host move would change. */
const footprint = (t) => [t.status, t.version, t.activity?.length]

// ================================================================= A: the manual table, 6 × 6 with idle sessions (DT)
for (const from of ALL) {
  for (const to of ALL) {
    const code = codeOf(from, to)
    row(world, 'TBT-DT-01', from + ' → ' + to, 'taskboard_update ' + from + ' → ' + to + ' with an idle attached session: ' + (code ?? (to === from ? 'a same-status write is atomic' : 'allowed (version + 1)')), async (tb) => {
      const { id } = await taskAt(tb, from, from + ' to ' + to)
      const before = await tb.task(id)
      const revision = (await tb.read()).revision
      const replacesBlock = from === STATUS.blocked && to === STATUS.blocked
      const replacesReview = from === STATUS.awaitingReview && to === STATUS.awaitingReview
      const payload = from === to && !replacesBlock && !replacesReview ? { id, status: to } : statusChange(id, to)
      const out = await tb.tool(TOOL.update, payload)
      const after = await tb.task(id)
      if (code !== undefined) {
        refused(out, code, { taskId: id, from, to })
        assert.deepEqual(sorted(out.allowed), sorted(TABLE[from]), 'allowed = the table row: ' + json(out.allowed))
        assert.deepEqual([after.status, after.version, (await tb.read()).revision], [from, before.version, revision], 'a refusal changes nothing')
        return
      }
      assert.equal(out?.ok, true, json(out))
      if (replacesBlock) assert.notEqual(after.block.id, before.block.id)
      if (replacesReview) assert.notEqual(after.review.id, before.review.id)
      assert.deepEqual([after.status, after.version], [to, to === from && !replacesBlock && !replacesReview ? before.version : before.version + 1], json(after))
    })
  }
  row(world, 'TBT-EP-01', from, 'the board view and taskboard_read list allowed = the table row of ' + from + ' (' + TABLE[from].join(', ') + ') with an idle session, and no lock', async (tb) => {
    const { id } = await taskAt(tb, from, 'allowed ' + from)
    const view = (await tb.board()).tasks.find((t) => t.id === id)
    for (const [name, t] of [['board', view], ['read', await tb.task(id)]]) {
      assert.deepEqual(sorted(t.allowed), sorted(TABLE[from]), name + ' allowed: ' + json(t.allowed))
      assert.equal(t.lock, undefined, name + ' lock: ' + json(t.lock))
    }
  })
}

// ================================================================= C: closed tasks are never moved by sessions (DT)
// Updated, ST31: a closed task has no session (its close stopped, detached and released it), so these rows republish
// the former session's listing as running / waiting (as a connector would if it were managed again) and check that
// the closed task neither moves nor gets a lock.
/** ST31: the closed task's former session `s` is listed again with `state` (it is no longer attached). */
const relist = (tb, s, state) => (state === SESSION_STATE.running ? setWorker(tb, s, { running: true, pendingInteraction: false }) : ask(tb, s))
for (const status of CLOSED_STATUSES) {
  for (const [state] of SESSION_MOVES) {
    row(world, 'TBT-DT-02', status + ' × ' + state, '(updated, ST31) C: a ' + status + ' task has no session after its close; its former session listed ' + state + ' again moves nothing: same status, version and activity after the host evaluated (also after a manager stop)', async (tb) => {
      const { id, s } = await taskAt(tb, status, status + ' ' + state)
      await tb.quiet()
      const before = await tb.task(id)
      assert.deepEqual(before.sessions, [], 'ST31: no session on a closed task: ' + json(before.sessions))
      await relist(tb, s, state)
      await tb.quiet()
      await tb.ownerTurn()
      const after = await tb.task(id)
      assert.deepEqual(footprint(after), footprint(before), 'unchanged: ' + json(after))
      assert.ok(!blockedByWait(after), 'never blocked by the wait')
    })
    const to = TABLE[status][0]
    row(world, 'TBT-DT-03', status + ' × ' + state, '(updated, ST31) A: a closed task has no session lock: with its former session listed ' + state + ' the view lists allowed [' + to + '] (no lock) and ' + status + ' → ' + to + ' by hand is allowed (sessions []); the host leaves it ' + to, async (tb) => {
      const { id, s } = await taskAt(tb, status, 'closed manual ' + state)
      await relist(tb, s, state)
      await tb.quiet()
      const view = (await tb.board()).tasks.find((t) => t.id === id)
      assert.deepEqual([view.allowed, view.lock], [[to], undefined], 'allowed / lock: ' + json([view.allowed, view.lock]))
      const out = await tb.tool(TOOL.update, statusChange(id, to))
      assert.equal(out?.ok, true, 'allowed by hand: ' + json(out))
      assert.deepEqual(out.sessions, [], 'ST31: an already-closed task has no sessions to handle: ' + json(out.sessions))
      await tb.quiet()
      assert.equal((await tb.task(id)).status, to, 'not moved afterwards')
    })
  }
}

// ================================================================= C: the host's moves of the open statuses (DT)
// Waiting × every open status → blocked waiting_for_owner is TBW8-DT-01; running × every open status here.
// Updated, ST31: a todo task holds no binding, so todo × running is the attach of a running session (rule 3 with 1).
row(world, 'TBT-DT-04', 'todo × running', '(updated, ST31) attaching a running session to a todo task: in_progress at once (from todo, to in_progress, state running); it stops: in_progress kept (no rewind)', async (tb) => {
  const { id, s, attached } = await todoWith(tb, { running: true, pendingInteraction: false }, 'running')
  assert.deepEqual([attached.from, attached.to, attached.sessionState], [STATUS.todo, STATUS.inProgress, SESSION_STATE.running], json(attached))
  await tb.taskWhen(id, (x) => x.status === STATUS.inProgress && stateIs(s, SESSION_STATE.running)(x), 'in_progress, running')
  await setWorker(tb, s, { running: false, pendingInteraction: false })
  await tb.taskWhen(id, stateIs(s, SESSION_STATE.idle), 'stopped')
  await tb.quiet()
  assert.equal((await tb.task(id)).status, STATUS.inProgress, 'stopping never rewinds the status')
})
for (const status of OPEN_STATUSES.filter((s) => s !== STATUS.todo)) {
  row(world, 'TBT-DT-04', status + ' × running', 'C rule 1: an attached session that runs makes a ' + status + ' task in_progress' + (status === STATUS.inProgress ? ' (already; no change)' : ' (version up, "' + WAITING.transition(status, STATUS.inProgress) + '")') + '; it stops: in_progress kept (no rewind)', async (tb) => {
    const { id, s } = await taskAt(tb, status, 'running ' + status)
    await tb.quiet()
    const before = await tb.task(id)
    await run(tb, id, s)
    const t = await tb.taskWhen(id, (x) => x.status === STATUS.inProgress, 'in_progress')
    if (status === STATUS.inProgress) assert.equal(t.version, before.version, 'nothing to force')
    else {
      assert.ok(t.version > before.version, 'the host move raises the version')
      assert.ok(json(t.activity).includes(WAITING.transition(status, STATUS.inProgress)), 'activity: ' + json(t.activity))
    }
    await setWorker(tb, s, { running: false, pendingInteraction: false })
    await tb.taskWhen(id, stateIs(s, SESSION_STATE.idle), 'stopped')
    await tb.quiet()
    assert.equal((await tb.task(id)).status, STATUS.inProgress, 'stopping never rewinds the status')
  })
}
// ================================================================= C: the wait's end returns every open origin to in_progress (ST)
for (const status of [STATUS.todo, STATUS.awaitingReview]) {
  row(world, 'TBT-ST-01', status, (status === STATUS.todo ? '(updated, ST31: an already-waiting session attached to the todo task) ' : '') + 'C: a ' + status + ' task blocked by its waiting session returns to in_progress when the wait ends (nothing running), blockedReason gone', async (tb) => {
    const { id, s } = await waitingFrom(tb, status, 'wait end ' + status)
    await answered(tb, s)
    const t = await tb.taskWhen(id, (x) => x.status === STATUS.inProgress, 'in_progress after the wait')
    assert.ok(!t.blockedReason, json(t.blockedReason))
  })
}
