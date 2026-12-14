/**
 * Option centring (the owner, 2026-12-15: the option elements sat off-centre in their box), black box in the live deck
 * page (./support/deck-live.mjs), on Chromium's own layout:
 * C1 an option's content (its selection mark beside its text) is centred VERTICALLY in the option button's content box,
 *    for a single-line and a multi-line label, on a review card and an approval card alike, and so is each of its two
 *    parts (the mark and the text) on its own;
 * C2 the content is centred HORIZONTALLY in that box (equal free space at its start and end);
 * C3 the invisible selection mark in DSH's composer never shifts an option: the geometry is the same before and after
 *    a pick puts it there.
 * Techniques: EP (card kind × label lines), BVA (the 1 px tolerance of a centred box).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { deckLive } from './support/deck-live.mjs'
import { deckFrame, qCard, reviewCard, single } from './support/deck-cards.mjs'
import { deckCase, pick, until } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())

/** Centred within this many CSS px (sub-pixel rounding of the layout). */
const TOLERANCE_PX = 1
const LONG = 'FBTEST 一个很长的选项标签，'.repeat(8)
const approvalCard = (labels) => qCard([single('q', 'FBTEST-OC deploy?', [{ label: labels[0], approve: true }, { label: labels[1], needsNote: true }], { choiceRequired: true })])
/** [row, the card, its option labels]. */
const CARDS = Object.freeze([
  ['a review card, one-line labels', () => reviewCard('fbtest-oc-review', 'FBTEST-OC review'), ['接受', '退回']],
  ['an approval card, one-line labels', () => approvalCard(['批准', '拒绝']), ['批准', '拒绝']],
  ['an approval card, a multi-line label', () => approvalCard(['批准', LONG]), ['批准', LONG]],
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
    assert.ok(row.partOffsets.every((offset) => Math.abs(offset) <= TOLERANCE_PX), 'C1 a part (the mark or the text) is off the centre line: ' + where)
  }
}

for (const [row, make, labels] of CARDS) {
  deckCase('DECK-OPTION-CENTRE-01', row, 'C1/C2/C3: ' + row + ' expanded → every option\'s content is centred in its button (±' + TOLERANCE_PX + ' px both ways); after ' + labels[0] + ' is picked (the mark in DSH\'s draft) the geometry is unchanged', async (t) => {
    const d = await live.open(t, { lang: 'zh' })
    await d.deliver(deckFrame([make()]))
    await d.openDeck()
    await until(d, (s) => (s.deck?.front?.options ?? []).length === labels.length)
    const before = await measure(d)
    assertCentred(before, row)
    await pick(d, [labels[0]])
    await until(d, (s) => s.deck.front.options.some((o) => o.checked === 'true'))
    const picked = await measure(d)
    assert.deepEqual(round(picked).map(({ label, above, below, before: b, after: a }) => [label, above, below, b, a]), round(before).map(({ label, above, below, before: b, after: a }) => [label, above, below, b, a]), 'C3: the pick moved an option')
  })
}