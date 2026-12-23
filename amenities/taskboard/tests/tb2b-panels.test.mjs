/**
 * TB2b panels / Q10 viewer scope tests (requirement 6): projected feedback and review cards carry
 * top-level live projectId = task's current project_id (including p_default); the card updates when
 * the task moves; viewer filtering by card scope follows the Q10 rule; review and feedback answers
 * still route to the owning manager/task Session and never wake main for a non-Default Project;
 * archived Project cards remain listed and answerable from main.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { NAMESPACE } from '../src/constants/host.js'
import { REVIEW_CARD } from '../src/constants/presentation.js'
import { registerPanels } from '../src/panels.js'
import { TB2B, STATUS, json, openTb2b } from './tb2b/world.mjs'

const A = TB2B.project.a.id
const B = TB2B.project.b.id
const CHILD = TB2B.project.child.id
const P_DEFAULT = TB2B.defaultProject
const REVIEW_KEY = NAMESPACE + ':review'
const FEEDBACK_KEY = NAMESPACE + ':feedback'
const ACCEPT = REVIEW_CARD.copy.en.option.final
const STEP_APPROVE = REVIEW_CARD.copy.en.option.step
const SEND_BACK = REVIEW_CARD.copy.en.option.sendBack
const completionKey = (reviewId) => 'owner:' + reviewId
const feedbackBlock = () => ({ reason: 'fbtest ask', hook: { kind: 'userFeedback', question: { question: 'fbtest go?' } } })

function panelsOn(w) {
  const waiting = new Map()
  const instance = {
    waiting: {
      register(key, provider) {
        waiting.set(key, provider)
        return () => { if (waiting.get(key) === provider) waiting.delete(key) }
      },
    },
    ui: { targets: { list: () => [] } },
    bridge: () => ({ call: async () => ({ ok: true }) }),
  }
  const disposers = registerPanels({
    instance, current: () => instance, store: w.store,
    onBoard: (fn) => w.store.onChange(() => fn()),
    stateOf: () => 'idle', now: w.now, logger: { warn: () => {} }, owner: () => w.service,
  })
  return {
    waiting, review: waiting.get(REVIEW_KEY), feedback: waiting.get(FEEDBACK_KEY),
    dispose() { for (const release of disposers) { try { release?.() } catch { /* dispose */ } } },
  }
}

const descendantsOf = (projects, projectId) => {
  const allowed = new Set()
  const walk = (id) => {
    if (allowed.has(id)) return
    allowed.add(id)
    for (const project of projects) if (project.parent_project_id === id) walk(project.id)
  }
  walk(projectId)
  return allowed
}

/** The core waiting.list(viewer)/questions(viewer) Q10 filter restated from the requirement. */
function visibleTo(cards, viewer, projects) {
  if (viewer === undefined || viewer.role === 'main') return cards
  if (viewer.role !== 'project') return []
  const scope = descendantsOf(projects, viewer.projectId)
  return cards.filter((card) => scope.has(card.projectId))
}

const allProjectCards = (panels) => [...panels.review.questions.list(), ...panels.feedback.questions.list()]

test('TB2b-PANEL-PROJ-01 projected review (final and step) and feedback cards expose top-level live projectId (p_default included) and update on move with onChange', async (t) => {
  const w = await openTb2b(t)
  const panels = panelsOn(w)
  t.after(() => panels.dispose())
  assert.ok(panels.review && panels.feedback, 'precondition: review and feedback providers registered')

  // Review task in A, default task review, feedback task in A, step review task in CHILD.
  const reviewA = await w.add(A, TB2B.title('panel review A'))
  const reviewIdA = await w.fileReview(reviewA)
  const reviewDefault = await w.add(P_DEFAULT, TB2B.title('panel review default'))
  const reviewDefaultId = await w.fileReview(reviewDefault)
  const feedbackA = await w.add(A, TB2B.title('panel feedback A'), { status: STATUS.blocked, block: feedbackBlock() })
  const feedbackCardId = w.task(feedbackA).block.hook.requestId
  const stepTask = await w.add(CHILD, TB2B.title('panel step review child'), { procedure: { name: 'p', stages: [{ steps: [{ name: 'R1', review: true }] }] } })
  const step = w.task(stepTask).procedure.stages[0].steps[0]
  await w.attach(stepTask, TB2B.worker('panel-step'), { stepId: step.id })
  const filed = await w.step({ taskId: stepTask, stepId: step.id, action: 'done', review: TB2B.review('panel-step') })
  assert.equal(filed?.ok, true, 'precondition: step review filed: ' + json(filed))
  const stepReviewId = w.task(stepTask).procedure.stages[0].steps[0].review_record.id
  await w.tick()
  await w.flush()

  const reviews = panels.review.questions.list()
  const feedback = panels.feedback.questions.list()
  for (const [label, cardId, projectId] of [
    ['final review A', reviewIdA, A], ['final review p_default', reviewDefaultId, P_DEFAULT], ['step review child', stepReviewId, CHILD],
  ]) {
    const card = reviews.find((item) => item.cardId === cardId)
    assert.ok(card, label + ': card listed: ' + json(reviews.map((r) => r.cardId)))
    assert.equal(card.projectId, projectId, label + ': top-level card.projectId is current task project: ' + json(card))
    assert.equal(card.question.projectId, undefined, label + ': projectId not nested inside question')
  }
  const fCard = feedback.find((item) => item.cardId === feedbackCardId)
  assert.ok(fCard, 'feedback card listed: ' + json(feedback.map((c) => c.cardId)))
  assert.equal(fCard.projectId, A, 'feedback card top-level projectId A: ' + json(fCard))
  assert.equal(fCard.question.projectId, undefined, 'feedback projectId not nested inside question')

  // Live update: review card A -> B, feedback card A -> B, and p_default move.
  let reviewChanges = 0
  let feedbackChanges = 0
  const offReview = panels.review.onChange(() => { reviewChanges += 1 })
  const offFeedback = panels.feedback.onChange(() => { feedbackChanges += 1 })
  t.after(() => { offReview?.(); offFeedback?.() })
  await w.update({ id: reviewA, project_id: B, expectedVersion: w.task(reviewA).version })
  await w.update({ id: feedbackA, project_id: B, expectedVersion: w.task(feedbackA).version })
  await w.update({ id: reviewDefault, project_id: A, expectedVersion: w.task(reviewDefault).version })
  await w.tick()
  await w.flush()
  assert.ok(reviewChanges >= 1, 'review provider onChange fired on move')
  assert.ok(feedbackChanges >= 1, 'feedback provider onChange fired on move')
  assert.equal(panels.review.questions.list().find((item) => item.cardId === reviewIdA)?.projectId, B, 'review card projectId live B')
  assert.equal(panels.feedback.questions.list().find((item) => item.cardId === feedbackCardId)?.projectId, B, 'feedback card projectId live B')
  assert.equal(panels.review.questions.list().find((item) => item.cardId === reviewDefaultId)?.projectId, A, 'p_default review moved to A live projectId A')
  // Move back into Default: projectId is p_default.
  await w.update({ id: reviewA, project_id: P_DEFAULT, expectedVersion: w.task(reviewA).version })
  await w.tick()
  assert.equal(panels.review.questions.list().find((item) => item.cardId === reviewIdA)?.projectId, P_DEFAULT, 'moved into Default card projectId p_default')
})

test('TB2b-PANEL-MOVE-01 the feedback provider reports a move of any open task once, also one without a card of its own (core places a task Session\'s card by the task\'s Project); a note, a title or a status change of such a task is not reported', async (t) => {
  const w = await openTb2b(t)
  const panels = panelsOn(w)
  t.after(() => panels.dispose())
  const plain = await w.add(A, TB2B.title('panel plain task'))
  await w.tick()
  await w.flush()
  assert.deepEqual(panels.feedback.questions.list(), [], 'precondition: no feedback card')
  let changes = 0
  const off = panels.feedback.onChange(() => { changes += 1 })
  t.after(() => off?.())
  for (const [what, args, expected] of [
    ['a note', { id: plain, note: 'fbtest note' }, 0],
    ['a title', { id: plain, title: TB2B.title('panel plain task renamed') }, 0],
    ['a move', { id: plain, project_id: B }, 1],
    ['a note after the move', { id: plain, note: 'fbtest another note' }, 0],
    ['a move to the default Project', { id: plain, project_id: P_DEFAULT }, 1],
    ['a move back', { id: plain, project_id: A }, 1],
    ['a status', { id: plain, status: STATUS.awaitingReview, review: TB2B.review('panel plain') }, 0],
  ]) {
    changes = 0
    await w.update({ ...args, expectedVersion: w.task(plain).version })
    await w.tick()
    await w.flush()
    assert.equal(changes, expected, what)
  }
})

test('TB2b-PANEL-Q10-01 viewer scope filter: main all incl p_default; Project viewer own+descendants only; child excludes parent/sibling/Default; task viewer none', async (t) => {
  const w = await openTb2b(t)
  const panels = panelsOn(w)
  t.after(() => panels.dispose())
  const mkReview = async (projectId, label) => {
    const id = await w.add(projectId, TB2B.title('scope review ' + label))
    const reviewId = await w.fileReview(id)
    return reviewId
  }
  const rA = await mkReview(A, 'A')
  const rChild = await mkReview(CHILD, 'child')
  const rB = await mkReview(B, 'B')
  const rDefault = await mkReview(P_DEFAULT, 'default')
  const fChildTask = await w.add(CHILD, TB2B.title('scope feedback child'), { status: STATUS.blocked, block: feedbackBlock() })
  const fA = w.task(fChildTask).block.hook.requestId
  await w.tick()
  await w.flush()
  const projects = w.doc().projects
  const cards = allProjectCards(panels)
  const ids = (list) => list.map((card) => card.cardId).sort()
  // Main sees all cards (including p_default).
  assert.deepEqual(ids(visibleTo(cards, undefined, projects)), ids(cards), 'main (undefined viewer) sees all cards')
  assert.deepEqual(ids(visibleTo(cards, { role: 'main' }, projects)), ids(cards), 'main role viewer sees all cards')
  assert.ok(visibleTo(cards, undefined, projects).some((card) => card.projectId === P_DEFAULT), 'main sees Default cards')
  // Project A sees own A + descendant child, never sibling B or Default.
  const seenA = ids(visibleTo(cards, { role: 'project', projectId: A }, projects))
  assert.deepEqual(seenA, [rA, rChild, fA].sort(), 'Project A sees A + CHILD cards only: ' + json(seenA))
  assert.equal(seenA.includes(rB) || seenA.includes(rDefault), false, 'Project A sees no sibling B or Default')
  // Child sees only own subtree (child card, never parent A/sibling B/Default).
  const seenChild = ids(visibleTo(cards, { role: 'project', projectId: CHILD }, projects))
  assert.deepEqual(seenChild, [rChild, fA].sort(), 'Child sees only its own card(s): ' + json(seenChild))
  assert.equal(seenChild.includes(rA) || seenChild.includes(rB) || seenChild.includes(rDefault), false, 'Child never sees parent/sibling/Default')
  // Sibling B sees only B.
  assert.deepEqual(ids(visibleTo(cards, { role: 'project', projectId: B }, projects)), [rB], 'Project B sees only B')
  // Task viewer sees none (and neither does a card-less/none viewer).
  assert.deepEqual(visibleTo(cards, { role: 'task', taskId: 't_fbtest' }, projects), [], 'task viewer sees no review/feedback cards')
  assert.deepEqual(visibleTo(cards, { role: 'task' }, projects), [], 'role task viewer sees none')
})

test('TB2b-PANEL-ANSWER-01 review card answers route to owning Project manager / task Session as required and never wake main for non-Default; card leaves list', async (t) => {
  const w = await openTb2b(t)
  const panels = panelsOn(w)
  t.after(() => panels.dispose())
  const cardOf = (reviewId) => panels.review.questions.list().find((card) => card.cardId === reviewId)
  const answer = async (reviewId, selected, custom) => {
    await panels.review.questions.onAnswer({ cardId: reviewId, questionId: reviewId, selected, ...(custom === undefined ? {} : { custom }) })
    await w.flush()
    await w.tick()
    await w.flush()
  }
  // 1) Accept on non-Default unbound task -> completion to Project A via enqueueForProject; no main wake.
  const acceptTask = await w.add(A, TB2B.title('panel accept A'))
  const acceptReview = await w.fileReview(acceptTask)
  // 2) Step approve card in A -> non-waking information fact to Project A.
  const stepTask = await w.add(A, TB2B.title('panel step A'), { procedure: { name: 'p', stages: [{ steps: [{ name: 'R1', review: true }] }] } })
  const step = w.task(stepTask).procedure.stages[0].steps[0]
  await w.attach(stepTask, TB2B.worker('panel-answer-step'), { stepId: step.id })
  await w.step({ taskId: stepTask, stepId: step.id, action: 'done', review: TB2B.review('panel-step') })
  const stepReview = w.task(stepTask).procedure.stages[0].steps[0].review_record.id
  // 3) Send back on non-Default unbound task -> instruction to Project A.
  const backA = await w.add(A, TB2B.title('panel back A'))
  const backAReview = await w.fileReview(backA)
  // 4) Send back on non-Default bound task -> instruction to task lane only.
  const backBound = await w.add(A, TB2B.title('panel back bound'))
  const boundSession = await w.bindTask(backBound, TB2B.taskSession('panel-back'))
  const backBoundReview = await w.fileReview(backBound)
  // 5) Accept on Default task -> completion to p_default via enqueueForProject.
  const defTask = await w.add(P_DEFAULT, TB2B.title('panel accept default'))
  const defReview = await w.fileReview(defTask)
  await w.tick()
  await w.flush()

  let mark = w.mark()
  assert.equal(cardOf(acceptReview)?.projectId, A)
  await answer(acceptReview, [ACCEPT])
  let since = w.since(mark)
  let events = since.projectCalls.filter((call) => call.projectId === A).flatMap((call) => call.events.filter((event) => event.key === completionKey(acceptReview)).map((event) => ({ call, event })))
  assert.equal(events.length, 1, 'review accept event on Project A: ' + json(since.projectCalls))
  assert.deepEqual([events[0].call.projectId, events[0].call.taskId], [A, null], 'closed accept completion uses project-level null stamp')
  assert.equal(events[0].event.wake, true)
  assert.deepEqual(since.mainCalls, [], 'answering from main never wakes main for non-Default review accept')
  assert.equal(cardOf(acceptReview), undefined, 'accepted card leaves the list')

  mark = w.mark()
  assert.equal(cardOf(stepReview)?.question.question.includes('Approve'), true, 'precondition: step review card carries Approve label: ' + cardOf(stepReview)?.question?.question)
  await answer(stepReview, [STEP_APPROVE])
  since = w.since(mark)
  events = since.projectCalls.filter((call) => call.projectId === A).flatMap((call) => call.events.filter((event) => event.key === completionKey(stepReview)).map((event) => ({ call, event })))
  assert.equal(events.length, 1, 'step review approve info fact on Project A: ' + json(since.projectCalls))
  assert.deepEqual([events[0].call.projectId, events[0].call.taskId], [A, stepTask])
  assert.equal(events[0].event.wake, false, 'step approve answer info fact non-waking')
  assert.deepEqual(since.mainCalls, [], 'step approve answer never wakes main')
  assert.equal(cardOf(stepReview), undefined, 'step review card leaves the list')

  mark = w.mark()
  const fbA = 'fbtest panel back A feedback'
  await answer(backAReview, [SEND_BACK], fbA)
  since = w.since(mark)
  events = since.projectCalls.filter((call) => call.projectId === A).flatMap((call) => call.events.filter((event) => event.key === completionKey(backAReview)).map((event) => ({ call, event })))
  assert.equal(events.length, 1, 'send back unbound A instruction on Project A: ' + json(since.projectCalls))
  assert.deepEqual([events[0].call.projectId, events[0].call.taskId], [A, backA])
  assert.equal(events[0].event.payloadRef.instruction, true)
  assert.ok(String(events[0].event.summary).includes(fbA))
  assert.deepEqual(since.mainCalls, [], 'send back answer from main never wakes main for non-Default')
  assert.equal(cardOf(backAReview), undefined, 'sent-back card leaves the list')

  mark = w.mark()
  const fbBound = 'fbtest panel back bound feedback'
  await answer(backBoundReview, [SEND_BACK], fbBound)
  since = w.since(mark)
  const lane = since.laneCalls.filter((call) => call.taskId === backBound).flatMap((call) => call.events)
  assert.equal(lane.length, 1, 'send back bound task instruction on its task lane: ' + json(since.laneCalls))
  assert.equal(lane[0].key, completionKey(backBoundReview))
  assert.equal(lane[0].payloadRef.instruction, true)
  assert.deepEqual(since.projectCalls.filter((call) => call.events.some((event) => event.key === completionKey(backBoundReview))), [], 'bound send back not sent to Project manager lane')
  assert.deepEqual(since.mainCalls, [], 'bound send back answer never wakes main')
  assert.equal(lane[0].payloadRef.projectId ?? undefined, undefined, 'task-lane instruction carries no Project manager address')

  mark = w.mark()
  assert.equal(cardOf(defReview)?.projectId, P_DEFAULT)
  await answer(defReview, [ACCEPT])
  since = w.since(mark)
  events = since.projectCalls.filter((call) => call.projectId === P_DEFAULT).flatMap((call) => call.events.filter((event) => event.key === completionKey(defReview)).map((event) => ({ call, event })))
  assert.equal(events.length, 1, 'Default review accept completion via p_default: ' + json(since.projectCalls))
  assert.deepEqual([events[0].call.projectId, events[0].call.taskId], [P_DEFAULT, null], 'Default closed completion uses p_default with null stamp')
  assert.deepEqual(since.mainCalls, [], 'Default accept with callback uses p_default, not manager.enqueueWake')
})

test('TB2b-PANEL-ANSWER-02 feedback card answers unlock the block and derive a wake to own task Session if present else owning Project manager; Default -> p_default; no main wake for non-Default', async (t) => {
  const w = await openTb2b(t)
  const panels = panelsOn(w)
  t.after(() => panels.dispose())
  const feedbackCardOf = (taskId) => panels.feedback.questions.list().find((card) => card.cardId === (w.task(taskId)?.block?.hook?.requestId ?? '__missing__'))
  const answerFeedback = async (cardId, text = 'fbtest yes') => {
    await panels.feedback.questions.onAnswer({ cardId, questionId: cardId, selected: [text] })
    await w.flush()
    await w.tick()
    await w.flush()
  }
  // A unbound blocked feedback.
  const unboundA = await w.add(A, TB2B.title('panel feedback unbound A'), { status: STATUS.blocked, block: feedbackBlock() })
  // A bound blocked feedback.
  const boundA = await w.add(A, TB2B.title('panel feedback bound A'))
  const boundSession = await w.bindTask(boundA, TB2B.taskSession('panel-feedback'))
  await w.tick()
  await w.flush()
  await w.update({ id: boundA, status: STATUS.blocked, block: feedbackBlock() })
  // Default unbound blocked feedback.
  const defaultTask = await w.add(P_DEFAULT, TB2B.title('panel feedback default'), { status: STATUS.blocked, block: feedbackBlock() })
  await w.tick()
  await w.flush()

  // Unbound A: unlock derives manager wake to Project A.
  let card = feedbackCardOf(unboundA)
  assert.ok(card, 'precondition: unbound A feedback card listed')
  assert.equal(card.projectId, A)
  let mark = w.mark()
  const cardIdA = card.cardId
  await answerFeedback(cardIdA)
  let since = w.since(mark)
  assert.equal(w.task(unboundA).block.unlockedAt != null, true, 'unbound A feedback answer unlocked the block')
  assert.equal(w.task(unboundA).block.resolution?.answer?.selected?.[0], 'fbtest yes', 'answer stored as resolution evidence')
  let events = since.projectCalls.filter((call) => call.projectId === A).flatMap((call) => call.events.filter((event) => event.payloadRef?.taskIds?.includes(unboundA)).map((event) => ({ call, event })))
  assert.equal(events.length, 1, 'unbound feedback answer derives one project-lane wake to A: ' + json(since.projectCalls))
  assert.deepEqual([events[0].call.projectId, events[0].call.taskId], [A, unboundA])
  assert.equal(events[0].event.wake, true)
  assert.equal(events[0].event.payloadRef.projectId, A)
  assert.deepEqual(since.mainCalls, [], 'unbound non-Default feedback answer never wakes main')
  assert.deepEqual(since.laneCalls.filter((call) => call.taskId === unboundA), [], 'unbound task has no task lane')
  assert.equal(feedbackCardOf(unboundA), undefined, 'answered feedback card leaves list')

  // Bound A: unlock derives task-lane wake to own task Session only.
  card = feedbackCardOf(boundA)
  assert.ok(card, 'precondition: bound A feedback card listed')
  assert.equal(card.projectId, A)
  mark = w.mark()
  const cardIdBound = card.cardId
  await answerFeedback(cardIdBound, 'fbtest bound yes')
  since = w.since(mark)
  assert.equal(w.task(boundA).block.unlockedAt != null, true, 'bound A feedback answer unlocked the block')
  const lane = since.laneCalls.filter((call) => call.taskId === boundA).flatMap((call) => call.events)
  assert.ok(lane.length >= 1 && lane.some((event) => event.wake === true && event.payloadRef?.taskIds?.includes(boundA)), 'bound feedback answer wakes own task lane: ' + json(since.laneCalls))
  assert.deepEqual(since.projectCalls.filter((call) => call.events.some((event) => event.payloadRef?.taskIds?.includes(boundA))), [], 'bound feedback answer never goes to Project manager lane')
  assert.deepEqual(since.mainCalls, [], 'bound feedback answer never wakes main')
  assert.equal(feedbackCardOf(boundA), undefined, 'bound feedback card leaves list')

  // Default unbound: p_default via enqueueForProject.
  card = feedbackCardOf(defaultTask)
  assert.ok(card && card.projectId === P_DEFAULT, 'precondition: Default feedback card with p_default projectId: ' + json(card))
  mark = w.mark()
  const cardIdDefault = card.cardId
  await answerFeedback(cardIdDefault, 'fbtest default yes')
  since = w.since(mark)
  assert.equal(w.task(defaultTask).block.unlockedAt != null, true, 'Default feedback answer unlocked the block')
  events = since.projectCalls.filter((call) => call.projectId === P_DEFAULT).flatMap((call) => call.events.filter((event) => event.payloadRef?.taskIds?.includes(defaultTask)).map((event) => ({ call, event })))
  assert.equal(events.length, 1, 'Default feedback answer derives p_default wake: ' + json(since.projectCalls))
  assert.deepEqual([events[0].call.projectId, events[0].call.taskId], [P_DEFAULT, defaultTask])
  assert.equal(events[0].event.payloadRef.projectId, P_DEFAULT)
  assert.deepEqual(since.mainCalls, [], 'Default feedback with callback does not call manager.enqueueWake')
})

test('TB2b-PANEL-ARCHIVE-01 archived Project card stays listed and answerable from main; answer routes to the archived Project lane, never main', async (t) => {
  const w = await openTb2b(t)
  const task = await w.add(A, TB2B.title('archived project card'))
  const reviewId = await w.fileReview(task)
  await w.tick()
  await w.flush()
  w.archiveProject(A)
  const panels = panelsOn(w)
  t.after(() => panels.dispose())
  assert.equal(w.service.view().projects.find((project) => project.id === A)?.archived, true, 'precondition: Project A archived in core state')
  const card = panels.review.questions.list().find((item) => item.cardId === reviewId)
  assert.ok(card, 'archived Project review card is still listed (no archive filter/withdrawal)')
  assert.equal(card.projectId, A, 'archived Project card keeps its projectId scope')
  const mark = w.mark()
  await panels.review.questions.onAnswer({ cardId: reviewId, questionId: reviewId, selected: [ACCEPT] })
  await w.flush()
  await w.tick()
  await w.flush()
  const since = w.since(mark)
  const events = since.projectCalls.filter((call) => call.projectId === A && call.events.some((event) => event.key === completionKey(reviewId)))
  assert.equal(events.length, 1, 'answer still delivered to archived Project A lane (core queues/holds it): ' + json(since.projectCalls))
  assert.equal(events[0].taskId, null, 'closed completion on archived Project uses project-level null stamp')
  assert.deepEqual(events[0].events[0].payloadRef.taskIds, [task], 'payloadRef still names the completed task')
  assert.deepEqual(since.mainCalls, [], 'answer to archived Project never wakes main')
  assert.equal(panels.review.questions.list().find((item) => item.cardId === reviewId), undefined, 'answered card is gone after decision')
})
