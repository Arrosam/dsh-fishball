/**
 * PS1-WORKER lanes (DESIGN §42.11 "Who receives what", "Moves", "Whose session it is must be certain"; the owner,
 * 2026-12-22): main is never woken, and gets no record, for a non-Default Project's worker. Written from the lead's
 * requirements R1-R4 and the independent audit's findings (ps1-worker-audit-eea5733e6; AUD-<id>) only, black box:
 * - R1 every connector type of a worker goes to its task's Session; without one to its Project; of a worker no task holds
 *   any more (detached, its task closed) to the Project of its last task, stamped {projectId, taskId: null};
 * - R2 an event raised while a start still attaches its worker waits: then the task's lane, or its last Project's when the
 *   attach is refused; a null-source event does not wait; unowned workers' events resume once the starts settled;
 * - R3 the owner's handover after a binding ended, and what follows, is main's; a Default last task is main's unstamped; a
 *   board without lastWork is main's; a moved last task counts by its current Project; main answers none of a Project's;
 * - R4 a retirement without a source follows the event it retires; an unknown one is main's, non-waking;
 * - AUD-P1-04 a move keeps a request answerable by the task's Session started later (P to Q, and P to Q to P);
 * - AUD-P1-07 an event accepted while its Project has no Session is delivered once when that Session starts, no other event
 *   needed; AUD-P2-02 a request raised under an earlier binding is not in main's reminder.
 *
 * Level: system (./ps1-worker/lanes.mjs). Techniques: DT (event type x who holds the worker; settle outcome x task kind),
 * state transitions (start in flight -> attached / refused; bound -> detached -> handed over / re-attached; P -> Q -> P).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { until } from 'fishball-test-helpers/wait'
import {
  HARNESS, PS1W_WORLD as PS, admitted, admittedAll, createProject, createTaskSession, json, messageEvent, nameOf, observed, offerEvent, recordedWhere, recordsOf,
  requestId, retirementEvent, turnsEnded, waitTools,
} from './ps1-worker/fixture.mjs'
import { everyEvent, handoverEvent, lanesWorld } from './ps1-worker/lanes.mjs'

const E = K1.EVENT_TYPE
const RAW = K1.TOOL
const OPTIONS = Object.freeze({ timeout: 300_000 })
const REMINDED = WAKE_ORIGIN.pendingRequest
const offerOf = (request) => K1.formatOfferId(request, K1.OFFER_ID.firstRevision)
const approvalArgs = (sessionId, request) => ({ sessionId, approvalId: request, offerId: offerOf(request), answer: { decision: 'allow', risk: 'low', reason: 'fbtest lanes' } })
const questionArgs = (sessionId, request) => ({ sessionId, questionId: request, offerId: offerOf(request), answers: [{ id: 'fbtest-q', selected: [], custom: 'fbtest lanes' }] })

let w
before(async () => {
  w = await lanesWorld('ps1w_lanes')
  w.A = await w.led('A')
})
after(() => w?.stop())
const call = (sessionId, raw, args) => w.h.call('call', { sessionId, name: nameOf(w.x, raw), via: 'definition', args })
const permission = (worker, request = requestId('lanes')) => offerEvent(w.fake, E.permission, { worker, approvalId: request })

// ------------------------------------------------------------------------------------------------- R1

for (const row of [
  { id: 'a', who: 'a task with its Session -> the task lane', set: async () => ({ one: await w.worker(w.A.taskId), accept: w.on.task(w.A.sessionId), lane: w.A.sessionId }) },
  { id: 'b', who: 'a task without one -> its Project lane', set: async () => { const taskId = await w.card('R1b'); return { one: await w.worker(taskId), accept: w.on.P, lane: w.P, stamp: { projectId: w.project.P, taskId } } } },
  { id: 'c', who: 'detached from a task without a Session -> its last Project, taskId null', set: async () => { const one = await w.worker(await w.card('R1c')); await w.detach(one); return { one, accept: w.on.P, lane: w.P, stamp: { projectId: w.project.P, taskId: null } } } },
  { id: 'd', who: 'detached from a task with its Session -> its last Project, taskId null', set: async () => { const one = await w.worker(w.A.taskId); await w.detach(one); return { one, accept: w.on.P, lane: w.P, stamp: { projectId: w.project.P, taskId: null } } } },
  { id: 'e', who: 'its task closed -> its last Project, taskId null', set: async () => { const taskId = await w.card('R1e'); const one = await w.worker(taskId); await w.detach(one); await w.card('R1e', undefined, { open: false }); return { one, accept: w.on.P, lane: w.P, stamp: { projectId: w.project.P, taskId: null } } } },
]) test('PS1W-R1-' + row.id + ' every connector type of a worker of ' + row.who + '; main gets no record, no admission and no turn', OPTIONS, async () => {
  const { one, accept, lane, stamp } = await row.set()
  const mainTurns = await w.turns(w.main)
  const { settlement, retirement, ...first } = everyEvent(w.fake, one.sessionId)
  w.fake.enqueue(...Object.values(first))
  for (const [type, event] of Object.entries(first)) await recordedWhere(w.h, event.eventId, accept, type)
  await admittedAll(w.h, lane, ['permission', 'question', 'plan-review', 'ask', 'message', 'notice', 'takeback'].map((type) => first[type].eventId), 'the waking types')
  w.fake.enqueue(settlement, retirement)
  for (const event of [settlement, retirement]) await recordedWhere(w.h, event.eventId, accept, event.type)
  await w.settle()
  const all = { ...first, settlement, retirement }
  for (const [type, event] of Object.entries(all)) await w.onlyOn(event.eventId, accept, type, stamp)
  await w.never(Object.values(all).map((event) => event.eventId), 'main')
  assert.equal(await w.turns(w.main), mainTurns, 'main started no turn')
})

// ------------------------------------------------------------------------------------------------- R2

const START = Object.freeze({ folder: '/tmp/fbtest-lanes', title: 'fbtest-lanes', message: 'fbtest-lanes', attachments: [] })
/** `task`'s session_start with its attach held; answers {done, worker}: the pending answer and the started session. */
async function heldStart(task) {
  await waitTools(w.h, task.sessionId, [nameOf(w.x, RAW.sessionStart)], 'the Task\'s start')
  await w.h.call('ps1wClearLog')
  await w.h.call('ps1wAttachHold')
  const done = call(task.sessionId, RAW.sessionStart, { ...START, taskId: task.taskId })
  let attach
  assert.ok(await until(async () => { attach = (await w.h.call('ps1wLog', { method: PS.method.attach })).at(-1); return attach !== undefined }, HARNESS.budget.routeMs, HARNESS.budget.pollMs), 'harness: the board is asked to attach')
  return { done, worker: attach.args.sessionId }
}
const refusal = Object.freeze({ ok: false, code: 'TASK_STOPPED', field: 'taskId' })

for (const row of [
  { id: '01', who: 'P\'s task', name: 'R2p', project: undefined, undone: () => w.on.P, stamp: () => ({ projectId: w.project.P, taskId: null }) },
  { id: '02', who: 'a Default task', name: 'R2d', project: PS.defaultProject, undone: () => w.on.main },
]) test('PS1W-R2-ST-' + row.id + ' ' + row.who + '\'s new worker raises an event before the board attached it: recorded nowhere; attached -> on the task\'s lane; attach refused -> on its last Project\'s lane; an unowned worker\'s event waits for the start and is main\'s, a null-source one is not held', OPTIONS, async () => {
  const task = await w.led(row.name, row.project)
  for (const attached of [true, false]) {
    if (!attached) await w.h.call('ps1wScript', { attach: [refusal] })
    const { done, worker } = await heldStart(task)
    const early = permission(worker)
    const free = messageEvent(w.fake, { worker: (await w.worker(null)).sessionId })
    const plain = messageEvent(w.fake, { worker: null })
    try {
      w.fake.enqueue(early, free, plain)
      await recordedWhere(w.h, plain.eventId, w.on.main, 'null source')
      await w.settle()
      await w.nothingRecorded(early.eventId, 'while the attach is held')
      await w.nothingRecorded(free.eventId, 'an unowned worker while a start is in flight')
    } finally { await w.h.call('ps1wAttachRelease') }
    const out = await done
    assert.equal(out.value?.ok, attached, 'harness: the start\'s answer: ' + json(out))
    const accept = attached ? w.on.task(task.sessionId) : row.undone()
    await recordedWhere(w.h, early.eventId, accept, attached ? 'attached' : 'refused')
    await recordedWhere(w.h, free.eventId, w.on.main, 'unowned after the start settled')
    await w.settle()
    await w.onlyOn(early.eventId, accept, attached ? 'attached' : 'refused', attached ? undefined : row.stamp?.())
    if (attached || row.stamp) await w.never([early.eventId], 'main')
  }
})

test('PS1W-R2-ST-03 two starts in flight: the first worker\'s event goes to its task once attached, an unowned worker\'s waits until the second start settled too', OPTIONS, async () => {
  const [one, two] = [await w.led('R2x'), await w.led('R2y')]
  const first = await heldStart(one)
  w.fake.box.startGate = Promise.withResolvers()
  let second
  try {
    await waitTools(w.h, two.sessionId, [nameOf(w.x, RAW.sessionStart)], 'the second Task\'s start')
    const before = w.fake.calls.filter((c) => c.name === RAW.sessionStart).length
    second = call(two.sessionId, RAW.sessionStart, { ...START, taskId: two.taskId })
    assert.ok(await until(async () => (await w.h.call('ps1wLog', { method: PS.method.check })).some((e) => e.args.taskId === two.taskId), HARNESS.budget.routeMs, HARNESS.budget.pollMs), 'harness: the second start is under way (' + before + ')')
    const early = permission(first.worker)
    const free = messageEvent(w.fake, { worker: (await w.worker(null)).sessionId })
    w.fake.enqueue(early, free)
    await w.settle()
    await w.nothingRecorded(early.eventId, 'both in flight')
    await w.h.call('ps1wAttachRelease')
    await first.done
    await recordedWhere(w.h, early.eventId, w.on.task(one.sessionId), 'the first attached')
    await w.settle()
    await w.nothingRecorded(free.eventId, 'the second still in flight')
    w.fake.box.startGate.resolve()
    assert.equal((await second).value?.ok, true)
    await recordedWhere(w.h, free.eventId, w.on.main, 'both settled')
    await w.never([early.eventId], 'main')
  } finally {
    await w.h.call('ps1wAttachRelease')
    w.fake.box.startGate?.resolve()
    w.fake.box.startGate = null
    await second?.catch(() => {})
  }
})

// ------------------------------------------------------------------------------------------------- R3

test('PS1W-R3-ST-01 a detached worker of P the owner hands to Fishball: what came before the handover is P\'s, the handover and what follows are main\'s', OPTIONS, async () => {
  const one = await w.worker(await w.card('R3a'))
  await w.detach(one)
  const early = messageEvent(w.fake, { worker: one.sessionId })
  w.fake.enqueue(early)
  await recordedWhere(w.h, early.eventId, w.on.P, 'before the handover')
  const handover = handoverEvent(w.fake, one.sessionId)
  w.fake.enqueue(handover)
  await recordedWhere(w.h, handover.eventId, w.on.main, 'the handover')
  const late = permission(one.sessionId)
  w.fake.enqueue(late)
  await recordedWhere(w.h, late.eventId, w.on.main, 'after it')
  await w.settle()
  await w.onlyOn(handover.eventId, w.on.main, 'the handover')
  await w.onlyOn(late.eventId, w.on.main, 'after it')
  await w.never([early.eventId], 'main')
})

test('PS1W-R3-DT-01 a detached worker: a Default last task -> main unstamped; a last task moved to Q -> Q\'s lane, taskId null; a board without lastWork -> main', OPTIONS, async () => {
  const none = { projectId: null, taskId: null }
  const ofDefault = await w.worker(await w.card('R3d', PS.defaultProject))
  await w.detach(ofDefault)
  const moved = await w.worker(await w.card('R3m'))
  await w.detach(moved)
  await w.h.call('ps1wMove', { taskId: w.task('R3m'), projectId: w.project.Q })
  for (const [one, accept, stamp, where] of [[ofDefault, w.on.main, none, 'Default'], [moved, w.on.Q, { projectId: w.project.Q, taskId: null }, 'moved']]) {
    const event = permission(one.sessionId)
    w.fake.enqueue(event)
    await recordedWhere(w.h, event.eventId, accept, where)
    await w.settle()
    await w.onlyOn(event.eventId, accept, where, stamp)
  }
  const older = await w.worker(await w.card('R3o'))
  await w.detach(older)
  try {
    assert.deepEqual(await w.h.call('ps1wPortRegister', { omit: [PS.method.lastWork] }), { ok: true })
    const event = permission(older.sessionId)
    w.fake.enqueue(event)
    await recordedWhere(w.h, event.eventId, w.on.main, 'older port')
    await w.settle()
    await w.onlyOn(event.eventId, w.on.main, 'older port', none)
  } finally { assert.deepEqual(await w.h.call('ps1wPortRegister', {}), { ok: true }) }
})

/** The reminders main admitted that name `id`, after a main work turn whose own reminder names `control`. */
async function mainReminderNaming(control) {
  const remindersNow = async () => (await w.h.call('w03Deliveries', { sessionId: w.main })).deliveries.flatMap((d) => d.all.filter((i) => i.origin === REMINDED).map((i) => ({ key: i.key, text: i.text || d.text })))
  const known = new Set((await remindersNow()).map((r) => r.key))
  const ping = messageEvent(w.fake, { worker: null })
  w.fake.enqueue(ping)
  await admittedAll(w.h, w.main, [ping.eventId], 'main\'s work turn')
  let found
  assert.ok(await until(async () => { found = (await remindersNow()).filter((r) => !known.has(r.key)); return found.some((r) => r.text.includes(control)) }, HARNESS.budget.deliverMs, HARNESS.budget.pollMs), 'the reminder of that work turn names the control: ' + json(found))
  return found.map((r) => r.text).join('\n')
}

test('PS1W-R3-DT-02 AUD-P2-02 main and a Project\'s requests: its approval_answer / question_answer on a detached worker\'s are forbidden, nothing sent; its reminder lists an unheld worker\'s request, never a detached one\'s nor one raised under a binding since replaced (same task or another)', OPTIONS, async () => {
  const free = await w.worker(null)
  const detached = await w.worker(await w.card('R3q'))
  const again = await w.worker(w.A.taskId)
  const other = await w.worker(w.A.taskId)
  const rows = [
    { one: free, lane: w.on.main }, { one: again, lane: w.on.task(w.A.sessionId), rebind: w.A.taskId }, { one: other, lane: w.on.task(w.A.sessionId), rebind: await w.card('R3r') },
  ]
  await w.detach(detached)
  rows.push({ one: detached, lane: w.on.P })
  const before = await w.turns(w.main)
  for (const row of rows) {
    row.request = requestId('r3')
    row.event = permission(row.one.sessionId, row.request)
    w.fake.enqueue(row.event)
    await recordedWhere(w.h, row.event.eventId, row.lane, 'raised')
  }
  await admittedAll(w.h, w.main, [rows[0].event.eventId], 'main\'s own')
  await turnsEnded(w.h, w.main, before + 1, 'main\'s offer turn')
  for (const row of rows.filter((r) => r.rebind)) { await w.detach(row.one); await w.bind(row.rebind, row.one.sessionId) }
  for (const row of rows) w.fake.box.requests.set(row.one.sessionId, [row.event.payload])
  try {
    await w.settle()
    const text = await mainReminderNaming(rows[0].request)
    for (const row of rows.slice(1)) assert.equal(text.includes(row.request), false, 'main is reminded of ' + row.request + ': ' + text)
    const question = offerEvent(w.fake, E.question, { worker: detached.sessionId, approvalId: requestId('r3-q') })
    w.fake.enqueue(question)
    await recordedWhere(w.h, question.eventId, w.on.P, 'the question')
    for (const [raw, args] of [[RAW.approvalAnswer, approvalArgs(detached.sessionId, rows.at(-1).request)], [RAW.questionAnswer, questionArgs(detached.sessionId, question.payload.approvalId)]]) {
      const { result, calls } = await observed([w.fake], () => w.h.call('managerCall', { tool: nameOf(w.x, raw), args }))
      assert.ok(json(result.result).includes('forbidden'), raw + ': ' + json(result.result))
      assert.deepEqual(calls.filter((c) => c.name === raw), [], raw + ': nothing sent')
    }
  } finally { for (const row of rows) w.fake.box.requests.delete(row.one.sessionId) }
})

// ------------------------------------------------------------------------------------------------- R4

test('PS1W-R4-DT-01 a retirement without a source session follows the event it retires (a task\'s lane, a Project\'s); one naming an unknown event is main\'s and wakes nobody', OPTIONS, async () => {
  const rows = [
    { one: await w.worker(w.A.taskId), accept: w.on.task(w.A.sessionId) },
    { one: await w.worker(await w.card('R4p')), accept: w.on.P },
  ]
  for (const row of rows) {
    const event = permission(row.one.sessionId)
    w.fake.enqueue(event)
    await recordedWhere(w.h, event.eventId, row.accept, 'the request')
    row.retirement = retirementEvent(w.fake, { worker: null, retiredEventId: event.eventId })
    w.fake.enqueue(row.retirement)
    await recordedWhere(w.h, row.retirement.eventId, row.accept, 'its retirement')
  }
  const turns = await w.turns(w.main)
  const unknown = retirementEvent(w.fake, { worker: null, retiredEventId: 'fbtest-unknown-event' })
  w.fake.enqueue(unknown)
  await recordedWhere(w.h, unknown.eventId, w.on.main, 'unknown')
  await w.settle()
  await w.never(rows.map((row) => row.retirement.eventId), 'main')
  assert.equal(await w.turns(w.main), turns, 'the unknown one starts no turn')
})

test('RV-T3-DT a task\'s notice to its manager (a give-up): P\'s task -> P\'s lane, taken in once, main no record and no turn; a Default task -> main', OPTIONS, async () => {
  assert.deepEqual(await w.h.call('ps1wBoardOpen'), { ok: true })
  await w.h.call('ps1wChanged')
  /** How often `sessionId` took the board fact `key` in. */
  const taken = async (sessionId, key) => (await w.h.call('w03Deliveries', { sessionId })).deliveries.flatMap((d) => d.all).filter((item) => item.key === key).length
  const mainTurns = await w.turns(w.main)
  for (const [name, projectId, sessionId, accept] of [['T3p', undefined, w.P, w.on.P], ['T3d', PS.defaultProject, w.main, w.on.main]]) {
    const key = 'fbtest-give-up-' + requestId(name)
    await w.h.call('ps1wNotice', { taskId: await w.card(name, projectId), key })
    assert.ok(await until(async () => await taken(sessionId, key) > 0, HARNESS.budget.deliverMs, HARNESS.budget.pollMs), name + ': taken in by its manager')
    await w.settle()
    assert.equal(await taken(sessionId, key), 1, name + ': once')
    await w.onlyOn(key, accept, name)
    if (sessionId === w.main) continue
    assert.equal(await taken(w.main, key), 0, 'main never takes it in')
    assert.equal(await w.turns(w.main), mainTurns, 'main started no turn')
  }
})

// ------------------------------------------------------------------------------------------------- audit

for (const row of [{ id: 'a', path: ['Q'], who: 'P to Q' }, { id: 'b', path: ['Q', 'P'], who: 'P to Q to P' }]) {
  test('AUD-P1-04' + row.id + ' a permission still unread on P\'s lane while its task moves ' + row.who + ': the task\'s Session started there answers it, once; main never sees it', OPTIONS, async () => {
    const taskId = await w.card('AUD04' + row.id)
    const one = await w.worker(taskId)
    const request = requestId('aud04')
    await w.archive(w.project.P, true)
    await w.archive(w.project.Q, true)
    let event
    try {
      event = permission(one.sessionId, request)
      w.fake.enqueue(event)
      await recordedWhere(w.h, event.eventId, w.on.P, 'queued on P')
      assert.deepEqual(await admitted(w.h, w.P, event.eventId), [], 'harness: unread')
      for (const to of row.path) { await w.h.call('ps1wMove', { taskId, projectId: w.project[to] }); await w.settle() }
    } finally { await w.archive(w.project.P, false); await w.archive(w.project.Q, false) }
    const sessionId = await createTaskSession(w.h, taskId)
    await waitTools(w.h, sessionId, [nameOf(w.x, RAW.approvalAnswer)], 'the Task\'s answer tool')
    const args = approvalArgs(one.sessionId, request)
    const first = await observed([w.fake], () => call(sessionId, RAW.approvalAnswer, { ...args, taskId }))
    assert.equal(first.result.value?.ok, true, 'accepted: ' + json(first.result))
    assert.deepEqual(first.calls.filter((c) => c.name === RAW.approvalAnswer).map((c) => c.args), [args])
    await w.never([event.eventId], 'main')
  })
}

test('AUD-P1-07 an event accepted while its Project has no active Session waits; once that Session is active and the board changed it is delivered there exactly once, with no other event; main never', OPTIONS, async () => {
  const projectId = 'proj_ps1w_lanes_late'
  const one = await w.worker(await w.card('AUD07', projectId))
  const event = messageEvent(w.fake, { worker: one.sessionId })
  w.fake.enqueue(event)
  await w.settle()
  await w.nothingRecorded(event.eventId, 'no Session yet')
  const sessionId = await createProject(w.h, projectId)
  await w.h.call('ps1wChanged')
  await admittedAll(w.h, sessionId, [event.eventId], 'the Project started')
  await w.settle()
  assert.equal((await admitted(w.h, sessionId, event.eventId)).length, 1, 'once')
  assert.equal((await recordsOf(w.h, event.eventId)).length, 1, 'one record')
  await w.never([event.eventId], 'main')
})
