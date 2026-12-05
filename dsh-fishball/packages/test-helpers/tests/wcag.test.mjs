/**
 * fishball-test-helpers ./wcag: WCAG 2.x arithmetic, no browser.
 * Techniques: BVA for the contrast ratio at its ends (1:1, 21:1) and either side of the AA
 * thresholds (#767676 / #777777 on white around 4.5; #949494 / #959595 around 3), EP for the colour
 * syntaxes and alpha compositing.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { WCAG, backdrop, contrast, luminance, meets, over, parseColour, shown } from '../wcag.mjs'

const C = Object.freeze({ white: '#ffffff', black: '#000000', aaPass: '#767676', aaFail: '#777777', shapePass: '#949494', shapeFail: '#959595' })

const RATIO_ROWS = Object.freeze([
  { row: 1, a: C.white, b: C.white, shown: '1.00', text: false, shape: false, why: 'same colour: the minimum 1' },
  { row: 2, a: C.black, b: C.white, shown: '21.00', text: true, shape: true, why: 'black on white: the maximum 21' },
  { row: 3, a: C.aaPass, b: C.white, shown: '4.54', text: true, shape: true, why: 'just above 4.5' },
  { row: 4, a: C.aaFail, b: C.white, shown: '4.48', text: false, shape: true, why: 'just below 4.5' },
  { row: 5, a: C.shapePass, b: C.white, shown: '3.03', text: false, shape: true, why: 'just above 3' },
  // 2.998: reported as 3.00, still below 3 — the minimum is compared unrounded, as WCAG compares it.
  { row: 6, a: C.shapeFail, b: C.white, shown: '3.00', text: false, shape: false, why: 'just below 3 (shown 3.00)' },
])
test('HLP-WCAG-BVA-01 contrast spans 1–21 and compares both AA thresholds before rounding', () => {
  for (const r of RATIO_ROWS) {
    const ratio = contrast(r.a, r.b)
    assert.equal(shown(ratio), r.shown, r.why)
    assert.equal(meets(ratio, WCAG.text), r.text)
    assert.equal(meets(ratio, WCAG.shape), r.shape)
  }
  assert.equal(contrast(C.white, C.aaFail), contrast(C.aaFail, C.white), 'symmetric')
})

const SYNTAX_ROWS = Object.freeze([
  ['rgb(255, 0, 0)', { r: 1, g: 0, b: 0, a: 1 }],
  ['rgba(0, 0, 255, 0.5)', { r: 0, g: 0, b: 1, a: 0.5 }],
  ['rgb(0 255 0 / 25%)', { r: 0, g: 1, b: 0, a: 0.25 }],
  ['color(srgb 1 0.5 0 / 0.4)', { r: 1, g: 0.5, b: 0, a: 0.4 }],
  ['#f00', { r: 1, g: 0, b: 0, a: 1 }],
  ['#00ff0080', { r: 0, g: 1, b: 0, a: 128 / 255 }],
])
const REFUSED_SYNTAX = Object.freeze(['red', 'hsl(0 100% 50%)', 'transparent', ''])
test('HLP-WCAG-EP-01 parses CSS rgb/rgba, srgb and hex including alpha; any other colour syntax is refused, not guessed', () => {
  for (const [text, colour] of SYNTAX_ROWS) assert.deepEqual(parseColour(text), colour, text)
  for (const text of REFUSED_SYNTAX) assert.throws(() => parseColour(text), /not a colour/, text)
})

test('HLP-WCAG-EP-03 compositing: half black over white is mid grey; a stack paints from its innermost opaque layer; no opaque layer throws', () => {
  const half = over(parseColour('rgba(0, 0, 0, 0.5)'), parseColour(C.white))
  assert.deepEqual(half, { r: 0.5, g: 0.5, b: 0.5, a: 1 })
  assert.deepEqual(over(parseColour(C.black), parseColour(C.white), 0), parseColour(C.white), 'opacity 0 leaves the bottom')
  assert.deepEqual(backdrop(['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0.5)', 'rgb(255, 255, 255)', 'rgb(0, 0, 0)']), half)
  assert.throws(() => backdrop(['rgba(0, 0, 0, 0)']), /no opaque background/)
  assert.equal(luminance(parseColour(C.white)), 1)
  assert.equal(luminance(parseColour(C.black)), 0)
})
