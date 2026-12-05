/**
 * dsh-test-support ./fake-dom and ./browser-sandbox: the page classic client scripts run in.
 * Techniques: EP over selector kinds and event phases, DT for MutationObserver options × the
 * changed attribute, DT for location (baseURI fragment yes / no × hash empty / not), EP for what a page offers a script (registrations, currentScript, location,
 * fetch, window listeners, window.open, matchMedia, styles, timers).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { createBrowserSandbox } from 'dsh-test-support/browser-sandbox'
import { createDom, createEvent, matchesSelector } from 'dsh-test-support/fake-dom'
import { createReactShim } from 'dsh-test-support/react-shim'
import { settle } from 'dsh-test-support/wait'

const FIXTURE = Object.freeze({
  base: 'http://page.test/app/',
  fragment: '#from-base', view: '#view=x',
  attr: 'data-fbtest-mark',
  other: 'data-fbtest-other',
})

// ------------------------------------------------------------------------------- fake DOM

const SELECTOR_ROWS = Object.freeze([
  ['button', true], ['div', false], ['#go', true], ['.primary', true], ['.missing', false],
  ['[aria-label]', true], ['[aria-label="New"]', true], ['[aria-label="Old"]', false],
  ['button.primary[aria-label="New"]', true], ['div, .primary', true], ['section button', false],
])
test('TS-DOM-EP-01 selectors support tag, id, class, attributes, compound and list forms but not descendants', () => {
  const dom = createDom()
  const button = dom.createElement('button')
  button.id = 'go'
  button.className = 'primary wide'
  button.setAttribute('aria-label', 'New')
  for (const [selector, hit] of SELECTOR_ROWS) assert.equal(matchesSelector(button, selector), hit, selector)
})

test('TS-DOM-EP-02 tree, dataset and closest; events run capture down, target, bubble up; stopPropagation ends the path', () => {
  const dom = createDom()
  const outer = dom.createElement('div')
  const button = dom.createElement('button')
  const span = dom.createElement('span')
  dom.body.append(outer)
  outer.append(button)
  button.append(span)
  span.dataset.fbtestKind = 'x'
  assert.equal(span.getAttribute('data-fbtest-kind'), 'x')
  assert.equal(span.closest('button'), button)
  assert.equal(dom.html.querySelector('span'), span)
  const order = []
  outer.addEventListener('click', () => order.push('outer capture'), true)
  outer.addEventListener('click', () => order.push('outer bubble'))
  span.addEventListener('click', () => order.push('target'))
  span.dispatchEvent(createEvent('click'))
  assert.deepEqual(order, ['outer capture', 'target', 'outer bubble'])
  order.length = 0
  outer.addEventListener('click', (e) => e.stopPropagation(), true)
  span.dispatchEvent(createEvent('click'))
  assert.deepEqual(order, ['outer capture'])
  span.remove()
  assert.equal(button.children.length, 0)
  assert.ok(span.removed)
})

const OBSERVER_ROWS = Object.freeze([
  { row: 1, options: { attributes: true }, change: 'own', records: 1, why: 'attributes, own change' },
  { row: 2, options: { attributeFilter: [FIXTURE.attr] }, change: 'own', records: 1, why: 'filter alone implies attributes' },
  { row: 3, options: { attributeFilter: [FIXTURE.other] }, change: 'own', records: 0, why: 'filtered out' },
  { row: 4, options: { childList: true }, change: 'own', records: 0, why: 'no attributes asked' },
  { row: 5, options: { attributes: true }, change: 'child', records: 0, why: 'child change without subtree' },
  { row: 6, options: { attributes: true, subtree: true }, change: 'child', records: 1, why: 'child change with subtree' },
])
test('TS-DOM-DT-01 MutationObserver honors attribute filters and subtree options, batches writes, and stops on disconnect', async () => {
  for (const r of OBSERVER_ROWS) {
    const dom = createDom()
    const child = dom.createElement('span')
    dom.html.append(child)
    const seen = []
    const observer = new dom.MutationObserver((records) => seen.push(...records))
    observer.observe(dom.html, r.options)
    const target = r.change === 'own' ? dom.html : child
    target.setAttribute(FIXTURE.attr, 'a')
    target.setAttribute(FIXTURE.attr, 'b')
    await settle(2)
    // Two writes in one turn reach the observer in one batch, one record each.
    assert.equal(seen.length, r.records * 2)
    if (seen.length > 0) assert.equal(seen[0].oldValue, null, 'no attributeOldValue: oldValue is null')
    observer.disconnect()
    target.removeAttribute(FIXTURE.attr)
    await settle(2)
    assert.equal(seen.length, r.records * 2, 'nothing after disconnect')
  }
})

test('TS-DOM-EP-03 hostRef gives a ref\'d host element an element with its attributes, parented on the render path', () => {
  const dom = createDom()
  const shim = createReactShim({ hostRef: dom.hostRef })
  const { React } = shim
  const h = React.createElement
  const refs = {}
  let label = 'New'
  shim.mount('r', () => h('div', { ref: (e) => { refs.outer = e } }, h('button', { 'aria-label': label, disabled: true, className: 'b', ref: (e) => { refs.button = e } })))
  assert.equal(refs.button.getAttribute('aria-label'), 'New')
  assert.equal(refs.button.getAttribute('disabled'), '')
  assert.equal(refs.button.getAttribute('class'), 'b')
  assert.equal(refs.button.parentElement, refs.outer)
  label = 'Changed'
  shim.mount('r', () => h('div', { ref: () => {} }, h('button', { 'aria-label': label, ref: () => {} })))
  assert.equal(refs.button.getAttribute('aria-label'), 'Changed', 'the same element follows the render path')
  assert.equal(refs.button.hasAttribute('disabled'), false)
})

// ------------------------------------------------------------------------------- browser sandbox

test('TS-SBX-EP-01 a classic script registers with __ModuleLoader__, sees currentScript, location and the page fetch; window is the global', async () => {
  const calls = []
  const page = createBrowserSandbox({ lang: 'zh', baseURI: FIXTURE.base, hash: '#view=x', fetch: async (input) => { calls.push(String(input)); return new Response('ok') } })
  page.run(`
    const src = document.currentScript.src
    window.__ModuleLoader__.load({ id: 'a', factory: () => ({ src, lang: document.documentElement.lang, hash: location.hash, same: window === globalThis }) })
    globalThis.__ModuleLoader__.load({ id: 'a', chunk: 'part.js', factory: () => 1 })
    fetch('api/x')
  `, 'inline.js', 'http://page.test/app/client.js')
  await settle(2)
  assert.equal(page.registrations.length, 2)
  assert.deepEqual({ ...page.registrations[0].factory() }, { src: 'http://page.test/app/client.js', lang: 'zh', hash: '#view=x', same: true })
  assert.equal(page.registrations[1].chunk, 'part.js')
  assert.deepEqual(calls, ['api/x'])
  assert.equal(page.document.currentScript, null, 'currentScript is cleared after the script')
})

const HASH_ROWS = Object.freeze([
  { row: 1, baseURI: FIXTURE.base, hash: '', location: FIXTURE.base, why: 'no fragment anywhere' },
  { row: 2, baseURI: FIXTURE.base + FIXTURE.fragment, hash: '', location: FIXTURE.base + FIXTURE.fragment, why: 'empty hash keeps the base fragment' },
  { row: 3, baseURI: FIXTURE.base, hash: FIXTURE.view, location: FIXTURE.base + FIXTURE.view, why: 'a hash is added' },
  { row: 4, baseURI: FIXTURE.base + FIXTURE.fragment, hash: FIXTURE.view, location: FIXTURE.base + FIXTURE.view, why: 'a hash replaces the base fragment' },
])
test('TS-SBX-DT-01 location is baseURI with hash added: an empty hash keeps a fragment baseURI has, a non-empty one replaces it', () => {
  for (const r of HASH_ROWS) {
    const page = createBrowserSandbox({ lang: 'en', baseURI: r.baseURI, hash: r.hash })
    assert.equal(String(page.window.location), r.location, `row ${r.row}: ${r.why}`)
  }
})

test('TS-SBX-EP-02 window listeners, window.open, matchMedia changes, styles and timers', async (t) => {
  const page = createBrowserSandbox({ lang: 'en', baseURI: FIXTURE.base, media: () => false })
  t.after(() => page.clearTimers())
  page.run(`
    window.events = []
    addEventListener('focus', () => events.push('focus'))
    window.open('https://elsewhere.test/', '_blank', 'noopener')
    const m = matchMedia('(prefers-reduced-motion: reduce)')
    window.initial = m.matches
    m.addEventListener('change', (e) => events.push('media ' + e.matches))
    const s = document.createElement('style'); s.textContent = '.a{color:red}'; document.head.appendChild(s)
    const sheet = new CSSStyleSheet(); sheet.replaceSync('.b{color:blue}'); document.adoptedStyleSheets = [sheet]
    window.ticks = 0
    setInterval(() => { window.ticks++ }, 1)
  `, 'page.js')
  page.dispatchWindow('focus')
  page.setMedia(() => true)
  page.setMedia(() => true)
  assert.equal(page.window.initial, false)
  // Values made in the page realm are compared as JSON (their prototypes are the page realm's).
  assert.equal(JSON.stringify(page.window.events), JSON.stringify(['focus', 'media true']), 'one change event per change of answer')
  assert.equal(JSON.stringify(page.opened), JSON.stringify([['https://elsewhere.test/', '_blank', 'noopener']]))
  assert.deepEqual(page.styleTexts(), ['.a{color:red}', '.b{color:blue}'])
  page.clearTimers()
  const ticks = page.window.ticks
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(page.window.ticks, ticks, 'clearTimers stops the page interval')
})
