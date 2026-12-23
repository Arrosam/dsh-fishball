// Project tile entry and the Project-rooted board (taskboard-project-entry, task t_a1713665), written from the
// owner-approved requirements alone (black-box over the rendered Task board tab): a Home Project tile is one native
// button entering its Project (verified Project-session lookup for an active non-Default Project; main is Default's
// session, so the Default tile keeps main's board at its root; an archived tile opens its board place; starting / start-failed /
// legacy stay put with an inline line), each tile named for what its press does, one hover face on the tile itself (the
// main theme colour the page publishes on <html> as --fishball-theme, which the board binds as --fb-tb-theme, else
// #EC0A6E, mixed 30% into the tile's own background, measured in Chromium),
// and the tab on a Project's own Project session shows the board rooted at that Project. EP / BVA / DT / ST.
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { stopBrowser } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { deferred } from 'fishball-test-helpers/wait'
import { parseColour } from 'fishball-test-helpers/wcag'
import { BOUND, FIXTURE, HOME, HOOK, THEME, V3 } from './view/constants.mjs'
import { boardTab, inChromium, session, task, themed } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { callShape, callsTo, installPageView, okJson, patchedFrame, refused, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { accessibleName, activate, archivedDisclosure, ensurePicker, headerIconTrigger, norm, optionForIcon, projectEntryNode, show, visibleText } from './view/tbui-readers.mjs'
import { crumbs, tilesOf, tr, zoneOf } from './view/board-readers.mjs'
import { MAIN_THEME, near, publishTheme, srgbMix } from './view/theme-readers.mjs'

/** The requirement's contract (hooks, classes, copy and routes); test data, not read from the client. */
const PTE = Object.freeze({
  hook: Object.freeze({
    action: 'data-fishball-action', projectLine: 'data-fishball-project-line', foreign: 'data-fishball-foreign', back: 'back',
    removed: Object.freeze(['data-fishball-home-session', 'data-fishball-tile-icon']),
    archivedBanner: 'data-fishball-archived-banner',
  }),
  action: Object.freeze({ enter: 'enter-project', retryStart: 'retry-start', back: 'back' }),
  cls: Object.freeze({
    wrap: 'fb-tb-tile-wrap', tiles: 'fb-tb-tiles', tile: 'fb-tb-tile', header: 'fb-tb-project-header',
    removed: Object.freeze(['fb-tb-session-shortcut', 'fb-tb-tile-icon-button', 'fb-tb-tile-shortcut-on']),
  }),
  copy: Object.freeze({
    en: Object.freeze({
      openOf: (name) => 'Open Project session: ' + name,
      starting: (name) => name + '’s Project session is starting. Open it again once it is ready.',
      startFailed: (name) => name + '’s Project session has not started. Retry start, then open it.',
      unavailable: (name) => 'Not done: ' + name + ' has no Project session to open.',
      openUnavailable: 'Not done: this Project session is not available right now.',
      retryStart: 'Retry start', needsYou: 'Needs you',
    }),
    zh: Object.freeze({ openOf: (name) => '打开项目会话：' + name }),
  }),
  /** A not-openable tile's state word, after its name and the board's text separator (R11). */
  state: Object.freeze({
    en: Object.freeze({ starting: 'Starting', startFailed: 'Start failed', unavailable: 'Unavailable' }),
    zh: Object.freeze({ starting: '启动中', startFailed: '启动失败', unavailable: '不可用' }),
  }),
  textSeparator: ' · ',
  /**
   * The tile's hover face (R12, docs/project-icon.md, main-session appearance): color-mix(in srgb, var(--fb-tb-theme,
   * #EC0A6E) 30%, <the tile's resting background>). The main theme colour is what the page publishes on <html> as
   * --fishball-theme (the root binds --fb-tb-theme to it); the Default Project's drawing colour no longer decides it.
   */
  hover: Object.freeze({
    share: MAIN_THEME.share, themeVar: MAIN_THEME.boardVar, fallback: MAIN_THEME.fallback, noImage: 'none', state: 'hover',
    /** The theme the page publishes (a custom hex, lowercase as fishball-page writes the accent). */
    published: '#0891b2',
    /** Default's drawn icon colour (palette key violet, seed #8756cb): a distractor that must not become the theme. */
    defaultColor: Object.freeze({ key: 'violet', seed: '#8756cb' }),
    drawnIcon: Object.freeze({ viewBox: Object.freeze([0, 0, 24, 24]), shapes: Object.freeze([Object.freeze({ tag: 'circle', attrs: Object.freeze({ cx: '12', cy: '12', r: '8', fill: 'none', stroke: 'currentColor' }) })]) }),
    /** Tile paint that hover must leave alone (everything but background-color). */
    unchanged: Object.freeze(['background-image', 'box-shadow', 'outline-style', 'outline-width', 'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style', 'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color', 'border-radius']),
    handlers: Object.freeze(['onMouseEnter', 'onMouseOver', 'onMouseLeave', 'onMouseOut', 'onPointerEnter', 'onPointerOver', 'onPointerLeave', 'onPointerOut']),
  }),
  role: Object.freeze({ alert: 'alert', status: 'status' }),
  header: Object.freeze({ slot: 'conversation.session.header.actions', id: 'fishball-taskboard' }),
  other: 'session-fbtest-pte-someone-else',
  sid: Object.freeze({ alpha: 'session-fbtest-pte-alpha-verified', beta: 'session-fbtest-pte-beta-verified' }),
  focusable: Object.freeze(['button', 'a', 'input', 'select', 'textarea', 'summary']),
})

// ------------------------------------------------------------------------------- the fixture (test data)
const DEFAULT = tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true, icon: 'folder' })
const alpha = tbuiProject('p_pte_alpha', 'Alpha lab', { icon: 'rocket', running: true })
const kid = tbuiProject('p_pte_kid', 'Kid bench', { parent: alpha, icon: 'flag' })
const grand = tbuiProject('p_pte_grand', 'Grand shelf', { parent: kid, icon: 'book' })
const beta = tbuiProject('p_pte_beta', 'Beta bench', { icon: 'flag' })
const starting = tbuiProject('p_pte_starting', 'Starting bay', { icon: 'book', status: 'starting' })
const failed = tbuiProject('p_pte_failed', 'Failed bay', { icon: 'wrench', status: 'start-failed' })
const legacy = tbuiProject('p_pte_legacy', 'Legacy bay', { icon: 'flask', legacy: true })
const archived = tbuiProject('p_pte_archived', 'Archived bay', { icon: 'flag', archived: true })
const ROOTS = [DEFAULT, alpha, beta, starting, failed, legacy]
const ALL = [...ROOTS, kid, grand, archived]
const review = (n) => ({ id: 'r_fbtest_pte_' + n, whatToReview: 'fbtest review', howToVerify: 'fbtest verify', createdAt: 1 })
/** Alpha's subtree: one awaiting review (Needs you 1), one running in Kid bench; Beta one in progress. */
const TASKS = () => [
  task(1, { project: alpha, status: 'awaiting_review', review: review(1) }),
  task(2, { project: kid, status: 'in_progress', sessions: [session(FIXTURE.sessionId(2), { state: 'running' })] }),
  task(3, { project: beta, status: 'in_progress' }),
]
const frameOf = (projects = ALL, tasks = TASKS(), revision = 1) => tbuiFrame(tasks, projects, { revision })

// ------------------------------------------------------------------------------- readers
const classesOf = (n) => String(n?.props?.className ?? '').split(/\s+/).filter(Boolean)
const hasClass = (n, name) => classesOf(n).includes(name)
const tileOf = (tab, id) => tilesOf(tab).find((n) => String(n.props?.[V3.hook.project]) === id) ?? null
const projectsZone = (tab) => zoneOf(tab, HOME.zone.projects)
const onHome = (tab) => Boolean(projectsZone(tab)) && tab.byAttr(V3.hook.breadcrumb).length === 0
const lookups = (tab, from = 0) => callsTo(tab, TBUI.route.session, from)
/** The Projects zone's inline line(s): [data-fishball-project-line] inside the zone. */
const zoneLines = (tab) => (projectsZone(tab) ? tab.byAttr(PTE.hook.projectLine, undefined, [projectsZone(tab)]) : [])
const lineNotices = (tab) => findAll(zoneLines(tab), (n) => n.props?.role === PTE.role.alert || n.props?.role === PTE.role.status)
const lineText = (tab) => norm(zoneLines(tab).map(textOf).join(' '))
const heading = (tab) => norm(textOf(findAll(tab.tree(), (n) => n.tag === 'h2')[0] ?? { children: [] }))
const backs = (tab) => tab.action(PTE.action.back)
/** Open the Archived (1) disclosure and press the archived entry for `p`: a move to its read-only board place. */
async function visitArchived(tab, p = archived) {
  await activate(tab, archivedDisclosure(tab, 1), 'Archived (1)')
  await tab.press(projectEntryNode(tab, p), p.name)
}

/** A board frame whose Default Project has a drawn icon in PTE.hover.defaultColor (which must not theme the board). */
const themedFrame = () => {
  const frame = frameOf()
  const { drawnIcon, defaultColor } = PTE.hover
  return { ...frame, projects: frame.projects.map((p) => (p.id === DEFAULT.id ? { ...p, drawnIcon, iconColor: defaultColor.key, iconRevision: 1 } : p)) }
}
// Self-contained page function: the tile's paint, its ::before/::after content, the theme colour it inherits and the
// document's element count.
const READ_TILE = ({ tile, props, themeVar }) => {
  const el = document.querySelector(tile)
  const cs = getComputedStyle(el)
  return {
    count: document.querySelectorAll('*').length, theme: cs.getPropertyValue(themeVar).trim(), background: cs.getPropertyValue('background-color'),
    paint: Object.fromEntries(props.map((p) => [p, cs.getPropertyValue(p)])), before: getComputedStyle(el, '::before').content, after: getComputedStyle(el, '::after').content,
  }
}
/**
 * Render `tab` in `theme` and read Alpha's tile at rest and with :hover forced, with `published` (a hex) set on
 * <html> as --fishball-theme the way fishball-page publishes it, or nothing published (`null`).
 */
async function tileHoverReads(tab, theme, published) {
  const tile = 'button.' + PTE.cls.tile + '[' + V3.hook.project + '="' + alpha.id + '"]'
  const arg = { tile, props: PTE.hover.unchanged, themeVar: PTE.hover.themeVar }
  return inChromium(themed(tab, theme), { theme, width: BOUND.tabPx, reducedMotion: true }, async (page) => {
    await publishTheme(page, published)
    const rest = await page.evaluate(READ_TILE, arg)
    await page.forcePseudo(tile, [PTE.hover.state])
    return { rest, hover: await page.evaluate(READ_TILE, arg) }
  })
}

async function home(c, { frame = frameOf(), service = true, ...options } = {}) {
  const tab = await boardTab(c, { open: null, ...options })
  const pageView = service ? installPageView(tab) : null
  await tab.deliver(frame)
  return { tab, pageView }
}
const verified = (sid) => (call) => ({ status: TBUI.http.ok, json: { ok: true, projectId: new URL(call.url).searchParams.get('projectId'), sessionId: sid } })
/** The tab's conversation-header checklist entry mounted for `sessionId`. */
function mountHeader(tab, sessionId) {
  const entry = tab.world.entries(PTE.header.slot).find((e) => e.options.id === PTE.header.id || e.options.key === PTE.header.id)
  assert.ok(entry, 'the task board registers its header entry')
  const key = 'pte-header-' + sessionId
  tab.world.shim.mount(key, () => tab.world.renderEntry(entry, { sessionId }))
  return { buttons: () => findAll(tab.world.shim.treeOf(key) ?? [], (n) => n.tag === HOOK.button), unmount: () => tab.world.shim.unmountRoot(key) }
}
/** Board stays put: still Home, the tiles drawn, no Project page, no open. */
function assertStayed(tab, pageView, opens, label) {
  assert.ok(onHome(tab), label + ': the board stays on Home')
  assert.ok(tileOf(tab, alpha.id), label + ': the tiles are still drawn')
  if (pageView) assert.equal(pageView.openCalls.length, opens, label + ': no Project session opened')
}

export function registerProjectTileEntry() {
  after(stopBrowser)
  // ================================================================ R1: one native button per tile, one Tab stop
  caseTest('PTE-EP-01', 'one native button per tile', 'R1 EP over root tiles (Default, active, active idle, starting, start-failed, legacy) and the archived entry: each li.fb-tb-tile-wrap holds exactly one tile (the root\'s item also the list beneath it), a native <button> carrying data-fishball-project=<id> (data-fishball-action=enter-project on root tiles) that holds the icon, name, counts, needs badge and child summary; nothing inside it is focusable and it has no negative tabIndex (one Tab stop); no chevron shortcut (data-fishball-home-session, fb-tb-session-shortcut), no tile icon overlay (data-fishball-tile-icon, fb-tb-tile-icon-button), no fb-tb-tile-shortcut-on anywhere, nor in the style sheet', async (c) => {
    const { tab } = await home(c)
    const check = (tile, id, label) => {
      assert.ok(tile, label + ': drawn')
      assert.equal(tile.tag, 'button', label + ': a native button')
      assert.equal(String(tile.props[V3.hook.project]), id, label + ': data-fishball-project')
      const inner = findAll([tile], (n) => n !== tile && (PTE.focusable.includes(n.tag) || n.props?.role === 'button' || (n.props?.tabIndex !== undefined && Number(n.props.tabIndex) >= 0)))
      assert.deepEqual(inner.map((n) => n.tag), [], label + ': nothing focusable inside the tile')
      assert.ok(!(Number(tile.props.tabIndex) < 0), label + ': the tile is itself a Tab stop')
      assert.ok(tile.props.disabled !== true, label + ': enabled')
      const wraps = tab.walk().filter(({ node }) => node.tag === 'li' && hasClass(node, PTE.cls.wrap) && (node.children ?? []).includes(tile))
      assert.equal(wraps.length, 1, label + ': inside one li.' + PTE.cls.wrap)
      // Default is the tree's root node (owner, 2026-12-22): its item also holds the list of the tiles beneath it.
      const beside = (wraps[0].node.children ?? []).filter((ch) => ch !== tile && (typeof ch !== 'string' || ch.trim() !== ''))
      assert.deepEqual(beside.map((n) => n.tag), id === DEFAULT.id ? ['ul'] : [], label + ': beside the tile button only the root\'s branch')
      for (const cls of PTE.cls.removed) assert.ok(!hasClass(wraps[0].node, cls), label + ': no ' + cls)
    }
    for (const p of ROOTS) {
      const tile = tileOf(tab, p.id)
      check(tile, p.id, p.name)
      assert.equal(tile.props[PTE.hook.action], PTE.action.enter, p.name + ': data-fishball-action=enter-project')
    }
    // The whole card lives inside the one button: icon, name, counts, needs badge and the child-Project summary.
    const a = tileOf(tab, alpha.id)
    assert.ok(findAll([a], (n) => n.tag === 'svg').length >= 1, 'Alpha: its icon inside the button')
    assert.ok(visibleText(tab, a).includes(alpha.name) && visibleText(tab, a).includes(kid.name), 'Alpha: name and child summary inside the button: ' + show(visibleText(tab, a)))
    assert.ok(findAll([a], (n) => n.props?.[HOME.hook.needs] !== undefined).length === 1, 'Alpha: the needs badge inside the button')
    assert.ok(findAll([a], (n) => n.props?.[HOME.hook.count] !== undefined).length >= 1, 'Alpha: its counts inside the button')
    await activate(tab, archivedDisclosure(tab, 1), 'Archived (1)')
    check(projectEntryNode(tab, archived), archived.id, 'archived entry')
    for (const hook of PTE.hook.removed) assert.deepEqual(tab.byAttr(hook), [], 'no ' + hook + ' anywhere')
    for (const cls of PTE.cls.removed) {
      assert.deepEqual(tab.walk().filter(({ node }) => hasClass(node, cls)), [], 'no node wears ' + cls)
      assert.ok(!tab.sheets().join('\n').includes(cls), 'the style sheet has no ' + cls + ' rule')
    }
  })

  // ================================================================ R4: accessible names
  for (const lang of ['en', 'zh']) {
    caseTest('PTE-EP-02', 'tile names ' + lang, '(' + lang + ') R4: an active non-Default tile\'s aria-label starts with "' + PTE.copy[lang].openOf('<name>') + '" followed by its summary (tally, Needs you count, child names); the Default tile is named the same way ("' + PTE.copy[lang].openOf(DEFAULT.name) + '"); an archived tile is named by the plain name (no "open session" prefix)', async (c) => {
      const { tab } = await home(c, { lang })
      const label = (node) => String(node?.props?.['aria-label'] ?? '')
      const a = label(tileOf(tab, alpha.id))
      const prefix = PTE.copy[lang].openOf(alpha.name)
      assert.ok(a.startsWith(prefix), 'Alpha label starts with the open-session phrase: ' + show(a))
      const rest = a.slice(prefix.length)
      assert.ok(rest.includes(kid.name), 'followed by the child names: ' + show(a))
      assert.ok(rest.includes('1'), 'followed by the counts: ' + show(a))
      if (lang === 'en') assert.ok(rest.includes(PTE.copy.en.needsYou), 'followed by the Needs you count: ' + show(a))
      const b = label(tileOf(tab, beta.id))
      assert.ok(b.startsWith(PTE.copy[lang].openOf(beta.name)), 'Beta (active, idle) label: ' + show(b))
      const d = label(tileOf(tab, DEFAULT.id))
      assert.ok(d.startsWith(PTE.copy[lang].openOf(DEFAULT.name)), 'Default label starts with the open-session phrase: ' + show(d))
      await activate(tab, archivedDisclosure(tab, 1), 'Archived (1)')
      const z = label(projectEntryNode(tab, archived)) || accessibleName(tab, projectEntryNode(tab, archived))
      assert.equal(z, archived.name, 'an archived tile is named by its plain name')
    })
  }

  // R11 decision table: a tile's accessible name over projectSessionStatus (active / starting / start-failed /
  // missing) × archived × Default (named "open" like any openable tile). "open": the Open Project session phrase; "plain": the bare name; a state key: the
  // name, the text separator, then that state's word (never the open phrase).
  const named = (id, name, options) => tbuiProject('p_pte_name_' + id, name, options)
  const NAMES = [
    ['active running', named('run', 'Run nook', { running: true }), 'open'],
    ['active idle', named('idle', 'Idle nook'), 'open'],
    ['starting', named('starting', 'Start nook', { status: 'starting' }), 'starting'],
    ['start-failed', named('failed', 'Fail nook', { status: 'start-failed' }), 'startFailed'],
    ['missing status (sessionless)', named('legacy', 'Bare nook', { legacy: true }), 'unavailable'],
    ['archived active', named('arch', 'Shelf nook', { archived: true }), 'plain'],
    ['archived starting', named('arch_start', 'Shelf start', { archived: true, status: 'starting' }), 'plain'],
    ['archived start-failed', named('arch_failed', 'Shelf failed', { archived: true, status: 'start-failed' }), 'plain'],
    ['archived sessionless', named('arch_legacy', 'Shelf bare', { archived: true, legacy: true }), 'plain'],
    ['Default (active status, no session)', DEFAULT, 'open'],
  ]
  for (const lang of ['en', 'zh']) {
    for (const [label, p, kind] of NAMES) {
      const openPhrase = PTE.copy[lang].openOf('')
      const expected = kind === 'open' ? PTE.copy[lang].openOf(p.name) : kind === 'plain' ? p.name : p.name + PTE.textSeparator + PTE.state[lang][kind]
      caseTest('PTE-DT-04', label + ' ' + lang, '(' + lang + ') R11 DT (' + label + '): the tile\'s aria-label starts with "' + expected + '"' + (kind === 'open' ? '' : ' and never with "' + openPhrase + '"'), async (c) => {
        const { tab } = await home(c, { lang, frame: frameOf([DEFAULT, p]) })
        if (p.archived) await activate(tab, archivedDisclosure(tab, 1), 'Archived (1)')
        const name = String((p.archived ? projectEntryNode(tab, p) : tileOf(tab, p.id))?.props?.['aria-label'] ?? '')
        assert.ok(name.startsWith(expected), label + ': ' + show(name))
        if (kind !== 'open') assert.ok(!name.startsWith(openPhrase), label + ': no open phrase: ' + show(name))
      })
    }
  }

  // ================================================================ R12: the tile's own hover face
  // PTE-EP-06 (rewritten, owner decision 2026-12-21): was a stylesheet string match of color-mix(var(--fb-tb-accent) 30%,
  // ...); the face now follows the main theme colour and is measured as computed colours in Chromium. Main-session
  // appearance: the theme is the page's published --fishball-theme on <html>, no longer the Default Project's drawing
  // colour set on the board root (the frame keeps a violet Default drawing as a distractor).
  tr('PTE-EP-06', 'tile hover face', 'R12 EP (the page publishes --fishball-theme ' + PTE.hover.published + ' on <html> | nothing published) x (light | dark DSH theme), with the Default Project drawn ' + PTE.hover.defaultColor.key + ', measured in Chromium with :hover forced on Alpha\'s tile: the tile inherits --fb-tb-theme = the published colour (empty when unpublished); the hovered background-color is color-mix(in srgb, <theme> 30%, <the tile\'s resting background-color>) where <theme> is the published colour or, unpublished, ' + PTE.hover.fallback + ' (never the Default drawing ' + PTE.hover.defaultColor.seed + '), and differs from the rest colour; background-image is none at rest and on hover; hover adds no element, changes no ::before/::after content, border, outline, box-shadow or radius; no tile carries a hover handler', async (c) => {
    const rests = []
    for (const theme of [THEME.light, THEME.dark]) {
      const { tab } = await home(c, { frame: themedFrame() })
      for (const tile of tilesOf(tab)) {
        assert.deepEqual(PTE.hover.handlers.filter((name) => tile.props?.[name] !== undefined), [], String(tile.props[V3.hook.project]) + ': no hover handler')
      }
      const reads = { published: await tileHoverReads(tab, theme, PTE.hover.published), unpublished: await tileHoverReads(tab, theme, null) }
      assert.equal(reads.published.rest.theme.toLowerCase(), PTE.hover.published, theme.id + ': the tile inherits the published theme as --fb-tb-theme')
      assert.equal(reads.unpublished.rest.theme, '', theme.id + ': --fb-tb-theme is unset while nothing is published (not the Default drawing colour)')
      for (const [partition, colour] of [['published', PTE.hover.published], ['unpublished', PTE.hover.fallback]]) {
        const { rest, hover } = reads[partition]
        const label = theme.id + ' theme ' + partition
        const restColour = parseColour(rest.background)
        const want = srgbMix(parseColour(colour), restColour, PTE.hover.share)
        const got = parseColour(hover.background)
        assert.ok(near(got, want), label + ': hovered ' + hover.background + ' is ' + colour + ' at 30% over the resting ' + rest.background + ' (' + show(want) + ')')
        assert.ok(!near(got, restColour), label + ': the hovered background differs from the rest colour ' + rest.background)
        for (const [state, r] of [['rest', rest], ['hover', hover]]) assert.equal(r.paint['background-image'], PTE.hover.noImage, label + ': no background-image at ' + state)
        assert.equal(hover.count, rest.count, label + ': hover adds no element')
        assert.deepEqual([hover.before, hover.after], [rest.before, rest.after], label + ': no ::before/::after content change')
        assert.deepEqual(PTE.hover.unchanged.filter((p) => hover.paint[p] !== rest.paint[p]), [], label + ': hover changes only background-color: ' + show([rest.paint, hover.paint]))
      }
      rests.push(reads.published.rest.background)
    }
    assert.notEqual(rests[0], rests[1], 'the dark DSH theme paints a different resting tile than light: ' + show(rests))
  })

  // ================================================================ R2: active tile → verified lookup → page open
  caseTest('PTE-ST-01', 'active tile opens its Project session', 'R2: pressing the active Alpha tile sends exactly one GET project-session?projectId=<alpha> (no other request) and, on {ok:true, projectId: alpha, sessionId}, calls fishballPageView.openProjectSession({projectId, sessionId, name, icon}) once; no line; the board stays on Home (no in-board Project page); Beta (active, not running) opens its own verified session', async (c) => {
    const { tab, pageView } = await home(c)
    tab.answer(TBUI.route.session, verified(PTE.sid.alpha))
    const from = tab.fetches().length
    await tab.press(tileOf(tab, alpha.id), 'Alpha tile')
    assert.deepEqual(tab.fetches().slice(from).map((call) => [call.method, call.path, new URL(call.url).search]), [['GET', TBUI.route.session, '?projectId=' + encodeURIComponent(alpha.id)]], 'one lookup and nothing else')
    assert.deepEqual(pageView.openCalls, [{ projectId: alpha.id, sessionId: PTE.sid.alpha, name: alpha.name, icon: alpha.icon }], 'the verified target opened')
    assert.deepEqual(zoneLines(tab), [], 'no line on success')
    assertStayed(tab, null, 0, 'success')
    tab.answer(TBUI.route.session, verified(PTE.sid.beta))
    await tab.press(tileOf(tab, beta.id), 'Beta tile')
    assert.deepEqual(pageView.openCalls.at(-1), { projectId: beta.id, sessionId: PTE.sid.beta, name: beta.name, icon: beta.icon }, 'Beta opens its own session')
    assert.equal(lookups(tab, from).length, 2, 'one lookup per press')
  })

  // R2 decision table over the lookup answer and the page service.
  const WITH_CODE = (code, status = TBUI.http.conflict) => ({ answer: () => refused(code, status), code })
  const NO_CODE = (answer) => ({ answer, code: null })
  const REFUSALS = [
    ['server refusal 409 with code', WITH_CODE(TBUI.code.sessionUnavailable)],
    ['server 503 with code', WITH_CODE(TBUI.code.sessionUnavailable, TBUI.http.unavailable)],
    ['server code in upper case', { answer: () => refused('PROJECT-ARCHIVED'), code: TBUI.code.archived }],
    ['mismatched projectId', NO_CODE(() => ({ status: TBUI.http.ok, json: { ok: true, projectId: beta.id, sessionId: PTE.sid.beta } }))],
    ['blank sessionId', NO_CODE(() => ({ status: TBUI.http.ok, json: { ok: true, projectId: alpha.id, sessionId: '   ' } }))],
    ['empty sessionId', NO_CODE(() => ({ status: TBUI.http.ok, json: { ok: true, projectId: alpha.id, sessionId: '' } }))],
    ['missing sessionId', NO_CODE(() => ({ status: TBUI.http.ok, json: { ok: true, projectId: alpha.id } }))],
    ['non-string sessionId', NO_CODE(() => ({ status: TBUI.http.ok, json: { ok: true, projectId: alpha.id, sessionId: 7 } }))],
    ['ok false without code', NO_CODE(() => ({ status: TBUI.http.ok, json: { ok: false, projectId: alpha.id, sessionId: PTE.sid.alpha } }))],
    ['malformed body', NO_CODE(() => ({ status: TBUI.http.ok, text: 'not json' }))],
    ['network failure', NO_CODE(() => 'reject')],
  ]
  for (const [label, { answer, code }] of REFUSALS) {
    caseTest('PTE-DT-01', label, 'R2 DT (' + label + '): Alpha\'s single lookup is refused: no openProjectSession, the board stays on Home, and an alert line [data-fishball-project-line] inside the Projects zone shows ' + (code ? 'the code lowercased (' + code + ')' : 'the openProjectUnavailable copy') + '; never falls back to main', async (c) => {
      const { tab, pageView } = await home(c)
      tab.answer(TBUI.route.session, answer)
      const from = tab.fetches().length
      await tab.press(tileOf(tab, alpha.id), 'Alpha tile')
      assert.equal(lookups(tab, from).length, 1, 'one lookup')
      assertStayed(tab, pageView, 0, label)
      assert.equal(zoneLines(tab).length, 1, 'one line in the Projects zone')
      assert.ok(lineNotices(tab).some((n) => n.props.role === PTE.role.alert), 'the line is an alert')
      const text = lineText(tab)
      if (code) {
        assert.ok(text.includes(code), 'the lowercase code: ' + show(text))
        assert.ok(!text.includes(code.toUpperCase()), 'never upper case: ' + show(text))
      } else assert.ok(text.includes(PTE.copy.en.openUnavailable), 'the unavailable copy: ' + show(text))
    })
  }
  const SERVICE = [
    ['page refuses (false)', { openResult: false }],
    ['page throws', { throwOpen: true }],
    ['page answers a non-true value', { openResult: () => 'yes' }],
    ['no page service', null],
  ]
  for (const [label, service] of SERVICE) {
    caseTest('PTE-DT-01', label, 'R2 DT (' + label + '): a verified answer the page does not open leaves the board on Home with the openProjectUnavailable alert line in the Projects zone', async (c) => {
      const { tab, pageView } = await home(c, { service: service !== null })
      if (pageView) Object.assign(pageView, service)
      tab.answer(TBUI.route.session, verified(PTE.sid.alpha))
      await tab.press(tileOf(tab, alpha.id), 'Alpha tile')
      assert.equal(lookups(tab).length, 1, 'one lookup')
      if (pageView) assert.equal(pageView.openCalls.length, 1, 'the page was asked once')
      assertStayed(tab, null, 0, label)
      assert.ok(lineNotices(tab).some((n) => n.props.role === PTE.role.alert), 'an alert line in the Projects zone')
      assert.ok(lineText(tab).includes(PTE.copy.en.openUnavailable), 'the unavailable copy: ' + show(lineText(tab)))
    })
  }

  // ================================================================ R3: one lookup in flight
  caseTest('PTE-ST-02', 'one lookup in flight', 'R3 ST: while Alpha\'s lookup is pending, a second press (awaited) and two synchronous activations (Enter then Space) start no further lookup and open nothing; once it answers the page opens once; a later press starts a new lookup; after a refused lookup the next press looks up again and success clears the line', async (c) => {
    const { tab, pageView } = await home(c)
    let pending = deferred()
    tab.answer(TBUI.route.session, () => pending.promise)
    const tile = () => tileOf(tab, alpha.id)
    await tab.press(tile(), 'first press')
    await tab.press(tile(), 'second press')
    const event = { preventDefault() {}, stopPropagation() {} }
    tile().props.onClick({ ...event, currentTarget: tile(), target: tile() })
    tile().props.onClick({ ...event, currentTarget: tile(), target: tile() })
    await tab.settle()
    assert.equal(lookups(tab).length, 1, 'only one lookup while in flight')
    assert.equal(pageView.openCalls.length, 0, 'nothing opened yet')
    pending.resolve({ status: TBUI.http.ok, json: { ok: true, projectId: alpha.id, sessionId: PTE.sid.alpha } })
    await tab.settle()
    assert.equal(pageView.openCalls.length, 1, 'opened once')
    pending = deferred()
    await tab.press(tile(), 'press after it answered')
    assert.equal(lookups(tab).length, 2, 'a new lookup once idle again')
    pending.resolve(refused(TBUI.code.sessionUnavailable))
    await tab.settle()
    assert.ok(lineText(tab).includes(TBUI.code.sessionUnavailable), 'the refusal line')
    tab.answer(TBUI.route.session, verified(PTE.sid.alpha))
    await tab.press(tile(), 'press after a refusal')
    assert.equal(lookups(tab).length, 3, 'looks up again after a refusal')
    assert.equal(pageView.openCalls.length, 2, 'and opens')
    assert.deepEqual(zoneLines(tab), [], 'success clears the line')
  })

  // ================================================================ R5 / R6: Default and archived tiles
  // PTE-EP-03 (the Default tile drilled into a Home › Default place with Back) is retired: main is Default's session,
  // so its board is already rooted at Default and the Default tile keeps it there (PTE-DT-05, PTE-ST-07).
  const DEFAULT_SERVICE = [['page view service present', true], ['no page view service', false]]
  for (const [label, service] of DEFAULT_SERVICE) {
    caseTest('PTE-DT-05', label, 'R5 DT (' + label + '): pressing the Default tile on main\'s top page ' + (service ? 'calls neither fishballPageView.back() nor openProjectSession' : 'does not throw') + ' and sends no project-session lookup (nor any other request); the board stays at its root: heading "' + DEFAULT.name + '", the Projects tiles still drawn, no breadcrumb, no Back', async (c) => {
      const { tab, pageView } = await home(c, { service })
      const from = tab.fetches().length
      await tab.press(tileOf(tab, DEFAULT.id), 'Default tile')
      assert.deepEqual(tab.fetches().slice(from).map((call) => call.path), [], 'no request at all, so no lookup for Default')
      if (pageView) assert.deepEqual([pageView.backCalls, pageView.openCalls.length], [0, 0], 'no back(), no openProjectSession')
      assertStayed(tab, null, 0, label)
      assert.deepEqual([backs(tab).length, tab.byAttr(V3.hook.breadcrumb).length], [0, 0], 'no Back, no breadcrumb')
      assert.equal(heading(tab), DEFAULT.name, 'the root heading is the Default Project name')
    })
  }
  caseTest('PTE-ST-07', 'Default tile clears the line, once per press', 'R5 ST: the root with a stuck tile\'s refusal line (legacy) → Default press: the line cleared, still at the root (heading "' + DEFAULT.name + '", tiles drawn); Default again: still there; a start-failed line then Default: cleared again; no back(), lookup or openProjectSession throughout (back() stays 0 after every press)', async (c) => {
    const { tab, pageView } = await home(c)
    const pressDefault = async (label) => {
      await tab.press(tileOf(tab, DEFAULT.id), label)
      assert.equal(pageView.backCalls, 0, label + ': no back()')
      assert.deepEqual(zoneLines(tab), [], label + ': no entry line')
      assertStayed(tab, pageView, 0, label)
      assert.equal(heading(tab), DEFAULT.name, label + ': still at the Default root')
    }
    await tab.press(tileOf(tab, legacy.id), legacy.name)
    assert.equal(zoneLines(tab).length, 1, 'legacy line shown')
    await pressDefault('Default after a legacy line')
    await pressDefault('Default again')
    await tab.press(tileOf(tab, failed.id), failed.name)
    assert.equal(zoneLines(tab).length, 1, 'start-failed line shown')
    await pressDefault('Default after a start-failed line')
    assert.equal(lookups(tab).length, 0, 'no lookup throughout')
  })
  caseTest('PTE-EP-04', 'archived tile', 'R6 EP (archived with an active session status, archived legacy): pressing an archived entry in the Archived (N) disclosure does no lookup and opens that Project\'s read-only board place (its archived banner and Archived state), on main with the Home crumb', async (c) => {
    const archivedLegacy = tbuiProject('p_pte_arch_legacy', 'Archived legacy', { icon: 'book', archived: true, legacy: true })
    for (const p of [archived, archivedLegacy]) {
      const { tab, pageView } = await home(c, { frame: frameOf([...ALL.filter((x) => x !== archived), p]) })
      await visitArchived(tab, p)
      assert.deepEqual([lookups(tab).length, pageView.openCalls.length], [0, 0], p.name + ': no lookup, no open')
      assert.equal(heading(tab), p.name, p.name + ': its page')
      assert.ok(tab.byAttr(PTE.hook.archivedBanner).length >= 1 || visibleText(tab).includes(TBUI.state.archived), p.name + ': read-only archived page')
      assert.ok(crumbs(tab).includes(V3.home), p.name + ': on main')
    }
  })

  // ================================================================ R7: not-openable states
  const STUCK = [
    ['starting', starting, PTE.role.status, PTE.copy.en.starting, false],
    ['start-failed', failed, PTE.role.alert, PTE.copy.en.startFailed, true],
    ['legacy (no session)', legacy, PTE.role.alert, PTE.copy.en.unavailable, false],
  ]
  for (const [label, p, role, copy, retry] of STUCK) {
    caseTest('PTE-DT-02', label, 'R7 DT (' + label + '): pressing the tile sends no lookup and opens nothing, the board stays on Home with focus on the tile, and the Projects zone shows a ' + role + ' line "' + copy(p.name) + '"' + (retry ? ' with a native Retry start button (data-fishball-action=retry-start)' : ' with no Retry start') + '; a second press keeps one line', async (c) => {
      const { tab, pageView } = await home(c, { dom: true })
      tab.elementOf(tileOf(tab, p.id)).focus()
      await tab.press(tileOf(tab, p.id), p.name)
      assert.equal(tab.fetches().filter((call) => call.path === TBUI.route.session).length, 0, 'no lookup')
      assertStayed(tab, pageView, 0, label)
      assert.equal(tab.activeElement(), tab.elementOf(tileOf(tab, p.id)), 'focus stays on the tile')
      const notices = lineNotices(tab)
      assert.equal(notices.length, 1, 'one line in the Projects zone')
      assert.equal(notices[0].props.role, role, 'the line is a ' + role)
      assert.equal(norm(textOf(notices[0])), copy(p.name), 'the copy')
      const retries = tab.action(PTE.action.retryStart, zoneLines(tab))
      assert.equal(retries.length, retry ? 1 : 0, retry ? 'one Retry start' : 'no Retry start')
      if (retry) assert.deepEqual([retries[0].tag, norm(textOf(retries[0]))], ['button', PTE.copy.en.retryStart], 'a native Retry start button')
      await tab.press(tileOf(tab, p.id), p.name + ' again')
      assert.equal(zoneLines(tab).length, 1, 'still one line')
    })
  }

  // F5 (the live run of c2168c123): the line says why, when the board knows.
  for (const lang of ['en', 'zh']) {
    caseTest('PTE-DT-03', 'start-failed with a reason, ' + lang, '(' + lang + ') pressing a start-failed Project whose reason the board knows names the Project and the code, beside Retry start; without a reason the line is as before', async (c) => {
      const code = 'QUOTA'
      const lineOf = async (startError) => {
        const p = tbuiProject('p_pte_reason', 'Reason nook', { status: 'start-failed', startError })
        const { tab } = await home(c, { lang, frame: frameOf([...ALL, p]) })
        await tab.press(tileOf(tab, p.id), p.name)
        const [line] = lineNotices(tab)
        assert.equal(tab.action(PTE.action.retryStart, zoneLines(tab)).length, 1, 'Retry start')
        return norm(textOf(line))
      }
      const [withCode, without] = [await lineOf(code), await lineOf(undefined)]
      assert.ok(withCode.includes(code) && withCode.includes('Reason nook'), withCode)
      assert.ok(!without.includes(code) && !/undefined|\{/.test(without + withCode), without)
      if (lang === 'en') assert.equal(without, PTE.copy.en.startFailed('Reason nook'))
    })
  }

  caseTest('PTE-ST-03', 'Retry start from the tile line', 'R7 ST: Start failed → Retry start POSTs project/start {projectId} once (no lookup); a refused retry keeps the Retry start button (label and data-fishball-action=retry-start) with the lowercase code, and pressing it again re-sends the same body; the board stays on Home throughout', async (c) => {
    const { tab, pageView } = await home(c)
    await tab.press(tileOf(tab, failed.id), failed.name)
    const answers = [refused(TBUI.code.deleting), okJson({ project: { ...failed, projectSessionStatus: 'starting' } })]
    tab.answer(TBUI.route.start, () => answers.shift() ?? okJson({}))
    const retry = () => tab.action(PTE.action.retryStart, zoneLines(tab))[0]
    await tab.press(retry(), 'Retry start')
    assert.deepEqual(callsTo(tab, TBUI.route.start).map(callShape), [{ method: 'POST', path: TBUI.route.start, body: { projectId: failed.id } }], 'one start POST {projectId}')
    assert.equal(lookups(tab).length, 0, 'no lookup')
    assert.ok(lineText(tab).includes(TBUI.code.deleting), 'the refused retry shows its code: ' + show(lineText(tab)))
    assert.ok(retry() && retry().tag === 'button' && norm(textOf(retry())) === PTE.copy.en.retryStart, 'still Retry start: ' + show(zoneLines(tab).map((n) => norm(textOf(n)))))
    await tab.press(retry(), 'Retry start again')
    assert.deepEqual(callsTo(tab, TBUI.route.start).map(callShape), Array(2).fill({ method: 'POST', path: TBUI.route.start, body: { projectId: failed.id } }), 'the same body again')
    assertStayed(tab, pageView, 0, 'retry')
  })

  caseTest('PTE-ST-04', 'the tile line clears', 'R7 ST: a tile line is cleared when the board moves to another place (an archived Project\'s page, then Home again: no line); a line stays across a frame with the Project in the same state and clears on a frame showing it in another state (starting → active; legacy → starting); a press on another stuck tile replaces it', async (c) => {
    const { tab } = await home(c)
    await tab.press(tileOf(tab, legacy.id), legacy.name)
    assert.equal(zoneLines(tab).length, 1, 'legacy line shown')
    await visitArchived(tab)
    await tab.goHome()
    assert.deepEqual(zoneLines(tab), [], 'a move clears the line')
    await tab.press(tileOf(tab, starting.id), starting.name)
    await tab.deliver(patchedFrame(tab, beta.id, { running: true }, 2))
    assert.equal(lineText(tab), PTE.copy.en.starting(starting.name), 'a frame not changing Starting bay keeps its line')
    await tab.deliver(patchedFrame(tab, starting.id, { projectSessionStatus: 'active' }, 3))
    assert.deepEqual(zoneLines(tab), [], 'Starting bay now active: the line clears')
    await tab.press(tileOf(tab, legacy.id), legacy.name)
    await tab.press(tileOf(tab, failed.id), failed.name)
    assert.equal(lineText(tab).startsWith(PTE.copy.en.startFailed(failed.name)), true, 'the latest press replaces the line: ' + show(lineText(tab)))
    await tab.press(tileOf(tab, legacy.id), legacy.name)
    await tab.deliver(patchedFrame(tab, legacy.id, { projectSessionStatus: 'starting', projectSessionId: 'session-fbtest-pte-legacy-new' }, 4))
    assert.deepEqual(zoneLines(tab), [], 'legacy now starting: the line clears')
  })

  // ================================================================ R8: the rest of the Projects zone unaffected
  caseTest('PTE-EP-05', 'Projects zone unaffected', 'R8: the top-level tiles sit in one ul.fb-tb-tiles beneath the root\'s own, whose rule is a two-column grid; a completed root is hidden until Show completed (aria-pressed) draws it with data-fishball-completed (dimmed by an opacity rule) and Hide completed hides it again; counts, needs badge and the child summary line stay on the tiles', async (c) => {
    const done = tbuiProject('p_pte_done', 'Done dock', { icon: 'wrench' })
    const tasks = [...TASKS(), task(9, { project: done, status: 'done' })]
    const { tab } = await home(c, { frame: frameOf([...ALL, done], tasks) })
    const lists = findAll([projectsZone(tab)], (n) => n.tag === 'ul' && hasClass(n, PTE.cls.tiles))
    assert.equal(lists.length, 2, 'the root\'s list and the one beneath it')
    const css = tab.sheets().join('\n')
    assert.match(css, new RegExp('\\.' + PTE.cls.tiles + '\\{[^}]*grid-template-columns:repeat\\(2,'), 'a two-column tile grid')
    assert.match(css, new RegExp('\\.' + PTE.cls.tile + '\\[' + HOME.hook.completed + '\\]\\{[^}]*opacity'), 'completed tiles are dimmed')
    assert.equal(tileOf(tab, done.id), null, 'the completed root is hidden')
    const toggle = () => tab.action(V3.action.toggleCompleted)[0]
    assert.equal(String(toggle().props[V3.hook.pressed]), 'false', 'Show completed not pressed')
    await tab.press(toggle(), 'Show completed')
    const shown = tileOf(tab, done.id)
    assert.ok(shown && shown.props[HOME.hook.completed] !== undefined && shown.props[HOME.hook.completed] !== false, 'drawn with data-fishball-completed')
    assert.equal(String(toggle().props[V3.hook.pressed]), 'true', 'Hide completed pressed')
    await tab.press(toggle(), 'Hide completed')
    assert.equal(tileOf(tab, done.id), null, 'hidden again')
    assert.equal(tileOf(tab, alpha.id).props[HOME.hook.completed], undefined, 'an open root is not completed')
    assert.equal(findAll([tileOf(tab, alpha.id)], (n) => n.props?.[HOME.hook.needs] !== undefined)[0]?.props[HOME.hook.needs], 1, 'Alpha\'s needs badge counts its subtree')
  })

  // ================================================================ R9: the board on a Project session
  caseTest('PTE-ST-05', 'Project-rooted board', 'R9 ST on Alpha\'s Project session: the first screen is Alpha\'s page (h2 Alpha lab, the Project header strip, its avatar opening the six-icon picker: R10) with no Back and no breadcrumb, and no Home zones; Kid bench (a folder row) shows Back and a directory whose first level is Alpha (no Home crumb); Grand shelf adds a level; Back → Kid bench → Alpha (no Back again); a crumb jump to Alpha works; a frame moving Kid bench out of Alpha\'s subtree while it is open falls back to Alpha', async (c) => {
    const { tab } = await home(c, { sessionId: alpha.projectSessionId })
    const atRoot = (label) => {
      assert.equal(heading(tab), alpha.name, label + ': Alpha\'s page')
      assert.deepEqual([backs(tab).length, tab.byAttr(V3.hook.breadcrumb).length], [0, 0], label + ': no Back, no breadcrumb')
      assert.equal(projectsZone(tab), undefined, label + ': no Home zones')
    }
    atRoot('first screen')
    assert.ok(tab.walk().some(({ node }) => hasClass(node, PTE.cls.header)), 'the Project header strip')
    assert.ok(headerIconTrigger(tab), 'the avatar picker trigger')
    assert.equal((await ensurePicker(tab)).length, TBUI.icons.length, 'R10: the avatar opens the six-icon picker')
    assert.ok(optionForIcon(tab, 'flag'), 'its options')
    await tab.press(tab.folder(kid.id), 'Kid bench')
    assert.equal(heading(tab), kid.name, 'Kid bench page')
    assert.equal(backs(tab).length, 1, 'Back on a child')
    assert.ok(!crumbs(tab).includes(V3.home), 'no Home crumb: ' + show(crumbs(tab)))
    assert.equal(crumbs(tab)[0], alpha.id, 'the directory starts at Alpha: ' + show(crumbs(tab)))
    await tab.press(tab.folder(grand.id), 'Grand shelf')
    assert.deepEqual(crumbs(tab).filter((id) => [alpha.id, kid.id, grand.id].includes(id)).slice(0, 2), [alpha.id, kid.id], 'Alpha then Kid bench: ' + show(crumbs(tab)))
    assert.ok(!crumbs(tab).includes(V3.home), 'still no Home crumb')
    await tab.press(backs(tab)[0], 'Back')
    assert.equal(heading(tab), kid.name, 'Back → Kid bench')
    await tab.press(backs(tab)[0], 'Back')
    atRoot('Back → Alpha')
    await tab.press(tab.folder(kid.id), 'Kid bench again')
    await tab.press(tab.byAttr(V3.hook.crumb, alpha.id)[0], 'the Alpha crumb')
    atRoot('crumb jump')
    await tab.press(tab.folder(kid.id), 'Kid bench once more')
    const moved = { ...tab.view, revision: 2, projects: tab.view.projects.map((p) => (p.id === kid.id ? { ...p, parent_project_id: beta.id, project_path: beta.name + V3.separator + kid.name } : p.id === grand.id ? { ...p, project_path: beta.name + V3.separator + kid.name + V3.separator + grand.name } : p)) }
    await tab.deliver(moved)
    atRoot('Kid bench moved out of Alpha')
    assert.ok(!visibleText(tab).includes(kid.name), 'the moved Project is not shown on Alpha\'s board')
  })

  const SESSIONS = [
    ['main', FIXTURE.manager, 'home'],
    ['Alpha\'s Project session (active)', alpha.projectSessionId, alpha.name],
    ['a starting Project\'s session', starting.projectSessionId, starting.name],
    ['a start-failed Project\'s session', failed.projectSessionId, failed.name],
    ['a child Project\'s session', kid.projectSessionId, kid.name],
    ['some other session', PTE.other, null],
    ['a session Default claims', 'session-fbtest-pte-default-claim', null],
  ]
  for (const [label, sid, root] of SESSIONS) {
    caseTest('PTE-DT-03', label, 'R9 DT (' + label + '): the Task board tab and the header checklist entry on this session: ' + (root === 'home' ? 'Home (zones, tiles) and one header button' : root ? 'the board rooted at ' + root + ' (its page, no Back) and one header button' : 'the foreign note (data-fishball-foreign, no board data) and no header entry'), async (c) => {
      const frame = { ...frameOf(), projects: frameOf().projects.map((p) => (p.id === DEFAULT.id ? { ...p, projectSessionId: 'session-fbtest-pte-default-claim', projectSessionStatus: 'active' } : p)) }
      const { tab } = await home(c, { sessionId: sid, frame })
      const header = mountHeader(tab, sid)
      await tab.settle()
      if (root === 'home') assert.ok(onHome(tab), 'Home')
      else if (root) {
        assert.equal(heading(tab), root, 'rooted at ' + root)
        assert.equal(backs(tab).length, 0, 'no Back at the root')
      } else {
        assert.equal(tab.byAttr(PTE.hook.foreign).length, 1, 'the foreign note')
        assert.deepEqual([tab.byAttr(V3.hook.project).length, tab.byAttr(HOOK.action).length], [0, 0], 'no board data or controls')
      }
      assert.equal(header.buttons().length, root ? 1 : 0, 'header entry')
      header.unmount()
    })
  }

  caseTest('PTE-ST-06', 'switching sessions', 'R9 ST: one tab switched main → Alpha\'s session → main → Alpha\'s session shows each board at its own root: Home on main (even after main opened an archived Project\'s page), Alpha\'s page on Alpha\'s session (even after it browsed into Kid bench); the foreign note on another session', async (c) => {
    const { tab } = await home(c)
    await visitArchived(tab)
    await tab.remount(alpha.projectSessionId)
    assert.equal(heading(tab), alpha.name, 'Alpha\'s session: its root')
    assert.equal(backs(tab).length, 0, 'no Back')
    await tab.press(tab.folder(kid.id), 'Kid bench')
    await tab.remount(FIXTURE.manager)
    assert.ok(onHome(tab), 'main: Home')
    await tab.remount(alpha.projectSessionId)
    assert.equal(heading(tab), alpha.name, 'Alpha\'s session again: its root, not Kid bench')
    await tab.remount(PTE.other)
    assert.equal(tab.byAttr(PTE.hook.foreign).length, 1, 'another session: the foreign note')
  })
}

registerProjectTileEntry()
