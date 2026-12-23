/**
 * Quoting a task (TBQ-ST-02, ST-03, TBQT-*; the lead, 2026-11-30 D; TIP, the owner, 2026-12-05): insertQuote's two
 * plain lines (the title, then "— Task · id"; 2026-12-23, before a JSON object) and Task summary; a success's "Quoted" tip above the pointer, or above the control's centre for a keyboard
 * activation (detail 0), anchored in the board root's content coordinates (the point minus the root's origin plus its
 * scroll offset), entering and leaving with the shared motion (MOTION) and gone after ~1.5 s; a refusal's line and no tip.
 */
import assert from 'node:assert/strict'
import { sleep } from 'fishball-test-helpers/wait'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll } from 'fishball-test-helpers/react-shim'
import { BOUND, FIXTURE, HOME, MOTION, Q, THEME, TIP } from './constants.mjs'
import { BELONGS, HIDES } from '../unseen-fixtures.mjs'
import { DEFAULT_PROJECT, board, boardTab, inChromium, layoutRoot, project, quoteSpy, task, throwingQuoteSpy } from './page.mjs'
import { P, POINTER, assertTip, assertTipLifetime, classOn, clickBubbling, composerQuote, id, norm, onBoard, openCompleted, parentsOf, quoteOf, reducedMotion, rowOf, show, soon, tipTexts, tips, tr } from './board-readers.mjs'

/** Test data: a keyboard-activated control's box, the board root's origin and scroll offset. */
const CONTROL = Object.freeze({ left: 60, top: 300, width: 100, height: 24 })
const ROOT = Object.freeze({ left: 10, top: 20, scrollTop: 40 })
const px = (v) => (typeof v === 'number' ? v : Number.parseFloat(String(v)))
/** The quote the composer gets for task n: the title's line, "— Task · id" and the Task summary. */
const quoteOfTask = (n, title = FIXTURE.title(n), lang = 'en') => composerQuote(id(n), title, Q.copy.taskLabel[lang])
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
/** MOTION: the tip read every TIP.pollMs until `at` + `goneMs`: whether it wore the exit class while drawn, and is gone at the end. */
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

/** How DSH puts a quote into the sent message (one `> ` a line). */
const sent = (text) => text.split('\n').map((line) => '> ' + line).join('\n')

export function registerQuoteCases() {
  caseTest('TBQ-DT-01', 'the sent chip', 'the board registers one user-text rule, before DSH\'s own quote rule: it claims exactly the quotes the board makes (task, Project, next step, en and zh, several, words beside them) and draws the words alone, the source for the hover; a selection, the old JSON, a third line, a source without an id and an id in the words stay DSH\'s', async (c) => {
    const tab = await onBoard(c, [P(1, 'blocked', { title: 'Short' })])
    const [rule, more] = tab.userTextRules
    assert.ok(rule && !more && rule.order < -10, 'one rule, before DSH\'s quote rule')
    await tab.press(quoteOf(tab, 1), 'quote')
    const task1 = sent(tab.quotes.calls[0].text)
    const OURS = [[task1, 'Short', 'Task · ' + id(1)], ['> 春季选题\n> — 项目 · p_default', '春季选题', '项目 · p_default'], ['> Do it\n> — Next steps · Work · Plans · m_1a-2', 'Do it', 'Next steps · Work · Plans · m_1a-2']]
    const [entry] = tab.world.entries('conversation.user.text.node').filter((e) => e.options.key === rule.id)
    for (const [quoted, words, source] of OURS) {
      for (const [before, after] of [['', ''], ['first\n\n', '\n\nthen'], ['> a selection\n\n', '']]) {
        const node = rule.match(before + quoted + after, 0)
        assert.deepEqual([node.id, node.start, node.end], [rule.id, before.length, before.length + quoted.length], quoted)
        const { props } = entry.Component({ node })
        assert.deepEqual([props.summary.label + props.summary.body, props.summary.detail], [words, source], quoted)
        assert.equal(rule.match(before + quoted + after, node.end), undefined, 'only once')
      }
    }
    const two = OURS[0][0] + '\n\n' + OURS[1][0]
    assert.equal(rule.match(two, rule.match(two, 0).end).start, OURS[0][0].length + 2, 'the second one')
    for (const other of ['plain', '> a selection', '> {"id": "t_1", "title": "x"}', '> a\n> b\n> — Task · t_1', '> a\n> — Task', '> a — Task · t_1', '> a\n> Task · t_1', '> \n> — Task · t_1']) assert.equal(rule.match(other, 0), undefined, other)
  })
  caseTest('TBQ-EP-01', 'unseen characters', 'a task\'s title and a Project\'s name are quoted without characters nobody sees (' + HIDES.map(([label]) => label).join(', ') + '); a joiner where it belongs stays (' + BELONGS.map(([label]) => label).join(', ') + ')', async (c) => {
    for (const [label, text, clean = text] of [...HIDES, ...BELONGS]) {
      const tab = await onBoard(c, [P(1, 'blocked', { title: text })])
      await tab.press(quoteOf(tab, 1), label)
      assert.equal(tab.quotes.calls.at(-1).text, quoteOfTask(1, clean).text, label)
      const named = project('p_fbtest_unseen', text)
      const page = await boardTab(c, { open: named.id })
      await page.deliver(board([task(2, { project: named })], [DEFAULT_PROJECT, named]))
      await page.press(page.byAttr(Q.hook.quote, named.id)[0], label)
      assert.equal(page.quotes.calls.at(-1).text, composerQuote(named.id, clean, Q.copy.projectLabel.en).text, label)
    }
  })
  caseTest('TBQ-ST-02', 'insert true', '(updated, TIP) each press on a quote (a closed task in Completed too) calls insertQuote once with two plain lines (a hostile title on one, then "— Task · id") and the Task summary, in click order; no outcome line, the "Quoted" tip; no request, no navigation', async (c) => {
    const tab = await onBoard(c, [P(1, 'blocked', { title: FIXTURE.hostileTitle }), P(2, 'in_progress'), P(3, 'dropped')])
    const fetches = tab.fetches().length
    await tab.press(quoteOf(tab, 1), 'quote 1')
    assert.deepEqual(tab.quotes.calls, [quoteOfTask(1, FIXTURE.hostileTitle)])
    assert.equal(tab.quotes.calls[0].text.split(/[\r\n\u2028\u2029]/).length, 2, 'two lines')
    assert.ok(noOutcomeLine(tab), 'no outcome line: ' + show(tab.lines(Q.role.status)))
    assert.deepEqual(tipTexts(tab), [TIP.text.en], 'the tip')
    await tab.press(quoteOf(tab, 1), 'quote 1 again')
    await tab.press(quoteOf(tab, 2), 'quote 2')
    await openCompleted(tab)
    await tab.press(quoteOf(tab, 3), 'quote closed 3')
    assert.deepEqual(tab.quotes.calls.map((x) => x.text.split(' · ').at(-1)), [id(1), id(1), id(2), id(3)], 'one call per press, in click order')
    assert.equal(tab.fetches().length, fetches, 'no request: ' + show(tab.fetches().slice(fetches).map((f) => f.method + ' ' + f.path)))
    assert.ok(rowOf(tab, 2), 'still the same Project screen')
  })
  for (const [label, quotes] of [['insert false', quoteSpy(false)], ['insert throws', throwingQuoteSpy()], ['no inputActions', null]]) {
    caseTest('TBQ-ST-03', label, '(updated, TIP) ' + label + ': "' + Q.copy.quoteRefused + '" (status or alert) and no "Quoted" tip; no request, the board unchanged', async (c) => {
      const tab = await onBoard(c, [P(1, 'in_progress'), P(2, 'blocked')], { quotes })
      const rows = () => show(tab.byAttr(Q.hook.task).map((r) => [r.props[Q.hook.task], r.props[Q.hook.status]]))
      const [before, fetches] = [rows(), tab.fetches().length]
      await tab.press(quoteOf(tab, 1), 'quote')
      if (quotes) assert.equal(quotes.calls.length, 1, 'insertQuote was asked once')
      const lines = [...tab.lines(Q.role.status), ...tab.lines(Q.role.alert)].map(norm)
      assert.ok(lines.includes(norm(Q.copy.quoteRefused)) && noOutcomeLine(tab), show(lines))
      assert.deepEqual([tips(tab), rows(), tab.fetches().length], [[], before, fetches], 'no tip, the board unchanged, no request')
    })
  }
  caseTest('TBQT-BVA-01', 'timing', '(updated, MOTION: the exit added) a pointer click on a card\'s quote inserts the same quote once and shows one "Quoted" tip (role status), still there at ' + TIP.presentMs + ' ms and gone by ' + TIP.goneMs + ' ms; no outcome line at any time', async (c) => {
    const tab = await onBoard(c, [P(1, 'blocked')])
    const at = Date.now()
    await activate(tab, quoteOf(tab, 1), 'pointer')
    assert.deepEqual(tab.quotes.calls, [quoteOfTask(1)], 'the same quote as before')
    assertTip(tab)
    await assertTipLifetime(tab, at)
    assert.ok(noOutcomeLine(tab), 'no outcome line')
  })
  // MOTION: the tip's enter and exit; with reduced motion (the page's matchMedia) it is just removed.
  for (const reduced of [false, true]) {
    const goneMs = reduced ? TIP.reducedGoneMs : TIP.goneMs
    caseTest('TBQT-ST-0' + (reduced ? 2 : 1), reduced ? 'reduced motion' : 'motion', (reduced ? 'with reduced motion the tip is still there at ' + TIP.presentMs + ' ms, then just removed (never wearing ' + MOTION.cls.exit + ')' : 'the tip enters wearing ' + MOTION.cls.enter + ', is still there at ' + TIP.presentMs + ' ms, then wears ' + MOTION.cls.exit + ' while it leaves') + ', gone by ' + goneMs + ' ms', async (c) => {
      const tab = await onBoard(c, [task(1)], reduced ? { media: reducedMotion } : {})
      const at = Date.now()
      await activate(tab, quoteOf(tab, 1), 'pointer')
      if (!reduced) assert.ok(await soon(tab, () => classOn(tab, TIP.hook, undefined, MOTION.cls.enter)), 'the tip enters: ' + show(tips(tab).map((n) => n.props)))
      await sleep(Math.max(0, at + TIP.presentMs - Date.now()))
      await tab.settle()
      assertTip(tab)
      assert.deepEqual(await watchTipLeave(tab, at, goneMs), { exited: !reduced, gone: true }, reduced ? 'just removed' : 'it leaves with the exit animation, then is removed')
    })
  }
  caseTest('TBQT-EP-01', 'activations', 'each activation inserts the quote once and shows the tip anchored at its point: a pointer click on the quote and a plain click on the card at the pointer, a keyboard activation at the control\'s centre (x) and top edge to centre (y), a Home row\'s title at the pointer; with DSH in Chinese the tip reads ' + TIP.text.zh + ' and the quote\'s label is ' + Q.copy.taskLabel.zh, async (c) => {
    const review = { id: 'r_fbtest_tip', whatToReview: 'fbtest a', howToVerify: 'fbtest b', createdAt: 1 }
    const pointer = [POINTER.clientX, [POINTER.clientY, POINTER.clientY]]
    const ACTIVATIONS = [
      ['the quote button', [task(1)], {}, (tab) => quoteOf(tab, 1), 'pointer', pointer],
      ['a plain card click', [task(1)], {}, (tab) => plainSpot(tab, rowOf(tab, 1)), 'pointer', pointer],
      ['a keyboard activation', [task(1)], {}, (tab) => quoteOf(tab, 1), 'keyboard', [CONTROL.left + CONTROL.width / 2, [CONTROL.top, CONTROL.top + CONTROL.height / 2]]],
      ['a Home row title', [task(1, { status: 'awaiting_review', review })], { open: null }, (tab) => findAll(tab.byAttr(HOME.hook.row, id(1)), (n) => n.props?.[Q.hook.quote] !== undefined)[0], 'pointer', pointer],
      ['zh', [task(1)], { lang: 'zh' }, (tab) => quoteOf(tab, 1), 'pointer', pointer],
    ]
    for (const [label, tasks, options, nodeOf, how, [x, y]] of ACTIVATIONS) {
      const tab = await onBoard(c, tasks, options)
      await activate(tab, nodeOf(tab), how)
      assert.deepEqual(tab.quotes.calls, [quoteOfTask(1, FIXTURE.title(1), options.lang)], label)
      assertAnchor(assertTip(tab, options.lang), x, y, label)
    }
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
