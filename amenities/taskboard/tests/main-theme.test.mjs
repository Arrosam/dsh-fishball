// Main-session appearance on the Task board (the lead's requirements, 2026-12-21; design docs/design/main-session-appearance):
// the board's hover emphasis follows the theme colour fishball-page publishes on <html> as --fishball-theme. The board
// root's CSS binds --fb-tb-theme to var(--fishball-theme); hover rules overlay 30% of it on the button's own background
// (no extra element), falling back to #EC0A6E when nothing is published. The Default Project's drawing colour no longer
// decides the theme (no inline --fb-tb-theme, no data-fishball-theme), and nothing else is recoloured: the brand accent
// --fb-tb-accent stays #EC0A6E with no DeepSeek override. Black-box over the generated sheets, the rendered tree and
// Chromium (computed colours); EP / BVA / DT / ST. Written from the requirements, not from client internals.
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { stopBrowser } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { parseColour } from 'fishball-test-helpers/wcag'
import { BOUND, FIXTURE, HOOK, THEME, V3 } from './view/constants.mjs'
import { boardTab, inChromium, session, task, themed } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { installPageView, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { show } from './view/tbui-readers.mjs'
import { tilesOf, tr } from './view/board-readers.mjs'
import { splitTop } from './view/css-cascade.mjs'
import { MAIN_THEME, OVERLAY, esc, near, publishTheme, sheetRules, srgbMix, subjectOf } from './view/theme-readers.mjs'

// ------------------------------------------------------------------------------- contract data (test data only)
const MT = Object.freeze({
  cls: Object.freeze({ tile: 'fb-tb-tile' }),
  hook: Object.freeze({ avatar: 'data-fishball-project-avatar', mark: 'data-fbtest-mark' }),
  /** Published theme partitions: preset keys (and a drawn-palette seed), a custom hex, and the channel boundaries. */
  published: Object.freeze([
    Object.freeze(['magenta preset', '#ec0a6e']),
    Object.freeze(['blue preset (also a drawn-palette seed)', '#3974ed']),
    Object.freeze(['custom hex', '#0891b2']),
    Object.freeze(['black (lower channel bound)', '#000000']),
    Object.freeze(['white (upper channel bound)', '#ffffff']),
  ]),
  /** The Default Project's drawing (mint, seed #009579): a distractor that must never become the theme. */
  defaultDrawing: Object.freeze({ key: 'mint', seed: '#009579' }),
  drawnIcon: Object.freeze({ viewBox: Object.freeze([0, 0, 24, 24]), shapes: Object.freeze([Object.freeze({ tag: 'circle', attrs: Object.freeze({ cx: '12', cy: '12', r: '8', fill: 'none', stroke: 'currentColor' }) })]) }),
  hoverState: 'hover',
  /** fishball-page on <html> while DSH's settings have not answered: its root hook without the look's; the neutral it hovers with. */
  wait: Object.freeze({ root: 'data-fishball-page', look: 'data-fishball-main-icon', selector: '[data-fishball-page]:not([data-fishball-main-icon])', neutral: '--dsw-alias-label-tertiary' }),
  /** Declarations a hover emphasis rule must not carry: no extra paint (pseudo content, border, outline, ring, shadow). */
  forbidden: /^(content|border|border-.*|outline|outline-.*|box-shadow)$/,
  /** Computed paint compared at rest (the theme only shows on hover). */
  paint: Object.freeze(['color', 'background-color', 'background-image', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color', 'outline-color', 'box-shadow', 'fill', 'stroke', 'text-decoration-color']),
})
/** The root's binding: var(--fishball-theme) (an equivalent #EC0A6E fallback inside it is tolerated). */
const BINDING = new RegExp(String.raw`^var\(\s*` + esc(MAIN_THEME.pageVar) + String.raw`\s*(?:,\s*` + esc(MAIN_THEME.fallback) + String.raw`\s*)?\)$`, 'i')
const anyThemeUse = () => new RegExp(String.raw`var\(\s*` + esc(MAIN_THEME.boardVar) + String.raw`\b`, 'gi')
const count = (text, re) => (String(text).match(re) ?? []).length

// ------------------------------------------------------------------------------- the fixture
const DEFAULT = tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true, icon: 'folder' })
const alpha = tbuiProject('p_mt_alpha', 'Alpha lab', { icon: 'rocket', running: true })
const kid = tbuiProject('p_mt_kid', 'Kid bench', { parent: alpha, icon: 'flag' })
const PROJECTS = Object.freeze([DEFAULT, alpha, kid])
const review = (n) => ({ id: 'r_fbtest_mt_' + n, whatToReview: 'fbtest review', howToVerify: 'fbtest verify', createdAt: 1 })
/** Accent-painted parts on both screens: a running session, an awaiting review, work in progress. */
const TASKS = () => [
  task(1, { project: alpha, status: 'awaiting_review', review: review(1) }),
  task(2, { project: kid, status: 'in_progress', sessions: [session(FIXTURE.sessionId(2), { state: 'running' })] }),
  task(3, { project: alpha, status: 'in_progress' }),
]
/** A frame whose Projects carry drawn icons: Default in `defaultColor` (null: drawn without colour; false: undrawn), Alpha violet. */
function frameOf(defaultColor = MT.defaultDrawing.key, revision = 1) {
  const frame = tbuiFrame(TASKS(), PROJECTS, { revision })
  const drawn = (color) => ({ drawnIcon: MT.drawnIcon, iconColor: color, iconRevision: revision })
  const icons = { [DEFAULT.id]: defaultColor === false ? {} : drawn(defaultColor), [alpha.id]: drawn('violet') }
  frame.projects = frame.projects.map((p) => ({ ...p, drawnIcon: null, iconColor: null, iconRevision: 0, ...(icons[p.id] ?? {}) }))
  return frame
}
async function home(c, { frame = frameOf(), ...options } = {}) {
  const tab = await boardTab(c, { open: null, ...options })
  installPageView(tab)
  await tab.deliver(frame)
  return tab
}
const rootsOf = (tab) => tab.byAttr(HOOK.root)
const classesOf = (n) => String(n?.props?.className ?? '').split(/\s+/).filter(Boolean)
const tileSelector = (id) => 'button.' + MT.cls.tile + '[' + V3.hook.project + '="' + id + '"]'
/** Selectors of a rule's list whose subject is a hovered element of class `cls`. */
const hoveredOf = (rule, cls) => splitTop(rule.selector, /,/).filter((sel) => /:hover\b/.test(subjectOf(sel)) && new RegExp('\\.' + esc(cls) + '(?![\\w-])').test(subjectOf(sel)))

// ---- Chromium page functions (self-contained) ----
/** One element's background paint and the custom properties it inherits. */
const READ = ({ selector, vars }) => {
  const el = document.querySelector(selector)
  if (!el) return null
  const cs = getComputedStyle(el)
  return { background: cs.backgroundColor, image: cs.backgroundImage, vars: Object.fromEntries(vars.map((v) => [v, cs.getPropertyValue(v).trim()])) }
}
/** Paint of every element in the tab, with ::before/::after content, plus the element count. */
const PAINT = ({ props }) => [...document.querySelectorAll('body *')].map((el) => {
  const cs = getComputedStyle(el)
  return [el.tagName.toLowerCase(), ...props.map((p) => cs.getPropertyValue(p)), getComputedStyle(el, '::before').content, getComputedStyle(el, '::after').content].join('|')
})
const SET_ATTR = ({ name, value }) => { if (value === null) document.documentElement.removeAttribute(name); else document.documentElement.setAttribute(name, value) }

/** The overlay oracle: `theme` (hex or null → the fallback) at 30% over the resting background. */
const overlayOf = (theme, rest) => srgbMix(parseColour(theme ?? MAIN_THEME.fallback), parseColour(rest), MAIN_THEME.share)
/** The Project page avatar's two seats (D3): a coloured seat (Alpha drawn violet) and a plain one (Kid, no drawing). */
const AVATARS = Object.freeze([['coloured seat, Alpha drawn violet', alpha], ['plain seat, Kid without a drawing', kid]])
/** The live sequence: unpublished, every partition, unpublished again (an ST over one mounted page). */
const SEQUENCE = Object.freeze([['unpublished', null], ...MT.published, ['unpublished again', null]])

export function registerMainTheme() {
  after(stopBrowser)

  // ================================================================ the generated sheets
  caseTest('MT-CSS-01', 'root binds the board theme to the page theme', 'The board root\'s own rule (selector .<root class>) declares --fb-tb-theme: var(--fishball-theme); but for the waiting rule (MT-WAIT-ST-01) it is the only declaration of --fb-tb-theme in the board\'s sheets (no rule derives the theme from a Project drawing or a theme attribute)', async (c) => {
    const tab = await home(c)
    const [root] = rootsOf(tab)
    // The root's own rule: its class, or its public hook attribute.
    const rootSelectors = [...classesOf(root).map((cls) => '.' + cls), '[' + HOOK.root + ']']
    const declaring = sheetRules(tab).filter((r) => r.decls[MAIN_THEME.boardVar] !== undefined && !r.selector.startsWith(MT.wait.selector))
    const onRoot = declaring.filter((r) => splitTop(r.selector, /,/).some((sel) => rootSelectors.includes(sel)))
    assert.ok(onRoot.some((r) => BINDING.test(r.decls[MAIN_THEME.boardVar])), 'the root rule declares ' + MAIN_THEME.boardVar + ': var(' + MAIN_THEME.pageVar + '): ' + show(declaring))
    assert.deepEqual(declaring.filter((r) => !BINDING.test(r.decls[MAIN_THEME.boardVar]) || !onRoot.includes(r)).map((r) => [r.selector, r.decls[MAIN_THEME.boardVar]]), [], 'no other rule declares ' + MAIN_THEME.boardVar)
  })

  caseTest('MT-CSS-02', 'hover rules overlay 30% of the theme', 'Every use of var(--fb-tb-theme) in the board\'s sheets is color-mix(in srgb, var(--fb-tb-theme, #EC0A6E) 30%, <own background>) inside a :hover rule declaring only background paint (no content, border, outline or box-shadow, no ::before/::after subject); the Project tile\'s :hover rule mixes it into its background', async (c) => {
    const tab = await home(c)
    const rules = sheetRules(tab)
    const errors = []
    const uses = rules.filter((r) => Object.entries(r.decls).some(([k, v]) => k !== MAIN_THEME.boardVar && anyThemeUse().test(v)))
    if (uses.length === 0) errors.push('no rule uses ' + MAIN_THEME.boardVar)
    for (const r of uses) {
      for (const [k, v] of Object.entries(r.decls)) {
        if (k === MAIN_THEME.boardVar) continue
        const all = count(v, anyThemeUse())
        if (all !== count(v, new RegExp(OVERLAY, 'gi'))) errors.push(r.selector + ' { ' + k + ': ' + v + ' } uses the theme outside color-mix(in srgb, var(--fb-tb-theme, #EC0A6E) 30%, …)')
        if (all > 0 && MT.forbidden.test(k)) errors.push(r.selector + ': the theme paints ' + k)
      }
      for (const sel of splitTop(r.selector, /,/)) {
        if (!/:hover\b/.test(sel)) errors.push(sel + ': the theme is used outside a :hover rule')
        if (/::?(before|after)\b/.test(sel)) errors.push(sel + ': a hover pseudo-element (an extra element)')
      }
      for (const k of Object.keys(r.decls)) if (MT.forbidden.test(k)) errors.push(r.selector + ': hover emphasis declares ' + k)
    }
    const tile = rules.filter((r) => hoveredOf(r, MT.cls.tile).length > 0)
    const mixesIn = (r) => ['background', 'background-color'].some((k) => new RegExp(OVERLAY, 'i').test(r.decls[k] ?? ''))
    if (!tile.some(mixesIn)) errors.push('the tile :hover rule does not mix the theme into its background: ' + show(tile))
    assert.deepEqual(errors, [], 'theme hover rule violations')
  })

  caseTest('MT-CSS-03', 'brand accent stays magenta with no DeepSeek override', 'Every declaration of --fb-tb-accent in the board\'s sheets is #EC0A6E (at least the root\'s); the sheets carry no data-fishball-page-brand or data-fishball-theme selector and no DeepSeek rule at all', async (c) => {
    const tab = await home(c)
    const accents = sheetRules(tab).filter((r) => r.decls[MAIN_THEME.accentVar] !== undefined)
    assert.ok(accents.length > 0, 'the root declares ' + MAIN_THEME.accentVar)
    assert.deepEqual(accents.filter((r) => r.decls[MAIN_THEME.accentVar].toLowerCase() !== MAIN_THEME.accent.toLowerCase()).map((r) => [r.selector, r.decls[MAIN_THEME.accentVar]]), [], MAIN_THEME.accentVar + ' is only ever ' + MAIN_THEME.accent)
    const css = tab.sheets().join('\n')
    for (const retired of [MAIN_THEME.retired.pageBrand, MAIN_THEME.retired.themeAttr]) assert.ok(!css.includes(retired), 'no ' + retired + ' in the sheets')
    assert.ok(!new RegExp(MAIN_THEME.retired.deepseek, 'i').test(css), 'no DeepSeek rule in the sheets')
  })

  // ================================================================ the rendered root
  const ROOTS = Object.freeze([
    ['main (Home), Default drawn mint', { frame: frameOf() }],
    ['main (Home), Default drawn without colour', { frame: frameOf(null) }],
    ['main (Home), Default undrawn', { frame: frameOf(false) }],
    ['Alpha\'s Project session, Default drawn mint', { frame: frameOf(), sessionId: alpha.projectSessionId }],
  ])
  for (const [label, options] of ROOTS) {
    caseTest('MT-ROOT-DT-01', label, 'DT (' + label + '): the board root carries no data-fishball-theme and its inline style sets none of --fb-tb-theme, --fishball-theme, --fb-tb-accent', async (c) => {
      const tab = await home(c, options)
      const roots = rootsOf(tab)
      assert.equal(roots.length, 1, 'one board root')
      assert.equal(roots[0].props[MAIN_THEME.retired.themeAttr], undefined, 'no ' + MAIN_THEME.retired.themeAttr)
      const inline = Object.keys(roots[0].props.style ?? {}).filter((k) => [MAIN_THEME.boardVar, MAIN_THEME.pageVar, MAIN_THEME.accentVar].includes(k))
      assert.deepEqual(inline, [], 'no inline theme or accent property: ' + show(roots[0].props.style))
    })
  }

  // ================================================================ rendered in Chromium
  for (const theme of [THEME.light, THEME.dark]) {
    tr('MT-TILE-ST-01', theme.id, '(' + theme.id + ') EP x ST on one mounted Home, Default Project drawn ' + MT.defaultDrawing.key + ', :hover forced on Alpha\'s tile while <html> --fishball-theme goes unpublished -> ' + MT.published.map(([, hex]) => hex).join(' -> ') + ' -> unpublished: the tile inherits --fb-tb-theme = the published hex (empty when unpublished, never the Default drawing ' + MT.defaultDrawing.seed + '); its hovered background-color is color-mix(in srgb, <published or #EC0A6E> 30%, <its resting background-color>), following each change live; the resting background is the same under every theme; no background-image', async (c) => {
      const tab = await home(c)
      const arg = { selector: tileSelector(alpha.id), vars: [MAIN_THEME.boardVar] }
      assert.ok(tilesOf(tab).some((n) => String(n.props?.[V3.hook.project]) === alpha.id), 'Alpha\'s tile is drawn')
      const reads = await inChromium(themed(tab, theme), { theme, width: BOUND.tabPx, reducedMotion: true }, async (page) => {
        const rests = []
        for (const [, hex] of SEQUENCE) { await publishTheme(page, hex); rests.push(await page.evaluate(READ, arg)) }
        await publishTheme(page, null)
        await page.forcePseudo(arg.selector, [MT.hoverState])
        const hovers = []
        for (const [, hex] of SEQUENCE) { await publishTheme(page, hex); hovers.push(await page.evaluate(READ, arg)) }
        return { rests, hovers }
      })
      const errors = []
      const rest = reads.rests[0]
      assert.ok(rest, 'Alpha\'s tile in the document')
      SEQUENCE.forEach(([label, hex], i) => {
        const r = reads.rests[i]; const h = reads.hovers[i]
        if (r.background !== rest.background) errors.push(label + ': the resting tile changed with the theme: ' + r.background + ' vs ' + rest.background)
        const inherited = h.vars[MAIN_THEME.boardVar].toLowerCase()
        if (inherited !== (hex ?? '')) errors.push(label + ': --fb-tb-theme is ' + show(inherited) + ', want ' + show(hex ?? ''))
        const want = overlayOf(hex, rest.background)
        if (!near(parseColour(h.background), want)) errors.push(label + ': hovered ' + h.background + ' is not ' + (hex ?? MAIN_THEME.fallback) + ' at 30% over ' + rest.background + ' ' + show(want))
        if (hex === null && near(parseColour(h.background), overlayOf(MT.defaultDrawing.seed, rest.background))) errors.push(label + ': the Default drawing colour themes the hover')
        for (const [state, x] of [['rest', r], ['hover', h]]) if (x.image !== 'none') errors.push(label + ': background-image at ' + state + ': ' + x.image)
      })
      assert.deepEqual(errors, [], 'tile hover over the published theme')
    })

    // The page is there but has not published main's look yet: a delayed settings answer (2026-12-23).
    tr('MT-WAIT-ST-01', theme.id, '(' + theme.id + ') ST on Home and a Project page, :hover forced: while <html> has data-fishball-page without data-fishball-main-icon the tile and both avatars mix 30% of DSH\'s neutral --dsw-alias-label-tertiary into their own background, never the default magenta; once the look is published they mix its colour', async (c) => {
      const errors = []
      const hexOf = '#3974ed'
      const targets = [['tile', undefined, tileSelector(alpha.id)], ...AVATARS.map(([seat, project]) => [seat, project, '.' + MAIN_THEME.avatar.cls])]
      for (const [label, project, selector] of targets) {
        const tab = await home(c)
        if (project) await tab.openProject(project.id)
        const reads = await inChromium(themed(tab, theme), { theme, width: BOUND.tabPx, reducedMotion: true }, async (page) => {
          const read = () => page.evaluate(READ, { selector, vars: [MT.wait.neutral] })
          await page.evaluate(SET_ATTR, { name: MT.wait.root, value: '' })
          const rest = await read()
          await page.forcePseudo(selector, [MT.hoverState])
          const waiting = await read()
          await publishTheme(page, hexOf)
          await page.evaluate(SET_ATTR, { name: MT.wait.look, value: 'rocket' })
          return { rest, waiting, known: await read() }
        })
        const mixed = (colour) => srgbMix(parseColour(colour), parseColour(reads.rest.background), MAIN_THEME.share)
        const neutral = parseColour(reads.waiting.vars[MT.wait.neutral])
        if (!near(parseColour(reads.waiting.background), srgbMix(neutral, parseColour(reads.rest.background), MAIN_THEME.share))) errors.push(label + ' while waiting: ' + show(reads))
        if (near(parseColour(reads.waiting.background), mixed(MAIN_THEME.fallback))) errors.push(label + ': the default colour while waiting: ' + show(reads))
        if (!near(parseColour(reads.known.background), mixed(hexOf))) errors.push(label + ' once published: ' + show(reads))
      }
      assert.deepEqual(errors, [])
    })

    for (const [seat, project] of AVATARS) {
      tr('MT-AVATAR-ST-01', theme.id + ', ' + seat, '(' + theme.id + ') EP x ST on ' + project.name + '\'s Project page (' + seat + '; Default drawn ' + MT.defaultDrawing.key + '), :hover forced on the header avatar while <html> --fishball-theme goes unpublished -> ' + MT.published.map(([, hex]) => hex).join(' -> ') + ' -> unpublished: the avatar\'s hovered background-color is color-mix(in srgb, <published or #EC0A6E> 30%, <its own resting background-color>), following each change live, the same mix as the Home tile; no background-image at rest or on hover (lead\'s D3: no gradient overlay)', async (c) => {
        const tab = await home(c)
        await tab.openProject(project.id)
        const avatar = tab.byAttr(MT.hook.avatar)[0]
        assert.ok(avatar, 'the Project header avatar')
        avatar.props = { ...avatar.props, [MT.hook.mark]: 'avatar' }
        const arg = { selector: '[' + MT.hook.mark + '="avatar"]', vars: [MAIN_THEME.boardVar] }
        const reads = await inChromium(themed(tab, theme), { theme, width: BOUND.tabPx, reducedMotion: true }, async (page) => {
          const rest = await page.evaluate(READ, arg)
          await page.forcePseudo(arg.selector, [MT.hoverState])
          const hovers = []
          for (const [, hex] of SEQUENCE) { await publishTheme(page, hex); hovers.push(await page.evaluate(READ, arg)) }
          return { rest, hovers }
        })
        assert.ok(reads.rest, 'the avatar in the document')
        const errors = []
        if (reads.rest.image !== 'none') errors.push('background-image at rest: ' + reads.rest.image)
        SEQUENCE.forEach(([label, hex], i) => {
          const h = reads.hovers[i]
          const want = overlayOf(hex, reads.rest.background)
          if (!near(parseColour(h.background), want)) errors.push(label + ': hovered ' + h.background + ' is not ' + (hex ?? MAIN_THEME.fallback) + ' at 30% over ' + reads.rest.background + ' ' + show(want))
          if (h.image !== 'none') errors.push(label + ': background-image on hover: ' + h.image)
        })
        assert.deepEqual(errors, [], 'avatar hover over the published theme')
      })
    }

    tr('MT-REST-EP-01', theme.id, '(' + theme.id + ') EP over <html> state (nothing | --fishball-theme custom #0891b2 | blue #3974ed | the retired data-fishball-page-brand="deepseek" with a theme): on Home and on Alpha\'s Project page, nothing at rest is recoloured (every element\'s colour, background, border, outline, shadow, fill, stroke and pseudo content identical to the unpublished render) and the root\'s --fb-tb-accent stays #EC0A6E', async (c) => {
      const tab = await home(c)
      const STATES = [['custom theme', '#0891b2', null], ['blue theme', '#3974ed', null], ['deepseek page brand with a theme', '#3974ed', MAIN_THEME.retired.deepseek]]
      const root = '[' + HOOK.root + ']'
      const errors = []
      for (const screen of ['Home', 'Alpha page']) {
        if (screen === 'Alpha page') await tab.openProject(alpha.id)
        const out = await inChromium(themed(tab, theme), { theme, width: BOUND.tabPx, reducedMotion: true }, async (page) => {
          const read = async () => ({ paint: await page.evaluate(PAINT, { props: MT.paint }), accent: (await page.evaluate(READ, { selector: root, vars: [MAIN_THEME.accentVar] }))?.vars[MAIN_THEME.accentVar] })
          const base = await read()
          const states = []
          for (const [label, hex, brand] of STATES) {
            await publishTheme(page, hex)
            await page.evaluate(SET_ATTR, { name: MAIN_THEME.retired.pageBrand, value: brand })
            states.push([label, await read()])
          }
          return { base, states }
        })
        if (String(out.base.accent ?? '').toLowerCase() !== MAIN_THEME.accent.toLowerCase()) errors.push(screen + ' unpublished: --fb-tb-accent is ' + show(out.base.accent))
        for (const [label, s] of out.states) {
          if (String(s.accent ?? '').toLowerCase() !== MAIN_THEME.accent.toLowerCase()) errors.push(screen + ' ' + label + ': --fb-tb-accent is ' + show(s.accent))
          if (s.paint.length !== out.base.paint.length) errors.push(screen + ' ' + label + ': element count changed')
          const changed = s.paint.map((p, i) => [out.base.paint[i], p]).filter(([a, b]) => a !== b)
          if (changed.length) errors.push(screen + ' ' + label + ': ' + changed.length + ' element(s) recoloured at rest, first ' + show(changed[0]))
        }
      }
      assert.deepEqual(errors, [], 'nothing but hover follows the theme')
    })
  }
}

registerMainTheme()
