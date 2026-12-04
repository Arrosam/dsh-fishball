// Black-box: manager-scoped tools, owner routes and captured Core notices. Send back's own decision table lives in
// send-back.test.mjs; here it is one of the owner instructions merged into a settled stop.
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { inProgressUnattached, row } from './system/cases.mjs'
import { FIXTURE, PROJECT, ROUTE, SEND_BACK, STATUS, TOOL, WAIT, WAKE_TEXT } from './system/constants.mjs'
import { sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-pick-flow')
const DATA = Object.freeze({
  review: Object.freeze({ whatToReview: 'Check the synthetic reconciliation', howToVerify: 'Compare the current and prior reports' }),
  feedback: 'Please redo reconciliation without the archived entry',
  unblockReason: 'Wait for the fixture prerequisite to finish',
  reopen: 'Reopen the prerequisite fixture',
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
  return { taskId: id, reviewId: task.review.id }
}

async function sendBack(tb, body) {
  const response = await tb.post(SEND_BACK.route, { ...body, feedback: DATA.feedback })
  assert.equal(response.status, ROUTE.status.ok, response.text)
  assert.equal(response.json?.task?.status, STATUS.todo, response.text)
}

row(world, 'TBPICK-NUDGE-DT', 'passive Todo / active in progress', 'new and edited Todo never start Fishball; an independently started turn lists the Todo with its id, title and (V3) Project id', async (tb) => {
  const mark = await tb.noticeMark()
  const todo = await tb.addOne(FIXTURE.title('new passive Todo'))
  const newTitle = FIXTURE.title('edited passive Todo')
  await tb.ok(TOOL.update, { id: todo, title: newTitle })
  const from = (await managerRequests(tb)).length
  await tb.ownerTurn()
  assert.deepEqual(await wakes(tb, mark), [], 'no wake from either Todo version or the stop')
  await assertPromptContext(tb, from, [['the edited passive Todo', [todo, newTitle, PROJECT.defaultId]]])
  const working = await inProgressUnattached(tb, 'active work')
  await assertBatch(tb, mark, [working])
})

row(world, 'TBPICK-NUDGE-ST', 'busy → settled', '(updated, PW) send-back feedback and a dependency unlock merge into one wake after the busy turn; the next completed stop wakes once more for all standing conditions (the sent-back and reopened todo tasks with the owner\'s words, the unlocked block with its own entry), while the prompt still lists the reopened dependency as Todo', async (tb) => {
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
    // PW R3: the stop must fall outside the gap of the setup's wakes; inside it, the owner's feedback would go alone at
    // once and spend the stop (the unlocked block then waits for the next stop).
    await tb.wakeGap()
    await tb.call('release', session)
    await assertBatch(tb, mark, [reviewing, waiting], [DATA.feedback])
    const delivered = await tb.noticeMark()
    const prior = await tb.task(prerequisite)
    const reopened = await tb.post(ROUTE.reopen, { taskId: prerequisite, expectedVersion: prior.version, instruction: DATA.reopen })
    assert.equal(reopened.status, ROUTE.status.ok, reopened.text)
    await assertBatch(tb, delivered, [prerequisite])
    const repeated = await tb.noticeMark()
    const from = (await managerRequests(tb)).length
    await tb.ownerTurn()
    // PW R1 b c, R2: every standing condition wakes again after a completed stop.
    await assertBatch(tb, repeated, [reviewing, waiting, prerequisite], [DATA.feedback, JSON.stringify(DATA.reopen), WAKE_TEXT.blocked])
    await assertPromptContext(tb, from, [
      ['the passive Todo created while busy', [todo, PROJECT.defaultId]],
      ['the dependency in its current Todo state', [prerequisite, PROJECT.defaultId]],
    ])
    const task = await tb.task(waiting)
    assert.ok(task.status === STATUS.blocked && task.block?.unlockedAt, 'reopened dependency does not re-lock a consumed hook')
  } finally {
    if (await tb.call('held', session)) await tb.call('release', session)
  }
})