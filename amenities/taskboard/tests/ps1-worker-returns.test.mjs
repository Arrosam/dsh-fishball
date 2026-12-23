// PS1-WORKER B4 (owner-approved model, 2026-12-22), the board's half of a worker's return: a bound worker's
// turn-finished intercepted by the board (its return interceptor, registered through fishballInstance.events.intercept).
// Written from the requirements only (black box). Requirement restated:
// - the task has NO own task Session: the board records the binding's lastReport as before, does not release the event,
//   and writes its ONE held, NON-waking report notice addressed to the task's owning Project manager: a fact with
//   recipient 'project', projectId = task.project_id, taskIds [taskId], published through core's
//   boardQueue.enqueueForProject(projectId, events, taskId) (p_default too; core resolves it to main), never through
//   main's manager.enqueueWake for a non-Default Project;
// - the task HAS its own Session: the event is released to core once ({toFishball: true}, payload intact) and no notice is
//   written; a refused release (answers false) falls back to the same manager-addressed notice;
// - a replay of the same event (same source and eventId) writes nothing again.
// Techniques: decision table (own Session? x release answer x owning Project Default / non-Default), state transition
// (offered -> recorded -> replayed). Level: the package's public composition (index.js booted by tb2a/world.mjs
// indexWorld, whose fake core records the interceptor registration, main wakes and the Project-lane publications); the
// event is offered as core does: the registration must want its type and its filter must match.
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A, indexWorld, json, makeDoc, pid, projectRecord, taskRecord, tid } from './tb2a/world.mjs'

/** The requirement's words. */
const RECIPIENT = Object.freeze({ project: 'project' })
const RELEASE_OPTIONS = Object.freeze({ toFishball: true })
/** Test data: Project OWN under ROOT, tasks in OWN and Default, one connected target, the K1 turn-finished shape. */
const ROOT = pid(41)
const OWN = pid(42)
const TASK = Object.freeze({ own: tid(41), ownBound: tid(42), def: tid(43), ownFenced: tid(44) })
const TARGET = Object.freeze({ targetId: 'tgt-fbtest-ps1w-ret', endpointEpoch: 'epoch-fbtest-ps1w-ret', name: 'fbtest ps1w returns' })
const EVENT = Object.freeze({ type: 'turn-finished', mailbox: 'mbx-fbtest', digest: 'digest-fbtest', completed: 'completed', assignment: 'asg-fbtest', purpose: 'work' })
let unique = 0
const next = (prefix) => prefix + '-' + ++unique + '-' + process.pid
const settle = async () => { for (let i = 0; i < 3; i += 1) await new Promise((resolve) => setTimeout(resolve, 15)) }

function fixtureDoc() {
  return makeDoc({
    projects: [projectRecord({ id: ROOT, name: 'fbtest ps1w ret Root' }), projectRecord({ id: OWN, name: 'fbtest ps1w ret Own', parent: ROOT })],
    tasks: [
      taskRecord({ id: TASK.own, projectId: OWN, title: 'fbtest ps1w ret own' }),
      taskRecord({ id: TASK.ownBound, projectId: OWN, title: 'fbtest ps1w ret own bound' }),
      taskRecord({ id: TASK.def, projectId: TB2A.defaultProjectId, title: 'fbtest ps1w ret default' }),
      taskRecord({ id: TASK.ownFenced, projectId: OWN, title: 'fbtest ps1w ret own fenced' }),
    ],
  })
}

async function world(t) {
  const w = await indexWorld(t, { doc: fixtureDoc(), targets: [TARGET] })
  assert.ok(w.state.intercepts.length >= 1, 'precondition: the board registered its return interceptor')
  return w
}
const port = (w) => w.state.registeredPorts.at(-1)

/** A worker started on TARGET and attached to `taskId` through the port (as core attaches it); with `ownSession` the task is bound to its own Session. */
async function boundWorker(w, taskId, { ownSession = false } = {}) {
  const sessionId = next('session-fbtest-ps1w-ret-worker')
  w.listSession(TARGET.targetId, { sessionId, title: 'fbtest ps1w ret worker', running: false, runningSubagents: 0, pendingInteraction: false })
  const out = await port(w).attach({ taskId, targetId: TARGET.targetId, endpointEpoch: TARGET.endpointEpoch, sessionId })
  assert.equal(out?.ok, true, 'precondition: attach: ' + json(out))
  let taskSessionId = null
  if (ownSession) {
    taskSessionId = next('session-fbtest-ps1w-ret-task')
    const bound = await port(w).bindTaskSession({ taskId, taskSessionId })
    assert.equal(bound?.ok, true, 'precondition: the task is bound to its own Session: ' + json(bound))
  }
  await settle()
  assert.equal(port(w).taskSessionIdFor(taskId), taskSessionId, 'precondition: taskSessionIdFor')
  return { taskId, sessionId, bindingId: out.bindingId }
}

/** One worker turn-finished (K1 shape) as core builds it. */
function turnFinished(sessionId, text, eventId = next('evt-fbtest-ps1w')) {
  const turnId = next('turn-fbtest-ps1w')
  return {
    source: { targetId: TARGET.targetId, endpointEpoch: TARGET.endpointEpoch, serverName: TARGET.name, name: TARGET.name },
    eventId, mailboxGeneration: EVENT.mailbox, sequence: 1, type: EVENT.type, at: Date.now(), sourceSessionId: sessionId, correlationId: null,
    payload: {
      sessionId, outcome: EVENT.completed, finalMessage: { text, truncated: false }, assignment: { id: EVENT.assignment, purpose: EVENT.purpose },
      turnFinal: { version: 1, turnId, sequence: 1, reason: EVENT.completed, message: { text, truncated: false } },
    },
    payloadDigest: EVENT.digest,
  }
}

/** Offer `event` as core does (the highest-priority interceptor whose types and filter match); `release` scripts ctl.release's answer. */
async function offer(w, event, release) {
  const matching = w.state.intercepts.filter(({ registration }) => {
    if (!registration?.types?.includes(event.type)) return false
    try { return registration.filter ? registration.filter(event) === true : true } catch { return false }
  }).sort((a, b) => (b.registration.priority ?? 0) - (a.registration.priority ?? 0))
  const controls = { released: [], accepted: 0, commits: 0 }
  if (matching.length === 0) return { intercepted: false, controls }
  const original = JSON.parse(JSON.stringify(event))
  const ctl = {
    accept: async () => { controls.accepted += 1; return true },
    commit: async (send) => { controls.commits += 1; return send() },
    release: async (released, options) => { controls.released.push({ event: JSON.parse(JSON.stringify(released)), options: JSON.parse(JSON.stringify(options ?? null)) }); return release },
  }
  await matching[0].handler(event, ctl)
  await settle()
  return { intercepted: true, controls, original }
}

const bindingOf = (w, bindingId) => (w.doc().bindings ?? []).find((b) => b.bindingId === bindingId)
const mentions = (value, text) => json(value).includes(text)
/**
 * The notices (facts) carrying `report` the board ever stored, one per noticeId: a fact may leave the stored board
 * once core accepted its publication, so every committed snapshot is read, not only the current one.
 */
function reportFacts(w, report) {
  const byId = new Map()
  for (const doc of [...w.writes(), w.doc()]) {
    for (const fact of Object.values(doc?.facts ?? {})) if (mentions(fact, report) && !byId.has(fact.noticeId)) byId.set(fact.noticeId, fact)
  }
  return [...byId.values()]
}
/** Project-lane publications and main wakes carrying `report`. */
const projectPublications = (w, report) => w.queueCalls.enqueueForProject.filter((call) => mentions(call.events, report))
const mainWakes = (w, report) => w.state.mainWakes.filter((input) => mentions(input, report))

/** The one manager-addressed notice of `taskId` in `projectId` for `report`: stored and published on that Project's lane, never via main's wake. */
function assertManagerNotice(w, { taskId, projectId, report, label }) {
  const facts = reportFacts(w, report)
  assert.equal(facts.length, 1, label + ': exactly one report notice: ' + json({ facts, published: projectPublications(w, report), main: mainWakes(w, report) }))
  const [fact] = facts
  assert.equal(fact.wake, false, label + ': the notice does not wake: ' + json(fact))
  assert.equal(fact.recipient, RECIPIENT.project, label + ': addressed to the Project manager: ' + json(fact))
  assert.equal(fact.projectId, projectId, label + ': the task\'s owning Project: ' + json(fact))
  assert.deepEqual(fact.taskIds, [taskId], label + ': taskIds: ' + json(fact))
  const published = projectPublications(w, report)
  assert.ok(published.length >= 1, label + ': published on the Project lane: ' + json(w.queueCalls.enqueueForProject))
  for (const call of published) {
    assert.deepEqual([call.projectId, call.taskId], [projectId, taskId], label + ': enqueueForProject(projectId, events, taskId): ' + json(call))
    for (const event of call.events.filter((e) => mentions(e, report))) assert.equal(event.wake, false, label + ': the published notice does not wake: ' + json(event))
  }
  if (projectId !== TB2A.defaultProjectId) assert.deepEqual(mainWakes(w, report), [], label + ': never through main\'s enqueueWake')
  return fact
}

const ROWS = Object.freeze([
  ['a task of a non-Default Project', TASK.own, OWN],
  ['a Default Project task', TASK.def, TB2A.defaultProjectId],
])
for (const [label, taskId, projectId] of ROWS) {
  test('PS1W-RET-DT-01 no own task Session, ' + label + ': the return is intercepted, lastReport recorded, never released; one held non-waking notice addressed to its Project manager (recipient project, projectId, taskIds [taskId]) published through enqueueForProject(projectId, events, taskId)', async (t) => {
    const w = await world(t)
    const { sessionId, bindingId } = await boundWorker(w, taskId)
    const report = next('fbtest ps1w report')
    const out = await offer(w, turnFinished(sessionId, report), true)
    assert.equal(out.intercepted, true, 'the board intercepts its worker\'s turn-finished')
    assert.ok(mentions(bindingOf(w, bindingId)?.lastReport, report), 'the binding\'s lastReport is the report: ' + json(bindingOf(w, bindingId)))
    assert.deepEqual(out.controls.released, [], 'not released to core')
    assertManagerNotice(w, { taskId, projectId, report, label })
  })
}

test('PS1W-RET-DT-02 own task Session, release accepted: released exactly once with {toFishball: true} and the event as offered; lastReport recorded; no notice, no Project-lane publication and no main wake carry the report', async (t) => {
  const w = await world(t)
  const { sessionId, bindingId } = await boundWorker(w, TASK.ownBound, { ownSession: true })
  const report = next('fbtest ps1w report own')
  const out = await offer(w, turnFinished(sessionId, report), true)
  assert.equal(out.intercepted, true)
  assert.ok(mentions(bindingOf(w, bindingId)?.lastReport, report), 'lastReport: ' + json(bindingOf(w, bindingId)))
  assert.equal(out.controls.released.length, 1, 'released once: ' + json(out.controls.released))
  assert.deepEqual(out.controls.released[0].options, RELEASE_OPTIONS)
  assert.deepEqual(out.controls.released[0].event, out.original, 'payload intact')
  assert.deepEqual(reportFacts(w, report), [], 'no notice')
  assert.deepEqual(projectPublications(w, report), [], 'no Project-lane publication')
  assert.deepEqual(mainWakes(w, report), [], 'no main wake')
})

test('PS1W-RET-DT-03 own task Session, release refused (answers false): released once, then the same manager-addressed notice of its non-Default Project as the fallback', async (t) => {
  const w = await world(t)
  const { sessionId, bindingId } = await boundWorker(w, TASK.ownFenced, { ownSession: true })
  const report = next('fbtest ps1w report fenced')
  const out = await offer(w, turnFinished(sessionId, report), false)
  assert.equal(out.intercepted, true)
  assert.ok(mentions(bindingOf(w, bindingId)?.lastReport, report), 'lastReport: ' + json(bindingOf(w, bindingId)))
  assert.equal(out.controls.released.length, 1, 'release tried once: ' + json(out.controls.released))
  assertManagerNotice(w, { taskId: TASK.ownFenced, projectId: OWN, report, label: 'fallback' })
})

test('PS1W-RET-ST-01 a replay of the same event (same source and eventId) writes nothing again: no board write, still one notice, no new notice key published', async (t) => {
  const w = await world(t)
  const { sessionId } = await boundWorker(w, TASK.own)
  const report = next('fbtest ps1w report replay')
  const event = turnFinished(sessionId, report)
  await offer(w, JSON.parse(JSON.stringify(event)), true)
  const fact = assertManagerNotice(w, { taskId: TASK.own, projectId: OWN, report, label: 'first' })
  const before = { doc: json(w.doc()), writes: w.writes().length }
  const keys = new Set(projectPublications(w, report).flatMap((call) => call.events.map((e) => e.key)))
  const replay = await offer(w, JSON.parse(JSON.stringify(event)), true)
  assert.equal(replay.intercepted, true)
  assert.deepEqual(replay.controls.released, [], 'the replay is not released either')
  assert.ok(json(w.doc()) === before.doc, 'the replay changed the board')
  assert.equal(w.writes().length, before.writes, 'the replay wrote the board')
  assertManagerNotice(w, { taskId: TASK.own, projectId: OWN, report, label: 'after the replay' })
  const keysAfter = new Set(projectPublications(w, report).flatMap((call) => call.events.map((e) => e.key)))
  assert.deepEqual([...keysAfter].sort(), [...keys].sort(), 'no new notice key published: ' + json(fact))
})

test('AUD-RISK-RETURN a return already recorded as its manager\'s notice keeps that route when the same event is re-offered after the task got its own Session: not released to the task, no second notice', async (t) => {
  const w = await world(t)
  const { sessionId } = await boundWorker(w, TASK.own)
  const report = next('fbtest aud return')
  const event = turnFinished(sessionId, report)
  await offer(w, JSON.parse(JSON.stringify(event)), true)
  assertManagerNotice(w, { taskId: TASK.own, projectId: OWN, report, label: 'first' })
  assert.equal((await port(w).bindTaskSession({ taskId: TASK.own, taskSessionId: next('session-fbtest-aud-task') }))?.ok, true)
  const again = await offer(w, JSON.parse(JSON.stringify(event)), true)
  assert.deepEqual([again.intercepted, again.controls.released], [true, []])
  assertManagerNotice(w, { taskId: TASK.own, projectId: OWN, report, label: 'after the re-offer' })
})

test('AUD-RISK-RETURN (fallback) a return of a task with its own Session that core refused to release is its manager\'s notice for good: re-offered when core would accept, also after the manager was told, it is not released to the task and no second notice is written', async (t) => {
  const w = await world(t)
  const { sessionId } = await boundWorker(w, TASK.ownFenced, { ownSession: true })
  const report = next('fbtest aud refused release')
  const event = turnFinished(sessionId, report)
  assert.equal((await offer(w, JSON.parse(JSON.stringify(event)), false)).controls.released.length, 1, 'precondition: core refused the release')
  assertManagerNotice(w, { taskId: TASK.ownFenced, projectId: OWN, report, label: 'fallback' })
  const again = await offer(w, JSON.parse(JSON.stringify(event)), true)
  assert.deepEqual([again.intercepted, again.controls.released], [true, []])
  assertManagerNotice(w, { taskId: TASK.ownFenced, projectId: OWN, report, label: 'after the re-offer' })
})

test('AUD-RISK-RETURN (reverse) a return released to the task\'s own Session stays the task\'s when the same event is re-offered, also after a restart: never a manager notice', async (t) => {
  let w = await world(t)
  const { sessionId } = await boundWorker(w, TASK.ownBound, { ownSession: true })
  const report = next('fbtest aud released')
  const event = turnFinished(sessionId, report)
  assert.equal((await offer(w, JSON.parse(JSON.stringify(event)), true)).controls.released.length, 1)
  for (const restart of [false, true]) {
    if (restart) w = await indexWorld(t, { doc: w.doc(), targets: [TARGET], extend: (core, state) => { state.listed.set(TARGET.targetId, [{ sessionId, title: 'fbtest ps1w ret worker', running: false, runningSubagents: 0, pendingInteraction: false }]); return core } })
    const again = await offer(w, JSON.parse(JSON.stringify(event)), true)
    assert.equal(again.intercepted, true)
    assert.deepEqual([reportFacts(w, report), projectPublications(w, report), mainWakes(w, report)], [[], [], []], 'restart ' + restart)
  }
})

test('S6c a worker the owner stopped in its own DSH is no stop of the task: its return is released to the task\'s session as any, the task is not stopped and may start and order work', async (t) => {
  const w = await world(t)
  const { taskId, sessionId } = await boundWorker(w, TASK.ownBound, { ownSession: true })
  const report = next('fbtest s6 stopped worker')
  const event = turnFinished(sessionId, report)
  event.payload.outcome = 'stopped'
  event.payload.turnFinal.reason = 'stopped'
  const out = await offer(w, event, true)
  assert.deepEqual([out.intercepted, out.controls.released.length], [true, 1])
  assert.notEqual(port(w).taskStanding(taskId).stopped, true)
  assert.equal((await port(w).check({ taskId })).ok, true, 'a new worker')
  assert.equal((await port(w).workSession({ taskId, targetId: TARGET.targetId, endpointEpoch: TARGET.endpointEpoch, sessionId, order: true })).ok, true, 'an order to that worker')
})
