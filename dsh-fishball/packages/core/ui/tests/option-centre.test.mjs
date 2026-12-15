/**
 * Option centring (the owner, 2026-12-15: the option elements sat off-centre in their box), black box in the live deck
 * page (./support/deck-live.mjs), on Chromium's own layout:
 * C1 an option's content (its selection mark beside its text) is centred VERTICALLY in the option button's content box,
 *    for a single-line and a multi-line label, on a review card and an approval card alike, and so is each of its two
 *    parts (the mark and the text) on its own;
 * C2 the content is centred HORIZONTALLY in that box (equal free space at its start and end);
 * C4 a wrapped label's glyphs are centred in the label's box (each line's ink, so a three-line label does not sit
 *    left of centre); a one-line label's box keeps its place.
 * C3 the invisible selection mark in DSH's composer never shifts an option: the geometry is the same before and after
 *    a pick puts it there.
 * Techniques: EP (card kind × label lines), BVA (the 1 px tolerance of a centred box).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { deckLive } from './support/deck-live.mjs'
import { deckFrame, multi, qCard, reviewCard, single } from './support/deck-cards.mjs'
import { deckCase, pick, until } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())

/** Centred within this many CSS px (sub-pixel rounding of the layout). */
const TOLERANCE_PX = 1
const LONG = 'FBTEST 一个很长的选项标签，'.repeat(8)
/** About three lines at the harness's card width (the row asserts it is exactly three). */
const THREE = 'FBTEST 三行标签：一二三四五六七八九十，'.repeat(6) + '末'
const approvalCard = (labels) => qCard([single('q', 'FBTEST-OC deploy?', [{ label: labels[0], approve: true }, { label: labels[1], needsNote: true }], { choiceRequired: true })])
/** [row, the card, its option labels]. */
const CARDS = Object.freeze([
  ['a review card, one-line labels', () => reviewCard('fbtest-oc-review', 'FBTEST-OC review'), ['接受', '退回']],
  ['an approval card, one-line labels', () => approvalCard(['批准', '拒绝']), ['批准', '拒绝']],
  ['an approval card, a multi-line label', () => approvalCard(['批准', LONG]), ['批准', LONG]],
  ['an approval card, a three-line label', () => approvalCard(['批准', THREE]), ['批准', THREE], 3],
  ['a review card, a step option', () => reviewCard('fbtest-oc-step', 'FBTEST-OC step', { option: '批准' }), ['批准', '退回']],
])

/** Page-side: each front option's free space around its content inside the button's content box (CSS px). */
const GEOMETRY = String(function geometry() {
  return [...document.querySelectorAll('[data-fishball-deck-front] [data-fishball-deck-option]')].map((button) => {
    const box = button.getBoundingClientRect()
    const style = getComputedStyle(button)
    const inner = { top: box.top + parseFloat(style.paddingTop), bottom: box.bottom - parseFloat(style.paddingBottom), left: box.left + parseFloat(style.paddingLeft), right: box.right - parseFloat(style.paddingRight) }
    const parts = [...button.children].map((child) => child.getBoundingClientRect())
    const content = { top: Math.min(...parts.map((r) => r.top)), bottom: Math.max(...parts.map((r) => r.bottom)), left: Math.min(...parts.map((r) => r.left)), right: Math.max(...parts.map((r) => r.right)) }
    return {
      label: button.getAttribute('data-fishball-deck-option'),
      height: box.height,
      above: content.top - inner.top, below: inner.bottom - content.bottom,
      before: content.left - inner.left, after: inner.right - content.right,
      // The label's lines and the free space beside its glyphs inside its own box (C4).
      ...(() => {
        const b = button.querySelector('b')
        const range = document.createRange()
        range.selectNodeContents(b)
        const lines = [...range.getClientRects()].filter((r) => r.width > 0)
        const box = b.getBoundingClientRect()
        return { lines: new Set(lines.map((r) => Math.round(r.top))).size, inkSlack: lines.map((r) => (r.left - box.left) - (box.right - r.right)) }
      })(),
      // Each part's own centre line against the content box's (0: centred).
      partOffsets: parts.map((r) => (r.top + r.height / 2) - (inner.top + inner.bottom) / 2),
    }
  })
})
const measure = (d) => d.run('(' + GEOMETRY + ')()')
const round = (rows) => rows.map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * 100) / 100 : Array.isArray(v) ? v.map((n) => Math.round(n * 100) / 100) : v.slice(0, 12)])))

function assertCentred(rows, note) {
  for (const row of rows) {
    const where = note + ' ' + JSON.stringify(round([row])[0])
    assert.ok(Math.abs(row.above - row.below) <= TOLERANCE_PX, 'C1 vertically off-centre: ' + where)
    assert.ok(Math.abs(row.before - row.after) <= TOLERANCE_PX, 'C2 horizontally off-centre: ' + where)
    if (row.lines > 1) assert.ok(row.inkSlack.every((slack) => Math.abs(slack) <= 2 * TOLERANCE_PX), 'C4 a wrapped line\'s glyphs are off-centre: ' + where)
    assert.ok(row.partOffsets.every((offset) => Math.abs(offset) <= TOLERANCE_PX), 'C1 a part (the mark or the text) is off the centre line: ' + where)
  }
}

for (const [row, make, labels, lines] of CARDS) {
  deckCase('DECK-OPTION-CENTRE-01', row, 'C1/C2/C3: ' + row + ' expanded → every option\'s content is centred in its button (±' + TOLERANCE_PX + ' px both ways); after ' + labels[0] + ' is picked (the mark in DSH\'s draft) the geometry is unchanged', async (t) => {
    const d = await live.open(t, { lang: 'zh' })
    await d.deliver(deckFrame([make()]))
    await d.openDeck()
    await until(d, (s) => (s.deck?.front?.options ?? []).length === labels.length)
    const before = await measure(d)
    if (lines) assert.equal(before[1].lines, lines, 'precondition: the label wraps to ' + lines + ' lines')
    assertCentred(before, row)
    await pick(d, [labels[0]])
    await until(d, (s) => s.deck.front.options.some((o) => o.checked === 'true'))
    const picked = await measure(d)
    assert.deepEqual(round(picked).map(({ label, above, below, before: b, after: a }) => [label, above, below, b, a]), round(before).map(({ label, above, below, before: b, after: a }) => [label, above, below, b, a]), 'C3: the pick moved an option')
  })
}

/**
 * Option alignment (the owner, 2026-12-15, a screenshot of a live card: a wrapped long label's mark sat at the card's left
 * while two short labels' marks sat far right, a ragged diagonal), on the three option shapes of that card (a long label
 * wrapping to two lines, a short label, a short label with a longer description), single- and multi-choice:
 * C5 every option's selection mark shares ONE left edge (one column), whatever its label's length;
 * C6 the label's lines and the description's lines are each centred on the option button's centre line, so the text
 *    still reads centred in the card (the ruling C2 keeps);
 * C7 neither the wrapped label nor a short one pushes a row past the options column: every button, and every part of
 *    it, lies inside it.
 * Techniques: EP (label shape × choice kind × column width), BVA (the 1 px tolerance).
 */
/** About two lines at the harness's card width (the row asserts exactly two). */
const TWO = 'FBTEST 一个很长的选项标签，'.repeat(5)
const SHAPES = Object.freeze([{ label: TWO }, { label: '退回' }, { label: '暂缓', description: 'FBTEST 暂缓处理并在下一轮评审时再看一次这项改动' }])
/** [row, the question maker, the column width (CSS px; undefined: the harness's), the long label's lines]. */
const ALIGN = Object.freeze([
  ['single choice', single, undefined, 2],
  ['multi choice', multi, undefined, 2],
  ['single choice, a narrow column', single, 380],
])

/** Page-side: per front option, its mark's left edge, its text lines' centres against its content box's, and overflow. */
const ALIGNMENT = String(function alignment() {
  const column = document.querySelector('[data-fishball-deck-front] [data-fishball-deck-option]').closest('[role=radiogroup],[role=group]').getBoundingClientRect()
  return [...document.querySelectorAll('[data-fishball-deck-front] [data-fishball-deck-option]')].map((button) => {
    const box = button.getBoundingClientRect()
    const style = getComputedStyle(button)
    const centre = (box.left + parseFloat(style.paddingLeft) + box.right - parseFloat(style.paddingRight)) / 2
    const linesOf = (el) => { const range = document.createRange(); range.selectNodeContents(el); return [...range.getClientRects()].filter((r) => r.width > 0) }
    const texts = [...button.querySelectorAll('b, [class] > span:not([class])')]
    const label = linesOf(button.querySelector('b'))
    const rects = [box, ...[...button.querySelectorAll('*')].map((el) => el.getBoundingClientRect())]
    return {
      label: button.getAttribute('data-fishball-deck-option'),
      markLeft: button.firstElementChild.getBoundingClientRect().left,
      lines: new Set(label.map((r) => Math.round(r.top))).size,
      // Each text line's centre minus the button content box's centre (0: centred).
      lineOffsets: texts.flatMap(linesOf).map((r) => (r.left + r.right) / 2 - centre),
      // How far the widest part reaches past the options column at either side (<= 0: inside).
      spill: Math.max(...rects.map((r) => Math.max(column.left - r.left, r.right - column.right))),
    }
  })
})

for (const [row, make, width, lines] of ALIGN) {
  deckCase('DECK-OPTION-ALIGN-01', row, 'C5/C6/C7: ' + row + ', a two-line label, a short label and a short label with a long description → the marks share one left edge, every text line is centred in its button (±' + TOLERANCE_PX + ' px) and nothing leaves the options column', async (t) => {
    const d = await live.open(t, { lang: 'zh', ...(width ? { width } : {}) })
    await d.deliver(deckFrame([qCard([make('q', 'FBTEST-OA which?', SHAPES)])]))
    await d.openDeck()
    await until(d, (s) => (s.deck?.front?.options ?? []).length === SHAPES.length)
    const rows = await d.run('(' + ALIGNMENT + ')()')
    const where = row + ' ' + JSON.stringify(round(rows))
    if (lines) assert.equal(rows[0].lines, lines, 'precondition: the long label wraps to ' + lines + ' lines: ' + where)
    else assert.ok(rows[0].lines > 1, 'precondition: the long label wraps: ' + where)
    assert.deepEqual(rows.slice(1).map((r) => r.lines), [1, 1], 'precondition: the short labels hold one line: ' + where)
    const lefts = rows.map((r) => r.markLeft)
    assert.ok(Math.max(...lefts) - Math.min(...lefts) <= TOLERANCE_PX, 'C5 the marks do not share one left edge: ' + where)
    for (const r of rows) {
      assert.ok(r.lineOffsets.every((offset) => Math.abs(offset) <= TOLERANCE_PX), 'C6 a text line is off the button\'s centre line: ' + where)
      assert.ok(r.spill <= TOLERANCE_PX, 'C7 an option leaves the options column: ' + where)
    }
  })
}
