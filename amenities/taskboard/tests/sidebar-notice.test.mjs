import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { row, updateAt } from './system/cases.mjs'
import { APPROVE, FAKE_CORE, FIXTURE, OWNER, ROUTE, STATUS, TARGET, TOOL, WAIT } from './system/constants.mjs'
import { bodyOf, closeAnswer, closeRouteAnswer } from './system/owner.mjs'
import { answered, ask, taskAt, whenBlocked } from './system/waiting.mjs'
import { sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-sidebar-notice')
const SIDEBAR = Object.freeze({
  operation: 'embed-ui.notify', target: { targetId: TARGET.a.targetId, endpointEpoch: TARGET.a.endpointEpoch },
  blocked: /\bblocked\b/i, done: /\bdone\b/i,
})
const noticesSince = async (tb, from) => (await tb.call('coreBridgeCalls', { from })).filter(({ op }) => op === SIDEBAR.operation)

row(world, 'TB-SIDEBAR-01', '', 'blocked/done sidebar notices stay, but review arrival belongs to Waiting for you and Approve adds no notice', async (tb) => {
  const manager = await taskAt(tb, STATUS.inProgress, 'manager closes')
  const owner = await taskAt(tb, STATUS.inProgress, 'owner approves')
  const managerTitle = (await tb.task(manager.id)).title
  const ownerTitle = (await tb.task(owner.id)).title
  const answers = { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.refuse }
  for (const { s } of [manager, owner]) await tb.call('coreSessionOps', { sessionId: s, answers })
  await tb.quiet()
  const from = await tb.call('coreBridgeCount')

  await ask(tb, manager.s)
  await whenBlocked(tb, manager.id, manager.s)
  await tb.ownerTurn() // A scheduler pass while still Blocked must not re-announce the status.
  await answered(tb, manager.s)
  await tb.taskWhen(manager.id, (task) => task.status === STATUS.inProgress, 'worker wait resolved')

  const closed = closeAnswer(await tb.tool(TOOL.update, updateAt(manager.id, STATUS.done)), manager.id, STATUS.done)
  assert.equal(closed.get(manager.s)?.outcome, OWNER.outcome.failed)
  await tb.ok(TOOL.update, { ...updateAt(manager.id, STATUS.done), title: FIXTURE.title('renamed after close') })

  await tb.ok(TOOL.update, updateAt(owner.id, STATUS.awaitingReview))
  const { review } = await tb.task(owner.id)
  const body = await bodyOf(tb, owner.id, { reviewId: review.id })
  const approved = closeRouteAnswer(await tb.post(APPROVE.route, body), owner.id, STATUS.done)
  assert.equal(approved.get(owner.s)?.outcome, OWNER.outcome.failed)
  assert.equal((await tb.post(APPROVE.route, body)).status, ROUTE.status.conflict)

  const expected = [
    [managerTitle, SIDEBAR.blocked, false],
    [managerTitle, SIDEBAR.done, false],
  ]
  assert.ok(await until(async () => (await noticesSince(tb, from)).length >= expected.length, WAIT.untilMs, WAIT.pollMs), 'both committed non-review sidebar edges notified')
  // The v2 review outcome can still wake the coordinator internally. Count only sidebar calls after settling.
  await tb.ownerTurn()
  const notices = await noticesSince(tb, from)
  assert.equal(notices.length, expected.length, JSON.stringify(notices))
  assert.ok(notices.every(({ args }) => !args.message.includes(ownerTitle)), 'review arrival and approval do not duplicate the panel notice')
  for (const [title, status, important] of expected) {
    const matching = notices.filter(({ args }) => args.message.includes(title) && status.test(args.message))
    assert.equal(matching.length, 1, JSON.stringify({ title, status: status.source, notices }))
    const [notice] = matching
    assert.deepEqual(notice.target, SIDEBAR.target)
    assert.equal(notice.args.important === true, important)
    for (const { s } of [manager, owner]) assert.ok(!notice.args.message.includes(s), 'sidebar notice must not expose cleanup details')
  }
})
