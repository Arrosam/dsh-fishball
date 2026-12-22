/**
 * PS1-WORKER, a manager's stop at core's wake lane (contracts TaskStanding.stopped, 2026-12-22). Written from the lead's
 * requirement only (black box):
 * - while the board's taskStanding answers {stopped: true}, the task's wake lane is held for every record, the connector
 *   events of its workers and the undecided-request reminder included: nothing queued starts a turn there;
 * - the owner's direct input in that Session is still accepted;
 * - once stopped clears, the held records are delivered, each once. (The standing table, a non-boolean included, is
 *   ./p2-recipients-project.test.mjs PS1W-STOP-DT-01.)
 *
 * Level: system (./ps1-worker/fixture.mjs): task Sessions A (stopped) and B (control), a fake target X, the board
 * stand-in. Observation: core's queue file, each Session's admitted items and turns. The clearing is followed by a queue
 * write on the lane, as the board's resume makes one. Techniques: state transition (running -> stopped -> owner input ->
 * cleared), EP (record kinds: permission, question, result, message, reminder; owner input).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import {
  HARNESS, admitted, admittedAll, bootPs1w, connect, createTaskSession, epochOf, isTaskTarget, json, marker, messageEvent, nameOf, observed,
  offerEvent, recordedWhere, recordsOf, requestId, resultEvent, turnsEnded, waitTools, workerId, workerTarget,
} from './ps1-worker/fixture.mjs'

const TASK = Object.freeze({ A: 't_ps1w_stop_A', B: 't_ps1w_stop_B' })
const E = K1.EVENT_TYPE
const OPTIONS = Object.freeze({ timeout: 300_000 })
const W = {}
before(async () => {
  W.h = await bootPs1w()
  W.main = (await W.h.call('ensure')).id
  assert.deepEqual(await W.h.call('ps1wPortRegister', {}), { ok: true }, 'harness: the stand-in is the only port')
  await W.h.call('w03WatchStart')
  for (const taskId of Object.values(TASK)) await W.h.call('ps1wTask', { taskId })
  W.A = await createTaskSession(W.h, TASK.A)
  W.B = await createTaskSession(W.h, TASK.B)
  W.fake = await workerTarget('fbtest-ps1w-stop-x')
  W.x = await connect(W.h, W.fake)
})
after(async () => {
  await W.h?.stop()
  await W.fake?.stop().catch(() => {})
})

async function worker(taskId, label) {
  const sessionId = workerId(label)
  W.fake.box.workers.add(sessionId)
  await W.h.call('ps1wSeed', { binding: { taskId, ...epochOf(W.x), stepId: null, sessionId } })
  return sessionId
}
const settle = () => sleep(HARNESS.budget.settleMs)
const started = async (sessionId) => (await W.h.call('ps1wTurns', { sessionId })).started
const remindersOf = async (sessionId) => (await W.h.call('w03Deliveries', { sessionId })).deliveries.flatMap((d) => d.all.filter((i) => i.origin === WAKE_ORIGIN.pendingRequest))
const onA = (target) => isTaskTarget(target, W.A)

test('PS1W-STOP-SYS-01 a stopped task: its workers\' permission, question, result and message are kept on its lane and start no turn; the owner\'s direct input there runs, and its turn end hands over neither them nor a reminder; B still receives its own; cleared, every held record is delivered exactly once', OPTIONS, async () => {
  const wA = await worker(TASK.A, 'a')
  const wB = await worker(TASK.B, 'b')
  // An undecided request A was handed before the stop: what a reminder at A's turn end would name.
  const open = offerEvent(W.fake, E.permission, { worker: wA, approvalId: requestId('stop-open') })
  const before = await started(W.A)
  W.fake.enqueue(open)
  await admittedAll(W.h, W.A, [open.eventId], 'before the stop')
  await turnsEnded(W.h, W.A, before + 1, 'A\'s offer turn')
  W.fake.box.requests.set(wA, [open.payload])
  await W.h.call('ps1wTask', { taskId: TASK.A, stopped: true })
  try {
    const turns = await started(W.A)
    const reminded = (await remindersOf(W.A)).length
    const held = [
      offerEvent(W.fake, E.permission, { worker: wA, approvalId: requestId('stop-p') }), offerEvent(W.fake, E.question, { worker: wA, approvalId: requestId('stop-q') }),
      resultEvent(W.fake, { worker: wA }), messageEvent(W.fake, { worker: wA }),
    ]
    const control = messageEvent(W.fake, { worker: wB })
    W.fake.enqueue(...held, control)
    for (const event of held) await recordedWhere(W.h, event.eventId, onA, 'stopped: ' + event.type)
    await admittedAll(W.h, W.B, [control.eventId], 'B is not stopped')
    await settle()
    const heldNow = async (where) => {
      for (const event of held) for (const s of [W.A, W.B, W.main]) assert.deepEqual(await admitted(W.h, s, event.eventId), [], where + ': ' + event.type + ' admitted by ' + s)
      assert.equal((await remindersOf(W.A)).length, reminded, where + ': no reminder')
    }
    await heldNow('stopped')
    assert.equal(await started(W.A), turns, 'nothing queued started a turn')
    // The owner types in A's Session.
    const text = marker('stop-owner')
    const requests = await W.h.call('turn', { sessionId: W.A, text })
    assert.ok(requests.length > 0, 'the owner\'s input reached A\'s model')
    assert.ok(json(await W.h.call('w03Texts', { sessionId: W.A })).includes(text), 'the owner\'s input is in A\'s log')
    await settle()
    await heldNow('after the owner\'s turn')
    assert.equal(await started(W.A), turns + 1, 'only the owner\'s turn ran')
    // The manager resumes: the stop clears and a record is written on the lane.
    await W.h.call('ps1wTask', { taskId: TASK.A, stopped: false })
    const resumed = messageEvent(W.fake, { worker: wA })
    W.fake.enqueue(resumed)
    await admittedAll(W.h, W.A, [...held, resumed].map((event) => event.eventId), 'cleared')
    await settle()
    for (const event of [...held, resumed]) {
      assert.equal((await admitted(W.h, W.A, event.eventId)).length, 1, event.type + ' delivered exactly once')
      for (const r of await recordsOf(W.h, event.eventId)) assert.ok(onA(r.target), 'only ever on A\'s lane: ' + json(r.target))
    }
  } finally {
    W.fake.box.requests.delete(wA)
    await W.h.call('ps1wTask', { taskId: TASK.A, stopped: false })
  }
})

test('RV-C4-DT the stopped Task\'s own calls on its worker: session_message and session_redirect are refused TASK_STOPPED, nothing sent; session_read, session_stop and session_release are sent; after the resume all five are', OPTIONS, async () => {
  const names = [K1.TOOL.sessionMessage, K1.TOOL.sessionRedirect, K1.TOOL.sessionRead, K1.TOOL.sessionStop, K1.TOOL.sessionRelease]
  await waitTools(W.h, W.A, names.map((raw) => nameOf(W.x, raw)), 'A\'s tools')
  try {
    for (const stopped of [true, false]) {
      await W.h.call('ps1wTask', { taskId: TASK.A, stopped })
      for (const raw of names) {
        const sessionId = await worker(TASK.A, 'c4')
        const args = { sessionId, ...([K1.TOOL.sessionMessage, K1.TOOL.sessionRedirect].includes(raw) ? { message: 'fbtest stopped', attachments: [] } : raw === K1.TOOL.sessionRead ? { maxMessages: 5, maxBytes: 4096 } : {}) }
        const { result, calls } = await observed([W.fake], () => W.h.call('call', { sessionId: W.A, name: nameOf(W.x, raw), via: 'definition', args: { ...args, taskId: TASK.A } }))
        const refused = stopped && names.indexOf(raw) < 2
        assert.equal(result.value?.ok, !refused, raw + ' stopped ' + stopped + ': ' + json(result.value))
        if (refused) assert.equal(result.value.code, 'TASK_STOPPED', raw)
        assert.deepEqual(calls.filter((c) => c.name === raw).map((c) => c.args), refused ? [] : [args], raw + ' stopped ' + stopped)
      }
    }
  } finally { await W.h.call('ps1wTask', { taskId: TASK.A, stopped: false }) }
})
