/**
 * PS1-WORKER round 5 (the lead, 2026-12-23), core's half, black box:
 * - A a worker's event of a task whose Project never started, or whose start failed, waits (never main's) and core tells the
 *   board once per Project that something waits for it (port.projectWaiting, optional); not for a starting, active or
 *   archived Project nor Default. Once the Project runs, the event reaches its lane once. main may neither answer nor direct
 *   such a worker, and is told to start that Project first;
 * - B core's turn-end fact of a task's and of a Project's Session carries `error: true` exactly when DSH ended the turn with an
 *   error of its own, errorCode as before; not when it was stopped, cancelled, torn down or cut by a restart.
 * The real board's half is ./ps1-worker-project-start.test.mjs.
 *
 * Level: system (./ps1-worker/lanes.mjs), a stand-in board. Techniques: DT (Project state x event; how a turn ended x whose
 * Session), state transitions (waiting -> told -> started -> failed again), EP (what the port answers).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { until } from 'fishball-test-helpers/wait'
import { HARNESS, PS1W_WORLD as PS, admitted, admittedAll, createProject, isProjectTarget, json, messageEvent, nameOf, observed, offerEvent, recordedWhere, requestId } from './ps1-worker/fixture.mjs'
import { lanesWorld } from './ps1-worker/lanes.mjs'

const RAW = K1.TOOL
const OPTIONS = Object.freeze({ timeout: 300_000 })
const UNSTARTED = Object.freeze({ 'never started': 'never', 'start-failed': 'failed' })
let w
before(async () => {
  w = await lanesWorld('ps1w_unstarted')
  assert.deepEqual(await w.h.call('ps1wBoardOpen'), { ok: true })
  await w.h.call('ps1wChanged')
})
after(() => w?.stop())

const told = async (projectId) => (await w.h.call('ps1wLog', { method: PS.method.projectWaiting })).filter((entry) => entry.args?.projectId === projectId).map((entry) => entry.args)
const request = (worker, id = requestId('un')) => offerEvent(w.fake, K1.EVENT_TYPE.permission, { worker, approvalId: id })
let unique = 0
/** A Project in state `how` with a card and its worker. */
async function unstarted(how) {
  const projectId = 'proj_ps1w_un_' + ++unique
  await w.h.call('ps1wUnstarted', { projectId, how })
  return { projectId, worker: (await w.worker(await w.card('un' + unique, projectId))).sessionId }
}
/** `count` calls for `projectId`, and no more after a settle spell. */
async function toldTimes(projectId, count, where) {
  await until(async () => (await told(projectId)).length >= count, count === 0 ? 1 : HARNESS.budget.routeMs, HARNESS.budget.pollMs)
  await w.settle()
  assert.deepEqual(await told(projectId), Array.from({ length: count }, () => ({ projectId })), where)
}

// ------------------------------------------------------------------------------------------------- A

for (const [name, how] of Object.entries(UNSTARTED)) test('RV5-A-ST a ' + name + ' Project: two events of its task\'s worker wait, recorded nowhere, and the board is told once, the id alone; board changes tell nothing again; started, it gets each event once; main never', OPTIONS, async () => {
  const { projectId, worker } = await unstarted(how)
  const mainTurns = await w.turns(w.main)
  const events = [request(worker), messageEvent(w.fake, { worker })]
  w.fake.enqueue(events[0])
  await toldTimes(projectId, 1, 'the first event')
  w.fake.enqueue(events[1])
  for (let i = 0; i < 3; i += 1) await w.h.call('ps1wChanged')
  await toldTimes(projectId, 1, 'the second event and board changes')
  for (const event of events) await w.nothingRecorded(event.eventId, 'waiting')
  const sessionId = await createProject(w.h, projectId)
  await w.h.call('ps1wChanged')
  await admittedAll(w.h, sessionId, events.map((event) => event.eventId), 'the started Project')
  await w.settle()
  for (const event of events) {
    assert.equal((await admitted(w.h, sessionId, event.eventId)).length, 1, 'once')
    await w.onlyOn(event.eventId, (target) => isProjectTarget(target, sessionId), 'its lane')
  }
  await w.never(events.map((event) => event.eventId), 'main')
  assert.equal(await w.turns(w.main), mainTurns, 'main started no turn')
})

test('RV5-A-ST started and later failed again: the next event that must wait is told once more', OPTIONS, async () => {
  const { projectId, worker } = await unstarted('failed')
  w.fake.enqueue(request(worker))
  await toldTimes(projectId, 1, 'the first time')
  const sessionId = await createProject(w.h, projectId)
  const between = request(worker)
  w.fake.enqueue(between)
  await admittedAll(w.h, sessionId, [between.eventId], 'started')
  await w.h.call('ps1wUnstarted', { projectId, how: 'failed' })
  w.fake.enqueue(request(worker))
  await toldTimes(projectId, 2, 'a new situation')
})

test('RV5-A-DT nothing is told for a starting, an active and an archived Project nor for Default; the starting one\'s event waits, the others are recorded on their lanes', OPTIONS, async () => {
  const starting = await unstarted('starting')
  const waits = request(starting.worker)
  w.fake.enqueue(waits)
  await toldTimes(starting.projectId, 0, 'starting')
  await w.nothingRecorded(waits.eventId, 'starting')
  const active = request((await w.worker(await w.card('active'))).sessionId)
  w.fake.enqueue(active)
  await recordedWhere(w.h, active.eventId, w.on.P, 'active')
  await toldTimes(w.project.P, 0, 'active')
  await w.archive(w.project.Q, true)
  try {
    const archived = request((await w.worker(await w.card('archived', w.project.Q))).sessionId)
    w.fake.enqueue(archived)
    await recordedWhere(w.h, archived.eventId, w.on.Q, 'archived')
    await toldTimes(w.project.Q, 0, 'archived')
  } finally { await w.archive(w.project.Q, false) }
  const ofDefault = request((await w.worker(await w.card('default', PS.defaultProject))).sessionId)
  w.fake.enqueue(ofDefault)
  await recordedWhere(w.h, ofDefault.eventId, w.on.main, 'Default')
  await toldTimes(PS.defaultProject, 0, 'Default')
})

test('RV5-A-EP the board refuses the telling or fails: the event is not lost and a later one tells again; a board without projectWaiting: the event just waits; each reaches the Project once started', OPTIONS, async () => {
  for (const answer of [{ ok: false, code: 'fbtest-refused' }, 'throws']) {
    const { projectId, worker } = await unstarted('failed')
    await w.h.call('ps1wScriptWaiting', { answers: [answer] })
    const [first, second] = [request(worker), request(worker)]
    w.fake.enqueue(first)
    assert.ok(await until(async () => (await told(projectId)).length === 1, HARNESS.budget.routeMs, HARNESS.budget.pollMs), 'asked')
    await w.h.call('ps1wScriptWaiting', { answers: [] })
    w.fake.enqueue(second)
    await toldTimes(projectId, 2, json(answer))
    const sessionId = await createProject(w.h, projectId)
    await w.h.call('ps1wChanged')
    await admittedAll(w.h, sessionId, [first.eventId, second.eventId], json(answer))
  }
  const older = await unstarted('never')
  const event = request(older.worker)
  assert.deepEqual(await w.h.call('ps1wPortRegister', { omit: [PS.method.projectWaiting] }), { ok: true })
  try {
    w.fake.enqueue(event)
    await w.settle()
    await w.nothingRecorded(event.eventId, 'an older board')
  } finally { assert.deepEqual(await w.h.call('ps1wPortRegister', {}), { ok: true }) }
  const sessionId = await createProject(w.h, older.projectId)
  await w.h.call('ps1wChanged')
  await admittedAll(w.h, sessionId, [event.eventId], 'an older board')
})

for (const [name, how] of Object.entries(UNSTARTED)) test('RV5-A-DT main and the worker of a ' + name + ' Project\'s task: approval_answer, question_answer, session_message and session_redirect are refused, nothing sent, each telling it to start that Project first with taskboard_project', OPTIONS, async () => {
  const { projectId, worker } = await unstarted(how)
  const id = requestId('unm')
  w.fake.enqueue(request(worker, id))
  await toldTimes(projectId, 1, 'waiting')
  const offerId = K1.formatOfferId(id, K1.OFFER_ID.firstRevision)
  const rows = [
    [RAW.approvalAnswer, { sessionId: worker, approvalId: id, offerId, answer: { decision: 'allow', risk: 'low', reason: 'fbtest' } }],
    [RAW.questionAnswer, { sessionId: worker, questionId: id, offerId, answers: [{ id: 'fbtest-q', selected: [], custom: 'fbtest' }] }],
    [RAW.sessionMessage, { sessionId: worker, message: 'fbtest', attachments: [] }], [RAW.sessionRedirect, { sessionId: worker, message: 'fbtest', attachments: [] }],
  ]
  const texts = []
  for (const [raw, args] of rows) {
    const { result, calls } = await observed([w.fake], () => w.h.call('managerCall', { tool: nameOf(w.x, raw), args }))
    const value = JSON.parse(result.result.text)
    assert.deepEqual([value.code, calls.filter((c) => c.name === raw)], ['forbidden', []], raw + ': ' + json(value))
    texts.push([raw, value.message])
  }
  for (const [raw, text] of texts) {
    assert.match(text, /\bProject\b[^.]*\bstart(?:ed)?\b[^.]*\bfirst\b|\bstart that Project first\b/i, raw + ': ' + text)
    assert.match(text, /\btaskboard_project\b/, raw + ': ' + text)
  }
})

// ------------------------------------------------------------------------------------------------- B

/** The one new turn-end fact of `sessionId` that `act` causes. */
async function endOf(sessionId, act, where) {
  const from = (await w.h.call('ps1wTurnEnds', { sessionId })).length
  await act()
  let facts
  assert.ok(await until(async () => { facts = (await w.h.call('ps1wTurnEnds', { sessionId })).slice(from); return facts.length > 0 }, HARNESS.budget.deliverMs, HARNESS.budget.pollMs), where + ': a turn-end fact')
  await w.settle(0.5)
  facts = (await w.h.call('ps1wTurnEnds', { sessionId })).slice(from)
  assert.equal(facts.length, 1, where + ': one fact: ' + json(facts))
  return facts[0]
}

test('RV5-B-DT the turn-end fact of a task\'s and of a Project\'s Session: error true with the code for a failing turn, error true alone when the code is no plain word; no error for a completed turn, the owner\'s Stop and a cancel by a plugin', OPTIONS, async () => {
  await w.h.call('ps1wWatchTurnEnds')
  const task = await w.led('ends')
  for (const [who, sessionId, key, id] of [['task', task.sessionId, 'taskId', task.taskId], ['Project', w.P, 'projectId', w.project.P]]) {
    const failing = (code) => async () => { await w.h.call('queue', { sessionId, scripts: [[{ fail: code }]] }); await w.h.call('turn', { sessionId }) }
    const cut = (kind) => async () => {
      await w.h.call('startTurn', { sessionId, holdAt: 1 })
      assert.ok(await until(() => w.h.call('held', { sessionId }), HARNESS.budget.routeMs, HARNESS.budget.pollMs), 'harness: running')
      await w.h.call('ps1wCancel', { sessionId, kind })
    }
    for (const [name, act, expected] of [
      ['completed', () => w.h.call('turn', { sessionId }), {}], ['failed', failing('QUOTA'), { error: true, errorCode: 'QUOTA' }],
      ['failed, a path as code', failing('/Users/fbtest/x'), { error: true }], ['the owner\'s Stop', cut('user'), {}], ['a plugin\'s cancel', cut('hook'), {}],
    ]) {
      const fact = await endOf(sessionId, act, who + ', ' + name)
      assert.equal(fact[key], id, who + ', ' + name)
      const { error, errorCode } = fact
      assert.deepEqual({ ...(error === undefined ? {} : { error }), ...(errorCode === undefined ? {} : { errorCode }) }, expected, who + ', ' + name + ': ' + json(fact))
    }
  }
})

test('RV5-B-ST a turn cut by the host\'s end (a teardown, then a restart) is never told as an error, neither a task\'s nor a Project\'s', OPTIONS, async () => {
  const task = await w.led('cut')
  const sessions = [task.sessionId, w.P]
  for (const sessionId of sessions) {
    await w.h.call('startTurn', { sessionId, holdAt: 1 })
    assert.ok(await until(() => w.h.call('held', { sessionId }), HARNESS.budget.routeMs, HARNESS.budget.pollMs), 'harness: running')
  }
  await w.restart()
  assert.deepEqual(await w.h.call('ps1wBoardOpen'), { ok: true })
  await w.h.call('ps1wChanged')
  await w.h.call('ps1wWatchTurnEnds')
  // Each Session runs again on an event of its own lane.
  const events = [messageEvent(w.fake, { worker: (await w.worker(task.taskId)).sessionId }), messageEvent(w.fake, { worker: (await w.worker(await w.card('cutp'))).sessionId })]
  w.fake.enqueue(...events)
  for (const [i, sessionId] of sessions.entries()) {
    await admittedAll(w.h, sessionId, [events[i].eventId], 'runs again')
    await until(async () => (await w.h.call('ps1wTurnEnds', { sessionId })).length > 0, HARNESS.budget.routeMs, HARNESS.budget.pollMs)
    const facts = await w.h.call('ps1wTurnEnds', { sessionId })
    assert.ok(facts.length > 0, 'its turn ends are told')
    assert.deepEqual(facts.filter((fact) => 'error' in fact || 'errorCode' in fact), [], json(facts))
  }
})

// ------------------------------------------------------------------------------------------------- RV7-T4

test('RV7-T4-ST a start-failed Project told once, then archived: events and board changes tell nothing meanwhile; unarchived, the next event tells the board again, once, whatever changes after it', OPTIONS, async () => {
  const projectId = 'proj_ps1w_un_' + ++unique
  const sessionId = await createProject(w.h, projectId)
  assert.equal(await w.h.call('ps1wProject', { projectId, status: 'start-failed', handoff: { requestId: 'fbtest-ps1w-req-' + projectId, state: 'failed', lastError: 'QUOTA' } }), true)
  const worker = (await w.worker(await w.card('un' + unique, projectId))).sessionId
  const noise = async () => { for (let i = 0; i < 3; i += 1) await w.h.call('ps1wChanged') }
  const events = []
  const comes = () => { const event = request(worker); events.push(event); w.fake.enqueue(event) }
  comes()
  await toldTimes(projectId, 1, 'failed')
  assert.equal(await w.h.call('ps1wNativeArchive', { sessionId, archived: true }), true, 'harness: archived')
  comes()
  await noise()
  await toldTimes(projectId, 1, 'archived')
  assert.equal(await w.h.call('ps1wNativeArchive', { sessionId, archived: false }), false, 'harness: unarchived')
  comes()
  await toldTimes(projectId, 2, 'unarchived')
  comes()
  await noise()
  await toldTimes(projectId, 2, 'still waiting')
  await w.never(events.map((event) => event.eventId), 'main')
})
