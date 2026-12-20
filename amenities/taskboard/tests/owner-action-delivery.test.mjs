// The delivery of the owner's Reopen instruction under L07: a task with its own committed task Session resumes and
// receives the instruction on its own task lane (never main); the old main-wake Reopen delivery is retired. Rows keep
// their IDs for the surviving wake/idle coverage and assert the task-lane publication and the absence of main wakes.
import assert from 'node:assert/strict'
import { inProgressUnattached, row, worker } from './system/cases.mjs'
import { FAKE_CORE, FIXTURE, NTW, OWNER, ROUTE, SEND_BACK, SESSION_STATE, STATUS, TARGET, TOOL, TURN_END, WAKE_ENTRY } from './system/constants.mjs'
import { bodyOf, closedTask, drop, dropAnswer, ensureTaskSession, reopen, reopenBodyOf } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-owner-action-delivery')
const INSTRUCTION = Object.freeze({ instruction: 'Check the fixture report and tell me what changed.' })
const QUOTED = JSON.stringify(INSTRUCTION.instruction)

/** L07: ensure the task's original Session, reopen it and assert one instruction fact on that task's own lane. */
async function reopenOnLane(tb, id, instruction) {
  const own = await ensureTaskSession(tb, id)
  const queueFrom = await tb.call('coreTaskQueueCount')
  const r = await reopen(tb, await reopenBodyOf(tb, id, { instruction }))
  assert.deepEqual([r.status, r.json?.ok, r.json?.task?.status], [ROUTE.status.ok, true, STATUS.inProgress], r.text)
  const calls = (await tb.call('coreTaskQueue', { from: queueFrom }))
    .filter((c) => c.taskId === id && c.events.some((e) => String(e.summary).includes(JSON.stringify(instruction))))
  assert.equal(calls.length, 1, 'one instruction fact addressed to the task lane: ' + json(calls))
  const event = calls[0].events.find((e) => String(e.summary).includes(JSON.stringify(instruction)))
  assert.equal(String(event.summary).split(JSON.stringify(instruction)).length - 1, 1, 'the instruction quoted once: ' + event.summary)
  const record = (await tb.call('coreTaskLane', { taskId: id })).find((x) => x.key === event.key)
  assert.ok(record, 'the instruction record is on the task lane: ' + json(event.key))
  assert.deepEqual(record.target, { kind: FAKE_CORE.wake.taskLane, sessionId: own }, 'addressed to the original task Session: ' + json(record.target))
  assert.deepEqual([record.delivery.taskId, record.delivery.generation], [id, 2], 'stamped with the reopened delivery identity: ' + json(record.delivery))
  assert.deepEqual([record.current, record.obsolete], [true, false], 'current on the reopened task: ' + json(record))
  assert.equal(String(record.text).includes(JSON.stringify(instruction)), true, 'rendered instruction: ' + record.text)
  return { own, event, record, call: calls[0] }
}

/** No main wake notice names id since mark. */
async function assertNoMainWake(tb, id, mark, label) {
  assert.deepEqual((await tb.wakesOf(id, mark)).map((n) => n.text), [], label + ': a reopened own-Session task does not wake main')
}

row(world, 'TB-OWNER-DELIVERY-01', 'spent cycle', '(L07) a Reopen right after an unrelated wake spent the cycle is published at once to the reopened task\'s own lane (the in_progress entry and the instruction quoted once, new generation) and wakes main for nothing; the task is due in_progress', async (tb) => {
  const active = await inProgressUnattached(tb, 'unrelated reminder')
  await tb.quiet()
  const initial = await tb.noticeMark()
  await tb.ownerTurn()
  const [spent] = await tb.wakesOf(active, initial)
  assert.ok(spent, 'regular reminder spent this idle opportunity')
  const closed = await closedTask(tb, 'explicit instruction', STATUS.done)
  const own = await ensureTaskSession(tb, closed)
  await tb.quiet()
  const mark = await tb.noticeMark()
  const issuedAt = Date.now()
  const { call } = await reopenOnLane(tb, closed, INSTRUCTION.instruction)
  await tb.quiet()
  assert.ok(call.at - issuedAt < 1000, 'the instruction fact is published at the reopen commit: ' + (call.at - issuedAt) + ' ms')
  await assertNoMainWake(tb, closed, mark, 'spent cycle')
  const after = await tb.task(closed)
  assert.deepEqual([after.status, after.wake?.state], [STATUS.inProgress, NTW.wakeState.due], json({ status: after.status, wake: after.wake }))
  assert.equal(own, await tb.call('boardEnsureTaskSession', { taskId: closed }).then((x) => x.taskSessionId), 'same original Session')
})

row(world, 'R3-P2-cause', 'queued while busy', '(L07) two Reopens of own-Session closed tasks issued during a running manager turn and a running worker attached to one of them in the same turn: the manager turn is not interrupted; each task gets its one instruction fact on its own lane (new generation), never waking main', async (tb) => {
  const [queued, resolved] = [await closedTask(tb, 'queued instruction', STATUS.dropped), await closedTask(tb, 'resolved instruction', STATUS.dropped)]
  const mark = await tb.noticeMark()
  const queueFrom = await tb.call('coreTaskQueueCount')
  await tb.whileTurnHeld(async () => {
    for (const id of [queued, resolved]) {
      const r = await reopen(tb, await reopenBodyOf(tb, id, INSTRUCTION))
      assert.equal(r.status, ROUTE.status.ok, r.text)
    }
    const s = await worker(tb, { running: true })
    await tb.attach(resolved, s, TARGET.a.targetId)
    await tb.taskWhen(resolved, (t) => t.sessions?.some((x) => x.sessionId === s && x.state === SESSION_STATE.running), 'a session runs on it')
    assert.deepEqual(await tb.wakesOf(queued, mark), [], 'nothing interrupts the running turn')
  })
  await tb.quiet()
  for (const id of [queued, resolved]) await assertNoMainWake(tb, id, mark, 'queued while busy')
  const calls = (await tb.call('coreTaskQueue', { from: queueFrom }))
    .filter((c) => [queued, resolved].includes(c.taskId) && c.events.some((e) => String(e.summary).includes(QUOTED)))
  assert.equal(calls.length, 2, 'one instruction fact per reopened task: ' + json(calls.map((c) => c.taskId)))
  assert.deepEqual(calls.map((c) => c.taskId).sort(), [queued, resolved].sort(), 'each task on its own lane only')
})

row(world, 'TB-OWNER-DELIVERY-03', 'failed coordinator turn', '(L07) the manager turn failing (error) does not disturb a Reopen of an own-Session task: its instruction is on its own task lane once; a later completed owner turn neither wakes main for it nor duplicates the task-lane fact', async (tb) => {
  const closed = await closedTask(tb, 'explicit instruction after failure', STATUS.done)
  await ensureTaskSession(tb, closed)
  await tb.quiet()
  const manager = { sessionId: tb.manager }
  const mark = await tb.noticeMark()
  const queueFrom = await tb.call('coreTaskQueueCount')
  await tb.call('failNextTurn', { ...manager, code: TURN_END.failure })
  await tb.call('coreBudget', { turns: 1 })
  const r = await reopen(tb, await reopenBodyOf(tb, closed, INSTRUCTION))
  assert.equal(r.status, ROUTE.status.ok, r.text)
  await tb.quiet()
  const calls = (await tb.call('coreTaskQueue', { from: queueFrom }))
    .filter((c) => c.taskId === closed && c.events.some((e) => String(e.summary).includes(QUOTED)))
  assert.equal(calls.length, 1, 'one task-lane instruction fact: ' + json(calls))
  await assertNoMainWake(tb, closed, mark, 'failed turn')
  await tb.ownerTurn()
  await assertNoMainWake(tb, closed, mark, 'after the completed owner turn')
  const later = (await tb.call('coreTaskQueue', { from: queueFrom }))
    .filter((c) => c.taskId === closed && c.events.some((e) => String(e.summary).includes(QUOTED)))
  assert.equal(later.length, 1, 'the task-lane instruction is not duplicated by a main turn')
})

row(world, 'TBO-ST-12', 'paused, then Resume', '(L07/L11) after an owner Stop two own-Session reopened tasks each get their one task-lane instruction and wake main for nothing while paused; dropping one before Resume gives that dropped task exactly one wake:true owner-drop notice (its old reopen instruction is retired), and Resume plus a completed owner turn wake main for neither reopen instruction and duplicate no task-lane instruction', async (tb) => {
  const [id, retired] = [await closedTask(tb, 'reopen paused', STATUS.done), await closedTask(tb, 'reopen retired', STATUS.done)]
  const retiredTitle = (await tb.task(retired)).title
  const retiredInstruction = OWNER.instruction('reopen')
  const ownId = await ensureTaskSession(tb, id)
  const ownRetired = await ensureTaskSession(tb, retired)
  await tb.quiet()
  await tb.ownerStop()
  assert.ok((await tb.read()).paused, 'precondition: paused')
  const mark = await tb.noticeMark()
  const queueFrom = await tb.call('coreTaskQueueCount')
  const instruction = OWNER.instruction('paused')
  assert.equal((await reopen(tb, await reopenBodyOf(tb, id, { instruction }))).status, ROUTE.status.ok)
  assert.equal((await reopen(tb, await reopenBodyOf(tb, retired, { instruction: retiredInstruction }))).status, ROUTE.status.ok)
  await tb.quiet()
  for (const task of [id, retired]) await assertNoMainWake(tb, task, mark, 'while paused')
  dropAnswer(await drop(tb, await bodyOf(tb, retired)), retired)
  assert.equal((await tb.post(ROUTE.settings, { resume: true })).status, ROUTE.status.ok)
  await tb.quiet()
  await tb.ownerTurn()
  await assertNoMainWake(tb, id, mark, 'after Resume and an owner turn')
  const retiredWakes = await tb.wakesOf(retired, mark)
  assert.equal(retiredWakes.length, 1, 'exactly one wake for the dropped task: the owner Drop notice: ' + json(retiredWakes.map((n) => [n.wake, n.text])))
  const dropText = String(retiredWakes[0].text)
  assert.equal(retiredWakes[0].wake, true, 'the owner Drop notice wakes main: ' + json(retiredWakes[0]))
  assert.ok(dropText.includes('Task board: the owner dropped task ' + retired + ' ' + JSON.stringify(retiredTitle)), 'the owner Drop notice is OWNER_TEXT.dropNotice: ' + dropText)
  assert.ok(!dropText.includes(JSON.stringify(retiredInstruction)), 'the old reopen instruction wake was retired with the close: ' + dropText)
  assert.ok(!dropText.includes('reopened'), 'no reopen wake remains for the dropped task: ' + dropText)
  assert.ok(!String(retiredWakes[0].dedupeKey ?? '').startsWith('owner:review:'), 'the surviving wake is not a completion fact')
  const calls = (await tb.call('coreTaskQueue', { from: queueFrom })).filter((c) => [id, retired].includes(c.taskId))
  assert.equal(calls.filter((c) => c.taskId === id && c.events.some((e) => String(e.summary).includes(JSON.stringify(instruction)))).length, 1, 'task A one instruction fact')
  assert.equal(calls.filter((c) => c.taskId === retired).length, 1, 'task B one instruction fact, no re-delivery after Resume')
  const lane = await tb.call('coreTaskLane', { taskId: id })
  for (const record of lane) if (String(record.text).includes(JSON.stringify(instruction))) assert.equal(record.target?.sessionId, ownId, 'instruction addressed to task A\'s Session')
  assert.equal(await tb.call('boardEnsureTaskSession', { taskId: retired }).then((x) => x.taskSessionId), ownRetired, 'task B keeps its original Session')
})

row(world, 'TBO-ST-12', 'ui.asks', '(L07) idle, not paused, with ui.asks listing an open card (an older core): a Reopen of an own-Session task publishes exactly one instruction fact to its task lane (new generation) and never wakes main', async (tb) => {
  const id = await closedTask(tb, 'reopen card', STATUS.dropped)
  await tb.quiet()
  await tb.call('coreCards', { cards: [FIXTURE.questionCard(tb.manager)], offered: true })
  const mark = await tb.noticeMark()
  const instruction = OWNER.instruction('card')
  await reopenOnLane(tb, id, instruction)
  await tb.quiet()
  await assertNoMainWake(tb, id, mark, 'ui.asks')
})

// Owner instructions merged into a settled stop (PW), seen in the notices and the manager's model requests.
const FLOW = Object.freeze({
  review: Object.freeze({ whatToReview: 'Check the synthetic reconciliation', howToVerify: 'Compare the current and prior reports' }),
  feedback: 'Please redo reconciliation without the archived entry',
  unblockReason: 'Wait for the fixture prerequisite to finish',
})
const managerRequests = (tb) => tb.call('requests', { sessionId: tb.manager })
/**
 * (updated, FIX-WAKELOOP) Fishball handles the tasks `ids` (their notes edited) after a board turn that admitted their wakes
 * and changed nothing: such an ineffective answer backs them off (docs/design/wake-loop-guard), so the standing
 * conditions wake again at the next completed stop only for tasks Fishball keeps handling.
 */
let handledNotes = 0
async function handled(tb, ids) { for (const id of ids) await tb.ok(TOOL.update, { id, note: 'fbtest handled ' + ++handledNotes }) }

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
row(world, 'TBPICK-NUDGE-ST', 'busy → settled', '(updated, PW/L07; v4: no passive todo; wake-unified) while Fishball is busy a new quiet task edited by title, send-back feedback and a dependency unlock wake nothing; after the busy turn the owner\'s feedback (a first delivery) goes at once and supersedes that turn\'s stop; the next completed stop wakes once for the unlock (with the standing sent-back task); a Reopen of the own-Session prerequisite publishes only to its task lane; the next completed stop wakes once more for the standing unbound conditions (the sent-back task with the owner\'s words, the unlocked block with its own entry) while the quiet task never wakes and the prompt lists the unlocked block\'s dependency on the reopened task', async (tb) => {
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
    await ensureTaskSession(tb, prerequisite)
    await tb.ok(TOOL.update, { id: prerequisite, status: STATUS.done })
    await tb.taskWhen(waiting, (t) => t.status === STATUS.blocked && t.block?.unlockedAt, 'the dependency unlocks in place')
    assert.deepEqual(await tb.wakes(mark), [], 'events accumulate without waking a busy manager')
  })
  // Both conditions ride one input as soon as the manager is idle.
  await assertBatch(tb, mark, [reviewing, waiting], [FLOW.feedback])
  await handled(tb, [reviewing, waiting]) // (updated, FIX-WAKELOOP) see handled()
  const fed = await tb.noticeMark()
  await tb.ownerTurn()
  await assertBatch(tb, fed, [reviewing, waiting], [FLOW.feedback])
  const delivered = await tb.noticeMark()
  const queueFrom = await tb.call('coreTaskQueueCount')
  await reopenOnLane(tb, prerequisite, INSTRUCTION.instruction)
  await tb.quiet()
  assert.deepEqual(await tb.wakes(delivered), [], 'a reopened own-Session prerequisite wakes main for nothing')
  await handled(tb, [reviewing, waiting]) // (updated, FIX-WAKELOOP) see handled()
  const repeated = await tb.noticeMark()
  const from = (await managerRequests(tb)).length
  await tb.ownerTurn()
  // PW R1 b c, R2: every standing main condition wakes again after a completed stop; the quiet blocked task never does.
  const again = await assertBatch(tb, repeated, [reviewing, waiting], [FLOW.feedback])
  assert.ok(WAKE_ENTRY.has(again.text, STATUS.blocked), 'the unlocked block with its own entry: ' + again.text)
  assert.equal(WAKE_ENTRY.ofTask(again.text, prerequisite).length, 0, 'the own-Session prerequisite is not in main\'s wake: ' + again.text)
  assert.deepEqual((await tb.wakes(mark)).filter((n) => n.text.includes(quiet)), [], 'the quiet task never wakes')
  // v4 §5.1: the live context lists dependency blocks (no todo list); each line names the waiting task and its dependency.
  const requests = (await managerRequests(tb)).slice(from)
  const lines = requests.length ? [requests.at(-1).system, requests.at(-1).texts].join('\n').split('\n') : []
  for (const parts of [[waiting, prerequisite]]) assert.ok(lines.some((l) => parts.every((p) => l.includes(p))), 'the prompt lists the dependency of ' + parts[0] + ': ' + lines.filter((l) => l.includes(parts[0])).join(' | '))
  const task = await tb.task(waiting)
  assert.ok(task.status === STATUS.blocked && task.block?.unlockedAt, 'reopened dependency does not re-lock a consumed hook')
  assert.equal((await tb.call('coreTaskQueue', { from: queueFrom })).filter((c) => c.taskId === prerequisite && c.events.some((e) => String(e.summary).includes(QUOTED))).length, 1, 'one task-lane instruction for the prerequisite')
})