/**
 * FIX-CARDERR (2026-12-20): a plain question card's needsNote option picked alone, end to end through the real answer
 * route. Black box from the bug report and the owner's ruling (2026-12-16: on a plain question card neither choiceRequired
 * nor needsNote holds a send back; only approval and review cards hold), over the real fishball-core main row, its real
 * Project and main ask_user tools, the real POST /api/fishball/asks/answer route, the wake queue and the delivered Session
 * logs (tests/project/p4-world.mjs, an in-process DSH with a throwaway home); a real Task Board review for the review
 * regression (tests/project/ps1-world.mjs).
 * Requirements:
 *  E1 a card filed by a Project session's ask_user (non-default projectId), or by main's, whose plain single-choice
 *     question has an option with needsNote: true: that option picked alone ({selected: [label]}, no custom) → 200
 *     {ok, queued}, never 400; the delivered envelope 'Fishball question card answer: {"cards":[...]}' carries exactly
 *     that selected and no custom; the card reports the question answered.
 *  E2 that option plus custom text (501 and 10,001 characters: past the old 500 cap) → both kept exactly, delivered and
 *     recorded.
 *  E3 an identical retry (same submissionId) is accepted with the same result and delivers nothing more (processed
 *     once), before and after delivery; a new submission for the already-answered question → 409 already-settled and
 *     nothing delivered.
 *  E4 unchanged: a text-only answer and a skip go; one send answering several questions is all-or-nothing (one bad answer
 *     → 400 invalid-arguments, nothing written); an approval's rejecting option without text → 400 invalid-arguments and
 *     the card stays pending; a Task Board review's Send back without a reason → 400 invalid-arguments, still pending.
 * Techniques: ST CARDERR-ROUTE-ST-01/02 (filed → bare pick → retry → refused new submission → note answer → delivered →
 * retry), EP/BVA (issuer main / Project; note length 501 and 10,001), DT CARDERR-ROUTE-DT-01 (card kind approval / review
 * × the needing option without text → refused), CARDERR-ROUTE-REG-01 (all-or-nothing, text alone, skip).
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { WAKE_ORIGIN, decodeWakeSource } from 'fishball-shared/wake-source'
import { P4, callTool, createBoard, briefBlocks, briefEvents, json, pageFrame, readLog, waitFor, waitIdle, withP4 } from './p4-world.mjs'
import { PS1, frameCardOf, roundOf, withPs1World } from './ps1-world.mjs'

/** Test data and the requirements' words. */
const CARDERR = Object.freeze({
  project: 'fbtest-carderr-proj',
  envelopePrefix: 'Fishball question card answer: ',
  status: Object.freeze({ ok: 200, badRequest: 400, conflict: 409 }),
  code: Object.freeze({ invalid: 'invalid-arguments', settled: 'already-settled' }),
  accepted: Object.freeze({ open: Object.freeze({ ok: true, queued: true, closed: false }), closed: Object.freeze({ ok: true, queued: true, closed: true }) }),
  label: Object.freeze({ go: 'FBTEST Go ahead', hold: 'FBTEST Hold, I will explain', approve: 'FBTEST Approve', decline: 'FBTEST Decline' }),
  /** BVA of the note's length: just past the old 500-character cap, and the relaxed 10,001. */
  lengths: Object.freeze([501, 10_001]),
  wakeKind: 'fishball-wake',
  userMessage: 'user/message',
  textBlock: 'text',
})
const STATUS = CARDERR.status
/** A plain single-choice question (no approve option) whose second option needs a note, as the asker files it. */
const noteQuestion = (id) => ({ id, question: 'FBTEST-CARDERR ' + id + '?', options: [{ label: CARDERR.label.go }, { label: CARDERR.label.hold, needsNote: true }] })
/** A trimmed note of exactly `length` characters (code points), ending in a unique marker. */
function noteOf(length, marker) {
  const tail = ' FBTEST-END-' + marker
  const text = '字'.repeat(length - [...tail].length) + tail
  assert.equal([...text].length, length, 'harness: the note length')
  return text
}

const turnsEnded = (agent) => agent.session.snapshotEvents().filter((event) => event.type === 'turn/end').length

/** Brings up the seeded Project's session (brief admitted, idle), as the P4 rows do. */
async function ensureProject(w, board, projectId) {
  const row = board.state.projects.get(projectId)
  await w.boardCaller.instance.projectSessions.ensure({ projectId, sessionId: row.sessionId, requestId: 'req-' + projectId, position: 0, brief: briefBlocks(projectId) })
  const agent = await waitFor(() => w.ctx.agents.get(row.sessionId), { label: 'live Project agent' })
  await waitFor(() => briefEvents(agent.session.snapshotEvents()).length > 0 && turnsEnded(agent) > 0, { label: 'brief turn' })
  await waitIdle(agent, 'Project idle after its brief')
  await waitFor(() => board.state.projects.get(projectId)?.handoff?.state === 'admitted', { label: 'brief admitted' })
  return { sessionId: row.sessionId, agent }
}

/** ask_user called by `agent`; answers the cardId. */
async function ask(agent, questions) {
  const out = await callTool(agent, 'ask_user', { questions })
  assert.equal(out.isError, false, 'ask_user: ' + out.text)
  assert.equal(typeof out.value?.cardId, 'string', 'ask_user answers a cardId: ' + out.text)
  return out.value.cardId
}

/** The listed card and its issuer's round, from a fresh asks frame. */
async function listed(w, cardId, sessionId) {
  const frame = await pageFrame(w, { accept: (f) => f.cards.some((card) => card.cardId === cardId) })
  const card = frame.cards.find((item) => item.cardId === cardId)
  const round = (frame.decks ?? []).find((item) => item.sessionId === sessionId)
  assert.ok(round?.deckId, 'the issuer has a round: ' + json(frame.decks))
  return { card, deckId: round.deckId }
}
const pendingOf = async (w, cardId) => ((await pageFrame(w)).cards.find((card) => card.cardId === cardId)?.questions ?? []).map(({ id }) => id)

/** One answer route body: the card's answers at its current version and the issuer's round. */
async function bodyFor(w, cardId, sessionId, answers) {
  const { card, deckId } = await listed(w, cardId, sessionId)
  return { sessionId, deckId, submissionId: randomUUID(), cards: [{ cardId, version: card.version, answers }] }
}
const post = (w, body) => w.http('POST', P4.answerRoute, { body })

/** Every card answer delivered into `sessionId`'s log, flattened [{cardId, answer}], read from each envelope. */
async function deliveredAnswers(w, sessionId) {
  const delivered = []
  for (const event of await readLog(w, sessionId)) {
    if (event.type !== CARDERR.userMessage || event.data?.source?.kind !== CARDERR.wakeKind) continue
    for (const item of decodeWakeSource(event.data).filter(({ origin }) => origin === WAKE_ORIGIN.cardAnswer)) {
      const text = event.data.content.slice(...item.blocks).filter((block) => block?.type === CARDERR.textBlock).map((block) => block.text).join('\n')
      const at = text.lastIndexOf(CARDERR.envelopePrefix)
      assert.ok(at >= 0, 'a card answer without its envelope: ' + text.slice(0, 200))
      for (const card of JSON.parse(text.slice(at + CARDERR.envelopePrefix.length)).cards) {
        for (const answer of card.answers) delivered.push({ cardId: card.cardId, answer })
      }
    }
  }
  return delivered
}
const ofCard = (delivered, cardId) => delivered.filter((item) => item.cardId === cardId).map(({ answer }) => answer)

/**
* The ST shared by both issuers (E1–E3): a card of two such questions filed by `agent` (issuer `sessionId`); the first
* answered by the bare pick, retried, refused as a new submission; the second answered by the pick plus a note of
* `length` characters; delivered once to `sessionId`; the exact retries change nothing; the card reports both answered.
*/
async function bareThenNote(w, agent, sessionId, length) {
  const [first, second] = [noteQuestion('fbtest-carderr-bare'), noteQuestion('fbtest-carderr-note')]
  const cardId = await ask(agent, [first, second])
  const bare = { id: first.id, selected: [CARDERR.label.hold] }
  const bareBody = await bodyFor(w, cardId, sessionId, [bare])
  const picked = await post(w, bareBody)
  assert.equal(picked.status, STATUS.ok, 'E1: the bare pick is taken, not refused: ' + picked.text)
  assert.deepEqual(picked.json, CARDERR.accepted.open, 'E1: queued (the second question still open)')
  assert.deepEqual(await pendingOf(w, cardId), [second.id], 'E1: the picked question is no longer offered')

  const retried = await post(w, bareBody)
  assert.deepEqual([retried.status, retried.json], [STATUS.ok, CARDERR.accepted.open], 'E3: an identical retry answers the same')
  const again = await post(w, await bodyFor(w, cardId, sessionId, [{ id: first.id, selected: [CARDERR.label.go] }]))
  assert.deepEqual([again.status, again.json?.code], [STATUS.conflict, CARDERR.code.settled], 'E3: a new submission for the answered question: ' + again.text)
  assert.deepEqual(await pendingOf(w, cardId), [second.id], 'E3: nothing changed by the retry or the refusal')

  const note = noteOf(length, sessionId.slice(-6) + '-' + length)
  const noted = { id: second.id, selected: [CARDERR.label.hold], custom: note }
  const before = turnsEnded(agent)
  const closed = await post(w, await bodyFor(w, cardId, sessionId, [noted]))
  assert.equal(closed.status, STATUS.ok, 'E2: the pick with a ' + length + '-character note is taken: ' + closed.text.slice(0, 300))
  assert.deepEqual(closed.json, CARDERR.accepted.closed, 'E2: the last answer closes the round')
  const delivered = await waitFor(async () => { const got = ofCard(await deliveredAnswers(w, sessionId), cardId); return got.length >= 2 && got }, { label: 'both answers delivered to ' + sessionId })
  await waitFor(() => turnsEnded(agent) > before, { label: 'the issuer woke on its answers' })
  await waitIdle(agent, 'the issuer idle after its answers')
  assert.deepEqual(delivered, [bare, noted], 'E1/E2: delivered once each, exactly as sent (the bare pick without custom)')
  assert.equal('custom' in delivered[0], false, 'E1: no custom key on the bare pick')
  assert.equal(delivered[1].custom, note, 'E2: the note byte for byte')

  const late = await post(w, bareBody)
  assert.deepEqual([late.status, late.json], [STATUS.ok, CARDERR.accepted.open], 'E3: the identical retry after delivery still answers its first result')
  await new Promise((resolve) => setTimeout(resolve, P4.wait.quietMs))
  assert.deepEqual(ofCard(await deliveredAnswers(w, sessionId), cardId), [bare, noted], 'E3: processed exactly once')
  const report = await callTool(agent, 'ask_user_withdraw', { cardId })
  assert.equal(report.isError, false, report.text)
  assert.deepEqual([...(report.value?.answered ?? [])].sort(), [first.id, second.id].sort(), 'E1: the card reports both questions answered: ' + report.text)
  return cardId
}

test('CARDERR-ROUTE-ST-01 Project card: needsNote option alone, then with a 10,001-character note, through the real answer route', { timeout: 180000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    board.seedProject(CARDERR.project, { brief: briefBlocks(CARDERR.project) })
    await api.boot(async (w) => {
      const mainId = (await w.http('POST', P4.route)).json.sessionId
      const { sessionId, agent } = await ensureProject(w, board, CARDERR.project)
      assert.notEqual(sessionId, mainId, 'precondition: a Project session, not main')
      const cardId = await ask(agent, [noteQuestion('fbtest-carderr-probe')])
      assert.equal((await listed(w, cardId, sessionId)).card.projectId, CARDERR.project, 'precondition: a non-default Project card')
      await callTool(agent, 'ask_user_withdraw', { cardId })
      await bareThenNote(w, agent, sessionId, CARDERR.lengths[1])
      assert.deepEqual((await deliveredAnswers(w, mainId)), [], 'nothing of the Project card reached main')
    }, { board })
  })
})

test('CARDERR-ROUTE-ST-02 main card: needsNote option alone, then with a 501-character note, through the real answer route', { timeout: 180000 }, async (t) => {
  await withP4(t, async (api) => {
    await api.boot(async (w) => {
      const mainId = (await w.http('POST', P4.route)).json.sessionId
      const agent = await waitFor(() => w.ctx.agents.get(mainId), { label: 'live main agent' })
      await waitIdle(agent, 'main idle')
      await bareThenNote(w, agent, mainId, CARDERR.lengths[0])
    })
  })
})

test('CARDERR-ROUTE-REG-01 Project card: one send is all-or-nothing (one bad answer: 400, nothing written); text alone and a skip in one send still go and are delivered once', { timeout: 180000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    board.seedProject(CARDERR.project, { brief: briefBlocks(CARDERR.project) })
    await api.boot(async (w) => {
      const { sessionId, agent } = await ensureProject(w, board, CARDERR.project)
      const free = { id: 'fbtest-carderr-free', question: 'FBTEST-CARDERR anything to add?' }
      const choice = noteQuestion('fbtest-carderr-skip')
      const cardId = await ask(agent, [free, choice])
      const text = { id: free.id, selected: [], custom: 'FBTEST-CARDERR only words' }
      const bad = await post(w, await bodyFor(w, cardId, sessionId, [text, { id: choice.id, selected: ['FBTEST not an option'] }]))
      assert.deepEqual([bad.status, bad.json], [STATUS.badRequest, { ok: false, code: CARDERR.code.invalid }], 'E4: one bad answer refuses the whole send: ' + bad.text)
      assert.deepEqual(await pendingOf(w, cardId), [free.id, choice.id], 'E4: nothing written')
      const skip = { id: choice.id, selected: [] }
      const before = turnsEnded(agent)
      const good = await post(w, await bodyFor(w, cardId, sessionId, [text, skip]))
      assert.deepEqual([good.status, good.json], [STATUS.ok, CARDERR.accepted.closed], 'E4: text alone and a skip in one send: ' + good.text)
      const delivered = await waitFor(async () => { const got = ofCard(await deliveredAnswers(w, sessionId), cardId); return got.length >= 2 && got }, { label: 'answers delivered' })
      await waitFor(() => turnsEnded(agent) > before, { label: 'Project woke' })
      await waitIdle(agent, 'Project idle')
      assert.deepEqual(delivered, [text, skip], 'E4: delivered as sent, once')
    }, { board })
  })
})

test('CARDERR-ROUTE-DT-01 approval card (main): the rejecting option without text is still refused 400 invalid-arguments and stays pending; with text it goes', { timeout: 180000 }, async (t) => {
  await withP4(t, async (api) => {
    await api.boot(async (w) => {
      const mainId = (await w.http('POST', P4.route)).json.sessionId
      const agent = await waitFor(() => w.ctx.agents.get(mainId), { label: 'live main agent' })
      await waitIdle(agent, 'main idle')
      const q = { id: 'fbtest-carderr-approval', question: 'FBTEST-CARDERR allow the deploy?', choiceRequired: true, request: { sessionId: 'fbtest-carderr-worker', requestId: 'apr_' + '3'.repeat(32) }, options: [{ label: CARDERR.label.approve, approve: true }, { label: CARDERR.label.decline }] }
      const cardId = await ask(agent, [q])
      for (const custom of [undefined, '  ', '\u2060']) {
        const refused = await post(w, await bodyFor(w, cardId, mainId, [{ id: q.id, selected: [CARDERR.label.decline], ...(custom === undefined ? {} : { custom }) }]))
        assert.deepEqual([refused.status, refused.json], [STATUS.badRequest, { ok: false, code: CARDERR.code.invalid }], 'E4: a rejection without text ' + json(custom) + ': ' + refused.text)
        assert.deepEqual(await pendingOf(w, cardId), [q.id], 'E4: the approval stays pending')
      }
      const taken = await post(w, await bodyFor(w, cardId, mainId, [{ id: q.id, selected: [CARDERR.label.decline], custom: 'FBTEST-CARDERR not on Friday' }]))
      assert.deepEqual([taken.status, taken.json], [STATUS.ok, CARDERR.accepted.closed], 'E4: the rejection with text: ' + taken.text)
    })
  })
})

test('CARDERR-ROUTE-DT-01 Task Board review: Send back without a reason is still refused 400 invalid-arguments and stays pending; with a reason it goes', { timeout: 180000 }, async (t) => {
  await withPs1World(t, { taskSessions: false }, async (w) => {
    const project = await w.createProject('fbtest carderr review')
    const task = await w.addTask(project.id, 'fbtest carderr send back')
    const reviewId = await w.fileReview(project.id, task.taskId)
    const reviewOf = async () => { const frame = await w.frame(); return { frame, card: frameCardOf(frame, reviewId, 'review row') } }
    let { frame, card } = await reviewOf()
    assert.equal(card.source, PS1.source.review, 'precondition: a real Task Board review')
    const [, sendBack] = card.questions[0].options
    assert.equal(sendBack.needsNote, true, 'precondition: Send back needs a note')
    for (const custom of [undefined, ' \n ', '\u2060']) {
      const answered = await w.answer(card, roundOf(frame, card.sessionId).deckId, [{ id: card.questions[0].id, selected: [sendBack.label], ...(custom === undefined ? {} : { custom }) }])
      assert.deepEqual([answered.status, answered.json], [STATUS.badRequest, { ok: false, code: CARDERR.code.invalid }], 'E4: Send back without a reason ' + json(custom) + ': ' + answered.text)
      ;({ frame, card } = await reviewOf())
      assert.deepEqual(card.questions.map(({ id }) => id), [reviewId], 'E4: the review stays pending')
    }
    const sent = await w.answer(card, roundOf(frame, card.sessionId).deckId, [{ id: card.questions[0].id, selected: [sendBack.label], custom: 'fbtest carderr please add tests' }])
    assert.equal(sent.status, STATUS.ok, 'E4: Send back with a reason: ' + sent.text)
    await waitFor(async () => (await w.taskOf(task.taskId))?.status === 'in_progress', { label: 'Send back returns the task to work' })
  })
})
