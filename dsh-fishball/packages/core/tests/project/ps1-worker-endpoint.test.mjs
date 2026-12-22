/**
 * PS1-WORKER and a target DSH whose address changes, a lost start, and records from before routing. Written from the lead's
 * requirements C1, C2, C5 and C7 (2026-12-22, after the formal review of 0a3d34e5b) only, black box:
 * - C1 a worker (same target and session) under a new endpoint epoch, its binding on the old one still active or ended:
 *   every event goes to its last task's Project, never main; main may not answer, message or redirect it (forbidden,
 *   nothing sent) but may read, stop and release it; the Task's calls on it stay refused until its manager attaches it
 *   again. A Default task's is main's; after the owner's handover it is main's;
 * - C2 an event accepted but not delivered when its epoch retires reaches the lane it was routed to (an undecided one: the
 *   Project), once, saying that the DSH's address changed and that it is information only, no longer answerable; its ledger
 *   record ends admitted; also after a cold restart; one already delivered keeps its own outcome;
 * - C5 a session nobody knew that raises events after a session_start whose answer was lost is that start's task's manager's
 *   (Default: main), later events and a restart included; the most recent unmatched start wins; another target's never
 *   counts; a session known before, or handed over by the owner, is main's; the Task is told not to start again blindly;
 * - C7 a request main was handed before records were routed (no owner in its ledger record) stays main's to answer.
 *
 * Level: system (./ps1-worker/lanes.mjs). Techniques: DT (event type x binding state x task kind; tool x caller), state
 * transitions (address changed -> attached again; held -> changed -> released / restarted; start lost -> events -> restart).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { until } from 'fishball-test-helpers/wait'
import {
  HARNESS, PS1W_WORLD as PS, admitted, admittedAll, json, messageEvent, nameOf, observed, offerEvent, recordedWhere, requestId, resultEvent, waitTools, workerId,
} from './ps1-worker/fixture.mjs'
import { everyEvent, handoverEvent, lanesWorld } from './ps1-worker/lanes.mjs'

const E = K1.EVENT_TYPE
const RAW = K1.TOOL
const OPTIONS = Object.freeze({ timeout: 400_000 })
const FORBIDDEN = 'forbidden'
const offerOf = (request) => K1.formatOfferId(request, K1.OFFER_ID.firstRevision)
/** Each tool's arguments for worker `sessionId` (its request `request`). */
const argsFor = (raw, sessionId, request = requestId('ep')) => ({
  [RAW.approvalAnswer]: { sessionId, approvalId: request, offerId: offerOf(request), answer: { decision: 'allow', risk: 'low', reason: 'fbtest endpoint' } },
  [RAW.questionAnswer]: { sessionId, questionId: request, offerId: offerOf(request), answers: [{ id: 'fbtest-q', selected: [], custom: 'fbtest endpoint' }] },
  [RAW.sessionMessage]: { sessionId, message: 'fbtest endpoint', attachments: [] },
  [RAW.sessionRedirect]: { sessionId, message: 'fbtest endpoint', attachments: [] },
  [RAW.sessionRead]: { sessionId, maxMessages: 5, maxBytes: 4096 },
  [RAW.sessionStop]: { sessionId, reason: 'fbtest endpoint' },
  [RAW.sessionRelease]: { sessionId },
})[raw]

let w
before(async () => {
  w = await lanesWorld('ps1w_ep')
  w.A = await w.led('A')
  // Main's first turn also asks for a title; a held turn must not hold that request instead.
  await w.h.call('turn', { sessionId: w.main })
})
after(() => w?.stop())

const permission = (fake, worker, request = requestId('ep')) => offerEvent(fake, E.permission, { worker, approvalId: request })
async function mainCall(raw, args) {
  const { result, calls } = await observed([w.fake], () => w.h.call('managerCall', { tool: nameOf(w.x, raw), args }))
  return { value: JSON.parse(result.result.text), sent: calls.filter((c) => c.name === raw).map((c) => c.args) }
}
async function taskCall(task, raw, args) {
  const { result, calls } = await observed([w.fake], () => w.h.call('call', { sessionId: task.sessionId, name: nameOf(w.x, raw), via: 'definition', args: { ...args, taskId: task.taskId } }))
  return { value: result.value, sent: calls.filter((c) => c.name === raw).map((c) => c.args) }
}
/** Holds `sessionId` in a turn, so what is queued for it stays queued; answers the release. */
async function hold(sessionId) {
  await w.h.call('startTurn', { sessionId, holdAt: 1 })
  assert.ok(await until(() => w.h.call('held', { sessionId }), HARNESS.budget.routeMs, HARNESS.budget.pollMs), 'harness: held: ' + sessionId)
  return () => w.h.call('ps1wRelease', { sessionId })
}

// ------------------------------------------------------------------------------------------------- C1

for (const [state, ended] of [['still active', false], ['ended as retired', true]]) for (const [who, led] of [['a task without a Session', false], ['a task with its Session', true]]) {
  test('RV-C1-DT ' + who + ', the old binding ' + state + ': after the address changed every connector type of its worker is recorded on its Project\'s lane only, stamped {P, null}; main gets no record and no turn', OPTIONS, async () => {
    const one = await w.worker(led ? w.A.taskId : await w.card('c1' + state.length))
    if (ended) await w.detach(one)
    await w.repoint()
    const mainTurns = await w.turns(w.main)
    const { settlement, retirement, ...first } = everyEvent(w.fake, one.sessionId)
    w.fake.enqueue(...Object.values(first))
    for (const [type, event] of Object.entries(first)) await recordedWhere(w.h, event.eventId, w.on.P, type)
    w.fake.enqueue(settlement, retirement)
    for (const event of [settlement, retirement]) await recordedWhere(w.h, event.eventId, w.on.P, event.type)
    await w.settle()
    const all = Object.entries({ ...first, settlement, retirement })
    for (const [type, event] of all) await w.onlyOn(event.eventId, w.on.P, type, { projectId: w.project.P, taskId: null })
    await w.never(all.map(([, event]) => event.eventId), 'main')
    await w.never(all.map(([, event]) => event.eventId), 'the Task', w.A.sessionId, w.on.task(w.A.sessionId))
    assert.equal(await w.turns(w.main), mainTurns, 'main started no turn')
  })
}

test('RV-C1-DT main\'s tools on such a worker: approval_answer, question_answer, session_message and session_redirect are forbidden, nothing sent; session_read, session_stop and session_release are each sent once', OPTIONS, async () => {
  const one = await w.worker(w.A.taskId)
  await w.repoint()
  const requests = { [RAW.approvalAnswer]: E.permission, [RAW.questionAnswer]: E.question }
  for (const raw of [RAW.approvalAnswer, RAW.questionAnswer, RAW.sessionMessage, RAW.sessionRedirect]) {
    const request = requestId('c1')
    if (requests[raw]) {
      const event = offerEvent(w.fake, requests[raw], { worker: one.sessionId, approvalId: request })
      w.fake.enqueue(event)
      await recordedWhere(w.h, event.eventId, w.on.P, raw)
    }
    const { value, sent } = await mainCall(raw, argsFor(raw, one.sessionId, request))
    assert.deepEqual([value.code, sent], [FORBIDDEN, []], raw + ': ' + json(value))
  }
  for (const raw of [RAW.sessionRead, RAW.sessionStop, RAW.sessionRelease]) {
    const args = argsFor(raw, one.sessionId)
    const { value, sent } = await mainCall(raw, args)
    assert.equal(value.ok, true, raw + ': ' + json(value))
    assert.deepEqual(sent, [args], raw)
  }
})

test('RV-C1-ST the Task and its old worker: after the change its calls and answers are refused, nothing sent, until the manager attaches the worker again; then they are sent and its events are the Task\'s', OPTIONS, async () => {
  const one = await w.worker(w.A.taskId)
  await w.repoint()
  await waitTools(w.h, w.A.sessionId, [nameOf(w.x, RAW.sessionMessage), nameOf(w.x, RAW.approvalAnswer)], 'the Task\'s tools on the new address')
  const request = requestId('c1t')
  const early = permission(w.fake, one.sessionId, request)
  w.fake.enqueue(early)
  await recordedWhere(w.h, early.eventId, w.on.P, 'before the attach')
  for (const raw of [RAW.sessionMessage, RAW.sessionRedirect, RAW.sessionRead, RAW.sessionStop, RAW.sessionRelease, RAW.approvalAnswer]) {
    const { value, sent } = await taskCall(w.A, raw, argsFor(raw, one.sessionId, request))
    assert.deepEqual([value.ok, value.code, sent], [false, 'WORK_SESSION_NOT_BOUND', []], raw + ': ' + json(value))
  }
  await w.bind(w.A.taskId, one.sessionId)
  const args = argsFor(RAW.sessionMessage, one.sessionId)
  assert.deepEqual((await taskCall(w.A, RAW.sessionMessage, args)).sent, [args], 'attached again')
  const later = permission(w.fake, one.sessionId)
  w.fake.enqueue(later)
  await recordedWhere(w.h, later.eventId, w.on.task(w.A.sessionId), 'attached again')
  await w.never([early.eventId, later.eventId], 'main')
})

test('RV-C1-EP controls after the change: a Default task\'s worker and one no task ever held are main\'s; the owner\'s handover of a Project task\'s worker and what follows are main\'s', OPTIONS, async () => {
  const [ofDefault, free, handed] = [await w.worker(await w.card('c1d', PS.defaultProject)), await w.worker(null), await w.worker(w.A.taskId)]
  await w.repoint()
  for (const one of [ofDefault, free]) {
    const event = permission(w.fake, one.sessionId)
    w.fake.enqueue(event)
    await recordedWhere(w.h, event.eventId, w.on.main, 'main\'s own')
  }
  const handover = handoverEvent(w.fake, handed.sessionId)
  w.fake.enqueue(handover)
  await recordedWhere(w.h, handover.eventId, w.on.main, 'the handover')
  const late = messageEvent(w.fake, { worker: handed.sessionId })
  w.fake.enqueue(late)
  await recordedWhere(w.h, late.eventId, w.on.main, 'after the handover')
  await w.settle()
  await w.onlyOn(late.eventId, w.on.main, 'after the handover')
})

// ------------------------------------------------------------------------------------------------- C2

/** The text `sessionId` admitted for `eventId`. */
async function textOf(sessionId, eventId) { return (await admitted(w.h, sessionId, eventId)).map((item) => item.text).join('\n') }
function assertInformationOnly(text, where) {
  assert.match(text, /\baddress\b[^.]*\bchanged\b|\bchanged\b[^.]*\baddress\b/i, where + ': says the address changed: ' + text)
  assert.match(text, /\binformation only\b/i, where + ': says it is information only: ' + text)
  assert.match(text, /\b(?:no longer|cannot|can't|nothing can)\b[^.]*\b(?:answer|act)/i, where + ': says it can no longer be answered: ' + text)
}
async function settledAs(eventId, state, where) {
  let record
  assert.ok(await until(async () => { record = await w.h.call('ps1wLedger', { eventId }); return record?.state === state }, HARNESS.budget.routeMs, HARNESS.budget.pollMs), where + ': the ledger ends ' + state + ': ' + json(record))
}

for (const cold of [false, true]) test('RV-C2-ST events accepted but undelivered when the address changes' + (cold ? ', then a cold restart' : '') + ': a permission, a question, a report and a message for the Task, the Project and main each reach their own lane once, as information only; the ledger records end admitted; answering them is refused, nothing sent', OPTIONS, async (t) => {
  const rows = [
    { who: 'the Task', session: w.A.sessionId, one: await w.worker(w.A.taskId), accept: w.on.task(w.A.sessionId) },
    { who: 'the Project', session: w.P, one: await w.worker(await w.card('c2' + cold)), accept: w.on.P },
    { who: 'main', session: w.main, one: await w.worker(await w.card('c2d' + cold, PS.defaultProject)), accept: w.on.main },
  ]
  const releases = []
  for (const row of rows) releases.push(await hold(row.session))
  for (const row of rows) {
    row.request = requestId('c2')
    row.events = [permission(w.fake, row.one.sessionId, row.request), offerEvent(w.fake, E.question, { worker: row.one.sessionId, approvalId: requestId('c2q') }), resultEvent(w.fake, { worker: row.one.sessionId }), messageEvent(w.fake, { worker: row.one.sessionId })]
    w.fake.enqueue(...row.events)
    for (const event of row.events) await recordedWhere(w.h, event.eventId, row.accept, row.who)
    for (const event of row.events) assert.deepEqual(await admitted(w.h, row.session, event.eventId), [], 'harness: undelivered')
  }
  await w.repoint()
  if (cold) await w.restart()
  else for (const release of releases) await release()
  for (const row of rows) await admittedAll(w.h, row.session, row.events.map((event) => event.eventId), row.who).catch(async (error) => {
    const states = []
    for (const event of row.events) states.push([event.type, event.eventId.slice(-6), await w.h.call('ps1wLedger', { eventId: event.eventId })])
    const pending = (await w.h.call('w03Queue').catch(() => [])) ?? []
    t.diagnostic(row.who + ': ' + json({ states, live: await w.h.call('ps1wTurns', { sessionId: row.session }), records: (await w.h.call('w03Watched')).filter((r) => row.events.some((e) => json(r).includes(e.eventId))).map((r) => [r.target, r.class, r.dueAtMs, r.delivery, r.key.length]), pending: json(pending).slice(0, 1500) }))
    throw error
  })
  await w.settle()
  for (const row of rows) for (const event of row.events) {
    const where = row.who + ' ' + event.type
    assert.equal((await admitted(w.h, row.session, event.eventId)).length, 1, where + ': once')
    assertInformationOnly(await textOf(row.session, event.eventId), where)
    await settledAs(event.eventId, 'admitted', where)
    for (const other of rows.filter((x) => x !== row)) assert.deepEqual(await admitted(w.h, other.session, event.eventId), [], where + ': not for ' + other.who)
  }
  await waitTools(w.h, w.A.sessionId, [nameOf(w.x, RAW.approvalAnswer)], 'the Task\'s answer tool')
  const byTask = await taskCall(w.A, RAW.approvalAnswer, argsFor(RAW.approvalAnswer, rows[0].one.sessionId, rows[0].request))
  assert.deepEqual([byTask.value.ok, byTask.sent], [false, []], 'the Task\'s answer: ' + json(byTask.value))
  const byMain = await mainCall(RAW.approvalAnswer, argsFor(RAW.approvalAnswer, rows[1].one.sessionId, rows[1].request))
  assert.deepEqual([byMain.value.code, byMain.sent], [FORBIDDEN, []], 'main\'s answer: ' + json(byMain.value))
})

test('RV-C2-ST an event still undecided when the address changes (the board\'s port was away; the board ends the old binding) reaches its last Project once, as information only; one delivered before the change keeps its outcome and is not told again', OPTIONS, async () => {
  const one = await w.worker(w.A.taskId)
  const before = messageEvent(w.fake, { worker: one.sessionId })
  w.fake.enqueue(before)
  await admittedAll(w.h, w.A.sessionId, [before.eventId], 'delivered before')
  await w.h.call('ps1wPortWithdraw')
  const undecided = permission(w.fake, one.sessionId)
  w.fake.enqueue(undecided)
  await w.settle()
  await w.nothingRecorded(undecided.eventId, 'no port')
  await w.repoint()
  await w.detach(one)
  assert.deepEqual(await w.h.call('ps1wPortRegister', {}), { ok: true })
  await admittedAll(w.h, w.P, [undecided.eventId], 'the Project')
  assertInformationOnly(await textOf(w.P, undecided.eventId), 'undecided')
  await settledAs(undecided.eventId, 'admitted', 'undecided')
  await w.settle()
  await w.never([undecided.eventId, before.eventId], 'main')
  assert.equal((await admitted(w.h, w.A.sessionId, before.eventId)).length, 1, 'told once')
  assert.doesNotMatch(await textOf(w.A.sessionId, before.eventId), /\binformation only\b/i)
  await settledAs(before.eventId, 'admitted', 'before the change')
})

// ------------------------------------------------------------------------------------------------- C5

const START = Object.freeze({ folder: '/tmp/fbtest-endpoint', title: 'fbtest-endpoint', message: 'fbtest-endpoint', attachments: [] })
/** `task` starts a worker on `target` whose answer is lost; answers {worker, answer}. */
async function lostStart(task, target) {
  const name = nameOf(target.view, RAW.sessionStart)
  await waitTools(w.h, task.sessionId, [name], 'the start tool')
  target.fake.box.loseStart = true
  const out = await w.h.call('call', { sessionId: task.sessionId, name, via: 'definition', args: { ...START, taskId: task.taskId } })
  assert.equal(target.fake.box.loseStart, false, 'harness: the start arrived')
  assert.ok(await until(async () => (await w.h.call('targets')).targets.find((t) => t.targetId === target.view.targetId)?.state === 'connected', HARNESS.budget.connectMs, HARNESS.budget.pollMs), 'harness: connected again')
  return { worker: target.fake.box.lastStarted, answer: out.value }
}
async function lands(target, worker, accept, where) {
  const event = permission(target.fake, worker)
  target.fake.enqueue(event)
  await recordedWhere(w.h, event.eventId, accept, where)
  await w.settle(0.5)
  await w.onlyOn(event.eventId, accept, where)
  return event
}

test('RV-C5-ST a start whose answer is lost: the Task is told it may have reached the DSH and not to start again blindly; the unknown session\'s events go to its Project, later ones and those after a cold restart too; never main', OPTIONS, async () => {
  const target = await w.target('lost')
  const task = await w.led('c5')
  const { worker, answer } = await lostStart(task, target)
  assert.equal(answer.code, 'operation-failed', json(answer))
  assert.match(json(answer), /\bmay (?:have|be)\b/i)
  assert.match(json(answer), /\b(?:do not|don't|never)\b[^.]*\bstart\b[^.]*\b(?:again|another)\b/i, 'not again blindly: ' + json(answer))
  const events = [await lands(target, worker, w.on.P, 'the first event'), await lands(target, worker, w.on.P, 'a later event')]
  await w.restart()
  events.push(await lands(target, worker, w.on.P, 'after the restart'))
  await w.never(events.map((event) => event.eventId), 'main')
})

test('RV-C5-DT whose unknown session it is: a Default task\'s lost start -> main; a lost start on another target does not count -> main; a session that raised an event before the start -> main; one the owner hands over -> main', OPTIONS, async () => {
  const [one, other] = [await w.target('c5one'), await w.target('c5other')]
  const known = workerId('c5-known')
  await lands(one, known, w.on.main, 'before any start')
  await lostStart(await w.led('c5p'), one)
  await lands(one, known, w.on.main, 'known before the start')
  await lands(other, workerId('c5-elsewhere'), w.on.main, 'another target')
  const handed = workerId('c5-handed')
  const handover = handoverEvent(one.fake, handed)
  one.fake.enqueue(handover)
  await recordedWhere(w.h, handover.eventId, w.on.main, 'handed over')
  await lands(one, handed, w.on.main, 'after the handover')
  const { worker } = await lostStart(await w.led('c5d', PS.defaultProject), other)
  await lands(other, worker, w.on.main, 'Default')
})

test('RV-C5-ST two lost starts on one target, P\'s task then Q\'s: the first unknown session is the most recent start\'s (Q), the next one the other\'s (P), a third nobody\'s (main); each keeps its owner', OPTIONS, async () => {
  const target = await w.target('c5two')
  await lostStart(await w.led('c5a'), target)
  await lostStart(await w.led('c5b', w.project.Q), target)
  const [first, second, third] = ['one', 'two', 'three'].map((name) => workerId('c5-' + name))
  await lands(target, first, w.on.Q, 'the first unknown session')
  await lands(target, second, w.on.P, 'the second')
  await lands(target, third, w.on.main, 'the third')
  await lands(target, first, w.on.Q, 'the first again')
  await lands(target, second, w.on.P, 'the second again')
})

// ------------------------------------------------------------------------------------------------- C7

test('RV-C7-ST a permission and a question main was handed whose ledger record names no owner (from before routing), their worker held by a Project\'s task: main\'s reminder lists them, the Task\'s answer is refused with nothing sent, main\'s is sent once', OPTIONS, async () => {
  // The Task's Session is cold after an earlier restart: opened, it has its tools again.
  await w.h.call('turn', { sessionId: w.A.sessionId })
  const rows = []
  for (const [type, raw] of [[E.permission, RAW.approvalAnswer], [E.question, RAW.questionAnswer]]) {
    const one = await w.worker(null)
    const event = offerEvent(w.fake, type, { worker: one.sessionId, approvalId: requestId('c7') })
    w.fake.enqueue(event)
    await admittedAll(w.h, w.main, [event.eventId], 'main is handed it')
    await settledAs(event.eventId, 'admitted', 'harness')
    assert.equal((await w.h.call('ps1wLedger', { eventId: event.eventId, strip: true })).routed, false, 'harness: no owner in the record')
    await w.bind(w.A.taskId, one.sessionId)
    w.fake.box.requests.set(one.sessionId, [event.payload])
    rows.push({ raw, one, request: event.payload.approvalId })
  }
  try {
    const seen = async () => (await w.h.call('w03Deliveries', { sessionId: w.main })).deliveries.flatMap((d) => d.all.filter((i) => i.origin === 'pending-request').map((i) => i.text || d.text))
    const ping = messageEvent(w.fake, { worker: null })
    w.fake.enqueue(ping)
    await admittedAll(w.h, w.main, [ping.eventId], 'main\'s work turn')
    assert.ok(await until(async () => (await seen()).some((text) => rows.every((row) => text.includes(row.request))), HARNESS.budget.deliverMs, HARNESS.budget.pollMs), 'main is reminded of both: ' + json(await seen()))
    await waitTools(w.h, w.A.sessionId, rows.map((row) => nameOf(w.x, row.raw)), 'the Task\'s answer tools')
    for (const { raw, one, request } of rows) {
      const args = argsFor(raw, one.sessionId, request)
      const byTask = await taskCall(w.A, raw, args)
      assert.deepEqual([byTask.value.ok, byTask.sent], [false, []], raw + ' by the Task: ' + json(byTask.value))
      const byMain = await mainCall(raw, args)
      assert.equal(byMain.value.ok, true, raw + ' by main: ' + json(byMain.value))
      assert.deepEqual(byMain.sent, [args], raw + ' by main')
    }
  } finally { for (const { one } of rows) w.fake.box.requests.delete(one.sessionId) }
})
