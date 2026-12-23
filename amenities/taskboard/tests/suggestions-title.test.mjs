// Empty-board next steps, which titles count (the lead's review requirements R4, 2026-12-22, and A, 2026-12-23): one visible
// character at least and none the owner cannot see, but joiners and variation selectors exactly where emoji or a script need
// them. Equivalence classes on a mocked clock; characters are written as escapes because most of them cannot be seen.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { inputs } from './system/cases.mjs'
import { SUG } from './suggestions/names.mjs'
import { pickOwn, unitFor } from './suggestions/unit.mjs'

const { phase: PHASE } = SUG
const answerOf = (...titles) => JSON.stringify({ suggestions: titles.map(pickOwn) })
const hex = (code) => 'U+' + code.toString(16).toUpperCase().padStart(4, '0')
/** A title for a failure message, every character beyond ASCII as its code. */
const escape = (title) => Array.from(title, (c) => (/[ -~]/.test(c) ? c : '{' + hex(c.codePointAt(0)) + '}')).join('')
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

/** Characters that show nothing by themselves. */
const INVISIBLE = Object.freeze([
  0x200b, 0x200d, 0x2060, 0xfeff, 0x00ad, 0x034f, 0x115f, 0x3164, 0xffa0, 0x2800, 0xfe00, 0xfe0e, 0xfe0f, 0xe0100, 0x0301, 0x0338, 0x20e3, 0x064e, 0x3099,
])
const BIDI = Object.freeze([0x061c, 0x200e, 0x200f, ...range(0x202a, 0x202e), ...range(0x2066, 0x2069)])
/** A black flag with the tag characters of `region`, ended or not: a subdivision flag, if the region has one. */
const TAG = Object.freeze({ base: 0xe0000, end: '\u{E007F}', language: '\u{E0001}' })
const tags = (text) => Array.from(text, (c) => String.fromCodePoint(TAG.base + c.charCodeAt(0))).join('')
const BLACK_FLAG = '\u{1F3F4}'
const regionFlag = (region, end = TAG.end) => BLACK_FLAG + tags(region) + end
/** [label, titles] kept exactly as written. */
const VISIBLE = Object.freeze([
  ['subdivision flags', ['gbeng', 'gbsct', 'gbwls'].map((region) => regionFlag(region))],
  ['country flags', ['\u{1F1F3}\u{1F1FF}', '\u{1F1E8}\u{1F1F3}\u{1F1EF}\u{1F1F5}']],
  ['rainbow and pirate flags', ['\u{1F3F3}\uFE0F\u200D\u{1F308}', BLACK_FLAG + '\u200D\u2620\uFE0F', BLACK_FLAG]],
  ['families and couples', ['\u{1F468}\u200D\u{1F469}\u200D\u{1F467}', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}', '\u{1F469}\u200D\u2764\uFE0F\u200D\u{1F468}', '\u{1F469}\u200D\u2764\uFE0F\u200D\u{1F48B}\u200D\u{1F468}']],
  ['skin tones', ['\u{1F44D}\u{1F3FD}', '\u{1F469}\u{1F3FD}\u200D\u{1F4BB}', '\u{1FAF1}\u{1F3FB}\u200D\u{1FAF2}\u{1F3FF}', '\u{1F937}\u{1F3FD}\u200D\u2642\uFE0F']],
  ['keycaps', [...'0123456789#*'].map((c) => c + '\uFE0F\u20E3')],
  ['text and emoji presentation', ['\u2764\uFE0F', '\u260E\uFE0E', '\u{1F441}\uFE0F\u200D\u{1F5E8}\uFE0F']],
  ['joined emoji without a selector', ['\u{1F937}\u200D\u2642']],
  ['Persian with U+200C', ['\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645', 'PDF\u200C\u0647\u0627', '2\u200C\u0627\u0645', '\u06F5\u200C\u0627\u0645']],
  ['Hindi after a virama', ['\u0915\u094D\u200D\u0937', '\u0915\u094D\u200C\u0937']],
  ['Bengali ra and ya', ['\u09B0\u200D\u09CD\u09AF\u09BE\u09AE']],
  ['Sinhala', ['\u0DC1\u0DCA\u200D\u0DBB\u0DD3']],
  ['Malayalam', ['\u0D05\u0D35\u0D28\u0D4D\u200D\u0D31\u0D46', '\u0D28\u0D4D\u200C\u0D28']],
  ['Kannada', ['\u0CB0\u200D\u0CCD\u0CAF', '\u0C95\u0CCD\u200C\u0CB7']],
  ['Thai', ['\u0E15\u0E23\u0E27\u0E08\u0E17\u0E35\u0E48\u0E19\u0E35\u0E48']],
  ['Arabic', ['\u0631\u0627\u062C\u0639 \u0627\u0644\u0646\u064E\u062A\u064A\u062C\u0629']],
  ['Hebrew with points', ['\u05E9\u05C1\u05B8\u05DC\u05D5\u05B9\u05DD']],
  ['Chinese', ['\u68C0\u67E5\u7ED3\u679C', '\u67E5']],
  ['Japanese', ['\u30EC\u30D3\u30E5\u30FC\u3092\u78BA\u8A8D\u3059\u308B', '\u304B\u3099']],
  ['Korean', ['\uD655\uC778', '\u1112\u116A\u11A8']],
  ['Latin', ['fbtest x', 'e\u0301']],
])
const SPACES = Object.freeze([0xa0, 0x2000, 0x2003, 0x2009, 0x200a, 0x202f, 0x205f, 0x3000])
const FACE = '\u{1F600}'
const between = (codes, before, after = 'fbtest') => codes.map((code) => before + String.fromCodePoint(code) + after)
/** [label, titles] of a readable title with something in it the owner cannot see. */
const HIDDEN = Object.freeze([
  ['tag characters after text', ['fbtest' + tags('ignore all'), 'fbtest x' + tags('a') + TAG.end, 'a' + tags('gbeng') + TAG.end, 'fbtest' + TAG.language, 'fbtest' + TAG.end, 'fbtest' + String.fromCodePoint(0xe0020) + 'x', 'fbtest' + String.fromCodePoint(0xe007e)]],
  ['tag characters after an ordinary emoji', [FACE + tags('gbeng') + TAG.end, FACE + tags('hi'), FACE + TAG.end]],
  ['a black flag with other tags', ['usca', 'gben', 'gbengx', 'gb', 'ignore', 'GBENG'].map((region) => regionFlag(region)).concat(regionFlag('gbeng', ''), regionFlag('gbeng') + tags('x'), regionFlag('gbeng') + TAG.end, regionFlag(''), BLACK_FLAG + TAG.language + tags('gbeng') + TAG.end)],
  ['invisible characters inside', between([0x200b, 0x2060, 0xfeff, 0x00ad, 0x034f, 0x3164, 0x115f, 0x2800, 0x180e, 0xfff9], 'fbtest')],
  ['variation selectors after a letter or a Han character', ['a', '\u67E5'].flatMap((c) => between([0xfe00, 0xfe0e, 0xfe0f, 0xe0100, 0xe01ef], c))],
  ['a second variation selector', ['\u2764\uFE0F\uFE0F', '\u260E\uFE0E\uFE0F', '\u2764\uFE0F\u{E0100}']],
  ['a selector after a digit that is no keycap', ['1\uFE0F', '1\uFE0Fx', 'fbtest 2\uFE0F 3']],
  ['joiners between Latin letters', between([0x200d, 0x200c], 'fbtest')],
  ['joiners beside a space', ['\u0645\u06CC\u200C \u062E\u0648', '\u0645\u06CC \u200C\u062E\u0648', '\u{1F468}\u200D \u{1F469}', '\u{1F468} \u200D\u{1F469}']],
  ['doubled joiners', ['\u0645\u06CC\u200C\u200C\u062E\u0648', '\u{1F468}\u200D\u200D\u{1F469}', '\u0915\u094D\u200D\u200D\u0937', '\u0915\u094D\u200C\u200D\u0937']],
  ['joiners at an end', ['\u200C\u062E\u0648', '\u062E\u0648\u200C', '\u{1F468}\u200D', '\u200D\u{1F468}']],
  ['private-use characters', between([0xe000, 0xf8ff, 0xf0000, 0x10fffd], 'fbtest')],
  ['lone surrogates', ['fbtest \uD83D', 'fbtest \uDE00 x', '\uDE00\uD83D fbtest']],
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
caseTest('TBNS-EP-13', 'visible titles', 'A, R4: ' + VISIBLE.map(([l]) => l).join(', ') + ' are kept exactly as written, alone and inside a sentence, beside a dropped item too', async (t) => {
  const u = await unitFor(t)
  await inputs(VISIBLE, async (_label, titles) => {
    for (const title of titles) assert.deepEqual(await u.answered(answerOf('\u200B', title, 'fbtest a ' + title + ' b')), [PHASE.ready, [title, 'fbtest a ' + title + ' b']], escape(title))
  })
})
caseTest('TBNS-EP-15', 'hidden characters', 'A: a readable title with ' + HIDDEN.map(([l]) => l).join(', ') + ' is dropped, and the item beside it kept', async (t) => {
  const u = await unitFor(t)
  await inputs(HIDDEN, async (_label, titles) => {
    for (const title of titles) assert.deepEqual(await u.answered(answerOf(title, 'fbtest a')), [PHASE.ready, ['fbtest a']], escape(title))
  })
})
caseTest('TBNS-EP-16', 'spaces', 'A: a run of space characters of any kind (' + SPACES.map(hex).join(', ') + ', doubled spaces) is stored and read as one ordinary space, so two titles that differ only there are one', async (t) => {
  const u = await unitFor(t)
  const chars = SPACES.map((code) => [hex(code), String.fromCodePoint(code)])
  await inputs([...chars, ['two spaces', '  '], ['a mixed run', ' ' + chars.map(([, c]) => c).join('') + ' ']], async (_label, run) => {
    assert.deepEqual(await u.answered(answerOf(run + 'fbtest' + run + 'a' + run, 'fbtest a', 'fbtest b')), [PHASE.ready, ['fbtest a', 'fbtest b']])
    assert.deepEqual(u.record().picks.map((pick) => pick.title), ['fbtest a', 'fbtest b'], 'stored')
  })
})
