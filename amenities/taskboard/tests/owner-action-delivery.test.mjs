import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { assertWakeView, inProgressUnattached, row, worker } from './system/cases.mjs'
import { NTW, ROUTE, STATUS, TARGET, TOOL, WAIT, WAKE_GAP_MS, WAKE_TEXT } from './system/constants.mjs'
import { closedTask, reopen, reopenBodyOf } from './system/owner.mjs'
import { sharedWorld } from './system/world.mjs'

// PW (the owner's persistent-wake decision of 2026-12-05): the owner's instruction is delivered at once (not delayed
// by the wake gap), then re-sent after every completed Fishball turn while the task stays todo (R1 c, R2, R5 c). A turn
// that ends otherwise than completed is no stop (R4).
const world = sharedWorld('tb-owner-action-delivery')
const OWNER = Object.freeze({ instruction: 'Check the fixture report and tell me what changed.' })
/** Test data: the scripted model's failure code for the board turn. */
const FAILURE = 'fbtest-terminal'
const wakes = async (tb, id, mark) => (await tb.noticesOf(id, mark)).filter((notice) => notice.wake)
const json = (value) => JSON.stringify(value)

async function issueReopen(tb, id) {
  const response = await reopen(tb, await reopenBodyOf(tb, id, OWNER))
  assert.equal(response.status, ROUTE.status.ok, response.text)
  assert.equal(response.json.task.status, STATUS.todo)
}
/** C §3.1 Reopen, PW R1 c: the wake re-sends the todo entry and the owner's instruction JSON-quoted. */
function assertInstruction(notice) {
  const text = String(notice?.text)
  assert.ok(text.includes(JSON.stringify(OWNER.instruction)) && text.includes(WAKE_TEXT.todo), 'the owner instruction and the todo entry: ' + text)
}
/** Asserts `count` wakes naming `id` since `mark`, each with its own dedupe key; answers them. */
async function wakesWithKeys(tb, id, mark, count) {
  const found = await wakes(tb, id, mark)
  assert.equal(found.length, count, json(found.map((n) => n.text)))
  assert.equal(new Set(found.map((n) => n.dedupeKey)).size, count, 'a new dedupe key per wake')
  return found
}

row(world, 'TB-OWNER-DELIVERY-01', 'spent cycle', '(updated, PW R1 c, R3, R5 c) a Reopen right after an unrelated wake is delivered at once (the gap does not delay it) and the todo task is due; the next completed stop re-sends the instruction with a new key; once attached (in_progress, idle session) the next stop wakes it with the in_progress entry, no longer the instruction', async (tb) => {
  const active = await inProgressUnattached(tb, 'unrelated reminder')
  const closed = await closedTask(tb, 'explicit instruction', STATUS.done)
  const initial = await tb.noticeMark()
  await tb.ownerTurn()
  const [spent] = await wakes(tb, active, initial)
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
  assert.ok(text.includes(WAKE_TEXT.inProgress) && !text.includes(WAKE_TEXT.todo) && !text.includes(JSON.stringify(OWNER.instruction)), 'R5 c: the task left todo; the in_progress entry only: ' + text)
})

row(world, 'TB-OWNER-DELIVERY-02', 'busy then idle', 'a Reopen issued during a turn waits until idle and is delivered once', async (tb) => {
  const closed = await closedTask(tb, 'queued instruction', STATUS.dropped)
  const manager = { sessionId: tb.manager }
  const mark = await tb.noticeMark()
  await tb.call('startTurn', { ...manager, holdAt: 1 })
  try {
    assert.ok(await until(() => tb.call('held', manager), WAIT.untilMs, WAIT.pollMs), 'coordinator remains busy')
    await issueReopen(tb, closed)
    assert.deepEqual(await wakes(tb, closed, mark), [], 'the instruction must not interrupt a running turn')
  } finally {
    if (await tb.call('held', manager)) await tb.call('release', manager)
  }
  await tb.quiet()
  assertInstruction((await wakesWithKeys(tb, closed, mark, 1))[0])
})

// R3 (review fishball-taskboard-v2 P2 "Wake content outlives its cause", relayed by the lead 2026-12-06; C §5: the
// owner's instruction stands until the task leaves todo): an instruction queued while Fishball is busy whose task is
// attached (todo → in_progress) before Fishball is idle again was resolved before its first handoff: never delivered.
row(world, 'R3-P2-cause', 'resolved while queued', 'a Reopen issued during a running turn, then a session attached to the reopened task in the same turn (in_progress); once idle, no notice carries the owner\'s instruction', async (tb) => {
  const closed = await closedTask(tb, 'resolved instruction', STATUS.dropped)
  const manager = { sessionId: tb.manager }
  const mark = await tb.noticeMark()
  await tb.call('startTurn', { ...manager, holdAt: 1 })
  try {
    assert.ok(await until(() => tb.call('held', manager), WAIT.untilMs, WAIT.pollMs), 'coordinator remains busy')
    await issueReopen(tb, closed)
    await tb.attach(closed, await worker(tb), TARGET.a.targetId)
    assert.equal((await tb.task(closed)).status, STATUS.inProgress, 'precondition: the attach left todo')
  } finally {
    if (await tb.call('held', manager)) await tb.call('release', manager)
  }
  await tb.quiet()
  const stale = (await tb.noticesOf(closed, mark)).filter((n) => String(n.text).includes(JSON.stringify(OWNER.instruction)))
  assert.deepEqual(stale.map((n) => n.text), [], 'no obsolete instruction')
})

row(world, 'TB-OWNER-DELIVERY-03', 'failed coordinator turn', '(updated, PW R4) the board turn the Reopen wake started fails (error): no stop, so no further wake even after the gap; the next completed owner turn re-sends the instruction', async (tb) => {
  const closed = await closedTask(tb, 'explicit instruction after failure', STATUS.done)
  await tb.quiet()
  const manager = { sessionId: tb.manager }
  const stops = (await tb.call('turnEnds', manager)).length
  const mark = await tb.noticeMark()
  await tb.call('failNextTurn', { ...manager, code: FAILURE })
  await tb.call('coreBudget', { turns: 1 })
  await issueReopen(tb, closed)
  await tb.wakesUntil(closed, mark, 1)
  await tb.quiet()
  assert.deepEqual((await tb.call('turnEnds', manager)).slice(stops).map((stop) => stop.kind), ['error'], 'precondition: the board turn ended unsuccessfully')
  await tb.wakeGap()
  await tb.quiet()
  assert.ok((await wakesWithKeys(tb, closed, mark, 1))[0].startedTurn, 'only the delivery that started the failed turn')
  await tb.ownerTurn()
  assertInstruction((await wakesWithKeys(tb, closed, mark, 2))[1])
})
