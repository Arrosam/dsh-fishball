/**
 * fishball-test-helpers ./browser: DSH's page styles written as a document (no browser), then one real
 * Chromium environment shared by the file's browser cases, a fresh tab each: a known colour pair
 * measured with DSH's own page styles loaded, and loopback origins that really are distinct origins.
 * Browser cases are skipped, with BROWSER.skipNoChrome, only when no Chromium is installed.
 */
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { BROWSER, DSH_STYLES, PROBE, chromeBinary, documentOf, dshSheetCount, frontendStyles, htmlOf, keyFor, measureIn, startEnvironment, themeSheets } from '../browser.mjs'
import { DSH_VERSION } from '../dsh.mjs'
import { STAND_IN } from '../dsh-primitives.mjs'
import { WCAG, backdrop, contrast, meets, parseColour, shown } from '../wcag.mjs'

test(`HLP-BRW-EP-01 [DSH ${DSH_VERSION}] DSH's page styles, theme sheets and Tag class are read from the installed DSH; documentOf orders them before a page's own`, () => {
  const { sheets, tagClass } = frontendStyles()
  assert.ok(sheets.length > 0)
  assert.ok(themeSheets().length > 0)
  assert.equal(dshSheetCount(), sheets.length + themeSheets().length)
  assert.equal(typeof tagClass, 'string')
  const html = documentOf({ sheets: ['.fbtest-own{}'], dark: true, tree: [{ tag: 'span', props: { [STAND_IN.primitive]: DSH_STYLES.tagPrimitive, className: 'mine' }, children: ['t'] }] })
  assert.ok(html.indexOf('.fbtest-own{}') > html.indexOf(themeSheets().at(-1)), "a page's own sheet comes after DSH's")
  assert.ok(html.includes('<body ' + DSH_STYLES.darkAttribute + '>'))
  assert.ok(html.includes(`class="${tagClass} mine"`), "a Tag stand-in gets the real Tag's class first")
})

test('HLP-BRW-EP-02 htmlOf writes props as attributes (class, for, style, booleans), escapes text and leaves out handlers', () => {
  const node = { tag: 'label', props: { className: 'a', htmlFor: 'x', style: { fontSize: '2px' }, hidden: true, off: false, onClick() {}, title: '"<q>"' }, children: ['a < b', { tag: 'input', props: { value: 'v' }, children: [] }] }
  assert.equal(htmlOf(node, null), '<label class="a" for="x" style="font-size:2px" hidden title="&quot;&lt;q&gt;&quot;">a &lt; b<input value="v"></label>')
  assert.deepEqual(keyFor('KeyK', ['meta']), { key: 'k', keyCode: 75, code: 'KeyK', modifiers: ['meta'] })
  assert.throws(() => keyFor('Nope'), /no key description/)
})

// ------------------------------------------------------------------------------- one real Chromium

const chrome = chromeBinary()
const ORIGINS = Object.freeze({
  a: { '/': () => '<!doctype html><title>a</title><script src="/s.js"></script>', '/s.js': () => 'window.ran = 1' },
  b: (url) => (url.pathname === '/b' ? { type: 'text/plain', body: 'bee' } : undefined),
})
let environment
/** The file's one Chromium (with its origins), started by the first browser case. */
const shared = () => (environment ??= startEnvironment({ origins: ORIGINS }))
after(async () => (await environment)?.stop())

test(`HLP-BRW-UC-01 [DSH ${DSH_VERSION}] Chromium with DSH's styles measures #767676 text on a white fill: 4.54:1, meets AA text`, { skip: chrome ? false : BROWSER.skipNoChrome }, async () => {
  const html = documentOf({ body: '<div id="card" style="background:#ffffff"><p id="t" style="color:#767676">fbtest</p></div>' })
  const probe = await measureIn((await shared()).devtools, html, PROBE, { target: '#t', root: '#card', ownSheetsFrom: dshSheetCount(), colours: ['#777777'] })
  assert.equal(probe.missing, undefined)
  assert.equal(probe.shownText, 'fbtest')
  const ratio = contrast(parseColour(probe.text), backdrop(probe.layers))
  assert.equal(shown(ratio), '4.54')
  assert.ok(meets(ratio, WCAG.text))
  assert.ok(!meets(contrast(parseColour(probe.colours['#777777']), backdrop(probe.layers)), WCAG.text), 'the control colour, resolved by Chromium, fails')
  assert.deepEqual(probe.declarations, [], 'no own sheets after DSH\'s: nothing read')
})

test('HLP-BRW-UC-02 loopback origins serve their routes; a tab opens, evaluates, and a missing route is a 404', { skip: chrome ? false : BROWSER.skipNoChrome }, async () => {
  const env = await shared()
  assert.notEqual(env.origin('a'), env.origin('b'), 'distinct origins')
  const tab = await env.open('a', '/')
  try {
    assert.equal(await tab.evaluate('window.ran'), 1)
    assert.equal(await tab.evaluate(`fetch(${JSON.stringify(env.origin('b') + '/b')}).then((r) => r.status).catch(() => 'cors')`), 'cors', 'another origin is another origin')
    assert.equal(await tab.evaluate('fetch("/missing").then((r) => r.status)'), 404)
  } finally {
    await tab.close()
  }
})
