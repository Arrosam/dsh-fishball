/**
 * R1 (ask_user validation errors) and R2 (the answer summary) black-box rows, from the lead's
 * requirements of 2026-11-29 alone; no implementation file was read. The manager's own ask_user is the
 * real tool definition Fishball registers in its manager scope (DSH's tools registry, looked up as the
 * manager sees it) and runs in the booted manager world of ./question-cards.mjs.
 *
 * Techniques:
 * - EP / DT MGR-QVAL-EP-01: one partition per rule (questions; question object; id; question; duplicate
 *   id; header; options; option bare string / other non-object; label; duplicate label; description;
 *   multi_select) -> exactly the "<path>: <rule>" problems the requirement names;
 * - BVA MGR-QVAL-BVA-01: the first and a later index, the shortest non-blank strings, empty options;
 * - DT MGR-QVAL-DT-01: several problems in one call -> every one listed, nothing filed;
 * - UC MGR-QVAL-UC-01: the example in the message is itself a valid call that files a card;
 * - EP MGR-QVAL-EP-02: valid inputs (extra fields, optional parts absent) still file a card;
 * - DT MGR-QSUM-DT-01: selected / custom / both / neither, single and multiple questions -> the summary lines.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { FORM } from 'fishball-test-helpers/manager-question-cards'
import { answerText, call, cardIdOf, expectPending, expectUserAnswer, options, textOf, userMessages, withWorld } from './question-cards.mjs'

const id = 'MGR-QVAL'
export const ERR = Object.freeze({
  prefix: 'ask_user: invalid arguments.',
  separator: '; ',
  example: ' Example of a valid call: ',
  rule: Object.freeze({
    questions: 'required, a non-empty array of question objects',
    // B1 (the user, 2026-12-01): a question may also name the request its approve option approves.
    question: 'must be an object {id, question, header?, options?, multi_select?, request?}',
    string: 'required, a non-empty string',
    distinctId: (j) => 'must be distinct; already used by questions[' + j + '].id',
    optionalString: 'must be a string when given',
    options: 'must be an array of option objects when given',
    bareOption: 'must be an object {label, description?}, not a bare string',
    // H3 (the user, 2026-11-30): an option may also carry approve, so the rule names it.
    option: 'must be an object {label, description?, approve?}',
    distinctLabel: (k) => 'must be distinct within the question; already used by options[' + k + '].label',
    flag: 'must be true or false when given',
  }),
})
export const R = ERR.rule
export const problem = (path, rule) => path + ': ' + rule
const q = (n, extra = {}) => ({ id: 'q' + n, question: 'Question ' + n + '?', ...extra })

/** The manager's own ask_user definition, as its scope resolves it. */
function askTool(manager) {
  const tool = manager.ctx.tools.get(FORM.ask, manager)
  assert.equal(typeof tool?.execute, 'function', 'the manager scope must resolve its own ask_user')
  return tool
}
export const run = (manager, input) => askTool(manager).execute(input, { agent: manager, signal: AbortSignal.timeout(3_000) })

/** Parse a thrown validation message into its problem text and example (order-free problem check below). */
export function parseMessage(error) {
  assert.ok(error instanceof TypeError, 'execute must throw a TypeError, got ' + (error?.constructor?.name ?? typeof error) + ': ' + error?.message)
  const message = error.message
  assert.ok(message.startsWith(ERR.prefix), 'message must start with ' + JSON.stringify(ERR.prefix) + ': ' + message)
  const at = message.lastIndexOf(ERR.example)
  assert.ok(at > 0, 'message must end with ' + JSON.stringify(ERR.example) + ' and a JSON example: ' + message)
  // The problems sit between the prefix and the example; an optional closing full stop is allowed.
  const body = message.slice(ERR.prefix.length, at).trim().replace(/\.$/, '')
  return { message, body, example: message.slice(at + ERR.example.length) }
}

/** Every expected problem is listed, separated by "; ", and nothing else (in any order). */
function assertProblems(error, expected) {
  const { message, body } = parseMessage(error)
  for (const item of expected) assert.ok(body.includes(item), 'missing problem ' + JSON.stringify(item) + ' in: ' + message)
  assert.equal(body.length, expected.join(ERR.separator).length, 'the message lists other or repeated problems; expected exactly ' + JSON.stringify(expected) + ' in: ' + message)
}

export async function expectInvalid(manager, input, expected) {
  let thrown
  try { await run(manager, input) } catch (error) { thrown = error }
  assert.ok(thrown, 'invalid input must throw, not file a card: ' + JSON.stringify(input))
  assertProblems(thrown, expected)
  return thrown
}

/** One booted manager per group; each row is a named subtest so a failure names its row. */
export const group = (row, title, rows, check, caseId = id) => caseTest(caseId, row, title, options, (t) => withWorld(t, async ({ boot }) => {
  await boot(async (world) => {
    for (const [name, ...args] of rows) await t.test(name, () => check(world, ...args))
  })
}))

const NOT_STRINGS = [['missing', undefined], ['empty', ''], ['blank', '   '], ['number', 7], ['null', null], ['boolean', true]]
const NOT_OBJECTS = [['string', 'x'], ['number', 5], ['null', null], ['array', []], ['boolean', false]]
const without = (object, key) => { const copy = { ...object }; delete copy[key]; return copy }
const withValue = (object, key, value) => (value === undefined ? without(object, key) : { ...object, [key]: value })

export function registerQuestionValidationCases() {
  group('EP-01 questions', '"questions" missing, not an array or empty -> one problem at "questions"', [
    ['no input object', undefined], ['empty object', {}], ['null', { questions: null }], ['string', { questions: 'x' }],
    ['object', { questions: { 0: q(1) } }], ['number', { questions: 3 }], ['empty array (BVA 0 items)', { questions: [] }],
  ], ({ manager }, input) => expectInvalid(manager, input, [problem('questions', R.questions)]))

  group('EP-01 question object', 'a question that is not a plain object -> "questions[i]: must be an object …"', NOT_OBJECTS.map(([name, value]) => [name, value]),
    ({ manager }, value) => expectInvalid(manager, { questions: [q(1), value] }, [problem('questions[1]', R.question)]))

  for (const field of ['id', 'question']) {
    group('EP-01 ' + field, 'a question ' + field + ' missing, blank or not a string -> "questions[i].' + field + ': required, a non-empty string"', NOT_STRINGS,
      ({ manager }, value) => expectInvalid(manager, { questions: [withValue(q(1), field, value)] }, [problem('questions[0].' + field, R.string)]))
  }

  group('EP-01 duplicate id', 'an id equal to an earlier question\'s id -> "must be distinct; already used by questions[j].id"', [
    ['adjacent', [q(1), { ...q(2), id: 'q1' }], [problem('questions[1].id', R.distinctId(0))]],
    ['not adjacent', [q(1), q(2), { ...q(3), id: 'q1' }], [problem('questions[2].id', R.distinctId(0))]],
    ['a later pair', [q(1), q(2), { ...q(3), id: 'q2' }], [problem('questions[2].id', R.distinctId(1))]],
  ], ({ manager }, questions, expected) => expectInvalid(manager, { questions }, expected))

  group('EP-01 header', 'header present but not a string -> "questions[i].header: must be a string when given"', [['number', 5], ['boolean', true], ['object', {}], ['array', []]],
    ({ manager }, value) => expectInvalid(manager, { questions: [q(1), q(2), q(3, { header: value })] }, [problem('questions[2].header', R.optionalString)]))

  group('EP-01 options', 'options present but not an array -> "questions[i].options: must be an array of option objects when given"', [['string', 'Red'], ['object', { label: 'Red' }], ['number', 2], ['boolean', true]],
    ({ manager }, value) => expectInvalid(manager, { questions: [q(1), q(2, { options: value })] }, [problem('questions[1].options', R.options)]))

  group('EP-01 option', 'an option that is a bare string, or otherwise not a plain object', [
    ['bare string', 'Red', R.bareOption], ['empty bare string', '', R.bareOption],
    ['number', 3, R.option], ['null', null, R.option], ['array', ['Red'], R.option], ['boolean', true, R.option],
  ], ({ manager }, value, rule) => expectInvalid(manager, { questions: [q(1), q(2, { options: [value] })] }, [problem('questions[1].options[0]', rule)]))

  group('EP-01 label', 'a label missing, blank or not a string -> "questions[i].options[k].label: required, a non-empty string"', NOT_STRINGS,
    ({ manager }, value) => expectInvalid(manager, { questions: [q(1, { options: [withValue({ label: 'Red' }, 'label', value)] })] }, [problem('questions[0].options[0].label', R.string)]))

  group('EP-01 duplicate label', 'a label equal to an earlier option\'s label in the same question -> "must be distinct within the question; already used by options[k].label"', [
    ['adjacent', [{ label: 'Red' }, { label: 'Red' }], [problem('questions[1].options[1].label', R.distinctLabel(0))]],
    ['not adjacent', [{ label: 'Red' }, { label: 'Blue' }, { label: 'Red' }], [problem('questions[1].options[2].label', R.distinctLabel(0))]],
    ['a later pair', [{ label: 'Red' }, { label: 'Blue' }, { label: 'Blue' }], [problem('questions[1].options[2].label', R.distinctLabel(1))]],
  ], ({ manager }, options_, expected) => expectInvalid(manager, { questions: [q(1), q(2, { options: options_ })] }, expected))

  group('EP-01 description', 'an option description present but not a string -> "…options[k].description: must be a string when given"', [['number', 1], ['boolean', false], ['object', {}]],
    ({ manager }, value) => expectInvalid(manager, { questions: [q(1, { options: [{ label: 'Red' }, { label: 'Blue', description: value }] })] }, [problem('questions[0].options[1].description', R.optionalString)]))

  group('EP-01 multi_select', 'multi_select present but not a boolean -> "questions[i].multi_select: must be true or false when given"', [['string', 'true'], ['number 1', 1], ['number 0', 0], ['object', {}]],
    ({ manager }, value) => expectInvalid(manager, { questions: [q(1, { multi_select: value })] }, [problem('questions[0].multi_select', R.flag)]))

  caseTest(id, 'DT-01 every problem', 'several problems across questions and options -> every one listed, separated by "; "; nothing is filed', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ manager, snapshot }) => {
      const input = { questions: [
        { id: '', question: 1, header: 2, multi_select: 'yes', options: ['Red', { label: '' }, { label: 'Blue', description: 3 }, { label: 'Blue' }, null] },
        'not a question',
        { id: 'a', question: 'Fine?' },
        { id: 'a', question: '  ', options: 'Red' },
      ] }
      await expectInvalid(manager, input, [
        problem('questions[0].id', R.string), problem('questions[0].question', R.string), problem('questions[0].header', R.optionalString),
        problem('questions[0].multi_select', R.flag), problem('questions[0].options[0]', R.bareOption), problem('questions[0].options[1].label', R.string),
        problem('questions[0].options[2].description', R.optionalString), problem('questions[0].options[3].label', R.distinctLabel(2)),
        problem('questions[0].options[4]', R.option), problem('questions[1]', R.question),
        problem('questions[3].id', R.distinctId(2)), problem('questions[3].question', R.string), problem('questions[3].options', R.options),
      ])
      expectPending(await snapshot(), manager.id, [])
      assert.deepEqual(userMessages(manager), [])
    })
  }))

  caseTest(id, 'DT-01 through DSH', 'an invalid ask_user call made through DSH\'s tool batch is a tool error carrying the same message; no card', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ manager, snapshot }) => {
      const out = await call(manager, FORM.ask, { questions: [q(1, { options: ['Red'] })] })
      assert.equal(out.isError, true)
      const text = textOf(out)
      assert.ok(text.includes(ERR.prefix) && text.includes(problem('questions[0].options[0]', R.bareOption)) && text.includes(ERR.example), text)
      expectPending(await snapshot(), manager.id, [])
    })
  }))

  caseTest(id, 'UC-01 example', 'the message\'s example is a JSON object that is itself a valid ask_user input: execute accepts it and files its card', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ manager, snapshot }) => {
      let thrown
      try { await run(manager, {}) } catch (error) { thrown = error }
      const { example } = parseMessage(thrown)
      const value = JSON.parse(example)
      assert.ok(value && typeof value === 'object' && !Array.isArray(value), 'the example must be a JSON object: ' + example)
      const result = await run(manager, value)
      assert.ok(typeof result?.cardId === 'string' && result.cardId.length > 0, 'the example must file a card: ' + JSON.stringify(result))
      const { cards } = await snapshot()
      const card = cards.find((item) => item.cardId === result.cardId)
      assert.ok(card, 'the example\'s card is filed')
      assert.deepEqual(card.questions.map(({ id: qid }) => qid), value.questions.map(({ id: qid }) => qid))
    })
  }))

  const VALID = [
    ['minimal (no header, options or multi_select)', [q(1)]],
    ['BVA one-character id, question and label', [{ id: 'a', question: '?', options: [{ label: 'x' }] }]],
    ['BVA empty options array', [q(1, { options: [] })]],
    ['empty header and description strings', [q(1, { header: '', options: [{ label: 'Red', description: '' }] })]],
    ['multi_select true and false', [q(1, { multi_select: true, options: [{ label: 'A' }, { label: 'B' }] }), q(2, { multi_select: false })]],
    ['unknown extra fields on questions and options', [q(1, { fbtestExtra: 1, options: [{ label: 'Red', fbtestNote: 'x' }] })]],
    ['the same label in two questions', [q(1, { options: [{ label: 'Red' }] }), q(2, { options: [{ label: 'Red' }] })]],
    ['padded non-blank strings', [{ id: ' q1 ', question: ' Why? ', options: [{ label: ' Red ' }] }]],
  ]
  group('EP-02 valid', 'valid inputs are unchanged: execute returns {cardId} and the card is filed with those question ids', VALID,
    async ({ manager, snapshot }, questions) => {
      const result = await run(manager, { questions })
      assert.deepEqual(Object.keys(result ?? {}), ['cardId'], 'execute must return exactly {cardId}: ' + JSON.stringify(result))
      const card = (await snapshot()).cards.find((item) => item.cardId === result.cardId)
      assert.ok(card, 'the card is filed')
      assert.deepEqual(card.questions.map(({ id: qid }) => qid), questions.map(({ id: qid }) => qid))
    })

  // ---------------------------------------------------------------- R2: the summary above the envelope
  const SUM = Object.freeze({
    example: Object.freeze({ id: 'q1', question: '测试 1', options: [{ label: '能看到' }, { label: '看不到' }] }),
    multi: Object.freeze({ id: 'checks', question: 'Which checks should run?', multi_select: true, options: [{ label: 'Lint' }, { label: 'Smoke tests' }] }),
    pick: Object.freeze({ id: 'branch', question: 'Which branch?', options: [{ label: 'Preview' }, { label: 'Stable' }] }),
    free: Object.freeze({ id: 'notes', question: 'Anything else?' }),
  })
  caseTest('MGR-QSUM', 'DT-01 example', 'the requirement\'s example: "测试 1" answered "能看到" -> "Answered: 测试 1 → 能看到", a blank line, the envelope', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ manager, answer }) => {
      const cardId = cardIdOf(await call(manager, FORM.ask, { questions: [SUM.example] }))
      const answers = [{ id: 'q1', selected: ['能看到'] }]
      assert.ok((await answer(cardId, answers)).ok)
      await manager.whenIdle()
      const [message] = userMessages(manager)
      // Merged send (the user, 2026-11-30, G): the envelope is {cards: [{cardId, answers}]}, a one-card request included.
      assert.equal(textOf(message), 'Answered: 测试 1 → 能看到\n\nFishball question card answer: ' + JSON.stringify({ cards: [{ cardId, answers }] }))
    })
  }))

  const SUMMARY_ROWS = [
    ['one label', SUM.pick, { id: SUM.pick.id, selected: ['Stable'] }, 'Answered: Which branch? → Stable'],
    ['two labels', SUM.multi, { id: SUM.multi.id, selected: ['Lint', 'Smoke tests'] }, 'Answered: Which checks should run? → Lint, Smoke tests'],
    ['custom only', SUM.free, { id: SUM.free.id, selected: [], custom: 'Ship it' }, 'Answered: Anything else? → Ship it'],
    ['labels then custom', SUM.multi, { id: SUM.multi.id, selected: ['Lint'], custom: 'and docs' }, 'Answered: Which checks should run? → Lint, and docs'],
    ['skipped', SUM.pick, { id: SUM.pick.id, selected: [] }, 'Skipped: Which branch?'],
  ]
  group('DT-01 one question', 'selected labels / custom text / both / neither -> "Answered: <q> → <labels, custom>" or "Skipped: <q>", then a blank line and the envelope', SUMMARY_ROWS,
    async ({ manager, answer }, question, reply, line) => {
      const cardId = cardIdOf(await call(manager, FORM.ask, { questions: [question] }))
      const before = userMessages(manager).length
      assert.ok((await answer(cardId, [reply])).ok)
      await manager.whenIdle()
      assert.equal(userMessages(manager).length, before + 1)
      const text = textOf(userMessages(manager).at(-1))
      assert.equal(text, line + '\n\nFishball question card answer: ' + JSON.stringify({ cards: [{ cardId, answers: [reply] }] }))
    }, 'MGR-QSUM')

  caseTest('MGR-QSUM', 'DT-01 trimmed custom', 'custom text with surrounding spaces is shown trimmed in the summary; the envelope stays the last line', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ manager, answer }) => {
      const cardId = cardIdOf(await call(manager, FORM.ask, { questions: [SUM.free] }))
      assert.ok((await answer(cardId, [{ id: SUM.free.id, selected: [], custom: '  Ship it  ' }])).ok)
      await manager.whenIdle()
      const text = textOf(userMessages(manager).at(-1))
      const [summary, envelope] = text.split('\n\n')
      assert.equal(summary, 'Answered: Anything else? → Ship it')
      assert.ok(envelope.startsWith('Fishball question card answer: '), text)
      assert.equal(JSON.parse(envelope.slice('Fishball question card answer: '.length)).cards[0].cardId, cardId)
    })
  }))

  caseTest('MGR-QSUM', 'DT-01 batch order', 'a full batch sent in reverse order -> one line per question in question order, and the envelope\'s answers in question order', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ manager, answer }) => {
      const questions = [SUM.pick, SUM.multi, SUM.free]
      const cardId = cardIdOf(await call(manager, FORM.ask, { questions }))
      const inOrder = [{ id: SUM.pick.id, selected: ['Preview'] }, { id: SUM.multi.id, selected: [] }, { id: SUM.free.id, selected: [], custom: 'none' }]
      assert.ok((await answer(cardId, [...inOrder].reverse())).ok)
      await manager.whenIdle()
      const [message] = userMessages(manager)
      assert.equal(textOf(message).split('\n\n')[0], 'Answered: Which branch? → Preview\nSkipped: Which checks should run?\nAnswered: Anything else? → none')
      expectUserAnswer(message, { cardId, answers: inOrder }, questions)
      assert.equal(textOf(message), answerText(questions, { cardId, answers: inOrder }))
    })
  }))
}
