/**
 * A live Chromium page for the question row's answer box (R10, the user, 2026-11-29): fishball-ui's
 * real entry (client.js) and its real asks chunk (client.asks.js) in LITE's child document
 * (./lite-env.mjs, ./lite-harness.js), on DSH's own page and theme styles, fed one `asks` frame on the
 * page connection through the helpers' EventSource stand-in. The other chunks are inert.
 *
 * Harness plumbing, not an oracle (LITE's minimal React rebuilds the DOM on every render):
 * - a textarea's `value` prop is written as its text, as React's controlled textarea shows it;
 * - `onChange` of a textarea or input also listens to `input`, as React's onChange does;
 * - the primitives gain DSH's `Tag` (a <span data-tone>), which LITE's stand-ins lack;
 * - the locale service keeps the dictionaries a part registers, so `t` answers its words.
 * Every measurement is Chromium's own layout of what the client drew (clientHeight, scrollHeight,
 * computed styles); a trusted pointer move is DevTools input.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BROWSER, frontendStyles, themeSheets } from 'fishball-test-helpers/browser'
import { liteDictionaries, startLiteEnvironment } from './lite-env.mjs'
import { UI } from './ui-page.mjs'

export const ASKS_LIVE = Object.freeze({
  routes: Object.freeze({ entry: '/ui-entry.js', events: '/fixture/events.mjs', css: '/fixture/dsh.css' }),
  asksChunk: 'client.asks.js',
  eventSource: fileURLToPath(import.meta.resolve('fishball-test-helpers/event-source')),
  primitives: '@deepseek-ai/dsh-client-ui-primitives',
  manager: 'fbtest-live-manager', slot: 'conversation.input.dock', stream: 'api/fishball/page/events', topic: 'asks',
  seat: 'fbtest-asks-seat', widthPx: 480, budgetMs: 3000, renderMs: 80, idleBudgetMs: 6000,
  pileToggle: '[data-fishball-asks-toggle]', expanded: 'aria-expanded',
  /** The redesign's public hooks on the answer box (the lead's relay of the user's change, 2026-11-29). */
  scrollable: 'data-fishball-ask-scrollable', scrollbar: 'data-fishball-ask-scrollbar', thumb: '.fb-ask-thumb', textBox: '.fb-ask-text',
})

/** Runs in the child realm (stringified): mounts the asks dock in a fixed-width seat and loads the entry. */
function prepareAsks({ ctx, platform, mount, loadModule }, spec) {
  // The page's own slot occupants are not subjects here.
  ctx.slots.register = () => () => {}
  const React = platform('react')
  const h = React.createElement
  const Live = { ...React, createElement(type, props, ...children) {
    let own = props ?? {}
    let kids = children
    if (type === 'textarea' && own.value !== undefined) { const { value, ...rest } = own; own = rest; kids = [String(value)] }
    if ((type === 'textarea' || type === 'input') && typeof own.onChange === 'function' && own.onInput === undefined) own = { ...own, onInput: own.onChange }
    return React.createElement(type, own, ...kids)
  } }
  Live.default = Live
  const base = platform(spec.primitives)
  const Tag = ({ tone, className, children }) => h('span', { 'data-tone': tone, className }, children)
  const primitives = new Proxy({ Button: base.Button, Tag }, { get: (target, key) => (key in target ? target[key] : base[key]) })
  const dicts = new Map()
  const lookup = (dict, key) => (dict && Object.hasOwn(dict, key) ? dict[key] : key.split('.').reduce((v, part) => (v && typeof v === 'object' ? v[part] : undefined), dict))
  const word = (ns, key, params) => { const template = lookup(dicts.get(ns)?.en, key); if (typeof template !== 'string') return key; return params ? template.replace(/\{(\w+)\}/g, (m, name) => (name in params ? String(params[name]) : m)) : template }
  const locale = { subscribe: (fn) => ctx.locale.subscribe(fn), getLocale: () => ctx.locale.getLocale(), getSnapshot: () => ctx.locale.getSnapshot(),
    register(ns, table) { dicts.set(ns, table); return () => dicts.delete(ns) }, bind: (ns) => (key, params) => word(ns, key, params) }
  const seat = document.createElement('div')
  seat.id = spec.seat
  seat.style.width = spec.widthPx + 'px'
  document.body.prepend(seat)
  const probe = window.asksProbe = {}
  const effects = []
  const scope = { ...ctx, locale,
    effect(fn) { const out = fn(); effects.push(out); return out },
    provide(name, value) { if (value !== undefined) scope[name] = value },
    set(name, value) { scope[name] = value; return () => { delete scope[name] } },
    get(name) { return scope[name] },
    slots: {
      inject(_name, fn) { const out = fn(); return () => { if (typeof out === 'function') out() } },
      register(options, Component) {
        if (options.name !== spec.slot) return () => {}
        const t = locale.bind(options.locale)
        return mount(seat, Component, () => ({ sessionId: spec.manager, t }))
      },
    },
    plugin(plugin) { return plugin.apply(scope) },
  }
  const inert = (file) => new Proxy({}, { get: (_t, key) => (key === 'then' ? undefined : () => ({ name: file, apply() {} })) })
  const require = Object.assign((name) => (name === 'react' ? Live : name === spec.primitives ? primitives : platform(name)), {
    asset: (s) => s,
    async: async (ref) => {
      const file = ref.replace(/^\.\//, '')
      if (file !== spec.asksChunk) return inert(file)
      return (await loadModule('/' + file)).factory(require)
    },
  })
  probe.load = async () => {
    const style = document.createElement('style')
    style.textContent = await (await fetch(spec.routes.css)).text()
    document.head.prepend(style)
    const { eventSourceClass } = await import(spec.routes.events)
    const sources = eventSourceClass()
    window.EventSource = sources.EventSource
    probe.deliver = (frame) => { for (const s of sources.live(spec.stream)) s.deliver({ topic: spec.topic, frame }) }
    probe.streams = () => sources.live(spec.stream).length
    const entry = (await loadModule(spec.routes.entry)).factory(require)
    await (entry.default ?? entry).apply(scope)
    return true
  }
}

/** In the page: the answer box's metrics after its text became `text` (typed as one input event). */
function typeInto(spec, text) {
  return (async () => {
    const box = document.querySelector('#' + spec.seat + ' textarea')
    if (!box) return { missing: 'textarea' }
    box.focus()
    box.value = text
    box.dispatchEvent(new Event('input', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, spec.renderMs))
    return window.asksProbe.metrics()
  })()
}

function metricsOf(spec) {
  window.asksProbe.metrics = () => {
    const box = document.querySelector('#' + spec.seat + ' textarea')
    if (!box) return { missing: 'textarea' }
    const s = getComputedStyle(box)
    let lineHeight = parseFloat(s.lineHeight)
    if (!s.lineHeight.endsWith('px')) {
      const ruler = document.createElement('div')
      ruler.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;padding:0;border:0'
      ruler.style.font = s.font
      ruler.textContent = 'x'
      document.body.appendChild(ruler)
      lineHeight = ruler.getBoundingClientRect().height
      ruler.remove()
    }
    const rect = box.getBoundingClientRect()
    const thumb = box.closest(spec.textBox)?.querySelector(spec.thumb) ?? null
    return {
      scrollable: box.hasAttribute(spec.scrollable), scrollbarShown: box.hasAttribute(spec.scrollbar),
      thumbOpacity: thumb ? Number(getComputedStyle(thumb).opacity) : null,
      boxes: document.querySelectorAll('#' + spec.seat + ' textarea').length,
      value: box.value, clientHeight: box.clientHeight, scrollHeight: box.scrollHeight, clientWidth: box.clientWidth, scrollWidth: box.scrollWidth,
      padTop: parseFloat(s.paddingTop), padBottom: parseFloat(s.paddingBottom), lineHeight,
      overflowX: s.overflowX, overflowY: s.overflowY, scrollbarColor: s.scrollbarColor, scrollbarWidth: s.scrollbarWidth,
      centre: { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 },
    }
  }
  return true
}

/** The DSH page styles and theme the box is drawn on (the stylesheets dsh-web-frontend's page links, then its theme). */
const dshCss = () => [...frontendStyles().sheets, ...themeSheets()].join('\n')

/**
 * Start (once per file) the LITE environment with fishball-ui's entry and asks chunk; null without Chromium.
 * `open(card)` opens a fresh tab whose dock shows `card` (an own question card) with the pile unfolded.
 */
export function asksLive() {
  let started
  const scripts = {
    [ASKS_LIVE.routes.entry]: () => readFileSync(UI.client, 'utf8'),
    ['/' + ASKS_LIVE.asksChunk]: () => readFileSync(UI.file(ASKS_LIVE.asksChunk), 'utf8'),
    [ASKS_LIVE.routes.events]: () => readFileSync(ASKS_LIVE.eventSource, 'utf8'),
    [ASKS_LIVE.routes.css]: dshCss,
  }
  const spec = { ...ASKS_LIVE }
  const env = () => (started ??= startLiteEnvironment({ scripts }))
  const tabs = new Set()
  const closeTab = async (tab) => { if (tabs.delete(tab)) await tab.close() }
  return {
    /** Close the tabs still open, then the browser (a tab closed after its browser would never answer). */
    stop: async () => { for (const tab of [...tabs]) await closeTab(tab); await (await started)?.stop() },
    /** `needsBox: false` when the opened rows need not show an answer box (all collapsed). */
    async open(t, card, { needsBox = true } = {}) {
      const live = await env()
      const tab = await live.openChild()
      tabs.add(tab)
      t.after(() => closeTab(tab))
      const run = (expression) => tab.evaluate(expression)
      const wait = async (expression, budget = ASKS_LIVE.budgetMs) => run(`(async()=>{ const end=performance.now()+${budget}; while(!(${expression}) && performance.now()<end) await new Promise(r=>setTimeout(r,15)); return !!(${expression}) })()`)
      await run(`__lite.start(${JSON.stringify({ dicts: liteDictionaries(), restoredSession: ASKS_LIVE.manager, session: { sessionId: ASKS_LIVE.manager } })}, seams=>(${prepareAsks})(seams,${JSON.stringify(spec)}))`)
      await run('asksProbe.load()')
      await run(`(${metricsOf})(${JSON.stringify(spec)})`)
      if (!await wait('window.asksProbe.streams?.() > 0')) throw new Error('fbtest: the asks dock opened no page stream: ' + JSON.stringify(await run('__lite.log.errors')))
      // Fishball's own question cards are drawn only in the manager's conversation: the card belongs to it.
      const own = card.kind === 'question' ? { ...card, sessionId: ASKS_LIVE.manager } : card
      await run(`asksProbe.deliver(${JSON.stringify({ managerSessionId: ASKS_LIVE.manager, cards: [own] })}), true`)
      if (!await wait(`document.querySelector('${ASKS_LIVE.pileToggle}')`)) throw new Error('fbtest: the pile did not draw: ' + JSON.stringify(await run(`({ errors: __lite.log.errors, seat: document.getElementById('${ASKS_LIVE.seat}')?.innerHTML.slice(0, 300), sources: typeof EventSource, warn: window.__fbWarn })`)))
      await run(`(() => { const toggle = document.querySelector('${ASKS_LIVE.pileToggle}'); if (toggle.getAttribute('${ASKS_LIVE.expanded}') !== 'true') toggle.click(); return true })()`)
      if (needsBox && !await wait(`(document.querySelector('#${ASKS_LIVE.seat} textarea')?.clientWidth ?? 0) > 0`)) throw new Error('fbtest: the answer box is not shown')
      const mouse = (x, y) => live.devtools.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, tab.sessionId)
      return {
        type: (text) => run(`(${typeInto})(${JSON.stringify(spec)}, ${JSON.stringify(text)})`),
        metrics: () => run('asksProbe.metrics()'),
        hover: async () => { const { centre } = await run('asksProbe.metrics()'); await mouse(centre.x, centre.y) },
        leave: () => mouse(1, 1),
        scroll: () => run(`(() => { const box = document.querySelector('#${ASKS_LIVE.seat} textarea'); box.scrollTop = box.scrollHeight; return box.scrollTop })()`),
        /** Poll until `check(metrics)` (a page-side predicate's source) holds; answers the last metrics. */
        until: async (check, budget = ASKS_LIVE.budgetMs) => {
          await wait(`(${check})(asksProbe.metrics())`, budget)
          return run('asksProbe.metrics()')
        },
        errors: () => run('__lite.log.errors'),
        /** Evaluate a page-side expression (a case's own probe). */
        evaluate: (expression) => run(expression),
        /** Save a PNG of the asks seat (the panel) to `file`, by DevTools Page.captureScreenshot clipped to it. */
        async screenshot(file) {
          const rect = await run(`(() => { const r = document.getElementById('${ASKS_LIVE.seat}').getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: Math.max(1, r.width), height: Math.max(1, r.height) } })()`)
          // An empty seat (nothing drawn) has no area to clip: the whole page is captured instead.
          const clip = rect.height > 1 ? { clip: { ...rect, scale: 1 } } : {}
          const { data } = await live.devtools.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, ...clip }, tab.sessionId)
          mkdirSync(path.dirname(file), { recursive: true })
          writeFileSync(file, Buffer.from(data, 'base64'))
          return file
        },
      }
    },
  }
}

export { BROWSER }
