// System rows of the user's status decisions of 2026-11-30 (C §3.1 table, rules 0-6, §6 expiry): Fishball's manual
// moves through the transport (the full matrix is rules.test.mjs) and the board view's allowed list; closed tasks never moved by running or
// waiting sessions and still movable by hand between done and dropped; the host's moves of every open status by a
// running or a waiting session, the wait's end, rework from awaiting_review; routine expiry per status (only
// in_progress changes, one notice "<from> → <to> …" or "stays <status> …", done / dropped silent) and expiry after a
// wait. One booted DSH with the fake core; see USE-CASES.md (TBT-*). Oracle values from system/constants.mjs only.
import assert from 'node:assert/strict'
import { CLOSED_STATUSES, CODE, OPEN_STATUSES, SESSION_STATE, STATUS, TABLE, TOOL, WAITING } from './system/constants.mjs'
import { inputs, statusChange, refused, row, setWorker } from './system/cases.mjs'
import { answered, ask, blockedByWait, stateIs, taskAt, todoWith, waitingFrom } from './system/waiting.mjs'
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

// ================================================================= A: the manual table with idle sessions (DT)
// The full 6 × 6 × session-mix decision table is rules.test.mjs (RL-DT-01..03, the pure rules). Through the registered
// tool these cells keep what only the transport shows: an allowed move (version + 1), a same-status no-op, a block and a
// review replaced in place, one atomic refusal per code (allowed = the table row, nothing written), and the allowed list
// alike in the board view and taskboard_read for every status.
const MANUAL_CELLS = Object.freeze([
  [STATUS.inProgress, STATUS.blocked], [STATUS.blocked, STATUS.awaitingReview], [STATUS.dropped, STATUS.done],
  [STATUS.inProgress, STATUS.inProgress], [STATUS.blocked, STATUS.blocked], [STATUS.awaitingReview, STATUS.awaitingReview],
  [STATUS.todo, STATUS.inProgress], [STATUS.done, STATUS.inProgress], [STATUS.todo, STATUS.blocked], [STATUS.awaitingReview, STATUS.done],
].map(([from, to]) => [from + ' → ' + to, from, to]))
row(world, 'TBT-DT-01', 'transport cells', 'taskboard_update with an idle attached session: ' + MANUAL_CELLS.map(([label, from, to]) => label + ' ' + (codeOf(from, to) ?? (to === from ? 'no-op' : 'allowed'))).join(', ') + '; a refusal lists allowed = the table row and changes nothing; a same-status block / review write replaces it (version + 1)', async (tb) => {
  await inputs(MANUAL_CELLS, async (label, from, to) => {
    const code = codeOf(from, to)
    const { id } = await taskAt(tb, from, label)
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
})
row(world, 'TBT-EP-01', 'every status', 'the board view and taskboard_read list allowed = the table row of each status (' + ALL.join(', ') + ') with an idle session, and no lock', async (tb) => {
  await inputs(ALL.map((from) => [from]), async (from) => {
    const { id } = await taskAt(tb, from, 'allowed ' + from)
    const view = (await tb.board()).tasks.find((t) => t.id === id)
    for (const [name, t] of [['board', view], ['read', await tb.task(id)]]) {
      assert.deepEqual(sorted(t.allowed), sorted(TABLE[from]), name + ' allowed: ' + json(t.allowed))
      assert.equal(t.lock, undefined, name + ' lock: ' + json(t.lock))
    }
  })
})

// ================================================================= C: closed tasks are never moved by sessions (DT)
// Updated, ST31: a closed task has no session (its close stopped, detached and released it), so these rows republish
// the former session's listing as running / waiting (as a connector would if it were managed again) and check that
// the closed task neither moves nor gets a lock. One manager stop serves every cell (each task is its own input).
/** ST31: the closed task's former session `s` is listed again with `state` (it is no longer attached). */
const relist = (tb, s, state) => (state === SESSION_STATE.running ? setWorker(tb, s, { running: true, pendingInteraction: false }) : ask(tb, s))
const CLOSED_CELLS = Object.freeze(CLOSED_STATUSES.flatMap((status) => SESSION_MOVES.map(([state]) => [status + ' × ' + state, status, state])))
row(world, 'TBT-DT-02', 'closed × session', '(updated, ST31) C: a done / dropped task has no session after its close; its former session listed running / waiting again moves nothing: same status, version and activity after the host evaluated and after a manager stop', async (tb) => {
  const cells = []
  for (const [label, status, state] of CLOSED_CELLS) {
    const { id, s } = await taskAt(tb, status, label)
    await tb.quiet()
    const before = await tb.task(id)
    assert.deepEqual(before.sessions, [], label + ': ST31: no session on a closed task: ' + json(before.sessions))
    await relist(tb, s, state)
    cells.push([label, id, before])
  }
  await tb.quiet()
  await tb.ownerTurn()
  await inputs(cells, async (label, id, before) => {
    const after = await tb.task(id)
    assert.deepEqual(footprint(after), footprint(before), 'unchanged: ' + json(after))
    assert.ok(!blockedByWait(after), 'never blocked by the wait')
  })
})
row(world, 'TBT-DT-03', 'closed × session', '(updated, ST31) A: a closed task has no session lock: with its former session listed running / waiting the view lists allowed [the other closed status] (no lock) and the move by hand is allowed (sessions []); the host leaves it there', async (tb) => {
  await inputs(CLOSED_CELLS, async (label, status, state) => {
    const to = TABLE[status][0]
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
})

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
row(world, 'TBT-DT-04', 'open × running', 'C rule 1: an attached session that runs makes an in_progress (no change), blocked or awaiting_review task in_progress (version up, "<status> → in_progress"); it stops: in_progress kept (no rewind)', async (tb) => {
  await inputs(OPEN_STATUSES.filter((s) => s !== STATUS.todo).map((status) => [status]), async (status) => {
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
})
// ================================================================= C: the wait's end returns every open origin to in_progress (ST)
for (const status of [STATUS.todo, STATUS.awaitingReview]) {
  row(world, 'TBT-ST-01', status, (status === STATUS.todo ? '(updated, ST31: an already-waiting session attached to the todo task) ' : '') + 'C: a ' + status + ' task blocked by its waiting session returns to in_progress when the wait ends (nothing running), blockedReason gone', async (tb) => {
    const { id, s } = await waitingFrom(tb, status, 'wait end ' + status)
    await answered(tb, s)
    const t = await tb.taskWhen(id, (x) => x.status === STATUS.inProgress, 'in_progress after the wait')
    assert.ok(!t.blockedReason, json(t.blockedReason))
  })
}