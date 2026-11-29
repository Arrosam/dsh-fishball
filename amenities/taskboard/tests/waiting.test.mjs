// System rows of the waiting rule (the user's decisions of 2026-11-30, relayed by the lead, W1–W9; C §2, §3.1,
// §5, §6 as amended): an attached session waiting on the owner (sessions_list pendingInteraction true) forces its
// task to blocked (waiting_for_owner) from any status, beats running, and reverts to in_progress when the wait ends
// (waking Fishball once when nothing runs); unknown holds the block; manual changes are refused
// SESSIONS_WAITING_FOR_OWNER; the board view shows waiting-for-owner; routine expiry is deferred while a session
// waits. One booted DSH with the fake core; see USE-CASES.md (TBW8-*).
import assert from 'node:assert/strict'
import { sleep, until } from 'fishball-test-helpers/wait'
import { BLOCKED_REASON, CODE, FIXTURE, MS_PER_SECOND, ROUTE, ROUTINE, SESSION_STATE, STATUS, TARGET, TOOL, WAIT, WAITING, WAKE_TEXT } from './system/constants.mjs'
import { refused, row, sessionOf, setWorker, worker } from './system/cases.mjs'
import { connected, failed, json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-waiting')
const ALL = Object.freeze([STATUS.todo, STATUS.inProgress, STATUS.blocked, STATUS.awaitingReview, STATUS.done, STATUS.dropped])
const stateIs = (sessionId, state) => (t) => sessionOf(t, sessionId)?.state === state
const blockedByWait = (t) => t.status === STATUS.blocked && t.blockedReason === BLOCKED_REASON.waitingForOwner
const isWake = (n) => n.wake === true && (String(n.text).includes(WAKE_TEXT.todo) || String(n.text).includes(WAKE_TEXT.inProgress))
const wakesOf = async (tb, id, from) => (await tb.noticesOf(id, from)).filter(isWake)
const entryCount = (text, taskId) => String(text).split(taskId).length - 1
/** W9: whether the task's activity logs the status change from → to ('<from> → <to>'). */
const logged = (t, from, to) => json(t?.activity ?? []).includes(WAITING.transition(from, to))
const transitions = (t, from, to) => (t?.activity ?? []).filter((a) => json(a).includes(WAITING.transition(from, to))).length

/** The session asks the owner (a question, plan review or permission): pendingInteraction true, its turn not running. */
const ask = (tb, s, extra = {}) => setWorker(tb, s, { running: false, pendingInteraction: true, ...extra })
/** The wait ends: pendingInteraction false with the given running flag. */
const answered = (tb, s, running = false) => setWorker(tb, s, { running, pendingInteraction: false })

/** A task at `status` with one idle attached session on target a; answers {id, s, bindingId}. */
async function taskAt(tb, status, label = status) {
  const id = await tb.addOne(FIXTURE.title('wait ' + label))
  const s = await worker(tb, { pendingInteraction: false })
  if (status === STATUS.todo || status === STATUS.blocked) await tb.ok(TOOL.update, { id, status: STATUS.blocked })
  const { bindingId } = await tb.attach(id, s, TARGET.a.targetId)
  if (status === STATUS.todo) await tb.ok(TOOL.update, { id, status: STATUS.todo })
  if ([STATUS.awaitingReview, STATUS.done, STATUS.dropped].includes(status)) await tb.ok(TOOL.update, { id, status })
  const t = await tb.task(id)
  assert.equal(t.status, status, 'precondition: the task is ' + status + ': ' + json(t))
  return { id, s, bindingId }
}
/** Waits until the task is blocked by the wait and its session reads waiting. */
const whenBlocked = (tb, id, s, why = 'W1: the wait forces blocked (waiting_for_owner)') => tb.taskWhen(id, (t) => blockedByWait(t) && stateIs(s, SESSION_STATE.waiting)(t), why)

// ---------------------------------------------------------------- W1: waiting forces blocked from any status
for (const status of ALL) {
  row(world, 'TBW8-DT-01', status, 'W1/W9: an attached session that waits forces a ' + status + ' task to blocked with blockedReason waiting_for_owner; the session reads waiting' + (status === STATUS.blocked ? '' : '; activity "' + status + ' → blocked", version rises'), async (tb) => {
    const { id, s } = await taskAt(tb, status)
    const before = await tb.task(id)
    await ask(tb, s)
    const t = await whenBlocked(tb, id, s)
    assert.notEqual(sessionOf(t, s)?.state, SESSION_STATE.running, 'a waiting session is never running at the same time')
    if (status !== STATUS.blocked) {
      assert.ok(t.version > before.version, 'the host-made change raises the version: ' + json([before.version, t.version]))
      assert.ok(logged(t, status, STATUS.blocked), 'activity logs ' + WAITING.transition(status, STATUS.blocked) + ': ' + json(t.activity))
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
  ['the session stopped (idle)', (tb, s) => setWorker(tb, s, { running: false, pendingInteraction: false })],
  ['detached', async (tb, s, id, bindingId) => { assert.equal((await tb.ok(TOOL.detach, { taskId: id, bindingId })).closed, true) }],
  ['released (no longer listed)', (tb, s) => setWorker(tb, s, { gone: true })],
]) {
  row(world, 'TBW8-ST-01', label, 'W2/W9: blocked by a wait, then ' + label + ' with nothing running → in_progress, blockedReason removed, activity "blocked → in_progress", one wake with one in_progress entry', async (tb) => {
    const { id, s, bindingId } = await taskAt(tb, STATUS.inProgress, 'end ' + label)
    await ask(tb, s)
    const blocked = await whenBlocked(tb, id, s)
    await tb.quiet()
    const mark = await tb.noticeMark()
    await end(tb, s, id, bindingId)
    const t = await tb.taskWhen(id, (x) => x.status === STATUS.inProgress, 'W2: back to in_progress')
    assert.ok(!Object.hasOwn(t, 'blockedReason') || t.blockedReason === undefined || t.blockedReason === null, 'blockedReason removed: ' + json(t.blockedReason))
    assert.ok(t.version > blocked.version, 'the revert raises the version')
    assert.ok(logged(t, STATUS.blocked, STATUS.inProgress), 'activity logs blocked → in_progress: ' + json(t.activity))
    await tb.quiet()
    const wakes = await wakesOf(tb, id, mark)
    assert.equal(wakes.length, 1, 'one wake after the wait ended: ' + json(wakes.map((n) => n.text)))
    assert.equal(entryCount(wakes[0].text, id), 1, 'one entry for the task')
    assert.ok(wakes[0].text.includes(WAKE_TEXT.inProgress), 'the in_progress entry: ' + wakes[0].text)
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
  assert.ok(!t.blockedReason, 'blockedReason removed: ' + json(t.blockedReason))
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
for (const [label, setup] of [
  ['blocked by hand', async (tb, id) => { await tb.ok(TOOL.update, { id, status: STATUS.blocked }) }],
  ['done by hand', async (tb, id) => { await tb.ok(TOOL.update, { id, status: STATUS.done }) }],
]) {
  row(world, 'TBW8-ST-04', label, 'W2 ("don\'t track who set blocked"): a task ' + label + ' that then had a waiting session returns to in_progress when the wait ends', async (tb) => {
    const { id, s } = await taskAt(tb, STATUS.inProgress, label)
    await setup(tb, id)
    await ask(tb, s)
    await whenBlocked(tb, id, s)
    await answered(tb, s)
    const t = await tb.taskWhen(id, (x) => x.status === STATUS.inProgress, 'in_progress after the wait')
    assert.ok(!t.blockedReason, json(t))
  })
}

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
/** W5: the refusal shape: code, allowed [], a hint, sessions [{bindingId, sessionId}] of the waiting ones. */
function refusedWaiting(out, { taskId, from, to, waiting }) {
  refused(out, CODE.waitingForOwner, { taskId, from, to })
  assert.deepEqual(out.allowed, [], 'allowed []: ' + json(out))
  assert.ok(out.hint.trim().length > 0, 'a hint')
  assert.deepEqual((out.sessions ?? []).map((x) => [x.bindingId, x.sessionId]).sort(), waiting.map((w) => [w.bindingId, w.sessionId]).sort(), 'sessions: ' + json(out.sessions))
}
for (const to of [STATUS.todo, STATUS.awaitingReview, STATUS.done, STATUS.dropped]) {
  row(world, 'TBW8-DT-03', 'update → ' + to, 'W5: while a session waits, taskboard_update blocked → ' + to + ' is refused SESSIONS_WAITING_FOR_OWNER (allowed [], hint, the waiting session); nothing changes', async (tb) => {
    const { id, s, bindingId } = await taskAt(tb, STATUS.inProgress, 'refuse ' + to)
    await ask(tb, s)
    const before = await whenBlocked(tb, id, s)
    const revision = (await tb.read()).revision
    refusedWaiting(await tb.tool(TOOL.update, { id, status: to }), { taskId: id, from: STATUS.blocked, to, waiting: [{ bindingId, sessionId: s }] })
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
row(world, 'TBW8-DT-03', 'precedence over running', 'W5: one session waiting and another running → SESSIONS_WAITING_FOR_OWNER (not SESSIONS_STILL_RUNNING); sessions lists only the waiting one', async (tb) => {
  const { id, s, bindingId } = await taskAt(tb, STATUS.inProgress, 'precedence')
  const r = await worker(tb, { pendingInteraction: false })
  await tb.attach(id, r, TARGET.a.targetId)
  await setWorker(tb, r, { running: true, pendingInteraction: false })
  await ask(tb, s)
  await whenBlocked(tb, id, s)
  refusedWaiting(await tb.tool(TOOL.update, { id, status: STATUS.done }), { taskId: id, from: STATUS.blocked, to: STATUS.done, waiting: [{ bindingId, sessionId: s }] })
})
row(world, 'TBW8-DT-03', 'title only', 'W5 contrast: an update of the title only (no status) while waiting is not a status change and succeeds', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'title only')
  await ask(tb, s)
  await whenBlocked(tb, id, s)
  const title = FIXTURE.title('renamed while waiting')
  assert.equal((await tb.ok(TOOL.update, { id, title })).task.title, title)
})
row(world, 'TBW8-DT-04', 'owner save', 'W5: the owner\'s whole-board save of blocked → done while a session waits is 409 SESSIONS_WAITING_FOR_OWNER with the taskId; the whole save is refused', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'save')
  await ask(tb, s)
  await whenBlocked(tb, id, s)
  const { before, response } = await tb.save((body) => ({ ...body, tasks: body.tasks.map((t) => (t.id === id ? { ...t, status: STATUS.done } : t)) }))
  assert.deepEqual([response.status, response.json?.code, response.json?.taskId], [ROUTE.status.conflict, CODE.waitingForOwner, id], response.text)
  const after = await tb.board()
  assert.deepEqual([after.revision, after.tasks.find((t) => t.id === id).status], [before.revision, STATUS.blocked])
})
row(world, 'TBW8-EP-03', 'board lock', 'W5: while a session waits the board view\'s task.allowed is [] and task.lock is {code: SESSIONS_WAITING_FOR_OWNER, hint}; once answered the lock is gone', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'lock')
  await ask(tb, s)
  await whenBlocked(tb, id, s)
  const t = (await tb.board()).tasks.find((x) => x.id === id)
  assert.deepEqual(t.allowed, [], 'allowed: ' + json(t.allowed))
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
row(world, 'TBW8-EP-05', 'expired contrast', 'W7: a todo task blocked by routine expiry (no session) shows wake.state expired, not waiting-for-owner', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('expired view'))
  await tb.ok(TOOL.routine, { taskId: id, minIntervalSeconds: FIXTURE.routineSeconds, durationSeconds: FIXTURE.routineSeconds })
  const t = await tb.taskWhen(id, (x) => x.status === STATUS.blocked && x.blockedReason === BLOCKED_REASON.routineExpired, 'expired')
  assert.equal(t.wake?.state, WAITING.expiredState, json(t.wake))
})
row(world, 'TBW8-EP-05', 'waiting is not expired', 'W7: blockedReason waiting_for_owner alone is not expiry: the task with a routine that has not expired reads waiting-for-owner; once answered its wake state is not expired', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'not expired')
  await tb.ok(TOOL.routine, { taskId: id, maxWakesPerDay: ROUTINE.largeDaily, unlimited: true })
  await ask(tb, s)
  const t = await whenBlocked(tb, id, s)
  assert.equal(t.wake?.state, WAITING.wakeState, json(t.wake))
  await answered(tb, s)
  const back = await tb.taskWhen(id, (x) => x.status === STATUS.inProgress, 'answered')
  assert.notEqual(back.wake?.state, WAITING.expiredState, json(back.wake))
  assert.notEqual(back.wake?.state, WAITING.wakeState, 'still waiting-for-owner after the wait: ' + json(back.wake))
})

// ---------------------------------------------------------------- W8: expiry deferred while waiting
/** C §6: the expiry notice is the one notice naming the task that is not a work wake (as review-findings TBR-ST-01). */
const expiryNotices = (list) => list.filter((n) => !isWake(n))
row(world, 'TBW8-ST-07', 'expiry during a wait', 'W8/W7: a routine that expires while the session waits is deferred (blocked waiting_for_owner, wake waiting-for-owner, no expiry notice); answered → blocked routine_expired (not in_progress), one expiry notice, wake expired', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'expiry wait')
  await ask(tb, s)
  await whenBlocked(tb, id, s)
  const mark = await tb.noticeMark()
  await tb.ok(TOOL.routine, { taskId: id, minIntervalSeconds: FIXTURE.routineSeconds, durationSeconds: FIXTURE.routineSeconds })
  await sleep(FIXTURE.routineSeconds * MS_PER_SECOND + WAIT.expiryMarginMs)
  await tb.quiet()
  const held = await tb.task(id)
  assert.deepEqual([held.status, held.blockedReason, held.wake?.state], [STATUS.blocked, BLOCKED_REASON.waitingForOwner, WAITING.wakeState], 'deferred while waiting: ' + json([held.status, held.blockedReason, held.wake]))
  assert.deepEqual(expiryNotices(await tb.noticesOf(id, mark)), [], 'no expiry notice while waiting')
  await answered(tb, s)
  const t = await tb.taskWhen(id, (x) => x.status === STATUS.blocked && x.blockedReason === BLOCKED_REASON.routineExpired, 'expiry applied once none waits')
  assert.equal(t.wake?.state, WAITING.expiredState, json(t.wake))
  await tb.quiet()
  const final = await tb.task(id)
  assert.equal(final.status, STATUS.blocked, 'ends blocked, not in_progress: ' + final.status)
  assert.equal(expiryNotices(await tb.noticesOf(id, mark)).length, 1, 'one expiry notice: ' + json((await tb.noticesOf(id, mark)).map((n) => n.text)))
  assert.deepEqual(await wakesOf(tb, id, mark), [], 'no work wake for an expired task')
})
row(world, 'TBW8-ST-07', 'wait ends running then stops', 'W8: expired during a wait, answered while running → in_progress, no expiry yet; stopped → blocked routine_expired', async (tb) => {
  const { id, s } = await taskAt(tb, STATUS.inProgress, 'expiry running')
  await ask(tb, s)
  await whenBlocked(tb, id, s)
  await tb.ok(TOOL.routine, { taskId: id, minIntervalSeconds: FIXTURE.routineSeconds, durationSeconds: FIXTURE.routineSeconds })
  await sleep(FIXTURE.routineSeconds * MS_PER_SECOND + WAIT.expiryMarginMs)
  await answered(tb, s, true)
  await tb.taskWhen(id, (x) => x.status === STATUS.inProgress && stateIs(s, SESSION_STATE.running)(x), 'running keeps it in_progress')
  await setWorker(tb, s, { running: false, pendingInteraction: false })
  await tb.taskWhen(id, (x) => x.status === STATUS.blocked && x.blockedReason === BLOCKED_REASON.routineExpired, 'expiry once stopped')
})
