/**
 * PS1 W11 real-composition tests, written from the requirements only.
 *
 * Boots the real core main row + real taskboard row (ps1-world.mjs); the review and feedback rows are the real
 * taskboard panels registered through the real taskboard row/service, read from core's real asks frame through
 * the real UI asks model, and answered through core's real asks answer route. Covers:
 * - W11 rows: each review/feedback row carries its task's CURRENT project_id and resolves to the owning
 *   Project session (p_default -> main); main sees all rows, a Project conversation its own + descendants only
 *   (parent sees child/grandchild, child excludes parent/sibling, unrelated excludes others, task/unknown none).
 * - W11 routing (taskSessions default false): Accept and Send back of a non-Default task reach the owning
 *   Project session's lane and never main's; answering from main or a parent Project conversation still reaches
 *   the owning Project; Default tasks route to main.
 * - W11 moves: moving a task between Projects updates the row's live project_id, viewer scope and answer routing.
 * - W11 opt-in taskSessions true: a bound task's Accept wakes its owning Project session and completes the task,
 *   Send back goes to its task session's instruction lane, and bound feedback wakes its task session; never main.
 * - Regression: Accept on a bound task with an open task-issued card withdraws that card; Accept concurrent with a
 *   held Task Board close settles without deadlock or lost updates, owning Project only, never main.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PS1, entryCardIds, frameCardOf, roundOf, uiModel, withPs1World } from './ps1-world.mjs'
import { waitFor } from './p4-world.mjs'

const P = PS1.defaultProject
const sorted = (list) => [...list].sort()
const labelsOf = (card) => card.questions[0].options.map((option) => option.label)
const acceptAnswer = (card) => ({ id: card.questions[0].id, selected: [labelsOf(card)[0]] })
const sendBackAnswer = (card, feedback) => ({ id: card.questions[0].id, selected: [labelsOf(card)[1]], custom: feedback })
const feedbackAnswer = (card, text) => ({ id: card.questions[0].id, selected: [], custom: text })
const cardIdsOf = (frame, viewer, only) => entryCardIds(frame, viewer).filter((id) => only.includes(id))
/**
 * The lane woken by an owner answer is first woken by the answer's own delivery to the issuer round; the task's
 * status change follows asynchronously (a final Accept commits done only after its close is fully recorded, L04/L09),
 * measured 0.2-1.5 s after that wake on origin/staging and on this branch alike. A fixed quiet() after the wake races
 * it under load, so each check waits for the committed status (or the delivered text) before its quiet window; the
 * quiet window then also covers the later completion fact for the "never woke" checks.
 */
const statusIs = (w, taskId, status) => async () => (await w.taskOf(taskId))?.status === status
/** A promise bounded by a timer that is cleared when it settles (no dangling timer keeps the test alive). */
async function bounded(promise, ms, label) {
  let timer
  try {
    return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out: ' + label)), ms) })])
  } finally { clearTimeout(timer) }
}

test('PS1-W11-ROWS-SCOPE-01 real TB panels on the real frame: review and feedback rows carry live project_id and follow the Q10 subtree scope (main all incl Default)', { timeout: 180000 }, async (t) => {
  await withPs1World(t, { taskSessions: false }, async (w) => {
    const A = await w.createProject('fbtest A')
    const B = await w.createProject('fbtest B', A.id)
    const C = await w.createProject('fbtest C', B.id)
    const D = await w.createProject('fbtest D', A.id)
    const E = await w.createProject('fbtest E')
    const projects = { A, B, C, D, E }
    const reviewRows = {}
    for (const [name, project] of Object.entries(projects)) {
      const task = await w.addTask(project.id, 'fbtest review row ' + name)
      const reviewId = await w.fileReview(project.id, task.taskId)
      reviewRows[name] = { taskId: task.taskId, cardId: reviewId, projectId: project.id, sessionId: project.sessionId }
    }
    const defaultReviewTask = await w.addTask(P, 'fbtest review row Default')
    const defaultReviewId = await w.fileReview(P, defaultReviewTask.taskId)
    reviewRows.Default = { taskId: defaultReviewTask.taskId, cardId: defaultReviewId, projectId: P, sessionId: w.mainId }

    const feedbackRows = {}
    for (const name of ['A', 'B', 'C']) {
      const task = await w.addFeedbackTask(projects[name].id, 'feedback row ' + name)
      feedbackRows[name] = { taskId: task.taskId, cardId: task.cardId, projectId: projects[name].id, sessionId: projects[name].sessionId }
    }
    const defaultFeedback = await w.addFeedbackTask(P, 'feedback row Default')
    feedbackRows.Default = { taskId: defaultFeedback.taskId, cardId: defaultFeedback.cardId, projectId: P, sessionId: w.mainId }

    const frame = await w.frame()
    for (const [name, row] of Object.entries(reviewRows)) {
      const card = frameCardOf(frame, row.cardId, name + ' review row')
      assert.equal(card.source, PS1.source.review, name + ': real taskboard review provider row')
      assert.equal(card.projectId, row.projectId, name + ': review row carries the task current project_id')
      assert.equal(card.sessionId, row.sessionId, name + ': review row resolves to the owning Project session (p_default -> main)')
      assert.equal(card.questions[0].id, row.cardId, name + ': review question id is the review id')
      assert.equal(card.questions.length, 1, name + ': one review question')
      const labels = labelsOf(card)
      assert.equal(labels.length, 2, name + ': Accept and Send back options: ' + JSON.stringify(labels))
      assert.equal(card.questions[0].options[1].needsNote, true, name + ': Send back needs note')
    }
    for (const [name, row] of Object.entries(feedbackRows)) {
      const card = frameCardOf(frame, row.cardId, name + ' feedback row')
      assert.equal(card.source, PS1.source.feedback, name + ': real taskboard feedback provider row')
      assert.equal(card.projectId, row.projectId, name + ': feedback row carries the task current project_id')
      assert.equal(card.sessionId, row.sessionId, name + ': feedback row resolves to the owning Project session (p_default -> main)')
      assert.equal(card.questions[0].id, row.cardId, name + ': feedback question id is its card id')
    }

    const allRows = sorted([...Object.values(reviewRows).map((row) => row.cardId), ...Object.values(feedbackRows).map((row) => row.cardId)])
    const rowsFor = (viewer) => cardIdsOf(frame, viewer, allRows)
    assert.deepEqual(rowsFor(w.mainId), allRows, 'main sees every review and feedback row including Default')
    const { A: rA, B: rB, C: rC, D: rD, E: rE, Default: rDef } = Object.fromEntries(Object.entries(reviewRows).map(([k, v]) => [k, v.cardId]))
    const { A: fA, B: fB, C: fC, Default: fDef } = Object.fromEntries(Object.entries(feedbackRows).map(([k, v]) => [k, v.cardId]))
    assert.deepEqual(rowsFor(A.sessionId), sorted([rA, rB, rC, rD, fA, fB, fC]), 'root Project A sees own + descendant rows, never E or Default')
    assert.deepEqual(rowsFor(B.sessionId), sorted([rB, rC, fB, fC]), 'child B sees own + grandchild rows, never parent A/sibling D/E/Default')
    assert.deepEqual(rowsFor(C.sessionId), sorted([rC, fC]), 'grandchild C sees own rows only')
    assert.deepEqual(rowsFor(D.sessionId), [rD], 'sibling D sees its own row only')
    assert.deepEqual(rowsFor(E.sessionId), [rE], 'unrelated E sees its own row only')
    for (const sessionId of ['fbtest-unknown-session', 'session-fbtest-not-a-project-or-task']) {
      assert.deepEqual(rowsFor(sessionId), [], 'task/unknown conversation sees no review/feedback rows')
    }
    assert.ok(rowsFor(A.sessionId).includes(rDef) === false && rowsFor(A.sessionId).includes(fDef) === false, 'Default rows stay out of Project conversation A')
    const model = uiModel()
    for (const entry of model.entriesOf(frame, A.sessionId).filter((item) => allRows.includes(item.card.cardId))) {
      assert.equal(typeof entry.deckId, 'string', 'in-scope row is answerable at its issuer round: ' + entry.card.cardId)
      assert.equal(entry.deckId, roundOf(frame, entry.card.sessionId).deckId, 'entry deckId is the issuer session round')
    }
    assert.equal(model.roundsOf(frame, A.sessionId).some((round) => round.projectId === E.id), false, 'A rounds exclude unrelated E')
    assert.equal(model.roundsOf(frame, A.sessionId).some((round) => round.sessionId === w.mainId), false, 'A rounds exclude main round')
    assert.equal(model.roundsOf(frame, w.mainId).some((round) => round.sessionId === w.mainId), true, 'main rounds include main round')
  })
})

test('PS1-W11-ANSWER-ROUTING-01 taskSessions default false: Accept and Send back of a non-Default task wake the owning Project session only (never main or parent); Default tasks route to main', { timeout: 180000 }, async (t) => {
  await withPs1World(t, { taskSessions: false }, async (w) => {
    const A = await w.createProject('fbtest A')
    const B = await w.createProject('fbtest B', A.id)
    const D = await w.createProject('fbtest D', A.id)
    const E = await w.createProject('fbtest E')
    const counts = () => ({ main: w.requestsOf(w.mainId), A: w.requestsOf(A.sessionId), B: w.requestsOf(B.sessionId), D: w.requestsOf(D.sessionId), E: w.requestsOf(E.sessionId) })
    const assertOnlyWoke = async (before, expected, label, settled) => {
      await w.waitRequest(expected !== 'main' ? ({ A, B, D, E })[expected].sessionId : w.mainId, before[expected], label)
      await waitFor(settled, { label: label + ' settled' })
      await w.quiet()
      const after = counts()
      for (const key of Object.keys(before)) {
        if (key === expected) assert.ok(after[key] > before[key], label + ': ' + key + ' lane woke')
        else assert.equal(after[key], before[key], label + ': ' + key + ' lane did not wake')
      }
    }

    // 1) Accept on a child-B review, answered from main's conversation, wakes owning Project B only.
    const acceptTask = await w.addTask(B.id, 'fbtest accept routing child')
    assert.equal(acceptTask.taskSessionId, null, 'precondition: opt-in task session off -> no task session')
    await w.fileReview(B.id, acceptTask.taskId)
    let frame = await w.frame()
    const reviewB = frameCardOf(frame, (await w.taskOf(acceptTask.taskId)).review.id, 'child review row')
    assert.deepEqual([reviewB.projectId, reviewB.sessionId], [B.id, B.sessionId], 'child review row scope/session')
    assert.deepEqual([entryCardIds(frame, w.mainId).includes(reviewB.cardId), entryCardIds(frame, A.sessionId).includes(reviewB.cardId), entryCardIds(frame, D.sessionId).includes(reviewB.cardId)], [true, true, false], 'main and parent A see the child row; sibling D does not')
    let before = counts()
    let answered = await w.answer(reviewB, roundOf(frame, B.sessionId).deckId, [acceptAnswer(reviewB)])
    assert.equal(answered.status, 200, 'Accept child review accepted: ' + answered.text)
    await assertOnlyWoke(before, 'B', 'Accept child review', statusIs(w, acceptTask.taskId, 'done'))
    assert.equal((await w.taskOf(acceptTask.taskId)).status, 'done', 'Accept final review completes the task')

    // 2) Send back on a child-B review, answered from parent A's conversation, wakes owning Project B only (manager-addressed, no task session).
    const backTask = await w.addTask(B.id, 'fbtest sendback routing child')
    await w.fileReview(B.id, backTask.taskId)
    frame = await w.frame()
    const backB = frameCardOf(frame, (await w.taskOf(backTask.taskId)).review.id, 'child send-back row')
    assert.equal(entryCardIds(frame, A.sessionId).includes(backB.cardId), true, 'parent A conversation shows the child send-back row')
    before = counts()
    answered = await w.answer(backB, roundOf(frame, B.sessionId).deckId, [sendBackAnswer(backB, 'fbtest send back feedback from parent')])
    assert.equal(answered.status, 200, 'Send back child review accepted: ' + answered.text)
    await assertOnlyWoke(before, 'B', 'Send back child review', statusIs(w, backTask.taskId, 'in_progress'))
    assert.equal((await w.taskOf(backTask.taskId)).status, 'in_progress', 'Send back returns the task to work')
    assert.equal((await w.taskOf(backTask.taskId)).taskSessionId ?? null, null, 'default-off task has no task session; Send back is manager-addressed')

    // 3) Default task Accept routes to main (p_default root Project session); no Project lane wakes.
    const defaultAcceptTask = await w.addTask(P, 'fbtest accept routing Default')
    await w.fileReview(P, defaultAcceptTask.taskId)
    frame = await w.frame()
    const reviewDefault = frameCardOf(frame, (await w.taskOf(defaultAcceptTask.taskId)).review.id, 'Default review row')
    assert.deepEqual([reviewDefault.projectId, reviewDefault.sessionId], [P, w.mainId], 'Default review row scope p_default resolves to main')
    assert.deepEqual([entryCardIds(frame, w.mainId).includes(reviewDefault.cardId), entryCardIds(frame, A.sessionId).includes(reviewDefault.cardId), entryCardIds(frame, B.sessionId).includes(reviewDefault.cardId)], [true, false, false], 'Default row only in main')
    before = counts()
    answered = await w.answer(reviewDefault, roundOf(frame, w.mainId).deckId, [acceptAnswer(reviewDefault)])
    assert.equal(answered.status, 200, 'Default Accept accepted: ' + answered.text)
    await assertOnlyWoke(before, 'main', 'Default Accept', statusIs(w, defaultAcceptTask.taskId, 'done'))
    assert.equal((await w.taskOf(defaultAcceptTask.taskId)).status, 'done', 'Default Accept completes the task')

    // 4) Default task Send back also routes to main.
    const defaultBackTask = await w.addTask(P, 'fbtest sendback routing Default')
    await w.fileReview(P, defaultBackTask.taskId)
    frame = await w.frame()
    const backDefault = frameCardOf(frame, (await w.taskOf(defaultBackTask.taskId)).review.id, 'Default send-back row')
    before = counts()
    answered = await w.answer(backDefault, roundOf(frame, w.mainId).deckId, [sendBackAnswer(backDefault, 'fbtest default send back')])
    assert.equal(answered.status, 200, 'Default Send back accepted: ' + answered.text)
    await assertOnlyWoke(before, 'main', 'Default Send back', statusIs(w, defaultBackTask.taskId, 'in_progress'))
    assert.equal((await w.taskOf(defaultBackTask.taskId)).status, 'in_progress', 'Default Send back returns task to work')
  })
})

test('PS1-W11-MOVE-ROUTING-01 moving a review or feedback task between Projects updates its row live project_id, viewer scope and answer routing', { timeout: 180000 }, async (t) => {
  await withPs1World(t, { taskSessions: false }, async (w) => {
    const A = await w.createProject('fbtest A')
    const B = await w.createProject('fbtest B', A.id)
    const E = await w.createProject('fbtest E')
    const reviewTask = await w.addTask(A.id, 'fbtest moving review task')
    await w.fileReview(A.id, reviewTask.taskId)
    const feedbackTask = await w.addFeedbackTask(A.id, 'moving feedback task')
    let frame = await w.frame()
    const reviewA = frameCardOf(frame, (await w.taskOf(reviewTask.taskId)).review.id, 'review row A')
    const feedbackA = frameCardOf(frame, feedbackTask.cardId, 'feedback row A')
    assert.deepEqual([reviewA.projectId, reviewA.sessionId, feedbackA.projectId, feedbackA.sessionId], [A.id, A.sessionId, A.id, A.sessionId], 'initial rows scoped to A')
    assert.deepEqual([entryCardIds(frame, A.sessionId).includes(reviewA.cardId), entryCardIds(frame, E.sessionId).includes(reviewA.cardId), entryCardIds(frame, A.sessionId).includes(feedbackA.cardId), entryCardIds(frame, E.sessionId).includes(feedbackA.cardId)], [true, false, true, false], 'initial viewer scope A only')

    // Move review A -> unrelated E: row scopes live to E; E's viewer sees it, A's does not; Accept routes to E.
    await w.updateTask(A.id, reviewTask.taskId, { project_id: E.id })
    frame = await w.frame((candidate) => candidate.cards.some((card) => card.cardId === reviewA.cardId && card.projectId === E.id))
    const reviewE = frameCardOf(frame, reviewA.cardId, 'moved review row E')
    assert.deepEqual([reviewE.projectId, reviewE.sessionId], [E.id, E.sessionId], 'review row live project_id/session E')
    assert.deepEqual([entryCardIds(frame, A.sessionId).includes(reviewA.cardId), entryCardIds(frame, E.sessionId).includes(reviewA.cardId), entryCardIds(frame, w.mainId).includes(reviewA.cardId)], [false, true, true], 'moved review row leaves A viewer, enters E and main')
    const beforeE = { main: w.requestsOf(w.mainId), A: w.requestsOf(A.sessionId), B: w.requestsOf(B.sessionId), E: w.requestsOf(E.sessionId) }
    const accepted = await w.answer(reviewE, roundOf(frame, E.sessionId).deckId, [acceptAnswer(reviewE)])
    assert.equal(accepted.status, 200, 'moved review Accept accepted: ' + accepted.text)
    await w.waitRequest(E.sessionId, beforeE.E, 'moved review Accept wakes E owner')
    await waitFor(statusIs(w, reviewTask.taskId, 'done'), { label: 'moved review task completed' })
    await w.quiet()
    assert.deepEqual([w.requestsOf(w.mainId), w.requestsOf(A.sessionId), w.requestsOf(B.sessionId)], [beforeE.main, beforeE.A, beforeE.B], 'moved review Accept wakes only E, never main/A/B')
    assert.equal((await w.taskOf(reviewTask.taskId)).status, 'done', 'moved review task completed')

    // Move feedback A -> child B: row scopes live to B; parent A and B see it, E does not; answering from parent A wakes B.
    await w.updateTask(A.id, feedbackTask.taskId, { project_id: B.id })
    frame = await w.frame((candidate) => candidate.cards.some((card) => card.cardId === feedbackTask.cardId && card.projectId === B.id))
    const feedbackB = frameCardOf(frame, feedbackTask.cardId, 'moved feedback row B')
    assert.deepEqual([feedbackB.projectId, feedbackB.sessionId], [B.id, B.sessionId], 'feedback row live project_id/session B')
    assert.deepEqual([entryCardIds(frame, A.sessionId).includes(feedbackB.cardId), entryCardIds(frame, B.sessionId).includes(feedbackB.cardId), entryCardIds(frame, E.sessionId).includes(feedbackB.cardId), entryCardIds(frame, w.mainId).includes(feedbackB.cardId)], [true, true, false, true], 'moved feedback row enters parent A, B and main; leaves E')
    const beforeB = { main: w.requestsOf(w.mainId), A: w.requestsOf(A.sessionId), B: w.requestsOf(B.sessionId), E: w.requestsOf(E.sessionId) }
    const fb = await w.answer(feedbackB, roundOf(frame, B.sessionId).deckId, [feedbackAnswer(feedbackB, 'fbtest moved feedback yes')])
    assert.equal(fb.status, 200, 'moved feedback answer accepted: ' + fb.text)
    await w.waitRequest(B.sessionId, beforeB.B, 'moved feedback answer wakes owning B Project')
    await w.quiet()
    assert.deepEqual([w.requestsOf(w.mainId), w.requestsOf(A.sessionId), w.requestsOf(E.sessionId)], [beforeB.main, beforeB.A, beforeB.E], 'moved feedback answer wakes only owning B, never parent A/main/E')
    frame = await w.frame()
    assert.equal(frame.cards.some((card) => card.cardId === feedbackTask.cardId), false, 'answered feedback row settled and gone everywhere')
  })
})

test('PS1-W11-OPTOUT-TASKSESSIONS-01 taskSessions true: bound task Accept wakes its owning Project session, Send back reaches its task session instruction lane, and bound feedback wakes its task session; main never wakes', { timeout: 180000 }, async (t) => {
  await withPs1World(t, { taskSessions: true, wakeQuietSeconds: 0 }, async (w) => {
    const A = await w.createProject('fbtest A')
    const B = await w.createProject('fbtest B', A.id)

    // Accept on a bound task's final review: row scoped to A; owning Project A wakes, task completes/archives; main never.
    const acceptTask = await w.addTask(A.id, 'fbtest opt-in accept')
    assert.equal(typeof acceptTask.taskSessionId, 'string', 'precondition: opt-in task session exists')
    await w.fileReview(A.id, acceptTask.taskId)
    let frame = await w.frame()
    const reviewAccept = frameCardOf(frame, (await w.taskOf(acceptTask.taskId)).review.id, 'opt-in accept review')
    assert.deepEqual([reviewAccept.projectId, reviewAccept.sessionId], [A.id, A.sessionId], 'accept row carries current project_id A and resolves to A Project session')
    assert.deepEqual([entryCardIds(frame, A.sessionId).includes(reviewAccept.cardId), entryCardIds(frame, B.sessionId).includes(reviewAccept.cardId), entryCardIds(frame, w.mainId).includes(reviewAccept.cardId)], [true, false, true], 'A sees its accept row, child B does not, main sees all')
    const beforeAccept = { main: w.requestsOf(w.mainId), A: w.requestsOf(A.sessionId) }
    let answered = await w.answer(reviewAccept, roundOf(frame, A.sessionId).deckId, [acceptAnswer(reviewAccept)])
    assert.equal(answered.status, 200, 'opt-in Accept accepted: ' + answered.text)
    await w.waitRequest(A.sessionId, beforeAccept.A, 'opt-in Accept wakes owning Project A')
    await waitFor(statusIs(w, acceptTask.taskId, 'done'), { label: 'opt-in bound task completed by Accept' })
    await w.quiet()
    assert.equal(w.requestsOf(w.mainId), beforeAccept.main, 'opt-in non-Default Accept never wakes main')
    await waitFor(async () => !(await w.frame()).cards.some((card) => card.cardId === reviewAccept.cardId), { label: 'opt-in accept row settled' })

    // Send back on a bound task is task-session-owned (L02): the task session logs the instruction; main never wakes.
    const backTask = await w.addTask(A.id, 'fbtest opt-in send back')
    assert.equal(typeof backTask.taskSessionId, 'string', 'precondition: opt-in task session exists')
    await w.fileReview(A.id, backTask.taskId)
    frame = await w.frame()
    const reviewBack = frameCardOf(frame, (await w.taskOf(backTask.taskId)).review.id, 'opt-in send-back review')
    assert.deepEqual([reviewBack.projectId, reviewBack.sessionId], [A.id, A.sessionId], 'send-back row carries current project_id A and resolves to A Project session')
    assert.deepEqual([entryCardIds(frame, A.sessionId).includes(reviewBack.cardId), entryCardIds(frame, B.sessionId).includes(reviewBack.cardId), entryCardIds(frame, w.mainId).includes(reviewBack.cardId)], [true, false, true], 'A sees its send-back row, child B does not, main sees all')
    const beforeBack = { main: w.requestsOf(w.mainId), task: w.requestsOf(backTask.taskSessionId) }
    const backFeedback = 'fbtest opt-in send back feedback'
    answered = await w.answer(reviewBack, roundOf(frame, A.sessionId).deckId, [sendBackAnswer(reviewBack, backFeedback)])
    assert.equal(answered.status, 200, 'opt-in Send back accepted: ' + answered.text)
    await w.waitRequest(backTask.taskSessionId, beforeBack.task, 'opt-in Send back wakes the task session')
    const sendBackWakes = async () => (await w.logOf(backTask.taskSessionId)).filter((event) => event.type === 'user/message' && event.data?.source?.kind === 'fishball-wake')
    await waitFor(async () => (await sendBackWakes()).some((event) => JSON.stringify(event.data).includes(backFeedback)), { label: 'opt-in Send back instruction delivered' })
    await w.quiet()
    assert.equal(w.requestsOf(w.mainId), beforeBack.main, 'opt-in Send back never lands on main')
    const taskWakes = await sendBackWakes()
    assert.ok(taskWakes.some((event) => JSON.stringify(event.data).includes(backFeedback)), 'task session lane received the Send back instruction text')
    await waitFor(async () => (await w.taskOf(backTask.taskId)).status === 'in_progress', { label: 'opt-in Send back returns task to work' })

    // Feedback answer on a bound task wakes its task session (existing L02/C04 behavior), never main.
    const feedbackTask = await w.addFeedbackTask(A.id, 'opt-in feedback')
    assert.equal(typeof feedbackTask.taskSessionId, 'string', 'precondition: opt-in task session exists for feedback task')
    frame = await w.frame()
    const feedbackCard = frameCardOf(frame, feedbackTask.cardId, 'opt-in feedback row')
    assert.deepEqual([feedbackCard.projectId, feedbackCard.sessionId], [A.id, A.sessionId], 'feedback row carries current project_id A and resolves to A Project session')
    assert.deepEqual([entryCardIds(frame, A.sessionId).includes(feedbackCard.cardId), entryCardIds(frame, B.sessionId).includes(feedbackCard.cardId), entryCardIds(frame, w.mainId).includes(feedbackCard.cardId)], [true, false, true], 'A sees its feedback row, child B does not, main sees all')
    const beforeFeedback = { main: w.requestsOf(w.mainId), task: w.requestsOf(feedbackTask.taskSessionId) }
    answered = await w.answer(feedbackCard, roundOf(frame, A.sessionId).deckId, [feedbackAnswer(feedbackCard, 'fbtest opt-in feedback yes')])
    assert.equal(answered.status, 200, 'opt-in feedback answer accepted: ' + answered.text)
    await w.waitRequest(feedbackTask.taskSessionId, beforeFeedback.task, 'opt-in feedback wakes the task session')
    await w.quiet()
    assert.equal(w.requestsOf(w.mainId), beforeFeedback.main, 'opt-in feedback answer never lands on main')
    await waitFor(async () => !(await w.frame()).cards.some((card) => card.cardId === feedbackTask.cardId), { label: 'opt-in feedback row settled after answer' })
  })
})
test('PS1-W11-ACCEPT-WITHDRAWS-TASK-CARD-01 taskSessions true: Accept on a bound task with an open stored task-issued card completes, withdraws the task card, wakes owning Project only, never main', { timeout: 45000 }, async (t) => {
  await withPs1World(t, { taskSessions: true, wakeQuietSeconds: 0 }, async (w) => {
    const A = await w.createProject('fbtest A')
    const task = await w.addTask(A.id, 'fbtest bound task with open task card')
    assert.equal(typeof task.taskSessionId, 'string', 'precondition: opt-in task session exists')
    const taskCardId = await w.taskCard(task, 'FBTEST-W11 regression open task-issued question?')
    await w.fileReview(A.id, task.taskId)
    const frame = await w.frame()
    const taskCard = frameCardOf(frame, taskCardId, 'open task-issued card')
    assert.deepEqual([taskCard.sessionId, taskCard.taskId, taskCard.projectId], [task.taskSessionId, task.taskId, A.id], 'open task-issued card lists task issuer/live scope')
    const reviewCard = frameCardOf(frame, (await w.taskOf(task.taskId)).review.id, 'bound task final review')
    assert.deepEqual([reviewCard.projectId, reviewCard.sessionId], [A.id, A.sessionId], 'final review row scoped to owning Project A session')
    const before = { main: w.requestsOf(w.mainId), A: w.requestsOf(A.sessionId) }
    const answered = await bounded(w.answer(reviewCard, roundOf(frame, A.sessionId).deckId, [acceptAnswer(reviewCard)]), 8000, 'Accept answer route with open task card')
    assert.equal(answered.status, 200, 'Accept answer accepted: ' + answered.text)
    assert.equal(answered.json?.ok, true, 'Accept answer ok: ' + answered.text)
    await waitFor(async () => (await w.taskOf(task.taskId)).status === 'done', { label: 'bound task done after Accept with an open task card', ms: 10000, pollMs: 25 })
    await w.waitRequest(A.sessionId, before.A, 'Accept with open task card wakes owning Project A')
    await w.quiet()
    assert.equal(w.requestsOf(w.mainId), before.main, 'Accept on non-Default bound task never wakes main')
    await waitFor(async () => {
      const current = await w.frame()
      return !current.cards.some((card) => card.cardId === taskCardId) && !current.cards.some((card) => card.cardId === reviewCard.cardId)
    }, { label: 'open task-issued card withdrawn and review row settled', ms: 10000, pollMs: 25 })
    const after = await w.frame()
    assert.equal(after.cards.some((card) => card.cardId === taskCardId), false, 'the open task-issued card is gone from the frame (withdrawn by the close)')
    assert.equal(entryCardIds(after, w.mainId).includes(taskCardId), false, 'withdrawn task card is gone from main deck too')
    assert.equal(entryCardIds(after, A.sessionId).includes(taskCardId), false, 'withdrawn task card is gone from Project A deck')
  })
})

test('PS1-W11-CONCURRENT-CLOSE-01 Accept on a bound task concurrent with a held owner Drop close settles without deadlock or lost update; owning Project only, never main', { timeout: 45000 }, async (t) => {
  await withPs1World(t, { taskSessions: true, wakeQuietSeconds: 0 }, async (w) => {
    const A = await w.createProject('fbtest A')
    const B = await w.createProject('fbtest B', A.id)
    const dropTask = await w.addTask(A.id, 'fbtest task to drop while its turn is held')
    const acceptTask = await w.addTask(A.id, 'fbtest review task accepted during held close')
    assert.ok(dropTask.taskSessionId && acceptTask.taskSessionId, 'precondition: opt-in task sessions exist')
    await w.fileReview(A.id, acceptTask.taskId)
    const frame = await w.frame()
    const reviewCard = frameCardOf(frame, (await w.taskOf(acceptTask.taskId)).review.id, 'review row during concurrent close')
    assert.equal(typeof roundOf(frame, A.sessionId).deckId, 'string', 'precondition: review issuer round exists')

    // Hold the dropTask's task-session turn in the scripted model so its owner Drop close waits in core's stopActivity.
    const { createUserMessage } = await w.raw.sdk.host('dsh-llm')
    const started = Promise.withResolvers()
    const aborted = Promise.withResolvers()
    const release = Promise.withResolvers()
    const previousHook = w.raw.modelState.hook
    w.raw.modelState.hook = async (record, req) => {
      if (record.sessionId !== dropTask.taskSessionId) return undefined
      started.resolve()
      if (req.signal?.aborted) aborted.resolve()
      else req.signal?.addEventListener('abort', () => aborted.resolve(), { once: true })
      await release.promise
      return 'aborted'
    }
    t.after(() => { release.resolve(); w.raw.modelState.hook = previousHook })
    const dropAgent = w.raw.ctx.agents.get(dropTask.taskSessionId)
    assert.ok(dropAgent, 'precondition: drop task agent live')
    dropAgent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'fbtest hold the drop task turn' }] }))
    await bounded(started.promise, 8000, 'held drop-task model turn started')

    try {
    // Start the owner Drop close; it must reach stopActivity's cancel and wait for the held turn.
    const dropRow = await w.taskOf(dropTask.taskId)
    assert.equal(dropRow.status, 'in_progress', 'precondition: drop task open before Drop')
    let dropSettled = false
    const dropPromise = w.raw.http('POST', '/api/fishball-taskboard/drop', { body: { taskId: dropTask.taskId, expectedVersion: dropRow.version } })
      .then((response) => { dropSettled = true; return response })
    await bounded(aborted.promise, 8000, 'owner Drop close reached task-session stop while the turn is held')
    assert.equal(dropSettled, false, 'precondition: owner Drop close is still waiting for the held task-session turn')

    // Answer Accept on the other bound task while the Drop close holds the Task Board close queue.
    const before = { main: w.requestsOf(w.mainId), A: w.requestsOf(A.sessionId), B: w.requestsOf(B.sessionId) }
    const answered = await bounded(w.answer(reviewCard, roundOf(frame, A.sessionId).deckId, [acceptAnswer(reviewCard)]), 8000, 'Accept answer route while another close is held')
    assert.ok(answered.status === 200 || answered.status === 409, 'concurrent Accept answers 200 accepted or 409 refused: ' + answered.text)
    if (answered.status === 200) assert.equal(answered.json?.ok, true, '200 answer is ok: ' + answered.text)

    // Release the held turn; both closes must settle without deadlock.
    release.resolve()
    const dropped = await bounded(dropPromise, 10000, 'owner Drop close settles after release')
    assert.equal(dropped.status, 200, 'owner Drop close returns 200: ' + dropped.text)
    assert.equal(dropped.json?.ok, true, 'owner Drop close ok: ' + dropped.text)
    await waitFor(async () => (await w.taskOf(dropTask.taskId)).status === 'dropped', { label: 'drop task committed dropped', ms: 10000, pollMs: 25 })

    // One consistent outcome for the reviewed task: accepted applies done/withdraws the row; refused returns the row.
    if (answered.status === 200) {
      await waitFor(async () => (await w.taskOf(acceptTask.taskId)).status === 'done', { label: 'reviewed task done after concurrent close settles', ms: 10000, pollMs: 25 })
      const doneTask = await w.taskOf(acceptTask.taskId)
      assert.equal(doneTask.project_id, A.id, 'accepted task kept its owning Project A')
      assert.equal(typeof doneTask.approvedReview?.whatToReview, 'string', 'accepted task records the approved review')
      await waitFor(async () => !(await w.frame()).cards.some((card) => card.cardId === reviewCard.cardId), { label: 'concurrent review row settled', ms: 10000, pollMs: 25 })
    } else {
      const returnedTask = await w.taskOf(acceptTask.taskId)
      assert.equal(returnedTask.status, 'awaiting_review', 'refused concurrent Accept leaves the task awaiting review')
      const current = await w.frame()
      assert.equal(current.cards.some((card) => card.cardId === reviewCard.cardId), true, 'refused concurrent Accept keeps/returns the review row')
    }

    // Board consistency: still two tasks, each with one coherent status and its owning Project; owning Project only, never main.
    const view = await w.viewOf()
    assert.deepEqual(sorted(view.tasks.map((task) => task.id)), sorted([dropTask.taskId, acceptTask.taskId]), 'both tasks still present once each')
    assert.deepEqual(view.tasks.map((task) => task.project_id), [A.id, A.id], 'no task moved Project during concurrent closes')
    assert.equal(view.tasks.filter((task) => task.status === 'done').length + view.tasks.filter((task) => task.status === 'awaiting_review').length, 1, 'reviewed task has one coherent open/done outcome')
    await w.waitRequest(A.sessionId, before.A, 'concurrent closes wake owning Project A')
    await w.quiet()
    assert.deepEqual([w.requestsOf(w.mainId), w.requestsOf(B.sessionId)], [before.main, before.B], 'concurrent closes wake owning Project A only, never main or child B')
    } finally { release.resolve(); w.raw.modelState.hook = previousHook }
  })
})
