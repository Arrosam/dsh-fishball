/**
 * C02 (关闭卡片直接送答 / a closed card deck delivers answers directly to the issuing session; split task C02). Black box,
 * written from the requirements only (src/ was not read for expectations). M = the main (manager) session, A and B = two
 * board tasks' own ordinary Sessions, A2 = a replacement Session, X = an unbound Session.
 *
 * Requirement facts restated:
 * - answer(body {sessionId, deckId, submissionId, cards: [{cardId, version, answers}], attachments?}): sessionId names the
 *   round's issuing Session; every card must be that issuer's (session and, for a task card, its task) and the issuer
 *   current (main: still the manager; task: still bound); deckId its current round. Accepted {ok, queued, closed};
 *   refusals expired / already-settled / invalid-arguments / unknown-target. A task round is queued ONLY through
 *   enqueueForTask on that Session's lane (Q04 stamp); without enqueueForTask it is refused with nothing written.
 * - A staged answer (others of the issuer still open) is held on the issuer's lane until a close marker of the SAME round
 *   is pending there: no other wake (board fact, direct owner input) carries it; another issuer's close never releases it.
 *   The issuer's last open question commits answers + marker in one append (closed: true); other issuers' questions
 *   neither hold nor trigger it.
 * - closeDeck({sessionId, deckId}): formal send; {ok, closed: true}; {ok, closed: false} writing nothing for a round
 *   without answers; a retry of a closed round {ok, closed: true} with no second marker; expired / invalid-arguments.
 *   After a close the issuer has a new round id.
 * - Replay: an identical retry returns the original result and writes nothing (also after close and after restart); the
 *   same submissionId with other content is already-settled and changes nothing.
 * - deck(): main's {deckId, queuedCount} as before plus decks [{sessionId, taskId?, deckId, queuedCount}] per current
 *   issuer with an open listed question or staged answers.
 * - Admission in the task's turn settles each answered card; a retired delivery never reaches main.
 * - wakeSources (card-answer, deck-close) treat a record as current while its issuing session is a current issuer.
 * - Routes: 200 ok, 400 invalid-arguments, 404 unknown-target, 409 everything else.
 *
 * Level: integration (./c02/world.mjs): real storage, question table, queue, driver, recipients, createQuestionCards and
 * registerAskRoutes; fake Agents, board port, clock and attachment admission.
 *
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | C02-1 | ST | A's 2-question card, answer one; a board fact to A; a direct owner input to A; then close | staged (closed:false); decks shows A's round queuedCount 1; A's lane holds it (stamped); fact and owner turns carry no card item; main nothing; the close delivers it once |
 * | C02-2 | ST/DT | A and B stage; retries; close B then A; retry closes; admit | one wake per Session with its own answer and its own marker; no cross-delivery; main nothing; cards settle; retries write nothing; new round ids |
 * | C02-3 | EP | stale version; reused submissionId with other answers / other card | expired / already-settled; receipts, queue, table, inputs unchanged; original retry still answers the original result |
 * | MAIN | regression | main stages, closes; main auto-close | main's lane only; tasks nothing; settles |
 * | CROSS | DT | sessionId x card issuer x deckId mismatches; unknown card | expired / unknown-target; nothing written |
 * | BODY | BVA/EP | malformed bodies | invalid-arguments; nothing written |
 * | SETTLED | ST | answer a staged / delivered question again; withdrawn question | already-settled / expired |
 * | AUTO | BVA/DT | last open question (2 open, 1 open, 0 open) with B and main pending; multi-card last answers | closed only at 0; one wake with all answers; others untouched |
 * | ISOLATE | DT | A and B staged; close A; main closes | B never released by another close |
 * | CLOSE | DT/BVA | closeDeck without answers, unknown/stale deck, unbound issuer, malformed bodies, retry | closed:false/expired/invalid/closed:true, nothing written |
 * | UNBIND | ST | A staged; A rebound / unknown task; restored | expired while not current; nothing written; restored round closes |
 * | RETIRE | ST | handed A wake, task moved to A2 before admission | nothing admitted anywhere, main nothing |
 * | CLEAR | ST | main staged, then main replaced | main's old round expired |
 * | RESTART | ST | stage M/A/B, restart, retries and close | rounds and receipts rebuilt; retries write nothing; close delivers |
 * | NOLANE | DT | no enqueueForTask | task round refused, nothing written; main works |
 * | SOURCES | DT/ST | wakeSources isCurrent over bound/unbound/cleared issuers | current only while the issuer is current |
 * | ATTACH | ST | task answer with attachments; unbinding during admission | admitted for A's own Agent; re-checked: expired, nothing written |
 * | ROUTES | DT | the routes over each result | 200/400/404/409 |
 * | B1 | DT/ST | A's answer admitted / stopped, card projection lost in a crash; restart with no port / A unbound; port registers; restart again | settled exactly once by the start replay; q1 not open; second answer already-settled; A never handed it again |
 * | DECKS | EP | deck() with no cards, main only, tasks | one entry per current issuer with open or staged; main's fields as before |
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { caseTest } from 'fishball-test-helpers/cases'
import { C02 } from './c02/names.mjs'
import { WAKE_ORIGIN, boardFact, hasCardItems, itemsOf, json, openWorld, ownerInput } from './c02/world.mjs'

const ID = C02.id
const S = C02.session
const T = C02.task
const Q = C02.question
const CODE = C02.code
const OK = C02.accepted
const CLOSE = C02.close
const OPTIONS = Object.freeze({ timeout: C02.real.testMs })
const refused = (code) => ({ ok: false, code })
const marker = (label) => 'c02:' + label + ':' + randomUUID()
const free = (id, text = marker('question-' + id)) => ({ id, question: text })
const custom = (id, text) => ({ id, selected: [], custom: text })
const STAMP_A = Object.freeze({ taskId: T.A, generation: C02.generation.first })
const STAMP_B = Object.freeze({ taskId: T.B, generation: C02.generation.first })

/** Nothing reached main: no message handed or admitted, no activation, no other issuer's record on its lane (main's own staged answers may sit there). */
function assertMainUntouched(w, label) {
  const main = w.agent(w.main)
  assert.deepEqual(main.followups, [], label + ': main was handed nothing')
  assert.deepEqual(main.requests.flat(), [], label + ': main admitted nothing')
  assert.deepEqual(w.mainActivations, [], label + ': main was never activated (no turn)')
  assert.deepEqual(w.lane(w.main).filter((r) => r.payloadRef?.sessionId !== w.main), [], label + ': no other issuer\'s record on main\'s lane')
}
/** Runs fn and checks it changed nothing observable (queue, table, deck view, list, Session inputs). Answers fn's result. */
async function unchanged(w, label, fn) {
  const before = w.snapshot()
  const result = await fn()
  await w.settle()
  assert.deepEqual(w.snapshot(), before, label + ': nothing written (queue, table, deck, list, Session inputs unchanged)')
  return result
}
/** The one handed message of `sessionId` that carries card items (exactly one). */
function oneCardWake(w, sessionId, label) {
  const wakes = w.cardWakes(sessionId)
  assert.equal(wakes.length, 1, label + ': ' + sessionId + ' gets exactly one wake with card items, got ' + wakes.length)
  return wakes[0]
}
/** Durable pending records of `sessionId`'s lane of `origin` (handed ones included). */
const storedOf = (w, sessionId, origin) => w.store.read().pending.filter((r) => r.target.sessionId === sessionId && r.origin === origin)
/** A message's item origins. */
const originsOf = (message) => [...new Set(itemsOf(message).map(({ origin }) => origin))].sort()
const CARD_ORIGINS = [WAKE_ORIGIN.cardAnswer, WAKE_ORIGIN.deckClose].sort()

/** A world where A, B (and M when asked) each filed a card of questions `ids`. */
async function withCards(t, { ids = [Q.one, Q.two], main = true, ...options } = {}) {
  const w = await openWorld(t, options)
  const card = {
    A: await w.ask(S.A, ids.map((id) => free(id))),
    B: await w.ask(S.B, ids.map((id) => free(id))),
    ...(main ? { M: await w.ask(S.M, ids.map((id) => free(id))) } : {}),
  }
  return { w, card }
}
/** `sessionId` stages one free-text answer of question `id` on `cardId`; answers {body, text, out}. */
async function stage(w, sessionId, cardId, id = Q.one, label = sessionId) {
  const text = marker('answer-' + label)
  const body = w.body(sessionId, [{ cardId, answers: [custom(id, text)] }])
  const out = await w.answer(body)
  return { body, text, out }
}

// ============================================================================ C02-1: a staged answer stays held

caseTest(ID, 'C02-1', 'A answers one of its two questions without closing: staged and queryable (decks, A\'s lane, stamped); a board fact and a direct owner input to A carry no card answer; main gets nothing; the formal close then delivers it once', OPTIONS, async (t) => {
  const { w, card } = await withCards(t, { main: false })
  const a = await stage(w, S.A, card.A)
  assert.deepEqual(a.out, OK.staged, 'one of two answered: accepted, not closed')
  const entry = w.deckOf(S.A)
  assert.ok(entry, 'deck().decks lists A\'s round: ' + json(w.questions.deck()))
  assert.deepEqual({ ...entry, deckId: typeof entry.deckId }, { sessionId: S.A, taskId: T.A, deckId: 'string', queuedCount: 1 })
  assert.equal(entry.deckId, a.body.deckId, 'the same round the answer named')
  const held = w.lane(S.A).filter((r) => r.origin === WAKE_ORIGIN.cardAnswer)
  assert.equal(held.length, 1, 'A\'s lane holds the answer: ' + json(w.lane(S.A)))
  assert.ok(json(held).includes(a.text), 'the held record is A\'s answer')
  assert.deepEqual({ ...held[0].delivery }, STAMP_A, 'queued through enqueueForTask: stamped with A\'s delivery identity')
  assert.deepEqual(storedOf(w, S.A, WAKE_ORIGIN.deckClose), [], 'no close marker yet')
  assert.deepEqual(w.lane(S.B), [], 'nothing on B\'s lane')
  assert.deepEqual(w.cardWakes(S.A), [], 'not delivered before the close')

  // Another wake on A's lane: a board fact through enqueueForTask.
  const fact = marker('fact')
  await w.recipients.enqueueForTask(T.A, boardFact(fact))
  await w.clock.advance(C02.clock.windowMs)
  await w.settle()
  const A = w.agent(S.A)
  assert.equal(A.followups.length, 1, 'the fact is handed to A: ' + json(A.followups))
  assert.deepEqual(itemsOf(A.followups[0]).map(({ key }) => key), [fact], 'the fact\'s wake carries only the fact')
  const factTurn = await w.admit(S.A, A.followups[0])
  assert.ok(!factTurn.admitted.some(hasCardItems), 'the fact turn admitted no card item')

  // A direct owner message in A's Session.
  const ownerTurn = await w.admit(S.A, ownerInput(marker('owner')))
  assert.ok(!ownerTurn.admitted.some(hasCardItems), 'the owner turn admitted no card item: ' + json(ownerTurn.admitted))
  assert.ok(!json(A.requests).includes(a.text) && !json(A.followups).includes(a.text), 'no card answer entered A\'s Session input')
  assert.deepEqual(w.cardWakes(S.A), [])
  assert.equal(w.lane(S.A).filter((r) => r.origin === WAKE_ORIGIN.cardAnswer).length, 1, 'still held on A\'s lane')
  assert.equal(w.deckOf(S.A)?.queuedCount, 1, 'still queryable')
  assertMainUntouched(w, 'C02-1 held')

  // The formal send releases it.
  assert.deepEqual(await w.closeDeck({ sessionId: S.A, deckId: a.body.deckId }), CLOSE.closed)
  const wake = oneCardWake(w, S.A, 'C02-1 close')
  assert.deepEqual(originsOf(wake), CARD_ORIGINS, 'the answer and its round marker arrive together')
  assert.ok(json(wake).includes(a.text))
  await w.admit(S.A, wake)
  await w.eventually(() => !w.listedIds(card.A).includes(Q.one))
  assert.deepEqual(w.listedIds(card.A), [Q.two], 'the answered question settled and left the list')
  assertMainUntouched(w, 'C02-1 closed')
  assert.deepEqual(w.cardWakes(S.B), [])
})

// ============================================================================ C02-2: two task rounds, reverse order

caseTest(ID, 'C02-2', 'A and B stage answers; B is sent first, then A, each submission and close retried: each Session gets exactly one wake with its own answer and marker, no cross-delivery, main nothing; each card settles on admission; retries write nothing; a new round id follows', OPTIONS, async (t) => {
  const { w, card } = await withCards(t)
  const a = await stage(w, S.A, card.A, Q.one, 'A')
  const b = await stage(w, S.B, card.B, Q.one, 'B')
  assert.deepEqual([a.out, b.out], [OK.staged, OK.staged])
  assert.equal(typeof a.body.deckId, 'string', 'A\'s round id is queryable in deck().decks')
  assert.equal(typeof b.body.deckId, 'string', 'B\'s round id is queryable in deck().decks')
  for (const [label, s] of [['A', a], ['B', b]]) {
    assert.deepEqual(await unchanged(w, label + ' identical retry', () => w.questions.answer(s.body)), OK.staged, label + ': an identical retry answers the original result')
  }
  const deck = { A: a.body.deckId, B: b.body.deckId }

  assert.deepEqual(await w.closeDeck({ sessionId: S.B, deckId: deck.B }), CLOSE.closed, 'B sent first')
  assert.equal(storedOf(w, S.B, WAKE_ORIGIN.deckClose).length, 1, 'one marker on B\'s lane')
  assert.deepEqual(await w.closeDeck({ sessionId: S.B, deckId: deck.B }), CLOSE.closed, 'B close retried')
  assert.equal(storedOf(w, S.B, WAKE_ORIGIN.deckClose).length, 1, 'no second marker on B\'s lane')
  assert.deepEqual(w.cardWakes(S.A), [], 'B\'s close released nothing of A')
  assert.deepEqual(await w.closeDeck({ sessionId: S.A, deckId: deck.A }), CLOSE.closed, 'then A')
  assert.deepEqual(await w.closeDeck({ sessionId: S.A, deckId: deck.A }), CLOSE.closed, 'A close retried')
  assert.equal(storedOf(w, S.A, WAKE_ORIGIN.deckClose).length, 1, 'no second marker on A\'s lane')
  for (const [label, s] of [['A', a], ['B', b]]) {
    assert.deepEqual(await unchanged(w, label + ' retry after close', () => w.questions.answer(s.body)), OK.staged, label + ': retry after the close answers the original result')
  }

  const wakeB = oneCardWake(w, S.B, 'B')
  const wakeA = oneCardWake(w, S.A, 'A')
  assert.deepEqual(originsOf(wakeB), CARD_ORIGINS, 'B: its answer and its marker')
  assert.deepEqual(originsOf(wakeA), CARD_ORIGINS, 'A: its answer and its marker')
  assert.ok(json(wakeB).includes(b.text) && json(wakeB).includes(deck.B), 'B\'s wake holds B\'s answer and B\'s round')
  assert.ok(json(wakeA).includes(a.text) && json(wakeA).includes(deck.A), 'A\'s wake holds A\'s answer and A\'s round')
  assert.ok(!json(wakeB).includes(a.text) && !json(wakeA).includes(b.text), 'no cross-delivery')
  if (deck.A !== deck.B) assert.ok(!json(wakeB).includes(deck.A) && !json(wakeA).includes(deck.B), 'no foreign round marker')
  assertMainUntouched(w, 'C02-2 sent')

  await w.admit(S.B, wakeB)
  await w.admit(S.A, wakeA)
  await w.eventually(() => !w.listedIds(card.A).includes(Q.one) && !w.listedIds(card.B).includes(Q.one))
  assert.deepEqual(w.listedIds(card.A), [Q.two], 'A\'s answered question settled')
  assert.deepEqual(w.listedIds(card.B), [Q.two], 'B\'s answered question settled')
  assert.deepEqual(w.listedIds(card.M), [Q.one, Q.two], 'main\'s card untouched')
  assert.ok(!json(w.agent(S.A).requests).includes(b.text) && !json(w.agent(S.B).requests).includes(a.text), 'no Session admitted the other\'s answer')
  assertMainUntouched(w, 'C02-2 admitted')

  // After the close: new rounds, and every retry still writes nothing.
  for (const [label, s, old] of [['A', S.A, deck.A], ['B', S.B, deck.B]]) {
    const now = w.deckOf(s)
    assert.ok(now && typeof now.deckId === 'string' && now.deckId !== old, label + ': a new round id after the close: ' + json(now))
    assert.equal(now.queuedCount, 0, label + ': the new round holds nothing')
    assert.deepEqual(await unchanged(w, label + ' close retry after admission', () => w.questions.closeDeck({ sessionId: s, deckId: old })), CLOSE.closed)
  }
  for (const [label, s] of [['A', a], ['B', b]]) {
    assert.deepEqual(await unchanged(w, label + ' retry after admission', () => w.questions.answer(s.body)), OK.staged)
  }
  assert.equal(w.cardWakes(S.A).length + w.cardWakes(S.B).length, 2, 'still one wake each')
  const reportA = await w.withdraw(S.A, card.A, [Q.one])
  assert.deepEqual(reportA?.answered, [Q.one], 'A\'s report: answered ' + json(reportA))
})

// ============================================================================ C02-3: stale version, reused submissionId

caseTest(ID, 'C02-3', 'a stale card version is expired; a submissionId reused with other answers or another question is already-settled; receipts, queue, table and Session inputs are unchanged and the original retry still answers the original result', OPTIONS, async (t) => {
  const { w, card } = await withCards(t)
  for (const s of [S.A, S.M]) {
    const cardId = s === S.A ? card.A : card.M
    const a = await stage(w, s, cardId)
    assert.deepEqual(a.out, OK.staged, s + ' staged')
    const staleBody = w.body(s, [{ cardId, version: C02.staleVersion, answers: [custom(Q.two, marker('stale'))] }])
    assert.deepEqual(await unchanged(w, s + ' stale version', () => w.questions.answer(staleBody)), refused(CODE.expired), s + ': stale version')
    const otherAnswers = { ...a.body, cards: [{ ...a.body.cards[0], answers: [custom(Q.one, marker('other'))] }] }
    assert.deepEqual(await unchanged(w, s + ' reuse, other answer', () => w.questions.answer(otherAnswers)), refused(CODE.alreadySettled), s + ': same submissionId, other answer')
    const otherQuestion = { ...a.body, cards: [{ ...a.body.cards[0], answers: [custom(Q.two, a.text)] }] }
    assert.deepEqual(await unchanged(w, s + ' reuse, other question', () => w.questions.answer(otherQuestion)), refused(CODE.alreadySettled), s + ': same submissionId, other question')
    assert.deepEqual(await unchanged(w, s + ' original retry', () => w.questions.answer(a.body)), OK.staged, s + ': the original receipt still answers')
    assert.equal(w.deckOf(s)?.queuedCount, 1, s + ': still one staged answer')
  }
  assertMainUntouched(w, 'C02-3')
  assert.deepEqual(w.cardWakes(S.A), [])
})

// ============================================================================ main's own deck (regression)

caseTest(ID, 'MAIN', 'main\'s own round as before: a staged answer on main\'s lane (deck() deckId/queuedCount, decks entry without taskId), the close reaches main only, admission settles; main\'s last answer auto-closes', OPTIONS, async (t) => {
  const { w, card } = await withCards(t)
  const m = await stage(w, S.M, card.M)
  assert.deepEqual(m.out, OK.staged)
  const deck = w.questions.deck()
  assert.equal(deck.deckId, m.body.deckId, 'deck().deckId is main\'s current round')
  assert.equal(deck.queuedCount, 1, 'deck().queuedCount counts main\'s staged answer')
  assert.deepEqual(w.deckOf(S.M), { sessionId: S.M, deckId: m.body.deckId, queuedCount: 1 }, 'main\'s decks entry carries no taskId')
  assert.equal(w.lane(S.M).filter((r) => r.origin === WAKE_ORIGIN.cardAnswer).length, 1, 'held on main\'s lane')
  assert.deepEqual([w.lane(S.A), w.lane(S.B)], [[], []], 'no task lane holds it')
  assert.deepEqual(await w.closeDeck({ sessionId: S.M, deckId: m.body.deckId }), CLOSE.closed)
  const wake = oneCardWake(w, S.M, 'main')
  assert.ok(json(wake).includes(m.text))
  assert.deepEqual([w.agent(S.A).followups, w.agent(S.B).followups], [[], []], 'the tasks get nothing')
  await w.admit(S.M, wake)
  await w.eventually(() => !w.listedIds(card.M).includes(Q.one))
  assert.deepEqual(w.listedIds(card.M), [Q.two])
  const last = await stage(w, S.M, card.M, Q.two, 'M-last')
  assert.deepEqual(last.out, OK.closed, 'main\'s last open question closes its round')
  assert.equal(w.cardWakes(S.M).length, 2, 'a second main wake')
  assert.ok(json(w.cardWakes(S.M)[1]).includes(last.text))
  assert.deepEqual([w.cardWakes(S.A), w.cardWakes(S.B)], [[], []])
  assert.deepEqual(w.listedIds(card.A), [Q.one, Q.two], 'A\'s questions neither held nor answered by main')
})

// ============================================================================ cross-issuer bodies (decision table)

caseTest(ID, 'CROSS', 'a body whose sessionId, deck or cards do not all belong to one current issuer is refused and writes nothing; an unknown card is unknown-target', OPTIONS, async (t) => {
  const { w, card } = await withCards(t)
  const ans = (id = Q.one) => [custom(id, marker('cross'))]
  const rows = [
    ['main\'s session, A\'s card', () => w.body(S.M, [{ cardId: card.A, answers: ans() }]), CODE.expired],
    ['A\'s session, B\'s card', () => w.body(S.A, [{ cardId: card.B, answers: ans() }]), CODE.expired],
    ['B\'s session, A\'s card', () => w.body(S.B, [{ cardId: card.A, answers: ans() }]), CODE.expired],
    ['A\'s session, main\'s card', () => w.body(S.A, [{ cardId: card.M, answers: ans() }]), CODE.expired],
    ['A\'s session, A\'s card and B\'s card', () => w.body(S.A, [{ cardId: card.A, answers: ans() }, { cardId: card.B, answers: ans() }]), CODE.expired],
    ['main\'s session, main\'s card and A\'s card', () => w.body(S.M, [{ cardId: card.M, answers: ans() }, { cardId: card.A, answers: ans() }]), CODE.expired],
    ['A\'s session, unknown deck', () => w.body(S.A, [{ cardId: card.A, answers: ans() }], { deckId: C02.unknownDeck }), CODE.expired],
    ['main\'s session, unknown deck', () => w.body(S.M, [{ cardId: card.M, answers: ans() }], { deckId: C02.unknownDeck }), CODE.expired],
    ['unbound session X, A\'s card and deck', () => ({ ...w.body(S.A, [{ cardId: card.A, answers: ans() }]), sessionId: S.X }), CODE.expired],
    ['A2 (no binding), A\'s card and deck', () => ({ ...w.body(S.A, [{ cardId: card.A, answers: ans() }]), sessionId: S.A2 }), CODE.expired],
    ['A\'s session, unknown card', () => w.body(S.A, [{ cardId: C02.unknownCard, answers: ans() }]), CODE.unknownTarget],
  ]
  for (const [label, body, code] of rows) {
    assert.deepEqual(await unchanged(w, label, () => w.questions.answer(body())), refused(code), label)
  }
  assertMainUntouched(w, 'CROSS')
  assert.deepEqual([w.lane(S.A), w.lane(S.B)], [[], []])
  assert.deepEqual(await w.answer(w.body(S.A, [{ cardId: card.A, answers: ans() }])), OK.staged, 'control: A\'s own body is accepted')
})

// ============================================================================ malformed bodies (BVA/EP)

caseTest(ID, 'BODY', 'malformed answer bodies are invalid-arguments and write nothing', OPTIONS, async (t) => {
  const { w, card } = await withCards(t, { main: false })
  const good = () => w.body(S.A, [{ cardId: card.A, answers: [custom(Q.one, marker('body'))] }])
  const without = (field) => { const b = good(); delete b[field]; return b }
  const rows = [
    ['null', () => null], ['a string', () => 'body'], ['an array', () => []], ['{}', () => ({})],
    ['no sessionId', () => without('sessionId')], ['sessionId empty', () => ({ ...good(), sessionId: '' })],
    ['sessionId blank', () => ({ ...good(), sessionId: '   ' })], ['sessionId a number', () => ({ ...good(), sessionId: 42 })],
    ['no deckId', () => without('deckId')], ['deckId empty', () => ({ ...good(), deckId: '' })], ['deckId null', () => ({ ...good(), deckId: null })],
    ['no submissionId', () => without('submissionId')], ['submissionId empty', () => ({ ...good(), submissionId: '' })],
    ['no cards', () => without('cards')], ['cards an object', () => ({ ...good(), cards: {} })], ['cards empty', () => ({ ...good(), cards: [] })],
    ['a card without answers', () => { const b = good(); delete b.cards[0].answers; return b }],
    ['selected not an array', () => { const b = good(); b.cards[0].answers = [{ id: Q.one, selected: C02.option.yes }]; return b }],
  ]
  for (const [label, body] of rows) {
    assert.deepEqual(await unchanged(w, label, () => w.questions.answer(body())), refused(CODE.invalid), label)
  }
  assertMainUntouched(w, 'BODY')
})

// ============================================================================ already answered / withdrawn questions

caseTest(ID, 'SETTLED', 'a question already staged or already delivered is already-settled under a new submission; a withdrawn question is expired; nothing written', OPTIONS, async (t) => {
  const { w, card } = await withCards(t, { ids: [Q.one, Q.two, Q.three], main: false })
  const a = await stage(w, S.A, card.A)
  assert.deepEqual(a.out, OK.staged)
  const again = () => w.body(S.A, [{ cardId: card.A, answers: [custom(Q.one, marker('again'))] }])
  assert.deepEqual(await unchanged(w, 'staged again', () => w.questions.answer(again())), refused(CODE.alreadySettled), 'already staged')
  const report = await w.withdraw(S.A, card.A, [Q.three])
  assert.equal(report?.ok, true, 'A withdraws its third question: ' + json(report))
  await w.settle()
  const withdrawn = () => w.body(S.A, [{ cardId: card.A, answers: [custom(Q.three, marker('withdrawn'))] }])
  assert.deepEqual(await unchanged(w, 'withdrawn', () => w.questions.answer(withdrawn())), refused(CODE.expired), 'withdrawn question')
  assert.deepEqual(await w.closeDeck({ sessionId: S.A, deckId: a.body.deckId }), CLOSE.closed)
  await w.admit(S.A, oneCardWake(w, S.A, 'SETTLED'))
  await w.eventually(() => !w.listedIds(card.A).includes(Q.one))
  assert.deepEqual(await unchanged(w, 'delivered again', () => w.questions.answer(again())), refused(CODE.alreadySettled), 'already delivered')
  assertMainUntouched(w, 'SETTLED')
})

// ============================================================================ auto close at the last open question

caseTest(ID, 'AUTO', 'A\'s round closes exactly when its last open question is answered (2 open -> staged, 1 open -> staged, 0 -> closed) with B\'s and main\'s questions still pending; one wake holds all of A\'s answers; B and main untouched', OPTIONS, async (t) => {
  const w = await openWorld(t)
  const c1 = await w.ask(S.A, [free(Q.one)])
  const c2 = await w.ask(S.A, [free(Q.one), free(Q.two)])
  const cB = await w.ask(S.B, [free(Q.one)])
  const cM = await w.ask(S.M, [free(Q.one)])
  const x = await stage(w, S.A, c1, Q.one, 'A-c1')
  assert.deepEqual(x.out, OK.staged, 'two questions of A still open')
  const y = await stage(w, S.A, c2, Q.one, 'A-c2-q1')
  assert.deepEqual(y.out, OK.staged, 'one question of A still open')
  assert.equal(w.deckOf(S.A)?.queuedCount, 2)
  assert.deepEqual(w.cardWakes(S.A), [])
  const z = await stage(w, S.A, c2, Q.two, 'A-c2-q2')
  assert.deepEqual(z.out, OK.closed, 'the last open question closes A\'s round (B\'s and main\'s pending ones do not hold it)')
  const wake = oneCardWake(w, S.A, 'AUTO')
  for (const s of [x, y, z]) assert.ok(json(wake).includes(s.text), 'the wake holds every staged answer')
  assert.equal(storedOf(w, S.A, WAKE_ORIGIN.deckClose).length, 1, 'one marker')
  assert.deepEqual([w.cardWakes(S.B), w.lane(S.B)], [[], []], 'B untouched')
  assertMainUntouched(w, 'AUTO')
  assert.deepEqual([w.listedIds(cB), w.listedIds(cM)], [[Q.one], [Q.one]])
  assert.equal(w.deckOf(S.B)?.queuedCount, 0)
  await w.admit(S.A, wake)
  await w.eventually(() => w.listedIds(c1).length === 0 && w.listedIds(c2).length === 0)
  assert.deepEqual([w.listed(c1), w.listed(c2)], [null, null], 'A\'s cards settled')
  assert.equal(w.deckOf(S.A), null, 'A has no open question and nothing staged: no decks entry')
})

caseTest(ID, 'AUTO-MULTI', 'one submission answering A\'s last questions on two cards closes the round in one append; the wake holds both', OPTIONS, async (t) => {
  const w = await openWorld(t)
  const c1 = await w.ask(S.A, [free(Q.one)])
  const c2 = await w.ask(S.A, [free(Q.one)])
  await w.ask(S.B, [free(Q.one)])
  const t1 = marker('multi-1')
  const t2 = marker('multi-2')
  const body = w.body(S.A, [{ cardId: c1, answers: [custom(Q.one, t1)] }, { cardId: c2, answers: [{ id: Q.one, selected: [], custom: t2 }] }])
  assert.deepEqual(await w.answer(body), OK.closed)
  const wake = oneCardWake(w, S.A, 'AUTO-MULTI')
  assert.ok(json(wake).includes(t1) && json(wake).includes(t2))
  assert.deepEqual(await unchanged(w, 'retry', () => w.questions.answer(body)), OK.closed, 'an identical retry answers the original closed result')
  assertMainUntouched(w, 'AUTO-MULTI')
  assert.deepEqual(w.cardWakes(S.B), [])
})

// ============================================================================ isolation between rounds

caseTest(ID, 'ISOLATE', 'A and B both stage; closing A and closing main release nothing of B; B\'s own close does', OPTIONS, async (t) => {
  const { w, card } = await withCards(t)
  const a = await stage(w, S.A, card.A, Q.one, 'A')
  const b = await stage(w, S.B, card.B, Q.one, 'B')
  const m = await stage(w, S.M, card.M, Q.one, 'M')
  assert.deepEqual(await w.closeDeck({ sessionId: S.A, deckId: a.body.deckId }), CLOSE.closed)
  assert.deepEqual(await w.closeDeck({ sessionId: S.M, deckId: m.body.deckId }), CLOSE.closed)
  await w.clock.advance(C02.clock.windowMs)
  await w.settle()
  assert.equal(oneCardWake(w, S.A, 'A').constructor, Object)
  assert.ok(!json(w.cardWakes(S.A)).includes(b.text) && !json(w.cardWakes(S.M)).includes(b.text), 'B\'s answer travelled with no other round')
  assert.deepEqual(w.agent(S.B).followups, [], 'B got nothing')
  assert.equal(w.lane(S.B).filter((r) => r.origin === WAKE_ORIGIN.cardAnswer).length, 1, 'B\'s answer still held')
  assert.equal(w.deckOf(S.B)?.queuedCount, 1)
  assert.deepEqual(await w.closeDeck({ sessionId: S.B, deckId: b.body.deckId }), CLOSE.closed)
  const wakeB = oneCardWake(w, S.B, 'B')
  assert.ok(json(wakeB).includes(b.text) && !json(wakeB).includes(a.text) && !json(wakeB).includes(m.text))
})

// ============================================================================ closeDeck table

caseTest(ID, 'CLOSE', 'closeDeck: a round without answers {ok, closed:false} writing nothing; unknown deck, unbound issuer, stale deck expired; malformed invalid-arguments; a retry closed:true without a second marker', OPTIONS, async (t) => {
  const { w, card } = await withCards(t)
  const deckA = w.deckOf(S.A)?.deckId
  assert.equal(typeof deckA, 'string', 'A\'s round is listed while it has an open question: ' + json(w.questions.deck()))
  assert.equal(w.deckOf(S.A).queuedCount, 0)
  assert.deepEqual(await unchanged(w, 'empty A', () => w.questions.closeDeck({ sessionId: S.A, deckId: deckA })), CLOSE.empty, 'A\'s round holds no answer')
  assert.deepEqual(await unchanged(w, 'empty M', () => w.questions.closeDeck({ sessionId: S.M, deckId: w.deckOf(S.M).deckId })), CLOSE.empty, 'main\'s round holds no answer')
  for (const [label, body, code] of [
    ['unknown deck', { sessionId: S.A, deckId: C02.unknownDeck }, CODE.expired],
    ['unbound X', { sessionId: S.X, deckId: deckA }, CODE.expired],
    ['A2 not bound', { sessionId: S.A2, deckId: deckA }, CODE.expired],
    ['null', null, CODE.invalid], ['{}', {}, CODE.invalid], ['no deckId', { sessionId: S.A }, CODE.invalid],
    ['no sessionId', { deckId: deckA }, CODE.invalid], ['blank sessionId', { sessionId: ' ', deckId: deckA }, CODE.invalid],
    ['empty deckId', { sessionId: S.A, deckId: '' }, CODE.invalid],
  ]) {
    assert.deepEqual(await unchanged(w, label, () => w.questions.closeDeck(body)), refused(code), label)
  }
  const a = await stage(w, S.A, card.A)
  assert.equal(a.body.deckId, deckA, 'an empty close changed no round')
  assert.deepEqual(await w.closeDeck({ sessionId: S.A, deckId: deckA }), CLOSE.closed)
  assert.deepEqual(await w.closeDeck({ sessionId: S.A, deckId: deckA }), CLOSE.closed, 'retry')
  assert.equal(storedOf(w, S.A, WAKE_ORIGIN.deckClose).length, 1, 'no second marker')
  const next = w.deckOf(S.A)?.deckId
  assert.ok(typeof next === 'string' && next !== deckA, 'a new round id')
  const stale = w.body(S.A, [{ cardId: card.A, answers: [custom(Q.two, marker('stale-deck'))] }], { deckId: deckA })
  assert.deepEqual(await unchanged(w, 'answer on the closed round', () => w.questions.answer(stale)), refused(CODE.expired), 'an answer naming the closed round')
  assert.equal(oneCardWake(w, S.A, 'CLOSE').constructor, Object)
  assertMainUntouched(w, 'CLOSE')
})

// ============================================================================ unbinding A

for (const [row, unbind] of [
  ['rebound to A2', (w) => w.port.set(T.A, { taskSessionId: S.A2 })],
  ['taskOf null (task gone)', (w) => w.port.drop(T.A)],
]) {
  caseTest(ID, 'UNBIND ' + row, 'A staged, then A is not current (' + row + '): A\'s round leaves decks; answer and close are expired and write nothing; nothing reaches main; bound again, the round closes and delivers to A', OPTIONS, async (t) => {
    const { w, card } = await withCards(t)
    const a = await stage(w, S.A, card.A)
    unbind(w)
    w.questions.bindingsChanged?.()
    assert.equal(w.deckOf(S.A), null, 'no decks entry for an issuer that is not current')
    const next = w.body(S.A, [{ cardId: card.A, version: a.body.cards[0].version, answers: [custom(Q.two, marker('unbound'))] }], { deckId: a.body.deckId })
    assert.deepEqual(await unchanged(w, 'answer', () => w.questions.answer(next)), refused(CODE.expired))
    assert.deepEqual(await unchanged(w, 'close', () => w.questions.closeDeck({ sessionId: S.A, deckId: a.body.deckId })), refused(CODE.expired))
    assert.deepEqual(w.cardWakes(S.A), [])
    assertMainUntouched(w, 'UNBIND')
    w.port.set(T.A, { taskSessionId: S.A })
    w.questions.bindingsChanged?.()
    assert.deepEqual(w.deckOf(S.A), { sessionId: S.A, taskId: T.A, deckId: a.body.deckId, queuedCount: 1 }, 'bound again: the staged round is back')
    assert.deepEqual(await w.closeDeck({ sessionId: S.A, deckId: a.body.deckId }), CLOSE.closed)
    assert.ok(json(oneCardWake(w, S.A, 'rebound')).includes(a.text))
    assertMainUntouched(w, 'UNBIND rebound')
  })
}

// ============================================================================ retired delivery (Q04 identity change)

caseTest(ID, 'RETIRE', 'A\'s closed round is handed, then task A moves to Session A2 before admission: A admits no card item, A2 and main get nothing, nothing is re-queued to main', OPTIONS, async (t) => {
  const { w, card } = await withCards(t)
  const a = await stage(w, S.A, card.A)
  assert.deepEqual(await w.closeDeck({ sessionId: S.A, deckId: a.body.deckId }), CLOSE.closed)
  const wake = oneCardWake(w, S.A, 'handed')
  w.port.set(T.A, { taskSessionId: S.A2 })
  w.publish(S.A2)
  w.questions.bindingsChanged?.()
  const turn = await w.admit(S.A, wake)
  assert.ok(!turn.admitted.some(hasCardItems), 'the old Session admitted no card item: ' + json(turn.admitted))
  for (let i = 0; i < 3; i += 1) { w.driver.recheck(); await w.clock.advance(C02.clock.windowMs); await w.settle() }
  assert.ok(!json(w.agent(S.A2).followups).includes(a.text) && !json(w.agent(S.A2).requests).includes(a.text), 'A2 never sees A\'s answer')
  assert.equal(w.cardWakes(S.A).length, 1, 'never handed again')
  assertMainUntouched(w, 'RETIRE')
})

// ============================================================================ main cleared

caseTest(ID, 'CLEAR', 'main stages, then main\'s session is replaced: the old main round is expired for answer and close; tasks unaffected', OPTIONS, async (t) => {
  const { w, card } = await withCards(t)
  const m = await stage(w, S.M, card.M)
  const a = await stage(w, S.A, card.A)
  w.main = S.M2
  const next = w.body(S.M, [{ cardId: card.M, version: m.body.cards[0].version, answers: [custom(Q.two, marker('cleared'))] }], { deckId: m.body.deckId })
  assert.deepEqual(await unchanged(w, 'answer', () => w.questions.answer(next)), refused(CODE.expired))
  assert.deepEqual(await unchanged(w, 'close', () => w.questions.closeDeck({ sessionId: S.M, deckId: m.body.deckId })), refused(CODE.expired))
  assert.equal(w.deckOf(S.M), null, 'the old main is no current issuer')
  assert.deepEqual(w.deckOf(S.A)?.queuedCount, 1, 'A\'s round unaffected by a Clear')
  assert.deepEqual(await w.closeDeck({ sessionId: S.A, deckId: a.body.deckId }), CLOSE.closed)
  assert.ok(json(oneCardWake(w, S.A, 'CLEAR')).includes(a.text))
})

// ============================================================================ restart

caseTest(ID, 'RESTART', 'staged rounds of M, A and B survive a restart (same round ids, counts); identical retries answer the original result and write nothing, other content is already-settled; the close then delivers; after close and another restart retries still answer the original', OPTIONS, async (t) => {
  const { w, card } = await withCards(t)
  const s = { M: await stage(w, S.M, card.M, Q.one, 'M'), A: await stage(w, S.A, card.A, Q.one, 'A'), B: await stage(w, S.B, card.B, Q.one, 'B') }
  const before = { M: w.deckOf(S.M), A: w.deckOf(S.A), B: w.deckOf(S.B) }
  await w.restart()
  for (const [label, sid] of [['M', S.M], ['A', S.A], ['B', S.B]]) {
    assert.deepEqual(w.deckOf(sid), before[label], label + ': the round and its staged count are rebuilt')
    assert.deepEqual(await unchanged(w, label + ' retry', () => w.questions.answer(s[label].body)), OK.staged, label + ': identical retry')
    const other = { ...s[label].body, cards: [{ ...s[label].body.cards[0], answers: [custom(Q.one, marker('other'))] }] }
    assert.deepEqual(await unchanged(w, label + ' reuse', () => w.questions.answer(other)), refused(CODE.alreadySettled), label + ': reuse with other content')
  }
  assert.equal(w.questions.deck().queuedCount, 1, 'main\'s deck() count rebuilt')
  assertMainUntouched(w, 'RESTART staged')
  assert.deepEqual(await w.closeDeck({ sessionId: S.A, deckId: s.A.body.deckId }), CLOSE.closed)
  const wake = oneCardWake(w, S.A, 'RESTART')
  assert.ok(json(wake).includes(s.A.text) && !json(wake).includes(s.B.text))
  assert.deepEqual(w.agent(S.B).followups, [])
  await w.restart()
  assert.deepEqual(await unchanged(w, 'A retry after close + restart', () => w.questions.answer(s.A.body)), OK.staged)
  assert.deepEqual(await unchanged(w, 'A close retry after restart', () => w.questions.closeDeck({ sessionId: S.A, deckId: s.A.body.deckId })), CLOSE.closed)
  assert.equal(w.deckOf(S.B)?.queuedCount, 1, 'B still staged')
})

// ============================================================================ no enqueueForTask

caseTest(ID, 'NOLANE', 'without enqueueForTask a task round cannot be committed: refused, nothing written; main\'s round still works', OPTIONS, async (t) => {
  const { w, card } = await withCards(t, { noTaskLane: true })
  const body = w.body(S.A, [{ cardId: card.A, answers: [custom(Q.one, marker('nolane'))] }])
  const out = await unchanged(w, 'task answer', () => w.questions.answer(body))
  assert.equal(out?.ok, false, 'refused: ' + json(out))
  const last = w.body(S.B, [{ cardId: card.B, answers: [custom(Q.one, marker('nolane-b1')), custom(Q.two, marker('nolane-b2'))] }])
  const outLast = await unchanged(w, 'task last answers', () => w.questions.answer(last))
  assert.equal(outLast?.ok, false, 'refused: ' + json(outLast))
  assertMainUntouched(w, 'NOLANE')
  assert.deepEqual((await stage(w, S.M, card.M)).out, OK.staged, 'main still stages')
})

// ============================================================================ wakeSources isCurrent

caseTest(ID, 'SOURCES', 'the card-answer and deck-close views treat a record as current while its issuing session is a current issuer: A bound / unbound / bound again; main / cleared', OPTIONS, async (t) => {
  const { w, card } = await withCards(t)
  const view = (origin) => w.questions.wakeSources.find((v) => v.origin === origin)
  const a = await stage(w, S.A, card.A)
  const m = await stage(w, S.M, card.M)
  const bText = marker('B-all')
  const b = { out: await w.answer(w.body(S.B, [{ cardId: card.B, answers: [custom(Q.one, bText), custom(Q.two, bText)] }])) }
  assert.deepEqual(b.out, OK.closed, 'precondition: B\'s round closed (its marker exists)')
  const record = (sid, origin) => w.store.read().pending.find((r) => r.target.sessionId === sid && r.origin === origin)
  const answerA = record(S.A, WAKE_ORIGIN.cardAnswer)
  const answerM = w.store.read().pending.find((r) => r.target.sessionId === undefined && r.origin === WAKE_ORIGIN.cardAnswer)
  const closeB = record(S.B, WAKE_ORIGIN.deckClose)
  assert.ok(answerA && answerM, 'precondition: staged records: ' + json(w.store.read().pending))
  assert.equal(view(WAKE_ORIGIN.cardAnswer).isCurrent(answerA), true, 'A bound')
  assert.equal(view(WAKE_ORIGIN.cardAnswer).isCurrent(answerM), true, 'main')
  assert.ok(closeB, 'precondition: B\'s marker is durable: ' + json(w.store.read().pending))
  assert.equal(view(WAKE_ORIGIN.deckClose).isCurrent(closeB), true, 'B\'s marker while B is bound')
  w.port.set(T.A, { taskSessionId: S.A2 })
  w.port.drop(T.B)
  assert.equal(view(WAKE_ORIGIN.cardAnswer).isCurrent(answerA), false, 'A no longer bound')
  assert.equal(view(WAKE_ORIGIN.deckClose).isCurrent(closeB), false, 'B no longer bound')
  assert.equal(view(WAKE_ORIGIN.cardAnswer).isCurrent(answerM), true, 'main unaffected by the board')
  w.port.set(T.A, { taskSessionId: S.A })
  assert.equal(view(WAKE_ORIGIN.cardAnswer).isCurrent(answerA), true, 'A bound again')
  w.main = S.M2
  assert.equal(view(WAKE_ORIGIN.cardAnswer).isCurrent(answerM), false, 'main replaced')
  assert.equal(view(WAKE_ORIGIN.cardAnswer).isCurrent(answerA), true, 'A unaffected by a Clear')
  void a; void m
})

// ============================================================================ attachments

caseTest(ID, 'ATTACH', 'a task answer with attachments is admitted for A\'s own Agent and delivered on A\'s lane; A unbound during that admission: expired, nothing written', OPTIONS, async (t) => {
  const { w, card } = await withCards(t)
  const text = marker('attach')
  const body = w.body(S.A, [{ cardId: card.A, answers: [custom(Q.one, text)] }], { attachments: [C02.image] })
  assert.deepEqual(await w.answer(body), OK.staged)
  assert.deepEqual(w.admitCalls.map(({ agentId }) => agentId), [S.A], 'admitted for A\'s own Agent')
  const m = w.body(S.M, [{ cardId: card.M, answers: [custom(Q.one, marker('attach-m'))] }], { attachments: [C02.image] })
  assert.deepEqual(await w.answer(m), OK.staged)
  assert.equal(w.admitCalls.at(-1).agentId, S.M, 'main\'s for main\'s Agent')
  assert.deepEqual(await w.closeDeck({ sessionId: S.A, deckId: body.deckId }), CLOSE.closed)
  const wake = oneCardWake(w, S.A, 'ATTACH')
  assert.ok(json(wake).includes(text) && json(wake.content).includes(C02.image.mediaType), 'A\'s wake carries the answer and the attachment')
  assertMainUntouched(w, 'ATTACH')

  w.hooks.duringAdmit = () => { w.port.set(T.B, { taskSessionId: S.A2 }) }
  const bBody = w.body(S.B, [{ cardId: card.B, answers: [custom(Q.one, marker('attach-b'))] }], { attachments: [C02.image] })
  const before = w.snapshot()
  const out = await w.questions.answer(bBody)
  await w.settle()
  assert.deepEqual(out, refused(CODE.expired), 'B unbound during admission')
  w.port.set(T.B, { taskSessionId: S.B })
  w.hooks.duringAdmit = undefined
  assert.deepEqual(w.snapshot(), before, 'nothing written')
  assert.equal(w.admitCalls.at(-1).agentId, S.B, 'admitted for B\'s own Agent')
})

// ============================================================================ routes

caseTest(ID, 'ROUTES', 'POST answer and deck-close map results to HTTP: accepted 200, invalid-arguments 400, unknown-target 404, expired and already-settled 409', OPTIONS, async (t) => {
  const { w, card } = await withCards(t)
  const r = w.routes()
  const R = C02.route
  const body = w.body(S.A, [{ cardId: card.A, answers: [custom(Q.one, marker('route'))] }])
  assert.deepEqual(await r.post(R.answer, body), { status: R.status.ok, json: OK.staged })
  assert.deepEqual(await r.post(R.answer, body), { status: R.status.ok, json: OK.staged }, 'identical retry')
  assert.deepEqual(await r.post(R.answer, { ...body, cards: [{ ...body.cards[0], answers: [custom(Q.one, 'x')] }] }), { status: R.status.conflict, json: refused(CODE.alreadySettled) })
  assert.deepEqual(await r.post(R.answer, w.body(S.M, [{ cardId: card.A, answers: [custom(Q.two, 'x')] }])), { status: R.status.conflict, json: refused(CODE.expired) }, 'main\'s session for A\'s card')
  assert.deepEqual(await r.post(R.answer, w.body(S.A, [{ cardId: C02.unknownCard, answers: [custom(Q.one, 'x')] }])), { status: R.status.notFound, json: refused(CODE.unknownTarget) })
  assert.deepEqual(await r.post(R.answer, { sessionId: S.A }), { status: R.status.badRequest, json: refused(CODE.invalid) })
  assert.deepEqual(await r.post(R.deckClose, { sessionId: S.B, deckId: w.deckOf(S.B).deckId }), { status: R.status.ok, json: CLOSE.empty })
  assert.deepEqual(await r.post(R.deckClose, { sessionId: S.A, deckId: C02.unknownDeck }), { status: R.status.conflict, json: refused(CODE.expired) })
  assert.deepEqual(await r.post(R.deckClose, { sessionId: S.A }), { status: R.status.badRequest, json: refused(CODE.invalid) })
  assert.deepEqual(await r.post(R.deckClose, { sessionId: S.A, deckId: body.deckId }), { status: R.status.ok, json: CLOSE.closed })
  assert.ok(json(oneCardWake(w, S.A, 'ROUTES')).includes(body.cards[0].answers[0].custom))
  assertMainUntouched(w, 'ROUTES')
})

// ============================================================================ deck() / decks

caseTest(ID, 'DECKS', 'deck(): main\'s {deckId, queuedCount} as before plus decks with one entry per current issuer that has an open listed question or staged answers', OPTIONS, async (t) => {
  const w = await openWorld(t)
  const empty = w.questions.deck()
  assert.ok(Array.isArray(empty.decks), 'decks is a list: ' + json(empty))
  assert.deepEqual(empty.decks, [], 'no issuer with open or staged questions')
  assert.equal(empty.queuedCount, 0)
  const cA = await w.ask(S.A, [free(Q.one), free(Q.two)])
  const withA = w.questions.deck()
  assert.deepEqual(withA.decks.map((d) => d.sessionId), [S.A], 'only A has an open question: ' + json(withA))
  assert.deepEqual(Object.keys(withA.decks[0]).sort(), ['deckId', 'queuedCount', 'sessionId', 'taskId'])
  assert.deepEqual({ ...withA.decks[0], deckId: typeof withA.decks[0].deckId }, { sessionId: S.A, taskId: T.A, deckId: 'string', queuedCount: 0 })
  const cM = await w.ask(S.M, [free(Q.one)])
  const both = w.questions.deck()
  const mEntry = both.decks.find((d) => d.sessionId === S.M)
  assert.deepEqual(mEntry, { sessionId: S.M, deckId: both.deckId, queuedCount: 0 }, 'main\'s entry mirrors deck().deckId, no taskId')
  assert.equal(both.decks.length, 2)
  await w.withdraw(S.M, cM)
  await w.settle()
  assert.deepEqual(w.questions.deck().decks.map((d) => d.sessionId), [S.A], 'main without open or staged: no entry')
  const a = await stage(w, S.A, cA)
  assert.deepEqual(w.deckOf(S.A), { sessionId: S.A, taskId: T.A, deckId: a.body.deckId, queuedCount: 1 }, 'the staged answer is counted in A\'s current round')
  assert.equal(w.questions.deck().queuedCount, 0, 'main\'s own count does not include A\'s staged answer')
})

// ============================================================================ B1: replay at start without the board's port

/** The stored card record of `cardId` (deep copy). */
const storedCard = (w, cardId) => w.entries().find(([, value]) => value?.cardId === cardId && value?.deckId === undefined)?.[1] ?? null
/** How often the card records the outcome of member `seq` (its receipts). */
const receiptsOf = (w, cardId, seq) => (storedCard(w, cardId)?.receipts ?? []).filter((receipt) => receipt.seq === seq).length
/** The settled-but-unprojected entry of handed message `id`, if the queue still holds one. */
const unprojected = (w, id) => w.store.read().settled.some((entry) => entry.messageId === id)

for (const [outcome, endTurn] of [
  ['admitted', (A, wake) => A.completeTurn([wake])],
  ['stopped by the owner', (A, wake) => A.stopTurn([wake], C02.dsh.userStop)],
]) {
  for (const [absence, away] of [
    ['no port registered', (w) => { w.holder.port = undefined }],
    ['A not bound (taskOf null)', (w) => { w.holder.port = w.port; w.port.drop(T.A) }],
  ]) {
    caseTest(ID, 'B1 ' + outcome + ', ' + absence, 'A\'s delivered answer is ' + outcome + ' but the crash comes before its card projection; Fishball restarts with ' + absence + ': the replay settles the card exactly once; once A is bound again q1 is not open, a second answer is already-settled and A is never handed it again; the same after another restart', OPTIONS, async (t) => {
      const { w, card } = await withCards(t, { main: false })
      const a = await stage(w, S.A, card.A)
      assert.deepEqual(await w.closeDeck({ sessionId: S.A, deckId: a.body.deckId }), CLOSE.closed)
      const wake = oneCardWake(w, S.A, 'B1 handed')
      const seq = itemsOf(wake).find(({ origin }) => origin === WAKE_ORIGIN.cardAnswer)?.seq
      assert.equal(typeof seq, 'number', 'precondition: the wake names its answer member')

      // The crash window: the queue settles the outcome, its projection onto the card fails and the process dies.
      w.hooks.failTable = true
      await endTurn(w.agent(S.A), wake)
      await w.settle()
      assert.ok(await w.eventually(() => unprojected(w, wake.id)), 'precondition: the outcome is settled but not projected: ' + json(w.store.read().settled))
      assert.equal(receiptsOf(w, card.A, seq), 0, 'precondition: the card does not record it yet')
      await w.restart(() => { w.hooks.failTable = false; away(w) })

      assert.ok(await w.eventually(() => !unprojected(w, wake.id)), 'the replay at start projected the outcome while A is not current')
      assert.equal(receiptsOf(w, card.A, seq), 1, 'the card records the outcome exactly once: ' + json(storedCard(w, card.A)))

      const check = async (label) => {
        assert.deepEqual(w.listedIds(card.A), [Q.two], label + ': q1 is not open again')
        const second = w.body(S.A, [{ cardId: card.A, answers: [custom(Q.one, marker('second'))] }])
        assert.deepEqual(await unchanged(w, label + ' second answer', () => w.questions.answer(second)), refused(CODE.alreadySettled), label + ': a second answer')
        await w.clock.advance(C02.clock.windowMs)
        await w.settle()
        assert.deepEqual(w.cardWakes(S.A), [], label + ': A is not handed the answer again')
        assert.ok(!json(w.agent(S.A).requests).includes(a.text), label + ': A admits nothing of it again')
        assert.equal(receiptsOf(w, card.A, seq), 1, label + ': still one receipt')
        assertMainUntouched(w, label)
      }
      w.port.set(T.A, { taskSessionId: S.A })
      w.setPort(w.port)
      await w.settle()
      await check('port registered')
      await w.restart()
      await check('after another restart')
    })
  }
}
