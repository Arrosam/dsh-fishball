// DESIGN §41.2, L01: only a final owner acceptance turns a live review into read-only evidence.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { APPROVE, FAKE_CORE, FIXTURE, OWNER, PROCEDURE, REVIEW_CARD, REVIEW_DECISION, ROUTE, SEND_BACK, STATUS, TOOL, WAIT } from './system/constants.mjs'
import { row } from './system/cases.mjs'
import { activityHas, refusedRoute } from './system/owner.mjs'
import { inReview, reviewStep, stepsOf, taskWith } from './system/procedures.mjs'
import { answerReview, reviewCard, reviewCards } from './system/waiting.mjs'
import { sharedWorld, Taskboard, worldOptions } from './system/world.mjs'

const { option } = REVIEW_CARD
const A = Object.freeze({ whatToReview: 'WHAT-A', howToVerify: 'HOW-A' })
const OLD = Object.freeze({ whatToReview: 'WHAT-OLD', howToVerify: 'HOW-OLD' })
const NEW = Object.freeze({ whatToReview: 'WHAT-NEW', howToVerify: 'HOW-NEW' })
const B = Object.freeze({ whatToReview: 'WHAT-B', howToVerify: 'HOW-B' })
const FEEDBACK = Object.freeze({ accept: 'OWNER-ACCEPT', revise: 'OWNER-REVISE' })
const pending = async (tb) => (await reviewCards(tb)).map((card) => card.cardId)

async function submit(tb, id, review) {
  await tb.ok(TOOL.update, { id, status: STATUS.awaitingReview, review })
  const task = await tb.task(id)
  assert.equal(task.status, STATUS.awaitingReview)
  assert.equal(task.approvedReview, undefined)
  assert.ok(task.review?.id)
  assert.equal((await reviewCard(tb, id))?.cardId, task.review.id)
  return task.review.id
}

async function acceptA(tb) {
  const id = await tb.addOne(FIXTURE.title('L01 A'))
  const reviewId = await submit(tb, id, A)
  await answerReview(tb, reviewId, { selected: [option.final], custom: FEEDBACK.accept })
  const done = await tb.task(id)
  assert.equal(done.status, STATUS.done)
  assert.ok(activityHas(done, FEEDBACK.accept), 'the owner note was submitted separately')
  return { id, reviewId, done }
}

function accepted(task, evidence) {
  assert.equal(task.status, STATUS.done)
  assert.equal(task.review, undefined)
  assert.deepEqual(task.approvedReview, evidence, 'only the two submitted fields, not the decision or review identity')
}

const cold = scenario('tb-approved-review-cold', [
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions()))
    await tb.startManager()
    f.manager = tb.manager
    f.manual = await tb.addOne(FIXTURE.title('manual done'))
    await tb.ok(TOOL.update, { id: f.manual, status: STATUS.done })
    f.discard = await tb.addOne(FIXTURE.title('discard'))
    await submit(tb, f.discard, OLD)
    await tb.ok(TOOL.update, { id: f.discard, status: STATUS.dropped })
    f.id = (await acceptA(tb)).id
    assert.deepEqual(await pending(tb), [])
  },
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
    await tb.startManager(f.manager)
    f.board = await tb.board()
    f.byId = await tb.task(f.id)
    f.pending = await pending(tb)
  },
])

caseTest('L01-1', 'cold projection', 'the board and ID query retain only WHAT-A / HOW-A with no pending decision', { timeout: WAIT.testMs }, async () => {
  const f = await cold()
  assert.ifError(f.error)
  const task = (id) => f.board.tasks.find((t) => t.id === id)
  assert.deepEqual(f.pending, [])
  for (const id of [f.manual, f.discard]) assert.equal(task(id).approvedReview, undefined)
  accepted(task(f.id), A)
  accepted(f.byId, A)
})

const world = sharedWorld('tb-approved-review')
row(world, 'L01-2', 'spent review ID', 'neither owner route can add a second decision or change the version or evidence', async (tb) => {
  const { id, reviewId, done } = await acceptA(tb)
  const decisions = (task) => task.activity.filter((a) => a.kind === OWNER.ownerKind && a.text.includes(APPROVE.ownerText))
  assert.equal(decisions(done).length, 1)
  // A missing panel card silently ignores answers. Replay via the owner routes at the CURRENT version to test refusal, not staleness.
  for (const [route, fields] of [[APPROVE.route, { expectedVersion: done.version }], [SEND_BACK.route, { feedback: FEEDBACK.revise }]]) {
    const r = await tb.post(route, { taskId: id, reviewId, ...fields })
    refusedRoute(r, ROUTE.status.conflict, REVIEW_DECISION.statusChanged)
    const after = await tb.task(id)
    assert.equal(after.version, done.version)
    assert.deepEqual(after.approvedReview, done.approvedReview)
    assert.deepEqual(decisions(after), decisions(done))
    assert.deepEqual(after.activity, done.activity)
  }
  accepted(done, A)
})

row(world, 'L01-3', 'rework and isolation', 'only the replacement is retained; B keeps its original actionable review', async (tb) => {
  const a = await tb.addOne(FIXTURE.title('rework A'))
  const b = await tb.addOne(FIXTURE.title('neighbor B'))
  const old = await submit(tb, a, OLD)
  const neighbor = await submit(tb, b, B)
  await answerReview(tb, old, { selected: [option.sendBack], custom: FEEDBACK.revise })
  const returned = await tb.task(a)
  assert.deepEqual([returned.status, returned.review, returned.approvedReview], [STATUS.inProgress, undefined, undefined])
  assert.deepEqual(await pending(tb), [neighbor])
  const fresh = await submit(tb, a, NEW)
  assert.notEqual(fresh, old)
  await answerReview(tb, fresh, { selected: [option.final] })
  assert.deepEqual(await pending(tb), [neighbor])
  const other = await tb.task(b)
  assert.deepEqual([other.status, other.review.id, other.approvedReview], [STATUS.awaitingReview, neighbor, undefined])
  assert.deepEqual((await reviewCard(tb, b)).question.options.map((o) => o.label), [option.final, option.sendBack])
  accepted(await tb.task(a), NEW)
})

row(world, 'L01-step', 'step approval', 'approving a procedure step is not a final owner acceptance', async (tb) => {
  const name = 'Review step'
  const id = await taskWith(tb, 'L01 procedure', [[reviewStep(name)], ['Next']])
  const { recordId } = await inReview(tb, id, name)
  await answerReview(tb, recordId, { selected: [option.step] })
  const task = await tb.task(id)
  assert.equal(stepsOf(task)[name].decision, PROCEDURE.decision.approved)
  assert.equal(task.approvedReview, undefined)
})
