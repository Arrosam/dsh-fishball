// System rows of the user's status decisions of 2026-11-30 (C §3.1 table, rules 0-6): Fishball's manual moves through
// the transport (the full matrix is rules.test.mjs) and the allowed list of the board view; closed tasks never moved by
// running or waiting sessions and still movable by hand between done and dropped; the host's moves of the open statuses
// by a running session (never a nudge while it runs) and the wait's end. One booted DSH with the fake core; see
// USE-CASES.md (TBT-*). Oracle values from system/constants.mjs only.
import assert from 'node:assert/strict'
import { CLOSED_STATUSES, CODE, OPEN_STATUSES, SESSION_STATE, STATUS, TABLE, TOOL, WAITING } from './system/constants.mjs'
import { inputs, statusChange, refused, row, setWorker } from './system/cases.mjs'
import { answered, ask, blockedByWait, stateIs, taskAt, waitingFrom } from './system/waiting.mjs'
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
/** The task's status, version and activity length: what a host move would change. */
const footprint = (t) => [t.status, t.version, t.activity?.length]

// ================================================================= A: the manual table with idle sessions (DT)
// Through the registered tool these cells keep what only the transport shows: an allowed move (version + 1), a
// same-status no-op, a block and a review replaced in place, one atomic refusal per code (allowed = the table row; a title
// sent along is not applied either), and the START_VIA_ATTACH hint pointing to taskboard_attach (the user's table of
// 2026-11-30, later revision: todo leaves by hand only to dropped, without ruling out Watching).
const MANUAL_CELLS = Object.freeze([
  [STATUS.inProgress, STATUS.blocked], [STATUS.blocked, STATUS.awaitingReview], [STATUS.dropped, STATUS.done],
  [STATUS.inProgress, STATUS.inProgress], [STATUS.blocked, STATUS.blocked], [STATUS.awaitingReview, STATUS.awaitingReview],
  [STATUS.todo, STATUS.inProgress], [STATUS.done, STATUS.inProgress], [STATUS.todo, STATUS.blocked], [STATUS.todo, STATUS.done], [STATUS.awaitingReview, STATUS.done],
].map(([from, to]) => [from + ' → ' + to, from, to]))
row(world, 'TBT-DT-01', 'transport cells', 'taskboard_update with an idle attached session: ' + MANUAL_CELLS.map(([label, from, to]) => label + ' ' + (codeOf(from, to) ?? (to === from ? 'no-op' : 'allowed'))).join(', ') + '; a refusal lists allowed = the table row and changes nothing (nor the title sent along); a same-status block / review write replaces it (version + 1)', async (tb) => {
  await inputs(MANUAL_CELLS, async (label, from, to) => {
    const code = codeOf(from, to)
    const { id } = await taskAt(tb, from, label)
    const before = await tb.task(id)
    const revision = (await tb.read()).revision
    const replacesBlock = from === STATUS.blocked && to === STATUS.blocked
    const replacesReview = from === STATUS.awaitingReview && to === STATUS.awaitingReview
    const payload = from === to && !replacesBlock && !replacesReview ? { id, status: to } : statusChange(id, to)
    const out = await tb.tool(TOOL.update, code === undefined ? payload : { ...payload, title: before.title + ' renamed' })
    const after = await tb.task(id)
    if (code !== undefined) {
      refused(out, code, { taskId: id, from, to })
      assert.deepEqual(sorted(out.allowed), sorted(TABLE[from]), 'allowed = the table row: ' + json(out.allowed))
      assert.deepEqual([after.status, after.version, after.title, (await tb.read()).revision], [from, before.version, before.title, revision], 'a refusal changes nothing')
      if (code === CODE.startViaAttach) {
        assert.match(out.hint, /taskboard_attach/)
        assert.doesNotMatch(out.hint, /only set dropped/i)
      }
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
// Updated, ST31: a closed task has no session (its close stopped, detached and released it), so this row republishes
// the former session's listing as running / waiting (as a connector would if it were managed again). One manager stop
// serves every cell (each task is its own input).
const CLOSED_CELLS = Object.freeze(CLOSED_STATUSES.flatMap((status) => [SESSION_STATE.running, SESSION_STATE.waiting].map((state) => [status + ' × ' + state, status, state])))
row(world, 'TBT-DT-02', 'closed × session', '(updated, ST31) a done / dropped task has no session after its close; its former session listed running / waiting again moves nothing (same status, version and activity after the host evaluated and after a manager stop) and locks nothing: the view lists allowed [the other closed status], and that move by hand is allowed (sessions [], version + 1) and stays', async (tb) => {
  const cells = []
  for (const [label, status, state] of CLOSED_CELLS) {
    const { id, s } = await taskAt(tb, status, label)
    await tb.quiet()
    const before = await tb.task(id)
    assert.deepEqual(before.sessions, [], label + ': ST31: no session on a closed task: ' + json(before.sessions))
    await (state === SESSION_STATE.running ? setWorker(tb, s, { running: true, pendingInteraction: false }) : ask(tb, s))
    cells.push([label, id, before])
  }
  await tb.quiet()
  await tb.ownerTurn()
  await inputs(cells, async (label, id, before) => {
    const after = await tb.task(id)
    assert.deepEqual(footprint(after), footprint(before), 'unchanged: ' + json(after))
    assert.ok(!blockedByWait(after), 'never blocked by the wait')
    const to = TABLE[before.status][0]
    const view = (await tb.board()).tasks.find((t) => t.id === id)
    assert.deepEqual([view.allowed, view.lock], [[to], undefined], 'allowed / lock: ' + json([view.allowed, view.lock]))
    const out = await tb.tool(TOOL.update, statusChange(id, to))
    assert.equal(out?.ok, true, 'allowed by hand: ' + json(out))
    assert.deepEqual(out.sessions, [], 'ST31: an already-closed task has no sessions to handle: ' + json(out.sessions))
  })
  await tb.quiet()
  await inputs(cells, async (label, id, before) => {
    const after = await tb.task(id)
    assert.deepEqual([after.status, after.version], [TABLE[before.status][0], before.version + 1], 'moved once by hand, not afterwards')
  })
})

// ================================================================= C: the host's moves of the open statuses (DT)
// Waiting × every open status → blocked waiting_for_owner is TBW8-DT-01; running here (a todo task holds no binding, so
// its running case is the attach: board.test.mjs TBS-DT-02).
row(world, 'TBT-DT-04', 'open × running', 'C rule 1: an attached session that runs makes an in_progress (no change), blocked or awaiting_review task in_progress (version up, "<status> → in_progress"); a manager stop meanwhile nudges none of them (running work is no nudge candidate); stopped, each stays in_progress (no rewind)', async (tb) => {
  const tasks = []
  await inputs(OPEN_STATUSES.filter((s) => s !== STATUS.todo).map((status) => [status]), async (status) => {
    const { id, s } = await taskAt(tb, status, 'running ' + status)
    await tb.quiet()
    const before = await tb.task(id)
    await setWorker(tb, s, { running: true, pendingInteraction: false })
    const t = await tb.taskWhen(id, (x) => x.status === STATUS.inProgress && stateIs(s, SESSION_STATE.running)(x), 'in_progress, running')
    if (status === STATUS.inProgress) assert.equal(t.version, before.version, 'nothing to force')
    else {
      assert.ok(t.version > before.version, 'the host move raises the version')
      assert.ok(json(t.activity).includes(WAITING.transition(status, STATUS.inProgress)), 'activity: ' + json(t.activity))
    }
    tasks.push([status, id, s])
  })
  // Harness: the attaches left idle in_progress work for a moment; a wake taken then settles before the mark.
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  await inputs(tasks, async (status, id, s) => {
    assert.deepEqual(await tb.wakesOf(id, mark), [], 'a running task is not nudged')
    await setWorker(tb, s, { running: false, pendingInteraction: false })
    await tb.taskWhen(id, stateIs(s, SESSION_STATE.idle), 'stopped')
  })
  await tb.quiet()
  await inputs(tasks, async (status, id) => assert.equal((await tb.task(id)).status, STATUS.inProgress, 'stopping never rewinds the status'))
})
// ================================================================= C: the wait's end returns every open origin to in_progress (ST)
row(world, 'TBT-ST-01', 'wait end', '(updated, ST31: from todo an already-waiting session attached to the todo task) C: a todo or awaiting_review task blocked by its waiting session returns to in_progress when the wait ends (nothing running), blockedReason gone', async (tb) => {
  await inputs([[STATUS.todo], [STATUS.awaitingReview]], async (status) => {
    const { id, s } = await waitingFrom(tb, status, 'wait end ' + status)
    await answered(tb, s)
    const t = await tb.taskWhen(id, (x) => x.status === STATUS.inProgress, 'in_progress after the wait')
    assert.ok(!t.blockedReason, json(t.blockedReason))
  })
})
