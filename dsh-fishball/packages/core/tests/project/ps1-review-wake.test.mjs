/**
 * PS1 owner-review wake regressions (real core + real taskboard composition).
 *
 * Answering a pending review row from main (the viewing conversation that shows all cards) must apply the
 * owner decision promptly: the task becomes done, the owning Project session is woken/resumed and receives
 * the completion fact without any additional coordinator input, and main is neither woken nor copied for a
 * non-Default task. Default tasks wake main as root Project session. Send back and feedback answers route
 * to the owning Project lane, never the viewer; settled answers stay settled across restart; duplicate and
 * stale submissions are refused.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { PS1, copyRecordsOf, entryCardIds, frameCardOf, roundOf, uiModel, withPs1Restart, withPs1World } from './ps1-world.mjs'
import { waitFor, waitIdle } from './p4-world.mjs'

const P = PS1.defaultProject
const labelsOf = (card) => card.questions[0].options.map((option) => option.label)
const acceptAnswer = (card) => ({ id: card.questions[0].id, selected: [labelsOf(card)[0]] })
const sendBackAnswer = (card, feedback) => ({ id: card.questions[0].id, selected: [labelsOf(card)[1]], custom: feedback })
const feedbackAnswer = (card, text) => ({ id: card.questions[0].id, selected: [], custom: text })
const textOf = (event) => (event?.data?.content ?? []).filter((block) => block?.type === 'text').map((block) => block.text).join('\n')
const completionText = (title, taskId) => 'Task board: Review approved ' + JSON.stringify(title) + ' (task ' + taskId + '). Task is done. This is information only; no further work is requested.'
const completionEvents = (log, title, taskId) => log.filter((event) => event.type === 'user/message' && textOf(event).includes(completionText(title, taskId)))

test('PS1-REVIEW-MAIN-ACCEPT-WAKE-01 Accept from main on a non-Default review row wakes the owning Project promptly, completes the task, delivers the completion fact to the Project and never wakes or copies main', { timeout: 180000 }, async (t) => {
  await withPs1World(t, { taskSessions: false, wakeQuietSeconds: 0 }, async (w) => {
    const A = await w.createProject('fbtest main accept wake')
    // Another open card from the same issuer (Project A session) keeps its round open until the review row's
    // projected answer still finishes the round and wakes Project A promptly; the remaining card stays answerable.
    const openCardId = await w.projectCard(A.id, 'fbtest remaining open Project card?')
    const task = await w.addTask(A.id, 'fbtest main accept wake task')
    const reviewId = await w.fileReview(A.id, task.taskId)
    const frame = await w.frame()
    const review = frameCardOf(frame, reviewId, 'Project A review row')
    assert.equal(review.source, PS1.source.review, 'real taskboard review provider row')
    assert.deepEqual([review.projectId, review.sessionId], [A.id, A.sessionId], 'review row carries current projectId A and the owning Project session')
    assert.equal(entryCardIds(frame, w.mainId).includes(reviewId), true, 'main sees the Project A review row')
    assert.equal(entryCardIds(frame, A.sessionId).includes(reviewId), true, 'Project A sees its own review row')
    assert.equal(entryCardIds(frame, w.mainId).includes(openCardId), true, 'main also sees the open Project A card')
    assert.equal(entryCardIds(frame, A.sessionId).includes(openCardId), true, 'Project A sees its open Project card')
    const roundDeckId = roundOf(frame, A.sessionId).deckId
    for (const entry of uiModel().entriesOf(frame, A.sessionId).filter((item) => [reviewId, openCardId].includes(item.card.cardId))) {
      assert.equal(entry.deckId, roundDeckId, 'Project A card ' + entry.card.cardId + ' is answerable at the shared issuer round')
    }
    const before = { main: w.requestsOf(w.mainId), A: w.requestsOf(A.sessionId) }
    const mainLogBefore = await w.logOf(w.mainId)
    const answered = await w.answer(review, roundOf(frame, A.sessionId).deckId, [acceptAnswer(review)])
    assert.equal(answered.status, 200, 'Accept from main accepted: ' + answered.text)
    assert.equal(answered.json?.ok, true, 'Accept from main ok: ' + answered.text)
    // No other input is sent: the deck-close wake itself must resume and run the owning Project A turn.
    await w.waitRequest(A.sessionId, before.A, 'Accept from main wakes owning Project A promptly without another input')
    await waitFor(async () => (await w.taskOf(task.taskId)).status === 'done', { label: 'Project A task completed by main Accept' })
    const done = await w.taskOf(task.taskId)
    assert.equal(done.project_id, A.id, 'task stays in owning Project A')
    assert.equal(done.approvedReview?.whatToReview, PS1.review.whatToReview, 'review approval applied on the task')
    assert.equal(done.approvedReview?.howToVerify, PS1.review.howToVerify, 'review verification recorded on the task')
    const agentA = await waitFor(() => w.raw.ctx.agents.get(A.sessionId), { label: 'Project A agent live' })
    await waitFor(async () => completionEvents(await w.logOf(A.sessionId), task.title, task.taskId).length > 0, { label: 'completion fact delivered to the owning Project A session' })
    await waitIdle(agentA, 'Project A idle after completion fact')
    await w.quiet()
    assert.equal(w.requestsOf(w.mainId), before.main, 'non-Default Accept never wakes main')
    const aLog = await w.logOf(A.sessionId)
    const completions = completionEvents(aLog, task.title, task.taskId)
    assert.equal(completions.length, 1, 'completion fact delivered exactly once to the owning Project A log: ' + JSON.stringify(aLog.filter((event) => event.type === 'user/message').map(textOf)))
    const mainLog = await w.logOf(w.mainId)
    assert.equal(completionEvents(mainLog, task.title, task.taskId).length, 0, 'main receives no copy of the Project completion fact')
    assert.equal(mainLog.filter((event) => event.type === 'user/message').length, mainLogBefore.filter((event) => event.type === 'user/message').length, 'main log gets no answer/completion user message')
    assert.equal(copyRecordsOf(mainLog).some((copy) => copy.taskId === task.taskId), false, 'no task Q&A copy lands in main for the Project task')

    // The settled row is gone from every scope; stale and duplicate submissions are refused.
    const after = await w.frame()
    assert.equal(after.cards.some((card) => card.cardId === reviewId), false, 'settled review row gone from the global frame')
    for (const viewer of [w.mainId, A.sessionId]) assert.equal(entryCardIds(after, viewer).includes(reviewId), false, 'settled review row gone from viewer deck: ' + viewer)
    assert.equal(entryCardIds(after, w.mainId).includes(openCardId), true, 'remaining open Project card stays answerable from main')
    assert.equal(entryCardIds(after, A.sessionId).includes(openCardId), true, 'remaining open Project card stays answerable in Project A')
    assert.equal(typeof roundOf(after, A.sessionId).deckId, 'string', 'remaining open card has an issuer round after the projected answer closed the prior round')
    const stale = await w.answer(review, 'fbtest-stale-review-deck', [acceptAnswer(review)])
    assert.equal(stale.status, 409, 'stale review submission refused as conflict: ' + stale.text)
    const duplicate = await w.answer(review, roundOf(frame, A.sessionId).deckId, [acceptAnswer(review)])
    assert.equal(duplicate.status, 409, 'duplicate accepted answer refused as conflict: ' + duplicate.text)
    assert.equal(completionEvents(await w.logOf(A.sessionId), task.title, task.taskId).length, 1, 'refused duplicates deliver no second completion fact')

    // Send back from main on another Project A task also wakes owning Project A and not main.
    const backTask = await w.addTask(A.id, 'fbtest send back from main')
    await w.fileReview(A.id, backTask.taskId)
    const frameBack = await w.frame()
    const backRow = frameCardOf(frameBack, (await w.taskOf(backTask.taskId)).review.id, 'Project A send-back row')
    const beforeBack = { main: w.requestsOf(w.mainId), A: w.requestsOf(A.sessionId) }
    const backAnswered = await w.answer(backRow, roundOf(frameBack, A.sessionId).deckId, [sendBackAnswer(backRow, 'fbtest feedback from main')])
    assert.equal(backAnswered.status, 200, 'Send back from main accepted: ' + backAnswered.text)
    await w.waitRequest(A.sessionId, beforeBack.A, 'Send back from main wakes owning Project A promptly')
    await waitFor(async () => (await w.taskOf(backTask.taskId)).status === 'in_progress', { label: 'Project A task sent back to in_progress' })
    await w.quiet()
    assert.equal(w.requestsOf(w.mainId), beforeBack.main, 'non-Default Send back never wakes main')
    await waitFor(async () => (await w.logOf(A.sessionId)).some((event) => event.type === 'user/message' && textOf(event).includes('Review sent back') && textOf(event).includes(backTask.title)), { label: 'Send back instruction/fact reaches owning Project A' })
    await w.quiet()

    // A feedback row answered from main routes to the owning Project A lane, never main.
    const feedback = await w.addFeedbackTask(A.id, 'fbtest feedback from main')
    const frameFeedback = await w.frame()
    const feedbackRow = frameCardOf(frameFeedback, feedback.cardId, 'Project A feedback row')
    assert.deepEqual([feedbackRow.projectId, feedbackRow.sessionId], [A.id, A.sessionId], 'feedback row carries current projectId A and owning Project session')
    assert.equal(entryCardIds(frameFeedback, w.mainId).includes(feedback.cardId), true, 'main sees the Project A feedback row')
    const beforeFeedback = { main: w.requestsOf(w.mainId), A: w.requestsOf(A.sessionId) }
    const feedbackAnswered = await w.answer(feedbackRow, roundOf(frameFeedback, A.sessionId).deckId, [feedbackAnswer(feedbackRow, 'fbtest feedback answer from main')])
    assert.equal(feedbackAnswered.status, 200, 'feedback answer from main accepted: ' + feedbackAnswered.text)
    await w.waitRequest(A.sessionId, beforeFeedback.A, 'feedback answer from main wakes owning Project A')
    await waitFor(async () => !(await w.frame()).cards.some((card) => card.cardId === feedback.cardId), { label: 'feedback row settled after answer from main' })
    await w.quiet()
    assert.equal(w.requestsOf(w.mainId), beforeFeedback.main, 'feedback answer from main never wakes main')
    assert.equal(copyRecordsOf(await w.logOf(w.mainId)).some((copy) => copy.taskId === feedback.taskId), false, 'feedback answer leaves no copy in main')

    // The remaining Project-issued card answered from main goes to its issuer Project A lane, never main.
    const openFrame = await w.frame()
    const openCard = frameCardOf(openFrame, openCardId, 'remaining open Project card')
    const beforeOpen = { main: w.requestsOf(w.mainId), A: w.requestsOf(A.sessionId) }
    const openAnswered = await w.answer(openCard, roundOf(openFrame, A.sessionId).deckId, [{ id: openCard.questions[0].id, selected: [], custom: 'fbtest remaining Project card answer' }])
    assert.equal(openAnswered.status, 200, 'Project card answer from main accepted: ' + openAnswered.text)
    await w.waitRequest(A.sessionId, beforeOpen.A, 'Project card answer from main wakes owning Project A')
    await waitFor(async () => !(await w.frame()).cards.some((card) => card.cardId === openCardId), { label: 'remaining Project card settled after answer from main' })
    await w.quiet()
    assert.equal(w.requestsOf(w.mainId), beforeOpen.main, 'Project card answer from main never wakes main')
    assert.ok((await w.logOf(A.sessionId)).some((event) => event.type === 'user/message' && textOf(event).includes('fbtest remaining Project card answer')), 'Project card answer delivered to owning Project A lane')
    assert.equal(JSON.stringify(await w.logOf(w.mainId)).includes('fbtest remaining Project card answer'), false, 'Project card answer is not copied to main')
  })
})

test('PS1-REVIEW-MAIN-ACCEPT-DEFAULT-01 Accept from main on a Default Project review row completes the task and wakes main as root Project session, with the completion fact in main log and no Project lane wake', { timeout: 180000 }, async (t) => {
  await withPs1World(t, { taskSessions: false, wakeQuietSeconds: 0 }, async (w) => {
    const A = await w.createProject('fbtest default accept control')
    const task = await w.addTask(P, 'fbtest default accept wake task')
    const reviewId = await w.fileReview(P, task.taskId)
    const frame = await w.frame()
    const review = frameCardOf(frame, reviewId, 'Default review row')
    assert.deepEqual([review.source, review.projectId, review.sessionId], [PS1.source.review, P, w.mainId], 'Default review row scope p_default resolves to main')
    assert.equal(entryCardIds(frame, w.mainId).includes(reviewId), true, 'main sees the Default review row')
    assert.equal(entryCardIds(frame, A.sessionId).includes(reviewId), false, 'a Project conversation never sees a Default row')
    const before = { main: w.requestsOf(w.mainId), A: w.requestsOf(A.sessionId) }
    const answered = await w.answer(review, roundOf(frame, w.mainId).deckId, [acceptAnswer(review)])
    assert.equal(answered.status, 200, 'Default Accept from main accepted: ' + answered.text)
    await w.waitRequest(w.mainId, before.main, 'Default Accept from main wakes main as root Project session')
    await waitFor(async () => (await w.taskOf(task.taskId)).status === 'done', { label: 'Default task completed by main Accept' })
    const done = await w.taskOf(task.taskId)
    assert.equal(done.project_id, P, 'Default task stays in p_default')
    assert.equal(done.approvedReview?.whatToReview, PS1.review.whatToReview, 'Default review approval applied on the task')
    await waitFor(async () => completionEvents(await w.logOf(w.mainId), task.title, task.taskId).length > 0, { label: 'Default completion fact delivered to main' })
    await waitIdle(w.mainAgent, 'main idle after Default completion fact')
    await w.quiet()
    assert.equal(w.requestsOf(A.sessionId), before.A, 'non-routed Project A is not woken by the Default decision')
    const mainLog = await w.logOf(w.mainId)
    assert.equal(completionEvents(mainLog, task.title, task.taskId).length, 1, 'Default completion fact delivered once to main as root Project session')
    assert.ok(mainLog.some((event) => event.type === 'user/message' && textOf(event).includes('Review approved') && textOf(event).includes(task.title)), 'main log carries the Default completion fact')
    assert.equal(completionEvents(await w.logOf(A.sessionId), task.title, task.taskId).length, 0, 'control Project A gets no Default completion copy')
    const after = await w.frame()
    assert.equal(after.cards.some((card) => card.cardId === reviewId), false, 'Default review row settled and gone')
  })
})

test('PS1-REVIEW-ANSWER-RESTART-01 a settled main Accept stays done with one completion fact across a cold restart and duplicate/stale submissions remain refused', { timeout: 180000 }, async (t) => {
  const submissionId = randomUUID()
  await withPs1Restart(t, { taskSessions: false, wakeQuietSeconds: 0 }, async (w) => {
    const A = await w.createProject('fbtest restart accept')
    const task = await w.addTask(A.id, 'fbtest restart accept task')
    const reviewId = await w.fileReview(A.id, task.taskId)
    const frame = await w.frame()
    const review = frameCardOf(frame, reviewId, 'restart review row')
    const deckId = roundOf(frame, A.sessionId).deckId
    const before = { main: w.requestsOf(w.mainId), A: w.requestsOf(A.sessionId) }
    const answered = await w.answer(review, deckId, [acceptAnswer(review)], submissionId)
    assert.equal(answered.status, 200, 'Accept accepted before restart: ' + answered.text)
    await w.waitRequest(A.sessionId, before.A, 'Project A woken before restart')
    await waitFor(async () => (await w.taskOf(task.taskId)).status === 'done', { label: 'task done before restart' })
    await waitFor(async () => completionEvents(await w.logOf(A.sessionId), task.title, task.taskId).length === 1, { label: 'completion fact delivered before restart' })
    await w.quiet()
    return { projectId: A.id, sessionId: A.sessionId, taskId: task.taskId, title: task.title, review, deckId, submissionId }
  }, async (w, persisted) => {
    const { projectId, sessionId, taskId, title, review, deckId, submissionId } = persisted
    const task = await w.taskOf(taskId)
    assert.equal(task.status, 'done', 'accepted task stays done after cold restart')
    assert.equal(task.project_id, projectId, 'task keeps its owning Project after cold restart')
    assert.deepEqual([task.approvedReview?.whatToReview, task.approvedReview?.howToVerify], [PS1.review.whatToReview, PS1.review.howToVerify], 'approved review persists across restart')
    const frame = await w.frame()
    assert.equal(frame.cards.some((card) => card.cardId === review.cardId), false, 'settled review row stays gone after cold restart')
    assert.equal(entryCardIds(frame, w.mainId).includes(review.cardId), false, 'settled row absent from main deck after restart')
    assert.equal(entryCardIds(frame, sessionId).includes(review.cardId), false, 'settled row absent from Project deck after restart')
    assert.equal(completionEvents(await w.logOf(sessionId), title, taskId).length, 1, 'completion fact is not duplicated by the restart')
    assert.equal(completionEvents(await w.logOf(w.mainId), title, taskId).length, 0, 'main still holds no completion copy after restart')
    assert.equal(w.requestsOf(sessionId), 0, 'restart does not resume Project A without input')
    // A stale round and a duplicate submission against the settled row are still refused after restart.
    const stale = await w.answer(review, 'fbtest-restart-stale-deck', [acceptAnswer(review)], submissionId)
    assert.equal(stale.status, 409, 'stale deckId refused after restart: ' + stale.text)
    const duplicate = await w.answer(review, deckId, [acceptAnswer(review)], randomUUID())
    assert.equal(duplicate.status, 409, 'duplicate answer with a new submissionId refused after restart: ' + duplicate.text)
    assert.equal(completionEvents(await w.logOf(sessionId), title, taskId).length, 1, 'refused duplicate still leaves one completion fact')
    assert.equal(w.requestsOf(sessionId), 0, 'refused duplicates do not resume Project A')
  })
})
