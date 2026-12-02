// System rows of the waiting rule (the user's decisions of 2026-11-30, relayed by the lead, W1–W9; C §2, §3.1,
// §5, §6 as amended): an attached session waiting on the owner (sessions_list pendingInteraction true) forces its
// task to blocked (waiting_for_owner) from any status, beats running, and reverts to in_progress when the wait ends
// (waking Fishball once when nothing runs); unknown holds the block; manual changes are refused
// SESSIONS_WAITING_FOR_OWNER; the board view shows waiting-for-owner; routine expiry is deferred while a session
// waits. One booted DSH with the fake core; see USE-CASES.md (TBW8-*).
import assert from 'node:assert/strict'
import { sleep, until } from 'fishball-test-helpers/wait'
import { BLOCKED_REASON, CLOSING, CODE, FIXTURE, MS_PER_SECOND, OPEN_STATUSES, ROUTE, ROUTINE, SESSION_STATE, STATUS, TARGET, TOOL, WAIT, WAITING, WAKE_TEXT } from './system/constants.mjs'
import { refused, row, sessionOf, setWorker, updateAt, worker } from './system/cases.mjs'
import { answered, ask, blockedByWait, stateIs, taskAt, waitingFrom, whenBlocked } from './system/waiting.mjs'
import { connected, failed, json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-waiting')
const isWake = (notice) => notice.wake === true
const wakesOf = async (tb, id, from) => (await tb.noticesOf(id, from)).filter(isWake)
const entryCount = (text, taskId) => String(text).split(taskId).length - 1
/** W9: whether the task's activity logs the status change from → to ('<from> → <to>'). */
const logged = (t, from, to) => json(t?.activity ?? []).includes(WAITING.transition(from, to))
const transitions = (t, from, to) => (t?.activity ?? []).filter((a) => json(a).includes(WAITING.transition(from, to))).length

// ---------------------------------------------------------------- W1: waiting forces blocked from any OPEN status
// (C, the user 2026-11-30: done / dropped are never moved by a wait; their rows are TBW9-DT-01.)
for (const status of OPEN_STATUSES) {
  row(world, 'TBW8-DT-01', status, (status === STATUS.todo ? '(updated, ST31: an already-waiting session attached to the todo task) ' : '') + 'W1/W9: an attached session that waits forces a ' + status + ' task to blocked with blockedReason waiting_for_owner; the session reads waiting' + (status === STATUS.blocked ? '' : '; activity "' + status + ' → blocked", version rises'), async (tb) => {
    // Updated, ST31: from todo = attaching an already-waiting session (a todo task holds no binding any more).
    const { id, s, before } = await waitingFrom(tb, status)
    const t = await whenBlocked(tb, id, s)
    assert.notEqual(sessionOf(t, s)?.state, SESSION_STATE.running, 'a waiting session is never running at the same time')
    if (status !== STATUS.blocked) {
      assert.ok(t.version > before.version, 'the host-made change raises the version: ' + json([before.version, t.version]))
      // From todo the attach starts the task first (rule 3), so the line may read in_progress → blocked.
      const from = status === STATUS.todo ? [STATUS.todo, STATUS.inProgress] : [status]
      assert.ok(from.some((f) => logged(t, f, STATUS.blocked)), 'activity logs ' + WAITING.transition(status, STATUS.blocked) + ': ' + json(t.activity))
    }
  })
}
row(world, 'TBW8-DT-01', 'waiting with a running flag', 'W1: a session reporting running true, runningSubagents 2 and pendingInteraction true is waiting, not running: the task is blocked', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'running flag')
  await ask(tb, s, { running: true, runningSubagents: 2 })
  await whenBlocked(tb, id, s)
})
row(world, 'TBW8-DT-02', 'waiting beats running', 'W1: one session waiting and another running → blocked (waiting_for_owner)', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'beats running')
  const r = await worker(tb, { pendingInteraction: false })
  await tb.attach(id, r, TARGET.a.targetId)
  await setWorker(tb, r, { running: true, pendingInteraction: false })
  await tb.taskWhen(id, stateIs(r, SESSION_STATE.running), 'the second session runs')
  await ask(tb, s)
  const t = await whenBlocked(tb, id, s)
  assert.equal(sessionOf(t, r)?.state, SESSION_STATE.running, 'the other session still reads running')
})
for (const [label, value] of [['"true"', 'true'], ['1', 1], ['null', null]]) {
  row(world, 'TBW8-EP-01', 'pendingInteraction ' + label, 'contrast: pendingInteraction ' + label + ' (not exactly true) is no wait: an idle in_progress task stays in_progress, the session idle', async (tb) => {
    const { id, s } = await taskAt(tb, STATUS.inProgress, 'not true ' + label)
    await setWorker(tb, s, { running: false, pendingInteraction: value })
    await tb.quiet()
    const t = await tb.task(id)
    assert.deepEqual([t.status, sessionOf(t, s)?.state], [STATUS.inProgress, SESSION_STATE.idle], json(t))
  })
}

// ---------------------------------------------------------------- W2: the wait ends → in_progress
for (const [label, end] of [
  ['answered (pendingInteraction false)', (tb, s) => answered(tb, s)],
  ['detached', async (tb, s, id, bindingId) => { assert.equal((await tb.ok(TOOL.detach, { taskId: id, bindingId })).closed, true) }],
  ['released (no longer listed)', (tb, s) => setWorker(tb, s, { gone: true })],
]) {
  row(world, 'TBW8-ST-01', label, 'W2/W9: blocked by a wait, then ' + label + ' with nothing running → in_progress, blockedReason removed, activity "blocked → in_progress", one wake with one in_progress entry', async (tb) => {
    const { id, s, bindingId } = await taskAt(tb, STATUS.inProgress, 'end ' + label)
    await ask(tb, s)
    const blocked = await whenBlocked(tb, id, s)
    await tb.quiet()
    const mark = await tb.noticeMark()
    await end(tb, s)
    const t = await tb.taskWhen(id, (x) => x.status === STATUS.inProgress, 'W2: back to in_progress')
    assert.ok(!t.block, 'the settled native hook was cleared')
    assert.ok(t.version > blocked.version, 'the revert raises the version')
    assert.ok(logged(t, STATUS.blocked, STATUS.inProgress), 'activity logs blocked → in_progress: ' + json(t.activity))
    await tb.quiet()
    await tb.ownerTurn()
    const wakes = await wakesOf(tb, id, mark)
    assert.equal(wakes.length, 1, 'one wake after the wait ended: ' + json(wakes.map((n) => n.text)))
  })
}
row(world, 'TBW8-ST-02', 'ends running', 'W2: the wait ends with the session running → in_progress and no wake', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'ends running')
  await ask(tb, s)
  await whenBlocked(tb, id, s)
  await tb.quiet()
  const mark = await tb.noticeMark()
  await answered(tb, s, true)
  const t = await tb.taskWhen(id, (x) => x.status === STATUS.inProgress && stateIs(s, SESSION_STATE.running)(x), 'in_progress, running')
    assert.ok(!t.block, 'the settled native hook was cleared')
  await tb.quiet()
  assert.deepEqual(await wakesOf(tb, id, mark), [], 'a running session never wakes')
})
row(world, 'TBW8-ST-03', 'two waiting', 'W2: two sessions wait; one answered → still blocked; both answered → in_progress', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'two waiting')
  const s2 = await worker(tb, { pendingInteraction: false })
  await tb.attach(id, s2, TARGET.a.targetId)
  await ask(tb, s)
  await ask(tb, s2)
  await tb.taskWhen(id, (t) => blockedByWait(t) && stateIs(s2, SESSION_STATE.waiting)(t), 'both wait')
  await answered(tb, s)
  await tb.taskWhen(id, stateIs(s, SESSION_STATE.idle), 'the first answered')
  await tb.quiet()
  assert.ok(blockedByWait(await tb.task(id)), 'still blocked while the second waits: ' + json(await tb.task(id)))
  await answered(tb, s2)
  await tb.taskWhen(id, (t) => t.status === STATUS.inProgress, 'in_progress once none waits')
})
row(world, 'TBW8-ST-04', 'blocked by hand', 'W2 ("don\'t track who set blocked"): a task blocked by hand that then had a waiting session gets reason waiting_for_owner and returns to in_progress when the wait ends', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'blocked by hand')
  await tb.ok(TOOL.update, updateAt(id, STATUS.blocked))
  await ask(tb, s)
  await whenBlocked(tb, id, s)
  await answered(tb, s)
  const t = await tb.taskWhen(id, (x) => x.status === STATUS.inProgress, 'in_progress after the wait')
    assert.ok(!t.block, 'the settled native hook was cleared')
})
// C (the user, 2026-11-30): changed from "done by hand → in_progress at the wait's end": done is never moved by a wait.
// Updated, ST31: done by hand detaches the session; its listing republished waiting, then answered, moves nothing.
row(world, 'TBW8-ST-04', 'done by hand', '(updated, ST31) C: a task done by hand (its session detached) whose former session is then listed waiting and answered stays done throughout (same version, no blocked, no session)', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'done by hand')
  await tb.ok(TOOL.update, { id, status: STATUS.done })
  const done = await tb.task(id)
  assert.deepEqual(done.sessions, [], 'ST31: detached by the close')
  await ask(tb, s)
  await tb.quiet()
  assert.ok(!blockedByWait(await tb.task(id)), 'not blocked by the wait')
  await answered(tb, s)
  await tb.quiet()
  const t = await tb.task(id)
  assert.deepEqual([t.status, t.version], [STATUS.done, done.version], 'done stays done: ' + json(t))
})

// ---------------------------------------------------------------- W3: unknown holds the block
row(world, 'TBW8-ST-05', 'unknown after the wait', 'W3: blocked by a wait, then the target disconnects (unknown) → stays blocked waiting_for_owner; known again and idle → in_progress', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'unknown')
  await ask(tb, s)
  await whenBlocked(tb, id, s)
  await tb.call('coreTargets', { targets: [failed(TARGET.a)] })
  await tb.taskWhen(id, stateIs(s, SESSION_STATE.unknown), 'unknown')
  await answered(tb, s)
  await tb.quiet()
  assert.ok(blockedByWait(await tb.task(id)), 'an unknown session moves nothing: ' + json(await tb.task(id)))
  await tb.call('coreTargets', { targets: [connected(TARGET.a)] })
  await tb.taskWhen(id, (t) => t.status === STATUS.inProgress && stateIs(s, SESSION_STATE.idle)(t), 'known and idle → in_progress')
})
row(world, 'TBW8-ST-05', 'one unknown, one waited', 'W3: two sessions: one waits then is answered while the other is unknown → blocked waiting_for_owner until the unknown is known', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'mixed unknown')
  const other = await worker(tb, { target: TARGET.b, pendingInteraction: false })
  await tb.call('coreTargets', { targets: [connected(TARGET.a), connected(TARGET.b)] })
  await tb.attach(id, other, TARGET.b.targetId)
  await ask(tb, s)
  await whenBlocked(tb, id, s)
  await tb.call('coreTargets', { targets: [connected(TARGET.a), failed(TARGET.b)] })
  await tb.taskWhen(id, stateIs(other, SESSION_STATE.unknown), 'b unknown')
  await answered(tb, s)
  await tb.taskWhen(id, stateIs(s, SESSION_STATE.idle), 'a answered')
  await tb.quiet()
  assert.ok(blockedByWait(await tb.task(id)), 'held blocked by the unknown: ' + json(await tb.task(id)))
  await tb.call('coreTargets', { targets: [connected(TARGET.a), connected(TARGET.b)] })
  await tb.taskWhen(id, (t) => t.status === STATUS.inProgress, 'in_progress once known')
})

// ---------------------------------------------------------------- W4: never wakes while waiting
row(world, 'TBW8-EP-02', 'no wake', 'W4: a task blocked by a waiting session is not woken at Fishball stops', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'no wake')
  await ask(tb, s)
  await whenBlocked(tb, id, s)
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  await tb.ownerTurn()
  assert.deepEqual(await wakesOf(tb, id, mark), [], 'woken while waiting')
})
row(world, 'TBW8-EP-02', 'attach a waiting session', 'W4: attaching an already-waiting session to a todo task never wakes Fishball for it; the task ends blocked waiting_for_owner', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('attach waiting'))
  await tb.quiet()
  const s = await worker(tb, { pendingInteraction: true })
  const mark = await tb.noticeMark()
  const out = await tb.attach(id, s, TARGET.a.targetId)
  assert.equal(out.sessionState, SESSION_STATE.waiting, 'attach reports waiting: ' + json(out))
  await whenBlocked(tb, id, s)
  await tb.quiet()
  assert.deepEqual(await wakesOf(tb, id, mark), [], 'a task with a waiting session is not eligible')
})

// ---------------------------------------------------------------- W5: manual changes refused while waiting
/** W5: the refusal shape: code, allowed (updated, ST31: the row's closing targets, here [done, dropped]), a hint, sessions [{bindingId, sessionId}] of the waiting ones. */
function refusedWaiting(out, { taskId, from, to, waiting }) {
  refused(out, CODE.waitingForOwner, { taskId, from, to })
  assert.deepEqual([...out.allowed].sort(), [...CLOSING].sort(), 'allowed = the closing targets: ' + json(out))
  assert.ok(out.hint.trim().length > 0, 'a hint')
  assert.deepEqual((out.sessions ?? []).map((x) => [x.bindingId, x.sessionId]).sort(), waiting.map((w) => [w.bindingId, w.sessionId]).sort(), 'sessions: ' + json(out.sessions))
}
// Updated, ST31: blocked → done / dropped (closing) is no longer refused while a session waits: TBC-DT-01 covers it.
for (const to of [STATUS.todo, STATUS.awaitingReview]) {
  row(world, 'TBW8-DT-03', 'update → ' + to, '(updated, ST31) W5: while a session waits, taskboard_update blocked → ' + to + ' is refused SESSIONS_WAITING_FOR_OWNER (allowed [done, dropped], hint, the waiting session); nothing changes', async (tb) => {
    const { id, s, bindingId } = await taskAt(tb, STATUS.inProgress, 'refuse ' + to)
    await ask(tb, s)
    const before = await whenBlocked(tb, id, s)
    const revision = (await tb.read()).revision
    refusedWaiting(await tb.tool(TOOL.update, updateAt(id, to)), { taskId: id, from: STATUS.blocked, to, waiting: [{ bindingId, sessionId: s }] })
    const after = await tb.task(id)
    assert.deepEqual([after.status, after.version, (await tb.read()).revision], [STATUS.blocked, before.version, revision], 'a refused write changes nothing')
  })
}
for (const [label, from] of [['todo', STATUS.todo], ['blocked', STATUS.blocked]]) {
  row(world, 'TBW8-DT-03', 'in_progress keeps its code ' + label, 'W5: a requested in_progress keeps its existing code while waiting (' + (from === STATUS.todo ? 'START_VIA_ATTACH from todo' : 'IN_PROGRESS_VIA_RUNNING_SESSION otherwise') + ')', async (tb) => {
    const { id, s } = await taskAt(tb, STATUS.inProgress, 'in_progress ' + label)
    await ask(tb, s)
    await whenBlocked(tb, id, s)
    // The waiting task is blocked; "from todo" uses a second task in todo with the same waiting session.
    if (from === STATUS.blocked) { refused(await tb.tool(TOOL.update, { id, status: STATUS.inProgress }), CODE.inProgressViaRunning, { taskId: id, from: STATUS.blocked }); return }
    const todo = await tb.addOne(FIXTURE.title('todo with waiting'))
    refused(await tb.tool(TOOL.update, { id: todo, status: STATUS.inProgress }), CODE.startViaAttach, { taskId: todo, from: STATUS.todo })
  })
}
row(world, 'TBW8-DT-03', 'precedence over running', '(updated, ST31: the change is → awaiting_review) W5: one session waiting and another running → SESSIONS_WAITING_FOR_OWNER (not SESSIONS_STILL_RUNNING); sessions lists only the waiting one', async (tb) => {
  const { id, s, bindingId } = await taskAt(tb, STATUS.inProgress, 'precedence')
  const r = await worker(tb, { pendingInteraction: false })
  await tb.attach(id, r, TARGET.a.targetId)
  await setWorker(tb, r, { running: true, pendingInteraction: false })
  await ask(tb, s)
  await whenBlocked(tb, id, s)
  refusedWaiting(await tb.tool(TOOL.update, updateAt(id, STATUS.awaitingReview)), { taskId: id, from: STATUS.blocked, to: STATUS.awaitingReview, waiting: [{ bindingId, sessionId: s }] })
})
row(world, 'TBW8-DT-03', 'title only', 'W5 contrast: an update of the title only (no status) while waiting is not a status change and succeeds', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'title only')
  await ask(tb, s)
  await whenBlocked(tb, id, s)
  const title = FIXTURE.title('renamed while waiting')
  assert.equal((await tb.ok(TOOL.update, { id, title })).task.title, title)
})
row(world, 'TBW8-EP-03', 'board lock', '(updated, ST31) W5: while a session waits the board view\'s task.allowed is [done, dropped] and task.lock is {code: SESSIONS_WAITING_FOR_OWNER, hint}; once answered the lock is gone', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'lock')
  await ask(tb, s)
  await whenBlocked(tb, id, s)
  const t = (await tb.board()).tasks.find((x) => x.id === id)
  assert.deepEqual([...t.allowed].sort(), [...CLOSING].sort(), 'allowed: ' + json(t.allowed))
  assert.equal(t.lock?.code, CODE.waitingForOwner, 'lock: ' + json(t.lock))
  assert.equal(typeof t.lock?.hint, 'string')
  assert.ok(t.lock.hint.trim().length > 0)
  await answered(tb, s)
  await tb.taskWhen(id, (x) => x.status === STATUS.inProgress, 'answered')
  const free = (await tb.board()).tasks.find((x) => x.id === id)
  assert.notEqual(free.lock?.code, CODE.waitingForOwner, 'the waiting lock stayed: ' + json(free.lock))
  assert.ok(Array.isArray(free.allowed) && free.allowed.length > 0, 'allowed after the wait: ' + json(free.allowed))
})

// ---------------------------------------------------------------- W6: no flip-flop
row(world, 'TBW8-ST-06', 'stable', 'W6: repeated evaluations of the same waiting state change nothing more: same version, one "→ blocked" line, no running-forced in_progress', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'stable')
  await ask(tb, s, { running: true })
  const first = await whenBlocked(tb, id, s)
  for (let i = 0; i < 3; i++) {
    await ask(tb, s, { running: true })
    await tb.call('coreTurnFinished', { target: TARGET.a, sessionId: FIXTURE.remoteSession(), outcome: 'completed', text: FIXTURE.reportText('noise'), eventId: FIXTURE.eventId(), turnId: FIXTURE.turnId(), sequence: i + 1 })
    await tb.quiet()
  }
  const t = await tb.task(id)
  assert.deepEqual([t.status, t.version], [STATUS.blocked, first.version], 'no flip-flop: ' + json([first.version, t.version, t.status]))
  assert.equal(transitions(t, STATUS.inProgress, STATUS.blocked), 1, 'one in_progress → blocked line: ' + json(t.activity))
  assert.equal(transitions(t, STATUS.blocked, STATUS.inProgress), 0, 'no blocked → in_progress line while still waiting: ' + json(t.activity))
})

// ---------------------------------------------------------------- W7: the board view
row(world, 'TBW8-EP-04', 'wake state', 'W7: a task with a waiting session shows wake {state: waiting-for-owner, reason: waiting-for-owner} in the read and the board; its session entry state waiting', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'wake state')
  await ask(tb, s)
  await whenBlocked(tb, id, s)
  const read = await tb.task(id)
  const board = (await tb.board()).tasks.find((x) => x.id === id)
  for (const [name, t] of [['read', read], ['board', board]]) {
    assert.deepEqual([t.wake?.state, t.wake?.reason], [WAITING.wakeState, WAITING.wakeState], name + ' wake: ' + json(t.wake))
    assert.equal(sessionOf(t, s)?.state, SESSION_STATE.waiting, name + ' session state')
  }
})
row(world, 'TBW8-EP-04', 'unassigned', 'W7: an unassigned managed session that waits is listed among the board\'s unassigned sessions with state waiting', async (tb) => {
  const s = await worker(tb, { pendingInteraction: true })
  let entry
  const found = await until(async () => { entry = ((await tb.board()).unassigned ?? []).find((x) => x.sessionId === s); return entry?.state === SESSION_STATE.waiting }, WAIT.untilMs, WAIT.pollMs)
  assert.ok(found, 'unassigned waiting entry: ' + json(entry))
})
for (const [label, remove] of [
  ['detach', (tb, { id, bindingId }) => tb.ok(TOOL.detach, { taskId: id, bindingId })],
  ['release', (tb, { s }) => setWorker(tb, s, { gone: true })],
]) {
  row(world, 'TBW8-V2-01', label, 'losing a native wait source asks for board feedback instead of inventing an answer', async (tb) => {
    const waiting = await waitingFrom(tb, STATUS.inProgress, label)
    const blocked = await whenBlocked(tb, waiting.id, waiting.s)
    await remove(tb, waiting)
    const after = await tb.taskWhen(waiting.id, (t) => t.sessions.length === 0 && t.block?.hook.native !== true)
    assert.equal(after.status, STATUS.blocked)
    assert.equal(after.block?.hook.kind, 'userFeedback')
    assert.notEqual(after.block?.hook.requestId, blocked.block.hook.requestId)
  })
}
