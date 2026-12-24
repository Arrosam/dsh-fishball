/**
 * Option layout (the owner, 2026-12-15), black box in the live deck page (./support/deck-live.mjs), on Chromium's own
 * layout. His "居中" (off-centre options are a defect) meant VERTICAL centring (上下居中); horizontally everything is
 * LEFT aligned ("向左对齐"). The horizontal-centring assertions this file once held (old C2: equal free space at the
 * content's start and end; old C4/C6: each text line centred) encoded a misreading of that ruling and were migrated by the
 * owner's correction of 2026-12-15 to the left-alignment facts of DECK-OPTION-ALIGN-01 below.
 *
 * DECK-OPTION-CENTRE-01 (vertical):
 * C1 an option's content (its selection mark beside its text) is centred VERTICALLY in the option button's content box
 *    (equal free space above and below), for a one-line, a two-line and a three-line label, on a review card and an
 *    approval card alike, and so is each of its two parts on its own: the mark's centre and the text block's centre are
 *    the button's centre;
 * C3 the invisible selection mark in DSH's composer never shifts an option: the geometry is the same before and after
 *    a pick puts it there.
 * Techniques: EP (card kind × label lines), BVA (the 1 px tolerance of a centred box).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { approvalCard } from './support/approval-card.mjs'
import { deckLive } from './support/deck-live.mjs'
import { HOOK, REVIEW_SOURCE, deckFrame, multi, projectedCard, qCard, reviewCard, single } from './support/deck-cards.mjs'
import { deckCase, outsideSpot, pick, pickedLabels, show, until } from './support/deck-steps.mjs'
import { channels } from './support/tree-page.mjs'

const live = deckLive()
after(() => live.stop())

/** Aligned or centred within this many CSS px (sub-pixel rounding of the layout). */
const TOLERANCE_PX = 1
const LONG = 'FBTEST 一个很长的选项标签，'.repeat(8)
/** About two lines at the harness's card width (the rows assert exactly two). */
const TWO = 'FBTEST 一个很长的选项标签，'.repeat(5)
/** About three lines at the harness's card width (the row asserts it is exactly three). */
const THREE = 'FBTEST 三行标签：一二三四五六七八九十，'.repeat(6) + '末'
/** A review with labels of its own (an approval's two are core's, always short). */
const labelledReview = (labels) => projectedCard([single('q', 'FBTEST-OC deploy?', [labels[0], { label: labels[1], needsNote: true }], { choiceRequired: true })], REVIEW_SOURCE)
/** [row, the card, its option labels, the second label's lines]. */
const CARDS = Object.freeze([
  ['a review card, one-line labels', () => reviewCard('fbtest-oc-review', 'FBTEST-OC review'), ['接受', '退回'], 1],
  ['an approval card', () => approvalCard(), ['Allow once', 'Reject']],
  ['a review card, a two-line label', () => labelledReview(['批准', TWO]), ['批准', TWO], 2],
  ['a review card, a multi-line label', () => labelledReview(['批准', LONG]), ['批准', LONG]],
  ['a review card, a three-line label', () => labelledReview(['批准', THREE]), ['批准', THREE], 3],
  ['a review card, a step option', () => reviewCard('fbtest-oc-step', 'FBTEST-OC step', { option: '批准' }), ['批准', '退回']],
])

/**
 * Page-side: the rendered lines of an element's contents, one box per line (the non-empty client rects of its contents
 * merged by line, so an icon and the text beside it read as one line from its start).
 */
const LINES_OF = 'const linesOf = (el) => { const range = document.createRange(); range.selectNodeContents(el); const lines = []; for (const r of range.getClientRects()) { if (r.width <= 0) continue; const mid = r.top + r.height / 2; const line = lines.find((l) => mid >= l.top && mid <= l.bottom); if (line) { line.left = Math.min(line.left, r.left); line.right = Math.max(line.right, r.right) } else lines.push({ top: r.top, bottom: r.bottom, left: r.left, right: r.right }) } return lines.map((line) => ({ ...line, width: line.right - line.left })) }'
/** Page-side: each front option's free space above and below its content inside the button's content box (CSS px). */
const GEOMETRY = String(function geometry() {
  return [...document.querySelectorAll('[data-fishball-deck-front] [data-fishball-deck-option]')].map((button) => {
    const box = button.getBoundingClientRect()
    const style = getComputedStyle(button)
    const inner = { top: box.top + parseFloat(style.paddingTop), bottom: box.bottom - parseFloat(style.paddingBottom) }
    const parts = [...button.children].map((child) => child.getBoundingClientRect())
    const content = { top: Math.min(...parts.map((r) => r.top)), bottom: Math.max(...parts.map((r) => r.bottom)), left: Math.min(...parts.map((r) => r.left)), right: Math.max(...parts.map((r) => r.right)) }
    // eslint-disable-next-line no-undef
    const lines = linesOf(button.querySelector('b'))
    return {
      label: button.getAttribute('data-fishball-deck-option'),
      height: box.height,
      above: content.top - inner.top, below: inner.bottom - content.bottom,
      left: content.left - box.left, right: box.right - content.right,
      lines: new Set(lines.map((r) => Math.round(r.top))).size,
      // Each part's (the mark's, the text block's) own centre line against the content box's (0: centred).
      partOffsets: parts.map((r) => (r.top + r.height / 2) - (inner.top + inner.bottom) / 2),
    }
  })
})
const pageFn = (fn) => '(() => { ' + LINES_OF + '; return (' + fn + ')() })()'
const measure = (d) => d.run(pageFn(GEOMETRY))
const round = (rows) => rows.map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * 100) / 100 : Array.isArray(v) ? v.map((n) => Math.round(n * 100) / 100) : v.slice(0, 12)])))

function assertVerticallyCentred(rows, note) {
  for (const row of rows) {
    const where = note + ' ' + JSON.stringify(round([row])[0])
    assert.ok(Math.abs(row.above - row.below) <= TOLERANCE_PX, 'C1 vertically off-centre: ' + where)
    assert.ok(row.partOffsets.every((offset) => Math.abs(offset) <= TOLERANCE_PX), 'C1 a part (the mark or the text block) is off the vertical centre: ' + where)
  }
}

for (const [row, make, labels, lines] of CARDS) {
  deckCase('DECK-OPTION-CENTRE-01', row, 'C1/C3: ' + row + ' expanded → every option\'s content, its mark and its text block are centred vertically in its button (±' + TOLERANCE_PX + ' px); after ' + labels[0] + ' is picked (the mark in DSH\'s draft) the geometry is unchanged', async (t) => {
    const d = await live.open(t, { lang: 'zh' })
    await d.deliver(deckFrame([make()]))
    await d.openDeck()
    await until(d, (s) => (s.deck?.front?.options ?? []).length === labels.length)
    const before = await measure(d)
    if (lines) assert.equal(before[1].lines, lines, 'precondition: the label holds ' + lines + ' line(s)')
    assertVerticallyCentred(before, row)
    await pick(d, [labels[0]])
    await until(d, (s) => s.deck.front.options.some((o) => o.checked === 'true'))
    const picked = await measure(d)
    const shape = (rows) => round(rows).map(({ label, above, below, left, right }) => [label, above, below, left, right])
    assert.deepEqual(shape(picked), shape(before), 'C3: the pick moved an option')
  })
}

/**
 * DECK-OPTION-ALIGN-01 (horizontal; the owner, 2026-12-15, a screenshot of a live card: a wrapped long label's mark sat at
 * the card's left while two short labels' marks sat far right, a ragged diagonal; then "向左对齐"), on the three option
 * shapes of that card (a long label wrapping to two lines, a short label, a short label with a longer description), single- and multi-choice:
 * C5 every option's selection mark shares ONE left edge (one column) at the start of the button's content box, whatever
 *    its label's length;
 * C6 every text line (label, description) of every option starts at ONE shared left edge, right after the
 *    mark column (the mark, then the row's column gap); no line is centred horizontally (migrated from the old horizontal
 *    centring of the text, see the head of this file);
 * C7 neither the wrapped label nor a short one pushes a row past the options column: every button, and every part of
 *    it, lies inside it.
 * Techniques: EP (label shape × choice kind × column width), BVA (the 1 px tolerance).
 */
const SHAPES = Object.freeze([{ label: TWO }, { label: '退回' }, { label: '暂缓', description: 'FBTEST 暂缓处理并在下一轮评审时再看一次这项改动' }])
/** [row, the question maker, the column width (CSS px; undefined: the harness's), the long label's lines]. */
const ALIGN = Object.freeze([
  ['single choice', single, undefined, 2],
  ['multi choice', multi, undefined, 2],
  ['single choice, a narrow column', single, 380],
])

/** Page-side: per front option, its mark's edges, its text lines' left edges and centres, and overflow. */
const ALIGNMENT = String(function alignment() {
  const column = document.querySelector('[data-fishball-deck-front] [data-fishball-deck-option]').closest('[role=radiogroup],[role=group]').getBoundingClientRect()
  return [...document.querySelectorAll('[data-fishball-deck-front] [data-fishball-deck-option]')].map((button) => {
    const box = button.getBoundingClientRect()
    const style = getComputedStyle(button)
    const inner = { left: box.left + parseFloat(style.paddingLeft), right: box.right - parseFloat(style.paddingRight) }
    const [mark, body] = button.children
    const markBox = mark.getBoundingClientRect()
    // eslint-disable-next-line no-undef
    const texts = [...body.children].flatMap(linesOf)
    const textLeft = Math.min(...texts.map((r) => r.left))
    const rects = [box, ...[...button.querySelectorAll('*')].map((el) => el.getBoundingClientRect())]
    return {
      label: button.getAttribute('data-fishball-deck-option'),
      markLeft: markBox.left, markInset: markBox.left - inner.left,
      // eslint-disable-next-line no-undef
      lines: new Set(linesOf(body.querySelector('b')).map((r) => Math.round(r.top))).size,
      lineLefts: texts.map((r) => r.left),
      // The text's start against the mark column's end plus the row's column gap (0: right after it).
      textStart: textLeft - (markBox.right + parseFloat(style.columnGap)),
      // Each line narrower than the text column: its centre minus the text column's centre (0: centred).
      narrowCentres: texts.filter((r) => r.width < inner.right - textLeft - 2).map((r) => (r.left + r.right) / 2 - (textLeft + inner.right) / 2),
      // How far the widest part reaches past the options column at either side (<= 0: inside).
      spill: Math.max(...rects.map((r) => Math.max(column.left - r.left, r.right - column.right))),
    }
  })
})
const spread = (values) => Math.max(...values) - Math.min(...values)

for (const [row, make, width, lines] of ALIGN) {
  deckCase('DECK-OPTION-ALIGN-01', row, 'C5/C6/C7: ' + row + ', a two-line label, a short label and a short label with a long description → the marks share one left edge, every text line starts at one left edge right after the mark column (±' + TOLERANCE_PX + ' px), no line is centred and nothing leaves the options column', async (t) => {
    const d = await live.open(t, { lang: 'zh', ...(width ? { width } : {}) })
    await d.deliver(deckFrame([qCard([make('q', 'FBTEST-OA which?', SHAPES)])]))
    await d.openDeck()
    await until(d, (s) => (s.deck?.front?.options ?? []).length === SHAPES.length)
    const rows = await d.run(pageFn(ALIGNMENT))
    const where = row + ' ' + JSON.stringify(round(rows))
    if (lines) assert.equal(rows[0].lines, lines, 'precondition: the long label wraps to ' + lines + ' lines: ' + where)
    else assert.ok(rows[0].lines > 1, 'precondition: the long label wraps: ' + where)
    assert.deepEqual(rows.slice(1).map((r) => r.lines), [1, 1], 'precondition: the short labels hold one line: ' + where)
    assert.ok(spread(rows.map((r) => r.markLeft)) <= TOLERANCE_PX, 'C5 the marks do not share one left edge: ' + where)
    assert.ok(spread(rows.flatMap((r) => r.lineLefts)) <= TOLERANCE_PX, 'C6 the text lines do not share one left edge: ' + where)
    for (const r of rows) {
      assert.ok(Math.abs(r.markInset) <= TOLERANCE_PX, 'C5 a mark is not at the start of its button: ' + where)
      assert.ok(Math.abs(r.textStart) <= TOLERANCE_PX, 'C6 the text does not begin right after the mark column: ' + where)
      assert.ok(r.narrowCentres.every((offset) => Math.abs(offset) > TOLERANCE_PX), 'C6 a text line is centred horizontally: ' + where)
      assert.ok(r.spill <= TOLERANCE_PX, 'C7 an option leaves the options column: ' + where)
    }
  })
}

/**
 * DECK-OPTION-HOVER-01: the real pointer on an option adds ONE translucent layer over the option's own look:
 * black in DSH's light theme, white in its dark one (body[data-ds-dark-theme]).
 * H1 at rest the option draws no background image; hovered, its computed background-image is one linear-gradient whose
 *    every stop is the theme's colour with 0 < alpha < 1 (the strength is a design value, not pinned);
 * H2 hovered, its computed background-color and box-shadow (its drawn border) are those it has at rest; the pointer gone,
 *    all three are the resting values again;
 * H3 a locked (disabled) option gets no highlight.
 * Techniques: EP (card kind × theme), decision table (selected × hovered × disabled), state transition (rest → hover → rest).
 */
const HOVER = Object.freeze([
  ['single choice', () => qCard([single('q', 'FBTEST-OH which?', ['甲', '乙'])]), ['甲', '乙']],
  ['multi choice', () => qCard([multi('q', 'FBTEST-OH which?', ['甲', '乙'])]), ['甲', '乙']],
  ['a review card', () => reviewCard('fbtest-oh-review', 'FBTEST-OH review'), ['接受', '退回']],
])
/** [theme, dark, the rgb channel value of its hover layer (each of the three), that colour's name]. */
const THEMES = Object.freeze([['light', false, 0, 'black'], ['dark', true, 255, 'white']])
const COLOUR = /(?:rgba?|color)\([^()]*\)/g
/** One linear-gradient of colour stops only (each colour written as #), after an optional direction. */
const ONE_GRADIENT = /^linear-gradient\((?:[^#(),]+, )?#[^#(),]*(?:, #[^#(),]*)+\)$/
const isVeil = (image, ink) => ONE_GRADIENT.test(image.replace(COLOUR, '#'))
  && image.match(COLOUR).map(channels).every(([r, g, b, alpha]) => [r, g, b].every((v) => v === ink) && alpha > 0 && alpha < 1)
/** Page-side: once the page's finite animations and transitions are over, whether the option is hovered and how it is painted. */
const PAINT = String(async function paint(selector) {
  const finite = document.getAnimations().filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime))
  await Promise.all(finite.map((a) => a.finished.catch(() => {})))
  const button = document.querySelector(selector)
  const { backgroundImage, backgroundColor, boxShadow } = getComputedStyle(button)
  return { hovered: button.matches(':hover'), look: { backgroundImage, backgroundColor, boxShadow } }
})
/** The option's look with the real pointer on it (`on`) or on the window beside the cards. */
async function lookOf(d, label, on) {
  const paint = () => d.run('(' + PAINT + ')(' + show(HOOK.option(label)) + ')')
  await paint()
  const at = on ? await d.centre(HOOK.option(label)) : await outsideSpot(d)
  await d.move(at.x, at.y)
  const { hovered, look } = await paint()
  assert.equal(hovered, on, 'precondition: the pointer is ' + (on ? 'on ' : 'off ') + label)
  return look
}

for (const [theme, dark, ink, colour] of THEMES) for (const [row, make, labels] of HOVER) {
  deckCase('DECK-OPTION-HOVER-01', row + ', ' + theme, 'H1/H2/H3: ' + row + ' in the ' + theme + ' theme, one option selected and one not → the pointer on either adds one translucent ' + colour + ' gradient and leaves its background colour and box-shadow as at rest; locked, neither is highlighted', async (t) => {
    const d = await live.open(t, { lang: 'zh' })
    await d.run('document.body.toggleAttribute("data-ds-dark-theme", ' + dark + ')')
    await d.deliver(deckFrame([make()]))
    await d.openDeck()
    await pick(d, [labels[0]])
    const picked = await until(d, (s) => pickedLabels(s).length > 0)
    assert.deepEqual(pickedLabels(picked), [labels[0]], 'precondition: only the first option is selected')
    for (const label of labels) {
      const rest = await lookOf(d, label, false)
      const hover = await lookOf(d, label, true)
      const where = label + ' ' + show({ rest, hover })
      assert.equal(rest.backgroundImage, 'none', 'H1 a layer at rest: ' + where)
      assert.ok(isVeil(hover.backgroundImage, ink), 'H1 the hover layer is not one translucent ' + colour + ' gradient: ' + where)
      assert.deepEqual({ ...hover, backgroundImage: rest.backgroundImage }, rest, 'H2 the hover changed the option\'s own background or border: ' + where)
      assert.deepEqual(await lookOf(d, label, false), rest, 'H2 the look did not return to rest: ' + where)
    }
    await d.fail(false)
    const locked = await until(d, (s) => s.deck.front.options.every((o) => o.disabled))
    assert.ok(locked.deck.front.options.every((o) => o.disabled), 'precondition: a stale stream locks the options')
    for (const label of labels) assert.deepEqual(await lookOf(d, label, true), await lookOf(d, label, false), 'H3 a locked option is highlighted: ' + label)
  })
}
