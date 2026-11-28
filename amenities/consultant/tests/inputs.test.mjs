// src/consultant.js pure parts: askInput (validation partitions and UTF-8 byte boundaries), modelOf
// (the saved route as Agent options) and promptOf (instruction, question, evidence, in that order).
import assert from 'node:assert/strict'
import test from 'node:test'
import './support/sdk.mjs'

const { askInput, modelOf, promptOf } = await import('../src/consultant.js')
const { PROMPT } = await import('../src/constants.js')

const QUESTION = 'Which migration is easier to roll back?'
const SUBJECT = 'Migration review'
const EVIDENCE = 'Plan A drops a column; plan B adds a view.'
const LIMIT_BYTES = Object.freeze({ subject: 256, question: 4096, evidence: 8192 })
const ASCII = 'a'
const EURO = '\u20ac' // 3 UTF-8 bytes, 1 UTF-16 unit
const EMOJI = '\u{1F600}' // 4 UTF-8 bytes, 2 UTF-16 units
const EURO_BYTES = 3
const EMOJI_BYTES = 4
const LONE_HIGH = '\uD800'
const LONE_LOW = '\uDC00'
const BLANKS = Object.freeze(['', ' ', '   ', '\t\n', '\u00a0'])
const UNKNOWN_KEY = 'topic'
const PROVIDER = 'review-provider'
const MODEL = 'review-model'
const EFFORT = 'medium'
const PAD = '  '

const utf8 = (s) => Buffer.byteLength(s, 'utf8')
/** A string of exactly n UTF-8 bytes built from the unit (filled up with ASCII). */
function ofBytes(n, unit = ASCII, unitBytes = 1) {
  const s = unit.repeat(Math.floor(n / unitBytes)) + ASCII.repeat(n % unitBytes)
  assert.equal(utf8(s), n)
  return s
}

test('EP valid: question alone, with subject, with evidence, with both; explicit undefined is absent', () => {
  for (const value of [
    { question: QUESTION },
    { subject: SUBJECT, question: QUESTION },
    { question: QUESTION, evidence: EVIDENCE },
    { subject: SUBJECT, question: QUESTION, evidence: EVIDENCE },
    { subject: undefined, question: QUESTION, evidence: undefined },
  ]) assert.equal(askInput(value), true, JSON.stringify(value))
})

test('EP invalid: non-objects, arrays and null', () => {
  for (const value of [undefined, null, QUESTION, 1, true, [], [QUESTION], [{ question: QUESTION }]]) {
    assert.equal(askInput(value), false, String(value))
  }
})

test('EP invalid: missing question, explicit undefined question, unknown key', () => {
  assert.equal(askInput({}), false)
  assert.equal(askInput({ subject: SUBJECT, evidence: EVIDENCE }), false)
  assert.equal(askInput({ question: undefined }), false)
  assert.equal(askInput({ question: QUESTION, [UNKNOWN_KEY]: SUBJECT }), false)
})

test('DT: every field rejects wrong types (number, null, object, array, boolean)', () => {
  for (const field of Object.keys(LIMIT_BYTES)) {
    for (const wrong of [1, null, {}, [QUESTION], true]) {
      assert.equal(askInput({ question: QUESTION, [field]: wrong }), false, field + ' = ' + JSON.stringify(wrong))
    }
  }
})

test('DT: every field rejects empty and whitespace-only strings', () => {
  for (const field of Object.keys(LIMIT_BYTES)) {
    for (const blank of BLANKS) assert.equal(askInput({ question: QUESTION, [field]: blank }), false, field + ' = ' + JSON.stringify(blank))
  }
})

test('DT: every field rejects lone surrogates and accepts a well-formed pair', () => {
  for (const field of Object.keys(LIMIT_BYTES)) {
    for (const broken of [LONE_HIGH, LONE_LOW, ASCII + LONE_HIGH, LONE_LOW + ASCII, LONE_LOW + LONE_HIGH]) {
      assert.equal(askInput({ question: QUESTION, [field]: broken }), false, field + ' with a lone surrogate')
    }
    assert.equal(askInput({ question: QUESTION, [field]: EMOJI }), true, field + ' with a surrogate pair')
  }
})

test('BVA: each field accepts exactly its byte limit and rejects limit + 1 (ASCII)', () => {
  for (const [field, limit] of Object.entries(LIMIT_BYTES)) {
    assert.equal(askInput({ question: QUESTION, [field]: ofBytes(limit) }), true, field + ' at ' + limit)
    assert.equal(askInput({ question: QUESTION, [field]: ofBytes(limit - 1) }), true, field + ' at ' + (limit - 1))
    assert.equal(askInput({ question: QUESTION, [field]: ofBytes(limit + 1) }), false, field + ' at ' + (limit + 1))
  }
})

test('BVA: limits count UTF-8 bytes, not characters (3-byte and 4-byte characters)', () => {
  for (const [field, limit] of Object.entries(LIMIT_BYTES)) {
    for (const [unit, bytes] of [[EURO, EURO_BYTES], [EMOJI, EMOJI_BYTES]]) {
      const atLimit = ofBytes(limit, unit, bytes)
      assert.equal(askInput({ question: QUESTION, [field]: atLimit }), true, field + ' multibyte at ' + limit)
      assert.equal(askInput({ question: QUESTION, [field]: atLimit + ASCII }), false, field + ' multibyte at ' + (limit + 1))
    }
    // Fewer characters than the limit, but more bytes.
    const overByChars = EURO.repeat(Math.floor(limit / EURO_BYTES) + 1)
    assert.ok(overByChars.length < limit && utf8(overByChars) > limit)
    assert.equal(askInput({ question: QUESTION, [field]: overByChars }), false, field + ' over by bytes only')
  }
})

test('EP: modelOf trims provider and model and keeps a non-empty trimmed reasoningEffort', () => {
  assert.deepEqual(modelOf({ provider: PROVIDER, model: MODEL }), { provider: PROVIDER, model: MODEL })
  assert.deepEqual(modelOf({ provider: PAD + PROVIDER + PAD, model: PAD + MODEL + PAD }), { provider: PROVIDER, model: MODEL })
  assert.deepEqual(modelOf({ provider: PROVIDER, model: MODEL, reasoningEffort: PAD + EFFORT + PAD }), { provider: PROVIDER, model: MODEL, reasoningEffort: EFFORT })
})

test('BVA: modelOf omits an empty or whitespace-only reasoningEffort (no key at all)', () => {
  for (const blank of ['', PAD]) {
    const route = modelOf({ provider: PROVIDER, model: MODEL, reasoningEffort: blank })
    assert.deepEqual(route, { provider: PROVIDER, model: MODEL })
    assert.equal(Object.hasOwn(route, 'reasoningEffort'), false)
  }
})

test('EP invalid: modelOf is undefined for unset, incomplete, blank or non-string routes', () => {
  for (const value of [
    undefined, null, {}, PROVIDER + '/' + MODEL, [PROVIDER, MODEL],
    { provider: PROVIDER }, { model: MODEL },
    { provider: '', model: MODEL }, { provider: PROVIDER, model: PAD },
    { provider: 1, model: MODEL }, { provider: PROVIDER, model: {} },
  ]) assert.equal(modelOf(value), undefined, JSON.stringify(value))
})

// "non-string fields -> undefined" read as applying to reasoningEffort too (kept apart: the clause is the only source).
test('EP invalid: modelOf is undefined for a non-string reasoningEffort', () => {
  assert.equal(modelOf({ provider: PROVIDER, model: MODEL, reasoningEffort: 1 }), undefined)
})

test('EP: promptOf holds the instruction, then the question, then the evidence', () => {
  const prompt = promptOf({ question: QUESTION, evidence: EVIDENCE })
  assert.equal(typeof prompt, 'string')
  const at = [PROMPT.instruction, QUESTION, EVIDENCE].map((part) => prompt.indexOf(part))
  assert.ok(at.every((i) => i >= 0), 'every part is present')
  assert.ok(at[0] < at[1] && at[1] < at[2], 'in order: ' + at)
})

test('EP: promptOf without evidence holds the instruction then the question and no evidence', () => {
  const prompt = promptOf({ question: QUESTION })
  assert.ok(prompt.indexOf(PROMPT.instruction) >= 0)
  assert.ok(prompt.indexOf(QUESTION) > prompt.indexOf(PROMPT.instruction))
  assert.equal(prompt.includes(EVIDENCE), false)
  assert.ok(prompt.length < promptOf({ question: QUESTION, evidence: EVIDENCE }).length)
})
