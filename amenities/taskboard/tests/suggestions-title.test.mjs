// Empty-board next steps, which titles count (the lead's review requirement R4, 2026-12-22): one visible character at least
// and no bidi control; scripts and emoji that need joiners are kept. Equivalence classes on a mocked clock; characters are
// written as escapes because most of them cannot be seen.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { inputs } from './system/cases.mjs'
import { SUG } from './suggestions/names.mjs'
import { pickOwn, unitFor } from './suggestions/unit.mjs'

const { phase: PHASE } = SUG
const answerOf = (...titles) => JSON.stringify({ suggestions: titles.map(pickOwn) })
const hex = (code) => 'U+' + code.toString(16).toUpperCase().padStart(4, '0')
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

/** Characters that show nothing by themselves. */
const INVISIBLE = Object.freeze([
  0x200b, 0x200d, 0x2060, 0xfeff, 0x00ad, 0x034f, 0x115f, 0x3164, 0xffa0, 0x2800, 0xfe00, 0xfe0e, 0xfe0f, 0xe0100, 0x0301, 0x0338, 0x20e3, 0x064e, 0x3099,
])
const BIDI = Object.freeze([0x061c, 0x200e, 0x200f, ...range(0x202a, 0x202e), ...range(0x2066, 0x2069)])
const VISIBLE = Object.freeze([
  ['a family emoji', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'],
  ['a heart with a variation selector', '\u2764\uFE0F'],
  ['a keycap', '1\uFE0F\u20E3'],
  ['a flag', '\u{1F1F3}\u{1F1FF}'],
  ['Persian with a non-joiner', '\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645'],
  ['Chinese', '\u68C0\u67E5\u7ED3\u679C'],
  ['one Chinese character', '\u67E5'],
  ['Arabic', '\u0631\u0627\u062C\u0639 \u0627\u0644\u0646\u062A\u064A\u062C\u0629'],
  ['Hebrew with points', '\u05E9\u05C1\u05B8\u05DC\u05D5\u05B9\u05DD'],
  ['a letter with a combining mark', 'e\u0301'],
  ['Hangul', '\uD655\uC778'],
])

caseTest('TBNS-EP-11', 'invisible titles', 'R4: a title of only ' + INVISIBLE.map(hex).join(', ') + ' (alone, repeated, with spaces, or all together) is dropped and the items around it are kept; alone in the answer it reads none', async (t) => {
  const u = await unitFor(t)
  const chars = INVISIBLE.map((code) => [hex(code), String.fromCodePoint(code)])
  await inputs([...chars, ['all together', chars.map(([, c]) => c).join('')]], async (_label, c) => {
    for (const title of [c, c + c, c + ' ' + c]) assert.deepEqual(await u.answered(answerOf(title, 'fbtest a', title + title, 'fbtest b')), [PHASE.ready, ['fbtest a', 'fbtest b']], JSON.stringify(title))
    assert.deepEqual(await u.answered(answerOf(c)), [PHASE.none, []])
  })
})
caseTest('TBNS-EP-12', 'bidi controls', 'R4: a readable title with ' + BIDI.map(hex).join(', ') + ' at its start, inside or at its end is dropped, and the item beside it kept', async (t) => {
  const u = await unitFor(t)
  await inputs(BIDI.map((code) => [hex(code), String.fromCodePoint(code)]), async (_label, c) => {
    for (const title of [c + 'fbtest x', 'fbtest' + c + 'x', 'fbtest x' + c]) assert.deepEqual(await u.answered(answerOf(title, 'fbtest a')), [PHASE.ready, ['fbtest a']], JSON.stringify(title))
  })
})
caseTest('TBNS-EP-13', 'visible titles', 'R4: ' + VISIBLE.map(([l]) => l).join(', ') + ' are kept exactly as written, beside a dropped item too', async (t) => {
  const u = await unitFor(t)
  await inputs(VISIBLE, async (_label, title) => assert.deepEqual(await u.answered(answerOf('\u200B', title, 'fbtest a')), [PHASE.ready, [title, 'fbtest a']]))
})
