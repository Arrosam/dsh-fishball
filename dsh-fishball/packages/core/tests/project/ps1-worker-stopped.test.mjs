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
import { until } from 'fishball-test-helpers/wait'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { answerRoute, closeDeckRoute, taskAsk } from '../c06/fixture.mjs'
import {
  HARNESS, admitted, admittedAll, PS1W_WORLD as PS, bootPs1w, connect, createTaskSession, epochOf, isTaskTarget, json, marker, messageEvent, nameOf, observed,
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

// ------------------------------------------------------------------------ RV-S6: the owner's own Stop (the owner, 2026-12-22)
// Only the owner lets a task they stopped go on. | input while stopped | turn | core calls ownerContinued | :
// worker event, board fact, schedule | none | no; the owner's message | its own | no (the board sees it admitted);
// the owner sends the answers of that task's cards | after it | once.

const continued = async () => (await W.h.call('ps1wLog', { method: PS.method.ownerContinued })).map((e) => e.args)
/** Nothing of `events` was admitted by A and no turn started since `turns`. */
async function stillHeld(events, turns, where) {
  for (const event of events) assert.deepEqual(await admitted(W.h, W.A, event.eventId), [], where + ': ' + event.type)
  assert.equal(await started(W.A), turns, where + ': no new turn')
}

test('RV-S6-ST the owner sends the answers of a stopped task\'s cards: a first answer kept in an open round lifts nothing; sending the round calls ownerContinued once, then the answers and what was held follow, each once', OPTIONS, async () => {
  const wA = await worker(TASK.A, 's6')
  const cards = []
  for (const id of ['one', 'two']) {
    const text = marker('s6-' + id)
    cards.push({ id, text, cardId: await taskAsk(W.h, W.A, TASK.A, [{ id, question: text, options: [{ label: 'Yes' }, { label: 'No' }] }]) })
  }
  await W.h.call('ps1wTask', { taskId: TASK.A, stopped: true })
  await W.h.call('ps1wClearLog')
  try {
    const turns = await started(W.A)
    const held = [offerEvent(W.fake, E.permission, { worker: wA, approvalId: requestId('s6') }), resultEvent(W.fake, { worker: wA })]
    W.fake.enqueue(...held)
    for (const event of held) await recordedWhere(W.h, event.eventId, onA, 'stopped')
    const answerTo = (card, close) => answerRoute(W.h, { sessionId: W.A, cardId: card.cardId, answers: [{ id: card.id, selected: ['Yes'] }], close })
    const first = await answerTo(cards[0], false)
    assert.equal(first.json?.closed, false, 'harness: the round stays open: ' + json(first.json))
    await settle()
    assert.deepEqual(await continued(), [], 'an answer kept in the open round is not sent yet')
    await stillHeld(held, turns, 'round open')
    const second = await answerTo(cards[1], false)
    assert.equal(second.status, 200, json(second.json))
    if (second.json.closed !== true) assert.equal((await closeDeckRoute(W.h, W.A, second.deckId)).status, 200)
    await admittedAll(W.h, W.A, held.map((event) => event.eventId), 'after the owner sent the answers')
    assert.deepEqual(await continued(), [{ taskId: TASK.A, sessionId: W.A }], 'ownerContinued once')
    await settle()
    const texts = json(await W.h.call('w03Texts', { sessionId: W.A }))
    for (const card of cards) assert.ok(texts.includes(card.text), 'the answer to ' + card.id + ' is delivered')
    for (const event of held) assert.equal((await admitted(W.h, W.A, event.eventId)).length, 1, event.type + ' once')
  } finally { await W.h.call('ps1wTask', { taskId: TASK.A, stopped: false }) }
})

test('RV-S6-DT what never lets a stopped task go on: its worker\'s events, and a change of the board\'s view start nothing and never call ownerContinued; neither does the owner\'s own message (it runs its turn, the board lifts the stop itself)', OPTIONS, async () => {
  const wA = await worker(TASK.A, 's6d')
  await W.h.call('ps1wTask', { taskId: TASK.A, stopped: true })
  await W.h.call('ps1wClearLog')
  try {
    const turns = await started(W.A)
    const held = [messageEvent(W.fake, { worker: wA }), resultEvent(W.fake, { worker: wA })]
    W.fake.enqueue(...held)
    for (const event of held) await recordedWhere(W.h, event.eventId, onA, 'stopped')
    await W.h.call('ps1wChanged')
    await settle()
    await stillHeld(held, turns, 'stopped')
    assert.deepEqual(await continued(), [])
    const text = marker('s6-owner')
    assert.ok((await W.h.call('turn', { sessionId: W.A, text })).length > 0, 'the owner\'s message runs')
    await settle()
    assert.deepEqual(await continued(), [], 'the owner\'s message is the board\'s to see')
    await stillHeld(held, turns + 1, 'after the owner\'s own turn, the board not having lifted it')
    // The board lifts it once it saw the message admitted.
    await W.h.call('ps1wTask', { taskId: TASK.A, stopped: false })
    await W.h.call('ps1wChanged')
    await admittedAll(W.h, W.A, held.map((event) => event.eventId), 'lifted')
  } finally { await W.h.call('ps1wTask', { taskId: TASK.A, stopped: false }) }
})

test('RV-S6-ST the time between the owner\'s Stop of a running turn and the board\'s latch: an event queued during that turn and one arriving just after the Stop start nothing; once latched they stay held; lifted, each is delivered once', OPTIONS, async () => {
  const wA = await worker(TASK.A, 's6g')
  await W.h.call('startTurn', { sessionId: W.A, holdAt: 1, text: marker('s6-running') })
  assert.ok(await until(() => W.h.call('held', { sessionId: W.A }), HARNESS.budget.routeMs, HARNESS.budget.pollMs), 'harness: A runs a turn')
  const turns = await started(W.A)
  const during = messageEvent(W.fake, { worker: wA })
  const after = messageEvent(W.fake, { worker: wA })
  try {
    W.fake.enqueue(during)
    await recordedWhere(W.h, during.eventId, onA, 'during the turn')
    await W.h.call('ps1wOwnerStop', { sessionId: W.A, taskId: TASK.A, latchAfterMs: 500 })
    W.fake.enqueue(after)
    await recordedWhere(W.h, after.eventId, onA, 'just after the Stop')
    await settle()
    await stillHeld([during, after], turns, 'stopped by the owner')
  } finally {
    await W.h.call('ps1wTask', { taskId: TASK.A, stopped: false })
    await W.h.call('ps1wChanged')
  }
  await admittedAll(W.h, W.A, [during.eventId, after.eventId], 'lifted')
  await settle()
  for (const event of [during, after]) assert.equal((await admitted(W.h, W.A, event.eventId)).length, 1, 'once')
})
