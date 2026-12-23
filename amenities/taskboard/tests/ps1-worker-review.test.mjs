// Regressions of the formal PS1-WORKER review of 0a3d34e5b (2026-12-22), the board's part, written from the required
// behaviour alone: B1 a task's own step calls against its close, B3 an order under the manager's stop, B4 the last work of a
// worker whose DSH changed address, B5 the owner's Stop and closed tasks against starts. World: ./ps1-worker/world.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A } from './tb2a/world.mjs'
import { P, T1, TARGET, W1, accepted, ensured, fixture, json, procedureTask, refused, until, work, world } from './ps1-worker/world.mjs'

const A = W1.action
const S = TB2A.status
const O = W1.outcome
const WORKER = 'session-fbtest-review-worker'
const FAILED = 'fbtest-start-refused'
const ROUTE = Object.freeze({ drop: '/api/fishball-taskboard/drop', approve: '/api/fishball-taskboard/approve', reopen: '/api/fishball-taskboard/reopen' })
/** Harness bound for "it does not hang". */
const SOON_MS = 3_000
const on = (t, options = {}) => world(t, { taskSessions: true, ...options })
const led = (t, options = {}) => world(t, { doc: fixture({ led: [T1.own, T1.own2] }), ...options })
/** The promise's value, or a failure naming what still hangs. */
async function soon(promise, label) {
  let timer
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new assert.AssertionError({ message: 'still pending: ' + label })), SOON_MS) })
  try { return await Promise.race([promise, late]) } finally { clearTimeout(timer) }
}
const stepOf = (w, id, stepId) => w.task(id).procedure.stages.flatMap((s) => s.steps).find((s) => s.id === stepId)
const stops = (w, sessionId) => w.bridgeCalls.filter((c) => c.method === 'session_stop' && c.payload.sessionId === sessionId).length

// ------------------------------------------------------------------------------- B1: own step calls and a close

/**
 * A world whose core stops a task session as the real one does: it cancels the running turn and waits until the turn's tool
 * calls have returned. turn(taskId, calls) runs calls one after another in one turn, each with the turn's signal.
 */
async function turnWorld(t) {
  const turns = new Map()
  const w = await led(t, {
    member: (core) => ({ ...core, taskSessions: { ...core.taskSessions, async stopActivity(taskId) { const turn = turns.get(taskId); turn?.controller.abort(); await turn?.done; return core.taskSessions.stopActivity(taskId) } } }),
  })
  w.turn = (taskId, calls) => {
    const controller = new AbortController()
    const results = []
    const done = (async () => { for (const args of calls) results.push(await w.own(taskId, W1.step, { taskId, ...args }, { signal: controller.signal })) })()
    turns.set(taskId, { controller, done })
    return { controller, results, done }
  }
  return w
}
/** Holds the session_stop of one worker until the returned release. */
function holdStop(w, sessionId) {
  const gate = Promise.withResolvers()
  w.io.stopPlan.set(sessionId, () => gate.promise)
  return gate.resolve
}
const done = (stepId) => ({ action: 'done', stepId })
const dropBy = Object.freeze({
  'its manager\'s taskboard_update': (w, id) => w.manage(P.own, W1.update, { id, status: S.dropped }),
  'the owner\'s Drop': (w, id) => w.ownerPost(ROUTE.drop, { taskId: id, expectedVersion: w.task(id).version }),
})

test('B1a a task\'s turn ends two parallel steps in one response; its manager drops the task while the first is stopping its worker: the drop finishes, the second call ends refused and does nothing later, and an unrelated task closes too', async (t) => {
  const w = await turnWorld(t)
  const { id, left, right, workers } = await procedureTask(w)
  const release = holdStop(w, workers.left)
  const turn = w.turn(id, [done(left), done(right)])
  await w.settle()
  assert.equal(stops(w, workers.left), 1, 'precondition: the first step is stopping its worker')
  const dropping = dropBy['its manager\'s taskboard_update'](w, id)
  await w.settle()
  const other = w.manage(P.own, W1.update, { id: T1.own2, status: S.done })
  release()
  accepted(await soon(dropping, 'the drop'), 'drop')
  await soon(turn.done, 'the turn')
  accepted(await soon(other, 'the unrelated close'), 'unrelated')
  assert.equal(turn.results.length, 2)
  assert.equal(turn.results[1].ok, false, json(turn.results[1]))
  assert.deepEqual([w.task(id).status, w.task(T1.own2).status], [S.dropped, S.done])
  assert.notEqual(stepOf(w, id, right).status, S.done, 'the refused step was not ended')
  const after = json(w.doc())
  await w.settle(20)
  assert.equal(json(w.doc()), after, 'nothing later')
})

for (const [who, drop] of Object.entries(dropBy)) {
  test('B1g a task\'s step call waits behind ' + who + ' dropping it, itself behind an unrelated close: once that finishes, the drop does too and the call ends refused', async (t) => {
    const w = await turnWorld(t)
    const { id, left } = await procedureTask(w)
    await w.worker(T1.own2, WORKER, 'running')
    const release = holdStop(w, WORKER)
    const other = w.manage(P.own, W1.update, { id: T1.own2, status: S.dropped })
    await w.settle()
    const dropping = drop(w, id)
    await w.settle()
    const turn = w.turn(id, [done(left)])
    await w.settle()
    release()
    accepted(await soon(other, 'the unrelated close'))
    accepted(await soon(dropping, 'the drop'), 'drop')
    await soon(turn.done, 'the turn')
    assert.deepEqual([w.task(id).status, turn.results[0].ok], [S.dropped, false], json(turn.results))
    assert.notEqual(stepOf(w, id, left).status, S.done)
  })
}

test('B1b the owner approves the final review of a procedure task while its own turn has a step call queued: the approval finishes and the call ends refused', async (t) => {
  const w = await turnWorld(t)
  const { id, left, right, later } = await procedureTask(w)
  accepted(await w.own(id, W1.step, { taskId: id, ...done(left) }))
  accepted(await w.own(id, W1.step, { taskId: id, ...done(right) }))
  accepted(await w.own(id, W1.step, { taskId: id, ...done(later), review: { whatToReview: 'fbtest what', howToVerify: 'fbtest how' } }))
  const task = w.task(id)
  assert.equal(task.status, S.awaitingReview, 'precondition')
  // An unrelated close holds the queue, so the approval and the call both wait behind it.
  await w.worker(T1.own2, WORKER, 'running')
  const release = holdStop(w, WORKER)
  const other = w.manage(P.own, W1.update, { id: T1.own2, status: S.dropped })
  await w.settle()
  const approving = w.ownerPost(ROUTE.approve, { taskId: id, expectedVersion: task.version, reviewId: task.review.id })
  await w.settle()
  const turn = w.turn(id, [{ action: 'redo', stepId: later, note: 'fbtest once more' }])
  await w.settle()
  release()
  accepted(await soon(approving, 'the approval'), 'approve')
  await soon(turn.done, 'the turn')
  accepted(await soon(other, 'the unrelated close'))
  assert.deepEqual([w.task(id).status, turn.results[0].ok], [S.done, false], json(turn.results))
})

test('B1c a manager marks a plain task done while its own turn calls taskboard_step: both end', async (t) => {
  const w = await turnWorld(t)
  await w.worker(T1.own, WORKER, 'running')
  const release = holdStop(w, WORKER)
  const closing = w.manage(P.own, W1.update, { id: T1.own, status: S.done })
  await w.settle()
  const turn = w.turn(T1.own, [done('fbtest-step')])
  release()
  accepted(await soon(closing, 'the close'))
  await soon(turn.done, 'the turn')
  assert.deepEqual([w.task(T1.own).status, turn.results[0].ok], [S.done, false])
})

test('B1d a queued step call whose turn is cancelled leaves the queue at once, refused, and never runs', async (t) => {
  const w = await turnWorld(t)
  const { id, left, workers } = await procedureTask(w)
  await w.worker(T1.own2, WORKER, 'running')
  const release = holdStop(w, WORKER)
  const other = w.manage(P.own, W1.update, { id: T1.own2, status: S.dropped })
  await w.settle()
  const turn = w.turn(id, [done(left)])
  await w.settle()
  const before = json(w.task(id))
  turn.controller.abort()
  await soon(turn.done, 'the cancelled call')
  assert.equal(turn.results[0].ok, false, json(turn.results[0]))
  release()
  accepted(await soon(other, 'the close it waited behind'))
  await w.settle(20)
  assert.deepEqual([json(w.task(id)), stops(w, workers.left)], [before, 0], 'it never ran')
})

test('B1e a step call of a task that is being closed is refused at once, while the close still waits for a worker', async (t) => {
  const w = await turnWorld(t)
  const { id, left, right, workers } = await procedureTask(w)
  const release = holdStop(w, workers.right)
  const dropping = w.manage(P.own, W1.update, { id, status: S.dropped })
  await w.settle(12)
  assert.equal(stops(w, workers.right), 1, 'precondition: the close is stopping a worker')
  const turn = w.turn(id, [done(left)])
  await soon(turn.done, 'the call')
  assert.equal(turn.results[0].ok, false, json(turn.results[0]))
  release()
  accepted(await soon(dropping, 'the drop'))
  assert.notEqual(stepOf(w, id, left).status, S.done)
  assert.equal(w.task(id).status, S.dropped)
})

test('B1f a task session that never stops: the close goes on after core\'s bounded answer (stopped false)', async (t) => {
  const w = await led(t, {
    member: (core) => ({ ...core, taskSessions: { ...core.taskSessions, async stopActivity(taskId) { await new Promise((resolve) => setTimeout(resolve, 300)); return { ok: true, taskId, sessionId: 'session-fishball-task-fbtest-' + taskId, stopped: false } } } }),
  })
  accepted(await soon(w.manage(P.own, W1.update, { id: T1.own, status: S.dropped }), 'the drop'))
  assert.equal(w.task(T1.own).status, S.dropped)
})

// ------------------------------------------------------------------------ B3: an order under the manager's stop

for (const step of [false, true]) {
  test('B3 workSession for an order (order: true) of a task its manager stopped is refused TASK_STOPPED and changes nothing (' + (step ? 'a step\'s' : 'a task\'s') + ' worker); without order it answers as before; another task\'s order and one after resume are accepted', async (t) => {
    const w = await led(t)
    const made = step ? await procedureTask(w) : null
    const taskId = made?.id ?? T1.own
    const sessionId = made?.workers.left ?? WORKER
    if (!step) await w.worker(taskId, sessionId)
    await w.worker(T1.own2, WORKER + '-other')
    const args = { taskId, ...(step ? { stepId: made.left } : {}), targetId: TARGET.targetId, endpointEpoch: TARGET.endpointEpoch, sessionId }
    const order = (more = {}) => w.port().workSession({ ...args, order: true, ...more })
    accepted(await order(), 'before the stop')
    accepted(await w.act(P.own, A.stop, { taskId }))
    const before = json(w.doc())
    refused(await order(), 'TASK_STOPPED')
    accepted(await w.port().workSession(args), 'no order')
    accepted(await w.port().workSession({ ...args, order: false }), 'order false')
    refused(await order({ sessionId: WORKER + '-other' }), 'WORK_SESSION_NOT_BOUND')
    assert.equal(json(w.doc()), before, 'nothing changed')
    accepted(await w.port().workSession({ taskId: T1.own2, targetId: args.targetId, endpointEpoch: args.endpointEpoch, sessionId: WORKER + '-other', order: true }), 'another task')
    accepted(await w.act(P.own, A.resume, { taskId }))
    accepted(await order(), 'after resume')
  })
}

// ------------------------------------------------------------------------- B4: a worker whose DSH changed address

test('B4 lastWork answers the exact epoch first, else the newest binding of the same target and session under another epoch, ended (its endedAt) or active (its attachedAt); never another target\'s or session\'s', async (t) => {
  const w = await led(t)
  const at = (endpointEpoch, more = {}) => ({ targetId: TARGET.targetId, endpointEpoch, sessionId: WORKER, ...more })
  const last = (epoch, more) => w.port().lastWork(at(epoch, more))
  const bindingOf = (id) => w.doc().bindings.find((b) => b.bindingId === id)
  const answerOf = (taskId, id, time) => ({ taskId, stepId: null, bindingId: id, endedAt: bindingOf(id)[time] })
  const [e1, e2, e3] = [TARGET.endpointEpoch, 'epoch-fbtest-second', 'epoch-fbtest-third']
  const first = await w.worker(T1.own, WORKER)
  assert.deepEqual(last(e2), answerOf(T1.own, first, 'attachedAt'), 'still active under the old address')
  await w.repoint(e2)
  assert.ok(bindingOf(first).endedAt, 'precondition: the old address ended the binding')
  assert.deepEqual(last(e2), answerOf(T1.own, first, 'endedAt'), 'ended under the old address')
  const second = await w.worker(T1.own2, WORKER)
  assert.deepEqual(last(e1), answerOf(T1.own, first, 'endedAt'), 'the exact epoch first, although a newer binding exists')
  assert.deepEqual(last(e3), answerOf(T1.own2, second, 'attachedAt'), 'the newest is active')
  await w.repoint(e3)
  assert.deepEqual(last(e3), answerOf(T1.own2, second, 'endedAt'), 'the newest is ended')
  assert.deepEqual(last(e2), answerOf(T1.own2, second, 'endedAt'), 'exact')
  for (const more of [{ targetId: 'tgt-fbtest-other' }, { sessionId: WORKER + '-other' }]) for (const epoch of [e1, e3]) assert.equal(last(epoch, more), null, json(more))
})

/** The same DSH removed and added again is listed under another targetId. */
const READDED = 'tgt-fbtest-readded'
/** A board whose core lists the targets show() names; one worker of T1.own bound under TARGET, ended or active. */
async function readdedWorld(t, { ended, doc } = {}) {
  let ids = [TARGET.targetId]
  const w = await led(t, {
    ...(doc === undefined ? {} : { doc }),
    member: (core) => ({ ...core, ui: { ...core.ui, targets: { ...core.ui.targets, list: () => {
      const now = core.ui.targets.list()
      return { ...now, targets: ids.flatMap((targetId) => now.targets.map((target) => ({ ...target, targetId }))) }
    } } } }),
  })
  w.show = async (...next) => { ids = next; await w.observe() }
  w.asked = (targetId = READDED) => w.port().lastWork({ targetId, endpointEpoch: 'epoch-fbtest-readded', sessionId: WORKER })
  if (doc !== undefined) return w
  w.bindingId = await w.worker(T1.own, WORKER)
  if (ended) accepted(await w.manage(P.own, TB2A.tool.detach, { taskId: T1.own, bindingId: w.bindingId }), 'precondition: detach')
  return w
}
const boundAs = (w, bindingId) => { const b = w.doc().bindings.find((x) => x.bindingId === bindingId); return { taskId: b.taskId, stepId: null, bindingId, endedAt: b.endedAt ?? b.attachedAt } }

for (const ended of [false, true]) {
  test('N17a a DSH removed and added again: lastWork asked with its new, listed targetId answers the worker\'s ' + (ended ? 'ended' : 'active') + ' binding under the target no longer listed, with its task and time', async (t) => {
    const w = await readdedWorld(t, { ended })
    await w.show(READDED)
    assert.deepEqual(w.asked(), boundAs(w, w.bindingId))
    assert.equal(w.port().lastWork({ targetId: READDED, endpointEpoch: 'epoch-fbtest-readded', sessionId: WORKER + '-other' }), null, 'another session')
  })

  test('N17b lastWork never answers the other target\'s ' + (ended ? 'ended' : 'active') + ' binding while that target is still listed, while the asking one is not, or when the asking one has a binding of its own', async (t) => {
    const w = await readdedWorld(t, { ended })
    await w.show(TARGET.targetId, READDED)
    assert.equal(w.asked(), null, 'the old target is still listed')
    await w.show('tgt-fbtest-third')
    assert.equal(w.asked(), null, 'the asking target is not listed')
    await w.show()
    assert.equal(w.asked(), null, 'nothing is listed')
    // An older binding under the asking target itself, of another task.
    const doc = w.doc()
    const own = { ...doc.bindings.find((b) => b.bindingId === w.bindingId), bindingId: 'b_50000000-0000-4000-8000-000000000017', taskId: T1.own2, targetId: READDED, attachedAt: 1, endedAt: 2 }
    const later = await readdedWorld(t, { doc: { ...doc, bindings: [...doc.bindings, own] } })
    await later.show(READDED)
    assert.deepEqual(later.asked(), boundAs(later, own.bindingId), 'its own binding')
  })
}

// --------------------------------------------------------------- B5: the owner's Stop, closed tasks and starts

test('B5a a manager\'s start of a task the owner stopped before its brief was taken in is refused TASK_STOPPED_BY_OWNER on taskId and runs nothing; after the owner continues it is accepted', async (t) => {
  const w = await on(t)
  const { id } = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work()] })).created[0]
  assert.equal(w.doc().handoffs[0].items[0].state, 'queued', 'precondition: the brief was never taken in')
  await w.taskTurn(id, O.stopped)
  const before = w.frozen()
  refused(await w.act(P.own, A.start, { taskId: id }), W1.code.ownerStopped, 'taskId')
  assert.equal(w.frozen(), before, 'nothing run, nothing written')
  await w.ownerSays(id)
  accepted(await w.act(P.own, A.start, { taskId: id }))
})

/** How far the first start got before its task is closed, and what the close leaves of its journal item. */
const LEFT = Object.freeze([
  ['reserved and failed', (w) => { w.planTaskEnsure(() => ({ reject: FAILED })) }, 'reserved', 'cancelled'],
  ['reserved, its start still in flight', (w) => { w.core.instance.taskSessions.ensure = () => new Promise(() => {}) }, 'reserved', 'cancelled'],
  ['queued (its session is bound)', () => {}, 'queued', 'queued'],
])
for (const [label, arrange, from, to] of LEFT) for (const status of [S.dropped, S.done]) {
  test('B5b a task closed (' + status + ') with its handoff ' + label + ' leaves the item ' + to + '; no restart runs it while closed; reopened, it can be started (an accepted task without a session cannot be reopened, as documented)', async (t) => {
    const w = await on(t)
    arrange(w)
    const adding = w.manage(P.own, TB2A.tool.add, { tasks: [work()] })
    adding.catch(() => {})
    const { taskId: id } = await until(() => w.doc().handoffs?.[0]?.items[0], 'journaled')
    const states = (world) => world.doc().handoffs.flatMap((r) => r.items).filter((x) => x.taskId === id).map((x) => x.state)
    await w.settle(12)
    assert.deepEqual(states(w), [from], 'precondition')
    accepted(await soon(w.manage(P.own, W1.update, { id, status }), 'the close'), 'close')
    await w.settle(12)
    assert.ok(states(w).every((state) => state === to), json(states(w)))
    const later = await on(t, { doc: w.doc() })
    await later.settle(12)
    assert.deepEqual(ensured(later), [], 'not run while closed')
    const reopened = await later.ownerPost(ROUTE.reopen, { taskId: id, expectedVersion: later.task(id).version, instruction: 'fbtest go on' })
    if (status === S.done && from === 'reserved') return void refused(reopened, W1.code.noSession)
    accepted(reopened, 'reopen')
    accepted(await later.act(P.own, A.start, { taskId: id }), 'start after the reopen')
    assert.ok(later.sessionOf(id))
  })
}

// ------------------------------------------------------ B-R4 (review of f08cff6b0): a reopen that is still running

const STILL_RUNNING = 'task-reopen-still-running'
for (const [label, body] of [['Reopen', (w, id) => [ROUTE.reopen, { taskId: id, expectedVersion: w.task(id).version, instruction: 'fbtest go on' }]],
  ['the first message', (w, id) => ['/api/fishball-taskboard/reopen-message', { taskId: id, sessionId: w.task(id).taskSessionId, expectedVersion: w.task(id).version, message: 'fbtest go on', submissionId: 'fbtest-sub-' + id }]]]) {
  test('BR4a ' + label + ' of a closed task whose old turn has not ended is refused with reason ' + STILL_RUNNING + ' and changes nothing; another task\'s reopen waiting behind it goes on; tried again later it succeeds', async (t) => {
    const w = await led(t)
    for (const id of [T1.own, T1.own2]) accepted(await w.manage(P.own, W1.update, { id, status: S.dropped }), 'close')
    const member = w.core.instance.taskSessions
    const { reopen } = member
    const gate = Promise.withResolvers()
    member.reopen = async (request) => {
      if (request.taskId !== T1.own) return reopen(request)
      await gate.promise
      throw Object.assign(new Error('fbtest still running'), { code: STILL_RUNNING })
    }
    const before = json(w.task(T1.own))
    const first = w.ownerPost(...body(w, T1.own))
    await w.settle()
    const second = w.ownerPost(...body(w, T1.own2))
    await w.settle()
    gate.resolve()
    const out = await soon(first, 'the refused reopen')
    assert.deepEqual([out.ok, out.code, out.reason], [false, 'TASK_REOPEN_FAILED', STILL_RUNNING], json(out))
    accepted(await soon(second, 'the other reopen'), 'the other task')
    assert.deepEqual([json(w.task(T1.own)), w.task(T1.own2).status], [before, S.inProgress])
    member.reopen = reopen
    accepted(await w.ownerPost(...body(w, T1.own)), 'later')
    assert.equal(w.task(T1.own).status, S.inProgress)
  })
}
