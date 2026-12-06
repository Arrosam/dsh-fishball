/**
 * Transition animations of the Task board tab (TBM-*; MOTION in view/constants.mjs, the owner's requirements of
 * 2026-12-06 relayed by the lead, feature 3): CSS only, shared classes in the tab's one style element, prefers-reduced-motion
 * respected. Chromium lays out the tab with probe elements wearing each shared class and reads their computed animations /
 * transitions and running animations, with and without emulated reduced motion; never frames. The quote tip's motion rows
 * are in quote-tip-cases.mjs. Frame-driven row motion (a card's move + recolor, enter, leaving clone) is measured from real
 * layout, which neither the scripted page nor the static rendered snapshot has: it is verified by lab video evidence
 * (USE-CASES.md "MOTION"). Techniques: EP (each class's token), DT (motion × reduced motion).
 * DISCLOSE (change A): the disclosures' open / close readers shared with project-, card-, directory- and home-cases, and the
 * rendered keyframes of expand / collapse (TBM-EP-03).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll } from 'fishball-test-helpers/react-shim'
import { until } from 'fishball-test-helpers/wait'
import { BOUND, DISCLOSE, FIXTURE, MOTION, Q, THEME, V3 } from './constants.mjs'
import { board, boardTab, inChromium, task } from './page.mjs'
import { tr } from './board-readers.mjs'

const show = (v) => JSON.stringify(v)
const id = FIXTURE.id
export const hasClass = (n, cls) => String(n?.props?.className ?? '').split(/\s+/).includes(cls)
const selectorOf = (attr, value) => '[' + attr + (value === undefined ? '' : '="' + value + '"') + ']'
/** Every page element of the scripted page (ref'd host elements and anything the page appended). */
const pageElements = (tab) => [...new Set([...tab.world.dom.hosted(), ...tab.world.dom.html.descendants()])]
/** The scripted page's matchMedia under the owner's "reduce motion" setting. */
export const reducedMotion = (query) => MOTION.reduce.pattern.test(String(query))

// ------------------------------------------------------------------------------- readers (shared with quote-tip-cases)
/**
 * Whether motion class `cls` is worn by a drawn node with `attr` (= value) or inside it: in the drawn tree, or on its
 * page element (a page may add a transient class there).
 */
export function classOn(tab, attr, value, cls) {
  const sel = selectorOf(attr, value)
  return tab.byAttr(attr, value).some((n) => findAll([n], (m) => hasClass(m, cls)).length > 0) ||
    pageElements(tab).some((e) => !e.removed && e.classList?.contains(cls) && e.closest?.(sel))
}
/** Waits (harness time) until `fn` holds; answers whether it did. */
export const soon = (tab, fn) => until(async () => { await tab.settle(); return fn() }, MOTION.settleMs)

// ------------------------------------------------------------------------------- DISCLOSE: open / close (shared)
/*
 * A disclosure as the DISCLOSE rows read it (test's model): { what, control() its toggle (aria-expanded), region() the
 * [attr, value] naming its region, shown() whether its content is visible, closed() whether it reached its settled closed
 * state (a section's region hidden and empty, a task's details removed, the "…" list hidden) }.
 */
const expandedOf = (d) => String(d.control()?.props[DISCLOSE.hook.expanded])
/** DISCLOSE: `act` opens disclosure `d`: aria-expanded true and its content shown; with motion its region wears fb-tb-expand. */
export async function assertOpens(tab, d, act, reduced) {
  await act()
  assert.deepEqual([expandedOf(d), d.shown()], ['true', true], d.what + ': opened')
  if (!reduced) assert.ok(await soon(tab, () => classOn(tab, ...d.region(), MOTION.cls.expand)), d.what + ': the region opens wearing ' + MOTION.cls.expand)
}
/**
 * DISCLOSE: `act` closes `d`: aria-expanded false at once; with motion the region keeps its content wearing fb-tb-collapse for
 * the exit, then reaches its closed state (within the harness's settle time); with reduced motion it is closed at once and
 * never wears fb-tb-collapse.
 */
export async function assertCloses(tab, d, act, reduced) {
  await act()
  assert.equal(expandedOf(d), 'false', d.what + ': aria-expanded false at once')
  const collapsing = () => classOn(tab, ...d.region(), MOTION.cls.collapse)
  if (reduced) {
    assert.deepEqual([d.shown(), collapsing(), d.closed()], [false, false, true], d.what + ': closed at once, no ' + MOTION.cls.collapse)
    return
  }
  assert.deepEqual([d.shown(), collapsing()], [true, true], d.what + ': kept for the exit wearing ' + MOTION.cls.collapse)
  assert.ok(await soon(tab, () => !d.shown() && d.closed()), d.what + ': closed after the exit')
}

// ------------------------------------------------------------------------------- the fixture (test data)
const MOVING = 1
const STAYING = 2
const frame = (tasks, revision) => ({ ...board(tasks), revision })
const REVIEW = Object.freeze({ id: 'r_fbtest_motion', whatToReview: 'fbtest a', howToVerify: 'fbtest b', createdAt: 1 })
/** The card of task n and the status section holding it. */
const cardOf = (tab, n) => tab.byAttr(Q.hook.task, id(n))[0]
const sectionOf = (tab, n) => tab.byAttr(V3.hook.section).find((s) => findAll([s], (x) => x === cardOf(tab, n)).length > 0)?.props[V3.hook.section]

// ------------------------------------------------------------------------------- rendered probes (plain source)
/**
 * Page-side: for each shared class a probe div inside the tab root, its computed animations and transitions
 * ({kind, name, ms, easing}; none and zero-length ones left out) and its running animations; the same entries for each
 * control selector; the document's running animation count.
 */
export const motionProbe = (arg) => {
  const root = document.querySelector('[data-fishball-taskboard]')
  const ms = (v) => (v.trim().endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000)
  const list = (v) => String(v).split(',').map((s) => s.trim())
  const entries = (el) => {
    const s = getComputedStyle(el)
    const at = (l, i) => l[i % l.length]
    const anim = list(s.animationName).map((name, i) => ({ kind: 'animation', name, ms: ms(at(list(s.animationDuration), i)), easing: at(list(s.animationTimingFunction), i) }))
    const tran = list(s.transitionProperty).map((name, i) => ({ kind: 'transition', name, ms: ms(at(list(s.transitionDuration), i)), easing: at(list(s.transitionTimingFunction), i) }))
    return [...anim, ...tran].filter((e) => e.name !== 'none' && e.ms > 0)
  }
  const out = { classes: {}, controls: {} }
  for (const [key, cls] of Object.entries(arg.classes)) {
    const el = document.createElement('div')
    el.className = cls
    el.textContent = 'fbtest motion probe'
    root.appendChild(el)
    out.classes[key] = { entries: entries(el), running: el.getAnimations().map((a) => ({ name: a.animationName ?? a.transitionProperty, ms: a.effect?.getTiming?.().duration })) }
  }
  for (const sel of arg.controls) { const el = document.querySelector(sel); out.controls[sel] = el ? entries(el) : null }
  out.running = document.getAnimations().length
  return out
}
/** Home with one awaiting_review row (a pulse numeral and a row title), probed in Chromium. */
async function probeHome(c, reduced) {
  const tab = await boardTab(c, { open: null })
  await tab.deliver(frame([task(MOVING, { status: 'awaiting_review', review: REVIEW })], 1))
  return inChromium(tab, { theme: THEME.light, width: BOUND.tabPx, reducedMotion: reduced }, (page) => page.evaluate(motionProbe, { classes: MOTION.cls, controls: MOTION.controls }))
}

export function registerMotionCases() {
  // ================================================================ the shared classes (EP; DT with reduced motion)
  caseTest('TBM-EP-01', 'one style element', '(updated, DISCLOSE: expand and collapse) the tab mounts one style#' + MOTION.styleId + ' defining the shared classes (' + Object.values(MOTION.cls).join(', ') + ') and a prefers-reduced-motion: reduce rule', async (c) => {
    const tab = await boardTab(c, { open: null })
    await tab.deliver(frame([task(MOVING)], 1))
    const styles = tab.world.dom.html.querySelectorAll('style').filter((s) => s.id === MOTION.styleId)
    const css = styles.map((s) => s.textContent).join('\n') || tab.sheets().join('\n')
    assert.equal(styles.length, 1, 'one style#' + MOTION.styleId + ' in the page: ' + styles.length)
    assert.deepEqual(Object.values(MOTION.cls).filter((cls) => !css.includes('.' + cls)), [], 'every shared class is defined')
    assert.match(css, MOTION.reduce.pattern, 'a reduced-motion rule')
  })
  tr('TBM-EP-02', 'tokens', 'rendered: an element wearing each shared class animates with its token (enter ' + MOTION.token.enter.ms + ' ms ' + MOTION.token.enter.easing + ', exit ' + MOTION.token.exit.ms + ' ms ' + MOTION.token.exit.easing + ', move ' + MOTION.token.move.ms + ' ms ' + MOTION.token.move.easing + ', recolor ' + MOTION.token.recolor.ms + ' ms; updated, DISCLOSE: expand = animation ' + MOTION.token.expand.animation + ' ' + MOTION.token.expand.ms + ' ms ' + MOTION.token.expand.easing + ', collapse = animation ' + MOTION.token.collapse.animation + ' ' + MOTION.token.collapse.ms + ' ms ' + MOTION.token.collapse.easing + '); all but recolor run at once; Home\'s pulse numeral and row title transition their colour / state over ' + MOTION.controlMs + ' ms', async (c) => {
    const p = await probeHome(c, false)
    const misses = []
    for (const [key, token] of Object.entries(MOTION.token)) {
      const { entries, running } = p.classes[key]
      if (!entries.some((e) => e.ms === token.ms && (!token.easing || e.easing === token.easing) && (!token.animation || e.name === token.animation))) misses.push(key + ': no ' + (token.animation ?? '') + ' ' + token.ms + ' ms ' + (token.easing ?? '') + ' in ' + show(entries))
      if (key !== 'recolor' && running.length === 0) misses.push(key + ': nothing runs')
    }
    for (const [sel, entries] of Object.entries(p.controls)) if (!entries?.some((e) => e.kind === 'transition' && e.ms === MOTION.controlMs)) misses.push(sel + ': no ' + MOTION.controlMs + ' ms transition in ' + show(entries))
    assert.deepEqual(misses, [], show(p))
  })
  tr('TBM-DT-01', 'reduced motion', 'rendered with prefers-reduced-motion: reduce: no shared class and no control animates or transitions, and nothing runs', async (c) => {
    const p = await probeHome(c, true)
    const moving = [...Object.entries(p.classes).map(([k, v]) => [k, v.entries, v.running]), ...Object.entries(p.controls).map(([k, v]) => [k, v ?? [], []])].filter(([, e, r]) => e.length > 0 || r.length > 0)
    assert.deepEqual([moving, p.running], [[], 0], show(p))
  })
  tr('TBM-DT-02', 'status change, reduced motion', 'with reduced motion a task going in_progress → blocked between frames simply appears in its new section: rendered with prefers-reduced-motion: reduce, nothing on the page animates', async (c) => {
    const tab = await boardTab(c, { media: reducedMotion })
    await tab.deliver(frame([task(MOVING, { status: 'in_progress' }), task(STAYING)], 1))
    await tab.deliver(frame([task(MOVING, { status: 'blocked', version: 2 }), task(STAYING)], 2))
    assert.equal(sectionOf(tab, MOVING), 'blocked', 'the card is in its new section')
    const running = await inChromium(tab, { theme: THEME.light, width: BOUND.tabPx, reducedMotion: true }, (page) => page.evaluate(() => document.getAnimations().map((a) => a.animationName ?? a.transitionProperty)))
    assert.deepEqual(running, [], 'no animation runs')
  })
  // DISCLOSE: the region's own animation, paused at its start and near its end, in the rendered tab (light, tab width).
  tr('TBM-EP-03', 'expand / collapse keyframes', 'rendered: a Done section opened by its toggle grows from height 0 and opacity 0 (' + MOTION.token.expand.animation + ' paused at its start: ≤ ' + DISCLOSE.keyframe.px + ' px, opacity ≤ ' + DISCLOSE.keyframe.opacity + '; drawn at its end); closed again it shrinks to height 0 and opacity 0 (' + MOTION.token.collapse.animation + ' near its end; drawn at its start)', async (c) => {
    const tab = await boardTab(c)
    await tab.deliver(frame([task(MOVING, { status: 'done' }), task(STAYING)], 1))
    const toggle = () => tab.byAttr(V3.hook.sectionToggle, 'done')[0]
    const regionId = toggle().props[DISCLOSE.hook.controls]
    const sample = (name) => inChromium(tab, { theme: THEME.light, width: BOUND.tabPx }, (page) => page.evaluate(keyframeProbe, { id: regionId, name, endFraction: DISCLOSE.keyframe.endFraction }))
    await tab.press(toggle(), 'open Done')
    const opening = await sample(MOTION.token.expand.animation)
    await tab.press(toggle(), 'close Done')
    const closing = await sample(MOTION.token.collapse.animation)
    const flat = (b) => b.height <= DISCLOSE.keyframe.px && b.opacity <= DISCLOSE.keyframe.opacity
    const drawn = (b) => b.height > DISCLOSE.keyframe.px
    assert.deepEqual([flat(opening.start), drawn(opening.end), flat(closing.end), drawn(closing.start)], [true, true, true, true], show({ opening, closing }))
  })
}

/** Page-side (plain source): #arg.id's animation arg.name paused at its start and at arg.endFraction: box height and opacity. */
const keyframeProbe = (arg) => {
  const el = document.getElementById(arg.id)
  const a = el?.getAnimations().find((x) => x.animationName === arg.name)
  if (!a) return { start: { missing: el ? el.getAnimations().map((x) => x.animationName) : 'no #' + arg.id }, end: {} }
  a.pause()
  const at = (f) => { a.currentTime = a.effect.getTiming().duration * f; return { height: el.getBoundingClientRect().height, opacity: Number(getComputedStyle(el).opacity) } }
  return { start: at(0), end: at(arg.endFraction) }
}
