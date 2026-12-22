/**
 * PS1-WORKER (the approved model, 2026-12-22), core's event half: C4 the routing of a
 * worker's connector events to the owning lane, C5 main's undecided-request reminder. Written
 * from the lead's PS1-WORKER requirements only (black box; core's src/ was not read for expectations).
 *
 * Requirement facts restated:
 * - C4: an event whose worker is actively bound to task T goes (i) to T's task lane when T has its own committed task
 *   Session; (ii) else, T in a non-Default Project P, to P's Project lane {kind: 'project', sessionId} stamped
 *   {projectId: P, taskId: T}, never main's; (iii) else, T in Default, to main's lane stamped {projectId: 'p_default',
 *   taskId: T}; (iv) a worker without an active binding, or a port without workOwner / taskProjectId, goes to main
 *   unstamped. Every event type. The decision is durable before the queue write: replays and recoveries re-queue on the
 *   same lane, never a second copy; while a live board holds no port yet the event waits and is published once the port
 *   registers (cold restart). A Project-lane record of a task that left the Project or is closed/closing is refused at
 *   hand-over; an archived Project's lane holds its records (never main). A Project-lane item renders only on that lane.
 * - C5: main's reminder at a work turn's end includes a Default task's request while that task has no Session and an unheld
 *   worker's, never one its Task answers; a Project has no answer tool and is not reminded.
 *
 * Level: system (./ps1-worker/fixture.mjs, child ./ps1-worker/world.mjs): Projects P and Q created as the board creates
 * them, a task Session A of task T_A in P (the one task with its own Session), main, a fake target X whose approvals_list
 * answers each worker's live requests, the board stand-in. Observation: core's wake queue file (every record seen, its
 * target and delivery stamp), each Session's admitted wake items and turn counts. Techniques: EP over event types and
 * routing classes, decision table of C4 (i)-(iv) and port shapes, state transitions (archived -> moved/closed ->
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
  A: 't_ps1w_route_A', P1: 't_ps1w_route_P1', P2: 't_ps1w_route_P2', P3: 't_ps1w_route_P3', Q1: 't_ps1w_route_Q1', D1: 't_ps1w_route_D1', D2: 't_ps1w_route_D2',
})
const STEP = 'ps_fbtest_ps1w_route_1'
/** Test data: an endpoint epoch X never had. */
const OLD_EPOCH = 'e-fbtestps1woldepoch1'
const REMINDER = Object.freeze({ headline: /Undecided managed-session requests: (\d+) / })
const OPTIONS = Object.freeze({ timeout: 300_000 })
const E = K1.EVENT_TYPE

const W = { fakes: {} }
/** The board's cards: task, Project (A in P has its own Session; every other task has none). */
const CARDS = Object.freeze([[TASK.A, PROJECT.P], [TASK.P1, PROJECT.P], [TASK.P2, PROJECT.P], [TASK.P3, PROJECT.P], [TASK.Q1, PROJECT.Q], [TASK.D1, PS.defaultProject], [TASK.D2, PS.defaultProject]])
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

// ------------------------------------------------------------------------------------------------- C5

/** The pending-request items `sessionId`'s log admitted: [{key, text}]. */
async function reminders(sessionId) {
  const { deliveries } = await W.h.call('w03Deliveries', { sessionId })
  return deliveries.flatMap((d) => d.all.filter((i) => i.origin === WAKE_ORIGIN.pendingRequest).map((i) => ({ key: i.key, text: i.text || d.text })))
}
async function reminderOf(sessionId, id, where, known = new Set()) {
  let found
  const ok = await until(async () => { found = (await reminders(sessionId)).find((r) => !known.has(r.key) && r.text.includes(id)); return Boolean(found) }, HARNESS.budget.deliverMs, HARNESS.budget.pollMs)
  assert.ok(ok, where + ': ' + sessionId + ' admitted a reminder naming ' + id + ' (has ' + json(await reminders(sessionId)) + ')')
  return found
}
const turns = async (sessionId) => (await W.h.call('ps1wTurns', { sessionId })).started

test('PS1W-C5-REM main\'s reminder: at the end of its work turn it lists the request of a Default task without a Session and that of a worker no task holds, never the one its Task A answers nor P\'s or Q\'s; no reminder ever reaches a Project lane (a Project has no answer tool)', OPTIONS, async () => {
  const x = W.fakes.x
  const rows = {
    P: { worker: await worker(TASK.P1, 'rem-p', { stepId: STEP }), type: E.permission, lane: () => W.P },
    Q: { worker: await worker(TASK.Q1, 'rem-q'), type: E.permission, lane: () => W.Q },
    A: { worker: await worker(TASK.A, 'rem-a'), type: E.permission, lane: () => W.A },
    D: { worker: await worker(TASK.D1, 'rem-d'), type: E.question, lane: () => W.main },
    U: { worker: await worker(null, 'rem-u'), type: E.permission, lane: () => W.main },
  }
  for (const [key, row] of Object.entries(rows)) {
    row.id = requestId('rem-' + key.toLowerCase())
    row.offer = offerEvent(x, row.type, { worker: row.worker, approvalId: row.id })
    x.box.requests.set(row.worker, [row.offer.payload])
  }
  try {
    const before = { P: await turns(W.P), main: await turns(W.main) }
    x.enqueue(...Object.values(rows).map((row) => row.offer))
    for (const [key, row] of Object.entries(rows)) await admittedAll(W.h, row.lane(), [row.offer.eventId], key + '\'s offer')
    await turnsEnded(W.h, W.P, before.P + 1, 'P\'s offer turn')
    await turnsEnded(W.h, W.main, before.main + 1, 'main\'s offer turn')
    await settle()
    // A work turn of P and one of main end with every request still undecided.
    const resultP = resultEvent(x, { worker: rows.P.worker, text: marker('rem-result') })
    const ping = messageEvent(x, { worker: null })
    const known = new Set((await reminders(W.main)).map((r) => r.key))
    x.enqueue(resultP, ping)
    await admittedAll(W.h, W.P, [resultP.eventId], 'P admits its worker\'s result')
    await admittedAll(W.h, W.main, [ping.eventId], 'main admits a connector message')
    // The reminder of that very work turn: an earlier turn (one offer's) may have reminded of the other request already.
    const reminder = await reminderOf(W.main, rows.D.id, 'main\'s work turn', known)
    assert.ok(reminder.text.includes(rows.U.id), 'main lists the unheld worker\'s request: ' + json(reminder.text))
    assert.equal(Number(REMINDER.headline.exec(reminder.text)?.[1]), 2, 'main\'s headline counts its own two: ' + json(reminder.text))
    await settle(2)
    for (const { text } of await reminders(W.main)) for (const key of ['P', 'Q', 'A']) assert.equal(text.includes(rows[key].id), false, 'main is reminded of ' + key + '\'s request: ' + json(text))
    const records = (await W.h.call('w03Watched')).filter((r) => r.origin === WAKE_ORIGIN.pendingRequest)
    assert.deepEqual(records.filter((r) => onP(r.target) || onQ(r.target)).map((r) => r.target), [], 'no reminder on a Project lane')
    for (const s of [W.P, W.Q]) assert.deepEqual(await reminders(s), [], s + ' admitted no reminder')
  } finally {
    for (const row of Object.values(rows)) x.box.requests.delete(row.worker)
  }
})

test('PS1W-C5-REM-ST main\'s reminder over a Default task\'s life: its request is listed while the task has no Session; once its Session is started (it can answer it) main\'s next reminder leaves it out and still lists an unheld worker\'s', OPTIONS, async () => {
  const x = W.fakes.x
  const D = { worker: await worker(TASK.D2, 'life-d'), id: requestId('life-d') }
  const U = { worker: await worker(null, 'life-u'), id: requestId('life-u') }
  for (const row of [D, U]) {
    row.offer = offerEvent(x, E.permission, { worker: row.worker, approvalId: row.id })
    x.box.requests.set(row.worker, [row.offer.payload])
  }
  /** One main work turn; answers the reminders it added. */
  const mainTurn = async (where) => {
    const known = new Set((await reminders(W.main)).map((r) => r.key))
    const ping = messageEvent(x, { worker: null })
    x.enqueue(ping)
    await admittedAll(W.h, W.main, [ping.eventId], where)
    let added = []
    const ok = await until(async () => { added = (await reminders(W.main)).filter((r) => !known.has(r.key)); return added.some((r) => r.text.includes(U.id)) }, HARNESS.budget.deliverMs, HARNESS.budget.pollMs)
    assert.ok(ok, where + ': main is reminded of the unheld worker\'s request')
    await settle()
    return added.map((r) => r.text).join('\n')
  }
  try {
    const before = await turns(W.main)
    x.enqueue(D.offer, U.offer)
    await admittedAll(W.h, W.main, [D.offer.eventId, U.offer.eventId], 'main admits both offers')
    await turnsEnded(W.h, W.main, before + 1, 'main\'s offer turn')
    await settle()
    assert.ok((await mainTurn('while D2 has no Session')).includes(D.id), 'listed while its task has no Session')
    await createTaskSession(W.h, TASK.D2)
    assert.equal((await mainTurn('after D2\'s Session started')).includes(D.id), false, 'its Task answers it now')
  } finally {
    for (const row of [D, U]) x.box.requests.delete(row.worker)
  }
})

// ------------------------------------------------------------------------------------------------- C4

test('PS1W-C4-EP-01 every connector type from the worker of P\'s task without a task Session (permission, question, plan-review, turn-finished, message, settlement, retirement): each recorded only on P\'s Project lane stamped {projectId: P, taskId}; P admits the waking ones; main no record, no admission, no turn; Q and A nothing', OPTIONS, async () => {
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

test('PS1W-C4-DT-01 routing decision table: T_A with its own Session (in P) -> A\'s task lane; P\'s task -> P stamped; Q\'s task -> Q stamped; the Default task -> main stamped {p_default, taskId}; a worker detached from P\'s task, or bound to it under an earlier epoch of the same target -> P stamped {P, null}; unbound worker, null source -> main unstamped; each lane admits only its own and renders only its own markers', OPTIONS, async () => {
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
    { label: 'detached binding of P\'s task', worker: detached, accept: onP, owner: W.P, stamp: { projectId: PROJECT.P, taskId: null } },
    { label: 'binding on an earlier epoch of X', worker: old, accept: onP, owner: W.P, stamp: { projectId: PROJECT.P, taskId: null } },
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

test('PS1W-C4-DT-02 port shapes: a board port without workOwner, or without taskProjectId (and no standing projectId), sends the worker of P\'s task to main unstamped; the full port routes it to P again', OPTIONS, async () => {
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

test('PS1W-C4-ST-01 replay: the very same event of P\'s task\'s worker delivered again adds no record and no admission; P admitted it exactly once, main never', OPTIONS, async () => {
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

test('PS1W-C4-ST-02 archived P holds its lane: while archived, events of P\'s tasks are recorded on P\'s lane only and admitted by nobody (never main); a task moved to Q meanwhile -> its event goes to Q\'s lane once, under a new record; a closing task\'s is discarded; after unarchive P admits the one still its own', OPTIONS, async () => {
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
    await admittedAll(W.h, W.Q, [rows.moved.event.eventId], 'Q admits the moved task\'s event')
    await settle(2)
    assert.equal((await admitted(W.h, W.Q, rows.moved.event.eventId)).length, 1, 'Q admits it once')
    await noneAdmitted([W.P, W.main, W.A], [rows.moved.event.eventId], 'moved')
    await noneAdmitted([W.P, W.Q, W.main, W.A], [rows.closing.event.eventId], 'closing')
    const moved = await recordsOf(W.h, rows.moved.event.eventId)
    assert.deepEqual([moved.filter((r) => onP(r.target)).length, moved.filter((r) => onQ(r.target)).length, moved.length], [1, 1, 2], 'one record on each lane: ' + json(moved.map((r) => r.target)))
    assert.equal(new Set(moved.map((r) => r.key)).size, 2, 'the new record has its own key')
    for (const r of await recordsOf(W.h, rows.closing.event.eventId)) assert.ok(onP(r.target), 'closing: no copy elsewhere: ' + json(r.target))
  } finally { await seedCards() }
})

test('PS1W-C4-ST-03 AUD-P1-06 port withdrawn: with a live board that holds no port, the event of P\'s task\'s worker is enqueued nowhere (a null-source event still reaches main); once the port registers it is published on P\'s lane stamped and P admits it; main never', OPTIONS, async () => {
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

test('PS1W-C4-ST-04 AUD-P1-06 cold restart: an event held on archived P\'s lane stays there across a restart in which the board now answers its worker as the Default task\'s and the connector replays it (no main record, no admission); a new event of P\'s task waits while the starting board holds no port and is published on P\'s lane once it registers', OPTIONS, async () => {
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
