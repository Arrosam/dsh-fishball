// Owner review decisions: public manager submission and owner route; only connector bridge calls are faked.
import assert from 'node:assert/strict'
import { row, sessionOf, updateAt, worker } from './system/cases.mjs'
import { APPROVE, CODE, FAKE_CORE, OWNER, ROUTE, STATUS, TARGET, TOOL, V2 } from './system/constants.mjs'
import { bodyOf, closeRouteAnswer, openTask, refusedRoute, sessionOps } from './system/owner.mjs'
import { sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-owner-approve')
const decide = (tb, body) => tb.post(APPROVE.route, body)
const APPROVED_OUTCOME = '· Approved'
async function review(tb, label, options) {
  const id = await openTask(tb, label, STATUS.todo)
  const s = await worker(tb)
  if (options) await tb.call('coreLifecycle', { sessionId: s, proof: options })
  const { bindingId } = await tb.attach(id, s, TARGET.a.targetId)
  await tb.ok(TOOL.update, updateAt(id, STATUS.awaitingReview))
  const task = await tb.task(id)
  assert.ok(task.review?.id, 'submission created a card')
  return { id, s, bindingId, body: await bodyOf(tb, id, { reviewId: task.review.id }) }
}

for (const [label, answers, outcome] of [
  ['released', {}, OWNER.outcome.released],
  ['stop refused', { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.refuse }, OWNER.outcome.failed],
  ['release refused', { [FAKE_CORE.sessionRelease]: FAKE_CORE.opAnswer.refuse }, OWNER.outcome.stopped],
]) {
  row(world, 'TBA-V2-01', label, 'Approve closes the reviewed task even when best-effort cleanup fails', async (tb) => {
    const { id, s, bindingId, body } = await review(tb, label)
    const other = await openTask(tb, 'unrelated assigned work', STATUS.inProgress)
    const before = await tb.task(other)
    await tb.call('coreSessionOps', { sessionId: s, answers })
    const mark = await tb.call('coreBridgeCount')
    const noticeMark = await tb.noticeMark()
    const response = await decide(tb, body)
    const sessions = closeRouteAnswer(response, id, STATUS.done)
    assert.deepEqual([...sessions.values()].map((item) => [item.bindingId, item.sessionId, item.outcome]), [[bindingId, s, outcome]])
    assert.deepEqual((await tb.task(id)).sessions, [])
    assert.deepEqual((await tb.task(other)).sessions, before.sessions, 'unrelated assignment was not touched')
    const [call, ...extra] = await sessionOps(tb, mark)
    assert.deepEqual(extra, [])
    assert.equal(call?.op, V2.cleanup, 'no unconditional stop or release')
    assert.deepEqual(call.target, { targetId: TARGET.a.targetId, endpointEpoch: TARGET.a.endpointEpoch })
    assert.equal(call.args.sessionId, s)
    assert.equal(call.args.assignmentId, FAKE_CORE.assignment)
    assert.ok(call.args.operationId)
    assert.equal((await decide(tb, body)).status, ROUTE.status.conflict)
    assert.equal((await sessionOps(tb, mark)).length, 1, 'a retried decision does not repeat cleanup')

    // The next idle batch still reports the decision internally, alongside other eligible work.
    await tb.ownerTurn()
    const notices = await tb.noticesOf(id, noticeMark)
    assert.deepEqual(notices.map(({ wake }) => wake), [true], 'one merged nudge and no standalone approval notice')
    assert.ok(notices[0].text.includes(APPROVED_OUTCOME), 'the nudge reports approval, not just the task status')
    assert.ok(notices[0].text.includes(other), 'the approval is batched with unrelated work')
    await tb.ownerTurn()
    assert.equal((await tb.noticesOf(id, noticeMark)).length, 1, 'Done does not repeat the approval on later stops')
  })
}

for (const [label, initial, changed, code] of [
  ['a rerun ending idle', undefined, { watermark: { generation: V2.generation, sequence: 2, runSequence: 1 } }, V2.staleReview],
  ['a replacement assignment', undefined, { assignment: { id: 'new-assignment' } }, V2.staleReview],
  ['no lifecycle proof', { unavailable: true }, undefined, 'REVIEW_UNAVAILABLE'],
]) {
  row(world, 'TBA-V2-02', label, 'Approve refuses without touching the worker or consuming the review', async (tb) => {
    const { id, s, bindingId, body } = await review(tb, label, initial)
    if (changed) await tb.call('coreLifecycle', { sessionId: s, proof: changed })
    const mark = await tb.call('coreBridgeCount')
    refusedRoute(await decide(tb, body), ROUTE.status.conflict, code)
    const after = await tb.task(id)
    assert.equal(after.review?.id, body.reviewId)
    assert.equal(sessionOf(after, s)?.bindingId, bindingId)
    assert.deepEqual(await sessionOps(tb, mark), [])
  })
}

row(world, 'TBA-V2-03', 'missing review ID', 'an owner decision requires a review ID', async (tb) => {
  const { id, body } = await review(tb, 'bad request')
  const mark = await tb.call('coreBridgeCount')
  refusedRoute(await decide(tb, { taskId: id, expectedVersion: body.expectedVersion }), ROUTE.status.badRequest, CODE.invalidInput, 'reviewId')
  assert.deepEqual(await sessionOps(tb, mark), [])
})
