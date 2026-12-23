/**
 * Answers to Fishball's question cards after the native-composer change (the owner, 2026-12-11, R7). The browser deck
 * captures a send from DSH's own composer while a card is expanded and POSTs it AT ONCE through core's answer route
 * (one card, one question per send); core steers ONE reply message to Fishball (the readable summary line(s), a blank
 * line, then 'Fishball question card answer: ' + JSON {cards: [{cardId, answers}]}) and settles the cards when DSH
 * admits that reply. Black box, from the lead's requirements only, over the public exports:
 * createQuestionCards(…).list / answer / useApproval / toolFor / withdrawToolFor and createWaitingRows(…).register
 * (src/asks/questions.js, src/asks/waiting.js).
 *
 * R7.1 approach D's composer parsing is gone: an owner chat message holding [ask:<cardId>/<questionId>] header lines
 *      ('[skip]', '[/ask]', an open header with an answer under it, …) answers and settles NOTHING; neither does any
 *      other ordinary message (plain text, an option label, an image, nothing at all).
 * R7.2 answers arrive only through the POST answer route; its reply, once admitted, settles them (own cards and
 *      projected cards alike: a projected card's provider gets onAnswer({cardId, questionId, selected, custom?})).
 * R7.3 a projected card whose provider REFUSES the answer at admission (onAnswer throws an error carrying a string
 *      field 'reason'): the answers come back on the card as returnedAnswers [{id, selected, custom?, returnedAt,
 *      reason}], the question is listed again, the reply leaves the card's outbox (never retried: not on a restart,
 *      not when the provider registers again) and one card's refusal does not stop the other cards of the same reply.
 * R7.6 (after review, the lead 2026-12-11): settling an admitted reply on a projected card catches only the provider's
 *      onAnswer refusal: the answers the provider took before it are recorded as answered; the refused answer and those
 *      after it come back as returnedAnswers (returnedAt + reason), and the reply leaves the outbox. Any other failure
 *      (e.g. the table write) is not turned into a give-back: nothing comes back on the card.
 * R7.4 a provider that is gone (not registered) at admission keeps the admitted reply in its outbox (nothing given
 *      back, no onAnswer). When exactly the kept reply is replayed is not pinned here (the lead's "as before").
 * R7.5 ask_user's description and the persona no longer mention [ask:] / [/ask] / [skip]; the description says answers
 *      arrive as user messages carrying the envelope {cards: [{cardId, answers}]}, one wake after deck completion, each answer identifying its question
 *      (others possibly still pending), an empty selection without text meaning skipped, and that a message without
 *      the envelope answers nothing.
 *
 * Observed: the listed pending questions and returnedAnswers (list), ask_user_withdraw naming the questions (reports
 * answered / skipped; a final observation, as it withdraws any still pending), useApproval, and a recording provider's
 * onAnswer calls (the only public view of selected / custom). The live manager is a stand-in whose watchers the case
 * drives with admitted user/message events: the owner's own messages (admitMessage) and core's steered reply (admit).
 *
 * Techniques: EP (message forms with and without header lines; the refusal's reason field; route answer shapes), DT
 * (form × source × session; one reply over several cards × what the first card's provider does), ST (a card answered
 * question by question through the route with [ask:] messages between; refused → restart → re-registered → answered;
 * gone → back → still nothing given back), BVA (empty / blank reasons).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { AGENT, ANSWER_PROSE as DESCRIPTION, FIXTURE, SUBJECT } from './constants.mjs'
import { CARD, REF, allowed, approvalWorld, requestOf } from './approval-port.mjs'
import { AdmittingManager, json, row, sendAnswers, turns, worldFor } from './world.mjs'

/** The requirements' words (R7) and the removed approach D literals. */
const ANSWERS = Object.freeze({
  removed: Object.freeze({ end: '[/ask]', skip: '[skip]', headerStart: '[ask:' }),
  lineJoin: '\n',
  owner: Object.freeze({ kind: 'user' }),
  nonOwner: Object.freeze({ kind: 'user', principal: Object.freeze({ kind: 'agent', id: 'fbtest-other-caller' }) }),
  waiting: path.join(SUBJECT.packageDir, 'src', 'asks', 'waiting.js'),
  constants: path.join(SUBJECT.packageDir, 'src', 'asks', 'constants.js'),
  source: 'fbtest-taskboard',
  /** R7.3: the refusal's reason field (QUESTION_CARD.refusedReason) and a reason as the Task Board words it (test data). */
  reasonField: 'reason',
  reason: '未完成：会话 fbtest worker 正在工作（running），请在它空闲后重试。',
})
/** Fixture questions. */
export const Q = Object.freeze({
  single: Object.freeze({ id: 'fbtest-cmp-branch', question: 'FBTEST Which branch?', options: Object.freeze([{ label: 'Preview' }, { label: 'Stable' }]) }),
  multi: Object.freeze({ id: 'fbtest-cmp-checks', question: 'FBTEST Which checks?', multi_select: true, options: Object.freeze([{ label: 'Lint' }, { label: 'Unit' }, { label: 'Docs' }]) }),
  free: Object.freeze({ id: 'fbtest-cmp-notes', question: 'FBTEST Any notes?' }),
  extra: Object.freeze({ id: 'fbtest-cmp-extra', question: 'FBTEST Anything else?' }),
  /** An approval as the model wrote it until the approval cards; ask_user refuses it now. */
  approve: Object.freeze({ id: 'fbtest-cmp-approve', question: 'FBTEST Allow the deploy?', choiceRequired: true, request: Object.freeze({ sessionId: 'fbtest-s1', requestId: 'apr_' + '7'.repeat(32) }),
    options: Object.freeze([{ label: 'Approve', approve: true }, { label: 'Decline' }]) }),
})
/** Projected card ids (test data). */
export const P = Object.freeze({ card: 'fbtest-tb-review-1', other: 'fbtest-tb-review-2' })

const header = (cardId, questionId, question = 'FBTEST the question') => ANSWERS.removed.headerStart + cardId + '/' + encodeURIComponent(questionId) + '] ' + question
/** Approach D's closed block of [cardId, questionId, answer] sections, ended by [/ask]: now an ordinary message. */
const block = (sections, after) => [...sections.flatMap(([cardId, questionId, answer]) => [header(cardId, questionId), answer]), ANSWERS.removed.end, ...(after === undefined ? [] : [after])].join(ANSWERS.lineJoin)
const textContent = (text) => [{ type: 'text', text }]
const IMAGE = Object.freeze({ type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' })
/** One answer of the route's wire shape. */
export const wire = (id, selected, custom) => ({ id, selected, ...(custom === undefined ? {} : { custom }) })
/** One card's answers in the route's body shape. */
export const cardOf = (cardId, ...answers) => ({ cardId, answers })
const sorted = (ids) => [...ids].sort()
/** A projected card holding one question. */
export const projectedCard = (cardId, question) => ({ cardId, question })
/** A refused answer as it comes back on the card (returnedAt aside). */
const givenBack = (answer, reason) => ({ ...answer, ...(reason === undefined ? {} : { [ANSWERS.reasonField]: reason }) })

/**
 * The live manager stand-in DSH admits messages into: the owner's own messages (admitMessage) and core's steered
 * reply (admit, carrying the steered message's own source and content as DSH's admitted user/message does). Every
 * admitted event is kept for the store's recovery (admittedEvents) and fired to its session watchers.
 */
class OwnerMessageManager extends AdmittingManager {
  #watchers = new Set()
  #events = []
  #seq = 0
  admittedEvents() { return this.#events }
  watch(fn) { this.#watchers.add(fn); return () => this.#watchers.delete(fn) }
  #fire(sessionId, data) {
    const event = { type: AGENT.event.admitted, data: { role: AGENT.userRole, ...data } }
    if (sessionId === FIXTURE.managerSession) this.#events.push(event)
    for (const fn of [...this.#watchers]) fn(sessionId === FIXTURE.managerSession ? this.session : { id: sessionId }, event)
  }
  /** DSH admits a user message with 'content' (text or blocks) from 'source' into session 'sessionId'. */
  admitMessage(content, { source = ANSWERS.owner, sessionId = FIXTURE.managerSession } = {}) {
    this.#seq += 1
    this.#fire(sessionId, { id: 'fbtest-owner-message-' + this.#seq, source, content: typeof content === 'string' ? textContent(content) : content })
  }
  /** DSH admits core's steered reply 'message' into the manager session (with 'content': as DSH recorded it, when it differs). */
  async admit(message, content = message.content) {
    this.inbox.nextStep = this.inbox.nextStep.filter((m) => m.id !== message.id)
    const recorded = { ...message, content }
    this.#fire(FIXTURE.managerSession, recorded)
    await this.deliver(message, recorded)
    await turns()
  }
}

/**
 * An amenity's question source: its live cards, and every onAnswer it received (JSON copies). fail(answer) → falsy:
 * the answer is taken; true: onAnswer throws a plain Error; an Error: onAnswer throws that one (it may carry a reason).
 */
function questionSource(cards, { fail = () => false } = {}) {
  let live = cards.map((card) => ({ askedAt: 1, ...card }))
  const calls = []
  return {
    calls,
    list: () => live,
    async onAnswer(answer) {
      calls.push(JSON.parse(json(answer)))
      const refusal = fail(answer)
      if (refusal instanceof Error) throw refusal
      if (refusal) throw new Error('fbtest: the provider refused the answer')
      live = live.filter(({ cardId }) => cardId !== answer.cardId)
    },
  }
}
/** A provider refusal: an Error carrying 'reason' (QUESTION_CARD.refusedReason) when one is given. */
const refusalWith = (...reason) => Object.assign(new Error('fbtest: the provider refused the answer'), reason.length ? { [ANSWERS.reasonField]: reason[0] } : {})

let waitingModule
/**
 * The cards with an OwnerMessageManager, the real waiting rows as their projected sources, and the world's restart.
 * w.say(content, options) has DSH admit one owner message; w.send(cards, {admit}) POSTs through the answer route (the
 * store's answer) and has DSH admit the steered reply unless admit is false (w.admit(reply) later); each waits until
 * the cards handled it (useApproval queues behind it). 'cards' adds createQuestionCards options (e.g. admitAttachments);
 * w.agent is the live manager stand-in; w.admit(reply, content) admits the reply with other content (as DSH recorded it).
 */
export async function answerWorld(t, { wrapTable, cards = {} } = {}) {
  const agent = new OwnerMessageManager()
  const { createWaitingRows } = (waitingModule ??= await importBound(ANSWERS.waiting))
  const waiting = createWaitingRows({ watchRows: () => () => {} })
  const w = await worldFor(t, { agent, wrapTable, cards: { waiting: () => waiting, managerSessionId: () => FIXTURE.managerSession, ...cards } })
  const drain = async () => { await turns(); await w.questions.useApproval({ cardId: FIXTURE.unknownCard, questionId: Q.free.id }, Q.approve.request); await turns() }
  return Object.assign(w, {
    agent,
    async say(content, options) { agent.admitMessage(content, options); await drain() },
    async send(cards, options) { const reply = await sendAnswers(w, agent, cards, options); if (options?.admit !== false) await drain(); return reply },
    async admit(reply, content) { await agent.admit(reply, content); await drain() },
    /** Registers an amenity with projected question cards; answers its source and the disposer. */
    project(cards, options) {
      const source = questionSource(cards, options)
      const dispose = waiting.register(ANSWERS.source, { list: () => [], onChange: () => () => {}, questions: { list: source.list, onAnswer: source.onAnswer } })
      return { source, dispose }
    },
    pending: (cardId) => (w.questions.list().find((card) => card.cardId === cardId)?.questions ?? []).map(({ id }) => id),
    /** The listed card's returnedAnswers without their returnedAt (each checked to be a time); a reason stays. */
    returned(cardId) {
      const items = w.questions.list().find((card) => card.cardId === cardId)?.returnedAnswers ?? []
      for (const item of items) assert.ok(Number.isFinite(item.returnedAt), 'returnedAt must be a time: ' + json(item))
      return items.map(({ returnedAt, ...answer }) => answer)
    },
    /**
     * answered / skipped among 'ids' as ask_user_withdraw reports them (disjoint: a skip is only skipped). A final
     * observation: any of 'ids' still pending is withdrawn by it.
     */
    async settled(cardId, ids) {
      const out = await w.withdraw(cardId, ids)
      assert.equal(out?.ok, true, 'withdraw report: ' + json(out))
      return { answered: sorted(out.answered), skipped: sorted(out.skipped) }
    },
  })
}

/**
 * Every kind of pending card at once: own card a (free; extra already skipped through the route), own card b (single,
 * multi), own approval card c (./approval-port.mjs), and a projected card; then the owner's message 'content' (or content(cards)) with 'options'.
 */
async function saidToEveryCard(t, content, options) {
  const w = await approvalWorld(t)
  const cards = { a: await w.ask(Q.free, Q.extra), b: await w.ask(Q.single, Q.multi), c: await w.approve() }
  await w.send([cardOf(cards.a, wire(Q.extra.id, []))])
  const { source } = w.project([projectedCard(P.card, Q.single)])
  await w.say(typeof content === 'function' ? content(cards) : content, options)
  return { w, source, cards }
}
/** R7.1's oracle: nothing settled, answered, given back or approved; the earlier route skip stands. */
async function assertNothingSettled({ w, source, cards }, note) {
  assert.deepEqual(w.pending(cards.a), [Q.free.id], note)
  assert.deepEqual(w.pending(cards.b), [Q.single.id, Q.multi.id], note)
  assert.deepEqual(w.pending(cards.c), [CARD.questionId], note)
  assert.deepEqual(w.pending(P.card), [Q.single.id], note)
  assert.deepEqual(source.calls, [], note + ': a projected question was answered')
  assert.deepEqual(w.returned(P.card), [], note + ': something was given back')
  assert.equal((await w.use({ cardId: cards.c, questionId: CARD.questionId }, requestOf(REF.offer))).ok, false, note + ': an approval was recorded')
  assert.deepEqual(await w.settled(cards.a, [Q.free.id, Q.extra.id]), { answered: [], skipped: [Q.extra.id] }, note)
  assert.deepEqual(await w.settled(cards.b, [Q.single.id, Q.multi.id]), { answered: [], skipped: [] }, note)
  assert.deepEqual(w.port.rejects, [], note + ': the request was rejected')
  assert.deepEqual(await w.settled(cards.c, [CARD.questionId]), { answered: [], skipped: [] }, note)
}

export function registerComposerAnswerCases() {
  // ============================================================== R7.1: [ask:] header messages settle nothing (DT)
  // Approach D's message forms, each naming pending cards: what used to answer them now answers nothing.
  const HEADER_FORMS = Object.freeze([
    ['a closed block answering every card', ({ a, b, c }) => block([[a, Q.free.id, 'FBTEST notes'], [b, Q.single.id, 'Stable'], [b, Q.multi.id, 'Lint, Unit'], [c, CARD.questionId, CARD.allow], [P.card, Q.single.id, 'Preview']])],
    ['a block of [skip] sections', ({ a, b }) => block([[a, Q.free.id, ANSWERS.removed.skip], [b, Q.single.id, ANSWERS.removed.skip], [b, Q.multi.id, ANSWERS.removed.skip]])],
    ['the approve label under the approve card\'s header', ({ c }) => block([[c, CARD.questionId, CARD.allow]])],
    ['an open header (no [/ask]) with a label under it', ({ b }) => header(b, Q.single.id, Q.single.question) + ANSWERS.lineJoin + 'Stable'],
    ['an open header with free text under it', ({ a }) => header(a, Q.free.id, Q.free.question) + '\nFBTEST line one\nFBTEST line two'],
    ['a projected card\'s header with its label', () => header(P.card, Q.single.id, Q.single.question) + ANSWERS.lineJoin + 'Stable'],
    ['a block, then the owner\'s own words', ({ a }) => block([[a, Q.free.id, 'FBTEST notes']], 'FBTEST and something else')],
    ['header and answer in separate text blocks', ({ a }) => [{ type: 'text', text: header(a, Q.free.id) }, IMAGE, { type: 'text', text: 'FBTEST notes' }]],
  ])
  const SOURCES = Object.freeze([
    ['the owner in the manager session', undefined],
    ['a non-owner (agent principal)', { source: ANSWERS.nonOwner }],
    ['the owner in another session', { sessionId: FIXTURE.otherSession }],
  ])
  for (const [form, content] of HEADER_FORMS) {
    for (const [from, options] of SOURCES) {
      row('CARD-COMPOSER-DT-01', form + ', ' + from, 'R7.1: ' + from + ' sends ' + form + ' (approach D\'s composer block) → nothing settles: every own, approve and projected question stays pending, no onAnswer, nothing given back, no approval; the earlier route skip stands', async (t) => {
        await assertNothingSettled(await saidToEveryCard(t, content, options), form + ', ' + from)
      })
    }
  }

  // ============================================================== R7.1: every ordinary message answers nothing (EP)
  for (const [label, content] of [
    ['plain text, padded', '  FBTEST do whatever you think is best  '],
    ['several lines', 'FBTEST line one\nFBTEST line two'],
    ['a single-choice option label', 'Stable'],
    ['labels of the multi-choice question', 'Lint, Unit'],
    ['the approve option\'s label', CARD.allow],
    ['the old skip word', ANSWERS.removed.skip],
    ['the old end line, then text', ANSWERS.removed.end + ANSWERS.lineJoin + 'FBTEST own words'],
    ['text beside an image', [IMAGE, { type: 'text', text: 'FBTEST see the picture' }]],
    ['blank text', '  \n\t '],
    ['image only', [IMAGE]],
    ['no content', []],
  ]) {
    row('CARD-COMPOSER-DT-05', 'ordinary: ' + label, 'R7.1: an owner message (' + label + ') is an ordinary message: nothing settles, no onAnswer, nothing given back, no approval; the earlier route skip stands', async (t) => {
      await assertNothingSettled(await saidToEveryCard(t, content), label)
    })
  }

  // ============================================================== R7.2: the route's reply settles (EP, ST)
  for (const [label, question, answer, call] of [
    ['a selected label', Q.single, wire(Q.single.id, ['Stable']), { selected: ['Stable'] }],
    ['labels of a multi-select question', Q.multi, wire(Q.multi.id, ['Lint', 'Docs']), { selected: ['Lint', 'Docs'] }],
    ['labels and custom text', Q.multi, wire(Q.multi.id, ['Lint'], 'FBTEST my note'), { selected: ['Lint'], custom: 'FBTEST my note' }],
    ['custom text only', Q.free, wire(Q.free.id, [], 'FBTEST looks good'), { selected: [], custom: 'FBTEST looks good' }],
  ]) {
    row('CARD-COMPOSER-EP-04', 'projected: ' + label, 'R7.2: a projected card (listed with requiresAnswer: true and its source) answered through the route with ' + label + ' → only once the reply is admitted onAnswer gets {cardId, questionId, ' + Object.keys(call).join(', ') + '} and the card leaves the list; nothing is given back', async (t) => {
      const w = await answerWorld(t)
      const { source } = w.project([projectedCard(P.card, question)])
      const card = w.questions.list().find((item) => item.cardId === P.card)
      assert.ok(card, 'the projected card is listed: ' + json(w.questions.list()))
      assert.equal(card.requiresAnswer, true)
      assert.equal(card.source, ANSWERS.source)
      const reply = await w.send([cardOf(P.card, answer)], { admit: false })
      assert.deepEqual(source.calls, [], 'not before the reply is admitted')
      await w.admit(reply)
      assert.deepEqual(source.calls, [{ cardId: P.card, questionId: question.id, ...call }])
      assert.deepEqual(w.pending(P.card), [])
      assert.deepEqual(w.returned(P.card), [])
    })
  }
  row('CARD-COMPOSER-ST-01', 'one question per send', 'R7.1/R7.2: pending (3 questions) → an [ask:] block answering all three (nothing) → the route answers ONE question (the other two still pending) → the [ask:] block again (nothing) → the route skips one ({id, selected: []}) → the route answers the last: the card settles; the report keeps answered and skipped', async (t) => {
    const w = await answerWorld(t)
    const cardId = await w.ask(Q.single, Q.multi, Q.free)
    const everything = block([[cardId, Q.single.id, 'Stable'], [cardId, Q.multi.id, 'Lint'], [cardId, Q.free.id, 'FBTEST notes']])
    await w.say(everything)
    assert.deepEqual(w.pending(cardId), [Q.single.id, Q.multi.id, Q.free.id], 'an [ask:] block answered')
    await w.send([cardOf(cardId, wire(Q.single.id, ['Stable']))])
    assert.deepEqual(w.pending(cardId), [Q.multi.id, Q.free.id], 'one send answers one question')
    await w.say(everything)
    assert.deepEqual(w.pending(cardId), [Q.multi.id, Q.free.id], 'an [ask:] block answered')
    await w.send([cardOf(cardId, wire(Q.multi.id, []))])
    assert.deepEqual(w.pending(cardId), [Q.free.id])
    await w.send([cardOf(cardId, wire(Q.free.id, [], 'FBTEST notes'))])
    assert.deepEqual(w.questions.list(), [])
    assert.deepEqual(await w.settled(cardId, [Q.single.id, Q.multi.id, Q.free.id]), { answered: sorted([Q.single.id, Q.free.id]), skipped: [Q.multi.id] })
  })
  row('CARD-COMPOSER-ST-02', 'approval only through the route', 'R7.1/R7.2: an approve question: an [ask:] block naming the approve label records no approval; the route\'s clicked {selected: [Allow once]} does (useApproval ok, then refused as used)', async (t) => {
    const w = await approvalWorld(t)
    const cardId = await w.approve()
    const ref = { cardId, questionId: CARD.questionId }
    await w.say(block([[cardId, CARD.questionId, CARD.allow]]))
    assert.equal((await w.use(ref, requestOf(REF.offer))).ok, false, 'an [ask:] block approved')
    await w.send([cardOf(cardId, allowed())])
    assert.deepEqual(w.pending(cardId), [])
    const first = await w.use(ref, requestOf(REF.offer))
    assert.equal(first.ok, true, json(first))
    assert.equal((await w.use(ref, requestOf(REF.offer))).ok, false, 'one approval approves once')
  })

  // ============================================================== R7.3: a provider refuses at admission (EP, BVA)
  for (const [label, error, kept] of [
    ['a reason', () => refusalWith(ANSWERS.reason), ANSWERS.reason],
    ['no reason', () => refusalWith(), undefined],
    ['an empty reason', () => refusalWith(''), undefined],
    ['a blank reason', () => refusalWith(' \t\n '), undefined],
    ['a reason that is not a string', () => refusalWith(42), undefined],
  ]) {
    row('CARD-REFUSED-EP-01', label, 'R7.3: the route answers a projected card; at admission onAnswer throws an error with ' + label + ' → the answer is given back as returnedAnswers {id, selected, custom?' + (kept === undefined ? '' : ', reason') + '} + returnedAt' + (kept === undefined ? ' (no reason)' : ' carrying that reason') + '; the question is listed again', async (t) => {
      const w = await answerWorld(t)
      const { source } = w.project([projectedCard(P.card, Q.single)], { fail: error })
      const answer = wire(Q.single.id, ['Stable'])
      await w.send([cardOf(P.card, answer)])
      assert.equal(source.calls.length, 1, 'the reply reached onAnswer once: ' + json(source.calls))
      assert.deepEqual(w.pending(P.card), [Q.single.id])
      assert.deepEqual(w.returned(P.card), [givenBack(answer, kept)])
    })
  }
  row('CARD-REFUSED-EP-01', 'custom text given back', 'R7.3: a refused answer with custom text → given back with its custom text and the reason', async (t) => {
    const w = await answerWorld(t)
    w.project([projectedCard(P.card, Q.free)], { fail: () => refusalWith(ANSWERS.reason) })
    const answer = wire(Q.free.id, [], 'FBTEST fix the docs first')
    await w.send([cardOf(P.card, answer)])
    assert.deepEqual(w.returned(P.card), [givenBack(answer, ANSWERS.reason)])
  })

  // ============================================================== R7.3: the reply leaves the outbox (ST)
  row('CARD-REFUSED-ST-01', 'not retried, then answered', 'R7.3: refused with a reason → given back with it; a restart and the provider registering again replay nothing (onAnswer still called once) and the reason survives; a new route answer the provider takes → it settles; after another restart, listed again by its provider, nothing replayed and no stale returned answer or reason', async (t) => {
    const w = await answerWorld(t)
    let refuse = true
    const fail = () => (refuse ? refusalWith(ANSWERS.reason) : false)
    const first = w.project([projectedCard(P.card, Q.single)], { fail })
    const answer = wire(Q.single.id, ['Stable'])
    await w.send([cardOf(P.card, answer)])
    const given = [givenBack(answer, ANSWERS.reason)]
    assert.deepEqual(w.returned(P.card), given)
    await w.restart()
    await turns()
    assert.equal(first.source.calls.length, 1, 'a restart retried the refused reply: ' + json(first.source.calls))
    assert.deepEqual(w.returned(P.card), given, 'the reason survives a restart')
    first.dispose()
    refuse = false
    const again = w.project([projectedCard(P.card, Q.single)], { fail })
    await turns()
    assert.deepEqual(again.source.calls, [], 'the provider\'s return retried the refused reply')
    assert.deepEqual(w.pending(P.card), [Q.single.id])
    await w.send([cardOf(P.card, wire(Q.single.id, ['Preview']))])
    assert.deepEqual(again.source.calls, [{ cardId: P.card, questionId: Q.single.id, selected: ['Preview'] }])
    assert.deepEqual(w.pending(P.card), [], 'settled')
    await w.restart()
    again.dispose()
    const third = w.project([projectedCard(P.card, Q.single)])
    await turns()
    assert.deepEqual(third.source.calls, [], 'nothing replayed')
    assert.deepEqual(w.returned(P.card), [], 'no stale reason once settled')
  })

  // ============================================================== R7.3 / R7.4: one reply over several cards (DT)
  // One POST {cards} naming a projected card first (its provider refuses / is gone / takes it), then an own card:
  // the own card settles whatever the first card's provider does.
  for (const [label, first] of [['the first provider refuses', 'refuses'], ['the first provider is gone', 'gone'], ['the first provider takes it (control)', 'takes']]) {
    const outcome = { refuses: 'gets its answer back with the reason', gone: 'keeps its reply (nothing given back, no onAnswer)', takes: 'settles too' }[first]
    row('CARD-REFUSED-DT-02', label, 'R7.3/R7.4: one reply answering a projected card (' + label + '), then an own card → the own card settles; the projected card ' + outcome, async (t) => {
      const w = await answerWorld(t)
      const own = await w.ask(Q.free)
      const projected = w.project([projectedCard(P.card, Q.single)], { fail: () => (first === 'refuses' ? refusalWith(ANSWERS.reason) : false) })
      const answer = wire(Q.single.id, ['Stable'])
      const reply = await w.send([cardOf(P.card, answer), cardOf(own, wire(Q.free.id, [], 'FBTEST own answer'))], { admit: false })
      if (first === 'gone') projected.dispose()
      await w.admit(reply)
      assert.deepEqual(w.pending(own), [], 'the first card\'s provider blocked an own card')
      assert.deepEqual(await w.settled(own, [Q.free.id]), { answered: [Q.free.id], skipped: [] })
      if (first === 'refuses') {
        assert.deepEqual(w.returned(P.card), [givenBack(answer, ANSWERS.reason)])
        assert.deepEqual(w.pending(P.card), [Q.single.id])
      }
      if (first === 'gone') assert.deepEqual(projected.source.calls, [], 'a gone provider was called')
      if (first === 'takes') assert.deepEqual(w.pending(P.card), [])
    })
  }
  row('CARD-REFUSED-DT-03', 'two projected cards, one refuses', 'R7.3: one reply answering two projected cards of one provider, the first refused with a reason and the second taken → onAnswer for both; the second settles, the first gets its answer back', async (t) => {
    const w = await answerWorld(t)
    const { source } = w.project([projectedCard(P.card, Q.single), projectedCard(P.other, Q.free)], { fail: (answer) => (answer.cardId === P.card ? refusalWith(ANSWERS.reason) : false) })
    const answer = wire(Q.single.id, ['Stable'])
    await w.send([cardOf(P.card, answer), cardOf(P.other, wire(Q.free.id, [], 'FBTEST later'))])
    assert.deepEqual(sorted(source.calls.map((c) => c.cardId)), sorted([P.card, P.other]), 'each card reached onAnswer: ' + json(source.calls))
    assert.deepEqual(w.pending(P.other), [], 'the refusal of one card stopped the other')
    assert.deepEqual(w.returned(P.other), [])
    assert.deepEqual(w.pending(P.card), [Q.single.id])
    assert.deepEqual(w.returned(P.card), [givenBack(answer, ANSWERS.reason)])
  })

  // ============================================================== R7.6: only the provider's refusal is a give-back (DT)
  // (A part-way refusal inside one card cannot be built: a provider's projected card carries ONE question.)
  row('CARD-REFUSED-DT-04', 'table write fails', 'R7.6: the provider takes the answer but the store\'s table write then fails → that failure is not turned into a give-back: nothing comes back on the card (no returnedAnswers)', async (t) => {
    let fail = false
    const writes = new Set(['put', 'update', 'delete', 'deleteMany'])
    const wrapTable = (table) => new Proxy(table, { get(target, name) {
      const value = Reflect.get(target, name)
      if (typeof value !== 'function') return value
      return (...args) => (fail && writes.has(name) ? Promise.reject(new Error('fbtest: the table write failed')) : value.apply(target, args))
    } })
    const w = await answerWorld(t, { wrapTable })
    const { source } = w.project([projectedCard(P.card, Q.single)], { fail: () => { fail = true; return false } })
    const reply = await w.send([cardOf(P.card, wire(Q.single.id, ['Stable']))], { admit: false })
    await w.admit(reply).catch(() => {})
    fail = false
    assert.equal(source.calls.length, 1, 'precondition: the provider took the answer')
    assert.deepEqual(w.returned(P.card), [], 'a table failure was turned into a give-back')
  })

  // ============================================================== R7.4: a provider gone at admission (ST)
  row('CARD-REFUSED-ST-02', 'gone, kept', 'R7.4: the route answers a projected card; its provider unregisters before DSH admits the reply → no onAnswer, nothing given back (the reply stays in the card\'s outbox); the provider registers again → the card is listed with its question pending and no returnedAnswers; across a restart still nothing given back', async (t) => {
    const w = await answerWorld(t)
    const first = w.project([projectedCard(P.card, Q.single)])
    const reply = await w.send([cardOf(P.card, wire(Q.single.id, ['Stable']))], { admit: false })
    first.dispose()
    await w.admit(reply)
    assert.deepEqual(first.source.calls, [], 'a gone provider was called')
    assert.deepEqual(w.returned(P.card), [], 'a gone provider\'s answer was given back')
    w.project([projectedCard(P.card, Q.single)])
    await turns()
    assert.deepEqual(w.returned(P.card), [], 'given back once the provider returned')
    await w.restart()
    await turns()
    assert.deepEqual(w.returned(P.card), [], 'given back after a restart')
  })

  // ============================================================== R7.5: ask_user's description and the persona
  row('CARD-COMPOSER-EP-05', 'tool description', 'R7.5: QUESTION_CARD.description names no [ask:], [/ask] or [skip]; it says answers arrive as user messages carrying the envelope {cards: [{cardId, answers}]}, one grouped wake identifying each question (others possibly still pending), an empty selection without text = skipped, and a message without the envelope answers nothing', async () => {
    const { QUESTION_CARD } = await importBound(ANSWERS.constants)
    const text = QUESTION_CARD.description
    for (const literal of DESCRIPTION.removedLiterals) assert.equal(text.includes(literal), false, 'the description still names ' + literal + ': ' + text)
    for (const word of DESCRIPTION.envelope) assert.match(text, word, 'the envelope {cards: [{cardId, answers}]}')
    for (const [what, pattern] of [['a user message', DESCRIPTION.userMessage], ['grouped delivery', DESCRIPTION.grouped], ['after deck completion', DESCRIPTION.deferred], ['question identity', DESCRIPTION.identity], ['others may still be pending', DESCRIPTION.stillPending], ['empty selection = skipped', DESCRIPTION.emptySkip], ['without the envelope nothing is answered', DESCRIPTION.answersNothing]]) {
      assert.match(text, pattern, 'the description must say ' + what + ': ' + text)
    }
  })
  row('CARD-COMPOSER-EP-06', 'persona', 'R7.5: Fishball\'s persona (PERSONA_ROLE) names no [ask:], [/ask] or [skip]', async () => {
    const { PERSONA_ROLE } = await importBound(SUBJECT.persona)
    const text = typeof PERSONA_ROLE === 'string' ? PERSONA_ROLE : json(PERSONA_ROLE)
    for (const literal of DESCRIPTION.removedLiterals) assert.equal(text.includes(literal), false, 'the persona still names ' + literal)
  })
}
