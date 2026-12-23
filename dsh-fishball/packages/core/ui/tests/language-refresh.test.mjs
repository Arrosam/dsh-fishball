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

// ---------------------------------------------------------------- a pick before the saved preference is read
/** [label, the link's language, the saved preference, the owner's pick before the read]. */
const EARLY = Object.freeze([
  ['back to the saved language', en, zh, zh],
  ['away from the saved language', en, en, zh],
  ['a Chinese link', zh, en, en],
])
for (const [label, link, saved, pick] of EARLY) {
  for (const refreshed of [false, true]) {
    caseTest('LRF-ST-04', label + (refreshed ? ', refreshed before the read' : ''), 'ST (link ' + link + ', saved ' + saved + '): the owner picks ' + pick + ' before the settings are read' + (refreshed ? ' and refreshes' : '') + ' → the pick is newer than the link: lang leaves the address at once, and the read and a later refresh keep the pick, the last thing written', async (t) => {
      const pref = settings(saved, true)
      const tab = framedTab(link)
      let child = await openChild(t, tab, pref)
      await child.settle()
      child.locale.setLocale(pick)
      await child.settle()
      assert.equal(tab.location.hash, '#view=chat', 'the pick takes the link\'s language away')
      if (refreshed) child = await child.refresh()
      pref.loaded()
      await child.settle()
      await child.displays(pick)
      assert.equal(pref.writes.at(-1), pick)
      const written = pref.writes.length
      child = await child.refresh()
      await child.settle()
      await child.displays(pick)
      assert.equal(pref.writes.length, written, 'nothing is written again')
    })
  }
}
caseTest('LRF-ST-05', 'a language added before the read', 'ST control: a language plugin that starts before the read moves the page to the browser\'s own first language; nobody picked it, so the link still applies once the settings are read', async (t) => {
  const pref = settings(zh, true)
  const tab = framedTab(en)
  const child = await openChild(t, tab, pref, ['fr', 'en'])
  await child.settle()
  child.locale.addLanguage({ id: 'fr', label: 'Français', fallback: en })
  child.locale.register('fbtest', { en: {} })
  await child.settle()
  assert.equal(child.locale.getLocale().active, 'fr', 'precondition: the browser\'s language is shown')
  assert.equal(tab.location.hash, '#view=chat&lang=en', 'still provisional')
  pref.loaded()
  await child.settle()
  await child.displays(en)
  assert.equal(tab.location.hash, '#view=chat')
})

// ---------------------------------------------------------------- a link opened again in the tab that shows the page
for (const [label, again, shows] of [['the same link', en, en], ['a link in the other language', zh, zh]]) {
  caseTest('LRF-ST-06', label, 'ST: the owner picked after the first link; ' + label + ' opened again in the same tab loads no document, yet applies ' + shows + ' and leaves the address; a refresh writes nothing', async (t) => {
    const pref = settings(zh, false)
    const tab = browserTab(at('view=chat&lang=en&' + LOGIN))
    const child = await openChild(t, tab, pref)
    await child.settle()
    child.locale.setLocale(again === en ? zh : en)
    await child.settle()
    tab.location.href = at('view=chat&lang=' + again + '&' + LOGIN)
    await child.settle()
    await child.displays(shows)
    assert.deepEqual({ address: tab.href(), loads: tab.loads }, { address: at('view=chat&' + LOGIN), loads: 0 })
    const written = pref.writes.length
    const next = await child.refresh()
    await next.settle()
    await next.displays(shows)
    assert.equal(pref.writes.length, written)
  })
}
caseTest('LRF-ST-07', 'a second link before the read', 'ST: English link, then a Chinese one before the settings are read → provisional still, then Chinese', async (t) => {
  const pref = settings(en, true)
  const tab = framedTab(en)
  const child = await openChild(t, tab, pref)
  await child.settle()
  tab.location.hash = '#view=chat&lang=zh'
  await child.settle()
  assert.equal(tab.location.hash, '#view=chat&lang=zh', 'provisional: the address is whole')
  pref.loaded()
  await child.settle()
  await child.displays(zh)
  assert.equal(tab.location.hash, '#view=chat')
})
caseTest('LRF-EP-04', 'a fragment without a language', 'EP control: another fragment, an unsupported language, or a link after the page is gone → language, saved setting and address stay', async (t) => {
  const pref = settings(zh, false)
  const tab = browserTab(at('view=chat&lang=en'))
  const child = await openChild(t, tab, pref)
  await child.settle()
  child.locale.setLocale(zh)
  await child.settle()
  const written = pref.writes.length
  const stays = async (fragment) => {
    tab.location.href = at(fragment)
    await child.settle()
    assert.deepEqual({ address: tab.href(), shown: child.locale.getLocale().active, written: pref.writes.length }, { address: at(fragment), shown: zh, written }, '#' + fragment)
  }
  for (const fragment of ['view=settings', 'view=chat&lang=fr', '']) await stays(fragment)
  await child.unmount()
  await stays('view=chat&lang=en')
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
caseTest('LRF-SYS-02', 'Chromium, the link opened again', 'ST: the owner picked Chinese; the English link opened again in the same tab loads no document, applies at once and leaves the real address', async (t) => {
  if (!chromeBinary()) { t.skip(BROWSER.skipNoChrome); return }
  const live = await openU05(t, { browser: ['en'], saved: 'zh', lateForm: false, hash: '#view=chat&lang=en' })
  await live.evaluate('u05.locale.setLocale("zh"), window.fbtestSame = true')
  await live.evaluate('location.hash = "view=chat&lang=en", true')
  await live.collect()
  assert.deepEqual(await live.evaluate('({ hash: location.hash, lang: u05.locale.getLocale().active, same: window.fbtestSame })'), { hash: '#view=chat', lang: 'en', same: true })
})
