// System rows of the waiting rule (the user's decisions of 2026-11-30, relayed by the lead, W1–W9; C §2, §3.1,
// §5, §6 as amended): an attached session waiting on the owner (sessions_list pendingInteraction true) forces its
// task to blocked (waiting_for_owner) from any status, beats running, and reverts to in_progress when the wait ends
// (waking Fishball once when nothing runs); unknown holds the block; manual changes are refused
// SESSIONS_WAITING_FOR_OWNER (every cell of the table: the unit rules rows); the board view shows waiting-for-owner.
// One booted DSH with the fake core; see USE-CASES.md (TBW8-*).
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { CLOSING, CODE, FIXTURE, OPEN_STATUSES, SESSION_STATE, STATUS, TARGET, TOOL, WAIT, WAITING, WAKE_TEXT } from './system/constants.mjs'
import { statusChange, refused, row, inputs, sessionOf, setWorker, worker } from './system/cases.mjs'
import { answered, ask, blockedByWait, stateIs, taskAt, waitingFrom, whenBlocked } from './system/waiting.mjs'
import { connected, failed, json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-waiting')
const isWake = (n) => n.wake === true && (String(n.text).includes(WAKE_TEXT.todo) || String(n.text).includes(WAKE_TEXT.inProgress))
const wakesOf = async (tb, id, from) => (await tb.noticesOf(id, from)).filter(isWake)
const entryCount = (text, taskId) => String(text).split(taskId).length - 1
/** W9: the number of activity lines logging the status change from → to ('<from> → <to>'). */
const transitions = (t, from, to) => (t?.activity ?? []).filter((a) => json(a).includes(WAITING.transition(from, to))).length

// ---------------------------------------------------------------- W1: waiting forces blocked from any OPEN status
// (C, the user 2026-11-30: done / dropped are never moved by a wait: status-table TBT-DT-02.) W1: a session reporting
// running true and runningSubagents 2 beside pendingInteraction true is waiting, not running (the in_progress input).
row(world, 'TBW8-DT-01', 'every open status', '(updated, ST31: from todo an already-waiting session is attached) W1/W9: an attached session that waits forces a ' + OPEN_STATUSES.join(' / ') + ' task to blocked with blockedReason waiting_for_owner; the session reads waiting, never running; but from blocked, activity "<status> → blocked" and the version rises', async (tb) => {
  await inputs(OPEN_STATUSES.map((s) => [s]), async (status) => {
    const { id, s, before } = await waitingFrom(tb, status, status, status === STATUS.inProgress ? { running: true, runningSubagents: 2 } : {})
    const t = await whenBlocked(tb, id, s)
    assert.notEqual(sessionOf(t, s)?.state, SESSION_STATE.running, 'a waiting session is never running at the same time')
    if (status === STATUS.blocked) return
    assert.ok(t.version > before.version, 'the host-made change raises the version: ' + json([before.version, t.version]))
    // From todo the attach starts the task first (rule 3), so the line may read in_progress → blocked.
    const from = status === STATUS.todo ? [STATUS.todo, STATUS.inProgress] : [status]
    assert.ok(from.some((f) => transitions(t, f, STATUS.blocked) > 0), 'activity logs ' + WAITING.transition(status, STATUS.blocked) + ': ' + json(t.activity))
  })
})
row(world, 'TBW8-EP-01', 'pendingInteraction not exactly true', 'contrast: pendingInteraction "true", 1 or null is no wait: an idle in_progress task stays in_progress, the session idle', async (tb) => {
  await inputs([['"true"', 'true'], ['1', 1], ['null', null]], async (label, value) => {
    const { id, s } = await taskAt(tb, STATUS.inProgress, 'not true ' + label)
    await setWorker(tb, s, { running: false, pendingInteraction: value })
    await tb.quiet()
    const t = await tb.task(id)
    assert.deepEqual([t.status, sessionOf(t, s)?.state], [STATUS.inProgress, SESSION_STATE.idle], json(t))
  })
})

// ---------------------------------------------------------------- W1, W5: waiting beats running
row(world, 'TBW8-DT-03', 'waiting beats running', '(updated, ST31) W1/W5: one session waiting and another running → blocked (waiting_for_owner), the other still running; → awaiting_review is refused SESSIONS_WAITING_FOR_OWNER (allowed [done, dropped], a hint, sessions only the waiting one) and changes nothing; a title-only update is no status change and succeeds', async (tb) => {
  const { id, s, bindingId } = await taskAt(tb, STATUS.inProgress, 'precedence')
  const r = await worker(tb, { pendingInteraction: false })
  await tb.attach(id, r, TARGET.a.targetId)
  await setWorker(tb, r, { running: true, pendingInteraction: false })
  await tb.taskWhen(id, stateIs(r, SESSION_STATE.running), 'the second session runs')
  await ask(tb, s)
  const before = await whenBlocked(tb, id, s)
  assert.equal(sessionOf(before, r)?.state, SESSION_STATE.running, 'the other session still reads running')
  const revision = (await tb.read()).revision
  const out = await tb.tool(TOOL.update, statusChange(id, STATUS.awaitingReview))
  refused(out, CODE.waitingForOwner, { taskId: id, from: STATUS.blocked, to: STATUS.awaitingReview })
  assert.deepEqual([...out.allowed].sort(), [...CLOSING].sort(), 'allowed = the closing targets: ' + json(out))
  assert.ok(out.hint.trim().length > 0, 'a hint')
  assert.deepEqual((out.sessions ?? []).map((x) => [x.bindingId, x.sessionId]), [[bindingId, s]], 'sessions: ' + json(out.sessions))
  const after = await tb.task(id)
  assert.deepEqual([after.status, after.version, (await tb.read()).revision], [STATUS.blocked, before.version, revision], 'a refused write changes nothing')
  const title = FIXTURE.title('renamed while waiting')
  assert.equal((await tb.ok(TOOL.update, { id, title })).task.title, title)
})

// ---------------------------------------------------------------- W2: the wait ends → in_progress
const ENDS = Object.freeze([
  ['answered (pendingInteraction false)', (tb, s) => answered(tb, s), 1],
  ['the session stopped (idle)', (tb, s) => setWorker(tb, s, { running: false, pendingInteraction: false }), 1],
  ['detached', async (tb, s, id, bindingId) => { assert.equal((await tb.ok(TOOL.detach, { taskId: id, bindingId })).closed, true) }, 1],
  ['released (no longer listed)', (tb, s) => setWorker(tb, s, { gone: true }), 1],
  ['answered while running', (tb, s) => answered(tb, s, true), 0],
])
row(world, 'TBW8-ST-01', 'the wait ends', 'W2/W9: blocked by a wait, then ' + ENDS.map(([label]) => label).join(' / ') + ' → in_progress, blockedReason removed, version up, activity "blocked → in_progress"; at the next stop one wake with one in_progress entry each, none for the running one', async (tb) => {
  const tasks = []
  for (const [label, end, wakes] of ENDS) {
    const { id, s, bindingId } = await taskAt(tb, STATUS.inProgress, 'end ' + label)
    await ask(tb, s)
    tasks.push({ label, end, wakes, id, s, bindingId, blocked: await whenBlocked(tb, id, s) })
  }
  await tb.quiet()
  const mark = await tb.noticeMark()
  await inputs(tasks.map((x) => [x.label, x]), async (label, { end, id, s, bindingId, blocked }) => {
    await end(tb, s, id, bindingId)
    const t = await tb.taskWhen(id, (x) => x.status === STATUS.inProgress, 'W2: back to in_progress')
    assert.ok(t.blockedReason === undefined || t.blockedReason === null, 'blockedReason removed: ' + json(t.blockedReason))
    assert.ok(t.version > blocked.version, 'the revert raises the version')
    assert.ok(transitions(t, STATUS.blocked, STATUS.inProgress) > 0, 'activity logs blocked → in_progress: ' + json(t.activity))
  })
  await tb.quiet()
  await tb.ownerTurn()
  await inputs(tasks.map((x) => [x.label, x]), async (label, { id, wakes }) => {
    const found = await wakesOf(tb, id, mark)
    assert.equal(found.length, wakes, wakes + ' wake(s) after the wait ended: ' + json(found.map((n) => n.text)))
    if (wakes) assert.ok(entryCount(found[0].text, id) === 1 && found[0].text.includes(WAKE_TEXT.inProgress), 'one in_progress entry: ' + found[0].text)
  })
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
  await tb.ok(TOOL.update, statusChange(id, STATUS.blocked))
  await ask(tb, s)
  await whenBlocked(tb, id, s)
  await answered(tb, s)
  const t = await tb.taskWhen(id, (x) => x.status === STATUS.inProgress, 'in_progress after the wait')
  assert.ok(!t.blockedReason, json(t))
})
// C (the user, 2026-11-30): done is never moved by a wait. Updated, ST31: done by hand detaches the session; its listing
// republished waiting, then answered, moves nothing.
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
row(world, 'TBW8-EP-02', 'attach a waiting session', 'W4: attaching an already-waiting session to a todo task reports waiting and ends blocked waiting_for_owner; Fishball is not woken for it, at the attach or at a stop', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('attach waiting'))
  await tb.quiet()
  const s = await worker(tb, { pendingInteraction: true })
  const mark = await tb.noticeMark()
  const out = await tb.attach(id, s, TARGET.a.targetId)
  assert.equal(out.sessionState, SESSION_STATE.waiting, 'attach reports waiting: ' + json(out))
  await whenBlocked(tb, id, s)
  await tb.quiet()
  await tb.ownerTurn()
  assert.deepEqual(await wakesOf(tb, id, mark), [], 'a task with a waiting session is not eligible')
})

// ---------------------------------------------------------------- W5, W7: the board view
row(world, 'TBW8-EP-03', 'board view', '(updated, ST31) W5/W7: while a session waits the read and the board show wake {state, reason} waiting-for-owner and the session waiting; the board\'s task.allowed is [done, dropped] and task.lock {code: SESSIONS_WAITING_FOR_OWNER, hint}; once answered the lock is gone', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'lock')
  await ask(tb, s)
  await whenBlocked(tb, id, s)
  const view = (await tb.board()).tasks.find((x) => x.id === id)
  for (const [name, t] of [['read', await tb.task(id)], ['board', view]]) {
    assert.deepEqual([t.wake?.state, t.wake?.reason], [WAITING.wakeState, WAITING.wakeState], name + ' wake: ' + json(t.wake))
    assert.equal(sessionOf(t, s)?.state, SESSION_STATE.waiting, name + ' session state')
  }
  assert.deepEqual([...view.allowed].sort(), [...CLOSING].sort(), 'allowed: ' + json(view.allowed))
  assert.ok(view.lock?.code === CODE.waitingForOwner && view.lock.hint?.trim().length > 0, 'lock: ' + json(view.lock))
  await answered(tb, s)
  await tb.taskWhen(id, (x) => x.status === STATUS.inProgress, 'answered')
  const free = (await tb.board()).tasks.find((x) => x.id === id)
  assert.notEqual(free.lock?.code, CODE.waitingForOwner, 'the waiting lock stayed: ' + json(free.lock))
  assert.ok(Array.isArray(free.allowed) && free.allowed.length > 0, 'allowed after the wait: ' + json(free.allowed))
})
row(world, 'TBW8-EP-04', 'unassigned', 'W7: an unassigned managed session that waits is listed among the board\'s unassigned sessions with state waiting', async (tb) => {
  const s = await worker(tb, { pendingInteraction: true })
  let entry
  const found = await until(async () => { entry = ((await tb.board()).unassigned ?? []).find((x) => x.sessionId === s); return entry?.state === SESSION_STATE.waiting }, WAIT.untilMs, WAIT.pollMs)
  assert.ok(found, 'unassigned waiting entry: ' + json(entry))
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
