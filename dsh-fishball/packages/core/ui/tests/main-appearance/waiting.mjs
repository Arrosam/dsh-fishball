/**
 * What the rows about core's settings that have not answered yet share (unanswered.mjs: the page; brand-unanswered.mjs:
 * the sidebar brand): the looks and settings, the first looks a late answer may bring, the settings faces that will
 * never answer with a section, and the Chromium row. The page and the brand follow one waiting rule (the lead,
 * 2026-12-23), so both read the same tables.
 */
import { caseTest } from 'fishball-test-helpers/cases'
import { hasChrome } from '../brand/motion.mjs'
import { settingsRead } from '../support/appearance-page.mjs'
import { ICON } from '../project-icon/constants.mjs'
import { DRAWING, NS, stored } from './constants.mjs'

export const DEFAULT = Object.freeze({ icon: 'fishball', color: 'magenta' })
export const SAVED = Object.freeze({ icon: 'rocket', color: 'violet' })
export const SETTINGS = stored(SAVED.icon, SAVED.color)
/** The drawing that arrives before the answer: its colour and revision. */
export const DRAWN = Object.freeze({ color: 'mint', revision: 1 })
const CUSTOM_LOOK = Object.freeze({ icon: 'chat', color: '#0AF' })
const drawn = ICON.colored(DRAWN.color, DRAWN.revision)

/** [label, the drawing before the answer (or none), core's section, the first and only look]. */
export const FIRST = Object.freeze([
  ['a preset saved', undefined, SETTINGS, SAVED],
  ['a custom colour saved', undefined, stored(CUSTOM_LOOK.icon, CUSTOM_LOOK.color), CUSTOM_LOOK],
  ['nothing saved', undefined, {}, DEFAULT],
  ['a preset saved, a drawing first', drawn, SETTINGS, SAVED],
  ['the drawing saved, a drawing first', drawn, stored(DRAWING, 'leaf'), { icon: DRAWING, color: 'leaf' }],
  ['nothing saved, a drawing first', drawn, {}, { icon: DRAWING, color: DRAWN.color }],
])

/** [label, make() → an object whose `forms(native)` is the page's configForms]: no section will come, so nobody waits. */
export const FACES = Object.freeze([
  ['no form', () => ({ forms: (native) => ({ ...settingsRead().forms(native), get: (id) => (id === NS ? undefined : native.get(id)) }) })],
  ['a namespace the Host does not serve', () => { const read = settingsRead(); read.unserved(); return read }],
  ['a section the form cannot decode', () => { const read = settingsRead(); read.answer(null); return read }],
  ['no describe()', () => settingsRead({ describe: false })],
])

/** A case measured in Chromium, skipped without one. */
export const browserRow = (id, row, title, fn) => caseTest(id, row, title, async (c) => {
  if (!hasChrome()) { c.skip('no Chromium binary'); return }
  await fn(c)
})

/** React writes a numeric width / height as px; the HTML writer (test-helpers htmlOf) leaves the bare number, which CSS drops. */
const inPx = (style) => Object.fromEntries(Object.entries(style).map(([name, value]) => [name, ['width', 'height'].includes(name) && typeof value === 'number' ? value + 'px' : value]))
export const sized = (node) => (typeof node === 'string' ? node : { ...node, props: node.props.style ? { ...node.props, style: inPx(node.props.style) } : node.props, children: (node.children ?? []).map(sized) })
