/**
 * The link's language and the address it came in (#view=chat&lang=en), from the requirements alone: it applies on the first open,
 * then `lang` leaves the address, so a refresh keeps the language the owner picked since. Until the saved preference has been read
 * the apply is provisional and `lang` stays. The page runs unread over DSH's real LocaleRuntime in a tab that outlives the document
 * (support/child-locale.mjs); one row runs in a real Chromium (support/status-language-page.mjs).
 * Techniques: ST (open, read, pick, refresh), EP (fragments: position, look-alike names, escaping, unsupported values).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { BROWSER, chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { stopFrameEnvironment } from './package/narrow-frame.mjs'
import { browserTab, en, framedTab, openChild, settings, zh } from './support/child-locale.mjs'
import { openU05 } from './support/status-language-page.mjs'

after(stopFrameEnvironment)
/** The page below a path and a query that have a `lang` and escapes of their own. */
const PAGE = 'http://fishball-child.test/fishball/a%20b?lang=zh&q=x%2Fy+z'
const STATE = Object.freeze({ fbtest: { kept: 1 } })
const LOGIN = 'token=a%2Bb%3D'
/** Escapes, an empty value, a member without '=', and names that merely contain `lang`. */
const OTHERS = 'q=a%20b+c%2Fd&empty=&flag&' + LOGIN + '&language=zh&xlang=zh&langs=zh'
const at = (fragment) => PAGE + (fragment === '' ? '' : '#' + fragment)
/** An emptied fragment may leave its bare '#': it holds nothing. */
const shown = (tab) => tab.href().replace(/#$/, '')
const history = (tab) => ({ state: tab.state(), entries: tab.entries, loads: tab.loads })
const UNTOUCHED = Object.freeze({ state: STATE, entries: 1, loads: 0 })

// ---------------------------------------------------------------- the first open, a pick, a refresh
/** [label, the link's language, the saved preference, whether it is read late, the owner's later pick]. */
const VISITS = Object.freeze([
  ['another language saved, read late', en, zh, true, zh],
  ['another language saved, read at once', en, zh, false, zh],
  ['the same language saved', en, en, false, zh],
  ['a Chinese link', zh, en, true, en],
])
for (const [label, link, saved, late, pick] of VISITS) {
  caseTest('LRF-ST-01', label, 'ST (link ' + link + ', saved ' + saved + '): the link applies and leaves the address; the owner picks ' + pick + ' and refreshes → ' + pick + ' stays and the setting is not written again', async (t) => {
    const pref = settings(saved, late)
    const tab = framedTab(link)
    const child = await openChild(t, tab, pref)
    if (late) pref.loaded()
    await child.settle()
    await child.displays(link)
    child.locale.setLocale(pick)
    await child.settle()
    await child.displays(pick)
    const written = pref.writes.length
    const again = await child.refresh()
    await again.settle()
    assert.deepEqual({ shown: again.locale.getLocale().active, writtenAgain: pref.writes.slice(written), hash: tab.location.hash }, { shown: pick, writtenAgain: [], hash: '#view=chat' })
    await again.displays(pick)
  })
}
caseTest('LRF-ST-02', 'refresh before the saved preference is read', 'ST: until the read, the address keeps lang; a refresh then still applies the link over the saved Chinese, and the read takes lang away', async (t) => {
  const pref = settings(zh, true)
  const tab = browserTab(at('view=chat&lang=en'), STATE)
  const child = await openChild(t, tab, pref)
  await child.settle()
  assert.equal(tab.href(), at('view=chat&lang=en'), 'provisional: the address is whole')
  const again = await child.refresh()
  assert.equal(tab.href(), at('view=chat&lang=en'), 'still provisional after the refresh')
  pref.loaded()
  await again.settle()
  await again.displays(en)
  assert.equal(shown(tab), at('view=chat'), 'applied: lang is gone')
})
caseTest('LRF-ST-03', 'the main DSH changes its language', 'ST: each new document the main DSH opens with its own new language shows that one, whatever an earlier one left saved', async (t) => {
  const pref = settings(en, false)
  for (const lang of [zh, en, zh]) {
    const child = await openChild(t, framedTab(lang), pref)
    await child.settle()
    await child.displays(lang)
    pref.closed()
  }
})

// ---------------------------------------------------------------- what is left of the address
/** [label, the fragment, what is left of it]; the link's language is English over a saved Chinese. */
const LEFT = Object.freeze([
  ['last member', 'view=chat&lang=en', 'view=chat'],
  ['first member', 'lang=en&view=chat', 'view=chat'],
  ['between others', 'view=chat&lang=en&' + OTHERS, 'view=chat&' + OTHERS],
  ['the only member', 'lang=en', ''],
  ['beside view=settings', 'view=settings&lang=en', 'view=settings'],
  ['repeated, the first decides', 'lang=en&view=chat&lang=zh&flag&lang=fr', 'view=chat&flag'],
  ['written with escapes', 'view=chat&l%61ng=%65n&' + LOGIN, 'view=chat&' + LOGIN],
])
for (const [label, fragment, left] of LEFT) {
  caseTest('LRF-EP-01', label, 'EP #' + fragment + ' → English, then #' + left + ' with path, query and history.state as they were and no history entry', async (t) => {
    const tab = browserTab(at(fragment), STATE)
    const child = await openChild(t, tab, settings(zh, false))
    await child.settle()
    await child.displays(en)
    assert.deepEqual({ address: shown(tab), ...history(tab) }, { address: at(left), ...UNTOUCHED })
  })
}
caseTest('LRF-EP-02', 'no language to apply', 'EP: an unsupported, empty or missing lang (a repeated one whose first is unsupported too) → the address, the history and the saved Chinese stay as they are', async (t) => {
  for (const fragment of ['view=chat&lang=fr&' + OTHERS, 'lang=fr', 'lang=', 'lang', 'lang=fr&lang=en', 'view=chat&' + OTHERS, 'view=settings', '']) {
    const pref = settings(zh, false)
    const tab = browserTab(at(fragment), STATE)
    const child = await openChild(t, tab, pref)
    await child.settle()
    await child.displays(zh)
    assert.deepEqual({ address: tab.href(), ...history(tab), writes: pref.writes }, { address: at(fragment), ...UNTOUCHED, writes: [] }, '#' + fragment)
  }
})
caseTest('LRF-EP-03', 'the console', 'EP: opening a link, applied or not, logs nothing of its address', async (t) => {
  for (const lang of [en, 'fr']) {
    const child = await openChild(t, browserTab(at('lang=' + lang + '&' + OTHERS)), settings(zh, false))
    await child.settle()
    assert.deepEqual(child.logged.filter((line) => [LOGIN, 'a+b=', 'lang=', 'fishball-child.test/fishball'].some((part) => line.includes(part))), [])
  }
})

// ---------------------------------------------------------------- the same in a real Chromium
caseTest('LRF-SYS-01', 'Chromium', 'ST: the late read of a saved Chinese applies the English link; only then does lang leave the real address, with every other byte, history.state and the history length kept', async (t) => {
  if (!chromeBinary()) { t.skip(BROWSER.skipNoChrome); return }
  const fragment = 'view=chat&lang=en&' + OTHERS
  const live = await openU05(t, { browser: ['en'], saved: 'zh', lateForm: true, hash: '#' + fragment })
  const read = () => live.evaluate('({ rest: location.pathname + location.search, hash: location.hash, state: history.state, entries: history.length, lang: u05.locale.getLocale().active })')
  await live.evaluate('history.replaceState(' + JSON.stringify(STATE) + ', ""), true')
  const before = await read()
  assert.equal(before.hash, '#' + fragment, 'provisional: the address is whole')
  await live.evaluate('u05.loadForm(), true')
  await live.collect()
  assert.deepEqual(await read(), { ...before, hash: '#view=chat&' + OTHERS, state: STATE, lang: 'en' })
})
