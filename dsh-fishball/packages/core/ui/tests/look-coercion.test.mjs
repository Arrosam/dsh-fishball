/**
 * LOOK-COERCION rows: the shared look modules take nothing by coercion (the connected-look review, finding 3). A value that only
 * turns into a known name when read as a text (a list of one, an object with a toString, a boxed string) is not that name:
 * src/drawn-icon.js refuses the drawing, src/main-appearance.js reads no colour (or icon) and falls back to the default. The
 * regions are copied into every client and into core (root tests/*-region.test.mjs), so these rows hold for each copy.
 *
 * Techniques: EP (each kind of value that coerces to a valid name, and other non-strings; each has its plain string as control).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { drawnIconOf } from '../src/drawn-icon.js'
import { appearanceChoiceOf, appearanceHexOf, appearanceLookOf } from '../src/main-appearance.js'

/** Values that read as `text` when coerced. */
const COERCED = Object.freeze([
  ['a list of one', (text) => [text]],
  ['a nested list', (text) => [[text]]],
  ['an object with a toString', (text) => ({ toString: () => text })],
  ['a boxed string', (text) => Object(text)],
])
const NOT_TEXT = Object.freeze([['undefined', undefined], ['null', null], ['a number', 7], ['true', true], ['an empty list', []], ['an object', {}]])
/** [label, value] of every non-string standing in for `text`. */
const nonStrings = (text) => [...COERCED.map(([label, of]) => [label, of(text)]), ...NOT_TEXT]

const SHAPE = Object.freeze({ tag: 'circle', attrs: Object.freeze({ cx: '12', cy: '12', r: '8', fill: 'none', stroke: 'currentColor' }) })
const drawing = (shape = {}) => ({ drawnIcon: { viewBox: [0, 0, 24, 24], shapes: [{ ...SHAPE, ...shape }] }, iconColor: 'mint', iconRevision: 1 })
const COLOR = Object.freeze({ default: 'magenta', texts: Object.freeze([['blue', '#3974ed'], ['#0af', '#00aaff']]) })
const chosen = (icon, color) => appearanceChoiceOf({ appearance: { icon, color } }, null)

caseTest('LOOK-COERCION-EP-01', 'shape', 'drawnIconOf: a shape whose tag, or an attribute value, is no string → null (the same shape with strings is drawn)', () => {
  assert.notEqual(drawnIconOf(drawing()), null, 'control')
  for (const [label, tag] of nonStrings(SHAPE.tag)) assert.equal(drawnIconOf(drawing({ tag })), null, 'tag ' + label)
  for (const [name, text] of [['r', '8'], ['fill', 'none']]) {
    for (const [label, value] of nonStrings(text)) assert.equal(drawnIconOf(drawing({ attrs: { ...SHAPE.attrs, [name]: value } })), null, name + ' ' + label)
  }
})

caseTest('LOOK-COERCION-EP-02', 'drawing colour', 'drawnIconOf: an iconColor that is no string is no colour (the drawing stays)', () => {
  assert.equal(drawnIconOf(drawing()).color, 'mint', 'control')
  for (const [label, value] of nonStrings('mint')) assert.equal(drawnIconOf({ ...drawing(), iconColor: value })?.color, null, label)
})

for (const [text, hex] of COLOR.texts) {
  caseTest('LOOK-COERCION-EP-03', 'colour ' + text, 'a colour that only reads as ' + text + ' is none: appearanceHexOf null, appearanceChoiceOf magenta, appearanceLookOf the look of magenta', () => {
    assert.equal(appearanceHexOf(text), hex, 'control')
    assert.equal(chosen('rocket', text).color, text, 'control')
    assert.equal(appearanceLookOf({ icon: 'rocket', color: text }, null).accent, hex, 'control')
    const fallback = appearanceLookOf({ icon: 'rocket', color: COLOR.default }, null)
    for (const [label, value] of nonStrings(text)) {
      assert.equal(appearanceHexOf(value), null, 'appearanceHexOf, ' + label)
      assert.deepEqual(chosen('rocket', value), { icon: 'rocket', color: COLOR.default }, 'appearanceChoiceOf, ' + label)
      assert.deepEqual(appearanceLookOf({ icon: 'rocket', color: value }, null), fallback, 'appearanceLookOf, ' + label)
    }
  })
}

caseTest('LOOK-COERCION-EP-04', 'icon', 'an icon that only reads as rocket or drawing is none: appearanceChoiceOf and appearanceLookOf fishball', () => {
  assert.equal(chosen('rocket', 'blue').icon, 'rocket', 'control')
  for (const text of ['rocket', 'drawing']) for (const [label, value] of nonStrings(text)) {
    assert.equal(chosen(value, 'blue').icon, 'fishball', 'appearanceChoiceOf, ' + text + ', ' + label)
    assert.equal(appearanceLookOf({ icon: value, color: 'blue' }, null).icon, 'fishball', 'appearanceLookOf, ' + text + ', ' + label)
  }
})
