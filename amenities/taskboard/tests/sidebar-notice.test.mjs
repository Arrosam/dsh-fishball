import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { row } from './system/cases.mjs'
import { FIXTURE, STATUS, TARGET, TOOL, WAIT } from './system/constants.mjs'
import { approve, approveBodyOf, closeRouteAnswer, reviewTask } from './system/owner.mjs'
import { sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-sidebar-notice')
const notify = 'embed-ui.notify'
const noticesSince = async (tb, from) => (await tb.call('coreBridgeCalls', { from })).filter(({ op }) => op === notify)

row(world, 'TB-SIDEBAR-01', '', 'only a committed non-owner status edge sends a sidebar notice', async (tb) => {
  const title = FIXTURE.title('manager closes')
  const manager = await tb.addOne(title)
  await tb.ok(TOOL.update, { id: manager, status: STATUS.dropped })
  const owner = await reviewTask(tb, 'owner approves')
  await tb.quiet()
  const from = await tb.call('coreBridgeCount')

  closeRouteAnswer(await approve(tb, await approveBodyOf(tb, owner)), owner, STATUS.done)
  assert.equal((await tb.ok(TOOL.update, { id: manager, status: STATUS.done })).task.status, STATUS.done)
  await tb.ok(TOOL.update, { id: manager, status: STATUS.done })
  assert.ok(await until(async () => (await noticesSince(tb, from)).length, WAIT.untilMs, WAIT.pollMs), 'manager Done must notify')
  await tb.quiet()

  const [notice, ...duplicates] = await noticesSince(tb, from)
  assert.deepEqual(duplicates, [], 'owner Approve and a same-status edit must not notify')
  assert.deepEqual(notice.target, { targetId: TARGET.a.targetId, endpointEpoch: TARGET.a.endpointEpoch })
  assert.ok(notice.args.message.includes(title), notice.args.message)
  assert.match(notice.args.message, /\bdone\b/i)
  assert.notEqual(notice.args.important, true)
})
