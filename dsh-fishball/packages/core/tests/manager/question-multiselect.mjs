/**
 * Multi-choice ask_user questions (the lead's requirements R1–R4 of 2026-12-01, fix-ask-user-multiselect), black box:
 * no implementation file was read. The manager model once called ask_user with `multiSelect: true` (camelCase, the
 * connector's managed-session shape); unknown fields are dropped, so the card was filed single-choice.
 *
 * R1 the ask_user description as offered to the manager names "multi_select: true" and says selected lists every
 *    ticked option. (Its single-choice wording is guarded by the existing description rows.)
 * R2 a question carrying an own key multiSelect (any value) is refused with
 *    "questions[<i>].multiSelect: not a field; use multi_select" in the usual framing; within a question it follows a
 *    multi_select problem and precedes approve / request problems; other unknown fields stay allowed and are dropped.
 * R3 multi_select: true with 5 options is filed and listed with multi_select: true; answers of 1, 2 and 5 labels and
 *    labels + custom are accepted; duplicate or unknown labels are refused; single-choice (absent / false) still
 *    refuses 2 labels and accepts 1; empty selected without custom is a skip.
 * R4 the delivered message: "Answered: <question> → A, B" (custom last), a blank line, the {cards} envelope.
 *
 * Techniques: EP MGR-QMULTI-EP-01 (description words), EP -EP-02 (multiSelect values), BVA -BVA-01 (first / later
 * index), DT -DT-01 (problem order and every problem listed), EP -EP-03 (other extra fields), DT -DT-02 (through DSH's
 * tool batch), BVA -BVA-02 (labels 0 / 1 / 2 / 5 of 5, custom), DT -DT-03 (answer refusals × single / multi choice).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { FORM } from 'fishball-test-helpers/manager-question-cards'
import { MULTI } from './constants.mjs'
import { answerText, call, cardIdOf, expectPending, expectUserAnswer, options, textOf, userMessages, withWorld } from './question-cards.mjs'
import { ERR, R, expectInvalid, group, parseMessage, problem, run } from './question-validation.mjs'

const id = MULTI.id
const camel = (i) => problem('questions[' + i + '].' + MULTI.camelField, MULTI.camelRule)
const q = (n, extra = {}) => ({ id: 'q' + n, question: 'Question ' + n + '?', ...extra })
const labels = (n) => MULTI.five.options.slice(0, n).map(({ label }) => label)

/** One booted manager world for a case body `run({manager, snapshot, answer, inspect})`. */
const booted = (row, title, body) => caseTest(id, row, title, options, (t) => withWorld(t, async ({ boot, inspect }) => {
  await boot((world) => body({ ...world, inspect }))
}))

/** The ask_user description as offered to the manager's model. */
async function offeredDescription(inspect, manager) {
  const tool = (await inspect(manager)).tools.find(({ name }) => name === FORM.ask)
  assert.ok(tool, 'Fishball must offer ' + FORM.ask)
  assert.equal(typeof tool.description, 'string')
  return tool.description
}

const sentencesOf = (text) => text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean)

/** A refused ask_user files nothing and sends nothing. */
async function expectNothingFiled({ manager, snapshot }) {
  expectPending(await snapshot(), manager.id, [])
  assert.deepEqual(userMessages(manager), [])
}

/** File `question` alone; answer `reply`; the delivered message is R4's text. */
async function answerAndRead({ manager, answer }, question, reply) {
  const cardId = cardIdOf(await call(manager, FORM.ask, { questions: [question] }))
  const before = userMessages(manager).length
  const response = await answer(cardId, [reply])
  assert.ok(response.ok, 'the answer must be accepted: HTTP ' + response.status + ' ' + await response.text())
  await manager.whenIdle()
  assert.equal(userMessages(manager).length, before + 1, 'one user message per accepted answer')
  const message = userMessages(manager).at(-1)
  expectUserAnswer(message, { cardId, answers: [reply] }, [question])
  return { cardId, text: textOf(message) }
}

export function registerQuestionMultiCases() {
  // ---------------------------------------------------------------- R1: the description
  caseTest(id, 'EP-01 description', 'the ask_user description offered to the manager contains "multi_select: true" and says selected lists every ticked option', options, (t) => withWorld(t, async ({ boot, inspect }) => {
    await boot(async ({ manager }) => {
      const text = await offeredDescription(inspect, manager)
      assert.ok(text.includes(MULTI.flagWords), 'the description must contain ' + JSON.stringify(MULTI.flagWords) + ': ' + text)
      assert.ok(sentencesOf(text).some((s) => MULTI.everyTicked.every((pattern) => pattern.test(s))), 'one sentence must say selected lists every ticked option: ' + text)
    })
  }))

  // ---------------------------------------------------------------- R2: multiSelect is refused
  group('EP-02 multiSelect values', 'a question with an own key multiSelect, whatever its value -> exactly "questions[0].multiSelect: not a field; use multi_select"; nothing filed', [
    ['true', true], ['false', false], ['null', null], ['string "true"', 'true'], ['number 1', 1], ['object', {}], ['own key, value undefined', undefined],
  ], async (world, value) => {
    const question = { ...MULTI.pick, [MULTI.camelField]: value }
    assert.ok(Object.hasOwn(question, MULTI.camelField), 'harness: multiSelect is an own key')
    await expectInvalid(world.manager, { questions: [question] }, [camel(0)])
    await expectNothingFiled(world)
  }, id)

  group('EP-02 beside multi_select', 'multiSelect beside a valid multi_select (true / false), or on a question without options -> still refused with exactly that problem', [
    ['with multi_select true', { ...MULTI.five, [MULTI.camelField]: true }],
    ['with multi_select false', { ...MULTI.pick, multi_select: false, [MULTI.camelField]: true }],
    ['without options', { ...q(1), [MULTI.camelField]: true }],
  ], async (world, question) => {
    await expectInvalid(world.manager, { questions: [question] }, [camel(0)])
    await expectNothingFiled(world)
  }, id)

  group('BVA-01 index', 'multiSelect on the first, a middle and the last of three questions -> the problem names that index', [['first', 0], ['middle', 1], ['last', 2]],
    async (world, i) => {
      const questions = [q(1), q(2), q(3)].map((item, k) => (k === i ? { ...item, [MULTI.camelField]: true } : item))
      await expectInvalid(world.manager, { questions }, [camel(i)])
      await expectNothingFiled(world)
    }, id)

  booted('DT-01 every problem', 'multiSelect on two questions beside other problems -> every problem listed exactly once with "; ", in the usual "ask_user: invalid arguments. … Example of a valid call: {…}" framing; nothing filed', async (world) => {
    const thrown = await expectInvalid(world.manager, { questions: [
      { ...q(1), [MULTI.camelField]: true },
      q(2, { header: 5 }),
      { ...q(3, { options: [{ label: 'A' }, { label: 'A' }] }), [MULTI.camelField]: false },
    ] }, [camel(0), problem('questions[1].header', R.optionalString), problem('questions[2].options[1].label', R.distinctLabel(0)), camel(2)])
    const { example } = parseMessage(thrown)
    assert.ok(JSON.parse(example)?.questions, 'the example is a JSON ask_user call')
    await expectNothingFiled(world)
  })

  booted('DT-01 order in a question', 'one question with a bad multi_select, multiSelect, two approve options and no request -> the multi_select problem, then multiSelect, then the approve / request problems', async (world) => {
    let thrown
    try { await run(world.manager, { questions: [{
      ...q(1), multi_select: 'yes', [MULTI.camelField]: true,
      options: [{ label: 'A', approve: true }, { label: 'B', approve: true }],
    }] }) } catch (error) { thrown = error }
    assert.ok(thrown, 'invalid input must throw')
    const { body } = parseMessage(thrown)
    const at = (text) => body.indexOf(text)
    const flag = at(problem('questions[0].multi_select', R.flag))
    const multi = at(camel(0))
    assert.ok(flag >= 0 && multi >= 0, 'both the multi_select and the multiSelect problems are listed: ' + body)
    assert.ok(flag < multi, 'the multi_select problem comes before multiSelect: ' + body)
    // Which approve / request problems such a question has is the HR rows' subject; here only their place matters.
    const later = Object.values(MULTI.problem).map(at).filter((k) => k >= 0)
    assert.ok(later.length > 0, 'an approve / request problem is listed: ' + body)
    for (const k of later) assert.ok(multi < k, 'multiSelect comes before the approve / request problems: ' + body)
    await expectNothingFiled(world)
  })

  booted('DT-02 through DSH', 'ask_user with multiSelect: true made through DSH\'s tool batch (the model\'s own call) is a tool error carrying the problem; no card', async (world) => {
    const out = await call(world.manager, FORM.ask, { questions: [{ ...MULTI.pick, options: MULTI.five.options, [MULTI.camelField]: true }] })
    assert.equal(out.isError, true, textOf(out))
    const text = textOf(out)
    assert.ok(text.includes(ERR.prefix) && text.includes(camel(0)) && text.includes(ERR.example), text)
    await expectNothingFiled(world)
  })

  group('EP-03 other extra fields', 'multiselect (lowercase), multiple, foo, multi-select -> accepted; the card is filed single-choice and stores no such field', [
    ['multiselect', 'multiselect'], ['multiple', 'multiple'], ['foo', 'foo'], ['multi-select', 'multi-select'],
  ], async ({ manager, snapshot }, field) => {
    const result = await run(manager, { questions: [{ ...MULTI.pick, [field]: true }] })
    const card = (await snapshot()).cards.find((item) => item.cardId === result?.cardId)
    assert.ok(card, 'the card is filed: ' + JSON.stringify(result))
    assert.ok(!Object.hasOwn(card.questions[0], field), 'the card stores ' + field + ': ' + JSON.stringify(card.questions[0]))
    assert.deepEqual(card.questions, [MULTI.pick], 'the card is the question without the extra field')
  }, id)

  // ---------------------------------------------------------------- R3 / R4: filing and answering
  booted('BVA-02 filed', 'multi_select: true with 5 options is filed; the listed card keeps multi_select: true and all 5 options', async ({ manager, snapshot }) => {
    const cardId = cardIdOf(await call(manager, FORM.ask, { questions: [MULTI.five] }))
    expectPending(await snapshot(), manager.id, [{ cardId, questions: [MULTI.five] }])
    const [listed] = (await snapshot()).cards.filter((card) => card.cardId === cardId)
    assert.equal(listed.questions[0].multi_select, true)
  })

  const ANSWERS = [
    ['1 label', { selected: labels(1) }, MULTI.summary.answered(MULTI.five.question, labels(1).join(MULTI.summary.choiceSeparator))],
    ['2 labels', { selected: labels(2) }, MULTI.summary.answered(MULTI.five.question, labels(2).join(MULTI.summary.choiceSeparator))],
    ['all 5 labels', { selected: labels(5) }, MULTI.summary.answered(MULTI.five.question, labels(5).join(MULTI.summary.choiceSeparator))],
    ['2 labels and custom text', { selected: labels(2), custom: MULTI.custom }, MULTI.summary.answered(MULTI.five.question, [...labels(2), MULTI.custom].join(MULTI.summary.choiceSeparator))],
    ['empty selected, no custom (skip)', { selected: [] }, MULTI.summary.skipped(MULTI.five.question)],
  ]
  group('BVA-02 answers', 'a 5-option multi_select question answered with 1, 2, 5 labels, labels + custom, or nothing -> accepted; ONE message "Answered: <q> → A, B[, custom]" (or "Skipped: <q>"), a blank line, then the {cards} envelope carrying selected as sent', ANSWERS,
    async (world, reply, line) => {
      const item = { id: MULTI.five.id, ...reply }
      const { cardId, text } = await answerAndRead(world, MULTI.five, item)
      assert.equal(text, line + MULTI.summary.envelopeLead + JSON.stringify({ cards: [{ cardId, answers: [item] }] }))
      assert.equal(text, answerText([MULTI.five], { cardId, answers: [item] }))
    }, id)

  /** A refused answer leaves the card pending and sends nothing; a valid one afterwards still settles it. */
  const REFUSALS = [
    ['multi: duplicate labels', MULTI.five, [labels(1)[0], labels(1)[0]], labels(1)],
    ['multi: a duplicate among several', MULTI.five, [...labels(3), labels(1)[0]], labels(3)],
    ['multi: an unknown label beside known ones', MULTI.five, [...labels(2), MULTI.unknownLabel], labels(2)],
    ['multi: only an unknown label', MULTI.five, [MULTI.unknownLabel], labels(1)],
    ['single (multi_select absent): 2 labels', MULTI.pick, MULTI.pick.options.map(({ label }) => label), [MULTI.pick.options[1].label]],
    ['single (multi_select false): 2 labels', MULTI.pickFalse, MULTI.pickFalse.options.map(({ label }) => label), [MULTI.pickFalse.options[0].label]],
  ]
  group('DT-03 answer refusals', 'duplicate or unknown labels on a multi_select question, or 2 labels on a single-choice one -> refused, the card stays pending, nothing is sent; then 1 valid answer is accepted and delivered', REFUSALS,
    async ({ manager, snapshot, answer }, question, bad, good) => {
      const cardId = cardIdOf(await call(manager, FORM.ask, { questions: [question] }))
      const before = userMessages(manager).length
      const refused = await answer(cardId, [{ id: question.id, selected: bad }])
      assert.equal(refused.ok, false, 'must be refused: ' + JSON.stringify(bad))
      assert.equal((await refused.json()).ok, false)
      await manager.whenIdle()
      assert.equal(userMessages(manager).length, before, 'a refused answer sends nothing')
      assert.ok((await snapshot()).cards.some((card) => card.cardId === cardId && card.state === FORM.open), 'the card stays pending')
      const item = { id: question.id, selected: good }
      assert.ok((await answer(cardId, [item])).ok, 'a valid answer is accepted afterwards')
      await manager.whenIdle()
      assert.equal(userMessages(manager).length, before + 1)
      expectUserAnswer(userMessages(manager).at(-1), { cardId, answers: [item] }, [question])
    }, id)
}
