/**
 * C07 (关闭任务前撤卡 / withdraw a task's question cards before closing it), core's half at the integration level.
 * Black box, written from the lead's requirements only (questions.js withdrawTask, task-cards.js and the board's
 * close.js were not read; the C07 diff was not read).
 *
 * Requirement facts restated:
 * - withdrawTask(taskId) resolves once every still-open question of task taskId's own stored cards (cards filed by its
 *   bound Session, issuer {sessionId, taskId}) is durably withdrawn: {ok: true, taskId, cards}, one entry per stored card
 *   of the task (settled ones included), each {ok: true, cardId, withdrawn, answered, skipped, unknown}. Answered
 *   questions (a settled receipt, or an answer queued / held in the round) are 'answered', skipped ones 'skipped', only
 *   the unanswered ones 'withdrawn'. Answers and receipts stand unchanged.
 * - Refusals {ok: false, code}: invalid-arguments (blank or non-string taskId); task-not-owned (a card of the task with an
 *   open question whose issuer the board's binding does not confirm now; nothing is written); operation-failed (a
 *   storage failure; a retry repeats only what is missing).
 * - It never withdraws another task's or main's cards, and never completes a round: it enqueues, delivers and wakes
 *   nothing (no deck-close marker, no card answer), even when a held answer is left with no open question.
 * - A repeat answers the same ids and writes nothing. After it the owner's view (list(), also re-read after a restart)
 *   shows none of the task's questions; another task's card is unchanged and still answers normally; a late answer
 *   from an old page (the old version and deckId) is refused expired and nothing is queued for it.
 *
 * Level: integration (./c07/world.mjs over ./c02/world.mjs): real storage, question table, wake queue, driver,
 * recipients, createQuestionCards and registerAskRoutes; fake Agents, board port (read through taskOf) and clock. The
 * board-only gate of fishballInstance.taskCards is the system file's (./c07-close-withdraw-system.test.mjs).
 *
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | C07-1 | EP/ST | A files two cards (2 + 1 questions), B one, M one; withdrawTask(A); repeat; restart; repeat; then withdrawTask(B) | one entry per A card, every question withdrawn; A gone from the view, B's and M's items unchanged; queue unchanged, no round of A, main untouched; repeats identical and write nothing; durable across the restart; B's call reports only B's card and M stays listed |
 * | C07-2 | ST/DT | old page body for A's question; withdrawTask(A); POST the old body (route and service); refresh; answer B | 409 / refused expired, nothing written, no trace of the answer in the queue; the view lists only B's card; B's answer accepted (closed), delivered to B only |
 * | C07-3 | DT/ST | A: card X settled (answered and admitted), card Y q1 answered + q2 skipped held in the open round, q3 open; withdrawTask(A) twice more | X {answered: [q1]}, Y {withdrawn: [q3], answered: [q1], skipped: [q2]}; queue and X's receipt unchanged; no round completed though no open question is left; repeats identical, no write; a late answer to q3 expired |
 * | INVALID | BVA/EP | taskId '', ' ', tab/newline, 42, 0, null, undefined, {}, [], true | invalid-arguments; nothing written; A still listed |
 * | NOT-OWNED | DT | no port; A rebound to A2; A gone from the board; A's Session bound to another task; (control) B's binding gone | task-not-owned, nothing written, for the four; restored: ok; B's binding gone does not refuse A |
 * | NOT-OWNED-CLOSED | BVA | A's only card already withdrawn by A itself (no open question left); no port | ok, the card reported withdrawn; nothing written |
 * | NO-CARDS | BVA/EP | 'x' (one character), a longer id, both never filed a card | {ok: true, taskId, cards: []}; nothing written |
 * | FAILED | ST | a table write fails during withdrawTask(A); storage recovers; retry; repeat | operation-failed; the retry withdraws every open question (full report), A gone from the view; the repeat writes nothing |
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { C02, C07, cardReport, custom, free, json, marker, refused, skip, taskReport, threeIssuers, c07World } from './c07/world.mjs'

const ID = C07.id
const S = C02.session
const T = C02.task
const Q = C02.question
const CODE = C07.code
const OPTIONS = Object.freeze({ timeout: C07.testMs })

/** The listed items (deep copies) of the given card ids. */
const itemsOf = (w, ids) => ids.map((id) => w.listed(id))

// ============================================================================ C07-1: two cards of A, one of B and of main

caseTest(ID, 'C07-1', 'withdrawTask(A) withdraws every open question of A\'s two cards and nothing else: one entry per card, A gone from the view, B and main unchanged, nothing queued or delivered; a repeat and a restart change nothing', OPTIONS, async (t) => {
  const { w, card } = await threeIssuers(t)
  const others = itemsOf(w, [card.B, card.M])
  assert.ok(others.every(Boolean) && w.listedOf(S.A).length === 2, 'precondition: every card listed: ' + json(w.questions.list()))
  const queue = json(w.store.read())
  const markA = w.roundMark(S.A)
  const expected = taskReport(T.A, [cardReport(card.A1, { withdrawn: [Q.one, Q.two] }), cardReport(card.A2, { withdrawn: [Q.one] })])

  assert.deepEqual(await w.withdrawn(T.A, 'A'), expected, 'one entry per stored card of A, every question withdrawn')
  assert.deepEqual(w.listedOf(S.A), [], 'none of A\'s questions in the owner\'s view: ' + json(w.questions.list()))
  assert.deepEqual(itemsOf(w, [card.B, card.M]), others, 'B\'s and main\'s cards unchanged in the view')
  assert.equal(json(w.store.read()), queue, 'the queue is unchanged: nothing enqueued')
  assert.equal(w.deckOf(S.A), null, 'A has no round left with an open or staged question (C02 decks)')
  await w.assertNoRound(S.A, markA, 'C07-1')
  assert.deepEqual([w.lane(S.A), w.lane(S.B)], [[], []], 'no record on A\'s or B\'s lane')
  assert.deepEqual([w.agent(S.A).followups, w.agent(S.B).followups], [[], []], 'no Session was handed anything')

  assert.deepEqual(await w.unchanged('repeat', () => w.withdrawn(T.A, 'repeat')), expected, 'a repeat reports the same ids')
  await w.restart()
  assert.deepEqual(w.listedOf(S.A), [], 'after a restart A\'s questions stay withdrawn')
  assert.deepEqual(itemsOf(w, [card.B, card.M]), others, 'after a restart B and main unchanged')
  assert.deepEqual(await w.unchanged('repeat after restart', () => w.withdrawn(T.A, 'repeat after restart')), expected, 'the same report after a restart')

  assert.deepEqual(await w.withdrawn(T.B, 'B'), taskReport(T.B, [cardReport(card.B, { withdrawn: [Q.one, Q.two] })]), 'B\'s call reports only B\'s card')
  assert.deepEqual(itemsOf(w, [card.M]), [others[1]], 'main\'s card is never withdrawn by a task\'s call')
  w.assertMainUntouched('C07-1 end')
})

// ============================================================================ C07-2: an old page answers after the withdrawal

caseTest(ID, 'C07-2', 'an old page\'s answer to A\'s withdrawn question (old version and deckId) is refused expired over the route and the service, nothing queued; the refreshed view lists only B\'s card, which still answers normally and reaches B only', OPTIONS, async (t) => {
  const w = await c07World(t)
  const cardA = await w.ask(S.A, [free(Q.one), free(Q.two)])
  const cardB = await w.ask(S.B, [free(Q.one)])
  const late = marker('old-page')
  const oldPage = w.body(S.A, [{ cardId: cardA, answers: [custom(Q.one, late)] }])
  assert.equal(typeof oldPage.deckId, 'string', 'precondition: the old page names A\'s round: ' + json(w.questions.deck()))
  const r = w.routes()
  const markA = w.roundMark(S.A)
  assert.deepEqual(await w.withdrawn(T.A, 'A'), taskReport(T.A, [cardReport(cardA, { withdrawn: [Q.one, Q.two] })]))

  const R = C02.route
  assert.deepEqual(await w.unchanged('old page route', () => r.post(R.answer, oldPage)), { status: R.status.conflict, json: refused(CODE.expired) }, 'the old page\'s POST is 409 expired')
  assert.deepEqual(await w.unchanged('old page service', () => w.questions.answer(oldPage)), refused(CODE.expired), 'the same body to the service is expired')
  assert.ok(!json(w.store.read()).includes(late), 'nothing of the late answer is queued')
  await w.assertNoRound(S.A, markA, 'C07-2 old page')

  assert.deepEqual(w.questions.list().map((c) => c.cardId), [cardB], 'the refreshed view lists only B\'s card')
  const text = marker('B-answer')
  const answered = await r.post(R.answer, w.body(S.B, [{ cardId: cardB, answers: [custom(Q.one, text)] }]))
  assert.deepEqual(answered, { status: R.status.ok, json: C02.accepted.closed }, 'B\'s last open question is accepted and closes B\'s round')
  const wakes = w.cardWakes(S.B)
  assert.equal(wakes.length, 1, 'one card wake to B: ' + json(wakes))
  assert.ok(json(wakes[0]).includes(text), 'B\'s wake carries B\'s answer')
  await w.admit(S.B, wakes[0])
  await w.eventually(() => w.listed(cardB) === null)
  assert.equal(w.listed(cardB), null, 'B\'s answered card leaves the view')
  assert.ok(!json(w.agent(S.A).followups).includes(text) && !json(w.agent(S.A).requests).includes(late), 'A got neither answer')
  w.assertMainUntouched('C07-2')
})

// ============================================================================ C07-3: answered, skipped, open (decision table)

caseTest(ID, 'C07-3', 'A with a settled card and a card holding one answer and one skip in its open round: only the open question is withdrawn, the others reported answered / skipped, the receipt and held answers unchanged; no round completes though none is left open; repeats add nothing', OPTIONS, async (t) => {
  const w = await c07World(t)
  const settled = await w.ask(S.A, [free(Q.one)])
  const held = await w.ask(S.A, [free(Q.one), free(Q.two), free(Q.three)])
  await w.ask(S.B, [free(Q.one)])
  // X: answered in a closed round and admitted by A (a settled receipt).
  const first = w.body(S.A, [{ cardId: settled, answers: [custom(Q.one, marker('settled'))] }])
  assert.deepEqual(await w.answer(first), C02.accepted.staged, 'precondition: staged while Y is open')
  assert.deepEqual(await w.closeDeck({ sessionId: S.A, deckId: first.deckId }), C02.close.closed, 'precondition: the round is sent')
  const [wake] = w.cardWakes(S.A)
  await w.admit(S.A, wake)
  await w.eventually(() => w.listed(settled) === null)
  assert.equal(w.listed(settled), null, 'precondition: X settled')
  // Y: q1 answered and q2 skipped, held in A's next round while q3 is open.
  const heldText = marker('held')
  const second = w.body(S.A, [{ cardId: held, answers: [custom(Q.one, heldText), skip(Q.two)] }])
  assert.deepEqual(await w.answer(second), C02.accepted.staged, 'precondition: held, q3 still open')
  const receipt = json(w.storedCard(settled))
  const queue = json(w.store.read())
  const markA = w.roundMark(S.A)
  const expected = taskReport(T.A, [cardReport(settled, { answered: [Q.one] }), cardReport(held, { withdrawn: [Q.three], answered: [Q.one], skipped: [Q.two] })])

  assert.deepEqual(await w.withdrawn(T.A, 'A'), expected, 'only the open question withdrawn; the settled stub included')
  assert.equal(json(w.storedCard(settled)), receipt, 'X\'s stored record and receipt unchanged')
  assert.equal(json(w.store.read()), queue, 'the held answer and skip unchanged; nothing enqueued')
  await w.assertNoRound(S.A, markA, 'C07-3 no open question left')
  assert.ok(!json(w.agent(S.A).followups.slice(markA.wakes)).includes(heldText), 'the held answer was not delivered')
  for (const n of [1, 2]) {
    assert.deepEqual(await w.unchanged('repeat ' + n, () => w.withdrawn(T.A, 'repeat ' + n)), expected, 'repeat ' + n + ' reports the same ids')
  }
  await w.assertNoRound(S.A, markA, 'C07-3 after the repeats')
  const late = w.body(S.A, [{ cardId: held, answers: [custom(Q.three, marker('late'))] }], { deckId: second.deckId })
  assert.deepEqual(await w.unchanged('late q3', () => w.questions.answer(late)), refused(CODE.expired), 'a late answer to the withdrawn q3 is expired')
})

// ============================================================================ refusals

const INVALID = Object.freeze([
  ['empty', ''], ['one space', ' '], ['tab and newline', '\t\n'], ['a number', 42], ['zero', 0], ['null', null],
  ['undefined', undefined], ['an object', {}], ['an array', []], ['a boolean', true],
])
caseTest(ID, 'INVALID', 'a blank or non-string taskId (' + INVALID.map(([l]) => l).join(', ') + ') is invalid-arguments and writes nothing', OPTIONS, async (t) => {
  const { w, card } = await threeIssuers(t)
  for (const [label, taskId] of INVALID) {
    const out = await w.unchanged(label, () => w.withdrawTask(taskId))
    assert.deepEqual(out, { value: refused(CODE.invalid) }, label + ': ' + json(out))
  }
  assert.deepEqual(w.listedOf(S.A), [card.A1, card.A2].sort(), 'A\'s cards still listed')
})

/** The board's binding as it was (A to S.A, B to S.B), published again. */
function restore(w) {
  w.port.drop(C07.otherTask)
  w.port.set(T.A, { taskSessionId: S.A })
  w.port.set(T.B, { taskSessionId: S.B })
  w.setPort(w.port)
}
const UNCONFIRMED = Object.freeze([
  ['no port registered', (w) => w.setPort(undefined)],
  ['A rebound to Session A2', (w) => { w.port.set(T.A, { taskSessionId: S.A2 }); w.setPort(w.port) }],
  ['A gone from the board', (w) => { w.port.drop(T.A); w.setPort(w.port) }],
  ['A\'s Session bound to another task', (w) => { w.port.drop(T.A); w.port.set(C07.otherTask, { taskSessionId: S.A }); w.setPort(w.port) }],
])
caseTest(ID, 'NOT-OWNED', 'when the board does not confirm A\'s open cards now (' + UNCONFIRMED.map(([l]) => l).join('; ') + ') withdrawTask(A) is task-not-owned and writes nothing; restored it withdraws; B\'s binding gone does not refuse A', OPTIONS, async (t) => {
  const { w, card } = await threeIssuers(t)
  for (const [label, unbind] of UNCONFIRMED) {
    unbind(w)
    await w.settle()
    try {
      const out = await w.unchanged(label, () => w.withdrawTask(T.A))
      assert.deepEqual(out, { value: refused(CODE.notOwned) }, label + ': ' + json(out))
    } finally { restore(w); await w.settle() }
    assert.deepEqual(w.listedOf(S.A), [card.A1, card.A2].sort(), label + ': restored, A\'s cards are listed and open')
  }
  w.port.drop(T.B)
  w.setPort(w.port)
  await w.settle()
  const expected = taskReport(T.A, [cardReport(card.A1, { withdrawn: [Q.one, Q.two] }), cardReport(card.A2, { withdrawn: [Q.one] })])
  assert.deepEqual(await w.withdrawn(T.A, 'B unbound'), expected, 'another task\'s missing binding does not refuse A')
  restore(w)
  await w.settle()
  assert.ok(w.listed(card.B), 'B\'s card untouched and listed again once B is bound')
})

caseTest(ID, 'NOT-OWNED-CLOSED', 'a task whose only card has no open question (A withdrew it itself) is not refused without a binding: ok, the card reported withdrawn, nothing written', OPTIONS, async (t) => {
  const w = await c07World(t)
  const cardA = await w.ask(S.A, [free(Q.one)])
  const own = await w.withdraw(S.A, cardA)
  assert.equal(own?.ok, true, 'precondition: A withdraws its own card: ' + json(own))
  await w.settle()
  w.setPort(undefined)
  await w.settle()
  const out = await w.unchanged('no port', () => w.withdrawn(T.A, 'no port'))
  assert.deepEqual(out, taskReport(T.A, [cardReport(cardA, { withdrawn: [Q.one] })]), 'the requirement refuses only a card with an open question')
})

caseTest(ID, 'NO-CARDS', 'a task that never filed a card (a one-character id, a longer one) answers {ok: true, taskId, cards: []} and writes nothing', OPTIONS, async (t) => {
  const { w } = await threeIssuers(t)
  for (const taskId of [C07.noCards.short, C07.noCards.long]) {
    assert.deepEqual(await w.unchanged(taskId, () => w.withdrawn(taskId, taskId)), taskReport(taskId, []), taskId)
  }
})

caseTest(ID, 'FAILED', 'a storage failure answers operation-failed; once storage recovers a retry withdraws every open question of A (full report) and a repeat writes nothing', OPTIONS, async (t) => {
  const { w, card } = await threeIssuers(t)
  w.hooks.failTable = true
  let failed
  try { failed = await w.withdrawTask(T.A) } finally { w.hooks.failTable = false }
  assert.deepEqual(failed, { value: refused(CODE.failed) }, 'a failed write: ' + json(failed))
  const expected = taskReport(T.A, [cardReport(card.A1, { withdrawn: [Q.one, Q.two] }), cardReport(card.A2, { withdrawn: [Q.one] })])
  assert.deepEqual(await w.withdrawn(T.A, 'retry'), expected, 'the retry completes the withdrawal')
  assert.deepEqual(w.listedOf(S.A), [], 'A gone from the view')
  assert.ok(w.listed(card.B) && w.listed(card.M), 'B and main still listed')
  assert.deepEqual(await w.unchanged('repeat', () => w.withdrawn(T.A, 'repeat')), expected)
})
