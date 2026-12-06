/**
 * Quoting a task into the composer (TBQ-ST-02, ST-03; TBQT-*; the lead's requirements of 2026-11-30 D; TIP, the owner's
 * decision of 2026-12-05): insertQuote gets the JSON {id, title} and the Task summary; a success shows only a brief
 * "Quoted" tip (role status) just above the pointer, or above the activated control's centre for a keyboard activation
 * (detail 0), gone after about 1.5 s; a refusal keeps its line and shows no tip. The tip's anchor is the point in the
 * board root's content coordinates (the point minus the root's origin, plus its scroll offset; the lead, 2026-12-05).
 * Techniques: EP (activations, refusals, en / zh), BVA (present at 1.4 s, gone by 1.6 s; rendered: just above its anchor).
 */
import assert from 'node:assert/strict'
import { sleep } from 'fishball-test-helpers/wait'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { BOUND, FIXTURE, HOME, Q, THEME, TIP } from './constants.mjs'
import { inChromium, layoutRoot, quoteSpy, task } from './page.mjs'
import { P, clickBubbling, id, norm, onBoard, openCompleted, parentsOf, quoteOf, rowOf, show, tr } from './board-readers.mjs'

/** Test data: a pointer click's place, a keyboard-activated control's box, the board root's origin and scroll offset. */
const POINTER = Object.freeze({ detail: 1, clientX: 150, clientY: 220 })
const CONTROL = Object.freeze({ left: 60, top: 300, width: 100, height: 24 })
const ROOT = Object.freeze({ left: 10, top: 20, scrollTop: 40 })
const tips = (tab) => tab.byAttr(TIP.hook)
const tipTexts = (tab) => tips(tab).map((n) => norm(textOf(n)))
const px = (v) => (typeof v === 'number' ? v : Number.parseFloat(String(v)))
/** The quote the composer gets for task n: the JSON {id, title} and the Task summary. */
const quoteOfTask = (n, title = FIXTURE.title(n), lang = 'en') => { const text = JSON.stringify({ id: id(n), title }); return { text, summary: { label: Q.copy.taskLabel[lang], title, detail: id(n), body: text } } }
const noOutcomeLine = (tab) => !tab.lines(Q.role.status).some((l) => norm(l).startsWith(norm(Q.copy.quoted(''))))
/** One bubbling activation of node with the root laid out at ROOT: a pointer click at POINTER or a keyboard one on CONTROL. */
async function activate(tab, node, how) {
  if (!node) throw new Error('nothing to activate')
  layoutRoot(tab, BOUND.tabPx, ROOT).scrollTop = ROOT.scrollTop
  if (how === 'pointer') await clickBubbling(tab, node, POINTER)
  else await clickBubbling(tab, node, { detail: 0, clientX: 0, clientY: 0 }, { ...CONTROL, x: CONTROL.left, y: CONTROL.top, right: CONTROL.left + CONTROL.width, bottom: CONTROL.top + CONTROL.height })
}
/** A plain spot of row: its first leaf element that is no button and sits in no button (a click on the card itself). */
function plainSpot(tab, row) {
  const parents = parentsOf(tab)
  const inButton = (n) => { for (let at = n; at && at !== row; at = parents.get(at)) if (at.tag === 'button') return true; return false }
  return findAll([row], (n) => n !== row && !(n.children ?? []).some((ch) => typeof ch !== 'string') && !inButton(n))[0]
}
/** One tip with the expected text and role status; answers it. */
function assertTip(tab, lang = 'en') {
  const [tip, more] = tips(tab)
  assert.ok(tip && !more, 'one tip: ' + show(tipTexts(tab)))
  assert.deepEqual([norm(textOf(tip)), tip.props.role], [TIP.text[lang], TIP.role], show(tip.props))
  return tip
}
/** The tip's anchor (its style left / top) is the point in the root's content coordinates, within TIP.slackPx. */
function assertAnchor(tip, x, [yLow, yHigh], why) {
  const { left, top } = tip.props.style ?? {}
  const [ax, ay, rx] = [px(left), px(top), x - ROOT.left]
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

export function registerQuoteCases() {
  caseTest('TBQ-ST-02', 'insert true', '(updated, TIP) each press on a quote (a closed task in Completed too) calls insertQuote once with the JSON {id, title} and the Task summary, in click order; no outcome line, the "Quoted" tip; no request, no navigation', async (c) => {
    const tab = await onBoard(c, [P(1, 'blocked', { title: FIXTURE.hostileTitle }), P(2, 'todo'), P(3, 'dropped')])
    const fetches = tab.fetches().length
    await tab.press(quoteOf(tab, 1), 'quote 1')
    assert.deepEqual(tab.quotes.calls, [quoteOfTask(1, FIXTURE.hostileTitle)])
    assert.deepEqual(JSON.parse(tab.quotes.calls[0].text), { id: id(1), title: FIXTURE.hostileTitle }, 'proper JSON')
    assert.ok(noOutcomeLine(tab), 'no outcome line: ' + show(tab.lines(Q.role.status)))
    assert.deepEqual(tipTexts(tab), [TIP.text.en], 'the tip')
    await tab.press(quoteOf(tab, 1), 'quote 1 again')
    await tab.press(quoteOf(tab, 2), 'quote 2')
    await openCompleted(tab)
    await tab.press(quoteOf(tab, 3), 'quote closed 3')
    assert.deepEqual(tab.quotes.calls.map((x) => JSON.parse(x.text).id), [id(1), id(1), id(2), id(3)], 'one call per press, in click order')
    assert.equal(tab.fetches().length, fetches, 'no request: ' + show(tab.fetches().slice(fetches).map((f) => f.method + ' ' + f.path)))
    assert.ok(rowOf(tab, 2), 'still the same Project screen')
  })
  /** TIP: an insertQuote that throws (test data), a refusal like false. */
  const throwingSpy = () => { const spy = quoteSpy(); spy.actions = Object.freeze({ insertQuote(text, summary) { spy.calls.push({ text, summary }); throw new Error('fbtest composer refused') } }); return spy }
  for (const [label, quotes] of [['insert false', quoteSpy(false)], ['insert throws', throwingSpy()], ['no inputActions', null]]) {
    caseTest('TBQ-ST-03', label, '(updated, TIP) ' + label + ': "' + Q.copy.quoteRefused + '" (status or alert) and no "Quoted" tip; no request, the board unchanged', async (c) => {
      const tab = await onBoard(c, [P(1, 'todo'), P(2, 'blocked')], { quotes })
      const rows = () => show(tab.byAttr(Q.hook.task).map((r) => [r.props[Q.hook.task], r.props[Q.hook.status]]))
      const [before, fetches] = [rows(), tab.fetches().length]
      await tab.press(quoteOf(tab, 1), 'quote')
      if (quotes) assert.equal(quotes.calls.length, 1, 'insertQuote was asked once')
      const lines = [...tab.lines(Q.role.status), ...tab.lines(Q.role.alert)].map(norm)
      assert.ok(lines.includes(norm(Q.copy.quoteRefused)) && noOutcomeLine(tab), show(lines))
      assert.deepEqual([tips(tab), rows(), tab.fetches().length], [[], before, fetches], 'no tip, the board unchanged, no request')
    })
  }
  caseTest('TBQT-BVA-01', 'timing', 'a pointer click on a card\'s quote inserts the same quote once and shows one "Quoted" tip (role status), still there at 1.4 s and gone by 1.6 s; no outcome line at any time', async (c) => {
    const tab = await onBoard(c, [P(1, 'blocked')])
    const at = Date.now()
    await activate(tab, quoteOf(tab, 1), 'pointer')
    assert.deepEqual(tab.quotes.calls, [quoteOfTask(1)], 'the same quote as before')
    assertTip(tab)
    await sleep(Math.max(0, at + TIP.presentMs - Date.now()))
    await tab.settle()
    assertTip(tab)
    await sleep(Math.max(0, at + TIP.goneMs - Date.now()))
    await tab.settle()
    assert.deepEqual(tipTexts(tab), [], 'gone by ' + TIP.goneMs + ' ms')
    assert.ok(noOutcomeLine(tab), 'no outcome line')
  })
  caseTest('TBQT-EP-01', 'activations', 'each activation inserts the quote once and shows the tip anchored at its point: a pointer click on the quote and a plain click on the card at the pointer, a keyboard activation at the control\'s centre (x) and top edge to centre (y), a Home row\'s title at the pointer', async (c) => {
    const review = { id: 'r_fbtest_tip', whatToReview: 'fbtest a', howToVerify: 'fbtest b', createdAt: 1 }
    const pointer = [POINTER.clientX, [POINTER.clientY, POINTER.clientY]]
    const ACTIVATIONS = [
      ['the quote button', [task(1)], {}, (tab) => quoteOf(tab, 1), 'pointer', pointer],
      ['a plain card click', [task(1)], {}, (tab) => plainSpot(tab, rowOf(tab, 1)), 'pointer', pointer],
      ['a keyboard activation', [task(1)], {}, (tab) => quoteOf(tab, 1), 'keyboard', [CONTROL.left + CONTROL.width / 2, [CONTROL.top, CONTROL.top + CONTROL.height / 2]]],
      ['a Home row title', [task(1, { status: 'awaiting_review', review })], { open: null }, (tab) => findAll(tab.byAttr(HOME.hook.row, id(1)), (n) => n.props?.[Q.hook.quote] !== undefined)[0], 'pointer', pointer],
    ]
    for (const [label, tasks, options, nodeOf, how, [x, y]] of ACTIVATIONS) {
      const tab = await onBoard(c, tasks, options)
      await activate(tab, nodeOf(tab), how)
      assert.deepEqual(tab.quotes.calls, [quoteOfTask(1)], label)
      assertAnchor(assertTip(tab), x, y, label)
    }
  })
  caseTest('TBQT-EP-02', 'zh', 'with DSH in Chinese the tip reads ' + TIP.text.zh + ' and the quote\'s label is ' + Q.copy.taskLabel.zh, async (c) => {
    const tab = await onBoard(c, [task(1)], { lang: 'zh' })
    await activate(tab, quoteOf(tab, 1), 'pointer')
    assert.deepEqual(tab.quotes.calls, [quoteOfTask(1, FIXTURE.title(1), 'zh')])
    assertTip(tab, 'zh')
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
