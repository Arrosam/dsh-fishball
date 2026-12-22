/**
 * MA-MODEL rows: fishball-ui's shared model module src/main-appearance.js (its region is copied into the brand chunk,
 * fishball-page and core's settings chunk). Black-box from the lead's requirements (2026-12-21); the module's code is
 * not read. Drawn candidates are built with src/drawn-icon.js's drawnIconOf, as the clients feed it.
 * Techniques: EP (each preset icon / colour, custom hex, invalid tokens of each kind), BVA (hex: 3 / 6 digits vs
 * 0, 1, 2, 4, 5, 7, 8; '#' and surrounding spaces; the hex alphabet's edges 0/9/a/f/g), DT (stored icon, valid / unsaved of each kind × candidate;
 * stored colour × candidate colour × brandStyle; look: colour kind × tile source), exact values (colour mixing).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { drawnIconOf } from '../../src/drawn-icon.js'
import { MAIN_APPEARANCE, appearanceChoiceOf, appearanceLookOf, isAppearanceHex } from '../../src/main-appearance.js'
import { COLORS, COLOR_KEYS, CUSTOM, DEEPSEEK_HEX, DRAWING, FIELD, ICONS, PALETTE, SCHEMES, accentOf, assertHex, stored, tileOf } from './constants.mjs'
import { ICON } from '../project-icon/constants.mjs'

const show = (v) => JSON.stringify(v)
/** A normalised drawn candidate (drawnIconOf's output) with the given drawing colour (mint|blue|amber|violet|null). */
const drawnOf = (color, revision = 1) => { const value = color ? ICON.colored(color, revision) : ICON.glyph(revision); const out = drawnIconOf(value); assert.ok(out, 'fixture refused'); return out }

const VALID_HEX = Object.freeze(['#0af', '#0AF', '#aBc', '#000', '#fff', '#0891B2', '#0891b2', '#000000', '#FFFFFF', '#09afAF'])
/** Stored values that hold no valid icon: each reads as never saved. */
const UNSAVED_ICONS = Object.freeze([
  ['missing', {}], ['only a colour stored', { [FIELD]: { color: 'blue' } }],
  ['invalid (preset, other case)', stored('Rocket', 'blue')], ['invalid (drawing, other case)', stored('Drawing', 'blue')],
  ['invalid (custom)', stored(CUSTOM, 'blue')], ['invalid (whale)', stored('whale', 'blue')], ['invalid (empty)', stored('', 'blue')],
  ['invalid (null)', stored(null, 'blue')], ['invalid (number)', stored(7, 'blue')],
  ['appearance a string', { [FIELD]: DRAWING }], ['appearance null', { [FIELD]: null }],
  ['settings undefined', undefined], ['settings null', null],
])
const INVALID_HEX = Object.freeze([
  [' #0af', 'leading space'], ['#0af ', 'trailing space'], ['0af', 'no #'], ['', 'empty'], ['#', '# alone'], ['#0', '1 digit'],
  ['#0a', '2 digits'], ['#0aff', '4 digits'], ['#0afff', '5 digits'], ['#0aff00f', '7 digits'], ['#0aff00ff', '8 digits (alpha)'],
  ['#ggg', 'non-hex 3'], ['#00000g', 'non-hex 6'], ['##0af', 'two #'], ['#0af\n', 'trailing newline'], ['0891B2', 'no # 6'],
  ['\uff030af', 'full-width #'], ['#0 af', 'inner space'],
])

export function registerModelCases() {
  // ================================================================ constants
  caseTest('MA-MODEL-EP-01', 'constants', 'MAIN_APPEARANCE: setting appearance, the 8 icons in order, drawing, the 8 colours in order with their hex values, custom', () => {
    assert.equal(MAIN_APPEARANCE.setting, FIELD)
    assert.deepEqual([...MAIN_APPEARANCE.icons], ICONS)
    assert.equal(MAIN_APPEARANCE.drawing, DRAWING)
    assert.deepEqual(Object.keys(MAIN_APPEARANCE.colors), COLOR_KEYS, 'colour keys and order')
    for (const key of COLOR_KEYS) assert.equal(String(MAIN_APPEARANCE.colors[key]).toLowerCase(), COLORS[key].toLowerCase(), key)
    assert.equal(MAIN_APPEARANCE.custom, CUSTOM)
    assert.equal(MAIN_APPEARANCE.icons.some((k) => /whale|deepseek|logo/i.test(k)), false, 'a company mark among the icons')
  })

  // ================================================================ isAppearanceHex (BVA / EP)
  caseTest('MA-MODEL-BVA-01', 'hex valid', 'a leading # plus exactly 3 or 6 hex digits, either case, is valid: ' + show(VALID_HEX), () => {
    for (const text of VALID_HEX) assert.equal(isAppearanceHex(text), true, show(text))
  })
  for (const [text, label] of INVALID_HEX) {
    caseTest('MA-MODEL-BVA-02', label, show(text) + ' (' + label + ') is not a hex colour (raw text, no trimming)', () => assert.equal(isAppearanceHex(text), false))
  }
  caseTest('MA-MODEL-EP-02', 'hex not text', 'undefined, null, a number and a preset key are not hex colours', () => {
    for (const value of [undefined, null, 123, 0xabc, 'magenta', CUSTOM]) assert.equal(isAppearanceHex(value), false, show(value))
  })

  // ================================================================ appearanceChoiceOf: the icon (DT)
  const ICON_ROWS = [
    ...ICONS.map((icon) => ['preset ' + icon + ', no drawing', stored(icon, 'blue'), null, icon]),
    ['preset rocket, a drawing', stored('rocket', 'blue'), 'mint', 'rocket'],
    // A saved drawing stays the choice while there is no drawing (2026-12-22); only the look falls back (DT-07, ST-02).
    ['drawing, a drawing', stored(DRAWING, 'blue'), 'mint', DRAWING],
    ['drawing, a drawing without colour', stored(DRAWING, 'blue'), null, DRAWING],
    ['drawing, no drawing', stored(DRAWING, 'blue'), undefined, DRAWING],
    ['drawing without a colour, no drawing', { [FIELD]: { icon: DRAWING } }, undefined, DRAWING],
    // Nothing valid stored: the look from before the setting, by the drawing alone.
    ...UNSAVED_ICONS.flatMap(([label, settings]) => [
      [label + ', a drawing', settings, 'mint', DRAWING],
      [label + ', no drawing', settings, undefined, 'fishball'],
    ]),
  ]
  for (const [label, settings, drawing, icon] of ICON_ROWS) {
    caseTest('MA-MODEL-DT-01', label, 'stored icon × candidate: ' + label + ' → icon ' + icon, () => {
      const drawn = drawing === undefined ? null : drawnOf(drawing)
      assert.equal(appearanceChoiceOf(settings, drawn).icon, icon)
    })
  }

  // ================================================================ appearanceChoiceOf: the colour (DT)
  const COLOR_ROWS = [
    ...COLOR_KEYS.map((color) => ['preset ' + color + ', a mint drawing, brandStyle deepseek', stored('rocket', color, { brandStyle: 'deepseek' }), 'mint', color]),
    ['hex #0af kept as typed', stored('rocket', '#0af'), 'mint', '#0af'],
    ['hex #0891B2 kept as typed (case)', stored('rocket', '#0891B2'), null, '#0891B2'],
    ['hex #0AF kept as typed (case)', stored('rocket', '#0AF'), null, '#0AF'],
    ['missing, a mint drawing', {}, 'mint', 'mint'],
    ['missing, a violet drawing, brandStyle deepseek', { brandStyle: 'deepseek' }, 'violet', 'violet'],
    ['missing, a drawing without colour, brandStyle deepseek', { brandStyle: 'deepseek' }, null, DEEPSEEK_HEX],
    ['missing, no drawing, brandStyle deepseek', { brandStyle: 'deepseek' }, undefined, DEEPSEEK_HEX],
    ['missing, no drawing, brandStyle DeepSeek (other case)', { brandStyle: 'DeepSeek' }, undefined, 'magenta'],
    ['missing, no drawing, brandStyle fishball', { brandStyle: 'fishball' }, undefined, 'magenta'],
    ['missing, no drawing', {}, undefined, 'magenta'],
    ['missing, a drawing without colour', {}, null, 'magenta'],
    ['invalid hex " #0af", an amber drawing', stored('rocket', ' #0af'), 'amber', 'amber'],
    ['invalid hex #0aff, no drawing', stored('rocket', '#0aff'), undefined, 'magenta'],
    ['invalid key Magenta (other case), no drawing, deepseek', stored('rocket', 'Magenta', { brandStyle: 'deepseek' }), undefined, DEEPSEEK_HEX],
    ['invalid key custom, no drawing', stored('rocket', CUSTOM), undefined, 'magenta'],
    ['invalid null, a blue drawing', stored('rocket', null), 'blue', 'blue'],
    ['settings undefined, an amber drawing', undefined, 'amber', 'amber'],
    ['settings null, no drawing', null, undefined, 'magenta'],
  ]
  for (const [label, settings, drawing, color] of COLOR_ROWS) {
    caseTest('MA-MODEL-DT-02', label, 'stored colour × drawing colour × brandStyle: ' + label + ' → colour ' + show(color), () => {
      const drawn = drawing === undefined ? null : drawnOf(drawing)
      assert.equal(appearanceChoiceOf(settings, drawn).color, color)
    })
  }
  caseTest('MA-MODEL-DT-03', 'independent fields', 'an invalid icon does not reset a valid colour and an invalid colour does not reset a valid icon', () => {
    assert.deepEqual({ ...appearanceChoiceOf(stored('whale', 'coral'), null) }, { icon: 'fishball', color: 'coral' })
    assert.deepEqual({ ...appearanceChoiceOf(stored('book', 'red'), drawnOf('mint')) }, { icon: 'book', color: 'mint' })
    assert.deepEqual({ ...appearanceChoiceOf({ [FIELD]: { icon: 'flag' } }, null) }, { icon: 'flag', color: 'magenta' })
    assert.deepEqual({ ...appearanceChoiceOf({ [FIELD]: { color: '#0891B2' } }, drawnOf('violet')) }, { icon: DRAWING, color: '#0891B2' })
  })
  caseTest('MA-MODEL-EP-03', 'choice frozen', 'appearanceChoiceOf answers a frozen {icon, color} with exactly those keys', () => {
    for (const [settings, drawn] of [[undefined, null], [stored('rocket', '#0af'), drawnOf('mint')], [{}, drawnOf(null)]]) {
      const choice = appearanceChoiceOf(settings, drawn)
      assert.ok(Object.isFrozen(choice), 'not frozen')
      assert.deepEqual(Object.keys(choice).sort(), ['color', 'icon'])
    }
  })
  caseTest('MA-MODEL-EP-04', 'settings untouched', 'appearanceChoiceOf does not modify the settings value it reads', () => {
    const settings = stored('rocket', '#0AF', { brandStyle: 'deepseek' })
    const copy = structuredClone(settings)
    appearanceChoiceOf(settings, drawnOf('mint'))
    assert.deepEqual(settings, copy)
  })

  // ================================================================ appearanceLookOf
  const assertTiles = (look, color, why) => {
    const want = tileOf(color)
    for (const scheme of SCHEMES) for (const part of ['surface', 'ink']) assertHex(look[scheme]?.[part], want[scheme][part], why + ': ' + scheme + ' ' + part)
  }
  for (const color of COLOR_KEYS) {
    const source = Object.hasOwn(PALETTE, color) ? 'the drawn-icon palette pair' : 'the 16% / 40% mix'
    caseTest('MA-MODEL-DT-04', color, 'colour ' + color + ' → accent ' + accentOf(color) + ' (lowercase) and tiles from ' + source + ', light and dark', () => {
      const look = appearanceLookOf(Object.freeze({ icon: 'rocket', color }), null)
      assert.equal(look.accent, accentOf(color), 'accent')
      assertTiles(look, color, color)
    })
  }
  for (const [label, hex, accent] of [['3 digits upper', '#0AF', '#00aaff'], ['3 digits lower', '#0af', '#00aaff'], ['6 digits mixed', '#0891B2', '#0891b2'], ['legacy DeepSeek', DEEPSEEK_HEX, '#4d6bfe'], ['black', '#000', '#000000'], ['white', '#FFFFFF', '#ffffff']]) {
    caseTest('MA-MODEL-DT-05', label, 'custom ' + hex + ' → accent ' + accent + ' and tiles mixed from it (16% into paper, 40% into text)', () => {
      const look = appearanceLookOf(Object.freeze({ icon: 'chat', color: hex }), null)
      assert.equal(look.accent, accent)
      assertTiles(look, hex, hex)
    })
  }
  for (const key of Object.keys(PALETTE)) {
    caseTest('MA-MODEL-DT-06', 'custom equal to ' + key, 'a custom hex equal to ' + key + '\'s ' + COLORS[key] + ' is matched by key only: its tiles are the mix, not the palette pair', () => {
      const look = appearanceLookOf(Object.freeze({ icon: 'flag', color: COLORS[key] }), null)
      assert.equal(look.accent, accentOf(key))
      assertTiles(look, COLORS[key], 'custom ' + COLORS[key])
    })
  }
  caseTest('MA-MODEL-EXACT-01', 'mixed values', 'worked values: magenta light #fcd8e8 / #6f1744; #0AF light surface #d6f1ff, ink #11577e', () => {
    const magenta = appearanceLookOf(Object.freeze({ icon: 'fishball', color: 'magenta' }), null)
    assert.deepEqual([magenta.light.surface, magenta.light.ink], ['#fcd8e8', '#6f1744'])
    const custom = appearanceLookOf(Object.freeze({ icon: 'fishball', color: '#0AF' }), null)
    assert.deepEqual([custom.light.surface, custom.light.ink], ['#d6f1ff', '#11577e'])
  })
  const ICON_LOOK = [
    ...ICONS.map((icon) => [icon + ', no drawing', icon, undefined, icon]),
    ['rocket, a drawing', 'rocket', 'mint', 'rocket'],
    ['drawing, a drawing', DRAWING, 'mint', DRAWING],
    ['drawing, no drawing', DRAWING, undefined, 'fishball'],
  ]
  for (const [label, icon, drawing, shown] of ICON_LOOK) {
    caseTest('MA-MODEL-DT-07', label, 'look icon: choice ' + icon + ' with ' + (drawing ? 'a' : 'no') + ' drawing → ' + shown, () => {
      const look = appearanceLookOf(Object.freeze({ icon, color: 'slate' }), drawing === undefined ? null : drawnOf(drawing))
      assert.equal(look.icon, shown)
    })
  }
  caseTest('MA-MODEL-DT-08', 'drawing colour ignored', 'a chosen colour wins over the drawing\'s own colour: drawing (amber) with colour violet → accent and tiles of violet', () => {
    const look = appearanceLookOf(Object.freeze({ icon: DRAWING, color: 'violet' }), drawnOf('amber'))
    assert.equal(look.accent, accentOf('violet'))
    assertTiles(look, 'violet', 'violet over an amber drawing')
  })
  caseTest('MA-MODEL-EP-05', 'look frozen', 'appearanceLookOf answers a frozen {icon, accent, light: {surface, ink}, dark: {surface, ink}}', () => {
    const look = appearanceLookOf(Object.freeze({ icon: 'book', color: 'leaf' }), null)
    assert.ok(Object.isFrozen(look), 'not frozen')
    assert.deepEqual(Object.keys(look).sort(), ['accent', 'dark', 'icon', 'light'])
    for (const scheme of SCHEMES) assert.deepEqual(Object.keys(look[scheme]).sort(), ['ink', 'surface'], scheme)
  })
  caseTest('MA-MODEL-ST-01', 'choice → look', 'the two steps compose: stored nothing + brandStyle deepseek → Custom #4D6BFE → accent #4d6bfe mixed tiles; stored {drawing, #0891B2} + a mint drawing → drawing, #0891b2', () => {
    const legacy = appearanceLookOf(appearanceChoiceOf({ brandStyle: 'deepseek' }, null), null)
    assert.deepEqual([legacy.icon, legacy.accent], ['fishball', '#4d6bfe'])
    assertTiles(legacy, DEEPSEEK_HEX, 'legacy deepseek')
    const drawn = drawnOf('mint')
    const look = appearanceLookOf(appearanceChoiceOf(stored(DRAWING, '#0891B2'), drawn), drawn)
    assert.deepEqual([look.icon, look.accent], [DRAWING, '#0891b2'])
  })
  caseTest('MA-MODEL-ST-02', 'drawing gone and back', 'stored {drawing, slate}: a drawing → none → a new drawing keeps the choice {drawing, slate} throughout, while the look goes drawing → fishball → drawing', () => {
    const settings = stored(DRAWING, 'slate')
    for (const [label, drawn, shown] of [['drawn', drawnOf('mint', 1), DRAWING], ['gone', null, 'fishball'], ['back', drawnOf('amber', 2), DRAWING]]) {
      const choice = appearanceChoiceOf(settings, drawn)
      assert.deepEqual({ ...choice }, { icon: DRAWING, color: 'slate' }, label + ': choice')
      const look = appearanceLookOf(choice, drawn)
      assert.deepEqual([look.icon, look.accent], [shown, accentOf('slate')], label + ': look')
    }
  })
}
