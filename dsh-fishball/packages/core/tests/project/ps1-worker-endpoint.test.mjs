/**
 * PS1-WORKER and a target DSH whose address changes, and records from before routing (a lost start is
 * ./ps1-worker-lost-start.test.mjs). Written from the lead's requirements C1, C2 and C7 (2026-12-22, after the formal review of 0a3d34e5b) only, black box:
 * - C1 a worker (same target and session) under a new endpoint epoch, its binding on the old one still active or ended:
 *   every event goes to its last task's Project, never main; main may not answer, message or redirect it (forbidden,
 *   nothing sent) but may read, stop and release it; the Task's calls on it stay refused until its manager attaches it
 *   again. A Default task's is main's; after the owner's handover it is main's;
 * - C2 an event accepted but not delivered when its epoch retires reaches the lane it was routed to (an undecided one: the
 *   Project), once, saying that the DSH's address changed and that it is information only, no longer answerable; its ledger
 *   record ends admitted; also after a cold restart; one already delivered keeps its own outcome;
 * - C7 a request main was handed before records were routed (no owner in its ledger record) stays main's to answer.
 *
 * Level: system (./ps1-worker/lanes.mjs). Techniques: DT (event type x binding state x task kind; tool x caller), state
 * transitions (address changed -> attached again; held -> changed -> released / restarted).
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
    const told = await textOf(row.session, event.eventId)
    assertInformationOnly(told, where)
    assert.doesNotMatch(told, /\banswer it only with\b/i, where + ': names no tools to answer it with (MUT C20)')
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

test('RV2-MUT-C09 a record from before routing that nobody took in yet is not main\'s: a Project\'s queued request, its owner field missing, is refused to main (forbidden), nothing sent', OPTIONS, async () => {
  const one = await w.worker(await w.card('c09'))
  await w.archive(w.project.P, true)
  try {
    const request = requestId('c09')
    const event = permission(w.fake, one.sessionId, request)
    w.fake.enqueue(event)
    await recordedWhere(w.h, event.eventId, w.on.P, 'queued on P')
    assert.deepEqual(await w.h.call('ps1wLedger', { eventId: event.eventId, strip: true }).then(({ state, routed }) => ({ state, routed })), { state: 'fishball', routed: false }, 'harness: held, no owner in the record')
    const { value, sent } = await mainCall(RAW.approvalAnswer, argsFor(RAW.approvalAnswer, one.sessionId, request))
    assert.deepEqual([value.code, sent], [FORBIDDEN, []], json(value))
  } finally { await w.archive(w.project.P, false) }
})

// ------------------------------------------------------------------------------------------------- N17
// The owner removes a DSH in the settings and adds the same one again: it gets a new target id (the review of 5954a1130).

for (const [who, led] of [['a task with its Session', true], ['a task without one', false]]) {
  test('RV2-N17-ST the DSH of a worker of ' + who + ' is removed and added again: its events go to the former Project, main gets no record and no turn; main may neither answer, message nor redirect it (nothing sent), but read and stop it; the Task gets no control back', OPTIONS, async () => {
    const one = await w.worker(led ? w.A.taskId : await w.card('n17'))
    await w.readd()
    const mainTurns = await w.turns(w.main)
    const request = requestId('n17')
    const events = [permission(w.fake, one.sessionId, request), resultEvent(w.fake, { worker: one.sessionId }), messageEvent(w.fake, { worker: one.sessionId })]
    w.fake.enqueue(...events)
    for (const event of events) await recordedWhere(w.h, event.eventId, w.on.P, event.type)
    await w.settle()
    for (const event of events) await w.onlyOn(event.eventId, w.on.P, event.type)
    await w.never(events.map((event) => event.eventId), 'main')
    assert.equal(await w.turns(w.main), mainTurns, 'main started no turn')
    for (const raw of [RAW.approvalAnswer, RAW.sessionMessage, RAW.sessionRedirect]) {
      const { value, sent } = await mainCall(raw, argsFor(raw, one.sessionId, request))
      assert.deepEqual([value.code, sent], [FORBIDDEN, []], raw + ': ' + json(value))
    }
    for (const raw of [RAW.sessionRead, RAW.sessionStop]) {
      const args = argsFor(raw, one.sessionId)
      assert.deepEqual((await mainCall(raw, args)).sent, [args], raw)
    }
    if (!led) return
    await waitTools(w.h, w.A.sessionId, [nameOf(w.x, RAW.sessionMessage), nameOf(w.x, RAW.approvalAnswer)], 'the Task\'s tools on it')
    for (const raw of [RAW.sessionMessage, RAW.sessionStop, RAW.approvalAnswer]) {
      const { value, sent } = await taskCall(w.A, raw, argsFor(raw, one.sessionId, request))
      assert.deepEqual([value.ok, sent], [false, []], raw + ' by the Task: ' + json(value))
    }
  })
}

test('RV2-N17-EP never mixed: a session of a second DSH that still exists beside the first, with the very id of a Project\'s worker on the first, is main\'s and main answers it; the first one\'s events stay its Task\'s; a Default task\'s worker on a DSH added again is main\'s', OPTIONS, async () => {
  const one = await w.worker(w.A.taskId)
  const second = await w.target('second')
  second.fake.box.workers.add(one.sessionId)
  const request = requestId('n17b')
  const there = permission(second.fake, one.sessionId, request)
  const here = permission(w.fake, one.sessionId)
  second.fake.enqueue(there)
  w.fake.enqueue(here)
  await recordedWhere(w.h, there.eventId, w.on.main, 'the second DSH')
  await recordedWhere(w.h, here.eventId, w.on.task(w.A.sessionId), 'the first')
  await w.settle()
  await w.onlyOn(there.eventId, w.on.main, 'the second DSH')
  const args = argsFor(RAW.approvalAnswer, one.sessionId, request)
  const { result, calls } = await observed([second.fake], () => w.h.call('managerCall', { tool: nameOf(second.view, RAW.approvalAnswer), args }))
  assert.equal(JSON.parse(result.result.text).ok, true, json(result.result))
  assert.deepEqual(calls.filter((c) => c.name === RAW.approvalAnswer).map((c) => c.args), [args])
  const ofDefault = await w.worker(await w.card('n17d', PS.defaultProject))
  await w.readd()
  const event = permission(w.fake, ofDefault.sessionId)
  w.fake.enqueue(event)
  await recordedWhere(w.h, event.eventId, w.on.main, 'Default')
})

test('RV6-S3-ST a session the owner handed over to Fishball (once a Project task\'s worker), then its DSH removed and added again: still main\'s, who answers and messages it; the Project gets nothing', OPTIONS, async () => {
  const one = await w.worker(await w.card('s3'))
  const before = permission(w.fake, one.sessionId)
  w.fake.enqueue(before)
  await recordedWhere(w.h, before.eventId, w.on.P, 'the Project\'s first')
  await w.detach(one)
  const handover = handoverEvent(w.fake, one.sessionId)
  w.fake.enqueue(handover)
  await recordedWhere(w.h, handover.eventId, w.on.main, 'handed over')
  await w.readd()
  const request = requestId('s3')
  const events = [permission(w.fake, one.sessionId, request), resultEvent(w.fake, { worker: one.sessionId })]
  w.fake.enqueue(...events)
  for (const event of events) await recordedWhere(w.h, event.eventId, w.on.main, event.type + ' after it was added again')
  await w.settle()
  for (const event of events) await w.onlyOn(event.eventId, w.on.main, event.type)
  for (const raw of [RAW.approvalAnswer, RAW.sessionMessage]) {
    const args = argsFor(raw, one.sessionId, request)
    const { value, sent } = await mainCall(raw, args)
    assert.deepEqual([value.ok, sent], [true, [args]], raw + ': ' + json(value))
  }
})

test('RV7-T3-ST a Project task\'s worker handed over to Fishball, then its DSH gets a new address: still main\'s, who answers and messages it; another one, not handed over, is the Project\'s and main is refused', OPTIONS, async () => {
  const [mine, theirs] = [await w.worker(await w.card('t3a')), await w.worker(await w.card('t3b'))]
  for (const one of [mine, theirs]) await w.detach(one)
  const handover = handoverEvent(w.fake, mine.sessionId)
  w.fake.enqueue(handover)
  await recordedWhere(w.h, handover.eventId, w.on.main, 'handed over')
  await w.repoint()
  const [request, other] = [requestId('t3'), requestId('t3')]
  const [here, there] = [permission(w.fake, mine.sessionId, request), permission(w.fake, theirs.sessionId, other)]
  w.fake.enqueue(here, there)
  await recordedWhere(w.h, here.eventId, w.on.main, 'handed over, new address')
  await recordedWhere(w.h, there.eventId, w.on.P, 'not handed over, new address')
  await w.settle()
  await w.onlyOn(here.eventId, w.on.main, 'handed over')
  await w.never([there.eventId], 'main')
  for (const raw of [RAW.approvalAnswer, RAW.sessionMessage]) {
    const args = argsFor(raw, mine.sessionId, request)
    const own = await mainCall(raw, args)
    assert.deepEqual([own.value.ok, own.sent], [true, [args]], raw + ': ' + json(own.value))
    const refused = await mainCall(raw, argsFor(raw, theirs.sessionId, other))
    assert.deepEqual([refused.value.code, refused.sent], [FORBIDDEN, []], raw + ': ' + json(refused.value))
  }
})
