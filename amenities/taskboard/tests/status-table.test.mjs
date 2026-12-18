// System rows of the status table (C §3.1, the user's decisions of 2026-11-30, as Task Board v4 rewrote it per kind;
// the full matrix is rules.test.mjs): manual moves through the transport, the view's allowed list, closed tasks never
// moved by sessions, the host's moves by a running session and the wait's end, and v4's watching task table.
import assert from 'node:assert/strict'
import { CLOSED_STATUSES, CODE, FIXTURE, KIND, OPEN_STATUSES, RETIRED_STATUS, SESSION_STATE, STATUS, TABLE, TARGET, TOOL, WAITING, WATCH, WATCH_TABLE } from './system/constants.mjs'
import { inputs, statusChange, refused, refusedWith, row, setWorker, worker } from './system/cases.mjs'
import { answered, ask, blockedByWait, stateIs, taskAt, waitingFrom } from './system/waiting.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-status-table')
const ALL = Object.freeze([...OPEN_STATUSES, ...CLOSED_STATUSES])
const sorted = (list) => [...list].sort()
/** C §3.1 rule 2 / rule 5: the code of a manual from → to with no lock, or undefined when allowed or a no-op. */
function codeOf(from, to) {
  if (to === from) return undefined
  if (to === STATUS.inProgress) return CODE.inProgressViaRunning
  return TABLE[from].includes(to) ? undefined : CODE.notAllowed
}
/** The task's status, version and activity length: what a host move would change. */
const footprint = (t) => [t.status, t.version, t.activity?.length]

// What only the transport shows: an allowed move, a no-op, a block / review replaced in place, one atomic refusal per code.
const MANUAL_CELLS = Object.freeze([
  [STATUS.inProgress, STATUS.blocked], [STATUS.blocked, STATUS.awaitingReview], [STATUS.dropped, STATUS.done],
  [STATUS.inProgress, STATUS.inProgress], [STATUS.blocked, STATUS.blocked], [STATUS.awaitingReview, STATUS.awaitingReview],
  [STATUS.blocked, STATUS.inProgress], [STATUS.done, STATUS.inProgress], [STATUS.inProgress, STATUS.watching], [STATUS.done, STATUS.blocked], [STATUS.awaitingReview, STATUS.done],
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

// ST31: a closed task has no session, so the row relists its former session running / waiting; one stop serves every cell.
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

// Waiting × open status is waiting.test TBW8-DT-01; an attach never moves a status by itself (board TBS-UC-01).
row(world, 'TBT-DT-04', 'open × running', 'C rule 1: an attached session that runs makes an in_progress (no change), blocked or awaiting_review task in_progress (version up, "<status> → in_progress"); a manager stop meanwhile nudges none of them (running work is no nudge candidate); stopped, each stays in_progress (no rewind)', async (tb) => {
  const tasks = []
  await inputs(OPEN_STATUSES.map((status) => [status]), async (status) => {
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
row(world, 'TBT-ST-01', 'wait end', '(updated, v4: no todo) C: an in_progress or awaiting_review task blocked by its waiting session returns to in_progress when the wait ends (nothing running), blockedReason gone', async (tb) => {
  await inputs([[STATUS.inProgress], [STATUS.awaitingReview]], async (status) => {
    const { id, s } = await waitingFrom(tb, status, 'wait end ' + status)
    await answered(tb, s)
    const t = await tb.taskWhen(id, (x) => x.status === STATUS.inProgress, 'in_progress after the wait')
    assert.ok(!t.blockedReason, json(t.blockedReason))
  })
})
// v4 §1.1: the removed statuses at the tool boundary.
row(world, 'TBT-EP-02', 'todo refused', 'v4: taskboard_update with status "todo" is refused invalid-input naming status, with a hint; nothing changes', async (tb) => {
  const id = await tb.addBlocked(FIXTURE.title('todo refused'))
  const before = await tb.read()
  const out = await tb.tool(TOOL.update, { id, status: RETIRED_STATUS.todo })
  refusedWith(out, CODE.invalidInput, 'status')
  assert.equal(typeof out.hint, 'string', 'a hint: ' + json(out))
  assert.ok(out.hint.trim().length > 0, 'a non-empty hint')
  assert.deepEqual([(await tb.read()).revision, (await tb.task(id)).status], [before.revision, STATUS.blocked], 'nothing changes')
})
row(world, 'TBT-EP-03', 'watch on work', 'v4: a watch payload on a work task (in_progress or blocked, status watching or with its own status) is refused; nothing changes', async (tb) => {
  const { hook } = await tb.watchTask({ title: FIXTURE.title('hook owner') })
  const work = [[STATUS.inProgress, await tb.addOne(FIXTURE.title('watch on in_progress'))], [STATUS.blocked, await tb.addBlocked(FIXTURE.title('watch on blocked'))]]
  await inputs(work.flatMap(([status, id]) => [[status + ' → watching', id, status, STATUS.watching], [status + ' → ' + status, id, status, status]]), async (label, id, status, to) => {
    const before = await tb.read()
    const out = await tb.tool(TOOL.update, { id, status: to, watch: { hookId: hook.id } })
    assert.equal(out?.ok, false, 'refused: ' + json(out))
    const after = await tb.task(id)
    assert.deepEqual([after.status, after.watch, (await tb.read()).revision], [status, undefined, before.revision], 'nothing changes: ' + json(after))
  })
})

// v4 §1.2: a watching task has two statuses; its table refuses every work status, and sessions never move or lock it.
const WATCH_CELLS = Object.freeze([STATUS.inProgress, STATUS.blocked, STATUS.awaitingReview, STATUS.done].map((to) => ['watching → ' + to, to, CODE.notAllowed]))
row(world, 'TBT-DT-05', 'watching table', 'v4: a watching task lists kind watching and allowed = ' + json(WATCH_TABLE.watching) + ' in the view and taskboard_read; ' + WATCH_CELLS.map(([label]) => label).join(', ') + ' are STATUS_TRANSITION_NOT_ALLOWED and change nothing; watching → watching without a watch is refused; (A02) main\'s watching → watching with watch {hookId} is task-not-owned and changes nothing; → dropped is allowed; a dropped one lists allowed [] and refuses watching / done', async (tb) => {
  const made = await tb.watchTask({ title: FIXTURE.title('watching table') })
  const { id } = made
  assert.deepEqual([made.task.kind, made.task.status, made.task.watch?.state], [KIND.watching, STATUS.watching, WATCH.state.armed], 'created armed: ' + json(made.task))
  const view = (await tb.board()).tasks.find((t) => t.id === id)
  for (const [name, t] of [['board', view], ['read', await tb.task(id)]]) {
    assert.deepEqual([t.kind, sorted(t.allowed)], [KIND.watching, sorted(WATCH_TABLE.watching)], name + ': ' + json(t))
  }
  await inputs(WATCH_CELLS, async (label, to, code) => {
    const before = await tb.task(id)
    refused(await tb.tool(TOOL.update, statusChange(id, to)), code, { taskId: id, from: STATUS.watching, to })
    const after = await tb.task(id)
    assert.deepEqual([after.status, after.version, after.watch?.id], [STATUS.watching, before.version, before.watch.id], 'nothing changes')
  })
  const before = await tb.task(id)
  assert.equal((await tb.tool(TOOL.update, { id, status: STATUS.watching }))?.ok, false, 'watching → watching needs a watch')
  assert.equal((await tb.task(id)).version, before.version, 'that refusal changes nothing')
  // Updated, A02: main's watching → watching with watch {hookId} is refused task-not-owned (only the card's own task
  // Session re-arms it, through taskboard_watch_own: a02-watch-own) and changes nothing.
  const out = await tb.tool(TOOL.update, { id, status: STATUS.watching, watch: { hookId: made.hook.id } })
  assert.deepEqual([out?.ok, out?.code], [false, CODE.taskNotOwned], 'main\'s re-arm: ' + json(out))
  const kept = await tb.task(id)
  assert.deepEqual([kept.version, kept.watch?.id, kept.watch?.state], [before.version, before.watch.id, WATCH.state.armed], 'nothing changes: ' + json(kept.watch))
  await tb.ok(TOOL.update, { id, status: STATUS.dropped })
  const dropped = (await tb.board()).tasks.find((t) => t.id === id)
  assert.deepEqual([dropped.status, dropped.allowed], [STATUS.dropped, WATCH_TABLE.dropped], json(dropped))
  refused(await tb.tool(TOOL.update, { id, status: STATUS.done }), CODE.notAllowed, { taskId: id, from: STATUS.dropped, to: STATUS.done })
  // A02 names no order between its rule and the table here: a dropped card's re-arm is refused either way.
  const rearm = await tb.tool(TOOL.update, { id, status: STATUS.watching, watch: { hookId: made.hook.id } })
  assert.ok(rearm?.ok === false && [CODE.notAllowed, CODE.taskNotOwned].includes(rearm.code), 'dropped → watching refused: ' + json(rearm))
  assert.equal((await tb.task(id)).status, STATUS.dropped)
})
row(world, 'TBT-DT-06', 'watching × sessions', 'v4: sessions never move a watching task: an attached session that runs, then waits on the owner, leaves it watching (no in_progress, no blocked / waiting_for_owner, version unchanged) and locks nothing (allowed stays [dropped], no lock); dropping it while one runs is allowed', async (tb) => {
  const { id } = await tb.watchTask({ title: FIXTURE.title('watching sessions') })
  const s = await worker(tb, { pendingInteraction: false })
  await tb.attach(id, s, TARGET.a.targetId)
  const attached = await tb.task(id)
  assert.equal(attached.status, STATUS.watching, 'an attach alone never changes the status')
  for (const [label, flags, state] of [['running', { running: true, pendingInteraction: false }, SESSION_STATE.running], ['waiting', { running: false, pendingInteraction: true }, SESSION_STATE.waiting], ['running again', { running: true, pendingInteraction: false }, SESSION_STATE.running]]) {
    await setWorker(tb, s, flags)
    const t = await tb.taskWhen(id, (x) => x.sessions?.find((y) => y.sessionId === s)?.state === state, label + ': the session reads ' + state)
    await tb.quiet()
    const now = await tb.task(id)
    assert.deepEqual([now.status, now.blockedReason ?? null, now.version], [STATUS.watching, null, attached.version], label + ': unchanged: ' + json(now))
    const view = (await tb.board()).tasks.find((x) => x.id === id)
    assert.deepEqual([view.allowed, view.lock], [WATCH_TABLE.watching, undefined], label + ': no lock: ' + json([view.allowed, view.lock, t.status]))
  }
  const out = await tb.tool(TOOL.update, { id, status: STATUS.dropped })
  assert.equal(out?.ok, true, 'drop while a session runs: ' + json(out))
})
