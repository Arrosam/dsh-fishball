/**
 * L06 (放弃后关闭执行资源 / closing a dropped task's execution resources), fishball-taskboard's half.
 * Black box, written from the lead's L06 requirements only.
 *
 * Requirement facts restated:
 * - A user Drop (owner-drop) and a tool taskboard_update to dropped (tool-drop) of a task with its own taskSessionId
 *   enter the shared whole-task close only after their own permission/status/expectedVersion checks. A refused close
 *   (stale version, task impersonation, a task's own attempt) writes no closing marker and calls no cleanup member.
 * - The close writes the durable early marker doc.closing {taskId, step:false, phase:'closing', source, taskSessionId,
 *   generation, sessions:[], at}, then calls taskSessions.withdrawInput(taskId), taskSessions.stopActivity(taskId),
 *   taskCards.withdrawTask(taskId) (task ownership and card issuer still bound), bridge session_stop for each active
 *   binding by {targetId, endpointEpoch}, detaches all bindings and marks the task dropped in one commit (doc.closing
 *   keeps source, taskSessionId, generation, taskSession results, sessions results and noticeId), calls bridge
 *   session_release for every successfully stopped binding after the detach, calls taskSessions.archiveTask(taskId),
 *   then writes closeRecord (clearing doc.closing) and returns the result. B is untouched.
 * - The close result's taskSession {sessionId, generation, stop, cleared:{pending, continuation}, archive} mirrors
 *   core's stopActivity (stopped/idle/unbound) and archiveTask (attempted/archived/code, cleared) results; missing
 *   new core members do not crash or falsely report success: stop 'unknown', archive attempted:false archived:false.
 * - A failed session_release leaves that binding's result outcome 'stopped', never 'released'; task cleanup results
 *   are still recorded independently.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { inputs, row, statusChange, worker } from './system/cases.mjs'
import { CODE, FAKE_CORE, FIXTURE, ROUTE, STATUS, SUBJECT, TARGET, TOOL, WAIT } from './system/constants.mjs'
import { bodyOf, drop, refusedRoute, sessionOps } from './system/owner.mjs'
import { Taskboard, json } from './system/world.mjs'
import { C07_BOARD as C } from './c07/names.mjs'
import { S04_CORE } from './s04/fake-core-sessions.mjs'
import { L06_BOARD as B } from './l06/names.mjs'

const STOP = FAKE_CORE.sessionStop
const RELEASE = FAKE_CORE.sessionRelease
const ENV = Object.freeze({ [FAKE_CORE.taskRolesEnv]: '1' })

function l06World(label) {
  let world
  let home
  after(async () => { await world?.then((t) => t.w.stop()).catch(() => {}); removeHome(home, label) })
  return () => (world ??= (async () => {
    home = newHome(label)
    const options = {
      packages: [SUBJECT.dir], env: ENV,
      extension: path.join(import.meta.dirname, 'l06', 'ext.mjs'),
      overlay: [
        { insert: [{ id: FAKE_CORE.row, name: path.join(import.meta.dirname, 'l06', 'fake-core.mjs') }] },
        { id: SUBJECT.name, config: { taskSessions: true } },
      ],
    }
    const t = new Taskboard(await bootWorld(home, options))
    await t.startManager()
    return t
  })())
}
const world = l06World('tb-l06')
function l06Row(id, part, title, fn) {
  row(world, id, part, title, async (tb) => {
    try { await fn(tb) } finally {
      await tb.call('l06Reset'); await tb.call('c07Reset'); await tb.call('s04Script', { entries: [] }); await tb.call('s04Release', {})
      await tb.call('coreSessionOpsReset')
    }
  })
}

/** A task with its own Session (its handoff bound one) and one idle worker on target a. */
async function ownTask(tb, label) {
  const id = await tb.addOne(FIXTURE.title(label))
  const own = await tb.call('s04Bound', { taskId: id })
  assert.equal(typeof own, 'string', 'precondition: the task has its own Session: ' + json(own))
  const s = await worker(tb, { pendingInteraction: false })
  const { bindingId } = await tb.attach(id, s, TARGET.a.targetId)
  return { id, s, bindingId, own }
}
/** A task WITHOUT its own Session: its handoff is scripted to fail. */
async function sessionless(tb, label) {
  const title = FIXTURE.title(label)
  await tb.call('s04Script', { entries: [[title, { kind: S04_CORE.answer.reject, code: C.noSession }]] })
  const id = await tb.addOne(title)
  assert.equal(await tb.call('s04Bound', { taskId: id }), null, 'precondition: no task Session')
  const s = await worker(tb, { pendingInteraction: false })
  const { bindingId } = await tb.attach(id, s, TARGET.a.targetId)
  return { id, s, bindingId, own: null }
}
/** Closes t as the owner's Drop or Fishball's taskboard_update to dropped; answers the close result. */
async function closeTask(tb, t, kind) {
  if (kind === 'owner') {
    const r = await drop(tb, await bodyOf(tb, t.id))
    assert.equal(r.status, ROUTE.status.ok, 'owner Drop succeeds: ' + r.text)
    assert.equal(r.json?.ok, true, 'owner Drop result: ' + r.text)
    return r.json
  }
  const out = await tb.tool(TOOL.update, { id: t.id, status: STATUS.dropped })
  assert.equal(out?.ok, true, 'tool drop succeeds: ' + json(out))
  return out
}
/** The close result's taskSession fields (sessionId, generation, stop, cleared, archive). */
function assertTaskSession(result, expected, label) {
  const ts = result?.taskSession
  assert.ok(ts !== null && typeof ts === 'object', label + ': taskSession is on the close result: ' + json(result?.taskSession))
  for (const key of ['sessionId', 'generation', 'stop', 'cleared', 'archive']) assert.ok(Object.hasOwn(ts, key), label + ': taskSession has ' + key + ': ' + json(ts))
  if (expected.sessionId !== undefined) assert.equal(ts.sessionId, expected.sessionId, label + ': taskSession.sessionId')
  if (expected.generation !== undefined) assert.equal(ts.generation, expected.generation, label + ': taskSession.generation')
  if (expected.stop !== undefined) assert.equal(ts.stop, expected.stop, label + ': taskSession.stop: ' + json(ts))
  if (expected.cleared !== undefined) assert.deepEqual(ts.cleared, expected.cleared, label + ': taskSession.cleared: ' + json(ts))
  if (expected.archive !== undefined) {
    for (const [key, value] of Object.entries(expected.archive)) {
      if (key === 'code') assert.equal(ts.archive?.code, value, label + ': taskSession.archive.code: ' + json(ts.archive))
      else assert.equal(ts.archive?.[key], value, label + ': taskSession.archive.' + key + ': ' + json(ts.archive))
    }
  }
  return ts
}
const opsOf = (events) => events.map((e) => e.op)
const CLEANUP_OPS = new Set(['withdrawInput', 'stopActivity', 'withdrawTask', 'archiveTask'])
const cleanupEvents = (events) => events.filter((e) => CLEANUP_OPS.has(e.op))
const bindingOutcome = (result, sessionId) => (result?.sessions ?? []).find((s) => s.sessionId === sessionId)?.outcome

// ================================================================= L06-TB-1: owner Drop full ordered close
l06Row('L06-TB-1', 'owner drop ordering', 'owner Drop of an own-Session task with an idle worker: early closing marker (owner-drop), withdrawInput, stopActivity, withdrawTask while bound/open, session_stop by target/epoch, one detach commit dropping the task and retaining the closing journal, session_release after detach, archiveTask, closeRecord; result carries taskSession; B untouched', async (tb) => {
  const t = await ownTask(tb, 'l06 owner drop')
  const b = await ownTask(tb, 'l06 bystander B')
  await tb.quiet()
  const beforeB = await tb.task(b.id)
  const bStanding = await tb.call('l06Standing', { taskId: b.id })
  const standing = await tb.call('l06Standing', { taskId: t.id })
  assert.equal(standing?.taskSessionId, t.own, 'precondition: standing session: ' + json(standing))
  const generation = standing.generation
  await tb.call('l06Set', {
    stop: { answer: { kind: B.answer.ok, stopped: true } },
    archive: { answer: { kind: B.answer.ok, cleared: { pending: 3, continuation: true }, archive: { attempted: true, archived: true } } },
  })
  const eventsFrom = await tb.call('l06EventCount')
  const bridgeFrom = await tb.call('coreBridgeCount')
  const result = await closeTask(tb, t, 'owner')
  const events = cleanupEvents((await tb.call('l06Events', { from: eventsFrom })).filter((e) => e.taskId === t.id))
  assert.deepEqual(opsOf(events), ['withdrawInput', 'stopActivity', 'withdrawTask', 'archiveTask'], 'exact ordered cleanup calls: ' + json(opsOf(events)))
  for (const event of events) assert.equal(event.argCount, 1, event.op + '(taskId): ' + json(event))
  const [withdraw, stop, withdrawCards, archive] = events
  const early = withdraw.closing
  assert.ok(early, 'the durable early closing marker is already written before withdrawInput: ' + json(early))
  assert.deepEqual([early.taskId, early.step, early.phase, early.source, early.taskSessionId, early.generation, early.at > 0], [t.id, false, 'closing', B.source.owner, t.own, generation, true], 'early marker fields: ' + json(early))
  assert.deepEqual(early.sessions, [], 'early marker sessions is empty: ' + json(early.sessions))
  assert.equal(withdraw.taskDoc?.status, STATUS.inProgress, 'withdrawInput runs while the task is still open')
  assert.ok(stop.closing, 'closing marker present at stopActivity: ' + json(stop.closing))
  assert.equal(stop.taskDoc?.status, STATUS.inProgress, 'stopActivity runs while the task is still open')
  assert.equal(withdrawCards.bound, t.own, 'withdrawTask is called while the task still owns its Session: ' + json(withdrawCards))
  assert.equal(withdrawCards.standing?.taskSessionId, t.own, 'withdrawTask standing still names the task Session: ' + json(withdrawCards.standing))
  assert.equal(withdrawCards.taskDoc?.status, STATUS.inProgress, 'withdrawTask runs before the task is dropped: ' + json(withdrawCards.taskDoc))
  assert.deepEqual(withdrawCards.taskDoc?.bindings, [t.bindingId], 'withdrawTask runs while the worker is still bound')
  assert.equal(archive.taskDoc?.status, STATUS.dropped, 'archiveTask runs after the detach commit marked the task dropped')
  assert.deepEqual(archive.taskDoc?.bindings, [], 'archiveTask runs after the bindings were detached')
  assert.ok(archive.closing, 'doc.closing is still present while archiveTask runs: ' + json(archive.closing))
  assert.deepEqual([archive.closing.source, archive.closing.taskSessionId, archive.closing.generation], [B.source.owner, t.own, generation], 'journal keeps source/session/generation: ' + json(archive.closing))
  assert.equal(archive.closing.taskSession?.stop, B.stop.stopped, 'journal records the real stop result: ' + json(archive.closing.taskSession))
  assert.notEqual(archive.closing.taskSession?.archive?.archived, true, 'journal has not recorded archive success before archiveTask answers: ' + json(archive.closing.taskSession))
  assert.equal(archive.closing.sessions?.find((s) => s.bindingId === t.bindingId)?.outcome, 'released', 'journal keeps the released session result: ' + json(archive.closing.sessions))
  const all = await tb.call('coreBridgeCalls', { from: 0 })
  const bridge = all.slice(bridgeFrom)
  const stopIdx = all.findIndex((c, i) => i >= bridgeFrom && c.op === STOP && c.args?.sessionId === t.s)
  const releaseIdx = all.findIndex((c, i) => i >= bridgeFrom && c.op === RELEASE && c.args?.sessionId === t.s)
  assert.ok(stopIdx >= 0 && releaseIdx > stopIdx, 'worker stopped then released: ' + json(bridge))
  for (const op of [STOP, RELEASE]) {
    const call = all.find((c) => c.op === op && c.args?.sessionId === t.s)
    assert.deepEqual([call.target?.targetId, call.target?.endpointEpoch], [TARGET.a.targetId, TARGET.a.endpointEpoch], op + ' targets the binding target/epoch: ' + json(call))
  }
  assert.ok(withdraw.bridgeAtCall <= stopIdx && stop.bridgeAtCall <= stopIdx && withdrawCards.bridgeAtCall <= stopIdx, 'withdrawInput, stopActivity and withdrawTask all precede the first session_stop: ' + json(events.map((e) => [e.op, e.bridgeAtCall])))
  assert.ok(archive.bridgeAtCall >= releaseIdx + 1, 'archiveTask runs after session_release was made: ' + json({ at: archive.bridgeAtCall, releaseIdx }))
  assert.equal(bindingOutcome(result, t.s), 'released', 'close result: worker released: ' + json(result.sessions))
  assertTaskSession(result, { sessionId: t.own, generation, stop: B.stop.stopped, cleared: { pending: 3, continuation: true }, archive: { attempted: true, archived: true } }, 'owner drop')
  const after = await tb.task(t.id)
  assert.deepEqual([after.status, after.sessions], [STATUS.dropped, []], 'task dropped and unbound')
  assert.ok((await tb.storedBoard()).closing == null, 'closeRecord cleared doc.closing: ' + json((await tb.storedBoard()).closing))
  assert.deepEqual((await tb.call('l06Events', { from: eventsFrom })).filter((e) => e.taskId === b.id), [], 'B gets no cleanup member call')
  const afterB = await tb.task(b.id)
  assert.deepEqual([afterB.status, afterB.version, afterB.sessions.map((x) => x.bindingId)], [beforeB.status, beforeB.version, beforeB.sessions.map((x) => x.bindingId)], 'B unchanged')
  assert.deepEqual(await tb.call('l06Standing', { taskId: b.id }), bStanding, 'B standing unchanged')
  assert.deepEqual(await sessionOps(tb, bridgeFrom, b.s), [], 'no bridge session op on B worker')
})

// ================================================================= L06-TB-2: tool drop source and honest stop/archive mapping
l06Row('L06-TB-2', 'tool drop mapping', 'taskboard_update to dropped: closing source tool-drop; idle stop and archive attempted-but-not-archived reported faithfully in result.taskSession and cleared; close still completes with the worker released', async (tb) => {
  const t = await ownTask(tb, 'l06 tool drop')
  await tb.quiet()
  const generation = (await tb.call('l06Standing', { taskId: t.id })).generation
  await tb.call('l06Set', {
    stop: { answer: { kind: B.answer.ok, stopped: false, sessionId: t.own } },
    archive: { answer: { kind: B.answer.ok, cleared: { pending: 0, continuation: false }, archive: { attempted: true, archived: false, code: B.code.notArchived } } },
  })
  const eventsFrom = await tb.call('l06EventCount')
  const result = await closeTask(tb, t, 'tool')
  const events = cleanupEvents(await tb.call('l06Events', { from: eventsFrom }))
  assert.deepEqual(opsOf(events), ['withdrawInput', 'stopActivity', 'withdrawTask', 'archiveTask'], 'cleanup calls: ' + json(opsOf(events)))
  assert.deepEqual([events[0].closing?.source, events[0].closing?.phase, events[0].closing?.step], [B.source.tool, 'closing', false], 'tool-drop early marker: ' + json(events[0].closing))
  assert.equal(bindingOutcome(result, t.s), 'released', 'worker released: ' + json(result.sessions))
  assertTaskSession(result, { sessionId: t.own, generation, stop: B.stop.idle, cleared: { pending: 0, continuation: false }, archive: { attempted: true, archived: false, code: B.code.notArchived } }, 'tool drop')
  const after = await tb.task(t.id)
  assert.deepEqual([after.status, after.sessions], [STATUS.dropped, []], 'task dropped and unbound')
  assert.ok((await tb.storedBoard()).closing == null, 'closeRecord cleared doc.closing')
})

// ================================================================= L06-TB-3: stopActivity result mapping (EP)
l06Row('L06-TB-3', 'stop mapping', 'core stopActivity answering stopped true / idle false / a bound-but-cold Session (sessionId null) / rejected maps to result.taskSession.stop stopped / idle / idle / failed, and the close still drops the task and records the archive result', async (tb) => {
  const cases = [
    ['stopped', { kind: B.answer.ok, stopped: true }, B.stop.stopped],
    ['idle', { kind: B.answer.ok, stopped: false }, B.stop.idle],
    // A bound task whose Session is cold has nothing running: sessionId null maps to idle, never unbound.
    ['cold (sessionId null)', { kind: B.answer.ok, sessionId: null, stopped: false }, B.stop.idle],
    ['rejected', { kind: B.answer.reject, code: B.code.failed }, B.stop.failed],
  ]
  await inputs(cases, async (label, stop, expected) => {
    await tb.call('l06Reset')
    await tb.call('s04Script', { entries: [] })
    const t = await ownTask(tb, 'l06 stop ' + label)
    await tb.quiet()
    const generation = (await tb.call('l06Standing', { taskId: t.id })).generation
    await tb.call('l06Set', {
      stop: { answer: stop },
      archive: { answer: { kind: B.answer.ok, cleared: { pending: 2, continuation: label === 'stopped' }, archive: { attempted: true, archived: true } } },
    })
    const result = await closeTask(tb, t, 'owner')
    assertTaskSession(result, { sessionId: t.own, generation, stop: expected, cleared: { pending: 2, continuation: label === 'stopped' }, archive: { attempted: true, archived: true } }, label)
    assert.equal((await tb.task(t.id)).status, STATUS.dropped, label + ': task still dropped')
  })
})

// ================================================================= L06-TB-4: missing new core members (DT)
l06Row('L06-TB-4', 'missing members', 'an old core/fake without stopActivity and/or archiveTask: the close neither crashes nor claims cleanup success; stop is unknown when stopActivity is missing, archive attempted:false archived:false when archiveTask is missing, the present member is still recorded, and the task closes normally', async (tb) => {
  const cases = [
    ['both absent', { kind: B.memberKind.absent }, { kind: B.memberKind.absent }, B.stop.unknown, { attempted: false, archived: false }, ['withdrawInput', 'withdrawTask'], { pending: 0, continuation: false }],
    ['stop absent', { kind: B.memberKind.absent }, { kind: B.memberKind.present }, B.stop.unknown, { attempted: true, archived: true }, ['withdrawInput', 'withdrawTask', 'archiveTask'], { pending: 1, continuation: true }],
    ['archive absent', { kind: B.memberKind.present }, { kind: B.memberKind.absent }, B.stop.stopped, { attempted: false, archived: false }, ['withdrawInput', 'stopActivity', 'withdrawTask'], { pending: 0, continuation: false }],
    ['both not functions', { kind: B.memberKind.notFunction }, { kind: B.memberKind.notFunction }, B.stop.unknown, { attempted: false, archived: false }, ['withdrawInput', 'withdrawTask'], { pending: 0, continuation: false }],
  ]
  await inputs(cases, async (label, stop, archive, stopExpected, archiveExpected, expectedOps, cleared) => {
    await tb.call('l06Reset')
    await tb.call('s04Script', { entries: [] })
    const t = await ownTask(tb, 'l06 missing ' + label)
    await tb.quiet()
    const generation = (await tb.call('l06Standing', { taskId: t.id })).generation
    await tb.call('l06Set', {
      stop: { member: stop.kind, answer: { kind: B.answer.ok, stopped: true } },
      archive: { member: archive.kind, answer: { kind: B.answer.ok, cleared: archive.kind === B.memberKind.absent || archive.kind === B.memberKind.notFunction ? undefined : { pending: 1, continuation: true }, archive: { attempted: true, archived: true } } },
    })
    // archive answer overrides are only used when the member is present.
    if (archive.kind === B.memberKind.present) await tb.call('l06Set', { archive: { answer: { kind: B.answer.ok, cleared: { pending: 1, continuation: true }, archive: { attempted: true, archived: true } } } })
    const eventsFrom = await tb.call('l06EventCount')
    const result = await closeTask(tb, t, 'owner')
    const events = cleanupEvents(await tb.call('l06Events', { from: eventsFrom }))
    assert.deepEqual(opsOf(events), expectedOps, label + ': cleanup calls: ' + json(opsOf(events)))
    assertTaskSession(result, { sessionId: t.own, generation, stop: stopExpected, cleared, archive: archiveExpected }, label)
    const after = await tb.task(t.id)
    assert.deepEqual([after.status, after.sessions], [STATUS.dropped, []], label + ': task closed and unbound')
    assert.equal(bindingOutcome(result, t.s), 'released', label + ': worker still released: ' + json(result.sessions))
  })
})

// ================================================================= L06-TB-5: release failure keeps outcome stopped
l06Row('L06-TB-5', 'release failure', 'when bridge session_release refuses, the worker binding result outcome is stopped (not released), while the task cleanup archive/cleared results are recorded separately and the close succeeds', async (tb) => {
  const t = await ownTask(tb, 'l06 release refused')
  await tb.quiet()
  const generation = (await tb.call('l06Standing', { taskId: t.id })).generation
  await tb.call('l06Set', {
    stop: { answer: { kind: B.answer.ok, stopped: true } },
    archive: { answer: { kind: B.answer.ok, cleared: { pending: 4, continuation: true }, archive: { attempted: true, archived: true } } },
  })
  await tb.call('coreSessionOps', { sessionId: t.s, answers: { [RELEASE]: FAKE_CORE.opAnswer.refuse } })
  const eventsFrom = await tb.call('l06EventCount')
  const result = await closeTask(tb, t, 'tool')
  assert.equal(bindingOutcome(result, t.s), 'stopped', 'release refusal: worker outcome stopped, never released: ' + json(result.sessions))
  assertTaskSession(result, { sessionId: t.own, generation, stop: B.stop.stopped, cleared: { pending: 4, continuation: true }, archive: { attempted: true, archived: true } }, 'release refused')
  assert.deepEqual(opsOf(cleanupEvents(await tb.call('l06Events', { from: eventsFrom }))), ['withdrawInput', 'stopActivity', 'withdrawTask', 'archiveTask'], 'archiveTask still called after the failed release')
  const after = await tb.task(t.id)
  assert.deepEqual([after.status, after.sessions], [STATUS.dropped, []], 'task closed and unbound')
  assert.ok((await tb.storedBoard()).closing == null, 'closeRecord cleared doc.closing')
})

// ================================================================= L06-TB-6: release held: detach already committed, journal retained
l06Row('L06-TB-6', 'held release journal', 'while session_release is held in flight the detach commit has already dropped and unbound the task while doc.closing still retains source, taskSessionId, generation, taskSession stop result, sessions results and noticeId; archiveTask has not run; after release the result is released and the journal is cleared', async (tb) => {
  const t = await ownTask(tb, 'l06 held release')
  await tb.quiet()
  const generation = (await tb.call('l06Standing', { taskId: t.id })).generation
  await tb.call('l06Set', {
    stop: { answer: { kind: B.answer.ok, stopped: true } },
    archive: { answer: { kind: B.answer.ok, cleared: { pending: 1, continuation: false }, archive: { attempted: true, archived: true } } },
  })
  await tb.call('coreSessionOps', { sessionId: t.s, answers: { [RELEASE]: FAKE_CORE.opAnswer.hold } })
  const eventsFrom = await tb.call('l06EventCount')
  const bridgeFrom = await tb.call('coreBridgeCount')
  const pending = closeTask(tb, t, 'tool')
  assert.ok(await until(async () => (await tb.call('coreSessionOpsHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: session_release is in flight')
  const stored = await tb.storedBoard()
  const task = stored.tasks.find((x) => x.id === t.id)
  assert.equal(task?.status, STATUS.dropped, 'the detach commit already dropped the task while release is in flight')
  assert.deepEqual((await tb.storedBindings()).filter((b) => b.taskId === t.id && b.endedAt === null), [], 'no active binding remains for the dropped task')
  const closing = stored.closing
  assert.ok(closing, 'doc.closing is retained until closeRecord: ' + json(closing))
  assert.deepEqual([closing.source, closing.taskSessionId, closing.generation], [B.source.tool, t.own, generation], 'journal retains source/session/generation: ' + json(closing))
  assert.ok(typeof closing.noticeId === 'string' && closing.noticeId !== '', 'journal retains its noticeId: ' + json(closing))
  assert.equal(closing.taskSession?.sessionId, t.own, 'journal taskSession session: ' + json(closing.taskSession))
  assert.equal(closing.taskSession?.stop, B.stop.stopped, 'journal records the real stop result: ' + json(closing.taskSession))
  assert.notEqual(closing.taskSession?.archive?.archived, true, 'journal does not claim archive success before archiveTask: ' + json(closing.taskSession))
  const entry = (closing.sessions ?? []).find((s) => s.bindingId === t.bindingId)
  assert.ok(entry, 'journal lists the binding result: ' + json(closing.sessions))
  assert.notEqual(entry.outcome, 'released', 'journal does not claim released while release is held: ' + json(entry))
  const beforeRelease = cleanupEvents((await tb.call('l06Events', { from: eventsFrom })).filter((e) => e.taskId === t.id))
  assert.deepEqual(opsOf(beforeRelease), ['withdrawInput', 'stopActivity', 'withdrawTask'], 'archiveTask waits for the release')
  await tb.call('coreSessionOpsRelease')
  const result = await pending
  assert.equal(bindingOutcome(result, t.s), 'released', 'released after the hold: ' + json(result.sessions))
  assertTaskSession(result, { sessionId: t.own, generation, stop: B.stop.stopped, cleared: { pending: 1, continuation: false }, archive: { attempted: true, archived: true } }, 'held release')
  assert.deepEqual(opsOf(cleanupEvents((await tb.call('l06Events', { from: eventsFrom })).filter((e) => e.taskId === t.id))), ['withdrawInput', 'stopActivity', 'withdrawTask', 'archiveTask'], 'archiveTask after release')
  const bridge = await tb.call('coreBridgeCalls', { from: bridgeFrom })
  assert.deepEqual(bridge.filter((c) => FAKE_CORE.sessionOps.includes(c.op)).map((c) => c.op), [STOP, RELEASE], 'stop then release')
  assert.ok((await tb.storedBoard()).closing == null, 'closeRecord cleared doc.closing after release/archive')
})

// ================================================================= L06-TB-7: a task without its own Session closes without task-session cleanup
l06Row('L06-TB-7', 'sessionless task', 'a task without its own taskSessionId closes as before: no withdrawInput/stopActivity/withdrawTask/archiveTask, its worker is still stopped/released, taskSession reports sessionId null, stop unbound and archive un-attempted', async (tb) => {
  const t = await sessionless(tb, 'l06 sessionless')
  await tb.quiet()
  const eventsFrom = await tb.call('l06EventCount')
  const bridgeFrom = await tb.call('coreBridgeCount')
  const result = await closeTask(tb, t, 'owner')
  const sessionlessEvents = await tb.call('l06Events', { from: eventsFrom })
  assert.deepEqual(sessionlessEvents.filter((e) => ['stopActivity', 'archiveTask', 'withdrawTask'].includes(e.op)), [], 'no stopActivity/archiveTask/withdrawTask call for a sessionless task: ' + json(opsOf(sessionlessEvents)))
  assertTaskSession(result, { sessionId: null, stop: B.stop.unbound, cleared: { pending: 0, continuation: false }, archive: { attempted: false, archived: false } }, 'sessionless')
  const after = await tb.task(t.id)
  assert.deepEqual([after.status, after.sessions], [STATUS.dropped, []], 'task dropped and unbound')
  assert.equal(bindingOutcome(result, t.s), 'released', 'worker still released: ' + json(result.sessions))
  assert.deepEqual((await sessionOps(tb, bridgeFrom, t.s)).map((c) => c.op), [STOP, RELEASE], 'worker stop then release')
})

// ================================================================= L06-TB-8: stale expectedVersion refuses both entries with zero side effects
l06Row('L06-TB-8', 'stale version', 'owner Drop and taskboard_update to dropped with an old expectedVersion are refused stale; no closing marker, no withdrawInput/stopActivity/withdrawTask/bridge/archiveTask call, task and bindings unchanged', async (tb) => {
  await inputs([['owner Drop', 'owner'], ['tool drop', 'tool']], async (label, kind) => {
    const t = await ownTask(tb, 'l06 stale ' + label)
    await tb.quiet()
    const before = await tb.task(t.id)
    const version = before.version
    const marks = {
      events: await tb.call('l06EventCount'), input: (await tb.call('l06InputCalls')).length,
      bridge: await tb.call('coreBridgeCount'), cards: await tb.call('c07CallCount'), notices: await tb.noticeMark(),
    }
    if (kind === 'owner') {
      refusedRoute(await drop(tb, await bodyOf(tb, t.id, { expectedVersion: version + 1 })), ROUTE.status.conflict, CODE.stale)
    } else {
      const out = await tb.tool(TOOL.update, { id: t.id, status: STATUS.dropped, expectedVersion: version + 1 })
      assert.deepEqual([out?.ok, out?.code], [false, CODE.stale], label + ': stale refusal: ' + json(out))
    }
    assert.deepEqual(await tb.call('l06Events', { from: marks.events }), [], label + ': no cleanup member call')
    assert.deepEqual(await tb.call('l06InputCalls', { from: marks.input }), [], label + ': no withdrawInput/restoreInput')
    assert.deepEqual(await tb.call('coreBridgeCalls', { from: marks.bridge }), [], label + ': no bridge call')
    assert.equal(await tb.call('c07CallCount'), marks.cards, label + ': no withdrawTask call')
    assert.deepEqual(await tb.notices(marks.notices), [], label + ': no notice')
    assert.equal((await tb.storedBoard()).closing ?? null, null, label + ': no closing marker')
    const after = await tb.task(t.id)
    assert.deepEqual([after.status, after.version, after.sessions.map((s) => s.bindingId)], [before.status, before.version, before.sessions.map((s) => s.bindingId)], label + ': task unchanged')
    assert.equal(await tb.call('s04Bound', { taskId: t.id }), t.own, label + ': task Session still bound')
  })
})

// ================================================================= L06-TB-9: task self-close and impersonation refused with zero side effects
l06Row('L06-TB-9', 'self-close refused', 'a task calling its own board tool with undeclared status dropped or id is refused invalid-input (field status / id) per the B01 guard order, and a task forcing main\'s taskboard_update to drop itself is refused not-manager; no closing marker, cleanup member call, bridge call or notice, task unchanged', async (tb) => {
  const title = FIXTURE.title('l06 self close')
  await tb.call('s04Script', { entries: [[title, { kind: S04_CORE.answer.reject, code: C.noSession }]] })
  const id = await tb.addOne(title)
  assert.equal(await tb.call('s04Bound', { taskId: id }), null, 'precondition: the failed handoff left no fake task Session')
  await tb.call('s04Script', { entries: [] })
  const real = await tb.session()
  const bound = await tb.call('coreTaskSession', { sessionId: real, taskId: id })
  assert.ok(!bound?.ok, 'precondition: the stand-in core has no base port yet')
  const boundDirect = await tb.call('l06BindTaskSession', { taskId: id, sessionId: real })
  assert.equal(boundDirect?.ok, true, 'precondition: the real task Session is bound through the board port: ' + json(boundDirect))
  assert.equal(await tb.call('s04Bound', { taskId: id }), real, 'precondition: the real task Session is the task binding')
  const workerSession = await worker(tb, { pendingInteraction: false })
  await tb.attach(id, workerSession, TARGET.a.targetId)
  await tb.quiet()
  const beforeBoard = json(await tb.storedBoard())
  const marks = {
    events: await tb.call('l06EventCount'), input: (await tb.call('l06InputCalls')).length,
    bridge: await tb.call('coreBridgeCount'), cards: await tb.call('c07CallCount'), notices: await tb.noticeMark(), queue: await tb.call('coreTaskQueueCount'),
  }
  const ownTool = async (name, args) => {
    const out = await tb.call('tool', { sessionId: real, name, args })
    assert.ok(!out.missing, name + ' is visible in the task scope')
    return out.threw ? { ok: false, ...out.threw } : out.value
  }
  for (const [label, args, field] of [
    ['status dropped', { taskId: id, status: STATUS.dropped }, 'status'],
    ['id selector', { taskId: id, id }, 'id'],
  ]) {
    const refusal = await ownTool('taskboard_block_own', args)
    assert.deepEqual([refusal?.ok, refusal?.code, refusal?.field], [false, B.refusal.invalidInput, field], label + ': task self-close refusal is invalid-input naming the extra key: ' + json(refusal))
  }
  const forced = await tb.call('tool', { sessionId: tb.manager, name: TOOL.update, args: { id, status: STATUS.dropped }, asSessionId: real })
  assert.ok(!forced.missing && !forced.threw, 'precondition: main\'s taskboard_update executes and refuses: ' + json(forced))
  assert.deepEqual([forced.value?.ok, forced.value?.code], [false, B.refusal.notManager], 'task impersonating main is refused not-manager: ' + json(forced.value))
  assert.equal(json(await tb.storedBoard()), beforeBoard, 'the stored board is unchanged by every refusal')
  assert.deepEqual(await tb.call('l06Events', { from: marks.events }), [], 'no cleanup member call')
  assert.deepEqual(await tb.call('l06InputCalls', { from: marks.input }), [], 'no withdrawInput/restoreInput')
  assert.deepEqual(await tb.call('coreBridgeCalls', { from: marks.bridge }), [], 'no bridge call')
  assert.equal(await tb.call('c07CallCount'), marks.cards, 'no withdrawTask call')
  assert.deepEqual(await tb.notices(marks.notices), [], 'no notice or wake')
  assert.equal(await tb.call('coreTaskQueueCount'), marks.queue, 'no task-lane record')
  assert.equal(await tb.call('s04Bound', { taskId: id }), real, 'the task Session binding is unchanged')
})
