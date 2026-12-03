// Item 4 and 6 system regressions through the manager tools and connector inventory.
import assert from 'node:assert/strict'
import { row, sessionOf, setWorker, worker } from './system/cases.mjs'
import { FIXTURE, SESSION_STATE, STATUS, TARGET, TOOL } from './system/constants.mjs'
import { sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-pick-binding')
const DATA = Object.freeze({ time: '2099-01-01T00:00:00Z', reason: 'Wait until the fixture is available',
  review: Object.freeze({ whatToReview: 'Current fixture output', howToVerify: 'Compare the report totals' }) })
const add = (tb, label) => tb.addOne(FIXTURE.title(label))
const claim = (id, sessionId) => ({ taskId: id, sessionId, target: TARGET.a.targetId })

row(world, 'TBPICK-BIND-DT', '0 / 1 / 2 claims', 'allow one attachment; identical retry is idempotent; rival claim refused until detach', async (tb) => {
  const left = await add(tb, 'binding owner')
  const right = await add(tb, 'rival claim')
  const sessionId = await worker(tb)
  const first = await tb.attach(left, sessionId, TARGET.a.targetId)
  const before = await tb.task(left)
  const retry = await tb.attach(left, sessionId, TARGET.a.targetId)
  assert.equal(retry.bindingId, first.bindingId, 'retry keeps the original binding identity')
  const afterRetry = await tb.task(left)
  assert.deepEqual([afterRetry.version, afterRetry.status, afterRetry.sessions], [before.version, before.status, before.sessions])
  const refused = await tb.tool(TOOL.attach, claim(right, sessionId))
  assert.deepEqual([refused?.ok, refused?.code], [false, 'SESSION_ALREADY_BOUND'], JSON.stringify(refused))
  assert.equal((await tb.task(right)).status, STATUS.todo, 'rival claim is atomic')
  assert.deepEqual((await tb.task(right)).sessions, [])
  await tb.ok(TOOL.detach, { taskId: left, bindingId: first.bindingId })
  const second = await tb.attach(right, sessionId, TARGET.a.targetId)
  assert.notEqual(second.bindingId, first.bindingId, 'historical attachment no longer occupies the session')
  assert.deepEqual((await tb.task(left)).sessions, [])
  assert.equal(sessionOf(await tb.task(right), sessionId)?.bindingId, second.bindingId)
})

for (const [label, status, extra] of [
  ['locked blocker', STATUS.blocked, { block: { reason: DATA.reason, hook: { kind: 'time', at: DATA.time } } }],
  ['owner review', STATUS.awaitingReview, { review: DATA.review }],
]) {
  row(world, 'TBPICK-RUN-ST', label, 'verified running returns an open task to In progress even with a prior ' + label, async (tb) => {
    const id = await add(tb, label)
    const sessionId = await worker(tb, { pendingInteraction: false })
    await tb.attach(id, sessionId, TARGET.a.targetId)
    await tb.ok(TOOL.update, { id, status, ...extra })
    const before = await tb.task(id)
    assert.equal(before.status, status)
    const mark = await tb.noticeMark()
    await setWorker(tb, sessionId, { running: true, pendingInteraction: false })
    const after = await tb.taskWhen(id, (task) => task.status === STATUS.inProgress && sessionOf(task, sessionId)?.state === SESSION_STATE.running)
    assert.ok(after.version > before.version)
    await tb.ownerTurn()
    assert.deepEqual((await tb.noticesOf(id, mark)).filter(({ wake }) => wake), [], 'already-running task is not an active nudge candidate')
  })
}
