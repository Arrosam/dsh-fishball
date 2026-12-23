/**
 * W03 (工作事件按绑定往返 / work events routed by binding; DESIGN §41.1, §41.2), core's routing half: a connector event
 * from a worker is enqueued only on its owning task's lane. Written from the requirements only (black box; core's src/
 * was not read for expectations; the task spec .agents/split-handoff/tasks/W03.md and the lead's contract R1–R5).
 *
 * Requirement facts restated:
 * - R1 (board port): workOwner({targetId, endpointEpoch, sessionId}) -> {taskId, stepId, bindingId} of the ONE active
 *   work binding of that worker on exactly that target epoch, else null. Here the board is a stand-in registered through
 *   fishballInstance.taskPort.register that restates R1 (./w03/world.mjs); the board's own answer is
 *   amenities/taskboard's w03-*.test.mjs.
 * - R2: an event no interceptor takes goes to Fishball's wake queue. If its sourceSessionId is a worker R1 reports bound to
 *   task T AND port.taskSessionIdFor(T) is non-null, it is enqueued ONLY on T's lane ({kind: 'task', sessionId}) and its
 *   payloadRef carries taskId T; main gets no record and no turn. Otherwise (null source, unbound, T without its own
 *   Session) it goes to main as before. Every connector type. Replaying the same event (same eventId, same target epoch)
 *   adds nothing. Ownership is decided once and kept (core's acceptance ledger): a restart's recovery never re-routes.
 *   With no board at all (no task port and no board that opened its queue capability) every event is main's as before;
 *   while a live board has opened boardQueue and holds NO port yet, events with a non-null sourceSessionId are enqueued
 *   nowhere (deferred); a held port without workOwner (an older board) means main, as before W03; once the board
 *   registers its full port they are routed (lead decisions, 2026-12-18). A newer revision of the same request supersedes an older unhanded one.
 * - R3: a lane presents only its own records.
 * - R5 (core's half): an event an interceptor releases to Fishball (ctl.release) is routed by R2, exactly once.
 * - W03-1: interleaved marked question / approval / result from A's and B's workers -> each task only its own, main no
 *   new record or turn, a replay adds nothing.
 *
 * Level: system. A booted DSH 0.3 with core (./w03/fixture.mjs, child ./w03/world.mjs), fake target DSHs X and Y in this
 * process, task Sessions A and B created as the board creates them (taskSessions.create by the traced board row, so
 * their lanes are real), main the Fishball manager. Observation points: core's wake queue file (every record ever seen,
 * its target and payloadRef), each Session's admitted wake items (decodeWakeSource over its log) and turn starts.
 * Techniques: EP over event types and over routing classes (bound with own Session / without / unbound / null source /
 * detached / other target / other epoch), decision table of R2, state transitions (no port -> port without workOwner ->
 * full port; r1 -> r2; first delivery -> replay; routed -> restart -> replay with a changed board answer).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { until } from 'fishball-test-helpers/wait'
import {
  HARNESS, W03_WORLD as WW, admitted, admittedAll, anyRecord, boot, connect, connected, createTask, epochOf, fakeTarget, isTaskTarget,
  json, marker, mentions, messageEvent, offerEvent, recordsOf, requestId, resultEvent, retirementEvent, routedTo, settlementEvent, turnsOf, workerId,
} from './w03/fixture.mjs'

const TASK = Object.freeze({ A: 't_w03_route_A', B: 't_w03_route_B', N: 't_w03_route_N', D: 't_w03_route_D' })
/** Test data: an endpoint epoch X never had. */
const OLD_EPOCH = 'e-fbtestw03oldepoch01'
const OPTIONS = Object.freeze({ timeout: 300_000 })
const E = K1.EVENT_TYPE

const W = { fakes: {} }
before(async () => {
  W.h = await boot()
  W.main = (await W.h.call('ensure')).id
  assert.deepEqual(await W.h.call('w03PortRegister', { kind: WW.port.full }), { ok: true }, 'harness: the stand-in is the only port')
  await W.h.call('w03WatchStart')
  W.A = await createTask(W.h, TASK.A)
  W.B = await createTask(W.h, TASK.B)
  assert.equal(new Set([W.main, W.A, W.B]).size, 3, 'harness: three distinct Sessions')
  W.fakes.x = await fakeTarget('fbtest-w03-route-x')
  W.fakes.y = await fakeTarget('fbtest-w03-route-y')
  W.x = await connect(W.h, W.fakes.x)
  W.y = await connect(W.h, W.fakes.y)
})
after(async () => {
  await W.h?.stop()
  for (const fake of Object.values(W.fakes)) await fake.stop().catch(() => {})
})

/** A worker of `taskId` on `view`'s epoch (preset board state); answers its id. */
async function bound(taskId, view, label, more = {}) {
  const sessionId = workerId(label)
  await W.h.call('w03Seed', { binding: { taskId, ...epochOf(view), sessionId, ...more } })
  return sessionId
}
/** Every record of `eventId` is on `sessionId`'s task lane and carries taskId `taskId` in its payloadRef. */
async function onlyOnLane(eventId, sessionId, taskId, where) {
  const records = await recordsOf(W.h, eventId)
  assert.ok(records.length > 0, where + ': recorded')
  for (const r of records) {
    assert.ok(isTaskTarget(r.target, sessionId), where + ': only the owner\'s lane: ' + json(r.target))
    assert.equal(r.payloadRef?.taskId, taskId, where + ': payloadRef carries the task: ' + json(r.payloadRef))
  }
}
/** Every record of `eventId` is main's (no task lane), and main admits it. */
async function toMain(eventId, where) {
  const records = await anyRecord(W.h, eventId)
  assert.ok(records.length > 0, where + ': recorded')
  for (const r of records) assert.notEqual(r.target?.kind, 'task', where + ': main\'s lane, never a task\'s: ' + json(r.target))
  await admittedAll(W.h, W.main, [eventId], where)
  for (const s of [W.A, W.B]) assert.deepEqual(await admitted(W.h, s, eventId), [], where + ': no task admits it')
}
/** Nothing of `eventIds` was admitted by `sessionId`. */
async function noneAdmitted(sessionId, eventIds, where) {
  for (const id of eventIds) assert.deepEqual(await admitted(W.h, sessionId, id), [], where + ': ' + sessionId + ' admitted nothing of ' + id)
}

test('W03-R2-EP-01 every connector type from A\'s worker (permission, question, plan-review, turn-finished, message, settlement, retirement): each recorded only on A\'s task lane with payloadRef.taskId; main no record and no turn; B nothing; A admits the waking ones', OPTIONS, async () => {
  const x = W.fakes.x
  const worker = await bound(TASK.A, W.x, 'ep-a')
  const approvalId = requestId('ep')
  const permission = offerEvent(x, E.permission, { worker, approvalId })
  const question = offerEvent(x, E.question, { worker, approvalId: requestId('ep-q') })
  const plan = offerEvent(x, E.planReview, { worker, approvalId: requestId('ep-p') })
  const result = resultEvent(x, { worker })
  const message = messageEvent(x, { worker })
  const first = [permission, question, plan, result, message]
  const mainTurns = await turnsOf(W.h, W.main)
  x.enqueue(...first)
  for (const e of first) await routedTo(W.h, e.eventId, W.A, e.type)
  await admittedAll(W.h, W.A, first.map((e) => e.eventId), 'A\'s waking events')
  // The request's end follows the offers it ends (K1: a settlement or retirement follows the event it ends).
  const settlement = settlementEvent(x, { worker, approvalId })
  const retirement = retirementEvent(x, { worker, retiredEventId: question.eventId })
  x.enqueue(settlement, retirement)
  for (const e of [settlement, retirement]) await routedTo(W.h, e.eventId, W.A, e.type)
  const all = [...first, settlement, retirement]
  await sleep(HARNESS.budget.settleMs)
  for (const e of all) await onlyOnLane(e.eventId, W.A, TASK.A, e.type)
  await noneAdmitted(W.main, all.map((e) => e.eventId), 'main')
  await noneAdmitted(W.B, all.map((e) => e.eventId), 'B')
  assert.equal(await turnsOf(W.h, W.main), mainTurns, 'main started no turn')
})

test('W03-1 A\'s and B\'s workers interleave marked question, approval and result: each task lane holds and admits only its own, each text only its own markers; main no record and no turn; a replay of all six adds no record and no admission', OPTIONS, async () => {
  const x = W.fakes.x
  const wA = await bound(TASK.A, W.x, 'w03-1-a')
  const wB = await bound(TASK.B, W.x, 'w03-1-b')
  const m = { qA: marker('qA'), pA: marker('pA'), rA: marker('rA'), qB: marker('qB'), pB: marker('pB'), rB: marker('rB') }
  const ev = {
    qA: offerEvent(x, E.question, { worker: wA, approvalId: requestId('qa'), prompt: m.qA }),
    pB: offerEvent(x, E.permission, { worker: wB, approvalId: requestId('pb'), prompt: m.pB }),
    pA: offerEvent(x, E.permission, { worker: wA, approvalId: requestId('pa'), prompt: m.pA }),
    qB: offerEvent(x, E.question, { worker: wB, approvalId: requestId('qb'), prompt: m.qB }),
    rA: resultEvent(x, { worker: wA, text: m.rA }),
    rB: resultEvent(x, { worker: wB, text: m.rB }),
  }
  const order = [ev.qA, ev.pB, ev.pA, ev.qB, ev.rA, ev.rB]
  const own = { A: [ev.qA, ev.pA, ev.rA], B: [ev.qB, ev.pB, ev.rB] }
  const marks = { A: [m.qA, m.pA, m.rA], B: [m.qB, m.pB, m.rB] }
  const lanes = [['A', W.A, TASK.A, 'B'], ['B', W.B, TASK.B, 'A']]
  const mainTurns = await turnsOf(W.h, W.main)
  x.enqueue(...order)
  for (const [who, sessionId] of lanes) await admittedAll(W.h, sessionId, own[who].map((e) => e.eventId), who + ' admits its own three')
  await sleep(HARNESS.budget.settleMs)
  for (const [who, sessionId, taskId, other] of lanes) {
    for (const e of own[who]) await onlyOnLane(e.eventId, sessionId, taskId, who + ' ' + e.type)
    await noneAdmitted(sessionId, own[other].map((e) => e.eventId), who)
    const text = json(await W.h.call('w03Texts', { sessionId }))
    for (const mk of marks[who]) assert.ok(text.includes(mk), who + '\'s log shows its own marker ' + mk)
    for (const mk of marks[other]) assert.ok(!text.includes(mk), who + '\'s log never shows ' + other + '\'s marker ' + mk)
  }
  await noneAdmitted(W.main, order.map((e) => e.eventId), 'main')
  const mainText = json(await W.h.call('w03Texts', { sessionId: W.main }))
  for (const mk of Object.values(m)) assert.ok(!mainText.includes(mk), 'main\'s log never shows ' + mk)
  assert.equal(await turnsOf(W.h, W.main), mainTurns, 'main started no turn')

  // Replay: the very same six events (same eventIds, same target epoch) once more.
  const before = new Map()
  for (const e of order) before.set(e.eventId, (await recordsOf(W.h, e.eventId)).map((r) => r.appearances))
  x.enqueue(...order)
  await sleep(HARNESS.budget.settleMs * 2)
  for (const e of order) {
    assert.deepEqual((await recordsOf(W.h, e.eventId)).map((r) => r.appearances), before.get(e.eventId), e.type + ': the replay added no record')
  }
  for (const [who, sessionId] of lanes) for (const e of own[who]) assert.equal((await admitted(W.h, sessionId, e.eventId)).length, 1, who + ' admitted ' + e.type + ' exactly once')
  await noneAdmitted(W.main, order.map((e) => e.eventId), 'main after the replay')
  assert.equal(await turnsOf(W.h, W.main), mainTurns, 'main started no turn after the replay')
})

test('W03-R2-DT-01 routing decision table: null source, unbound worker, bound to a task without its own Session, detached binding, binding only on another target, binding only on another epoch -> main as before (asked with X\'s epoch); bound with own Session -> that task only', OPTIONS, async () => {
  const x = W.fakes.x
  const rows = []
  rows.push({ label: 'null source', event: messageEvent(x, { worker: null }), owner: null })
  rows.push({ label: 'unbound worker', worker: workerId('unbound') })
  rows.push({ label: 'task without its own Session', worker: await bound(TASK.N, W.x, 'no-session') })
  const detached = workerId('detached')
  await W.h.call('w03Detach', { bindingId: await W.h.call('w03Seed', { binding: { taskId: TASK.A, ...epochOf(W.x), sessionId: detached } }) })
  rows.push({ label: 'detached binding of A', worker: detached })
  rows.push({ label: 'A\'s binding on Y only', worker: await bound(TASK.A, W.y, 'other-target') })
  const oldEpoch = workerId('old-epoch')
  await W.h.call('w03Seed', { binding: { taskId: TASK.A, targetId: W.x.targetId, endpointEpoch: OLD_EPOCH, sessionId: oldEpoch } })
  rows.push({ label: 'A\'s binding on an earlier epoch of X', worker: oldEpoch })
  rows.push({ label: 'control: A\'s binding on X', worker: await bound(TASK.A, W.x, 'control'), owner: W.A })
  for (const row of rows) row.event ??= offerEvent(x, E.permission, { worker: row.worker, approvalId: requestId('dt') })
  await W.h.call('w03ClearLog')
  x.enqueue(...rows.map((r) => r.event))
  for (const row of rows) {
    if (row.owner) { await routedTo(W.h, row.event.eventId, row.owner, row.label); await admittedAll(W.h, row.owner, [row.event.eventId], row.label) }
    else await toMain(row.event.eventId, row.label)
  }
  await sleep(HARNESS.budget.settleMs)
  const control = rows.at(-1)
  await onlyOnLane(control.event.eventId, W.A, TASK.A, control.label)
  await noneAdmitted(W.main, [control.event.eventId], control.label)
  const asked = await W.h.call('w03Log', { method: WW.method.workOwner })
  for (const row of rows.filter((r) => r.worker)) {
    const mine = asked.filter((e) => e.args?.sessionId === row.worker)
    assert.ok(mine.length > 0, row.label + ': the board was asked about the worker')
    for (const e of mine) assert.deepEqual({ targetId: e.args.targetId, endpointEpoch: e.args.endpointEpoch }, epochOf(W.x), row.label + ': asked with X\'s own epoch')
  }
})

test('W03-R2-ST-01a no board ever registered in this process: a worker\'s event is main\'s, delivered', OPTIONS, async (t) => {
  const h = await boot()
  t.after(() => h.stop())
  const fake = await fakeTarget('fbtest-w03-route-alone')
  t.after(() => fake.stop().catch(() => {}))
  const main = (await h.call('ensure')).id
  await h.call('w03WatchStart')
  await connect(h, fake)
  const event = offerEvent(fake, E.permission, { worker: workerId('alone'), approvalId: requestId('alone') })
  fake.enqueue(event)
  await admittedAll(h, main, [event.eventId], 'no board')
  for (const r of await recordsOf(h, event.eventId)) assert.equal(r.target.kind, 'main')
})

test('W03-R2-ST-01b (updated, AUD-P1-06) a board port withdrawn after it was registered in this process -> a worker\'s event is enqueued nowhere until a port is back, whether or not the board opened its queue (a null-source event still reaches main); a held port without workOwner (an older board) -> main, the waiting events included; the full port -> a new worker event routed to A only, and the earlier ones are never re-routed', OPTIONS, async () => {
  const x = W.fakes.x
  const worker = await bound(TASK.A, W.x, 'deferred')
  const event = (label) => offerEvent(x, E.permission, { worker, approvalId: requestId(label) })
  const noBoard = event('no-board')
  const deferred = event('deferred')
  const older = event('older-board')
  const routed = event('routed')
  const plain = messageEvent(x, { worker: null })
  try {
    assert.equal(await W.h.call('w03PortWithdraw'), true)
    x.enqueue(noBoard)
    await sleep(HARNESS.budget.settleMs)
    assert.deepEqual(await recordsOf(W.h, noBoard.eventId), [], 'the port withdrawn: the worker\'s event waits')
    assert.deepEqual(await W.h.call('w03BoardOpen'), { ok: true }, 'harness: the board opens its queue capability')
    x.enqueue(deferred, plain)
    await toMain(plain.eventId, 'control: a null-source event while the board has no port')
    await sleep(HARNESS.budget.settleMs)
    for (const e of [noBoard, deferred]) assert.deepEqual(await recordsOf(W.h, e.eventId), [], 'a live board without a port: the worker\'s event is enqueued nowhere')
    assert.deepEqual(await W.h.call('w03PortRegister', { kind: WW.port.noOwner }), { ok: true })
    for (const e of [noBoard, deferred]) await toMain(e.eventId, 'a port without workOwner: the waiting event goes to main')
    x.enqueue(older)
    await toMain(older.eventId, 'a port without workOwner: a new worker event goes to main')
  } finally {
    assert.deepEqual(await W.h.call('w03PortRegister', { kind: WW.port.full }), { ok: true })
  }
  x.enqueue(routed)
  await routedTo(W.h, routed.eventId, W.A, 'after the board registered its full port')
  await admittedAll(W.h, W.A, [routed.eventId], 'A admits the routed event')
  await sleep(HARNESS.budget.settleMs)
  await onlyOnLane(routed.eventId, W.A, TASK.A, 'routed')
  await noneAdmitted(W.main, [routed.eventId], 'main')
  await noneAdmitted(W.B, [routed.eventId], 'B')
  // Decided once: the main-routed events stay main\'s now that the board routes.
  for (const e of [noBoard, deferred, older]) {
    for (const rec of await recordsOf(W.h, e.eventId)) assert.notEqual(rec.target?.kind, 'task', 'never re-routed: ' + json(rec.target))
    await noneAdmitted(W.A, [e.eventId], 'A')
  }
})

test('W03-R2-ST-02 revisions: r1 and r2 of one request of A\'s worker arrive together -> A admits r2 and never r1 (r1 superseded while unhanded); main admits neither', OPTIONS, async () => {
  const x = W.fakes.x
  const worker = await bound(TASK.A, W.x, 'revisions')
  const approvalId = requestId('rev')
  const r1 = offerEvent(x, E.permission, { worker, approvalId, revision: 1 })
  const r2 = offerEvent(x, E.permission, { worker, approvalId, revision: 2 })
  x.enqueue(r1, r2)
  await admittedAll(W.h, W.A, [r2.eventId], 'A admits r2')
  await sleep(HARNESS.budget.settleMs)
  assert.deepEqual(await admitted(W.h, W.A, r1.eventId), [], 'A never admits the superseded r1')
  await noneAdmitted(W.main, [r1.eventId, r2.eventId], 'main')
  for (const e of [r1, r2]) for (const r of await recordsOf(W.h, e.eventId)) assert.ok(isTaskTarget(r.target, W.A), 'revision records stay on A\'s lane: ' + json(r.target))
})

test('W03-R2-INT-01 an interceptor accepts and releases a worker\'s turn-finished to Fishball: A\'s bound worker -> A\'s lane exactly once, payload intact, main nothing; an unbound worker\'s -> main', OPTIONS, async () => {
  const x = W.fakes.x
  const worker = await bound(TASK.A, W.x, 'released')
  const loose = workerId('released-loose')
  assert.deepEqual(await W.h.call('w03Intercept', { sessionIds: [worker, loose] }), { ok: true }, 'harness: the interceptor is registered')
  const text = marker('released')
  const result = resultEvent(x, { worker, text })
  const other = resultEvent(x, { worker: loose })
  x.enqueue(result, other)
  let seen = []
  assert.ok(await until(async () => { seen = await W.h.call('w03Intercepted'); return [result, other].every((e) => seen.some((s) => s.eventId === e.eventId && s.released !== null)) }, HARNESS.budget.routeMs, HARNESS.budget.pollMs), 'harness: both reached the interceptor: ' + json(seen))
  for (const e of [result, other]) assert.deepEqual(seen.filter((s) => s.eventId === e.eventId).map((s) => [s.accepted, s.released]), [[true, true]], 'accepted then released once: ' + e.eventId)
  await routedTo(W.h, result.eventId, W.A, 'released result')
  await admittedAll(W.h, W.A, [result.eventId], 'A admits the released result')
  await toMain(other.eventId, 'released result of an unbound worker')
  await sleep(HARNESS.budget.settleMs)
  await onlyOnLane(result.eventId, W.A, TASK.A, 'released result')
  const records = await recordsOf(W.h, result.eventId)
  assert.deepEqual(records.map((r) => r.appearances), [1], 'exactly one record, once: ' + json(records))
  assert.equal((await admitted(W.h, W.A, result.eventId)).length, 1, 'A admits it exactly once')
  assert.ok(json(await W.h.call('w03Texts', { sessionId: W.A })).includes(text), 'the report text reaches A intact')
  await noneAdmitted(W.main, [result.eventId], 'main')
})

test('W03-R2-ST-03 restart: an event routed to task D (whose lane has no live Agent, so its record waits) stays D\'s after a restart in which the board now answers the worker as A\'s and the connector replays it: no record for A or main, neither admits it', OPTIONS, async () => {
  const x = W.fakes.x
  const D = (await W.h.call('create', { agentPreset: HARNESS.preset })).sessionId
  await W.h.call('w03BindTask', { taskId: TASK.D, sessionId: D })
  const worker = await bound(TASK.D, W.x, 'restart')
  const event = offerEvent(x, E.permission, { worker, approvalId: requestId('restart') })
  x.enqueue(event)
  await routedTo(W.h, event.eventId, D, 'before the restart')
  await onlyOnLane(event.eventId, D, TASK.D, 'before the restart')
  const home = W.h.home
  await W.h.stop()
  W.h = await boot(home)
  await W.h.call('ensure')
  // The board after the restart: D keeps its Session, but the worker is now bound to A.
  await W.h.call('w03BindTask', { taskId: TASK.A, sessionId: W.A })
  await W.h.call('w03BindTask', { taskId: TASK.D, sessionId: D })
  await W.h.call('w03Seed', { binding: { taskId: TASK.A, ...epochOf(W.x), sessionId: worker } })
  await W.h.call('w03WatchStart')
  assert.deepEqual(await W.h.call('w03PortRegister', { kind: WW.port.full }), { ok: true })
  const view = await connected(W.h, W.x.targetId)
  assert.equal(view.endpointEpoch, W.x.endpointEpoch, 'harness: X keeps its endpoint epoch across the restart')
  x.enqueue(event)
  await sleep(HARNESS.budget.settleMs * 2)
  const records = await recordsOf(W.h, event.eventId)
  assert.ok(records.length > 0, 'the routed record is kept: ' + json(records))
  for (const r of records) assert.ok(isTaskTarget(r.target, D), 'still D\'s lane, never re-routed: ' + json(r.target))
  for (const s of [W.A, W.main]) assert.deepEqual(await admitted(W.h, s, event.eventId), [], s + ' never admits it')
  assert.equal(mentions(records, W.A), false, 'no record names A\'s Session')
})