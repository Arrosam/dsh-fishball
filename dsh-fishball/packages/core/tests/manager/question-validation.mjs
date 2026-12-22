/**
 * What ask_user accepts and how an answer is summarised (registration-free; the entry registers them), black box from
 * the requirements alone. R1 / R2 (the lead, 2026-11-29): MGR-QVAL, MGR-QSUM. Multi-choice questions (the lead's R1–R4
 * of 2026-12-01, fix-ask-user-multiselect: the model once called ask_user with the connector's camelCase
 * `multiSelect: true`, which was dropped): MGR-QMULTI. The manager's own ask_user is the real tool Fishball registers in
 * its manager scope (looked up as the manager sees it) in the booted world of ./question-fixture.mjs.
 *
 * Techniques:
 * - EP / DT MGR-QVAL-EP-01: one partition per rule -> exactly the "<path>: <rule>" problems the requirement names;
 *   BVA: the first and a later index, the shortest non-blank strings, empty options;
 * - DT MGR-QVAL-DT-01 / MGR-QMULTI-DT-01: several problems in one call -> every one listed, nothing filed; also
 *   through DSH's tool batch (MGR-QVAL-DT-01, MGR-QMULTI-DT-02);
 * - UC MGR-QVAL-UC-01: the message's example is itself a valid call; EP MGR-QVAL-EP-02 / MGR-QMULTI-EP-03: valid inputs;
 * - EP MGR-QMULTI-EP-02: an own key multiSelect, any value -> "questions[<i>].multiSelect: not a field; use multi_select";
 * - DT MGR-QSUM-DT-01 / BVA MGR-QMULTI-BVA-02: labels 0 / 1 / 2 / 5, custom, both, on single and multi choice -> the
 *   summary line; DT MGR-QMULTI-DT-03: answer refusals × single / multi choice;
 * - MGR-QABOUT (the wake prompt optimization, the lead 2026-12-08, decision D1(b)): an optional per-question
 *   `about: {sessionId, requestId}` (both non-empty strings), in the offered schema, stored on the card and
 *   returned with the card's pending questions; a malformed one is refused with exactly
 *   "questions[i].about: must be {sessionId, requestId}, both non-empty strings". EP -EP-01 malformed values
 *   (at a later index), -EP-02 valid (with and beside other questions), UC -UC-01 the schema, ST -ST-01 kept
 *   across a reload.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { MULTI } from './constants.mjs'
import { FORM, answerText, call, cardIdOf, expectPending, expectUserAnswer, options, textOf, userMessages, withWorld } from './question-fixture.mjs'

const id = 'MGR-QVAL'
const ERR = Object.freeze({
  prefix: 'ask_user: invalid arguments.',
  separator: '; ',
  example: ' Example of a valid call: ',
  rule: Object.freeze({
    questions: 'required, a non-empty array of question objects',
    // B1 (the user, 2026-12-01): a question may also name the request its approve option approves; D1(b) of the wake
    // prompt optimization (2026-12-08): and the request it asks about.
    // C1 (2026-12-10): and its Markdown detail.
    question: 'must be an object {id, question, header?, detail?, options?, multi_select?, choiceRequired?, notice?, request?, about?}',
    string: 'required, a non-empty string',
    distinctId: (j) => 'must be distinct; already used by questions[' + j + '].id',
    optionalString: 'must be a string when given',
    options: 'must be an array of option objects when given',
    bareOption: 'must be an object {label, description?}, not a bare string',
    // H3 (the user, 2026-11-30): an option may also carry approve, so the rule names it.
    option: 'must be an object {label, description?, approve?, needsNote?}',
    distinctLabel: (k) => 'must be distinct within the question; already used by options[' + k + '].label',
    flag: 'must be true or false when given',
  }),
})
const R = ERR.rule
/** D1(b) of the wake prompt optimization: the optional link from a question to the request it asks about. */
const ABOUT = Object.freeze({
  id: 'MGR-QABOUT',
  field: 'about',
  keys: Object.freeze(['sessionId', 'requestId']),
  rule: 'must be {sessionId, requestId}, both non-empty strings',
  value: Object.freeze({ sessionId: 'fbtest-managed-session', requestId: 'apr_' + 'b'.repeat(32) }),
})
const problem = (path, rule) => path + ': ' + rule
const camel = (i) => problem('questions[' + i + '].' + MULTI.camelField, MULTI.camelRule)
const q = (n, extra = {}) => ({ id: 'q' + n, question: 'Question ' + n + '?', ...extra })
const labels = (n) => MULTI.five.options.slice(0, n).map(({ label }) => label)
const NOT_STRINGS = [['missing', undefined], ['empty', ''], ['blank', '   '], ['number', 7], ['null', null], ['boolean', true]]
const without = (object, key) => { const copy = { ...object }; delete copy[key]; return copy }
const withValue = (object, key, value) => (value === undefined ? without(object, key) : { ...object, [key]: value })

/** The manager's own ask_user, as its scope resolves it, run directly. */
function run(manager, input) {
  const tool = manager.ctx.tools.get(FORM.ask, manager)
  assert.equal(typeof tool?.execute, 'function', 'the manager scope must resolve its own ask_user')
  return tool.execute(input, { agent: manager, signal: AbortSignal.timeout(3_000) })
}

/** Parse a thrown validation message into its problem text and example. */
function parseMessage(error) {
  assert.ok(error instanceof TypeError, 'execute must throw a TypeError, got ' + (error?.constructor?.name ?? typeof error) + ': ' + error?.message)
  const message = error.message
  assert.ok(message.startsWith(ERR.prefix), 'message must start with ' + JSON.stringify(ERR.prefix) + ': ' + message)
  const at = message.lastIndexOf(ERR.example)
  assert.ok(at > 0, 'message must end with ' + JSON.stringify(ERR.example) + ' and a JSON example: ' + message)
  // The problems sit between the prefix and the example; an optional closing full stop is allowed.
  const body = message.slice(ERR.prefix.length, at).trim().replace(/\.$/, '')
  return { message, body, example: message.slice(at + ERR.example.length) }
}

/** `input` throws listing exactly `expected` (any order, "; " between); nothing is filed or sent. */
async function expectInvalid({ manager, snapshot }, input, expected) {
  let thrown
  try { await run(manager, input) } catch (error) { thrown = error }
  assert.ok(thrown, 'invalid input must throw, not file a card: ' + JSON.stringify(input))
  const { message, body } = parseMessage(thrown)
  for (const item of expected) assert.ok(body.includes(item), 'missing problem ' + JSON.stringify(item) + ' in: ' + message)
  assert.equal(body.length, expected.join(ERR.separator).length, 'the message lists other or repeated problems; expected exactly ' + JSON.stringify(expected) + ' in: ' + message)
  expectPending(await snapshot(), manager.id, [])
  assert.deepEqual(userMessages(manager), [])
  return thrown
}

/** One booted manager per group; each row is a named subtest so a failure names its row. */
const group = (caseId, row, title, rows, check) => caseTest(caseId, row, title, options, (t) => withWorld(t, async ({ boot, inspect }) => {
  await boot(async (world) => {
    for (const [name, ...args] of rows) await t.test(name, () => check({ ...world, inspect }, ...args))
  })
}))
const booted = (caseId, row, title, body) => group(caseId, row, title, [[row]], body)

/** File `question` alone; answer `reply`; one more user message, R2's text; returns its text. */
async function answerAndRead({ manager, answer }, question, reply) {
  const cardId = cardIdOf(await call(manager, FORM.ask, { questions: [question] }))
  const before = userMessages(manager).length
  const response = await answer(cardId, [reply])
  assert.ok(response.ok, 'the answer must be accepted: HTTP ' + response.status + ' ' + await response.text())
  await manager.whenIdle()
  assert.equal(userMessages(manager).length, before + 1, 'one user message per accepted answer')
  const message = userMessages(manager).at(-1)
  expectUserAnswer(message, { cardId, answers: [reply] }, [question])
  return { cardId, text: message.content[1].text }
}

export function registerQuestionValidationCases() {
  // ---------------------------------------------------------------- R1: one problem per rule
  group(id, 'EP-01 questions', '"questions" missing, not an array or empty -> one problem at "questions"', [
    ['no input object', undefined], ['empty object', {}], ['null', { questions: null }], ['string', { questions: 'x' }],
    ['object', { questions: { 0: q(1) } }], ['number', { questions: 3 }], ['empty array (BVA 0 items)', { questions: [] }],
  ], (world, input) => expectInvalid(world, input, [problem('questions', R.questions)]))

  for (const field of ['id', 'question']) {
    group(id, 'EP-01 ' + field, 'a question ' + field + ' missing, blank or not a string -> "questions[i].' + field + ': required, a non-empty string"', NOT_STRINGS,
      (world, value) => expectInvalid(world, { questions: [withValue(q(1), field, value)] }, [problem('questions[0].' + field, R.string)]))
  }

  group(id, 'EP-01 duplicate id', 'an id equal to an earlier question\'s id -> "must be distinct; already used by questions[j].id"', [
    ['adjacent', [q(1), { ...q(2), id: 'q1' }], [problem('questions[1].id', R.distinctId(0))]],
    ['not adjacent', [q(1), q(2), { ...q(3), id: 'q1' }], [problem('questions[2].id', R.distinctId(0))]],
    ['a later pair', [q(1), q(2), { ...q(3), id: 'q2' }], [problem('questions[2].id', R.distinctId(1))]],
  ], (world, questions, expected) => expectInvalid(world, { questions }, expected))

  group(id, 'EP-01 header', 'header present but not a string -> "questions[i].header: must be a string when given"', [['number', 5], ['boolean', true], ['object', {}], ['array', []]],
    (world, value) => expectInvalid(world, { questions: [q(1), q(2), q(3, { header: value })] }, [problem('questions[2].header', R.optionalString)]))

  group(id, 'EP-01 options', 'options present but not an array -> "questions[i].options: must be an array of option objects when given"', [['string', 'Red'], ['object', { label: 'Red' }], ['number', 2], ['boolean', true]],
    (world, value) => expectInvalid(world, { questions: [q(1), q(2, { options: value })] }, [problem('questions[1].options', R.options)]))

  group(id, 'EP-01 label', 'a label missing, blank or not a string -> "questions[i].options[k].label: required, a non-empty string"', NOT_STRINGS,
    (world, value) => expectInvalid(world, { questions: [q(1, { options: [withValue({ label: 'Red' }, 'label', value)] })] }, [problem('questions[0].options[0].label', R.string)]))

  group(id, 'EP-01 duplicate label', 'a label equal to an earlier option\'s label in the same question -> "must be distinct within the question; already used by options[k].label"', [
    ['adjacent', [{ label: 'Red' }, { label: 'Red' }], [problem('questions[1].options[1].label', R.distinctLabel(0))]],
    ['not adjacent', [{ label: 'Red' }, { label: 'Blue' }, { label: 'Red' }], [problem('questions[1].options[2].label', R.distinctLabel(0))]],
    ['a later pair', [{ label: 'Red' }, { label: 'Blue' }, { label: 'Blue' }], [problem('questions[1].options[2].label', R.distinctLabel(1))]],
  ], (world, options_, expected) => expectInvalid(world, { questions: [q(1), q(2, { options: options_ })] }, expected))

  group(id, 'EP-01 multi_select', 'multi_select present but not a boolean -> "questions[i].multi_select: must be true or false when given"', [['string', 'true'], ['number 1', 1], ['number 0', 0], ['object', {}]],
    (world, value) => expectInvalid(world, { questions: [q(1, { multi_select: value })] }, [problem('questions[0].multi_select', R.flag)]))

  // R2 of fix-ask-user-multiselect: an own key multiSelect is refused, whatever its value.
  group(MULTI.id, 'EP-02 multiSelect values', 'a question with an own key multiSelect, whatever its value -> exactly "questions[0].multiSelect: not a field; use multi_select"; nothing filed', [
    ['true', true], ['false', false], ['null', null], ['string "true"', 'true'], ['number 1', 1], ['object', {}], ['own key, value undefined', undefined],
  ], async (world, value) => {
    const question = { ...MULTI.pick, [MULTI.camelField]: value }
    assert.ok(Object.hasOwn(question, MULTI.camelField), 'harness: multiSelect is an own key')
    await expectInvalid(world, { questions: [question] }, [camel(0)])
  })

  // D1(b): a malformed about, at a later index (BVA), is the one problem; nothing filed.
  group(ABOUT.id, 'EP-01 malformed', 'questions[1].about present but not {sessionId, requestId} with both non-empty strings -> exactly "questions[1].about: ' + ABOUT.rule + '"; nothing filed', [
    ['null', null], ['string', ABOUT.value.requestId], ['array', [ABOUT.value]], ['empty object', {}],
    ['sessionId only', { sessionId: ABOUT.value.sessionId }], ['requestId only', { requestId: ABOUT.value.requestId }],
    ['empty sessionId', { ...ABOUT.value, sessionId: '' }], ['empty requestId', { ...ABOUT.value, requestId: '' }],
    ['number sessionId', { ...ABOUT.value, sessionId: 7 }], ['null requestId', { ...ABOUT.value, requestId: null }],
  ], (world, value) => expectInvalid(world, { questions: [q(1), q(2, { [ABOUT.field]: value })] }, [problem('questions[1].' + ABOUT.field, ABOUT.rule)]))

  group(ABOUT.id, 'EP-02 valid', 'a question with about {sessionId, requestId} is filed; the listed card returns it on that question exactly, and none on the others', [
    ['one question', [q(1, { [ABOUT.field]: ABOUT.value })]],
    ['BVA one-character ids', [q(1, { [ABOUT.field]: { sessionId: 's', requestId: 'r' } })]],
    ['beside a question without about, and one with options', [q(1), q(2, { [ABOUT.field]: ABOUT.value, options: [{ label: 'Yes' }, { label: 'No' }] })]],
  ], async ({ manager, snapshot }, questions) => {
    const result = await run(manager, { questions })
    const card = (await snapshot()).cards.find((item) => item.cardId === result?.cardId)
    assert.ok(card, 'the card is filed: ' + JSON.stringify(result))
    assert.deepEqual(card.questions.map((item) => item[ABOUT.field]), questions.map((item) => item[ABOUT.field]))
  })

  booted(ABOUT.id, 'UC-01 schema', 'the offered ask_user schema has an optional per-question about object requiring sessionId and requestId (strings)', async ({ manager, inspect }) => {
    const tool = (await inspect(manager)).tools.find(({ name }) => name === FORM.ask)
    const question = tool?.parameters?.properties?.questions?.items
    const about = question?.properties?.[ABOUT.field]
    assert.equal(about?.type, 'object', 'questions[].about is in the schema: ' + JSON.stringify(question))
    assert.deepEqual([...(about.required ?? [])].sort(), [...ABOUT.keys].sort())
    for (const key of ABOUT.keys) assert.equal(about.properties?.[key]?.type, 'string', key)
    assert.equal((question.required ?? []).includes(ABOUT.field), false, 'about stays optional')
  })

  booted(ABOUT.id, 'ST-01 reload', 'about is stored on the card: after core reloads, the still-pending question is listed with the same about', async ({ manager, snapshot, reload }) => {
    const question = q(1, { [ABOUT.field]: ABOUT.value })
    const cardId = cardIdOf(await call(manager, FORM.ask, { questions: [question] }))
    await reload()
    const card = (await snapshot()).cards.find((item) => item.cardId === cardId)
    assert.ok(card, 'the card is still pending after the reload')
    assert.deepEqual(card.questions[0][ABOUT.field], ABOUT.value)
  })

  // ---------------------------------------------------------------- every problem of one call
  booted(id, 'DT-01 every problem', 'several problems across questions and options -> every one listed, separated by "; "; nothing is filed', (world) => expectInvalid(world, { questions: [
    { id: '', question: 1, header: 2, multi_select: 'yes', options: ['Red', { label: '' }, { label: 'Blue', description: 3 }, { label: 'Blue' }, null] },
    'not a question',
    { id: 'a', question: 'Fine?' },
    { id: 'a', question: '  ', options: 'Red' },
  ] }, [
    problem('questions[0].id', R.string), problem('questions[0].question', R.string), problem('questions[0].header', R.optionalString),
    problem('questions[0].multi_select', R.flag), problem('questions[0].options[0]', R.bareOption), problem('questions[0].options[1].label', R.string),
    problem('questions[0].options[2].description', R.optionalString), problem('questions[0].options[3].label', R.distinctLabel(2)),
    problem('questions[0].options[4]', R.option), problem('questions[1]', R.question),
    problem('questions[3].id', R.distinctId(2)), problem('questions[3].question', R.string), problem('questions[3].options', R.options),
  ]))

  booted(MULTI.id, 'DT-01 every problem', 'multiSelect on two questions beside other problems -> every problem listed exactly once with "; ", in the usual "ask_user: invalid arguments. … Example of a valid call: {…}" framing; nothing filed', async (world) => {
    const thrown = await expectInvalid(world, { questions: [
      { ...q(1), [MULTI.camelField]: true },
      q(2, { header: 5 }),
      { ...q(3, { options: [{ label: 'A' }, { label: 'A' }] }), [MULTI.camelField]: false },
    ] }, [camel(0), problem('questions[1].header', R.optionalString), problem('questions[2].options[1].label', R.distinctLabel(0)), camel(2)])
    assert.ok(JSON.parse(parseMessage(thrown).example)?.questions, 'the example is a JSON ask_user call')
  })

  group(id, 'DT-01 through DSH; MGR-QMULTI DT-02 through DSH', 'an invalid ask_user call made through DSH\'s tool batch (the model\'s own call) is a tool error carrying the same message; no card', [
    ['MGR-QVAL a bare option string', { questions: [q(1, { options: ['Red'] })] }, problem('questions[0].options[0]', R.bareOption)],
    ['MGR-QMULTI multiSelect: true', { questions: [{ ...MULTI.pick, options: MULTI.five.options, [MULTI.camelField]: true }] }, camel(0)],
  ], async ({ manager, snapshot }, input, expected) => {
    const out = await call(manager, FORM.ask, input)
    assert.equal(out.isError, true, textOf(out))
    const text = textOf(out)
    assert.ok(text.includes(ERR.prefix) && text.includes(expected) && text.includes(ERR.example), text)
    expectPending(await snapshot(), manager.id, [])
    assert.deepEqual(userMessages(manager), [])
  })

  // ---------------------------------------------------------------- valid inputs
  booted(id, 'UC-01 example', 'the message\'s example is a JSON object that is itself a valid ask_user input: execute accepts it and files its card', async ({ manager, snapshot }) => {
    let thrown
    try { await run(manager, {}) } catch (error) { thrown = error }
    const { example } = parseMessage(thrown)
    const value = JSON.parse(example)
    assert.ok(value && typeof value === 'object' && !Array.isArray(value), 'the example must be a JSON object: ' + example)
    const result = await run(manager, value)
    assert.ok(typeof result?.cardId === 'string' && result.cardId.length > 0, 'the example must file a card: ' + JSON.stringify(result))
    const card = (await snapshot()).cards.find((item) => item.cardId === result.cardId)
    assert.ok(card, 'the example\'s card is filed')
    assert.deepEqual(card.questions.map(({ id: qid }) => qid), value.questions.map(({ id: qid }) => qid))
  })

  group(id, 'EP-02 valid', 'valid inputs are unchanged: execute returns {cardId} and the card is filed with those question ids', [
    ['minimal (no header, options or multi_select)', [q(1)]],
    ['BVA one-character id, question and label', [{ id: 'a', question: '?', options: [{ label: 'x' }] }]],
    ['BVA empty options array', [q(1, { options: [] })]],
    ['empty header and description strings', [q(1, { header: '', options: [{ label: 'Red', description: '' }] })]],
    ['multi_select true and false', [q(1, { multi_select: true, options: [{ label: 'A' }, { label: 'B' }] }), q(2, { multi_select: false })]],
    ['unknown extra fields on questions and options', [q(1, { fbtestExtra: 1, options: [{ label: 'Red', fbtestNote: 'x' }] })]],
    ['the same label in two questions', [q(1, { options: [{ label: 'Red' }] }), q(2, { options: [{ label: 'Red' }] })]],
    ['padded non-blank strings', [{ id: ' q1 ', question: ' Why? ', options: [{ label: ' Red ' }] }]],
  ], async ({ manager, snapshot }, questions) => {
    const result = await run(manager, { questions })
    assert.deepEqual(Object.keys(result ?? {}), ['cardId'], 'execute must return exactly {cardId}: ' + JSON.stringify(result))
    const card = (await snapshot()).cards.find((item) => item.cardId === result.cardId)
    assert.ok(card, 'the card is filed')
    assert.deepEqual(card.questions.map(({ id: qid }) => qid), questions.map(({ id: qid }) => qid))
  })

  group(MULTI.id, 'EP-03 other extra fields', 'multiselect (lowercase), multiple, foo, multi-select -> accepted; the card is filed single-choice and stores no such field', [
    ['multiselect', 'multiselect'], ['multiple', 'multiple'], ['foo', 'foo'], ['multi-select', 'multi-select'],
  ], async ({ manager, snapshot }, field) => {
    const result = await run(manager, { questions: [{ ...MULTI.pick, [field]: true }] })
    const card = (await snapshot()).cards.find((item) => item.cardId === result?.cardId)
    assert.ok(card, 'the card is filed: ' + JSON.stringify(result))
    assert.ok(!Object.hasOwn(card.questions[0], field), 'the card stores ' + field + ': ' + JSON.stringify(card.questions[0]))
    assert.deepEqual(card.questions, [MULTI.pick], 'the card is the question without the extra field')
  })

  // ---------------------------------------------------------------- R1 of multiselect: the description; R3: filing
  booted(MULTI.id, 'EP-01 description', 'the ask_user description offered to the manager contains "multi_select: true" and says the answer lists every ticked option', async ({ manager, inspect }) => {
    const tool = (await inspect(manager)).tools.find(({ name }) => name === FORM.ask)
    assert.equal(typeof tool?.description, 'string', 'Fishball must offer ' + FORM.ask)
    const text = tool.description
    assert.ok(text.includes(MULTI.flagWords), 'the description must contain ' + JSON.stringify(MULTI.flagWords) + ': ' + text)
    const sentences = text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean)
    assert.ok(sentences.some((s) => MULTI.everyTicked.every((pattern) => pattern.test(s))), 'one sentence must say the answer lists every ticked option: ' + text)
  })

  booted(MULTI.id, 'BVA-02 filed', 'multi_select: true with 5 options is filed; the listed card keeps multi_select: true and all 5 options', async ({ manager, snapshot }) => {
    const cardId = cardIdOf(await call(manager, FORM.ask, { questions: [MULTI.five] }))
    const frame = await snapshot()
    expectPending(frame, manager.id, [{ cardId, questions: [MULTI.five] }])
    assert.equal(frame.cards.find((card) => card.cardId === cardId).questions[0].multi_select, true)
  })

  // ---------------------------------------------------------------- R2 / R4: the summary of one answer
  const SUM = Object.freeze({
    pick: Object.freeze({ id: 'branch', question: 'Which branch?', options: [{ label: 'Preview' }, { label: 'Stable' }] }),
    multi: Object.freeze({ id: 'checks', question: 'Which checks should run?', multi_select: true, options: [{ label: 'Lint' }, { label: 'Smoke tests' }] }),
    free: Object.freeze({ id: 'notes', question: 'Anything else?' }),
  })
  const multiLine = (given) => MULTI.summary.answered(MULTI.five.question, given.join(MULTI.summary.choiceSeparator))
  group('MGR-QSUM', 'DT-01 one question; MGR-QMULTI BVA-02 answers', 'selected labels (1 single-choice; 1, 2, all 5 of a 5-option multi_select) / custom text / labels then custom / neither -> accepted; ONE message "Answered: <q> → <labels, custom>" or "Skipped: <q>", a blank line, then the {cards} envelope carrying selected as sent', [
    ['single choice, one label', SUM.pick, { selected: ['Stable'] }, 'Answered: Which branch? → Stable'],
    ['custom only', SUM.free, { selected: [], custom: 'Ship it' }, 'Answered: Anything else? → Ship it'],
    ['single choice, skipped', SUM.pick, { selected: [] }, 'Skipped: Which branch?'],
    ['multi, 1 label', MULTI.five, { selected: labels(1) }, multiLine(labels(1))],
    ['multi, 2 labels', MULTI.five, { selected: labels(2) }, multiLine(labels(2))],
    ['multi, all 5 labels', MULTI.five, { selected: labels(5) }, multiLine(labels(5))],
    ['multi, 2 labels and custom text', MULTI.five, { selected: labels(2), custom: MULTI.custom }, multiLine([...labels(2), MULTI.custom])],
    ['multi, empty selected and no custom (skip)', MULTI.five, { selected: [] }, MULTI.summary.skipped(MULTI.five.question)],
  ], async (world, question, reply, line) => {
    const item = { id: question.id, ...reply }
    const { cardId, text } = await answerAndRead(world, question, item)
    assert.equal(text, line + MULTI.summary.envelopeLead + JSON.stringify({ cards: [{ cardId, answers: [item] }] }))
  })

  booted('MGR-QSUM', 'DT-01 batch order', 'a full batch sent in reverse order -> one line per question in question order, and the envelope\'s answers in question order', async ({ manager, answer }) => {
    const questions = [SUM.pick, SUM.multi, SUM.free]
    const cardId = cardIdOf(await call(manager, FORM.ask, { questions }))
    const inOrder = [{ id: SUM.pick.id, selected: ['Preview'] }, { id: SUM.multi.id, selected: [] }, { id: SUM.free.id, selected: [], custom: 'none' }]
    assert.ok((await answer(cardId, [...inOrder].reverse())).ok)
    await manager.whenIdle()
    const [message] = userMessages(manager)
    assert.equal(message.content.filter((_, i) => i % 2).map(({ text }) => text.split('\n\n')[0]).join('\n'), 'Answered: Which branch? → Preview\nSkipped: Which checks should run?\nAnswered: Anything else? → none')
    expectUserAnswer(message, { cardId, answers: inOrder }, questions)
    assert.equal(textOf(message), answerText(questions, { cardId, answers: inOrder }))
  })

  // ---------------------------------------------------------------- R3: answer refusals
  group(MULTI.id, 'DT-03 answer refusals', 'duplicate or unknown labels on a multi_select question, or 2 labels on a single-choice one -> refused, the card stays pending, nothing is sent; then 1 valid answer is accepted and delivered', [
    ['multi: duplicate labels', MULTI.five, [labels(1)[0], labels(1)[0]], labels(1)],
    ['multi: a duplicate among several', MULTI.five, [...labels(3), labels(1)[0]], labels(3)],
    ['multi: an unknown label beside known ones', MULTI.five, [...labels(2), MULTI.unknownLabel], labels(2)],
    ['multi: only an unknown label', MULTI.five, [MULTI.unknownLabel], labels(1)],
    ['single (multi_select absent): 2 labels', MULTI.pick, MULTI.pick.options.map(({ label }) => label), [MULTI.pick.options[1].label]],
    ['single (multi_select false): 2 labels', MULTI.pickFalse, MULTI.pickFalse.options.map(({ label }) => label), [MULTI.pickFalse.options[0].label]],
  ], async (world, question, bad, good) => {
    const { manager, snapshot, answer } = world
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
  })
}
