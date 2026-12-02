// Installed Task Board, exercised through manager tools, existing owner routes and the core waiting-provider seam.
import assert from 'node:assert/strict'
import test from 'node:test'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { refused, updateAt, worker } from './system/cases.mjs'
import { APPROVE, CODE, FAKE_CORE, OWNER, ROUTE, STATUS, TARGET, TOOL, V2, WAIT } from './system/constants.mjs'
import { bodyOf, drop, dropAnswer, refusedRoute, reopen, reopenBodyOf } from './system/owner.mjs'
import { Taskboard, worldOptions } from './system/world.mjs'

const WAITING = Object.freeze({ source: 'fishball-taskboard', sendBack: '/api/fishball-taskboard/send-back' })
const FEEDBACK = 'Please verify the second transfer\nand explain the discrepancy.'
const LABELS = Object.freeze({ pending: 'Persist pending task', drop: 'Drop pending task' })
const projection = ({ id: taskId, title, version, review }) => ({ id: review.id, taskId, title, version, review })

async function assertRows(tb, expected) {
  let rows
  const ok = await until(async () => {
    rows = await tb.call('coreWaiting', { source: WAITING.source })
    return Array.isArray(rows) && rows.length === expected.length && expected.every((row) => rows.some((item) => item.id === row.id && item.version === row.version))
  }, WAIT.untilMs, WAIT.pollMs)
  assert.ok(ok, 'committed Waiting for you rows: ' + JSON.stringify({ rows, expected }))
  assert.deepEqual(rows.map(({ id, taskId, title, version, review }) => ({ id, taskId, title, version, review: { id: review.id, whatToReview: review.whatToReview, resultSummary: review.resultSummary } })).sort(byId),
    expected.map(({ review, ...row }) => ({ ...row, review: { id: review.id, whatToReview: review.whatToReview, resultSummary: review.resultSummary } })).sort(byId))
}
const byId = (a, b) => a.id.localeCompare(b.id)
const submit = (tb, id) => tb.ok(TOOL.update, updateAt(id, STATUS.awaitingReview))

async function startTask(tb, title) {
  const id = await tb.addOne(title)
  const { bindingId } = await tb.attach(id, await worker(tb), TARGET.a.targetId)
  // The review has no live remote worker dependence, so restart can exercise the persisted task alone.
  await tb.ok(TOOL.detach, { taskId: id, bindingId })
  return id
}

const lifecycle = scenario('tb-waiting-review-restart', [
  async (boot, facts) => {
    const tb = new Taskboard(await boot(worldOptions()))
    await tb.startManager()
    const a = await startTask(tb, LABELS.pending)
    const b = await startTask(tb, LABELS.drop)
    assert.equal(await tb.call('coreWatchWaiting', { source: WAITING.source }), true, 'Task Board registers a live review feed')
    await assertRows(tb, [])
    const invalid = { ...updateAt(a, STATUS.awaitingReview), review: { ...V2.review, resultSummary: OWNER.blank } }
    refused(await tb.tool(TOOL.update, invalid), CODE.invalidInput)
    await assertRows(tb, [])

    await submit(tb, a)
    await submit(tb, b)
    const pending = projection(await tb.task(a))
    await assertRows(tb, [pending, projection(await tb.task(b))])
    dropAnswer(await drop(tb, await bodyOf(tb, b)), b)
    await assertRows(tb, [pending])
    const reopened = await reopen(tb, await reopenBodyOf(tb, b))
    assert.equal(reopened.status, ROUTE.status.ok, reopened.text)
    await assertRows(tb, [pending])
    const frames = await tb.call('coreWaitingFrames')
    const expectedSizes = [1, 2, 1]
    const sizes = frames.map((rows) => rows.length).filter((size, index, all) => index === 0 || size !== all[index - 1])
    assert.deepEqual(sizes, expectedSizes, 'the live subscription observed only the committed arrivals and Drop; invalid and reopened work never enters the feed')
    Object.assign(facts, { manager: tb.manager, pending })
  },
  async (boot, { manager, pending }) => {
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: manager } })))
    await tb.startManager(manager)
    await assertRows(tb, [pending])
    const id = pending.taskId
    const decision = { taskId: id, reviewId: pending.id, expectedVersion: pending.version }
    const reject = (feedback) => tb.post(WAITING.sendBack, { ...decision, feedback })
    await tb.quiet()
    const mark = await tb.noticeMark()
    for (const blank of ['', OWNER.blank]) refusedRoute(await reject(blank), ROUTE.status.badRequest, CODE.invalidInput)
    await assertRows(tb, [pending])
    assert.deepEqual(await tb.noticesOf(id, mark), [], 'a refused decision does not notify Fishball')

    const sentBack = await reject(FEEDBACK)
    assert.equal(sentBack.status, ROUTE.status.ok, sentBack.text)
    assert.equal((await tb.task(id)).status, STATUS.todo)
    await assertRows(tb, [])
    await tb.ownerTurn()
    assert.equal((await reject(FEEDBACK)).status, ROUTE.status.conflict)
    await tb.ownerTurn()
    const wakes = (await tb.noticesOf(id, mark)).filter(({ wake }) => wake === true)
    assert.equal(wakes.length, 1, 'Reject wakes Fishball once; later turns or retry do not re-wake: ' + JSON.stringify(wakes))
    assert.ok(wakes[0].text.includes(FEEDBACK.split('\n')[0]), 'wake carries the owner feedback')

    const { bindingId } = await tb.attach(id, await worker(tb), TARGET.a.targetId)
    await tb.ok(TOOL.detach, { taskId: id, bindingId })
    await submit(tb, id)
    const fresh = projection(await tb.task(id))
    assert.notEqual(fresh.id, pending.id)
    await assertRows(tb, [fresh])
    assert.equal((await tb.post(APPROVE.route, decision)).status, ROUTE.status.conflict, 'the old decision cannot consume the new row')
    await assertRows(tb, [fresh])
    const approved = await tb.post(APPROVE.route, { taskId: id, reviewId: fresh.id, expectedVersion: fresh.version })
    assert.equal(approved.status, ROUTE.status.ok, approved.text)
    assert.equal((await tb.task(id)).status, STATUS.done)
    await assertRows(tb, [])
  },
])

test('Waiting review follows committed task state across decisions, Drop/Reopen and a restart', { timeout: WAIT.testMs }, async () => {
  assert.ifError((await lifecycle()).error)
})
