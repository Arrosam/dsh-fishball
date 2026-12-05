// The delivery of the owner's Reopen instruction (F; NTW; PW: the owner's persistent-wake decision of 2026-12-05): held
// while paused or busy and issued once when Fishball may be told, retired when its task closes first, delivered at once
// (not delayed by the wake gap), then re-sent after every completed Fishball turn while the task stays todo (R1 c, R2,
// R5 c). A turn that ends otherwise than completed is no stop (R4). The Reopen route itself is owner-reopen.test.mjs.
import assert from 'node:assert/strict'
import { assertWakeView, inProgressUnattached, inputs, row, worker } from './system/cases.mjs'
import { FIXTURE, NTW, OWNER, ROUTE, STATUS, TARGET, TOOL, TURN_END, WAKE_GAP_MS, WAKE_TEXT } from './system/constants.mjs'
import { assertOneReopenWake, assertReopenWake, bodyOf, closedTask, drop, dropAnswer, reopen, reopenBodyOf, reopenWakes } from './system/owner.mjs'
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

row(world, 'TB-OWNER-DELIVERY-02', 'busy then idle', 'a Reopen issued during a turn waits until idle and is delivered once', async (tb) => {
  const closed = await closedTask(tb, 'queued instruction', STATUS.dropped)
  const mark = await tb.noticeMark()
  await tb.whileTurnHeld(async () => {
    await issueReopen(tb, closed)
    assert.deepEqual(await tb.wakesOf(closed, mark), [], 'the instruction must not interrupt a running turn')
  })
  await tb.quiet()
  assertInstruction((await wakesWithKeys(tb, closed, mark, 1))[0])
})

// R3 (review fishball-taskboard-v2 P2 "Wake content outlives its cause", relayed by the lead 2026-12-06; C §5: the
// owner's instruction stands until the task leaves todo): an instruction queued while Fishball is busy whose task is
// attached (todo → in_progress) before Fishball is idle again was resolved before its first handoff: never delivered.
row(world, 'R3-P2-cause', 'resolved while queued', 'a Reopen issued during a running turn, then a session attached to the reopened task in the same turn (in_progress); once idle, no notice carries the owner\'s instruction', async (tb) => {
  const closed = await closedTask(tb, 'resolved instruction', STATUS.dropped)
  const mark = await tb.noticeMark()
  await tb.whileTurnHeld(async () => {
    await issueReopen(tb, closed)
    await tb.attach(closed, await worker(tb), TARGET.a.targetId)
    assert.equal((await tb.task(closed)).status, STATUS.inProgress, 'precondition: the attach left todo')
  })
  await tb.quiet()
  const stale = (await tb.noticesOf(closed, mark)).filter((n) => String(n.text).includes(JSON.stringify(INSTRUCTION.instruction)))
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
row(world, 'TBO-ST-12', 'ui.asks', 'idle, not paused, with no ui.asks and with ui.asks listing an open card: each time exactly one reopen wake carrying the instruction is issued at once', async (tb) => {
  await inputs([['no ui.asks', false], ['ui.asks with an open card', true]], async (label, offered) => {
    const id = await closedTask(tb, 'reopen card ' + offered, STATUS.dropped)
    await tb.quiet()
    await tb.call('coreCards', { cards: offered ? [FIXTURE.questionCard(tb.manager)] : [], offered })
    const mark = await tb.noticeMark()
    const instruction = OWNER.instruction('card')
    assert.equal((await reopen(tb, await bodyOf(tb, id, { instruction }))).status, ROUTE.status.ok)
    await assertOneReopenWake(tb, id, mark, instruction)
  })
})
row(world, 'TBO-ST-13', 'one wake per episode', 'the reopen wake is one wake: with no manager turn started, no second wake for the task follows (only the one naming it)', async (tb) => {
  const id = await closedTask(tb, 'reopen once', STATUS.done)
  await tb.quiet()
  const mark = await tb.noticeMark()
  assert.equal((await reopen(tb, await reopenBodyOf(tb, id))).status, ROUTE.status.ok)
  await tb.quiet()
  await tb.quiet()
  const wakes = await tb.wakesOf(id, mark)
  assert.equal(wakes.length, 1, 'exactly one wake: ' + json(wakes.map((n) => n.text)))
  assertReopenWake(wakes[0].text, await tb.task(id))
  assert.deepEqual((await tb.heldOf(id, mark)).map((n) => n.text), [], 'and no other notice naming it')
})

// ================================================================= NTW, PW: the reopen wake while paused
// (the user, 2026-12-02; PW, the owner, 2026-12-05: the instruction repeats after each completed stop while the task
// stays todo, owner-action-delivery.test.mjs).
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
row(world, 'TBO-NT-04', 'held, then delivered once', '(updated, PW) NTW contrast: reopened while paused and still todo at Resume: exactly one wake carrying the instruction at Resume (its repeats need a completed stop: owner-action-delivery)', async (tb) => {
  const id = await closedTask(tb, 'reopen held once', STATUS.dropped)
  await tb.quiet()
  await tb.ownerStop()
  const mark = await tb.noticeMark()
  const instruction = OWNER.instruction('held once')
  assert.equal((await reopen(tb, await bodyOf(tb, id, { instruction }))).status, ROUTE.status.ok)
  assert.equal((await tb.post(ROUTE.settings, { resume: true })).status, ROUTE.status.ok)
  await assertOneReopenWake(tb, id, mark, instruction)
})
