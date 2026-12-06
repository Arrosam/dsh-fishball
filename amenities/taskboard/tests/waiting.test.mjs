// The waiting rule (W1–W9, the user's decisions of 2026-11-30): a session waiting on the owner forces its task blocked
// (waiting_for_owner), beats running, its end returns in_progress and wakes once; every refusal cell
// is the unit rules table's; W3 unknown holds it: owner-waiting TBOW-DT-01 (TBW8-*).
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { CLOSING, CODE, FIXTURE, OPEN_STATUSES, SESSION_STATE, STATUS, TARGET, TOOL, WAIT, WAITING, WAKE_TEXT } from './system/constants.mjs'
import { statusChange, refused, row, inputs, sessionOf, setWorker, worker } from './system/cases.mjs'
import { answered, ask, blockedByWait, stateIs, taskAt, waitingFrom, whenBlocked } from './system/waiting.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-waiting')
const wakesOf = async (tb, id, from) => (await tb.noticesOf(id, from)).filter((n) => n.wake === true && String(n.text).includes(WAKE_TEXT.inProgress))
/** W9: the number of activity lines logging from → to. */
const transitions = (t, from, to) => (t?.activity ?? []).filter((a) => json(a).includes(WAITING.transition(from, to))).length
const sorted = (list) => [...list].sort()

// done / dropped are never moved by a wait: status-table TBT-DT-02. The in_progress input also reports running true and
// runningSubagents 2: still waiting, not running (W1).
row(world, 'TBW8-DT-01', 'every open status', 'W1/W2/W9: a waiting session forces a ' + OPEN_STATUSES.join(' / ') + ' task blocked (waiting_for_owner; from blocked by hand too), never running, the version up and "<status> → blocked" logged; answered, it returns to in_progress without blockedReason; pendingInteraction "true" is no wait', async (tb) => {
  await inputs(OPEN_STATUSES.map((s) => [s]), async (status) => {
    const { id, s, before } = await waitingFrom(tb, status, status, status === STATUS.inProgress ? { running: true, runningSubagents: 2 } : {})
    const t = await whenBlocked(tb, id, s)
    assert.notEqual(sessionOf(t, s)?.state, SESSION_STATE.running)
    // From todo the attach starts the task first (rule 3), so the line may read in_progress → blocked.
    if (status !== STATUS.blocked) assert.ok(t.version > before.version && [status, STATUS.inProgress].some((f) => transitions(t, f, STATUS.blocked) > 0), json(t))
    await answered(tb, s)
    assert.ok(!(await tb.taskWhen(id, (x) => x.status === STATUS.inProgress, 'W2: in_progress')).blockedReason)
  })
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'not true')
  await setWorker(tb, s, { running: false, pendingInteraction: 'true' })
  await tb.quiet()
  const t = await tb.task(id)
  assert.deepEqual([t.status, sessionOf(t, s)?.state], [STATUS.inProgress, SESSION_STATE.idle])
})
row(world, 'TBW8-DT-03', 'waiting beats running', 'W1/W5: one session waiting, another running → blocked; → awaiting_review is SESSIONS_WAITING_FOR_OWNER (allowed [done, dropped], a hint, sessions only the waiting one), nothing changes; a title-only update succeeds', async (tb) => {
  const { id, s, bindingId } = await taskAt(tb, STATUS.inProgress, 'precedence')
  const r = await worker(tb, { pendingInteraction: false })
  await tb.attach(id, r, TARGET.a.targetId)
  await setWorker(tb, r, { running: true, pendingInteraction: false })
  await tb.taskWhen(id, stateIs(r, SESSION_STATE.running), 'the second session runs')
  await ask(tb, s)
  const before = await whenBlocked(tb, id, s)
  const revision = (await tb.read()).revision
  const out = await tb.tool(TOOL.update, statusChange(id, STATUS.awaitingReview))
  refused(out, CODE.waitingForOwner, { taskId: id, from: STATUS.blocked, to: STATUS.awaitingReview })
  assert.deepEqual([sorted(out.allowed), out.sessions?.map((x) => [x.bindingId, x.sessionId])], [sorted(CLOSING), [[bindingId, s]]], json(out))
  const after = await tb.task(id)
  assert.deepEqual([after.version, (await tb.read()).revision, sessionOf(after, r)?.state], [before.version, revision, SESSION_STATE.running])
  const title = FIXTURE.title('renamed while waiting')
  assert.equal((await tb.ok(TOOL.update, { id, title })).task.title, title)
})
const ENDS = Object.freeze([
  ['answered', (tb, s) => answered(tb, s), 1],
  ['detached', (tb, s, id, bindingId) => tb.ok(TOOL.detach, { taskId: id, bindingId }), 1],
  ['released (no longer listed)', (tb, s) => setWorker(tb, s, { gone: true }), 1],
  ['answered while running', (tb, s) => answered(tb, s, true), 0],
])
row(world, 'TBW8-ST-01', 'the wait ends', 'W2/W9: a wait ' + ENDS.map(([l]) => l).join(' / ') + ' → in_progress, "blocked → in_progress" logged; the next stop wakes each once with the in_progress entry, but the running one', async (tb) => {
  const tasks = []
  for (const [label, end, wakes] of ENDS) {
    const { id, s, bindingId } = await taskAt(tb, STATUS.inProgress, 'end ' + label)
    await ask(tb, s)
    await whenBlocked(tb, id, s)
    tasks.push([label, { end, wakes, id, s, bindingId }])
  }
  await tb.quiet()
  const mark = await tb.noticeMark()
  await inputs(tasks, async (label, { end, id, s, bindingId }) => {
    await end(tb, s, id, bindingId)
    const t = await tb.taskWhen(id, (x) => x.status === STATUS.inProgress, 'W2: back to in_progress')
    assert.ok(!t.blockedReason && transitions(t, STATUS.blocked, STATUS.inProgress) > 0, json(t))
  })
  await tb.quiet()
  await tb.ownerTurn()
  await inputs(tasks, async (label, { id, wakes }) => assert.equal((await wakesOf(tb, id, mark)).length, wakes))
})
row(world, 'TBW8-ST-03', 'two waiting', 'W2: two sessions wait; one answered → still blocked; both → in_progress', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'two waiting')
  const s2 = await worker(tb, { pendingInteraction: false })
  await tb.attach(id, s2, TARGET.a.targetId)
  await ask(tb, s)
  await ask(tb, s2)
  await tb.taskWhen(id, (t) => blockedByWait(t) && stateIs(s2, SESSION_STATE.waiting)(t), 'both wait')
  await answered(tb, s)
  await tb.taskWhen(id, stateIs(s, SESSION_STATE.idle), 'the first answered')
  await tb.quiet()
  assert.ok(blockedByWait(await tb.task(id)), 'still blocked while the second waits')
  await answered(tb, s2)
  await tb.taskWhen(id, (t) => t.status === STATUS.inProgress, 'in_progress once none waits')
})
row(world, 'TBW8-EP-02', 'attach a waiting session', 'W4: attaching an already-waiting session to a todo task reports waiting, ends blocked and never wakes Fishball, not even at a stop', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('attach waiting'))
  await tb.quiet()
  const s = await worker(tb, { pendingInteraction: true })
  const mark = await tb.noticeMark()
  assert.equal((await tb.attach(id, s, TARGET.a.targetId)).sessionState, SESSION_STATE.waiting)
  await whenBlocked(tb, id, s)
  await tb.quiet()
  await tb.ownerTurn()
  assert.deepEqual(await wakesOf(tb, id, mark), [])
})
row(world, 'TBW8-EP-03', 'board view', 'W5/W7: while a session waits the read and board show wake waiting-for-owner and the session waiting, allowed [done, dropped] and lock SESSIONS_WAITING_FOR_OWNER with a hint (gone once answered); an unassigned waiting session is listed waiting', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'lock')
  await ask(tb, s)
  await whenBlocked(tb, id, s)
  const view = (await tb.board()).tasks.find((x) => x.id === id)
  for (const t of [await tb.task(id), view]) assert.deepEqual([t.wake?.state, t.wake?.reason, sessionOf(t, s)?.state], [WAITING.wakeState, WAITING.wakeState, SESSION_STATE.waiting], json(t))
  assert.deepEqual([sorted(view.allowed), view.lock?.code, view.lock?.hint?.trim().length > 0], [sorted(CLOSING), CODE.waitingForOwner, true])
  await answered(tb, s)
  await tb.taskWhen(id, (x) => x.status === STATUS.inProgress, 'answered')
  assert.notEqual((await tb.board()).tasks.find((x) => x.id === id).lock?.code, CODE.waitingForOwner)
  const loose = await worker(tb, { pendingInteraction: true })
  assert.ok(await until(async () => ((await tb.board()).unassigned ?? []).find((x) => x.sessionId === loose)?.state === SESSION_STATE.waiting, WAIT.untilMs, WAIT.pollMs))
})
row(world, 'TBW8-ST-06', 'stable', 'W6: repeated evaluations of the same waiting state change nothing: same version, one "→ blocked" line, no running-forced in_progress', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'stable')
  await ask(tb, s, { running: true })
  const first = await whenBlocked(tb, id, s)
  for (let i = 0; i < 3; i++) {
    await ask(tb, s, { running: true })
    await tb.call('coreTurnFinished', { target: TARGET.a, sessionId: FIXTURE.remoteSession(), outcome: 'completed', text: FIXTURE.reportText('noise'), eventId: FIXTURE.eventId(), turnId: FIXTURE.turnId(), sequence: i + 1 })
    await tb.quiet()
  }
  const t = await tb.task(id)
  assert.deepEqual([t.status, t.version, transitions(t, STATUS.inProgress, STATUS.blocked), transitions(t, STATUS.blocked, STATUS.inProgress)], [STATUS.blocked, first.version, 1, 0], json(t))
})
