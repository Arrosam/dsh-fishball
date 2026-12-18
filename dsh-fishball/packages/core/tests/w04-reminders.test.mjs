/**
 * W04 (未答提醒只给所属任务 / undecided-request reminders go only to the owning task), system level: core's main row
 * composes main's watcher (its role setup) and each task's (the task role setup) with ownerOf = the board port's
 * workOwner through recipients.ownerOfWork. Written from the lead's W04 requirements only (core's src/ was not read
 * for expectations).
 *
 * Requirement facts restated:
 * - R1: each task Session has its own watcher over its own turn ends; main keeps its own.
 * - R2 (refined by the lead's review, 2026-12-18): a request is task T's only when its worker is actively bound to T on
 *   exactly that target epoch AND core's ledger routed that very offer to T under that binding (the task answer guard,
 *   events.answers.check, is ok). Main's: the worker has no owning task (unbound, or bound to a task without its own
 *   Session), or it is bound to a task but its offer was routed elsewhere (check refuses expired: routed to main before
 *   the binding). Counts and summary are the scope's own; nothing of its own → no reminder.
 * - R3: a task's reminder goes through the task-directed queue entry (record target {kind: 'task', sessionId}), keyed
 *   '<its Session id>:<turn end seq>', and is actually delivered on its lane; main's stay on main's lane keyed by main's
 *   Session id.
 * - R5: a turn admitting only the reminder reminds nothing. D1(a) (unchanged): a request whose offer the ended turn
 *   admitted is not listed after that turn.
 * - R6: a task's "Answer with" call carries taskId and stepId (the binding has a step); main's does not.
 * - W04-1: A's worker's request not handled in A's first turn; A's next work turn ends with it undecided → only A gets
 *   one reminder; B's and main's turns do not include it. W04-2: answered in the worker session → A's next work turn
 *   enqueues nothing new. W04-3 (system part): the reminder-only turn adds nothing.
 *
 * Level: system. A booted DSH 0.3 with core (../w03/fixture.mjs; child ./w04/world.mjs), the W03 board stand-in with
 * workOwner, task Sessions A and B created as the board creates them, a fake target DSH X in this process whose
 * sessions_list lists the workers and whose approvals_list answers each worker's live requests. Observation: core's wake
 * queue file (every record seen), each Session's admitted wake items (decodeWakeSource over its log) and turn counts.
 * Replays of a turn fact, Stop and teardown during the reads are unit rows (./manager/pending-requests-scope.mjs).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import path from 'node:path'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { startFakeDsh } from 'fishball-test-helpers/fake-connector'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'
import { connectorTools } from './support/targets-oracle.mjs'
import {
  HARNESS, W03_WORLD as WW, admittedAll, connect, createTask, epochOf, isTaskTarget, json, marker, messageEvent, offerEvent, requestId, resultEvent, workerId,
} from './w03/fixture.mjs'

const W04 = Object.freeze({
  extension: path.join(import.meta.dirname, 'w04', 'world.mjs'),
  task: Object.freeze({ A: 't_w04_A', B: 't_w04_B', N: 't_w04_N_no_session' }),
  step: 'fbtest-w04-step-1',
  workerTitle: 'fbtest-w04 worker',
  headlineCount: /Undecided managed-session requests: (\d+) /,
  answerWith: 'Answer with: ',
  ids: Object.freeze({ taskId: 'taskId', stepId: 'stepId' }),
  keySeparator: ':',
})
const OPTIONS = Object.freeze({ timeout: 300_000 })
const E = K1.EVENT_TYPE

/** A fake target DSH whose sessions_list lists `box.workers` and whose approvals_list answers `box.requests` per worker. */
async function requestTarget(name) {
  const box = { workers: new Set(), requests: new Map(), sequence: 0 }
  const fake = await startFakeDsh({
    name, tools: connectorTools(K1.TOOLS),
    onTool: (tool, args) => {
      if (tool === K1.TOOL.sessionsList) return { sessions: [...box.workers].map((sessionId) => ({ sessionId, title: W04.workerTitle, workspaceId: null, running: false, runningSubagents: 0, pendingInteraction: box.requests.get(sessionId)?.length > 0 })) }
      if (tool === K1.TOOL.approvalsList) return { approvals: structuredClone(box.requests.get(args?.sessionId) ?? []) }
      return undefined
    },
  })
  return Object.assign(fake, { box, label: name })
}

const W = { fakes: {} }
before(async () => {
  W.h = await bootCore(undefined, { extension: W04.extension, overlay: HARNESS.overlay, profileConfig: HARNESS.profileConfig })
  W.main = (await W.h.call('ensure')).id
  assert.deepEqual(await W.h.call('w03PortRegister', { kind: WW.port.full }), { ok: true }, 'harness: the stand-in is the only port')
  await W.h.call('w03WatchStart')
  W.A = await createTask(W.h, W04.task.A)
  W.B = await createTask(W.h, W04.task.B)
  assert.equal(new Set([W.main, W.A, W.B]).size, 3, 'harness: three distinct Sessions')
  W.fakes.x = await requestTarget('fbtest-w04-x')
  W.x = await connect(W.h, W.fakes.x)
})
after(async () => {
  await W.h?.stop()
  for (const fake of Object.values(W.fakes)) await fake.stop().catch(() => {})
})

/** A worker on X listed by sessions_list; bound to `taskId` (with `more`) unless taskId is null. */
async function worker(taskId, label, more = {}) {
  const sessionId = workerId(label)
  W.fakes.x.box.workers.add(sessionId)
  if (taskId !== null) await W.h.call('w03Seed', { binding: { taskId, ...epochOf(W.x), sessionId, ...more } })
  return sessionId
}
/** The pending-request items `sessionId`'s log admitted: [{key, text}]. */
async function reminders(sessionId) {
  const { deliveries } = await W.h.call('w03Deliveries', { sessionId })
  return deliveries.flatMap((d) => d.all.filter((i) => i.origin === WAKE_ORIGIN.pendingRequest).map((i) => ({ key: i.key, text: i.text || d.text })))
}
const keyPattern = (sessionId) => new RegExp('^' + sessionId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + W04.keySeparator + '\\d+$')
/** The queue records keyed as `sessionId`'s reminders ('<sessionId>:<seq>'). */
async function reminderRecords(sessionId) { return (await W.h.call('w03Watched')).filter((r) => keyPattern(sessionId).test(r.key)) }
/** Waits until every turn `sessionId` started has ended and at least `min` have; answers the count. */
async function turnsEnded(sessionId, min, where) {
  let turns
  const ok = await until(async () => { turns = await W.h.call('w04Turns', { sessionId }); return turns.ended >= min && turns.ended === turns.started }, HARNESS.budget.deliverMs, HARNESS.budget.pollMs)
  assert.ok(ok, where + ': ' + sessionId + ' ended its turns: ' + json(turns))
  return turns.ended
}
const turnsOf = async (sessionId) => (await W.h.call('w04Turns', { sessionId })).started
/** Waits until `sessionId` admitted a reminder mentioning `id`; answers it. */
async function reminderOf(sessionId, id, where) {
  let found
  const ok = await until(async () => { found = (await reminders(sessionId)).find((r) => r.text.includes(id)); return Boolean(found) }, HARNESS.budget.deliverMs, HARNESS.budget.pollMs)
  assert.ok(ok, where + ': ' + sessionId + ' admitted a reminder naming ' + id + ' (has: ' + json(await reminders(sessionId)) + ')')
  return found
}
const countOf = (text) => Number(W04.headlineCount.exec(text)?.[1])
/** The JSON object of the "Answer with:" call on the line naming `id`. */
function answerCall(text, id) {
  const lines = text.split('\n')
  const at = lines.findIndex((l) => l.includes(id))
  const line = lines.slice(at).find((l) => l.includes(W04.answerWith))
  assert.ok(at >= 0 && line, 'no Answer-with line for ' + id + ' in ' + json(text))
  const call = line.slice(line.indexOf(W04.answerWith) + W04.answerWith.length)
  const start = call.indexOf('{')
  for (let end = call.indexOf('}', start); end !== -1; end = call.indexOf('}', end + 1)) {
    try { return JSON.parse(call.slice(start, end + 1)) } catch { /* the object closes later */ }
  }
  assert.fail('no JSON call in ' + json(line))
}

test('W04-SYS-1 W04-1 / W04-2 / W04-3: A\'s worker\'s request is left out after A\'s first turn, then reminded ONCE to A only (A\'s task lane, key A:<seq>, headline 1, answer call with taskId and stepId, admitted by A); B\'s turn reminds nothing; main reminds only its own (an unbound worker\'s, a Session-less task\'s, and one routed to main before its worker was bound to A; headline 3) and never A\'s; A\'s reminder-only turn adds nothing; answered in the worker session → A\'s next work turn adds nothing', OPTIONS, async () => {
  const x = W.fakes.x
  const wA = await worker(W04.task.A, 'a', { stepId: W04.step })
  const wB = await worker(W04.task.B, 'b')
  const wM = await worker(null, 'm')
  const wN = await worker(W04.task.N, 'n')
  const wR = await worker(null, 'r')
  const ids = { A: requestId('a'), M: requestId('m'), N: requestId('n'), R: requestId('r') }
  const offerA = offerEvent(x, E.permission, { worker: wA, approvalId: ids.A })
  x.box.requests.set(wM, [offerEvent(x, E.question, { worker: wM, approvalId: ids.M }).payload])
  x.box.requests.set(wN, [offerEvent(x, E.permission, { worker: wN, approvalId: ids.N }).payload])
  x.box.requests.set(wA, [offerA.payload])

  // A's first turn admits the request's own offer: not reminded after it (D1(a)), and A owns nothing else.
  const aTurns = await turnsOf(W.A)
  x.enqueue(offerA)
  await admittedAll(W.h, W.A, [offerA.eventId], 'A admits the offer')
  await turnsEnded(W.A, aTurns + 1, 'A\'s first turn')
  await sleep(HARNESS.budget.settleMs)
  assert.deepEqual(await reminders(W.A), [], 'A was reminded after the turn that brought the request')
  assert.deepEqual(await reminderRecords(W.A), [], 'a reminder record for A after its first turn')

  // R: an unbound worker's request reaches main through the routed path; the worker is bound to A only afterwards, so
  // the ledger holds R's offer as main's (A's answer guard refuses it expired): R stays main's, never A's.
  const offerR = offerEvent(x, E.permission, { worker: wR, approvalId: ids.R })
  x.box.requests.set(wR, [offerR.payload])
  const mainTurns = await turnsOf(W.main)
  x.enqueue(offerR)
  await admittedAll(W.h, W.main, [offerR.eventId], 'main admits the unbound worker\'s offer')
  await turnsEnded(W.main, mainTurns + 1, 'main\'s turn with R\'s offer')
  await W.h.call('w03Seed', { binding: { taskId: W04.task.A, ...epochOf(W.x), sessionId: wR } })

  // A's next work turn ends with the request still undecided → one reminder on A's lane.
  const resultA = resultEvent(x, { worker: wA, text: marker('result-a') })
  x.enqueue(resultA)
  await admittedAll(W.h, W.A, [resultA.eventId], 'A admits its worker\'s result')
  const reminderA = await reminderOf(W.A, ids.A, 'A\'s next work turn')
  assert.equal(countOf(reminderA.text), 1, 'A\'s headline counts its own request only: ' + json(reminderA.text))
  for (const other of [ids.M, ids.N, ids.R]) assert.equal(reminderA.text.includes(other), false, 'A\'s reminder names ' + other)
  assert.deepEqual(answerCall(reminderA.text, ids.A), { sessionId: wA, approvalId: ids.A, offerId: offerA.payload.offerId, [W04.ids.taskId]: W04.task.A, [W04.ids.stepId]: W04.step })
  const recordsA = await reminderRecords(W.A)
  assert.equal(recordsA.length, 1, 'one reminder record for A: ' + json(recordsA))
  assert.ok(isTaskTarget(recordsA[0].target, W.A), 'A\'s reminder is on A\'s task lane: ' + json(recordsA[0].target))
  assert.equal(recordsA[0].key, reminderA.key, 'the admitted reminder is that record')

  // B ends a work turn: it owns no request → nothing.
  const bTurns = await turnsOf(W.B)
  const resultB = resultEvent(x, { worker: wB })
  x.enqueue(resultB)
  await admittedAll(W.h, W.B, [resultB.eventId], 'B admits its worker\'s result')
  await turnsEnded(W.B, bTurns + 1, 'B\'s work turn')

  // Main ends a work turn: its own requests only (the unbound worker's, the Session-less task's, and R routed to main).
  const ping = messageEvent(x, { worker: null })
  x.enqueue(ping)
  await admittedAll(W.h, W.main, [ping.eventId], 'main admits a connector message')
  const reminderM = await reminderOf(W.main, ids.R, 'main\'s work turn')
  for (const own of [ids.M, ids.N]) assert.ok(reminderM.text.includes(own), 'main lists ' + own + ': ' + json(reminderM.text))
  assert.equal(countOf(reminderM.text), 3, 'main\'s headline counts its own three: ' + json(reminderM.text))
  const mainCall = answerCall(reminderM.text, ids.N)
  assert.equal(W04.ids.taskId in mainCall || W04.ids.stepId in mainCall, false, 'main\'s answer call carries no task ids: ' + json(mainCall))
  for (const r of await reminderRecords(W.main)) assert.notEqual(r.target?.kind, 'task', 'main\'s reminders stay on main\'s lane: ' + json(r.target))

  await sleep(HARNESS.budget.settleMs)
  // A's turns so far: the offer's, the result's, then the reminder's own.
  await turnsEnded(W.A, aTurns + 3, 'A\'s reminder-only turn')
  await sleep(HARNESS.budget.settleMs)
  for (const s of [W.main, W.B]) {
    assert.equal((await reminders(s)).some((r) => r.text.includes(ids.A)), false, s + ' was reminded of A\'s request')
    assert.equal(json(await reminderRecords(s)).includes(ids.A), false, s + ' holds a reminder record naming A\'s request')
  }
  assert.deepEqual(await reminders(W.B), [], 'B was reminded')
  assert.deepEqual(await reminderRecords(W.B), [], 'a reminder record for B')
  assert.equal((await reminders(W.A)).length, 1, 'W04-3: A\'s reminder-only turn reminded again')
  assert.equal((await reminderRecords(W.A)).length, 1, 'W04-3: another reminder record for A')

  // W04-2: answered in the worker session; A's next work turn ends → nothing new.
  x.box.requests.set(wA, [])
  const before2 = await turnsOf(W.A)
  const resultA2 = resultEvent(x, { worker: wA })
  x.enqueue(resultA2)
  await admittedAll(W.h, W.A, [resultA2.eventId], 'A admits its worker\'s next result')
  await turnsEnded(W.A, before2 + 1, 'A\'s work turn after the answer')
  await sleep(HARNESS.budget.settleMs)
  assert.equal((await reminders(W.A)).length, 1, 'W04-2: A was reminded of an answered request')
  assert.equal((await reminderRecords(W.A)).length, 1, 'W04-2: a new reminder record for A')
})