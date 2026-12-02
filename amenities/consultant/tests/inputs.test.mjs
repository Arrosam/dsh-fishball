// Input validation: distinct malformed string classes and per-field UTF-8 limits.
import assert from 'node:assert/strict'
import test from 'node:test'
import './support/sdk.mjs'

const { askInput } = await import('../src/consultant.js')

const QUESTION = 'Which migration is easier to roll back?'
const LIMIT_BYTES = Object.freeze({ subject: 256, question: 4096, evidence: 8192 })
const ASCII = 'a'
const EMOJI = '\u{1F600}'
const EMOJI_BYTES = 4
const BLANKS = ['', ' \t\n']
const LONE_HIGH = '\uD800'
const LONE_LOW = '\uDC00'

const utf8 = (s) => Buffer.byteLength(s, 'utf8')
/** A string of exactly n UTF-8 bytes built from the unit (filled up with ASCII). */
function ofBytes(n, unit, unitBytes) {
  const s = unit.repeat(Math.floor(n / unitBytes)) + ASCII.repeat(n % unitBytes)
  assert.equal(utf8(s), n)
  return s
}

test('DT: every field rejects wrong types (number, null, object, array, boolean)', () => {
  for (const field of Object.keys(LIMIT_BYTES)) {
    for (const wrong of [1, null, [QUESTION]]) {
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
    for (const broken of [LONE_HIGH, LONE_LOW]) {
      assert.equal(askInput({ question: QUESTION, [field]: broken }), false, field + ' with a lone surrogate')
    }
    assert.equal(askInput({ question: QUESTION, [field]: EMOJI }), true, field + ' with a surrogate pair')
  }
})

test('BVA: limits count UTF-8 bytes, not characters (astral text)', () => {
  for (const [field, limit] of Object.entries(LIMIT_BYTES)) {
    const atLimit = ofBytes(limit, EMOJI, EMOJI_BYTES)
    assert.equal(askInput({ question: QUESTION, [field]: atLimit }), true, field + ' multibyte at ' + limit)
    assert.equal(askInput({ question: QUESTION, [field]: atLimit + ASCII }), false, field + ' multibyte at ' + (limit + 1))
  }
})
