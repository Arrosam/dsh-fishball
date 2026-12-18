// The delivery of the owner's Reopen instruction (F, NTW, PW; Task Board v4 §5.2): held while paused or busy, retired
// when its task closes or a session runs or waits on it first, delivered at once (not delayed by the wake gap), then
// re-sent after every completed turn (not a failed one) while its unit awaits Fishball (in_progress with no running,
// waiting or unknown session); and owner instructions merged into a settled stop.
import assert from 'node:assert/strict'
import { assertWakeView, inProgressUnattached, row, sessionOf, setWorker, worker } from './system/cases.mjs'
import { FIXTURE, NTW, OWNER, ROUTE, SEND_BACK, SESSION_STATE, STATUS, TARGET, TOOL, TURN_END, BOARD_WAKE, WAKE_ENTRY, OLD_GAP_MS, WATCH_WAKE } from './system/constants.mjs'
import { assertOneReopenWake, bodyOf, closedTask, drop, dropAnswer, reopen, reopenBodyOf, reopenWakes } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-owner-action-delivery')
const INSTRUCTION = Object.freeze({ instruction: 'Check the fixture report and tell me what changed.' })
const QUOTED = JSON.stringify(INSTRUCTION.instruction)
async function issueReopen(tb, id) {
  const r = await reopen(tb, await reopenBodyOf(tb, id, INSTRUCTION))
  assert.deepEqual([r.status, r.json?.task?.status], [ROUTE.status.ok, STATUS.inProgress], r.text)
}
/** PW R1 c (v4): the wake carries the in_progress entry and the owner's instruction JSON-quoted. */
const assertInstruction = (notice) => assert.ok(String(notice?.text).includes(QUOTED) && WAKE_ENTRY.has(notice.text, STATUS.inProgress), 'instruction and in_progress entry: ' + notice?.text)
/** `count` wakes naming `id` since `mark`, each with its own dedupe key. */
async function wakesWithKeys(tb, id, mark, count) {
  const found = await tb.wakesOf(id, mark)
  assert.equal(found.length, count, json(found.map((n) => n.text)))
  assert.equal(new Set(found.map((n) => n.dedupeKey)).size, count, 'a new dedupe key per wake')
  return found
}

row(world, 'TB-OWNER-DELIVERY-01', 'spent cycle', '(updated, PW R1 c, R3, R5 c; v4) a Reopen right after an unrelated wake is delivered at once (the gap does not delay it) and the reopened in_progress task is due; the next completed stop re-sends the instruction with a new key ("' + WATCH_WAKE.ownerRepeat(1) + '…"); an idle session attached keeps it standing (repeat 2); once that session has run, the next stop wakes the task with its in_progress entry and a session line, no longer the instruction', async (tb) => {
  const active = await inProgressUnattached(tb, 'unrelated reminder')
  const closed = await closedTask(tb, 'explicit instruction', STATUS.done)
  const initial = await tb.noticeMark()
  await tb.ownerTurn()
  const [spent] = await tb.wakesOf(active, initial)
  assert.ok(spent, 'regular reminder spent this idle opportunity')
  const mark = await tb.noticeMark()
  const issuedAt = Date.now()
  await issueReopen(tb, closed)
  await tb.quiet()
  const [notice] = await wakesWithKeys(tb, closed, mark, 1)
  assertInstruction(notice)
  assert.ok(notice.at - issuedAt < OLD_GAP_MS, 'delivered at once, no manager turn in between: ' + (notice.at - issuedAt) + ' ms')
  await assertWakeView(tb, closed, STATUS.inProgress, NTW.wakeState.due)
  await tb.ok(TOOL.update, { id: active, status: STATUS.done })
  assert.ok((await tb.boardInput()).keys.includes(notice.dedupeKey))
  const repeated = (await wakesWithKeys(tb, closed, mark, 2))[1]
  assertInstruction(repeated)
  // The wake prompt optimization: an owner instruction's repeat carries its count; the first delivery is no repeat,
  // so its second wake is "repeat 1".
  assert.ok(repeated.text.includes(BOARD_WAKE.repeat(1)) && repeated.text.includes(WATCH_WAKE.ownerRepeat(1)), 'the repeat count: ' + repeated.text)
  const s = await worker(tb)
  await tb.attach(closed, s, TARGET.a.targetId)
  const admitted = await tb.boardInput()
  assert.ok(admitted.keys.includes(repeated.dedupeKey) && admitted.text.includes(WATCH_WAKE.ownerRepeat(1)))
  const stood = (await wakesWithKeys(tb, closed, mark, 3))[2]
  assert.ok(stood.text.includes(QUOTED) && stood.text.includes(WATCH_WAKE.ownerRepeat(2)), 'an idle attach does not end the instruction: ' + stood.text)
  const second = await tb.boardInput()
  assert.ok(second.keys.includes(stood.dedupeKey) && second.text.includes(QUOTED) && second.text.includes(WATCH_WAKE.ownerRepeat(2)))
  await setWorker(tb, s, { running: true })
  await tb.taskWhen(closed, (t) => sessionOf(t, s)?.state === SESSION_STATE.running, 'the session runs')
  await setWorker(tb, s, { running: false })
  await tb.taskWhen(closed, (t) => sessionOf(t, s)?.state === SESSION_STATE.idle, 'the session is idle again')
  await tb.quiet()
  const left = await tb.noticeMark()
  await tb.ownerTurn()
  const text = String((await wakesWithKeys(tb, closed, left, 1))[0].text)
  assert.ok(WAKE_ENTRY.attached(text) && !text.includes(QUOTED), 'R5 c: the attended in_progress entry only: ' + text)
})
// R3 (review P2 "Wake content outlives its cause"): an instruction queued while busy whose cause ended (v4: a session runs
// on its task) is never sent.
row(world, 'R3-P2-cause', 'queued while busy', 'two Reopens issued during a running turn, a running session then attached to one of the reopened tasks in the same turn: nothing interrupts the turn; once idle the other instruction is delivered once and no notice carries the resolved one', async (tb) => {
  const [queued, resolved] = [await closedTask(tb, 'queued instruction', STATUS.dropped), await closedTask(tb, 'resolved instruction', STATUS.dropped)]
  const mark = await tb.noticeMark()
  await tb.whileTurnHeld(async () => {
    for (const id of [queued, resolved]) await issueReopen(tb, id)
    const s = await worker(tb, { running: true })
    await tb.attach(resolved, s, TARGET.a.targetId)
    await tb.taskWhen(resolved, (t) => sessionOf(t, s)?.state === SESSION_STATE.running, 'a session runs on it')
    assert.deepEqual(await tb.wakesOf(queued, mark), [], 'nothing interrupts the turn')
  })
  await tb.quiet()
  assertInstruction((await wakesWithKeys(tb, queued, mark, 1))[0])
  assert.deepEqual((await tb.noticesOf(resolved, mark)).filter((n) => String(n.text).includes(QUOTED)).map((n) => n.text), [], 'no obsolete instruction')
})
row(world, 'TB-OWNER-DELIVERY-03', 'failed coordinator turn', '(updated, PW R4; wake idle trigger) the board turn the Reopen wake started fails (error): no stop, so no further wake even once Fishball is idle; the next completed owner turn re-sends the instruction', async (tb) => {
  const closed = await closedTask(tb, 'explicit instruction after failure', STATUS.done)
  await tb.quiet()
  // Harness: a wake an earlier row left accepted with no manager turn after it (the fake core starts none) keeps the board
  // waiting for a turn end (87126df8); one owner turn first, so this row's Reopen is a first delivery to an idle Fishball.
  await tb.ownerTurn()
  const manager = { sessionId: tb.manager }
  const stops = (await tb.call('turnEnds', manager)).length
  const mark = await tb.noticeMark()
  await tb.call('failNextTurn', { ...manager, code: TURN_END.failure })
  await tb.call('coreBudget', { turns: 1 })
  await issueReopen(tb, closed)
  await tb.wakesUntil(closed, mark, 1)
  await tb.quiet()
  assert.deepEqual((await tb.call('turnEnds', manager)).slice(stops).map((stop) => stop.kind), [TURN_END.error], 'precondition: the turn failed; notices ' + json((await tb.notices(mark)).map((n) => [n.pluginId, n.wake, n.startedTurn, n.receipt, String(n.text).slice(0, 60)])))
  await tb.quiet()
  assert.ok((await wakesWithKeys(tb, closed, mark, 1))[0].startedTurn, 'only the delivery that started the failed turn')
  await tb.ownerTurn()
  assertInstruction((await wakesWithKeys(tb, closed, mark, 2))[1])
})

row(world, 'TBO-ST-12', 'paused, then Resume', 'after an owner Stop the reopen wakes of two reopened tasks are held (nothing naming them wakes); one is dropped by the owner before Resume: Resume releases exactly one wake carrying the other\'s instruction, the dropped task gets exactly one wake:true owner-drop notice (its old reopen instruction wake is retired), and neither Resume nor a later stop produces another wake for it', async (tb) => {
  const [id, retired] = [await closedTask(tb, 'reopen paused', STATUS.done), await closedTask(tb, 'reopen retired', STATUS.done)]
  const retiredTitle = (await tb.task(retired)).title
  const retiredInstruction = OWNER.instruction('retired')
  await tb.quiet()
  await tb.ownerStop()
  assert.ok((await tb.read()).paused, 'precondition: paused')
  const mark = await tb.noticeMark()
  const instruction = OWNER.instruction('paused')
  for (const [task, extra] of [[id, { instruction }], [retired, { instruction: retiredInstruction }]]) assert.equal((await reopen(tb, await reopenBodyOf(tb, task, extra))).status, ROUTE.status.ok)
  for (const task of [id, retired]) assert.deepEqual(await reopenWakes(tb, task, mark), [], 'no wake while paused')
  dropAnswer(await drop(tb, await bodyOf(tb, retired)), retired)
  assert.equal((await tb.post(ROUTE.settings, { resume: true })).status, ROUTE.status.ok)
  await assertOneReopenWake(tb, id, mark, instruction)
  await tb.ownerTurn()
  const retiredWakes = await tb.wakesOf(retired, mark)
  assert.equal(retiredWakes.length, 1, 'exactly one wake for the dropped task: the owner Drop notice: ' + json(retiredWakes.map((n) => [n.wake, n.text])))
  const dropText = String(retiredWakes[0].text)
  assert.ok(dropText.includes('Task board: the owner dropped task ' + retired + ' ' + JSON.stringify(retiredTitle)), 'the owner Drop notice is OWNER_TEXT.dropNotice: ' + dropText)
  assert.ok(!dropText.includes(JSON.stringify(retiredInstruction)), 'the old reopen instruction wake was retired with the close: ' + dropText)
  assert.ok(!dropText.includes('reopened'), 'no reopen wake remains for the dropped task: ' + dropText)
  assert.ok(!String(retiredWakes[0].dedupeKey ?? '').startsWith('owner:review:'), 'the surviving wake is not a completion fact')
})
// R6 (the user, 2026-11-30): delivery does not depend on fishballInstance.ui.asks.
row(world, 'TBO-ST-12', 'ui.asks', 'idle, not paused, with ui.asks listing an open card (an older core): exactly one reopen wake carrying the instruction is issued at once (with no ui.asks: every other reopen row)', async (tb) => {
  const id = await closedTask(tb, 'reopen card', STATUS.dropped)
  await tb.quiet()
  await tb.call('coreCards', { cards: [FIXTURE.questionCard(tb.manager)], offered: true })
  const mark = await tb.noticeMark()
  const instruction = OWNER.instruction('card')
  assert.equal((await reopen(tb, await bodyOf(tb, id, { instruction }))).status, ROUTE.status.ok)
  await assertOneReopenWake(tb, id, mark, instruction)
})
// Owner instructions merged into a settled stop (PW), seen in the notices and the manager's model requests.
const FLOW = Object.freeze({
  review: Object.freeze({ whatToReview: 'Check the synthetic reconciliation', howToVerify: 'Compare the current and prior reports' }),
  feedback: 'Please redo reconciliation without the archived entry',
  unblockReason: 'Wait for the fixture prerequisite to finish',
})
const managerRequests = (tb) => tb.call('requests', { sessionId: tb.manager })

/** Exactly one wake since `mark` (after quiet), naming each of `ids` and carrying each of `evidence`. */
async function assertBatch(tb, mark, ids, evidence = []) {
  await tb.quiet()
  const wakes = await tb.wakes(mark)
  const input = await tb.boardInput()
  assert.ok(wakes.some((n) => input.keys.includes(n.dedupeKey)), 'the input admits the new wake')
  for (const id of ids) assert.equal(WAKE_ENTRY.ofTask(input.text, id).length, 1, 'one entry for ' + id + ': ' + input.text)
  for (const part of evidence) assert.ok(input.text.includes(part), 'the merged wake has ' + part)
  return input
}
row(world, 'TBPICK-NUDGE-ST', 'busy → settled', '(updated, PW; v4: no passive todo; wake-unified) while Fishball is busy a new quiet task (blocked on a pending time hook) edited by title, send-back feedback and a dependency unlock wake nothing; after the busy turn the owner\'s feedback (a first delivery) goes at once and supersedes that turn\'s stop; the next completed stop wakes once for the unlock (with the standing sent-back task); a Reopen then wakes once; the next completed stop wakes once more for all standing conditions (the sent-back and reopened in_progress tasks with the owner\'s words, the unlocked block with its own entry) while the quiet task never wakes and the prompt lists the unlocked block\'s dependency on the reopened task', async (tb) => {
  const reviewing = await inProgressUnattached(tb, 'merge review')
  await tb.ok(TOOL.update, { id: reviewing, status: STATUS.awaitingReview, review: FLOW.review })
  const reviewId = (await tb.task(reviewing)).review.id
  const [prerequisite, waiting] = [await inProgressUnattached(tb, 'merge prerequisite'), await inProgressUnattached(tb, 'merge blocked')]
  await tb.ok(TOOL.update, { id: waiting, status: STATUS.blocked, block: { reason: FLOW.unblockReason, hook: { kind: 'dependency', taskId: prerequisite } } })
  await tb.quiet()
  const mark = await tb.noticeMark()
  let quiet
  const title = FIXTURE.title('edited quiet task')
  await tb.whileTurnHeld(async () => {
    quiet = await tb.addBlocked(FIXTURE.title('merge quiet task'))
    await tb.ok(TOOL.update, { id: quiet, title })
    const sent = await tb.post(SEND_BACK.route, { taskId: reviewing, reviewId, feedback: FLOW.feedback })
    assert.deepEqual([sent.status, sent.json?.task?.status], [ROUTE.status.ok, STATUS.inProgress], sent.text)
    await tb.ok(TOOL.update, { id: prerequisite, status: STATUS.done })
    await tb.taskWhen(waiting, (t) => t.status === STATUS.blocked && t.block?.unlockedAt, 'the dependency unlocks in place')
    assert.deepEqual(await tb.wakes(mark), [], 'events accumulate without waking a busy manager')
  })
  // Both conditions ride one input as soon as the manager is idle.
  await assertBatch(tb, mark, [reviewing, waiting], [FLOW.feedback])
  const fed = await tb.noticeMark()
  await tb.ownerTurn()
  await assertBatch(tb, fed, [reviewing, waiting], [FLOW.feedback])
  const delivered = await tb.noticeMark()
  await issueReopen(tb, prerequisite)
  await assertBatch(tb, delivered, [prerequisite])
  const repeated = await tb.noticeMark()
  const from = (await managerRequests(tb)).length
  await tb.ownerTurn()
  // PW R1 b c, R2: every standing condition wakes again after a completed stop; the quiet blocked task never does.
  const again = await assertBatch(tb, repeated, [reviewing, waiting, prerequisite], [FLOW.feedback, QUOTED])
  assert.ok(WAKE_ENTRY.has(again.text, STATUS.blocked), 'the unlocked block with its own entry: ' + again.text)
  assert.deepEqual((await tb.wakes(mark)).filter((n) => n.text.includes(quiet)), [], 'the quiet task never wakes')
  // v4 §5.1: the live context lists dependency blocks (no todo list); each line names the waiting task and its dependency.
  const requests = (await managerRequests(tb)).slice(from)
  const lines = requests.length ? [requests.at(-1).system, requests.at(-1).texts].join('\n').split('\n') : []
  for (const parts of [[waiting, prerequisite]]) assert.ok(lines.some((l) => parts.every((p) => l.includes(p))), 'the prompt lists the dependency of ' + parts[0] + ': ' + lines.filter((l) => l.includes(parts[0])).join(' | '))
  const task = await tb.task(waiting)
  assert.ok(task.status === STATUS.blocked && task.block?.unlockedAt, 'reopened dependency does not re-lock a consumed hook')
})
