/**
 * F06a (验证原生计划直投 / native schedules are delivered by DSH directly; DESIGN §41.3 "Use DSH's scheduler ... DSH
 * delivery bypasses the Fishball queue", F06, Q03, Q04). Written from the split task's requirements only (black box: the
 * implementation's delivery paths are not stubbed, read for expectations or called).
 *
 * Requirement facts restated:
 * - Fishball runs one durable multi-lane wake queue (main's lane and one lane per task Session).
 * - own_schedule_create always targets the calling Session; DSH's scheduler fires it on its own timer and delivers it
 *   by a followup of one `user` message with source {kind: 'schedule'} on the target's live Agent, then records
 *   lastDelivery {messageId, targetSessionId, deliveredAt}. An idle target starts a turn with it; a busy one gets it in
 *   inbox.nextTurn (R06), never inserted into the running turn (inbox.nextStep).
 * - With the multi-target queue in place Fishball neither intercepts/swallows that message nor copies it again: the
 *   queue gets no record from a schedule (no new seq, nothing pending on any lane), and no second clock or source.
 *
 * Level: a booted DSH with core (support/core-world.mjs), DSH's real scheduler, session controller and Agents, core's
 * real queue, driver and recipients; the scripted model (holding one request open is how a turn is kept busy). The wake
 * quiet window is 1 s. Sessions: M = main; A, B = two board tasks made by the board's taskSessions.create (S03/S04),
 * bound through a stand-in board port that also answers Q04's taskStanding (f06a/world.mjs). The real board is off.
 * Nothing simulates delivery: schedules are created by each Session's own own_schedule_create call and fire on DSH's
 * timer; no followup is injected and no Fishball delivery entry is called.
 *
 * Oracles: DSH's schedule record (target, lastDelivery), each Session's inbox (nextTurn/nextStep) and status, its
 * durable log (user messages, turn boundaries), the model's request digests per Session, and core's durable wake queue
 * snapshot (nextSeq, pending, settled, terminal, awaitingRequests) read from its storage file. nextSeq only grows, so an
 * unchanged nextSeq proves no enqueue wrote a record, however briefly it lived. Calls to the queue's enqueue entries are
 * not counted directly: core calls its queue internally, so only the durable store observes every enqueue.
 *
 * Case table (EP = equivalence partition, BVA = boundary value, DT = decision table, ST = state transition):
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | F06a-0 | EP | M and A each own_schedule_create one one-time schedule (A with its taskId), distinct markers, M due first | both created; DSH's stored target is the creator (M -> M, A -> A); nothing reaches any inbox, durable log or request before due |
 * | F06a-1 | EP (idle main) | M idle at its due time | DSH's receipt names M and the message id M admitted; exactly one new M request carries M's marker; M admitted it once; A and B never see it (requests, inboxes, logs) |
 * | F06a-2 | ST (busy task) | A's turn held open from before its due time until after delivery and one more quiet window | exactly one new nextTurn message (source schedule, A's marker, the receipt's id); nextStep unchanged; the busy turn's later step does not carry it; after release one new turn carries it once; M starts nothing |
 * | F06a-3 | EP (after >= 1 quiet window) | both idle, then three quiet windows | B made no request; M and A each admitted their own marker exactly once and in exactly one request; queue nextSeq, pending, settled, terminal and awaiting unchanged from baseline; no marker in the queue store |
 * | F06a-R | ST (restart, optional) | a native schedule parked in busy M's nextTurn, then a crash and restart | the queue store is unchanged across the restart and after restore; exactly one copy of the message remains, admitted by M or still in its restored inbox (not removed, not imported, not duplicated) |
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'
import { F06A } from './f06a/names.mjs'

const F = Object.freeze({
  extension: path.join(import.meta.dirname, 'f06a', 'world.mjs'),
  overlay: Object.freeze([F06A.boardOff]),
  quietMs: 1_000,
  profileConfig: Object.freeze({ wake: Object.freeze({ quietWindowSeconds: 1 }) }),
  taskIds: Object.freeze({ A: 't_f06a_A', B: 't_f06a_B' }),
  /** A plugin notifier (manager.notify): the harness's control write proving the queue store oracle sees records. */
  notifier: 'fbtest-legacy-notifier',
  /** Lead of M's due time after creation, the gap to A's, and the margin kept before a due time (harness timing). */
  leadMs: 8_000, gapMs: 8_000, marginMs: 1_000, secondMs: 1_000,
  /** Quiet windows waited after both are idle (F06a-3) and while A is held after its delivery (F06a-2). */
  settleWindows: 3, heldWindows: 2,
  deliveryMs: 60_000, pollMs: 100,
  busyText: 'fbtest F06a busy turn',
  /** The busy turn's one tool call: a view of an id nobody owns (a refusal), so its result carries no schedule text. */
  missingSchedule: 'f06a-no-such-schedule',
  busyReply: 'busy turn done',
  /** startTurn's holdAt: the busy turn's first model request is held open. */
  holdFirst: 1,
  title: (who) => 'F06a reminder ' + who,
})
const OPTIONS = Object.freeze({ timeout: 240_000 })
const json = (value) => JSON.stringify(value)
const marker = (label) => 'f06a-' + label + '-' + randomUUID()
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/** The next whole second at least `ms` after `now` (DSH's rrule DTSTART has second resolution). */
const dueAfter = (now, ms) => Math.ceil((now + ms) / F.secondMs) * F.secondMs

const H = { marks: {}, schedules: {} }
const call = (op, args) => H.h.call(op, args)
const observe = async (ids) => Object.fromEntries((await call('observe', { sessionIds: ids })).map((o) => [o.sessionId, o]))
const requestsOf = (sessionId, from = 0) => call('requests', { sessionId, from })
const carrying = (requests, mark) => requests.filter((r) => json(r).includes(mark))
const queue = (marks = []) => call('queueState', { marks })
const view = (id) => call('scheduleView', { id })
/** The queue snapshot's parts a schedule must never change. */
const queueFacts = (q) => ({ nextSeq: q.state?.nextSeq, pending: q.state?.pending, settled: q.state?.settled, terminal: q.state?.terminal, awaiting: q.state?.awaitingRequests })
const inboxHolds = (o, mark) => json([...o.nextTurn, ...o.nextStep]).includes(mark)
const admissionsOf = (timeline, mark) => timeline.filter((e) => e.type === F06A.dsh.userMessage && e.marks.includes(mark))
/** Sizes of the queue facts, for a run's record. */
const queueSummary = (facts) => ({ nextSeq: facts.nextSeq, pending: facts.pending?.length, settled: facts.settled?.length, terminal: facts.terminal?.length, awaiting: facts.awaiting?.length })
/** The carrier request's newest user message that holds `mark`, trimmed to its role, source and the marker itself. */
function carrierLine(request, mark) {
  const message = request?.last.findLast((m) => m.role === F06A.dsh.userRole && m.text.includes(mark))
  return message ? { role: message.role, source: message.source, marker: mark } : null
}
/** One case's record: schedule, due time, DSH target and receipt, the delivered message, carrier and queue facts. */
async function record(t, who, extra) {
  const entry = await view(H.schedules[who])
  t.diagnostic(json({ schedule: H.schedules[who], due: new Date(H.due[who]).toISOString(), target: entry.target, status: entry.status, lastDelivery: entry.lastDelivery ?? null, ...extra }))
}

before(async () => {
  H.h = await bootCore(undefined, { extension: F.extension, overlay: F.overlay, profileConfig: F.profileConfig })
  const { mainId, tasks } = await call('setup', { taskIds: [F.taskIds.A, F.taskIds.B] })
  H.M = mainId
  H.A = tasks[F.taskIds.A]
  H.B = tasks[F.taskIds.B]
  assert.ok(H.M && H.A && H.B && new Set([H.M, H.A, H.B]).size === 3, 'harness: three distinct Sessions: ' + json({ M: H.M, A: H.A, B: H.B }))
  // Control (unrelated pre-seeded state): one plugin wake on main's lane, so the store exists and the oracle is shown to see a record.
  const initial = await queue()
  const control = marker('control')
  assert.ok(await call('managerNotify', { pluginId: F.notifier, dedupeKey: control, text: 'plugin notice ' + control, wake: true }), 'harness: the control wake is accepted')
  const settled = await until(async () => {
    const q = await queue()
    const [m] = await call('observe', { sessionIds: [H.M] })
    return q.state && q.state.nextSeq > (initial.state?.nextSeq ?? 1) && q.state.pending.length === 0 && q.state.settled.length === 0 && m.status === F06A.dsh.idle && q
  }, F.deliveryMs, F.pollMs)
  assert.ok(settled, 'harness: the control wake is recorded and settled: ' + json(await queue()))
  await until(async () => (await observe([H.M]))[H.M].requests > 0, F.deliveryMs, F.pollMs)
})
after(async () => {
  for (const id of [H.A, H.M]) if (id) await H.h?.call('release', { sessionId: id }).catch(() => {})
  await H.h?.stop()
})

test('F06a-0 M and A each create one one-time schedule through their own own_schedule_create; DSH stores each with its creator as target; nothing is delivered before due', OPTIONS, async () => {
  const ids = [H.M, H.A, H.B]
  const obs = await observe(ids)
  for (const id of ids) {
    assert.equal(obs[id].status, F06A.dsh.idle, 'precondition: ' + id + ' idle')
    assert.deepEqual([obs[id].nextTurn, obs[id].nextStep], [[], []], 'precondition: ' + id + '\'s inbox empty')
  }
  const q = await queue()
  assert.deepEqual(q.state.pending, [], 'precondition: nothing pending on any lane')
  H.base = { obs, queue: queueFacts(q), at: await call('now') }

  H.marks = { M: marker('main'), A: marker('task-A') }
  const now = await call('now')
  H.due = { M: dueAfter(now, F.leadMs) }
  H.due.A = H.due.M + F.gapMs
  const created = {
    M: await call('ownCreate', { sessionId: H.M, args: { title: F.title('M'), prompt: 'Reminder for main ' + H.marks.M, rrule: F06A.oneTime(H.due.M) } }),
    A: await call('ownCreate', { sessionId: H.A, args: { [F06A.taskArgument]: F.taskIds.A, title: F.title('A'), prompt: 'Reminder for task A ' + H.marks.A, rrule: F06A.oneTime(H.due.A) } }),
  }
  for (const who of ['M', 'A']) {
    assert.equal(created[who].isError, false, who + '\'s own_schedule_create succeeded: ' + json(created[who]))
    assert.equal(typeof created[who].value?.id, 'string', who + ' got a schedule id: ' + json(created[who].value))
    H.schedules[who] = created[who].value.id
  }
  assert.notEqual(H.schedules.M, H.schedules.A, 'two schedules')
  for (const [who, sessionId] of [['M', H.M], ['A', H.A]]) {
    const entry = await view(H.schedules[who])
    assert.deepEqual(entry.target, { kind: F06A.dsh.sessionTarget, sessionId }, who + '\'s schedule targets its creator: ' + json(entry))
    assert.equal(entry.status, F06A.dsh.active, who + '\'s schedule is active')
    assert.equal(Date.parse(entry.scheduledAt), H.due[who], who + '\'s schedule is due at its own DTSTART')
    assert.equal(entry.lastDelivery, undefined, who + '\'s schedule has not delivered yet')
  }
  assert.ok((await call('now')) < H.due.M - F.marginMs, 'harness: both schedules exist well before M\'s due time')

  // F06a-2's precondition: A's own turn is busy from before its due time (its first model request held open).
  H.aFrom = obs[H.A].requests
  await call('startTurn', { sessionId: H.A, holdAt: F.holdFirst, text: F.busyText, scripts: [[{ tool: F06A.viewTool, args: { [F06A.taskArgument]: F.taskIds.A, id: F.missingSchedule } }], [{ text: F.busyReply }]] })
  assert.ok(await until(() => call('held', { sessionId: H.A }), F.deliveryMs, F.pollMs), 'harness: A\'s busy turn holds its first request')
  assert.ok((await call('now')) < H.due.A - F.marginMs, 'harness: A is busy before its due time')

  const early = await observe(ids)
  for (const id of ids) {
    assert.ok(!inboxHolds(early[id], H.marks.M) && !inboxHolds(early[id], H.marks.A), 'nothing delivered to ' + id + ' before due')
    const requests = await requestsOf(id)
    assert.ok(carrying(requests, H.marks.M).length === 0 && carrying(requests, H.marks.A).length === 0, 'no request of ' + id + ' carries a marker before due')
    assert.deepEqual(await call('logHolds', { sessionId: id, marks: [H.marks.M, H.marks.A] }), { [H.marks.M]: false, [H.marks.A]: false }, 'no durable log of ' + id + ' holds a marker before due')
  }
  assert.deepEqual(queueFacts(await queue()), H.base.queue, 'creating schedules wrote nothing to the wake queue')
})

test('F06a-1 M idle at its due time: DSH delivers to M alone; its receipt names M and the admitted message; exactly one new M request carries M\'s marker; A and B never see it', OPTIONS, async (t) => {
  assert.ok(H.schedules.M, 'requires F06a-0')
  // M idle right up to its due time (the idle-target partition).
  const wait = H.due.M - F.marginMs - (await call('now'))
  if (wait > 0) await sleep(wait)
  const atDue = (await observe([H.M]))[H.M]
  assert.equal(atDue.status, F06A.dsh.idle, 'precondition: M idle just before its due time')
  assert.equal(atDue.requests, H.base.obs[H.M].requests, 'precondition: M made no request since baseline')

  const delivered = await until(async () => (await view(H.schedules.M)).lastDelivery, F.deliveryMs, F.pollMs)
  assert.ok(delivered, 'DSH delivered M\'s schedule on its own timer: ' + json(await view(H.schedules.M)))
  assert.equal(delivered.targetSessionId, H.M, 'the receipt names M')
  assert.ok(Date.parse(delivered.deliveredAt) >= H.due.M, 'delivered at or after its due time: ' + json(delivered))
  assert.ok(await until(async () => {
    const m = (await observe([H.M]))[H.M]
    return m.status === F06A.dsh.idle && carrying(await requestsOf(H.M, H.base.obs[H.M].requests), H.marks.M).length > 0
  }, F.deliveryMs, F.pollMs), 'M reached the model with its marker and is idle again')

  const timeline = await call('timeline', { sessionId: H.M, marks: [H.marks.M] })
  const admitted = admissionsOf(timeline, H.marks.M)
  assert.equal(admitted.length, 1, 'M admitted its schedule message exactly once: ' + json(admitted))
  assert.equal(admitted[0].id, delivered.messageId, 'the receipt\'s message id is the message M admitted')
  assert.equal(admitted[0].source?.kind, F06A.scheduleSource, 'the admitted message is DSH\'s schedule message')
  const mine = carrying(await requestsOf(H.M, H.base.obs[H.M].requests), H.marks.M)
  assert.equal(mine.length, 1, 'exactly one new M request carries M\'s marker: ' + json(mine.map((r) => r.last)))
  H.mAfter1 = (await observe([H.M]))[H.M].requests

  const others = await observe([H.A, H.B])
  for (const [who, id] of [['A', H.A], ['B', H.B]]) {
    assert.deepEqual(carrying(await requestsOf(id), H.marks.M), [], who + '\'s requests never carry M\'s marker')
    assert.equal(inboxHolds(others[id], H.marks.M), false, who + '\'s inbox never holds M\'s marker')
    assert.equal((await call('logHolds', { sessionId: id, marks: [H.marks.M] }))[H.marks.M], false, who + '\'s log never holds M\'s marker')
  }
  const queueAfter = queueFacts(await queue())
  // M was idle, so DSH's message started M's turn at once: the delivered entry is M's admission, not a nextTurn one.
  await record(t, 'M', { delivered: { id: admitted[0].id, source: admitted[0].source }, carrier: carrierLine(mine[0], H.marks.M), queueBefore: queueSummary(H.base.queue), queueAfter: queueSummary(queueAfter) })
  assert.deepEqual(queueAfter, H.base.queue, 'M\'s delivery wrote nothing to the wake queue')
})

test('F06a-2 A busy through its due time: exactly one new nextTurn message, nothing in the running turn; after release A gets its marker once in a new turn; M starts nothing', OPTIONS, async (t) => {
  assert.ok(H.schedules.A && H.mAfter1 !== undefined, 'requires F06a-0 and F06a-1')
  const delivered = await until(async () => (await view(H.schedules.A)).lastDelivery, F.deliveryMs, F.pollMs)
  assert.ok(delivered, 'DSH delivered A\'s schedule on its own timer: ' + json(await view(H.schedules.A)))
  assert.equal(delivered.targetSessionId, H.A, 'the receipt names A')
  assert.equal(await call('held', { sessionId: H.A }), true, 'precondition: A\'s turn is still busy (its request held) at delivery')

  /** While A stays busy: exactly one new nextTurn message (DSH's, A's marker, the receipt's id); nextStep unchanged. */
  const busyInbox = async (when) => {
    const a = (await observe([H.A]))[H.A]
    assert.notEqual(a.status, F06A.dsh.idle, when + ': A is still in its turn')
    const fresh = a.nextTurn.filter((m) => !H.base.obs[H.A].nextTurn.some((b) => b.id === m.id))
    assert.equal(fresh.length, 1, when + ': exactly one new nextTurn message: ' + json(a.nextTurn))
    assert.equal(fresh[0].source?.kind, F06A.scheduleSource, when + ': it is DSH\'s schedule message')
    assert.ok(fresh[0].text.includes(H.marks.A), when + ': it carries A\'s marker')
    assert.equal(fresh[0].id, delivered.messageId, when + ': it is the message the receipt names')
    assert.deepEqual(a.nextStep, H.base.obs[H.A].nextStep, when + ': nothing was inserted into the running turn (nextStep)')
    assert.equal(a.requests, H.aFrom, when + ': A\'s held turn made no further request')
    return fresh[0]
  }
  const fresh = await busyInbox('right after delivery')
  await sleep(F.heldWindows * F.quietMs)
  await busyInbox('one more quiet window later')
  const afterDelivery = queueFacts(await queue())
  assert.deepEqual(afterDelivery, H.base.queue, 'A\'s delivery wrote nothing to the wake queue')
  assert.equal((await observe([H.M]))[H.M].requests, H.mAfter1, 'M started nothing because of A\'s schedule')

  assert.equal(await call('release', { sessionId: H.A }), true, 'harness: A\'s held request released')
  assert.ok(await until(async () => {
    const a = (await observe([H.A]))[H.A]
    return a.status === F06A.dsh.idle && a.nextTurn.length === 0 && carrying(await requestsOf(H.A, H.aFrom), H.marks.A).length > 0
  }, F.deliveryMs, F.pollMs), 'A ran the new turn with its marker and is idle again: ' + json((await observe([H.A]))[H.A]))

  const requests = await requestsOf(H.A, H.aFrom)
  assert.ok(requests.length >= 3, 'the busy turn\'s two requests and the new turn\'s: ' + json(requests.map((r) => r.last.at(-1))))
  const [held, step] = requests
  assert.ok(!json(held).includes(H.marks.A), 'the held request of the busy turn does not carry the marker')
  assert.equal(step.last.at(-1)?.role, F06A.dsh.toolRole, 'the busy turn continued with its tool result (same turn, next step)')
  assert.ok(!json(step).includes(H.marks.A), 'the busy turn\'s later step does not carry the marker: ' + json(step.last))
  const carriers = carrying(requests, H.marks.A)
  assert.equal(carriers.length, 1, 'A\'s marker reaches exactly one request: ' + json(carriers.map((r) => r.last)))
  assert.equal(requests.indexOf(carriers[0]) >= 2, true, 'and that request comes after the busy turn')

  const timeline = await call('timeline', { sessionId: H.A, marks: [H.marks.A, F.busyText] })
  const admitted = admissionsOf(timeline, H.marks.A)
  assert.equal(admitted.length, 1, 'A admitted its schedule message exactly once: ' + json(admitted))
  assert.equal(admitted[0].id, delivered.messageId, 'the admitted message is the one the receipt names')
  const busy = timeline.find((e) => e.type === F06A.dsh.userMessage && e.marks.includes(F.busyText))
  const busyEnd = timeline.find((e) => e.type === F06A.dsh.turnEnd && e.index > busy.index)
  assert.ok(busyEnd && busyEnd.index < admitted[0].index, 'admitted only after the busy turn ended (not inserted into it): ' + json(timeline))
  assert.equal((await observe([H.M]))[H.M].requests, H.mAfter1, 'M started no new turn because of A\'s schedule')
  for (const [who, id] of [['M', H.M], ['B', H.B]]) {
    assert.deepEqual(carrying(await requestsOf(id), H.marks.A), [], who + '\'s requests never carry A\'s marker')
    assert.equal((await call('logHolds', { sessionId: id, marks: [H.marks.A] }))[H.marks.A], false, who + '\'s log never holds A\'s marker')
  }
  await record(t, 'A', { nextTurn: { id: fresh.id, source: fresh.source }, carrier: carrierLine(carriers[0], H.marks.A), queueBefore: queueSummary(H.base.queue), queueAfter: queueSummary(afterDelivery) })
})

test('F06a-3 both idle, then more than one quiet window: B made no request; M and A each saw their own marker exactly once; the wake queue is unchanged and nothing is pending', OPTIONS, async (t) => {
  assert.ok(H.base && H.mAfter1 !== undefined, 'requires F06a-0 and F06a-1')
  const idle = await until(async () => Object.values(await observe([H.M, H.A, H.B])).every((o) => o.status === F06A.dsh.idle), F.deliveryMs, F.pollMs)
  assert.ok(idle, 'precondition: M, A and B idle')
  await sleep(F.settleWindows * F.quietMs)
  const obs = await observe([H.M, H.A, H.B])

  assert.equal(obs[H.B].requests, H.base.obs[H.B].requests, 'B made no model request at all since baseline')
  assert.deepEqual([obs[H.B].nextTurn, obs[H.B].nextStep], [[], []], 'B\'s inbox stays empty')
  for (const [who, id, mark] of [['M', H.M, H.marks.M], ['A', H.A, H.marks.A]]) {
    const admitted = admissionsOf(await call('timeline', { sessionId: id, marks: [mark] }), mark)
    assert.equal(admitted.length, 1, who + ' admitted its own marker exactly once in total: ' + json(admitted))
    assert.equal(carrying(await requestsOf(id), mark).length, 1, who + '\'s marker reached exactly one request in total (no duplicate)')
    assert.deepEqual([obs[id].nextTurn, obs[id].nextStep], [[], []], who + '\'s inbox holds nothing more')
  }
  assert.equal(obs[H.M].requests, H.mAfter1, 'M made no request after its own delivery turn')

  const q = await queue([H.marks.M, H.marks.A])
  assert.deepEqual(queueFacts(q), H.base.queue, 'the durable wake queue is unchanged: no new seq, record, settlement, receipt or awaiting step')
  assert.deepEqual(q.state.pending, [], 'nothing pending on any lane')
  assert.deepEqual(q.holds, { [H.marks.M]: false, [H.marks.A]: false }, 'no schedule text in the wake queue store')
  for (const who of ['M', 'A']) {
    const entry = await view(H.schedules[who])
    assert.equal(entry.status, F06A.dsh.ended, who + '\'s one-time schedule ended after its one delivery: ' + json(entry))
    const carriers = carrying(await requestsOf(H[who]), H.marks[who])
    await record(t, who, { carrier: carrierLine(carriers[0], H.marks[who]), requestsB: { before: H.base.obs[H.B].requests, after: obs[H.B].requests }, queueBefore: queueSummary(H.base.queue), queueAfter: queueSummary(queueFacts(q)) })
  }
})

test('F06a-R a native schedule parked in busy M\'s nextTurn survives a crash and restart: the queue is untouched and exactly one copy remains (admitted or still parked)', OPTIONS, async (t) => {
  assert.ok(H.base, 'requires F06a-0')
  const mark = marker('restart')
  const due = dueAfter(await call('now'), F.leadMs)
  const created = await call('ownCreate', { sessionId: H.M, args: { title: F.title('M restart'), prompt: 'Reminder across a restart ' + mark, rrule: F06A.oneTime(due) } })
  assert.equal(created.isError, false, 'M created the schedule: ' + json(created))
  const id = created.value.id
  await call('startTurn', { sessionId: H.M, holdAt: F.holdFirst, text: F.busyText })
  assert.ok(await until(() => call('held', { sessionId: H.M }), F.deliveryMs, F.pollMs), 'harness: M\'s turn is held')
  assert.ok((await call('now')) < due - F.marginMs, 'harness: M is busy before the due time')
  const delivered = await until(async () => (await view(id)).lastDelivery, F.deliveryMs, F.pollMs)
  assert.ok(delivered, 'DSH delivered on its own timer')
  const parked = (await observe([H.M]))[H.M]
  assert.ok(parked.nextTurn.some((m) => m.id === delivered.messageId && m.text.includes(mark)), 'precondition: the message is parked in M\'s nextTurn: ' + json(parked))
  const beforeCrash = queueFacts(await queue())
  const home = H.h.home

  await H.h.kill()
  H.h = await bootCore(home, { extension: F.extension, overlay: F.overlay, profileConfig: F.profileConfig })
  assert.deepEqual(queueFacts(await queue()), beforeCrash, 'restart: the wake queue store is as before the crash')
  const { id: mainId } = await call('ensure')
  assert.equal(mainId, H.M, 'harness: main is the same Session after the restart')

  // DSH does not wake a restored inbox by itself (its schedule recovery only covers due active tasks), so admission is
  // not awaited: M idle plus the quiet windows give Fishball's restore housekeeping and driver every chance to act.
  assert.ok(await until(async () => (await observe([H.M]))[H.M].status === F06A.dsh.idle, F.deliveryMs, F.pollMs), 'M idle after the restart')
  await sleep(F.settleWindows * F.quietMs)
  const m = (await observe([H.M]))[H.M]
  const timeline = await call('timeline', { sessionId: H.M, marks: [mark] })
  const admitted = admissionsOf(timeline, mark)
  const stillParked = [...m.nextTurn, ...m.nextStep].filter((x) => x.text.includes(mark))
  t.diagnostic('after restart: ' + json({ admitted: admitted.length, stillParked: stillParked.map((x) => ({ id: x.id, source: x.source })), status: m.status }))
  assert.equal(admitted.length + stillParked.length, 1, 'exactly one copy, admitted or parked (not removed, not duplicated): ' + json({ admitted, stillParked, timeline }))
  assert.equal((admitted[0] ?? stillParked[0]).id, delivered.messageId, 'the remaining copy is the message DSH delivered')
  const q = await queue([mark])
  assert.deepEqual(queueFacts(q), beforeCrash, 'restore housekeeping wrote nothing to the wake queue (no import)')
  assert.deepEqual(q.holds, { [mark]: false }, 'the schedule text is not in the wake queue store')
})
