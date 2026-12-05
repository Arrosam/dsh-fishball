/**
 * The quote tip (TBQT-*; TIP in view/constants.mjs, the owner's decision of 2026-12-05): quoting a task still inserts
 * the same quote into the composer, and a success shows only a brief "Quoted" tip (role status) just above the pointer,
 * or above the activated control's centre for a keyboard activation, gone after about 1.5 s. Activations are clicks
 * that bubble as in the DOM (approve-cases clickBubbling). The tip's anchor is the point in the board root's content
 * coordinates (the point minus the root's box origin, plus its scroll offset; the lead's input contract of 2026-12-05),
 * and the drawn tip sits just above its anchor (rendered). Techniques: EP (the quote title, a plain card click, a Home
 * row title, a keyboard activation; en / zh), BVA (present at 1.4 s, gone by 1.6 s; the tip's bottom just above its
 * anchor). Refusals keep the old line and show no tip (quote-cases TBQ-ST-03).
 */
import assert from 'node:assert/strict'
import { sleep } from 'fishball-test-helpers/wait'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { BOUND, FIXTURE, MOTION, Q, THEME, TIP } from './constants.mjs'
import { inChromium, layoutRoot, task } from './page.mjs'
import { clickBubbling } from './approve-cases.mjs'
import { norm, onBoard, quoteOf, rowOf, tr } from './board-readers.mjs'
import { classOn, reducedMotion, soon } from './motion-cases.mjs'

const show = (v) => JSON.stringify(v)
const id = FIXTURE.id
/**
 * Test data: a pointer click's place, a keyboard-activated control's box (viewport px), and the board root's box origin
 * and scroll offset (non-zero, so the anchor's conversion shows).
 */
const POINTER = Object.freeze({ detail: 1, clientX: 150, clientY: 220 })
const CONTROL = Object.freeze({ left: 60, top: 300, width: 100, height: 24 })
const ROOT = Object.freeze({ left: 10, top: 20, scrollTop: 40 })
const rectOf = (r) => ({ ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height })
const tips = (tab) => tab.byAttr(TIP.hook)
const tipTexts = (tab) => tips(tab).map((n) => norm(textOf(n)))
const px = (v) => (typeof v === 'number' ? v : Number.parseFloat(String(v)))
/** The quote the composer gets for task n (unchanged by TIP): the JSON {id, title} and the Task summary. */
const quoteOfTask = (n, title, lang = 'en') => { const text = JSON.stringify({ id: id(n), title }); return { text, summary: { label: Q.copy.taskLabel[lang], title, detail: id(n), body: text } } }
/** Lays the board root out at ROOT (page.mjs layoutRoot) with its scroll offset. */
function placeRoot(tab) {
  const root = layoutRoot(tab, BOUND.tabPx, ROOT)
  root.scrollTop = ROOT.scrollTop
  return root
}
/**
 * One activation of node, bubbling as in the DOM: a pointer click (detail 1 at POINTER) or a keyboard one (detail 0,
 * the elements' box CONTROL).
 */
async function activate(tab, node, how) {
  if (!node) throw new Error('nothing to activate')
  placeRoot(tab)
  if (how === 'pointer') await clickBubbling(tab, node, POINTER)
  else await clickBubbling(tab, node, { detail: 0, clientX: 0, clientY: 0 }, rectOf(CONTROL))
}
/**
 * A plain spot of row: its first element with no element child that is no button and sits in no button (a click
 * there is on the card, not on a control).
 */
function plainSpot(tab, row) {
  const parents = new Map(tab.walk().map(({ node, parent }) => [node, parent]))
  const inButton = (n) => { for (let at = n; at && at !== row; at = parents.get(at)) if (at.tag === 'button') return true; return false }
  return findAll([row], (n) => n !== row && !(n.children ?? []).some((ch) => typeof ch !== 'string') && !inButton(n))[0]
}
/** One tip with the expected text and role status; answers it. */
export function assertTip(tab, lang = 'en') {
  const [tip, more] = tips(tab)
  assert.ok(tip && !more, 'one tip: ' + show(tipTexts(tab)))
  assert.deepEqual([norm(textOf(tip)), tip.props.role], [TIP.text[lang], TIP.role], show(tip.props))
  return tip
}
/** The tip's life from `at` (the activation's time): one "Quoted" tip still there at TIP.presentMs, none by TIP.goneMs. */
export async function assertTipLifetime(tab, at) {
  await sleep(Math.max(0, at + TIP.presentMs - Date.now()))
  await tab.settle()
  assertTip(tab)
  await sleep(Math.max(0, at + TIP.goneMs - Date.now()))
  await tab.settle()
  assert.deepEqual(tipTexts(tab), [], 'gone by ' + TIP.goneMs + ' ms')
}
/**
 * MOTION: reads the tip every TIP.pollMs from now until `at` + `goneMs`: whether a drawn tip ever wore the exit class
 * while it was still there, and whether it is gone at the end.
 */
async function watchTipLeave(tab, at, goneMs) {
  let exited = false
  while (Date.now() < at + goneMs) {
    await tab.settle()
    if (tips(tab).length > 0 && classOn(tab, TIP.hook, undefined, MOTION.cls.exit)) exited = true
    await sleep(TIP.pollMs)
  }
  await tab.settle()
  return { exited, gone: tips(tab).length === 0 }
}
/** The tip's anchor (its style left / top) is the point in the root's content coordinates, within TIP.slackPx. */
function assertAnchor(tip, x, [yLow, yHigh], why) {
  const { left, top } = tip.props.style ?? {}
  const [ax, ay] = [px(left), px(top)]
  const rx = x - ROOT.left
  const [lo, hi] = [yLow - ROOT.top + ROOT.scrollTop, yHigh - ROOT.top + ROOT.scrollTop]
  assert.ok(Math.abs(ax - rx) <= TIP.slackPx && ay >= lo - TIP.slackPx && ay <= hi + TIP.slackPx, why + ': anchor ' + show({ left, top }) + ', expected left ' + rx + ', top ' + lo + (hi === lo ? '' : '…' + hi))
}
/** Page-side (plain source): the drawn tip's box, and its untransformed anchor box (transform off, read, restored). */
const tipProbe = (sel) => {
  const el = document.querySelector(sel)
  if (!el) return null
  const box = (r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom })
  const drawn = box(el.getBoundingClientRect())
  const saved = el.style.transform
  el.style.transform = 'none'
  const anchor = box(el.getBoundingClientRect())
  el.style.transform = saved
  return { drawn, anchor }
}

export function registerQuoteTipCases() {
  caseTest('TBQT-BVA-01', 'timing', '(updated, MOTION: the exit added) a pointer click on a card\'s quote inserts the same quote once and shows one "Quoted" tip (role status), still there at ' + TIP.presentMs + ' ms and gone by ' + TIP.goneMs + ' ms; no outcome line at any time', async (c) => {
    const tab = await onBoard(c, [task(1, { status: 'blocked' })])
    const at = Date.now()
    await activate(tab, quoteOf(tab, 1), 'pointer')
    assert.deepEqual(tab.quotes.calls, [quoteOfTask(1, FIXTURE.title(1))], 'the same quote as before')
    assertTip(tab)
    await assertTipLifetime(tab, at)
    assert.ok(!tab.lines(Q.role.status).some((l) => norm(l).startsWith(norm(Q.copy.quoted('')))), 'no outcome line')
  })
  caseTest('TBQT-EP-01', 'activations', 'each activation inserts the quote once and shows the tip anchored at its point: a pointer click on the quote and a plain click on the card at the pointer, a keyboard activation at the control\'s centre (x) and top edge to centre (y), a Home row\'s title at the pointer (root coordinates: the point minus the root\'s origin plus its scroll offset)', async (c) => {
    const quote = await onBoard(c, [task(1)])
    await activate(quote, quoteOf(quote, 1), 'pointer')
    assert.deepEqual(quote.quotes.calls, [quoteOfTask(1, FIXTURE.title(1))], 'the quote button')
    assertAnchor(assertTip(quote), POINTER.clientX, [POINTER.clientY, POINTER.clientY], 'the quote button')
    const card = await onBoard(c, [task(2)])
    await activate(card, plainSpot(card, rowOf(card, 2)), 'pointer')
    assert.deepEqual(card.quotes.calls, [quoteOfTask(2, FIXTURE.title(2))], 'a plain card click')
    assertAnchor(assertTip(card), POINTER.clientX, [POINTER.clientY, POINTER.clientY], 'a plain card click')
    const keyboard = await onBoard(c, [task(3)])
    await activate(keyboard, quoteOf(keyboard, 3), 'keyboard')
    assert.deepEqual(keyboard.quotes.calls, [quoteOfTask(3, FIXTURE.title(3))], 'a keyboard activation')
    assertAnchor(assertTip(keyboard), CONTROL.left + CONTROL.width / 2, [CONTROL.top, CONTROL.top + CONTROL.height / 2], 'a keyboard activation')
    const home = await onBoard(c, [task(4, { status: 'awaiting_review', review: { id: 'r_fbtest_tip', whatToReview: 'fbtest a', howToVerify: 'fbtest b', createdAt: 1 } })], { open: null })
    const title = findAll(home.byAttr('data-fishball-home-row', id(4)), (n) => n.props?.[Q.hook.quote] !== undefined)[0]
    await activate(home, title, 'pointer')
    assert.deepEqual(home.quotes.calls, [quoteOfTask(4, FIXTURE.title(4))], 'a Home row title')
    assertAnchor(assertTip(home), POINTER.clientX, [POINTER.clientY, POINTER.clientY], 'a Home row title')
  })
  caseTest('TBQT-EP-02', 'zh', 'with DSH in Chinese the tip reads 已引用 and the quote\'s label is 任务', async (c) => {
    const tab = await onBoard(c, [task(1)], { lang: 'zh' })
    await activate(tab, quoteOf(tab, 1), 'pointer')
    assert.deepEqual(tab.quotes.calls, [quoteOfTask(1, FIXTURE.title(1), 'zh')])
    assertTip(tab, 'zh')
  })
  // ================================================================ MOTION: the tip's enter and exit (feature 3)
  caseTest('TBQT-ST-01', 'motion', 'the tip enters wearing ' + MOTION.cls.enter + ', is still there at ' + TIP.presentMs + ' ms, then wears ' + MOTION.cls.exit + ' while it leaves and is gone by ' + TIP.goneMs + ' ms', async (c) => {
    const tab = await onBoard(c, [task(1)])
    const at = Date.now()
    await activate(tab, quoteOf(tab, 1), 'pointer')
    assert.ok(await soon(tab, () => classOn(tab, TIP.hook, undefined, MOTION.cls.enter)), 'the tip enters: ' + show(tips(tab).map((n) => n.props)))
    await sleep(Math.max(0, at + TIP.presentMs - Date.now()))
    await tab.settle()
    assertTip(tab)
    assert.deepEqual(await watchTipLeave(tab, at, TIP.goneMs), { exited: true, gone: true }, 'it leaves with the exit animation, then is removed')
  })
  caseTest('TBQT-ST-02', 'reduced motion', 'with reduced motion the tip is still there at ' + TIP.presentMs + ' ms, then just removed (never wearing ' + MOTION.cls.exit + '), gone by ' + TIP.reducedGoneMs + ' ms', async (c) => {
    const tab = await onBoard(c, [task(1)], { media: reducedMotion })
    const at = Date.now()
    await activate(tab, quoteOf(tab, 1), 'pointer')
    await sleep(Math.max(0, at + TIP.presentMs - Date.now()))
    await tab.settle()
    assertTip(tab)
    assert.deepEqual(await watchTipLeave(tab, at, TIP.reducedGoneMs), { exited: false, gone: true }, 'just removed')
  })
  for (const width of BOUND.widths) {
    tr('TBQT-BVA-02', width + ' px', 'rendered at ' + width + ' px: the drawn tip sits just above its anchor (its bottom within ' + TIP.abovePx + ' px above the anchor point, its box spanning the anchor\'s x)', async (c) => {
      const tab = await onBoard(c, [task(1)])
      await activate(tab, quoteOf(tab, 1), 'pointer')
      const p = await inChromium(tab, { theme: THEME.light, width }, (page) => page.evaluate(tipProbe, '[' + TIP.hook + ']'))
      assert.ok(p, 'the tip is drawn')
      const [x, y] = [p.anchor.left, p.anchor.top]
      const out = []
      if (p.drawn.bottom > y + TIP.slackPx || p.drawn.bottom < y - TIP.abovePx) out.push('bottom ' + p.drawn.bottom + ' not within ' + TIP.abovePx + ' px above the anchor y ' + y)
      if (x < p.drawn.left - TIP.slackPx || x > p.drawn.right + TIP.slackPx) out.push('anchor x ' + x + ' outside ' + p.drawn.left + '…' + p.drawn.right)
      assert.deepEqual(out, [], show(p))
    })
  }
}
