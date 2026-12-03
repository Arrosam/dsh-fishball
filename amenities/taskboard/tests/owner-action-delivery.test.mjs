import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { inProgressUnattached, row } from './system/cases.mjs'
import { ROUTE, STATUS, TOOL, WAIT } from './system/constants.mjs'
import { closedTask, reopen, reopenBodyOf } from './system/owner.mjs'
import { sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-owner-action-delivery')
const OWNER = Object.freeze({ instruction: 'Check the fixture report and tell me what changed.' })
const wakes = async (tb, id, mark) => (await tb.noticesOf(id, mark)).filter((notice) => notice.wake)

async function issueReopen(tb, id) {
  const response = await reopen(tb, await reopenBodyOf(tb, id, OWNER))
  assert.equal(response.status, ROUTE.status.ok, response.text)
  assert.equal(response.json.task.status, STATUS.todo)
}

row(world, 'TB-OWNER-DELIVERY-01', 'spent cycle', 'explicit Reopen delivers once after an unrelated reminder spent the stop', async (tb) => {
  const active = await inProgressUnattached(tb, 'unrelated reminder')
  const closed = await closedTask(tb, 'explicit instruction', STATUS.done)
  const initial = await tb.noticeMark()
  await tb.ownerTurn()
  assert.equal((await wakes(tb, active, initial)).length, 1, 'regular reminder spent this idle opportunity')
  const mark = await tb.noticeMark()
  await issueReopen(tb, closed)
  await tb.quiet()
  const [notice] = await wakes(tb, closed, mark)
  assert.ok(notice?.text.includes(JSON.stringify(OWNER.instruction)), 'the owner instruction was delivered')
  assert.deepEqual(await wakes(tb, active, mark), [], 'explicit delivery does not repeat active reminders')
  await tb.ok(TOOL.update, { id: active, status: STATUS.done })
  await tb.ownerTurn()
  assert.deepEqual(await wakes(tb, closed, mark), [notice], 'later evaluations do not redeliver Reopen')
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
  const delivered = await wakes(tb, closed, mark)
  assert.equal(delivered.length, 1)
  assert.ok(delivered[0].text.includes(JSON.stringify(OWNER.instruction)))
  await tb.ownerTurn()
  assert.deepEqual(await wakes(tb, closed, mark), delivered)
})

row(world, 'TB-OWNER-DELIVERY-03', 'failed coordinator turn', 'Reopen still delivers after an unsuccessful turn without reviving ordinary reminders', async (tb) => {
  const active = await inProgressUnattached(tb, 'unrelated work after failure')
  const closed = await closedTask(tb, 'explicit instruction after failure', STATUS.done)
  const manager = { sessionId: tb.manager }
  const stops = (await tb.call('turnEnds', manager)).length
  await tb.call('failNextTurn', { ...manager, code: 'fbtest-terminal' })
  await tb.ownerTurn()
  const ended = (await tb.call('turnEnds', manager)).slice(stops)
  assert.deepEqual(ended.map((stop) => stop.kind), ['error'], 'precondition: the turn ended unsuccessfully')
  const mark = await tb.noticeMark()
  await issueReopen(tb, closed)
  await tb.quiet()
  const delivered = await wakes(tb, closed, mark)
  assert.equal(delivered.length, 1)
  assert.ok(delivered[0].text.includes(JSON.stringify(OWNER.instruction)))
  assert.deepEqual(await wakes(tb, active, mark), [])
  await tb.ownerTurn()
  assert.deepEqual(await wakes(tb, closed, mark), delivered)
})
