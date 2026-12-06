// The delivery of the owner's Reopen instruction (F; NTW; PW: the owner's persistent-wake decision of 2026-12-05): held
// while paused or busy and issued once when Fishball may be told, retired when its task closes or leaves todo first,
// delivered at once (not delayed by the wake gap), then re-sent after every completed Fishball turn while the task stays
// todo (R1 c, R2, R5 c). A turn that ends otherwise than completed is no stop (R4). The route is owner-reopen.test.mjs.
import assert from 'node:assert/strict'
import { assertWakeView, inProgressUnattached, row, worker } from './system/cases.mjs'
import { FIXTURE, NTW, OWNER, PROJECT, ROUTE, SEND_BACK, STATUS, TARGET, TOOL, TURN_END, WAKE_GAP_MS, WAKE_TEXT } from './system/constants.mjs'
import { assertOneReopenWake, bodyOf, closedTask, drop, dropAnswer, reopen, reopenBodyOf, reopenWakes } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-owner-action-delivery')
/** Test data: the owner's instruction of these rows. */
const INSTRUCTION = Object.freeze({ instruction: 'Check the fixture report and tell me what changed.' })

async function issueReopen(tb, id) {
  const response = await reopen(tb, await reopenBodyOf(tb, id, INSTRUCTION))
  assert.equal(response.status, ROUTE.status.ok, response.text)
  assert.equal(response.json.task.status, STATUS.todo)
}
/** C §3.1 Reopen, PW R1 c: the wake re-sends the todo entry and the owner's instruction JSON-quoted. */
function assertInstruction(notice) {
  const text = String(notice?.text)
  assert.ok(text.includes(JSON.stringify(INSTRUCTION.instruction)) && text.includes(WAKE_TEXT.todo), 'the owner instruction and the todo entry: ' + text)
}
/** Asserts `count` wakes naming `id` since `mark`, each with its own dedupe key; answers them. */
async function wakesWithKeys(tb, id, mark, count) {
  const found = await tb.wakesOf(id, mark)
  assert.equal(found.length, count, json(found.map((n) => n.text)))
  assert.equal(new Set(found.map((n) => n.dedupeKey)).size, count, 'a new dedupe key per wake')
  return found
}

row(world, 'TB-OWNER-DELIVERY-01', 'spent cycle', '(updated, PW R1 c, R3, R5 c) a Reopen right after an unrelated wake is delivered at once (the gap does not delay it) and the todo task is due; the next completed stop re-sends the instruction with a new key; once attached (in_progress, idle session) the next stop wakes it with the in_progress entry, no longer the instruction', async (tb) => {
  const active = await inProgressUnattached(tb, 'unrelated reminder')
  const closed = await closedTask(tb, 'explicit instruction', STATUS.done)
  const initial = await tb.noticeMark()
  await tb.ownerTurn()
  const [spent] = await tb.wakesOf(active, initial)
  assert.ok(spent, 'regular reminder spent this idle opportunity')
  const mark = await tb.noticeMark()
  await issueReopen(tb, closed)
  await tb.quiet()
  const [notice] = await wakesWithKeys(tb, closed, mark, 1)
  assertInstruction(notice)
  assert.ok(notice.at - spent.at < WAKE_GAP_MS, 'delivered inside the gap of the previous wake')
  await assertWakeView(tb, closed, STATUS.todo, NTW.wakeState.due)
  await tb.ok(TOOL.update, { id: active, status: STATUS.done })
  await tb.ownerTurn()
  assertInstruction((await wakesWithKeys(tb, closed, mark, 2))[1])
  await tb.attach(closed, await worker(tb), TARGET.a.targetId)
  const left = await tb.noticeMark()
  await tb.ownerTurn()
  const [after] = await wakesWithKeys(tb, closed, left, 1)
  const text = String(after.text)
  assert.ok(text.includes(WAKE_TEXT.inProgress) && !text.includes(WAKE_TEXT.todo) && !text.includes(JSON.stringify(INSTRUCTION.instruction)), 'R5 c: the task left todo; the in_progress entry only: ' + text)
})

// R3 (review fishball-taskboard-v2 P2 "Wake content outlives its cause", relayed by the lead 2026-12-06; C §5: the
// owner's instruction stands until the task leaves todo): an instruction queued while Fishball is busy is delivered once
// when idle, unless its task was attached (todo → in_progress) meanwhile: then it was resolved before its first handoff.
row(world, 'R3-P2-cause', 'queued while busy', 'two Reopens issued during a running turn, a session then attached to one of the reopened tasks in the same turn (in_progress): nothing interrupts the turn; once idle the other instruction is delivered once and no notice carries the resolved one', async (tb) => {
  const [queued, resolved] = [await closedTask(tb, 'queued instruction', STATUS.dropped), await closedTask(tb, 'resolved instruction', STATUS.dropped)]
  const mark = await tb.noticeMark()
  await tb.whileTurnHeld(async () => {
    for (const id of [queued, resolved]) await issueReopen(tb, id)
    await tb.attach(resolved, await worker(tb), TARGET.a.targetId)
    assert.equal((await tb.task(resolved)).status, STATUS.inProgress, 'precondition: the attach left todo')
    assert.deepEqual(await tb.wakesOf(queued, mark), [], 'the instruction must not interrupt a running turn')
  })
  await tb.quiet()
  assertInstruction((await wakesWithKeys(tb, queued, mark, 1))[0])
  const stale = (await tb.noticesOf(resolved, mark)).filter((n) => String(n.text).includes(JSON.stringify(INSTRUCTION.instruction)))
  assert.deepEqual(stale.map((n) => n.text), [], 'no obsolete instruction')
})

row(world, 'TB-OWNER-DELIVERY-03', 'failed coordinator turn', '(updated, PW R4) the board turn the Reopen wake started fails (error): no stop, so no further wake even after the gap; the next completed owner turn re-sends the instruction', async (tb) => {
  const closed = await closedTask(tb, 'explicit instruction after failure', STATUS.done)
  await tb.quiet()
  const manager = { sessionId: tb.manager }
  const stops = (await tb.call('turnEnds', manager)).length
  const mark = await tb.noticeMark()
  await tb.call('failNextTurn', { ...manager, code: TURN_END.failure })
  await tb.call('coreBudget', { turns: 1 })
  await issueReopen(tb, closed)
  await tb.wakesUntil(closed, mark, 1)
  await tb.quiet()
  assert.deepEqual((await tb.call('turnEnds', manager)).slice(stops).map((stop) => stop.kind), [TURN_END.error], 'precondition: the board turn ended unsuccessfully')
  await tb.wakeGap()
  await tb.quiet()
  assert.ok((await wakesWithKeys(tb, closed, mark, 1))[0].startedTurn, 'only the delivery that started the failed turn')
  await tb.ownerTurn()
  assertInstruction((await wakesWithKeys(tb, closed, mark, 2))[1])
})

// ================================================================= F, NTW: the reopen wake while paused or busy
// F: the existing delivery rules hold the reopen wake until Fishball may be told, then it is issued once.
row(world, 'TBO-ST-12', 'paused, then Resume', 'after an owner Stop the reopen wake is held (nothing naming the task wakes); Resume releases exactly one wake carrying the instruction', async (tb) => {
  const id = await closedTask(tb, 'reopen paused', STATUS.done)
  await tb.quiet()
  await tb.ownerStop()
  assert.ok((await tb.read()).paused, 'precondition: paused')
  const mark = await tb.noticeMark()
  const instruction = OWNER.instruction('paused')
  assert.equal((await reopen(tb, await bodyOf(tb, id, { instruction }))).status, ROUTE.status.ok)
  assert.deepEqual(await reopenWakes(tb, id, mark), [], 'no wake while paused')
  assert.equal((await tb.post(ROUTE.settings, { resume: true })).status, ROUTE.status.ok)
  await assertOneReopenWake(tb, id, mark, instruction)
})
// Re-baselined by R6 (the user, 2026-11-30): delivery no longer depends on fishballInstance.ui.asks. Fishball idle
// and not owner-paused: the reopen wake is issued at once, whether core offers no ui.asks (as it now does) or an
// older core still lists an open card there.
row(world, 'TBO-ST-12', 'ui.asks', 'idle, not paused, with ui.asks listing an open card (an older core): exactly one reopen wake carrying the instruction is issued at once (with no ui.asks: every other reopen row)', async (tb) => {
  const id = await closedTask(tb, 'reopen card', STATUS.dropped)
  await tb.quiet()
  await tb.call('coreCards', { cards: [FIXTURE.questionCard(tb.manager)], offered: true })
  const mark = await tb.noticeMark()
  const instruction = OWNER.instruction('card')
  assert.equal((await reopen(tb, await bodyOf(tb, id, { instruction }))).status, ROUTE.status.ok)
  await assertOneReopenWake(tb, id, mark, instruction)
})
// NTW (the user, 2026-12-02): a reopen wake held while paused is retired when its task closes first.
row(world, 'TBO-NT-03', 'closed before delivery', 'NTW: reopened while Fishball is paused (owner Stop), then dropped by the owner before Resume: the reopen wake is retired unsent; Resume and a later stop wake nothing for the task', async (tb) => {
  const id = await closedTask(tb, 'reopen retired', STATUS.done)
  await tb.quiet()
  await tb.ownerStop()
  assert.ok((await tb.read()).paused, 'precondition: paused')
  const mark = await tb.noticeMark()
  assert.equal((await reopen(tb, await reopenBodyOf(tb, id))).status, ROUTE.status.ok)
  await tb.quiet()
  assert.deepEqual(await tb.wakesOf(id, mark), [], 'held while paused')
  dropAnswer(await drop(tb, await bodyOf(tb, id)), id)
  assert.equal((await tb.post(ROUTE.settings, { resume: true })).status, ROUTE.status.ok)
  await tb.quiet()
  await tb.ownerTurn()
  assert.deepEqual((await tb.wakesOf(id, mark)).map((n) => n.text), [], 'the reopen wake was retired with the close')
})

// ================================================================= owner instructions merged into a settled stop (PW)
// Black-box through the manager tools, the owner routes and the captured Core notices and model requests; Send back's
// own decision table is send-back.test.mjs.
const FLOW = Object.freeze({
  review: Object.freeze({ whatToReview: 'Check the synthetic reconciliation', howToVerify: 'Compare the current and prior reports' }),
  feedback: 'Please redo reconciliation without the archived entry',
  unblockReason: 'Wait for the fixture prerequisite to finish',
})
const managerRequests = (tb) => tb.call('requests', { sessionId: tb.manager })
/** Each [label, fragments]: one line of the latest manager model request since `from` holds every fragment. */
async function assertPromptContext(tb, from, checks) {
  const requests = (await managerRequests(tb)).slice(from)
  assert.ok(requests.length > 0, 'an actual coordinator model request was captured')
  const text = [requests.at(-1).system, requests.at(-1).texts].join('\n')
  for (const [label, fragments] of checks) assert.ok(text.split('\n').some((line) => fragments.every((f) => line.includes(f))), 'coordinator prompt includes ' + label)
}
/** Exactly one wake since `mark` (after quiet), naming each of `ids` and carrying each of `evidence`. */
async function assertBatch(tb, mark, ids, evidence = []) {
  await tb.quiet()
  const found = await tb.wakes(mark)
  assert.equal(found.length, 1, 'one coordinator wake: ' + json(found))
  for (const id of ids) assert.ok(String(found[0].text).includes(id), 'merged wake names task ' + id)
  for (const text of evidence) assert.ok(found[0].text.includes(text), 'wake delivers ' + text)
}
row(world, 'TBPICK-NUDGE-ST', 'busy → settled', '(updated, PW) while Fishball is busy a new and an edited Todo, send-back feedback and a dependency unlock wake nothing; after the busy turn the feedback and the unlock merge into one wake; a Reopen then wakes once; the next completed stop wakes once more for all standing conditions (the sent-back and reopened todo tasks with the owner\'s words, the unlocked block with its own entry) while the prompt lists the passive Todo (edited title, V3 Project id) and the reopened dependency as Todo', async (tb) => {
  const reviewing = await inProgressUnattached(tb, 'merge review')
  await tb.ok(TOOL.update, { id: reviewing, status: STATUS.awaitingReview, review: FLOW.review })
  const reviewId = (await tb.task(reviewing)).review?.id
  assert.ok(reviewId, 'the owner decision has a review identity')
  const prerequisite = await inProgressUnattached(tb, 'merge prerequisite')
  const waiting = await inProgressUnattached(tb, 'merge blocked')
  await tb.ok(TOOL.update, { id: waiting, status: STATUS.blocked, block: { reason: FLOW.unblockReason, hook: { kind: 'dependency', taskId: prerequisite } } })
  await tb.quiet()
  const mark = await tb.noticeMark()
  let todo
  const title = FIXTURE.title('edited passive Todo')
  await tb.whileTurnHeld(async () => {
    todo = await tb.addOne(FIXTURE.title('merge passive Todo'))
    await tb.ok(TOOL.update, { id: todo, title })
    const sent = await tb.post(SEND_BACK.route, { taskId: reviewing, reviewId, feedback: FLOW.feedback })
    assert.deepEqual([sent.status, sent.json?.task?.status], [ROUTE.status.ok, STATUS.todo], sent.text)
    await tb.ok(TOOL.update, { id: prerequisite, status: STATUS.done })
    await tb.taskWhen(waiting, (t) => t.status === STATUS.blocked && t.block?.unlockedAt, 'completed dependency unlocks without changing status')
    assert.deepEqual(await tb.wakes(mark), [], 'events accumulate without waking a busy manager')
    // PW R3: the stop must fall outside the gap of the setup's wakes; inside it, the owner's feedback would go alone at
    // once and spend the stop (the unlocked block then waits for the next stop).
    await tb.wakeGap()
  })
  await assertBatch(tb, mark, [reviewing, waiting], [FLOW.feedback])
  const delivered = await tb.noticeMark()
  await issueReopen(tb, prerequisite)
  await assertBatch(tb, delivered, [prerequisite])
  const repeated = await tb.noticeMark()
  const from = (await managerRequests(tb)).length
  await tb.ownerTurn()
  // PW R1 b c, R2: every standing condition wakes again after a completed stop.
  await assertBatch(tb, repeated, [reviewing, waiting, prerequisite], [FLOW.feedback, JSON.stringify(INSTRUCTION.instruction), WAKE_TEXT.blocked])
  assert.deepEqual((await tb.wakes(repeated)).filter((n) => n.text.includes(todo)), [], 'the passive Todo never wakes')
  await assertPromptContext(tb, from, [['the edited passive Todo', [todo, title, PROJECT.defaultId]], ['the dependency in its current Todo state', [prerequisite, PROJECT.defaultId]]])
  const task = await tb.task(waiting)
  assert.ok(task.status === STATUS.blocked && task.block?.unlockedAt, 'reopened dependency does not re-lock a consumed hook')
})
