/**
 * Transition animations (TBM-*; MOTION, the owner, 2026-12-06): the shared classes in the tab's one style element on the
 * owner's tokens, none under prefers-reduced-motion, read from Chromium's computed styles (board-readers motionProbe); the
 * rendered expand / collapse keyframes (DISCLOSE). The tip's motion is quote-cases', the disclosures' their own areas'.
 * Frame-driven row motion needs real layout: lab video evidence (USE-CASES.md "UI wave").
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll } from 'fishball-test-helpers/react-shim'
import { BOUND, DISCLOSE, MOTION, Q, THEME, V3 } from './constants.mjs'
import { board, boardTab, inChromium, task } from './page.mjs'
import { id, motionProbe, reducedMotion, show, tr } from './board-readers.mjs'

// ------------------------------------------------------------------------------- the fixture (test data)
const MOVING = 1
const STAYING = 2
const frame = (tasks, revision) => ({ ...board(tasks), revision })
const REVIEW = Object.freeze({ id: 'r_fbtest_motion', whatToReview: 'fbtest a', howToVerify: 'fbtest b', createdAt: 1 })
/** The status section holding task n's card. */
const sectionOf = (tab, n) => tab.byAttr(V3.hook.section).find((s) => findAll([s], (x) => x === tab.byAttr(Q.hook.task, id(n))[0]).length > 0)?.props[V3.hook.section]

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
