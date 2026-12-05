/**
 * dsh-test-support ./page-services: the slots and locale services of a scripted page, over a fake
 * shim that counts its re-renders.
 * Techniques: DT for translation (key in the active language / only in en / in neither) × params
 * (a matching param, a missing param, none); ST for the page language (same language: no-op; a new
 * one: revision + 1, listeners told, one re-render); EP for resolveText's input (string, {lang},
 * {en} only); ST for a slot entry and a dictionary (registered → unregistered → unregistered again);
 * EP for an injected effect (a function, an iterable of disposers, nothing); DT for a dictionary
 * lookup (own key / dotted path / own key and path both / path through a non-object / non-text value);
 * ST for a PageServices subclass over a shared state (overridden setLang, localeInfo and
 * registerLocale each calling the base behaviour; state.lang read and written).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { PageServices, pageServices } from 'dsh-test-support/page-services'

const T = Object.freeze({
  lang: 'zh', other: 'fr', fallback: 'en',
  ns: 'tstest-ns', slot: 'tstest-slot', otherSlot: 'tstest-other-slot',
  dicts: Object.freeze({
    zh: Object.freeze({ both: '你好 {name}', zhOnly: '只有' }),
    en: Object.freeze({ both: 'Hello {name}', enOnly: 'Only {name}' }),
  }),
  replacement: Object.freeze({ zh: Object.freeze({ both: '替换' }) }),
  params: Object.freeze({ name: 'Ada' }),
  otherParams: Object.freeze({ title: 'x' }),
  missingKey: 'tstest.missing {name}',
  text: 'tstest text',
  pathNs: 'tstest-path-ns',
  pathDicts: Object.freeze({
    zh: Object.freeze({ 'menu.open': '自有', menu: Object.freeze({ open: '路径', save: '保存' }), count: 3 }),
    en: Object.freeze({ menu: Object.freeze({ close: 'Close {name}' }), list: Object.freeze(['x']) }),
  }),
  languages: Object.freeze(['zh', 'en']),
})

/** Page services over a fake shim whose rerender only counts. */
function services(lang = T.lang) {
  const shim = { renders: 0, rerender() { this.renders += 1 } }
  return { shim, ...pageServices(shim, lang) }
}

// ------------------------------------------------------------------------------- locale

const TRANSLATE_ROWS = Object.freeze([
  { row: 1, key: 'both', params: T.params, text: '你好 Ada', why: 'active language, matching param' },
  { row: 2, key: 'both', params: T.otherParams, text: '你好 {name}', why: 'active language, param missing: placeholder kept' },
  { row: 3, key: 'both', params: undefined, text: '你好 {name}', why: 'active language, no params' },
  { row: 4, key: 'enOnly', params: T.params, text: 'Only Ada', why: 'falls back to en' },
  { row: 5, key: 'enOnly', params: undefined, text: 'Only {name}', why: 'falls back to en, no params' },
  { row: 6, key: T.missingKey, params: T.params, text: 'tstest.missing Ada', why: 'falls back to the key, its placeholder filled' },
  { row: 7, key: T.missingKey, params: undefined, text: T.missingKey, why: 'falls back to the key itself' },
])
test('TS-PSVC-DT-01 translate: the active language, then en, then the key; {name} filled from params when given', () => {
  const { locale } = services()
  locale.register(T.ns, T.dicts)
  const t = locale.bind(T.ns)
  for (const r of TRANSLATE_ROWS) assert.equal(t(r.key, r.params), r.text, `row ${r.row}: ${r.why}`)
})

test('TS-PSVC-ST-01 register answers an unregister that removes only its own dictionaries, once', () => {
  const { locale } = services()
  const t = locale.bind(T.ns)
  const first = locale.register(T.ns, T.dicts)
  const second = locale.register(T.ns, T.replacement)
  assert.equal(t('both'), '替换')
  first()
  assert.equal(t('both'), '替换', 'a replaced registration does not remove its replacement')
  second()
  assert.equal(t('both'), 'both', 'gone: the key itself')
  second()
  assert.equal(t('both'), 'both')
})

test('TS-PSVC-ST-02 setLang: the same language changes nothing; a new one bumps the revision once, tells listeners, re-renders once', () => {
  const { shim, locale, setLang } = services()
  locale.register(T.ns, T.dicts)
  let heard = 0
  locale.subscribe(() => { heard += 1 })
  const before = { snapshot: locale.getSnapshot(), renders: shim.renders }
  setLang(T.lang)
  assert.deepEqual([locale.getSnapshot(), heard, shim.renders], [before.snapshot, 0, before.renders], 'same language: a no-op')
  setLang(T.fallback)
  assert.equal(locale.getSnapshot().revision, before.snapshot.revision + 1)
  assert.equal(heard, 1)
  assert.equal(shim.renders, before.renders + 1)
  assert.equal(locale.bind(T.ns)('both', T.params), 'Hello Ada', 'translation follows the new language')
})

const TEXT_ROWS = Object.freeze([
  { row: 1, text: T.text, out: T.text, why: 'a string as it is' },
  { row: 2, text: { [T.lang]: '中', [T.fallback]: 'en' }, out: '中', why: 'the active language' },
  { row: 3, text: { [T.other]: 'fr', [T.fallback]: 'en' }, out: 'en', why: 'en when the active language is missing' },
])
test('TS-PSVC-EP-01 resolveText answers a string, the active language, else en', () => {
  const { locale } = services()
  for (const r of TEXT_ROWS) assert.equal(locale.resolveText(r.text), r.out, `row ${r.row}: ${r.why}`)
})

// ------------------------------------------------------------------------------- slots

test('TS-PSVC-ST-03 slots list entries by name; a disposer removes its entry and re-renders once, a second call does nothing', () => {
  const { shim, slots, entries } = services()
  const A = () => null
  const B = () => null
  const offA = slots.register({ name: T.slot }, A)
  slots.register({ name: T.slot }, B)
  slots.register({ name: T.otherSlot }, A)
  assert.deepEqual(slots.entries(T.slot).map((e) => e.Component), [A, B])
  assert.deepEqual(entries.get(T.otherSlot).map((e) => e.Component), [A])
  const renders = shim.renders
  offA()
  assert.deepEqual(slots.entries(T.slot).map((e) => e.Component), [B])
  assert.equal(shim.renders, renders + 1)
  offA()
  assert.deepEqual(slots.entries(T.slot).map((e) => e.Component), [B], 'second call: no-op')
  assert.equal(shim.renders, renders + 1, 'second call: no re-render')
})

const INJECT_ROWS = Object.freeze([
  { row: 1, effect: (log) => () => log.push('f'), order: ['f'], why: 'a function' },
  { row: 2, effect: (log) => [() => log.push(1), () => log.push(2), () => log.push(3)], order: [3, 2, 1], why: 'an iterable, in reverse' },
  { row: 3, effect: () => undefined, order: [], why: 'nothing' },
])
test('TS-PSVC-EP-02 slots.inject answers one idempotent disposer of the callback\'s effect', () => {
  for (const r of INJECT_ROWS) {
    const { slots } = services()
    const log = []
    const dispose = slots.inject(T.slot, () => r.effect(log))
    assert.deepEqual(log, [], `row ${r.row}: nothing disposed yet`)
    dispose(); dispose()
    assert.deepEqual(log, r.order, `row ${r.row}: ${r.why}, once`)
  }
})

// ------------------------------------------------------------------------------- lookup

const LOOKUP_ROWS = Object.freeze([
  { row: 1, key: 'menu.save', text: '保存', why: 'a dotted path into the active language' },
  { row: 2, key: 'menu.open', text: '自有', why: 'an own key wins over the same dotted path' },
  { row: 3, key: 'menu.close', params: T.params, text: 'Close Ada', why: 'a dotted path into en, params filled' },
  { row: 4, key: 'menu.open.deeper', text: 'menu.open.deeper', why: 'a path through a string: the key' },
  { row: 5, key: 'count', text: 'count', why: 'a number: the key' },
  { row: 6, key: 'menu', text: 'menu', why: 'an object: the key' },
  { row: 7, key: 'list', text: 'list', why: 'an array, only in en: the key' },
])
test('TS-PSVC-DT-02 a key is an own property or a dotted path; a non-text value answers the key', () => {
  const { locale } = services()
  locale.register(T.pathNs, T.pathDicts)
  const t = locale.bind(T.pathNs)
  for (const r of LOOKUP_ROWS) assert.equal(t(r.key, r.params), r.text, `row ${r.row}: ${r.why}`)
})

// ------------------------------------------------------------------------------- subclass

/** A page whose language switch always takes effect, whose locale lists its languages and whose registrations are recorded. */
class RecordingPage extends PageServices {
  registered = []
  setLang(next) { this.changeLang(next) }
  localeInfo() { return { ...super.localeInfo(), languages: T.languages } }
  registerLocale(ns, dicts) { this.registered.push(ns); return super.registerLocale(ns, dicts) }
}

test('TS-PSVC-ST-04 a subclass overrides setLang, localeInfo and registerLocale over the base behaviour; the state object holds the language', () => {
  const shim = { renders: 0, rerender() { this.renders += 1 } }
  const state = { lang: T.lang }
  const page = new RecordingPage(shim, state)
  const off = page.locale.register(T.ns, T.dicts)
  assert.deepEqual(page.registered, [T.ns], 'recorded')
  const t = page.locale.bind(T.ns)
  assert.equal(t('both', T.params), '你好 Ada', 'and registered by the base')
  assert.deepEqual(page.locale.getLocale(), { ...page.locale.getSnapshot(), languages: T.languages }, 'the base info plus the added field')
  let heard = 0
  page.locale.subscribe(() => { heard += 1 })
  const revision = page.locale.getSnapshot().revision
  page.setLang(T.lang)
  assert.deepEqual([page.locale.getSnapshot().revision, heard], [revision + 1, 1], 'the same language now switches too')
  page.setLang(T.fallback)
  assert.equal(state.lang, T.fallback, 'written to the shared state')
  assert.equal(page.locale.getLocale().active, T.fallback)
  assert.equal(t('both', T.params), 'Hello Ada')
  state.lang = T.lang
  assert.equal(page.locale.getSnapshot().active, T.lang, 'read from the shared state')
  assert.equal(t('both', T.params), '你好 Ada')
  assert.equal(page.locale.resolveText({ [T.lang]: '中', [T.fallback]: 'en' }), '中')
  off()
  assert.equal(t('both'), 'both', 'the base disposer still removes it')
})
