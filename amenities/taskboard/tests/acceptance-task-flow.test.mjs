// Selective v2 black-box: manager-scoped tools, owner routes and captured Core notices.
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { inProgressUnattached, row, worker } from './system/cases.mjs'
import { sessionOps } from './system/owner.mjs'
import { FIXTURE, ROUTE, STATUS, TARGET, TOOL, WAIT, FAKE_CORE, PLUGIN_ID } from './system/constants.mjs'
import { sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-pick-flow')
const DATA = Object.freeze({
  sendBack: '/api/fishball-taskboard/send-back',
  review: Object.freeze({ whatToReview: 'Check the synthetic reconciliation', howToVerify: 'Compare the current and prior reports' }),
  feedback: 'Please redo reconciliation without the archived entry',
  unblockReason: 'Wait for the fixture prerequisite to finish',
  reviewStale: 'REVIEW_STALE',
})
const wakes = async (tb, mark) => (await tb.notices(mark)).filter(({ wake }) => wake === true)
const names = (notice, id) => String(notice.text).includes(id)
const managerRequests = (tb) => tb.call('requests', { sessionId: tb.manager })
const requestText = (request) => [request.system, request.texts].join('\n')

async function assertPromptContext(tb, from, checks) {
  const requests = (await managerRequests(tb)).slice(from)
  assert.ok(requests.length > 0, 'an actual coordinator model request was captured')
  const text = requestText(requests.at(-1))
  for (const [label, fragments] of checks) {
    assert.ok(text.split('\n').some((line) => fragments.every((fragment) => line.includes(fragment))),
      'coordinator prompt includes ' + label)
  }
}
const update = (tb, id, status, extra = {}) => tb.ok(TOOL.update, { id, status, ...extra })

async function assertBatch(tb, mark, ids, evidence = []) {
  // Stabilise delivery, then count every waking message, including an unexpected second one.
  await tb.quiet()
  const found = await wakes(tb, mark)
  assert.equal(found.length, 1, 'one coordinator wake: ' + JSON.stringify(found))
  for (const id of ids) assert.ok(names(found[0], id), 'merged wake names task ' + id)
  for (const text of evidence) assert.ok(found[0].text.includes(text), 'wake delivers ' + text)
}

async function submitReview(tb, id) {
  await update(tb, id, STATUS.awaitingReview, { review: DATA.review })
  const task = await tb.task(id)
  assert.equal(task.status, STATUS.awaitingReview)
  assert.ok(task.review?.id, 'the owner decision has a review identity')
  assert.deepEqual([task.review.whatToReview, task.review.howToVerify], [DATA.review.whatToReview, DATA.review.howToVerify])
  return { taskId: id, reviewId: task.review.id, expectedVersion: task.version }
}

async function sendBack(tb, body) {
  const response = await tb.post(DATA.sendBack, { ...body, feedback: DATA.feedback })
  assert.equal(response.status, ROUTE.status.ok, response.text)
  assert.equal(response.json?.task?.status, STATUS.todo, response.text)
}

row(world, 'TBPICK-REVIEW-ST', 'owner decision', 'reviewing → Todo stores feedback, preserves the idle binding and wakes once; blank, stale and replay do not act', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('send back'))
  const remote = await worker(tb)
  const { bindingId } = await tb.attach(id, remote, TARGET.a.targetId)
  await tb.quiet()
  const submission = await tb.noticeMark()
  const body = await submitReview(tb, id)
  const before = await tb.task(id)
  const rows = await tb.call('coreWaitingRows', { source: PLUGIN_ID })
  assert.equal(rows.length, 1, 'one pending owner row')
  assert.deepEqual([rows[0].taskId, rows[0].version, rows[0].review.id], [id, before.version, body.reviewId])
  await tb.ownerTurn()
  assert.deepEqual(await wakes(tb, submission), [], 'submission and waiting are not coordinator wake causes')

  for (const feedback of [undefined, '', ' \t\n']) {
    const refused = await tb.post(DATA.sendBack, { ...body, feedback })
    assert.equal(refused.status, ROUTE.status.badRequest, refused.text)
  }
  for (const stale of [{ expectedVersion: body.expectedVersion - 1 }, { expectedVersion: body.expectedVersion + 1 }, { reviewId: 'r_fbtest_wrong' }]) {
    const refused = await tb.post(DATA.sendBack, { ...body, ...stale, feedback: DATA.feedback })
    assert.deepEqual([refused.status, refused.json?.code], [ROUTE.status.conflict, DATA.reviewStale], refused.text)
  }
  assert.deepEqual(await tb.task(id), before, 'refused decisions do not consume or mutate the review')
  assert.deepEqual(await wakes(tb, submission), [], 'refusals do not wake')
  const bridgeMark = await tb.call('coreBridgeCount')
  await sendBack(tb, body)
  // The ordinary stop immediately before the decision is unspent. No extra stop is needed to deliver it.
  await assertBatch(tb, submission, [id], [DATA.feedback])
  const after = await tb.task(id)
  assert.ok(after.version > before.version)
  assert.deepEqual(await tb.call('coreWaitingRows', { source: PLUGIN_ID }), [], 'the decided review leaves the feed')
  assert.deepEqual(after.sessions.map((s) => s.bindingId), [bindingId])
  assert.ok(JSON.stringify(after.activity).includes(DATA.feedback), 'task activity retains owner feedback')
  assert.deepEqual(await sessionOps(tb, bridgeMark), [], 'send back does not stop or release workers')
  assert.ok((await tb.call('coreBridgeCalls', { from: bridgeMark })).every(({ op }) => op === FAKE_CORE.sessionsList),
    'send back never starts or prompts the attached worker')

  const retryMark = await tb.noticeMark()
  const retry = await tb.post(DATA.sendBack, { ...body, feedback: DATA.feedback })
  assert.equal(retry.status, ROUTE.status.conflict, retry.text)
  await tb.ownerTurn()
  assert.deepEqual(await wakes(tb, retryMark), [], 'neither replay nor the same Todo version wakes again')
})

row(world, 'TBPICK-NUDGE-DT', 'passive Todo / active in progress', 'new and edited Todo never start Fishball; an independently started turn includes Todo in its prompt', async (tb) => {
  const mark = await tb.noticeMark()
  const todo = await tb.addOne(FIXTURE.title('new passive Todo'))
  const newTitle = FIXTURE.title('edited passive Todo')
  await tb.ok(TOOL.update, { id: todo, title: newTitle })
  const from = (await managerRequests(tb)).length
  await tb.ownerTurn()
  assert.deepEqual(await wakes(tb, mark), [], 'no wake from either Todo version or the stop')
  await assertPromptContext(tb, from, [['the edited passive Todo', [todo, newTitle]]])
  const working = await inProgressUnattached(tb, 'active work')
  await assertBatch(tb, mark, [working])
})

row(world, 'TBPICK-NUDGE-ST', 'busy → settled', 'review feedback and a dependency unlock merge after stop; unlocked blocked work stays active and reports dependency current state', async (tb) => {
  const reviewing = await inProgressUnattached(tb, 'merge review')
  const review = await submitReview(tb, reviewing)
  const prerequisite = await inProgressUnattached(tb, 'merge prerequisite')
  const waiting = await inProgressUnattached(tb, 'merge blocked')
  await update(tb, waiting, STATUS.blocked, { block: { reason: DATA.unblockReason, hook: { kind: 'dependency', taskId: prerequisite } } })
  await tb.quiet()
  const session = { sessionId: tb.manager }
  await tb.call('startTurn', { ...session, holdAt: 1 })
  try {
    assert.ok(await until(() => tb.call('held', session), WAIT.untilMs, WAIT.pollMs), 'precondition: active coordinator turn')
    const mark = await tb.noticeMark()
    const todo = await tb.addOne(FIXTURE.title('merge passive Todo'))
    await sendBack(tb, review)
    await update(tb, prerequisite, STATUS.done)
    await tb.taskWhen(waiting, (t) => t.status === STATUS.blocked && t.block?.unlockedAt, 'completed dependency unlocks without changing status')
    assert.deepEqual(await wakes(tb, mark), [], 'events accumulate without waking a busy manager')
    await tb.call('release', session)
    await assertBatch(tb, mark, [reviewing, waiting], [DATA.feedback])
    const delivered = await tb.noticeMark()
    const prior = await tb.task(prerequisite)
    const reopened = await tb.post(ROUTE.reopen, { taskId: prerequisite, expectedVersion: prior.version, instruction: 'Reopen the prerequisite fixture' })
    assert.equal(reopened.status, ROUTE.status.ok, reopened.text)
    await assertBatch(tb, delivered, [prerequisite])
    const repeated = await tb.noticeMark()
    const from = (await managerRequests(tb)).length
    await tb.ownerTurn()
    await assertBatch(tb, repeated, [waiting])
    await assertPromptContext(tb, from, [
      ['the passive Todo created while busy', [todo]],
      ['the dependency in its current Todo state', [prerequisite, STATUS.todo]],
    ])
    const [later] = await wakes(tb, repeated)
    assert.ok(!later.text.includes(DATA.feedback), 'do not redeliver the accepted review feedback')
    const task = await tb.task(waiting)
    assert.ok(task.status === STATUS.blocked && task.block?.unlockedAt, 'reopened dependency does not re-lock a consumed hook')
  } finally {
    if (await tb.call('held', session)) await tb.call('release', session)
  }
})
