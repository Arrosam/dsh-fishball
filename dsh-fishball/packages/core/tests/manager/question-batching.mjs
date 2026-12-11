/**
 * Several answers in one send (registration-free; the entry registers them). R8/R9 (the user, 2026-11-29): one POST
 * {cardId, answers} may carry any non-empty subset of a card's pending questions and queues exactly ONE user message
 * (MGR-QBATCH). F/G/I (the user, 2026-11-30): POST {cards: [{cardId, answers}, …]} is ONE request, accepted
 * all-or-nothing, delivered as ONE message whatever the number of cards; the legacy {cardId, answers} is a one-card
 * batch (MGR-MERGED). Black box, from the requirements alone.
 *
 * Techniques: BVA over the subset size (1, 2, 3, 4 of 4) and the card count (1, 2, 3); DT over the named
 * questions' / cards' states (answered, queued, withdrawn, unknown, duplicate, malformed, empty -> the refusal
 * code); EP over the body shape and the prose; ST pending -> partly answered -> answered, and queued -> retry ->
 * delivered -> replay. Regression rows B2 / B3 are the user's staging reports.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { caseTest } from 'fishball-test-helpers/cases'
import { until } from 'fishball-test-helpers/wait'
import {
  CODE, FORM, FOUR, HOST, LONG, SPECS, arrived, batch, batchAnswers, busy, call, cardIdOf, cardsOf, expectCombinedAnswer, expectPending,
  expectRefused, expectUserAnswer, fileCards, firstHeld, freeAnswers, options, pendingOf, report, textOf, userInputs, userMessages, withWorld, withdraw,
} from './question-fixture.mjs'

const BATCH = Object.freeze({
  id: 'MGR-QBATCH',
  unknownId: 'fbtest-not-a-question-of-this-card',
  /** R9: the old promise, gone; the new ones, found in prose. */
  ownMessage: /\bits own (?:user )?message\b|\banswered independently\b/i,
  // C6 (approach D, 2026-12-11): "ONE ordinary user message".
  together: /\btogether\b|\bone (?:later )?(?:ordinary )?(?:user )?message\b|\bsame (?:user )?message\b/i,
  later: /\blater\b/i,
  skipped: /\bskip/i,
})
const MERGED = Object.freeze({
  id: 'MGR-MERGED',
  /** I: the old promise, gone; the new ones, found in prose. */
  perCard: /\bone (?:user )?message (?:per|for each|for every) (?:card|cardId)\b|\bper cardId\b|\beach card(?:Id)?\b[^.]*\bits own (?:user )?message\b/i,
  combined: /\b(?:one|a single|single|combined)\b[^.]*\bmessage\b/i,
  everyCard: /\b(?:every|all|each|several)\b[^.]*\bcards?\b|\bcards?\b[^.]*\b(?:every|all|each)\b/i,
})
/**
 * C6 (approach D, the owner, 2026-12-11): the answers arrive as ONE ordinary user message whose leading block has a
 * header line [ask:<cardId>/<questionId>] per answer, [skip] for a skipped one and [/ask] at its end, possibly followed
 * by the user's own text and images. These replace MGR-MERGED EP-02's "grouped by cardId with question ids" (the
 * {cards} envelope of the POST route). A1/A2 of the follow-ups (the owner, 2026-12-11) replaced C4's fallback: a
 * message without the block answers nothing, so neither text may still say it answers the pending questions (as free
 * text), and the description says it answers nothing (A2 names the description only).
 */
const COMPOSER = Object.freeze({
  literals: Object.freeze(['[ask:<cardId>/<questionId>]', '[skip]', '[/ask]']),
  ordinary: /\bordinary user message\b/i,
  ownText: /\bown text\b[^.]*\bimages?\b/i,
  oldFallback: /\bwithout (?:that|the) block\b[^.]*\b(?:answers? (?:every|all|them all)|as free text)\b/i,
  answersNothing: /\bwithout (?:that|the|an?) (?:answer )?block\b[^.]*\b(?:answers|settles) (?:nothing|none|no question)/i,
})
/** The answers for `indexes` of FOUR.questions, in the order the indexes are given. */
const answersAt = (indexes) => indexes.map((index) => FOUR.answers[index])
const inQuestionOrder = (answers) => FOUR.questions.flatMap(({ id: qid }) => answers.filter((answer) => answer.id === qid))
const questionsBut = (indexes) => FOUR.questions.filter((_q, index) => !indexes.includes(index))
const fileFour = async (manager) => cardIdOf(await call(manager, FORM.ask, { questions: FOUR.questions }))

/** Accept `indexes` in one POST; one more user message (and one more model turn) carrying exactly those, in question order. */
async function sendSubset({ manager, answer, requests }, cardId, indexes, label) {
  const before = userMessages(manager).length
  const response = await answer(cardId, answersAt(indexes))
  assert.ok(response.ok, label + ': HTTP ' + response.status + ' ' + await response.text())
  await manager.whenIdle()
  assert.equal(userMessages(manager).length, before + 1, label + ': exactly one user message per accepted request')
  const sent = { cardId, answers: inQuestionOrder(answersAt(indexes)) }
  expectUserAnswer(userMessages(manager).at(-1), sent, FOUR.questions)
  assert.equal(requests.length, before + 1, label + ': the send alone wakes the idle manager')
  expectUserAnswer(userInputs(requests.at(-1)).at(-1), sent, FOUR.questions)
}

/** The ask_user description and Fishball's own guidance lines matching `pick`, as [label, text] rows. */
async function proseOf(inspect, manager, pick) {
  const { tools, sections } = await inspect(manager)
  const tool = tools.find(({ name }) => name === FORM.ask)
  assert.ok(tool, 'Fishball must offer ' + FORM.ask)
  const guidance = sections.filter(({ name }) => !name.startsWith('tools:')).flatMap(({ text }) => text.split(HOST.summary.line)).filter(pick)
  assert.ok(guidance.length > 0, 'no guidance line names ' + FORM.ask)
  return [['description', tool.description], ['persona', guidance.join(HOST.summary.line)]]
}

/** Wait until the manager holds `count` user messages after a held turn, then answer the ones after the first (the turn's own). */
async function afterTurn(manager, count) {
  assert.ok(await until(async () => { await manager.whenIdle(); return userMessages(manager).length >= count }, HOST.timeout), 'the queued answers were not delivered')
  await manager.whenIdle()
  return userMessages(manager).slice(1)
}

export function registerQuestionBatchingCases() {
  // ===================================================== R8: subsets of one card
  const SUBSETS = [
    ['1 of 4', [2]],
    ['2 of 4, given out of order', [3, 0]],
    ['3 of 4 (neither one nor all)', [1, 3, 0]],
    ['4 of 4 (the legacy full batch; MGR-QUESTION a four-question batch with a skipped id), reversed', [3, 2, 1, 0]],
  ]
  for (const [label, indexes] of SUBSETS) {
    caseTest(BATCH.id, 'BVA-01 ' + label, 'a POST naming ' + indexes.length + ' of the 4 pending questions is accepted and queues ONE user message: one summary line per answered question in question order, a blank line, the envelope with those answers in question order; the rest stay pending; a replay is refused already-settled', options, (t) => withWorld(t, async ({ boot }) => {
      await boot(async (world) => {
        const { manager, snapshot, answer } = world
        const cardId = await fileFour(manager)
        assert.deepEqual(userMessages(manager), [], 'filing the card does not fabricate user input')
        await sendSubset(world, cardId, indexes, label)
        const remaining = questionsBut(indexes)
        expectPending(await snapshot(), manager.id, remaining.length ? [{ cardId, questions: remaining }] : [])
        await expectRefused(await answer(cardId, answersAt(indexes)), CODE.settled, 'replay')
        assert.equal(userMessages(manager).length, 1, 'replay must not emit a second user message')
      })
    }))
  }

  caseTest(BATCH.id, 'ST-01 some first, the rest later; MGR-QUESTION singleton submissions in order', 'pending -> two answered in one POST (one message, one model turn) -> the other two in a later POST (one more message carrying only those two) -> the card leaves the list; a replay of either send is refused already-settled', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async (world) => {
      const { manager, snapshot, answer } = world
      const cardId = await fileFour(manager)
      await sendSubset(world, cardId, [1, 3], 'first send')
      expectPending(await snapshot(), manager.id, [{ cardId, questions: questionsBut([1, 3]) }])
      await sendSubset(world, cardId, [2, 0], 'later send')
      expectPending(await snapshot(), manager.id, [])
      assert.equal(userMessages(manager).length, 2)
      for (const indexes of [[1, 3], [0, 2]]) await expectRefused(await answer(cardId, answersAt(indexes)), CODE.settled, 'replay of ' + indexes)
      await manager.whenIdle()
      assert.equal(userMessages(manager).length, 2, 'a refused replay sends nothing')
    })
  }))

  caseTest(BATCH.id, 'DT-01 refusals', 'after Q2 is answered and Q4 withdrawn: [Q3,Q2] -> already-settled, [Q3,Q4] -> expired, [Q3,unknown] / [Q3,Q3] / a malformed answer / [] -> invalid-arguments; each refusal changes nothing and sends nothing; [Q3,Q1] is then accepted as one message', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async (world) => {
      const { manager, snapshot, answer } = world
      const cardId = await fileFour(manager)
      await sendSubset(world, cardId, [1], 'answer Q2')
      assert.deepEqual(await withdraw(manager, { cardId, questionIds: [LONG.skipped.id] }), report(cardId, { withdrawn: [LONG.skipped.id] }))
      const open = [{ cardId, questions: [FORM.first, LONG.notes] }]
      expectPending(await snapshot(), manager.id, open)
      const delivered = userMessages(manager).length
      for (const [label, answers, code] of [
        ['an answered question beside a pending one', answersAt([2, 1]), CODE.settled],
        ['a withdrawn question beside a pending one', answersAt([2, 3]), CODE.expired],
        ['an unknown question id beside a pending one', [FOUR.answers[2], { id: BATCH.unknownId, selected: [] }], CODE.invalid],
        ['the same pending question twice', answersAt([2, 2]), CODE.invalid],
        ['a malformed answer beside a valid one', [FOUR.answers[0], { id: LONG.notes.id, selected: FORM.text }], CODE.invalid],
        ['no answers', [], CODE.invalid],
      ]) {
        await expectRefused(await answer(cardId, answers), code, label)
        await manager.whenIdle()
        assert.equal(userMessages(manager).length, delivered, label + ': nothing is sent')
        expectPending(await snapshot(), manager.id, open)
      }
      await sendSubset(world, cardId, [2, 0], 'the remaining pending questions')
      expectPending(await snapshot(), manager.id, [])
    })
  }))

  caseTest(BATCH.id, 'DT-02 queued', 'while the manager is busy: [Q3,Q1] is queued; the identical retry is a retry (accepted, no second message); [Q1] alone or [Q3,Q2] (naming a queued question) is refused already-settled; [Q4,Q2] is queued too; after the turn exactly two answer messages arrive, in order', options, (t) => withWorld(t, async ({ boot, sdk }) => {
    const held = firstHeld()
    await boot(async ({ manager, requests, answer, snapshot }) => {
      const cardId = await fileFour(manager)
      await busy(sdk, manager, requests)
      const first = answersAt([2, 0])
      for (const label of ['first send', 'identical retry']) {
        const response = await answer(cardId, first)
        assert.ok(response.ok, label + ': HTTP ' + response.status + ' ' + await response.text())
      }
      for (const [label, indexes] of [['a part of the queued reply', [0]], ['a queued question beside a pending one', [2, 1]]]) {
        await expectRefused(await answer(cardId, answersAt(indexes)), CODE.settled, label)
      }
      const second = answersAt([3, 1])
      assert.ok((await answer(cardId, second)).ok, 'the other two questions are still pending')
      expectPending(await snapshot(), manager.id, [])
      held.release()
      const delivered = await afterTurn(manager, 3)
      assert.equal(delivered.length, 2, 'one message per accepted request; the retry adds none')
      expectUserAnswer(delivered[0], { cardId, answers: inQuestionOrder(first) }, FOUR.questions)
      expectUserAnswer(delivered[1], { cardId, answers: inQuestionOrder(second) }, FOUR.questions)
    }, { modelHook: held.hook })
  }))

  caseTest(BATCH.id, 'EP-01 description and persona', 'the ask_user description and Fishball\'s own guidance name the cardId and say answers arrive later, usually together in one message, the rest possibly later; empty selection = skipped; neither says each answer is its own message', options, (t) => withWorld(t, async ({ boot, inspect }) => {
    await boot(async ({ manager }) => {
      for (const [label, text] of await proseOf(inspect, manager, (line) => line.includes(FORM.ask) && line.includes('cardId'))) {
        assert.ok(text.includes('cardId'), label + ' must name the cardId: ' + text)
        assert.doesNotMatch(text, BATCH.ownMessage, label + ' still says each answer is its own message')
        for (const pattern of [BATCH.together, BATCH.later, BATCH.skipped]) assert.match(text, pattern, label + ': ' + text)
      }
    })
  }))

  // ===================================================== F/G/I: several cards in one send
  for (const count of [1, 2, 3]) {
    const regression = count > 1 ? '; REG-B3 ' + count + ' cards, idle manager' : ''
    caseTest(MERGED.id, 'BVA-01 ' + count + ' card' + (count > 1 ? 's' : '') + ', all answered' + regression, 'one POST {cards} naming ' + count + ' fully answered card(s) in reverse filing order is accepted and queues exactly ONE user message (regression B3: not only the first card\'s): every card\'s summary lines in request order (each in question order), a blank line, the envelope {cards} in request order; the model turn sees it once; every card leaves the list', options, (t) => withWorld(t, async ({ boot }) => {
      await boot(async ({ manager, requests, snapshot, answerCards }) => {
        const entries = (await fileCards(manager, SPECS.slice(0, count))).reverse()
        const response = await answerCards(cardsOf(entries))
        assert.ok(response.ok, 'HTTP ' + response.status + ' ' + await response.text())
        await arrived(manager, 1)
        assert.equal(userMessages(manager).length, 1, 'exactly one user message per accepted request')
        expectCombinedAnswer(userMessages(manager)[0], entries)
        assert.equal(requests.length, 1, 'one manager turn')
        expectCombinedAnswer(userInputs(requests[0]).at(-1), entries)
        expectPending(await snapshot(), manager.id, [])
      })
    }))
  }

  caseTest(MERGED.id, 'REG-B2 some confirmed', 'regression B2: three cards, a POST {cards} with only the confirmed ones (A\'s second question, C\'s skip; nothing of B) -> exactly one message carrying exactly those; A\'s first question, B and C\'s notes stay pending; they answer later in a second single message', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ manager, snapshot, answerCards }) => {
      const [a, b, c] = await fileCards(manager)
      const partial = [{ ...a, answers: [a.answers[1]] }, { ...c, answers: [c.answers[1]] }]
      assert.ok((await answerCards(cardsOf(partial))).ok)
      await arrived(manager, 1)
      assert.equal(userMessages(manager).length, 1)
      expectCombinedAnswer(userMessages(manager)[0], partial)
      expectPending(await snapshot(), manager.id, [{ cardId: a.cardId, questions: [FORM.first] }, { cardId: b.cardId, questions: b.questions }, { cardId: c.cardId, questions: [LONG.notes] }])
      const rest = [{ ...a, answers: [a.answers[0]] }, b, { ...c, answers: [c.answers[0]] }]
      assert.ok((await answerCards(cardsOf(rest))).ok)
      await arrived(manager, 2)
      assert.equal(userMessages(manager).length, 2, 'the later send is one more message')
      expectCombinedAnswer(userMessages(manager)[1], rest)
      expectPending(await snapshot(), manager.id, [])
    })
  }))

  caseTest(MERGED.id, 'EP-01 legacy body', 'the legacy {cardId, answers} is a one-card batch: accepted, one message, the same text as {cards: [that card]} (envelope {cards: [...]}); both partitions also refuse a body with neither', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ manager, answer, answerCards, post }) => {
      const [a, b] = await fileCards(manager, SPECS.slice(0, 2))
      assert.ok((await answer(a.cardId, a.answers)).ok)
      assert.ok((await answerCards([{ cardId: b.cardId, answers: b.answers }])).ok)
      await arrived(manager, 2)
      const [legacy, single] = userMessages(manager)
      expectCombinedAnswer(legacy, [a])
      expectCombinedAnswer(single, [b])
      await expectRefused(await post({}), CODE.invalid, 'neither cards nor cardId')
      await expectRefused(await post({ answers: a.answers }), CODE.invalid, 'answers without cardId')
    })
  }))

  /** DT: one bad card beside a good one -> the whole batch refused with that card's code; nothing claimed or sent. */
  const BAD_BATCHES = [
    ['an unknown card', CODE.unknown, ({ a }) => [a, { cardId: randomUUID(), answers: freeAnswers }]],
    ['a withdrawn question', CODE.expired, ({ a, b }) => [a, { cardId: b.cardId, answers: [b.answers[0]] }]],
    ['an already answered card', CODE.settled, ({ a, settled }) => [a, settled]],
    ['cards empty (BVA 0)', CODE.invalid, () => []],
    ['the same cardId twice', CODE.invalid, ({ a }) => [{ cardId: a.cardId, answers: [a.answers[0]] }, { cardId: a.cardId, answers: [a.answers[1]] }]],
    ['a card with answers empty', CODE.invalid, ({ a, c }) => [a, { cardId: c.cardId, answers: [] }]],
    ['a card without cardId', CODE.invalid, ({ a, c }) => [a, { answers: c.answers }]],
    ['an unknown question id', CODE.invalid, ({ a, c }) => [a, { cardId: c.cardId, answers: [{ id: BATCH.unknownId, selected: [] }] }]],
    ['a malformed answer', CODE.invalid, ({ a, c }) => [a, { cardId: c.cardId, answers: [{ id: LONG.notes.id, selected: FORM.text }] }]],
    ['cards not an array', CODE.invalid, ({ a }) => a],
  ]
  caseTest(MERGED.id, 'DT-01 all or nothing', 'a batch with one bad card beside a good one is refused whole (unknown -> 404 unknown-target; withdrawn -> 409 expired; answered -> 409 already-settled; empty / duplicate cardId / empty answers / no cardId / unknown question / malformed / not an array -> 400 invalid-arguments): no card changes, nothing is sent; the good part is then accepted alone', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ manager, snapshot, answer, answerCards }) => {
      const [a, b, c] = await fileCards(manager, [SPECS[0], { questions: batch, answers: batchAnswers }, SPECS[2]])
      const [done] = await fileCards(manager, [SPECS[1]])
      assert.ok((await answer(done.cardId, done.answers)).ok)
      await arrived(manager, 1)
      assert.deepEqual(await withdraw(manager, { cardId: b.cardId, questionIds: [FORM.first.id] }), report(b.cardId, { withdrawn: [FORM.first.id] }))
      const open = [pendingOf([a])[0], { cardId: b.cardId, questions: [FORM.second] }, pendingOf([c])[0]]
      const sent = userMessages(manager).length
      const parts = { a: { cardId: a.cardId, answers: a.answers }, b, c, settled: { cardId: done.cardId, answers: done.answers } }
      for (const [label, code, make] of BAD_BATCHES) {
        await expectRefused(await answerCards(make(parts)), code, label)
        await manager.whenIdle()
        assert.equal(userMessages(manager).length, sent, label + ': nothing is sent')
        expectPending(await snapshot(), manager.id, open)
      }
      const good = [a, { ...b, answers: [b.answers[1]] }]
      assert.ok((await answerCards(cardsOf(good))).ok, 'nothing was claimed by the refused batches')
      await arrived(manager, sent + 1)
      assert.equal(userMessages(manager).length, sent + 1)
      expectCombinedAnswer(userMessages(manager).at(-1), good)
    })
  }))

  caseTest(MERGED.id, 'ST-01 queued retry; REG-B3 3 cards, busy manager', 'manager busy: {cards: [A, B, C]} queued; the exact retry is accepted and adds nothing; a part of it ([A] alone) is refused 409 already-settled; after the turn exactly ONE message arrives carrying every card; a replay after delivery is refused already-settled and sends nothing', options, (t) => withWorld(t, async ({ boot, sdk }) => {
    const held = firstHeld()
    await boot(async ({ manager, requests, snapshot, answerCards }) => {
      const entries = await fileCards(manager)
      await busy(sdk, manager, requests)
      const body = cardsOf(entries)
      for (const label of ['first send', 'exact retry']) {
        const response = await answerCards(body)
        assert.ok(response.ok, label + ': HTTP ' + response.status + ' ' + await response.text())
      }
      expectPending(await snapshot(), manager.id, [])
      await expectRefused(await answerCards(body.slice(0, 1)), CODE.settled, 'a part of the queued batch')
      held.release()
      const delivered = await afterTurn(manager, 2)
      assert.equal(delivered.length, 1, 'one admitted message for the whole batch; the retry added none: ' + JSON.stringify(delivered.map(textOf)))
      expectCombinedAnswer(delivered[0], entries)
      await expectRefused(await answerCards(body), CODE.settled, 'replay after delivery')
      await manager.whenIdle()
      assert.equal(userMessages(manager).length, 2)
    }, { modelHook: held.hook })
  }))

  caseTest(MERGED.id, 'ST-02 withdraw a queued batch', 'manager busy: {cards: [A Q2 answered, C skip]} queued; ask_user_withdraw on A reports Q2 answered and Q1 withdrawn, on C the skip skipped and notes withdrawn; after the turn the ONE queued message still arrives once', options, (t) => withWorld(t, async ({ boot, sdk }) => {
    const held = firstHeld()
    await boot(async ({ manager, requests, snapshot, answerCards }) => {
      const [a, c] = await fileCards(manager, [SPECS[0], SPECS[2]])
      await busy(sdk, manager, requests)
      const queued = [{ ...a, answers: [a.answers[1]] }, { ...c, answers: [c.answers[1]] }]
      assert.ok((await answerCards(cardsOf(queued))).ok)
      assert.deepEqual(await withdraw(manager, { cardId: a.cardId }), report(a.cardId, { withdrawn: [FORM.first.id], answered: [FORM.second.id] }))
      assert.deepEqual(await withdraw(manager, { cardId: c.cardId }), report(c.cardId, { withdrawn: [LONG.notes.id], skipped: [LONG.skipped.id] }))
      expectPending(await snapshot(), manager.id, [])
      held.release()
      const delivered = await afterTurn(manager, 2)
      assert.equal(delivered.length, 1)
      expectCombinedAnswer(delivered[0], queued)
    }, { modelHook: held.hook })
  }))

  caseTest(MERGED.id, 'EP-02 description and persona (C6)', 'the ask_user description and Fishball\'s own guidance say the answers arrive as ONE ordinary user message whose block has an [ask:<cardId>/<questionId>] header per answer, [skip] for a skip and [/ask] at its end, possibly followed by the user\'s own text and images; neither says one message per cardId nor that a message without the block answers the pending questions (A1); the description says such a message answers nothing (A2)', options, (t) => withWorld(t, async ({ boot, inspect }) => {
    await boot(async ({ manager }) => {
      for (const [label, text] of await proseOf(inspect, manager, (line) => line.includes(FORM.ask) || line.includes('cardId'))) {
        assert.doesNotMatch(text, MERGED.perCard, label + ' still promises one message per card')
        for (const literal of COMPOSER.literals) assert.ok(text.includes(literal), label + ' must name ' + literal + ': ' + text)
        for (const pattern of [MERGED.combined, COMPOSER.ordinary, COMPOSER.ownText]) assert.match(text, pattern, label + ': ' + text)
        assert.doesNotMatch(text, COMPOSER.oldFallback, label + ' still says a message without the block answers the pending questions')
        if (label === 'description') assert.match(text, COMPOSER.answersNothing, label + ' must say a message without the block answers nothing')
      }
    })
  }))
}
