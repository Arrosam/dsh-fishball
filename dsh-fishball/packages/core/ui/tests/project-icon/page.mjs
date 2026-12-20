/**
 * PI-PAGE rows: fishball-page (fishball-page/client.js) draws self-drawn icons. Requirements (the lead, 2026-12-20;
 * amenities/taskboard/docs/project-icon.md):
 * - the main view's reply avatar and the footer Fishball control use main's drawn icon (core's strip frame
 *   `mainIcon`, on fishball-ui's page stream service `fishballPageStream`) when present: <html
 *   data-fishball-drawn-icon="tile|glyph" data-fishball-drawn-icon-color data-fishball-drawn-icon-revision>, the
 *   footer button `data-fishball-nav-drawn`; else the fish / DSH's mark of the Logo theme as before;
 * - a Project conversation's avatar draws that Project's drawn icon from the synced projects record;
 * - the generated data: URL / CSS never carries unvalidated text (no '<script', on*, 'href', 'url(' from input).
 *
 * Techniques: DT (theme × mainIcon none / glyph / colour → root hooks and footer drawing), ST (none → A → B → none;
 * main → Project → synced change → Project without icon → main), EP (each malicious payload).
 * Level: fishball-page's real client in navPage (../support/nav-page.mjs), with a scripted page stream service,
 * DSH's ConfigForm for core's brandStyle, the page view's session services and an <html> that keeps inline
 * custom properties.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll } from 'fishball-test-helpers/react-shim'
import { AVATAR, DSH_MARK, FOOTER_LOGO, THEME } from '../support/brand.mjs'
import { withFishLogo } from '../support/brand-shell.mjs'
import { NAV_PAGE, navPage } from '../support/nav-page.mjs'
import { SEAM_PAGE_STREAM } from '../support/seam.mjs'
import { HOOK, ICON, INJECTED, MALICIOUS } from './constants.mjs'

const show = (v) => JSON.stringify(v)
const VIEW_SERVICE = 'fishballPageView'
const MAIN = NAV_PAGE.manager
const PROJECT = Object.freeze({ id: 'p_fbtest_icon', session: 'session-fishball-project-fbtest-icon', name: 'Icon Project', icon: 'rocket' })
const THEMES = Object.freeze([THEME.fishball, THEME.deepseek])

function store(initial) {
  let value = initial
  const listeners = new Set()
  return { getSnapshot: () => value, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) }, set(next) { value = next; for (const fn of [...listeners]) fn() } }
}
const catalog = (ids) => ({ ids: [...ids], phase: 'ready', projectionsBySession: {}, byId: Object.fromEntries(ids.map((id) => [id, { id, displayTitle: id, running: false, blank: false, updatedAt: 0, retainedBy: {} }])) })
const emptyEvents = () => { const snap = { entries: [], hasMore: false, revision: 0, change: { kind: 'replace', entries: [] } }; return { getSnapshot: () => snap, subscribe: () => () => {} } }
/** An <html> inline style that keeps custom properties (setProperty / removeProperty / getPropertyValue). */
function inlineStyle() {
  const values = new Map()
  return {
    values,
    setProperty(name, value) { if (value === null || String(value) === '') values.delete(String(name)); else values.set(String(name), String(value)) },
    removeProperty(name) { const old = values.get(String(name)) ?? ''; values.delete(String(name)); return old },
    getPropertyValue: (name) => values.get(String(name)) ?? '',
    getPropertyPriority: () => '',
  }
}
/** fishball-ui's page stream service as the seam names it: `subscribe(topic, {frame, health}) → unsubscribe`. */
function pageStream() {
  const subscribers = new Set()
  let last
  return {
    service: { subscribe(topic, handlers) { const one = { topic, handlers }; subscribers.add(one); if (topic === SEAM_PAGE_STREAM.topic.strip && last !== undefined) handlers.frame(last); return () => subscribers.delete(one) } },
    strip(frame) { last = frame; for (const one of [...subscribers]) if (one.topic === SEAM_PAGE_STREAM.topic.strip) one.handlers.frame(frame) },
    get count() { return subscribers.size },
  }
}

/**
 * One Fishball page: the Logo theme `style`, an optional first strip frame, the Project session listed, plus the
 * `sessions` ids (e.g. a task session for fishballPageView.openTask). `rootStyle` is <html>'s inline style.
 */
export async function iconPage(t, { style = THEME.fishball, mainIcon, sessions = [] } = {}) {
  const stream = pageStream()
  if (mainIcon !== undefined) stream.strip({ on: true, brandStyle: style, mainIcon })
  const style$ = inlineStyle()
  const provided = new Map()
  const current = store({ key: null })
  const form = store({ status: AVATAR.form.ready, value: { [AVATAR.field]: style }, revision: AVATAR.form.revision, writable: true })
  const page = await navPage(t, {
    react: withFishLogo,
    owner: { [FOOTER_LOGO.slot]: { wide: true } },
    primitives: { FISH_LOGO_PATH: AVATAR.dshPath, FISH_LOGO_VIEWBOX: AVATAR.dshViewBox, MarkdownText: ({ text }) => text },
    prepare(sandbox, ctx) {
      sandbox.document.documentElement.style = style$
      const native = ctx.configForms
      ctx.configForms = { get: (id) => (id === AVATAR.namespace ? form : native.get(id)) }
      // A Cordis client context's inject: the callback runs on a scope where the service is present.
      ctx.inject = (names, fn) => {
        const effects = []
        const inner = { ...ctx, get: (name) => (name === SEAM_PAGE_STREAM.client ? stream.service : undefined), effect(f) { const out = f(); effects.push(out); return out } }
        fn(inner)
        return { dispose() { for (const out of effects.splice(0)) { if (typeof out === 'function') out(); else out?.dispose?.() } } }
      }
      ctx.provide = (name, service) => { provided.set(name, service); return () => { if (provided.get(name) === service) provided.delete(name) } }
      const listed = [MAIN, PROJECT.session, ...sessions]
      const list = store(catalog(listed))
      // One stable binding per session, as DSH keeps it (a new object per read would re-render without end).
      const bindings = new Map(listed.map((id) => [id, { sessionId: id, eventSource: emptyEvents() }]))
      ctx.sessions = { list, binding: (id) => bindings.get(id), async archive() {}, async fork() {}, async create() {} }
      ctx.uiSession = { adapter: { current } }
      ctx.uiWorkspace = { openSession(id) { current.set({ key: id }) }, async archiveSession() {}, async startSession() {}, async forkSession() {} }
    },
  })
  assert.deepEqual(page.log.errors, [], 'page errors')
  const html = page.html
  // Re-baselined (sidebar Project sessions, 2026-12-20): the footer entry is retired; the return-to-main control
  // is the Project sessions list's main row, which still carries data-fishball-nav="fishball" (as FOOTER-LOGO).
  const footer = () => {
    const buttons = page.nodes().filter((n) => n.tag === 'button' && String(n.props[FOOTER_LOGO.kindHook]) === FOOTER_LOGO.kind)
    assert.equal(buttons.length, 1, 'main-row buttons: ' + buttons.length)
    assert.equal(String(buttons[0].props[HOOK.nav]), HOOK.navValue, 'the main row carries ' + HOOK.nav + '="' + HOOK.navValue + '"')
    return buttons[0]
  }
  return {
    page, stream, html, footer, rootStyle: style$,
    view: () => provided.get(VIEW_SERVICE),
    root: () => ({ mode: html.getAttribute(HOOK.root), color: html.getAttribute(HOOK.rootColor), revision: html.getAttribute(HOOK.rootRevision) }),
    styleValues: () => [...style$.values.values()],
    async strip(value) { stream.strip({ on: true, brandStyle: style, mainIcon: value }); await page.settle() },
    async restyle(next) { form.set({ ...form.getSnapshot(), value: { [AVATAR.field]: next } }); await page.settle() },
  }
}

const NONE = Object.freeze({ mode: null, color: null, revision: null })
const rootOf = (value) => (value.iconColor ? { mode: HOOK.mode.tile, color: value.iconColor, revision: String(value.iconRevision) } : { mode: HOOK.mode.glyph, color: null, revision: String(value.iconRevision) })
const nodesOf = (node) => findAll([node], () => true)
/** The footer control draws `value`'s glyph (its viewBox and shape tags), not the fish or DSH's mark. */
function assertFooterDrawn(p, value, why) {
  const button = p.footer()
  assert.ok(button.props[HOOK.navDrawn], why + ': ' + HOOK.navDrawn + ' missing')
  const nodes = nodesOf(button)
  const svg = nodes.filter((n) => n.tag === 'svg' && n.props.viewBox === value.drawnIcon.viewBox.join(' '))
  assert.equal(svg.length, 1, why + ': svgs with the icon viewBox: ' + svg.length)
  assert.deepEqual(findAll(svg, (n) => n.tag !== 'svg').map((n) => n.tag), value.drawnIcon.shapes.map((s) => s.tag), why + ': shapes')
  assert.deepEqual(nodes.filter((n) => n.props['data-primitive'] === DSH_MARK.primitive), [], why + ': DSH\'s mark drawn')
  assert.deepEqual(nodes.filter((n) => n.tag === 'path' && [AVATAR.fish.body, AVATAR.fish.eye].includes(n.props.d)), [], why + ': the fish drawn')
}
/** The footer control draws the Logo theme's mark: the fish, or DSH's FishLogo. */
function assertFooterLogo(p, theme, why) {
  const button = p.footer()
  assert.equal(button.props[HOOK.navDrawn], undefined, why + ': ' + HOOK.navDrawn + ' set')
  const nodes = nodesOf(button)
  const logos = nodes.filter((n) => n.props['data-primitive'] === DSH_MARK.primitive).length
  const fish = nodes.filter((n) => n.tag === 'path' && n.props.d === AVATAR.fish.body).length
  assert.deepEqual([logos, fish], theme === THEME.deepseek ? [1, 0] : [0, 1], why + ': [FishLogo, fish] drawn')
}
/** Every root style value decoded (data: URLs percent-decoded) holds nothing unvalidated. */
function assertCleanStyles(p, why) {
  for (const value of p.styleValues()) {
    const decoded = (() => { try { return decodeURIComponent(value) } catch { return value } })()
    const inner = decoded.replace(/^url\("?data:image\/svg\+xml,/, '').replace(/"?\)$/, '')
    assert.equal(inner.includes(INJECTED.marker), false, why + ': injected text in ' + decoded)
    assert.equal(/<script/i.test(inner), false, why + ': <script in ' + decoded)
    assert.equal(/\son[a-z]+\s*=/i.test(inner), false, why + ': an on* attribute in ' + decoded)
    assert.equal(/href/i.test(inner), false, why + ': href in ' + decoded)
    assert.equal(inner.includes(INJECTED.url), false, why + ': url( inside the SVG ' + decoded)
    const tags = [...inner.matchAll(/<([a-zA-Z][\w:-]*)/g)].map((m) => m[1])
    assert.deepEqual(tags.filter((tag) => !['svg', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon'].includes(tag)), [], why + ': an element outside the whitelist in ' + decoded)
  }
}

export function registerPageIconCases() {
  for (const theme of THEMES) {
    caseTest('PI-PAGE-DT-01', theme + ', none', 'Logo theme ' + theme + ', no main icon (no strip frame, then mainIcon null) → no drawn-icon root hooks, the footer control draws the theme\'s mark', async (c) => {
      const p = await iconPage(c, { style: theme })
      assert.deepEqual(p.root(), NONE, 'no strip frame')
      assertFooterLogo(p, theme, 'no strip frame')
      await p.strip(null)
      assert.deepEqual(p.root(), NONE, 'mainIcon null')
      assertFooterLogo(p, theme, 'mainIcon null')
    })
    for (const [kind, value] of [['colour', ICON.colored('mint', 3)], ['no colour', ICON.glyph(4)]]) {
      caseTest('PI-PAGE-DT-01', theme + ', ' + kind, 'Logo theme ' + theme + ', main icon with ' + kind + ' → <html ' + HOOK.root + '=' + (value.iconColor ? 'tile ' + HOOK.rootColor + '=' + value.iconColor : 'glyph (no colour hook)') + ' ' + HOOK.rootRevision + '=' + value.iconRevision + '>, and the footer control draws the icon with ' + HOOK.navDrawn, async (c) => {
        const p = await iconPage(c, { style: theme, mainIcon: value })
        assert.deepEqual(p.root(), rootOf(value))
        assertFooterDrawn(p, value, kind)
        assert.ok(p.styleValues().length > 0, 'no avatar drawing data on the root')
        assertCleanStyles(p, kind)
      })
    }
  }
  caseTest('PI-PAGE-ST-01', 'live main icon', 'main view: none → A (tile) → B (glyph) → null → A again, live from the strip topic with no slot re-registration; the Logo theme change to deepseek while an icon shows keeps the icon; null then shows DSH\'s mark', async (c) => {
    const p = await iconPage(c)
    const registrations = p.page.log.registrations.length
    const a = ICON.colored('blue', 1)
    const b = ICON.six(2)
    const glyph = ICON.glyph(3)
    for (const [label, value] of [['A', a], ['six-tag icon', b], ['B', glyph]]) {
      await p.strip(value)
      assert.deepEqual(p.root(), rootOf(value), label)
      assertFooterDrawn(p, value, label)
    }
    await p.strip(null)
    assert.deepEqual(p.root(), NONE, 'null')
    assertFooterLogo(p, THEME.fishball, 'null')
    assert.deepEqual(p.styleValues(), [], 'avatar data left on the root')
    await p.strip(a)
    await p.restyle(THEME.deepseek)
    assert.deepEqual(p.root(), rootOf(a), 'deepseek theme with an icon')
    assertFooterDrawn(p, a, 'deepseek theme with an icon')
    await p.strip(null)
    assertFooterLogo(p, THEME.deepseek, 'deepseek theme, null')
    assert.equal(p.page.log.registrations.length, registrations, 'slots re-registered')
  })
  for (const [label, value] of MALICIOUS) {
    caseTest('PI-PAGE-SEC-01', label, 'main icon with ' + label + ' → no drawn-icon root hooks, no avatar data, the footer draws the fish; no injected text anywhere', async (c) => {
      const p = await iconPage(c, { mainIcon: value })
      assert.deepEqual(p.root(), NONE)
      assertFooterLogo(p, THEME.fishball, label)
      assertCleanStyles(p, label)
      assert.deepEqual(p.styleValues(), [], 'avatar data from a refused icon')
      const texts = nodesOf(p.footer()).flatMap((n) => Object.values(n.props).filter((v) => typeof v === 'string'))
      assert.deepEqual(texts.filter((v) => v.includes(INJECTED.marker)), [], 'injected text in the footer')
    })
  }

  /** syncProjects([record]) then openProjectSession of that Project (name, built-in icon, no icon fields). */
  const record = (fields = {}) => ({ id: PROJECT.id, name: PROJECT.name, icon: PROJECT.icon, projectSessionId: PROJECT.session, ...fields })
  async function openProject(p, fields) {
    await p.view().syncProjects([record(fields)])
    const opened = await p.view().openProjectSession({ projectId: PROJECT.id, sessionId: PROJECT.session, name: PROJECT.name, icon: PROJECT.icon })
    await p.page.settle()
    assert.equal(opened, true, 'openProjectSession refused')
  }
  caseTest('PI-PAGE-PROJ-01', 'Project avatar', 'main shows icon M; a Project opened whose synced record carries drawn icon P (violet) → the root hooks are P\'s (tile, violet, its revision), not M\'s; a synced record with a new icon Q (no colour) → glyph and Q\'s revision; a record without a drawn icon → no drawn hooks (its built-in icon); back to main → M\'s', async (c) => {
    const m = ICON.colored('mint', 1)
    const p = await iconPage(c, { mainIcon: m })
    assert.deepEqual(p.root(), rootOf(m), 'main')
    const pIcon = ICON.colored('violet', 7)
    await openProject(p, pIcon)
    assert.deepEqual(p.root(), rootOf(pIcon), 'the Project\'s icon')
    assertCleanStyles(p, 'the Project\'s icon')
    const q = ICON.glyph(8)
    await p.view().syncProjects([record(q)])
    await p.page.settle()
    assert.deepEqual(p.root(), rootOf(q), 'the synced new icon')
    await p.view().syncProjects([record({ drawnIcon: null, iconColor: null, iconRevision: 9 })])
    await p.page.settle()
    assert.deepEqual(p.root(), NONE, 'a record without a drawn icon')
    await p.page.press(p.footer())
    assert.deepEqual(p.root(), rootOf(m), 'back to main')
  })
  caseTest('PI-PAGE-PROJ-02', 'Project without icon, main with', 'a Project whose record has no drawn icon never shows main\'s icon in its conversation (no drawn hooks)', async (c) => {
    const p = await iconPage(c, { mainIcon: ICON.colored('amber', 2) })
    await openProject(p, {})
    assert.deepEqual(p.root(), NONE)
  })
  for (const [label, value] of MALICIOUS.slice(0, 8)) {
    caseTest('PI-PAGE-PROJ-SEC-01', label, 'a Project record with ' + label + ' → no drawn hooks in its conversation and no injected text on the root', async (c) => {
      const p = await iconPage(c)
      await openProject(p, value)
      assert.deepEqual(p.root(), NONE)
      assertCleanStyles(p, label)
    })
  }
}