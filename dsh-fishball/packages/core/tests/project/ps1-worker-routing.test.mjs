/**
 * PS1-WORKER (Project sessions get worker tools; owner-approved design change), core's event half: R6 the routing of a
 * worker's connector events to the owning lane, R7 the undecided-request reminders of Project Sessions and main. Written
 * from the lead's PS1-WORKER requirements only (black box; core's src/ was not read for expectations).
 *
 * Requirement facts restated:
 * - R6: an event whose worker is actively bound to task T goes (i) to T's task lane when T has its own committed task
 *   Session; (ii) else, T in a non-Default Project P, to P's Project lane {kind: 'project', sessionId} stamped
 *   {projectId: P, taskId: T}, never main's; (iii) else, T in Default, to main's lane stamped {projectId: 'p_default',
 *   taskId: T}; (iv) a worker without an active binding, or a port without workOwner / taskProjectId, goes to main
 *   unstamped. Every event type. The decision is durable before the queue write: replays and recoveries re-queue on the
 *   same lane, never a second copy; while a live board holds no port yet the event waits and is published once the port
 *   registers (cold restart). A Project-lane record of a task that left the Project or is closed/closing is refused at
 *   hand-over; an archived Project's lane holds its records (never main). A Project-lane item renders only on that lane.
 * - R7: a Project Session's turn-end reminder lists only requests of workers routed to its own Project (answer call with
 *   taskId and the binding's stepId), queued on its own lane; main's excludes requests routed to non-Default Projects and
 *   includes Default-routed and unowned ones.
 *
 * Level: system (./ps1-worker/fixture.mjs, child ./ps1-worker/world.mjs): Projects P and Q created as the board creates
 * them, a task Session A of task T_A in P (the one task with its own Session), main, a fake target X whose approvals_list
 * answers each worker's live requests, the board stand-in. Observation: core's wake queue file (every record seen, its
 * target and delivery stamp), each Session's admitted wake items and turn counts. Techniques: EP over event types and
 * routing classes, decision table of R6 (i)-(iv) and port shapes, state transitions (archived -> moved/closed ->
 * unarchived; no port -> port; routed -> replay; routed -> restart -> replay with a changed board answer).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { until } from 'fishball-test-helpers/wait'
import {
  HARNESS, PS1W_WORLD as PS, admitted, admittedAll, bootPs1w, connect, connected, createProject, createTaskSession, epochOf,
  isMainTarget, isProjectTarget, isTaskTarget, json, marker, messageEvent, offerEvent, recordedWhere, recordsOf, requestId,
  resultEvent, retirementEvent, settlementEvent, turnsEnded, workerId, workerTarget,
} from './ps1-worker/fixture.mjs'

const PROJECT = Object.freeze({ P: 'proj_ps1w_route_P', Q: 'proj_ps1w_route_Q' })
const TASK = Object.freeze({
  A: 't_ps1w_route_A', P1: 't_ps1w_route_P1', P2: 't_ps1w_route_P2', P3: 't_ps1w_route_P3', Q1: 't_ps1w_route_Q1', D1: 't_ps1w_route_D1',
})
const STEP = 'ps_fbtest_ps1w_route_1'
/** Test data: an endpoint epoch X never had. */
const OLD_EPOCH = 'e-fbtestps1woldepoch1'
const REMINDER = Object.freeze({ headline: /Undecided managed-session requests: (\d+) /, answerWith: 'Answer with: ' })
const OPTIONS = Object.freeze({ timeout: 300_000 })
const E = K1.EVENT_TYPE

const W = { fakes: {} }
/** The board's cards: task, Project (A in P has its own Session; every other task has none). */
const CARDS = Object.freeze([[TASK.A, PROJECT.P], [TASK.P1, PROJECT.P], [TASK.P2, PROJECT.P], [TASK.P3, PROJECT.P], [TASK.Q1, PROJECT.Q], [TASK.D1, PS.defaultProject]])
async function seedCards() { for (const [taskId, projectId] of CARDS) await W.h.call('ps1wTask', { taskId, projectId, open: true, closing: false }) }
before(async () => {
  W.h = await bootPs1w()
  W.main = (await W.h.call('ensure')).id
  assert.deepEqual(await W.h.call('ps1wPortRegister', {}), { ok: true }, 'harness: the stand-in is the only port')
  await W.h.call('w03WatchStart')
  await seedCards()
  W.P = await createProject(W.h, PROJECT.P)
  W.Q = await createProject(W.h, PROJECT.Q)
  W.A = await createTaskSession(W.h, TASK.A)
  W.fakes.x = await workerTarget('fbtest-ps1w-route-x')
  W.x = await connect(W.h, W.fakes.x)
  assert.equal(new Set([W.main, W.P, W.Q, W.A]).size, 4, 'harness: four distinct Sessions')
})
after(async () => {
  await W.h?.stop()
  for (const fake of Object.values(W.fakes)) await fake.stop().catch(() => {})
})

// ---------------------------------------------------------------------------------------------- helpers

/** A worker of `taskId` on X as the board holds it (or unbound for null); answers its id. */
async function worker(taskId, labelText, more = {}) {
  const sessionId = workerId(labelText)
  W.fakes.x.box.workers.add(sessionId)
  if (taskId !== null) await W.h.call('ps1wSeed', { binding: { taskId, ...epochOf(W.x), stepId: null, ...more, sessionId } })
  return sessionId
}
const stampOf = (r) => ({ projectId: r.delivery?.projectId ?? null, taskId: r.delivery?.taskId ?? null })
const UNSTAMPED = Object.freeze({ projectId: null, taskId: null })
/** Every record of `eventId` passes `accept` (its lane) and carries `stamp`. */
async function onlyOn(eventId, accept, stamp, where) {
  const records = await recordsOf(W.h, eventId)
  assert.ok(records.length > 0, where + ': recorded')
  for (const r of records) {
    assert.ok(accept(r.target), where + ': only the expected lane: ' + json(r.target))
    assert.deepEqual(stampOf(r), stamp, where + ': delivery stamp: ' + json(r.delivery))
  }
}
const onP = (target) => isProjectTarget(target, W.P)
const onQ = (target) => isProjectTarget(target, W.Q)
const onA = (target) => isTaskTarget(target, W.A)
async function noneAdmitted(sessionIds, eventIds, where) {
  for (const s of sessionIds) for (const id of eventIds) assert.deepEqual(await admitted(W.h, s, id), [], where + ': ' + s + ' admitted nothing of ' + id)
}
const texts = async (sessionId) => json(await W.h.call('w03Texts', { sessionId }))
const settle = (n = 1) => sleep(HARNESS.budget.settleMs * n)

// ------------------------------------------------------------------------------------------------- R7

/** The pending-request items `sessionId`'s log admitted: [{key, text}]. */
async function reminders(sessionId) {
  const { deliveries } = await W.h.call('w03Deliveries', { sessionId })
  return deliveries.flatMap((d) => d.all.filter((i) => i.origin === WAKE_ORIGIN.pendingRequest).map((i) => ({ key: i.key, text: i.text || d.text })))
}
async function reminderOf(sessionId, id, where) {
  let found
  const ok = await until(async () => { found = (await reminders(sessionId)).find((r) => r.text.includes(id)); return Boolean(found) }, HARNESS.budget.deliverMs, HARNESS.budget.pollMs)
  assert.ok(ok, where + ': ' + sessionId + ' admitted a reminder naming ' + id + ' (has ' + json(await reminders(sessionId)) + ')')
  return found
}
/** The JSON object of the 'Answer with:' call on the first line after the one naming `id`. */
function answerCall(text, id) {
  const lines = text.split('\n')
  const at = lines.findIndex((l) => l.includes(id))
  const line = lines.slice(at).find((l) => l.includes(REMINDER.answerWith))
  assert.ok(at >= 0 && line, 'no Answer-with line for ' + id + ' in ' + json(text))
  const call = line.slice(line.indexOf(REMINDER.answerWith) + REMINDER.answerWith.length)
  const start = call.indexOf('{')
  for (let end = call.indexOf('}', start); end !== -1; end = call.indexOf('}', end + 1)) {
    try { return JSON.parse(call.slice(start, end + 1)) } catch { /* the object closes later */ }
  }
  assert.fail('no JSON call in ' + json(line))
}
const turns = async (sessionId) => (await W.h.call('ps1wTurns', { sessionId })).started

test('PS1W-R7-SYS reminders: P\'s work turn ends with its worker\'s request undecided -> one reminder on P\'s Project lane naming only that request (answer call with taskId and the binding\'s stepId), never Q\'s, the Default task\'s or an unbound worker\'s; main\'s reminder lists the Default task\'s and the unbound worker\'s requests and never P\'s or Q\'s', OPTIONS, async () => {
  const x = W.fakes.x
  const wP = await worker(TASK.P1, 'r7-p', { stepId: STEP })
  const wQ = await worker(TASK.Q1, 'r7-q')
  const wD = await worker(TASK.D1, 'r7-d')
  const wU = await worker(null, 'r7-u')
  const ids = { P: requestId('r7-p'), Q: requestId('r7-q'), D: requestId('r7-d'), U: requestId('r7-u') }
  const offers = {
    P: offerEvent(x, E.permission, { worker: wP, approvalId: ids.P }), Q: offerEvent(x, E.permission, { worker: wQ, approvalId: ids.Q }),
    D: offerEvent(x, E.question, { worker: wD, approvalId: ids.D }), U: offerEvent(x, E.permission, { worker: wU, approvalId: ids.U }),
  }
  for (const [key, w] of [['P', wP], ['Q', wQ], ['D', wD], ['U', wU]]) x.box.requests.set(w, [offers[key].payload])
  try {
    const before = { P: await turns(W.P), Q: await turns(W.Q), main: await turns(W.main) }
    x.enqueue(offers.P, offers.Q, offers.D, offers.U)
    await admittedAll(W.h, W.P, [offers.P.eventId], 'P admits its offer')
    await admittedAll(W.h, W.Q, [offers.Q.eventId], 'Q admits its offer')
    await admittedAll(W.h, W.main, [offers.D.eventId, offers.U.eventId], 'main admits the Default task\'s and the unbound worker\'s offers')
    await turnsEnded(W.h, W.P, before.P + 1, 'P\'s offer turn')
    await turnsEnded(W.h, W.Q, before.Q + 1, 'Q\'s offer turn')
    await turnsEnded(W.h, W.main, before.main + 1, 'main\'s offer turn')
    await settle()
    // P's next work turn ends with its request undecided.
    const resultP = resultEvent(x, { worker: wP, text: marker('r7-result') })
    x.enqueue(resultP)
    await admittedAll(W.h, W.P, [resultP.eventId], 'P admits its worker\'s result')
    const reminderP = await reminderOf(W.P, ids.P, 'P\'s work turn')
    assert.equal(Number(REMINDER.headline.exec(reminderP.text)?.[1]), 1, 'P\'s headline counts its own request only: ' + json(reminderP.text))
    for (const other of [ids.Q, ids.D, ids.U]) assert.equal(reminderP.text.includes(other), false, 'P\'s reminder names ' + other)
    assert.deepEqual(answerCall(reminderP.text, ids.P), { sessionId: wP, approvalId: ids.P, offerId: offers.P.payload.offerId, taskId: TASK.P1, stepId: STEP })
    const watched = await W.h.call('w03Watched')
    const reminderRecords = (accept) => watched.filter((r) => r.origin === WAKE_ORIGIN.pendingRequest && accept(r.target))
    assert.equal(reminderRecords(onP).length, 1, 'one reminder record on P\'s Project lane: ' + json(reminderRecords(onP)))
    assert.equal(reminderRecords(onP)[0].key, reminderP.key, 'the admitted reminder is that record')
    // Main's work turn.
    const ping = messageEvent(x, { worker: null })
    x.enqueue(ping)
    await admittedAll(W.h, W.main, [ping.eventId], 'main admits a connector message')
    const reminderM = await reminderOf(W.main, ids.D, 'main\'s work turn')
    assert.ok(reminderM.text.includes(ids.U), 'main lists the unbound worker\'s request: ' + json(reminderM.text))
    for (const other of [ids.P, ids.Q]) assert.equal(reminderM.text.includes(other), false, 'main\'s reminder names ' + other + ': ' + json(reminderM.text))
    assert.equal(Number(REMINDER.headline.exec(reminderM.text)?.[1]), 2, 'main\'s headline counts its own two: ' + json(reminderM.text))
    await settle()
    const all = await W.h.call('w03Watched')
    for (const r of all.filter((x1) => x1.origin === WAKE_ORIGIN.pendingRequest)) {
      if (!onP(r.target)) assert.equal(json(r).includes(ids.P), false, 'a reminder record off P\'s lane names P\'s request: ' + json(r.target))
      if (!isMainTarget(r.target)) for (const own of [ids.D, ids.U]) assert.equal(json(r).includes(own), false, 'a reminder record off main\'s lane names ' + own + ': ' + json(r.target))
    }
    for (const s of [W.Q, W.A]) assert.equal((await reminders(s)).some((r) => r.text.includes(ids.P)), false, s + ' was reminded of P\'s request')
  } finally {
    for (const w of [wP, wQ, wD, wU]) x.box.requests.delete(w)
  }
})

// ------------------------------------------------------------------------------------------------- R6

test('PS1W-R6-EP-01 every connector type from the worker of P\'s task without a task Session (permission, question, plan-review, turn-finished, message, settlement, retirement): each recorded only on P\'s Project lane stamped {projectId: P, taskId}; P admits the waking ones; main no record, no admission, no turn; Q and A nothing', OPTIONS, async () => {
  const x = W.fakes.x
  const w = await worker(TASK.P1, 'ep')
  const approvalId = requestId('ep')
  const permission = offerEvent(x, E.permission, { worker: w, approvalId })
  const question = offerEvent(x, E.question, { worker: w, approvalId: requestId('ep-q') })
  const plan = offerEvent(x, E.planReview, { worker: w, approvalId: requestId('ep-p') })
  const result = resultEvent(x, { worker: w })
  const message = messageEvent(x, { worker: w })
  const waking = [permission, question, plan, result, message]
  const mainTurns = await turns(W.main)
  x.enqueue(...waking)
  for (const e of waking) await recordedWhere(W.h, e.eventId, onP, e.type)
  await admittedAll(W.h, W.P, waking.map((e) => e.eventId), 'P\'s waking events')
  const settlement = settlementEvent(x, { worker: w, approvalId })
  const retirement = retirementEvent(x, { worker: w, retiredEventId: question.eventId })
  x.enqueue(settlement, retirement)
  for (const e of [settlement, retirement]) await recordedWhere(W.h, e.eventId, onP, e.type)
  const all = [...waking, settlement, retirement]
  await settle()
  for (const e of all) await onlyOn(e.eventId, onP, { projectId: PROJECT.P, taskId: TASK.P1 }, e.type)
  await noneAdmitted([W.main, W.Q, W.A], all.map((e) => e.eventId), 'not P')
  assert.equal(await turns(W.main), mainTurns, 'main started no turn')
})

test('PS1W-R6-DT-01 routing decision table: T_A with its own Session (in P) -> A\'s task lane; P\'s task -> P stamped; Q\'s task -> Q stamped; the Default task -> main stamped {p_default, taskId}; unbound worker, null source, detached binding, binding on an earlier epoch -> main unstamped; each lane admits only its own and renders only its own markers', OPTIONS, async () => {
  const x = W.fakes.x
  const detached = await worker(TASK.P1, 'dt-detached')
  const [binding] = (await W.h.call('ps1wWork')).filter((b) => b.sessionId === detached)
  assert.equal(await W.h.call('ps1wDetach', { bindingId: binding.bindingId }), true)
  const old = workerId('dt-old')
  await W.h.call('ps1wSeed', { binding: { taskId: TASK.P1, targetId: W.x.targetId, endpointEpoch: OLD_EPOCH, sessionId: old, stepId: null } })
  const rows = [
    { label: 'task with its own Session (A, in P)', worker: await worker(TASK.A, 'dt-a'), accept: onA, owner: W.A },
    { label: 'P\'s task without a Session', worker: await worker(TASK.P1, 'dt-p'), accept: onP, owner: W.P, stamp: { projectId: PROJECT.P, taskId: TASK.P1 } },
    { label: 'Q\'s task', worker: await worker(TASK.Q1, 'dt-q'), accept: onQ, owner: W.Q, stamp: { projectId: PROJECT.Q, taskId: TASK.Q1 } },
    { label: 'Default task without a Session', worker: await worker(TASK.D1, 'dt-d'), accept: isMainTarget, owner: W.main, stamp: { projectId: PS.defaultProject, taskId: TASK.D1 } },
    { label: 'unbound worker', worker: await worker(null, 'dt-u'), accept: isMainTarget, owner: W.main, stamp: UNSTAMPED },
    { label: 'null source', worker: null, accept: isMainTarget, owner: W.main, stamp: UNSTAMPED },
    { label: 'detached binding of P\'s task', worker: detached, accept: isMainTarget, owner: W.main, stamp: UNSTAMPED },
    { label: 'binding on an earlier epoch of X', worker: old, accept: isMainTarget, owner: W.main, stamp: UNSTAMPED },
  ]
  for (const row of rows) {
    row.marker = marker('dt')
    row.event = row.worker === null ? messageEvent(x, { worker: null, text: row.marker }) : offerEvent(x, E.permission, { worker: row.worker, approvalId: requestId('dt'), prompt: row.marker })
  }
  x.enqueue(...rows.map((r) => r.event))
  for (const row of rows) {
    await recordedWhere(W.h, row.event.eventId, row.accept, row.label)
    await admittedAll(W.h, row.owner, [row.event.eventId], row.label)
  }
  await settle()
  const lanes = [W.main, W.P, W.Q, W.A]
  for (const row of rows) {
    const records = await recordsOf(W.h, row.event.eventId)
    for (const r of records) assert.ok(row.accept(r.target), row.label + ': only its lane: ' + json(r.target))
    if (row.stamp) for (const r of records) assert.deepEqual(stampOf(r), row.stamp, row.label + ': stamp: ' + json(r.delivery))
    await noneAdmitted(lanes.filter((s) => s !== row.owner), [row.event.eventId], row.label)
  }
  const text = Object.fromEntries(await Promise.all(lanes.map(async (s) => [s, await texts(s)])))
  for (const row of rows) {
    assert.ok(text[row.owner].includes(row.marker), row.label + ': its lane renders its marker')
    for (const s of lanes.filter((l) => l !== row.owner)) assert.equal(text[s].includes(row.marker), false, row.label + ': ' + s + ' never renders it')
  }
})

test('PS1W-R6-DT-02 port shapes: a board port without workOwner, or without taskProjectId (and no standing projectId), sends the worker of P\'s task to main unstamped; the full port routes it to P again', OPTIONS, async () => {
  const x = W.fakes.x
  try {
    for (const omit of [PS.method.workOwner, PS.method.taskProjectId]) {
      assert.deepEqual(await W.h.call('ps1wPortRegister', { omit: [omit] }), { ok: true })
      const w = await worker(TASK.P1, 'shape-' + omit)
      const event = offerEvent(x, E.permission, { worker: w, approvalId: requestId('shape') })
      x.enqueue(event)
      await recordedWhere(W.h, event.eventId, isMainTarget, 'without ' + omit)
      await admittedAll(W.h, W.main, [event.eventId], 'without ' + omit)
      await onlyOn(event.eventId, isMainTarget, UNSTAMPED, 'without ' + omit)
      await noneAdmitted([W.P], [event.eventId], 'without ' + omit)
    }
  } finally {
    assert.deepEqual(await W.h.call('ps1wPortRegister', {}), { ok: true })
  }
  const w = await worker(TASK.P1, 'shape-full')
  const event = offerEvent(x, E.permission, { worker: w, approvalId: requestId('shape-full') })
  x.enqueue(event)
  await recordedWhere(W.h, event.eventId, onP, 'full port')
  await admittedAll(W.h, W.P, [event.eventId], 'full port')
})

test('PS1W-R6-ST-01 replay: the very same event of P\'s task\'s worker delivered again adds no record and no admission; P admitted it exactly once, main never', OPTIONS, async () => {
  const x = W.fakes.x
  const w = await worker(TASK.P1, 'replay')
  const event = offerEvent(x, E.permission, { worker: w, approvalId: requestId('replay') })
  x.enqueue(event)
  await admittedAll(W.h, W.P, [event.eventId], 'first delivery')
  await settle()
  const appearances = (await recordsOf(W.h, event.eventId)).map((r) => [r.target, r.appearances])
  x.enqueue(event)
  await settle(2)
  assert.deepEqual((await recordsOf(W.h, event.eventId)).map((r) => [r.target, r.appearances]), appearances, 'the replay added no record')
  assert.equal((await admitted(W.h, W.P, event.eventId)).length, 1, 'P admitted it exactly once')
  await noneAdmitted([W.main, W.Q, W.A], [event.eventId], 'replay')
})

test('PS1W-R6-ST-02 archived P holds its lane: while archived, events of P\'s tasks are recorded on P\'s lane only and admitted by nobody (never main); a task moved to Q and a closing task meanwhile -> refused at hand-over (P never admits them, nor Q or main); after unarchive P admits the one still its own', OPTIONS, async () => {
  const x = W.fakes.x
  const archived = await W.h.call('ps1wArchive', { projectId: PROJECT.P, archived: true })
  assert.equal(archived?.ok, true, 'harness: P archived: ' + json(archived))
  let rows
  try {
    rows = {
      kept: { worker: await worker(TASK.P1, 'arch-kept') },
      moved: { worker: await worker(TASK.P2, 'arch-moved') },
      closing: { worker: await worker(TASK.P3, 'arch-closing') },
    }
    for (const row of Object.values(rows)) row.event = offerEvent(x, E.permission, { worker: row.worker, approvalId: requestId('arch') })
    x.enqueue(...Object.values(rows).map((r) => r.event))
    for (const [name, row] of Object.entries(rows)) await recordedWhere(W.h, row.event.eventId, onP, 'archived: ' + name)
    await settle()
    const ids = Object.values(rows).map((r) => r.event.eventId)
    await noneAdmitted([W.P, W.main, W.Q, W.A], ids, 'while archived')
    for (const id of ids) for (const r of await recordsOf(W.h, id)) assert.ok(onP(r.target), 'held on P\'s lane only: ' + json(r.target))
    await W.h.call('ps1wTask', { taskId: TASK.P2, projectId: PROJECT.Q })
    await W.h.call('ps1wTask', { taskId: TASK.P3, closing: true })
  } finally {
    const unarchived = await W.h.call('ps1wArchive', { projectId: PROJECT.P, archived: false })
    assert.equal(unarchived?.ok, true, 'harness: P unarchived: ' + json(unarchived))
  }
  try {
    await admittedAll(W.h, W.P, [rows.kept.event.eventId], 'P admits its own held event after unarchive')
    await settle(2)
    await noneAdmitted([W.P, W.Q, W.main, W.A], [rows.moved.event.eventId, rows.closing.event.eventId], 'moved / closing')
    for (const name of ['moved', 'closing']) for (const r of await recordsOf(W.h, rows[name].event.eventId)) assert.ok(onP(r.target), name + ': no second copy elsewhere: ' + json(r.target))
  } finally { await seedCards() }
})

test('PS1W-R6-ST-03 no port yet: with a live board that holds no port, the event of P\'s task\'s worker is enqueued nowhere (a null-source event still reaches main); once the port registers it is published on P\'s lane stamped and P admits it; main never', OPTIONS, async () => {
  const x = W.fakes.x
  const w = await worker(TASK.P1, 'deferred')
  const deferred = offerEvent(x, E.permission, { worker: w, approvalId: requestId('deferred') })
  const plain = messageEvent(x, { worker: null })
  try {
    assert.equal(await W.h.call('ps1wPortWithdraw'), true)
    assert.deepEqual(await W.h.call('ps1wBoardOpen'), { ok: true }, 'harness: the board opens its queue capability')
    x.enqueue(deferred, plain)
    await recordedWhere(W.h, plain.eventId, isMainTarget, 'null source while no port')
    await settle()
    assert.deepEqual(await recordsOf(W.h, deferred.eventId), [], 'enqueued nowhere while the live board holds no port')
  } finally {
    assert.deepEqual(await W.h.call('ps1wPortRegister', {}), { ok: true })
  }
  await recordedWhere(W.h, deferred.eventId, onP, 'after the port registered')
  await admittedAll(W.h, W.P, [deferred.eventId], 'P admits it')
  await settle()
  await onlyOn(deferred.eventId, onP, { projectId: PROJECT.P, taskId: TASK.P1 }, 'published')
  await noneAdmitted([W.main, W.Q, W.A], [deferred.eventId], 'published')
})

test('PS1W-R6-ST-04 cold restart: an event held on archived P\'s lane stays there across a restart in which the board now answers its worker as the Default task\'s and the connector replays it (no main record, no admission); a new event of P\'s task waits while the starting board holds no port and is published on P\'s lane once it registers', OPTIONS, async () => {
  const x = W.fakes.x
  const w = await worker(TASK.P1, 'restart')
  const archived = await W.h.call('ps1wArchive', { projectId: PROJECT.P, archived: true })
  assert.equal(archived?.ok, true, 'harness: P archived: ' + json(archived))
  const held = offerEvent(x, E.permission, { worker: w, approvalId: requestId('restart') })
  x.enqueue(held)
  await recordedWhere(W.h, held.eventId, onP, 'before the restart')
  const home = W.h.home
  await W.h.stop()
  W.h = await bootPs1w(home)
  await W.h.call('ensure')
  await W.h.call('w03WatchStart')
  // The board after the restart: the same cards and Projects; the held event's worker is now the Default task's.
  await seedCards()
  for (const [projectId, sessionId] of [[PROJECT.P, W.P], [PROJECT.Q, W.Q]]) await W.h.call('ps1wSeedProject', { projectId, sessionId })
  await W.h.call('ps1wTask', { taskId: TASK.A, taskSessionId: W.A })
  await W.h.call('ps1wSeed', { binding: { taskId: TASK.D1, ...epochOf(W.x), stepId: null, sessionId: w } })
  const fresh = workerId('restart-new')
  await W.h.call('ps1wSeed', { binding: { taskId: TASK.P1, ...epochOf(W.x), stepId: null, sessionId: fresh } })
  assert.deepEqual(await W.h.call('ps1wBoardOpen'), { ok: true }, 'harness: the starting board opened its queue, no port yet')
  const view = await connected(W.h, W.x.targetId)
  assert.equal(view.endpointEpoch, W.x.endpointEpoch, 'harness: X keeps its endpoint epoch')
  const waiting = offerEvent(x, E.permission, { worker: fresh, approvalId: requestId('restart-new') })
  x.enqueue(held, waiting)
  await settle()
  assert.deepEqual(await recordsOf(W.h, waiting.eventId), [], 'the new event waits while no port is registered')
  assert.deepEqual(await W.h.call('ps1wPortRegister', {}), { ok: true })
  await recordedWhere(W.h, waiting.eventId, onP, 'published once the port registered')
  await settle(2)
  await onlyOn(waiting.eventId, onP, { projectId: PROJECT.P, taskId: TASK.P1 }, 'the waiting event')
  const records = await recordsOf(W.h, held.eventId)
  assert.ok(records.length > 0, 'the held record is kept across the restart')
  for (const r of records) assert.ok(onP(r.target), 'the held event stays on P\'s lane, never re-routed: ' + json(r.target))
  await noneAdmitted([W.main], [held.eventId, waiting.eventId], 'after the restart')
})
