/**
 * The front card's edge fades (the owner, 2026-12-14): the scroll area fades at its TOP exactly as at its bottom, and
 * each edge only while content is hidden beyond it. Black-box rows in a real Chromium page (./support/deck-live.mjs),
 * read through the computed styles of the scroll area's wrapper's ::before (top) and ::after (bottom).
 *
 * Techniques: state transitions (ST) top → middle → end → top; boundary values (BVA) of the scroll position around the
 * 2px rounding allowance at each end; equivalence partitions (EP) of the card kinds (question, notice, review,
 * approval) and of a card that does not overflow; a look comparison (the two fades alike but mirrored) and the hit
 * area (a point under either fade still reaches the content).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { approvalCard, field } from './support/approval-card.mjs'
import { deckLive } from './support/deck-live.mjs'
import { deckFrame, entryKey, projectedCard, qCard, REVIEW_SOURCE, single } from './support/deck-cards.mjs'
import { deckCase, frontKey, openedWith, show, sleep, switchTo } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())
const opened = openedWith(live)

/** The rounding allowance (px) of the requirement and how long a fade's opacity takes to settle (ms). */
const FADE = Object.freeze({ allowancePx: 2, settleMs: 400, on: '1', off: '0', inside: 10 })
const longWords = (tag) => ('FBTEST-FADE-' + tag + ' a long description sentence. ').repeat(120)
/** A long card: a long context and a long detail on its one question. */
const long = (tag, question, labels, extra = {}) => single('q', question, labels, { detail: longWords(tag + '-detail'), ...extra })
const KINDS = Object.freeze([
  ['question', () => qCard([long('ask', 'FBTEST-FADE question?', ['Yes', 'No'])], { context: longWords('ask') })],
  ['notice', () => qCard([long('notice', 'FBTEST-FADE notice.', [], { notice: true })], { context: longWords('notice') })],
  ['review', () => projectedCard([long('review', 'FBTEST-FADE review?', ['Approve', 'Changes'])], REVIEW_SOURCE, { context: longWords('review') })],
  // Many short fields: an approval has no context or detail, and one long field would show collapsed.
  ['approval', () => approvalCard({ assessment: { fields: Array.from({ length: 40 }, (_x, i) => field('fbtest-' + i, 'FBTEST-FADE value ' + i)) } })],
])

/** Page-side: scroll the front card's area to 'to' (a number, or 'end'), then nothing; answers the area's numbers. */
const SCROLL = String(function scrollTo(to) {
  const area = document.querySelector('[data-fishball-deck-front] [data-fishball-deck-scroll]')
  const max = area.scrollHeight - area.clientHeight
  area.scrollTop = to === 'end' ? max : to
  return { max, top: area.scrollTop }
})
/** Page-side: both fades' computed looks, the card surface, and what is hit under each fade. */
const READ = String(function read() {
  const area = document.querySelector('[data-fishball-deck-front] [data-fishball-deck-scroll]')
  const wrap = area.parentElement
  const body = area.closest('.fb-deck-body')
  const r = area.getBoundingClientRect()
  const look = (pseudo) => {
    const c = getComputedStyle(wrap, '::' + pseudo)
    return { opacity: c.opacity, height: c.height, left: c.left, right: c.right, top: c.top, bottom: c.bottom, image: c.backgroundImage, pointer: c.pointerEvents, transition: c.transition, content: c.content }
  }
  const hit = (y) => { const el = document.elementFromPoint(r.left + r.width / 2, y); return !!el && area.contains(el) }
  // The card surface the fades blend into. Since the deck-motion Sleeve (3f4bc8f27) the live front card's body draws no
  // background: its surface is the fill of the Sleeve's contour (.fb-deck-under) painted behind it. Without one, the body's.
  const sleeve = document.querySelector('.fb-deck-under path')
  return {
    top: look('before'), bottom: look('after'), surface: sleeve ? getComputedStyle(sleeve).fill : getComputedStyle(body).backgroundColor,
    scrollTop: area.scrollTop, max: area.scrollHeight - area.clientHeight,
    hits: { top: hit(r.top + 10), bottom: hit(r.bottom - 10) },
  }
})
async function at(d, to) {
  await d.run('(' + SCROLL + ')(' + show(to) + ')')
  await sleep(FADE.settleMs)
  return d.run('(' + READ + ')()')
}
const fades = (m) => ({ top: m.top.opacity, bottom: m.bottom.opacity })

for (const [kind, make] of KINDS) {
  deckCase('DECK-FADE-ST-01', kind, 'A long ' + kind + ' card: at its top only the bottom fades (the first line is clear); in the middle both edges fade; at its end only the top fades; back at its top only the bottom again', async (t) => {
    const d = await opened(t, deckFrame([make()]))
    const top = await at(d, 0)
    assert.ok(top.max > 100, 'precondition: the card overflows: ' + show(top))
    assert.deepEqual(fades(top), { top: FADE.off, bottom: FADE.on }, 'at the top')
    assert.deepEqual(fades(await at(d, Math.round(top.max / 2))), { top: FADE.on, bottom: FADE.on }, 'in the middle')
    assert.deepEqual(fades(await at(d, 'end')), { top: FADE.on, bottom: FADE.off }, 'at the end')
    assert.deepEqual(fades(await at(d, 0)), { top: FADE.off, bottom: FADE.on }, 'back at the top')
  })
}

deckCase('DECK-FADE-EP-01', 'look', 'The top fade looks like the bottom one, mirrored: same height, inset, transition, colours (transparent into the card surface), no pointer, at its own edge', async (t) => {
  const d = await opened(t, deckFrame([KINDS[0][1]()]))
  const m = await at(d, 'end')
  await at(d, Math.round(m.max / 2))
  const mid = await d.run('(' + READ + ')()')
  for (const key of ['height', 'left', 'right', 'transition', 'pointer', 'content']) assert.equal(mid.top[key], mid.bottom[key], key + ': ' + show(mid))
  assert.equal(mid.top.pointer, 'none')
  assert.equal(mid.top.top, '0px', 'the top fade sits at the top edge')
  assert.equal(mid.bottom.bottom, '0px', 'the bottom fade sits at the bottom edge')
  assert.ok(mid.top.image.startsWith('linear-gradient(to top, '), 'the top fade runs towards the top: ' + mid.top.image)
  assert.equal(mid.top.image.replace('to top, ', ''), mid.bottom.image, 'the same gradient, mirrored')
  assert.ok(mid.bottom.image.endsWith(mid.surface + ')'), 'into the card surface: ' + show(mid))
})

deckCase('DECK-FADE-BVA-01', 'top edge', 'The top fade: scrolled ' + FADE.allowancePx + 'px is rounding (off); ' + (FADE.allowancePx + 1) + 'px shows it', async (t) => {
  const d = await opened(t, deckFrame([KINDS[0][1]()]))
  assert.equal((await at(d, FADE.allowancePx)).top.opacity, FADE.off)
  assert.equal((await at(d, FADE.allowancePx + 1)).top.opacity, FADE.on)
})

deckCase('DECK-FADE-BVA-02', 'bottom edge', 'The bottom fade (unchanged): ' + FADE.allowancePx + 'px from the end is rounding (off); ' + (FADE.allowancePx + 1) + 'px shows it', async (t) => {
  const d = await opened(t, deckFrame([KINDS[0][1]()]))
  const { max } = await at(d, 'end')
  assert.equal((await at(d, max - FADE.allowancePx)).bottom.opacity, FADE.off)
  assert.equal((await at(d, max - FADE.allowancePx - 1)).bottom.opacity, FADE.on)
})

deckCase('DECK-FADE-EP-02', 'short card', 'A card that fits shows no fade at either edge', async (t) => {
  const d = await opened(t, deckFrame([qCard([single('q', 'FBTEST-FADE short?', ['Yes', 'No'])])]))
  const m = await at(d, 0)
  assert.equal(m.max <= FADE.allowancePx, true, 'precondition: it fits: ' + show(m))
  assert.deepEqual(fades(m), { top: FADE.off, bottom: FADE.off })
})

deckCase('DECK-FADE-EP-03', 'hit area', 'With both fades showing, a point ' + FADE.inside + 'px inside either edge still reaches the card content', async (t) => {
  const d = await opened(t, deckFrame([KINDS[0][1]()]))
  const { max } = await at(d, 'end')
  const m = await at(d, Math.round(max / 2))
  assert.deepEqual(fades(m), { top: FADE.on, bottom: FADE.on }, 'precondition')
  assert.deepEqual(m.hits, { top: true, bottom: true })
})

deckCase('DECK-FADE-ST-02', 'next card', 'A card scrolled down (top fade on) is left for another long card: the new front opens at its top with only the bottom fade', async (t) => {
  const cards = [KINDS[0][1](), KINDS[1][1]()]
  const d = await opened(t, deckFrame(cards))
  const { max } = await at(d, 'end')
  assert.equal((await at(d, Math.round(max / 2))).top.opacity, FADE.on, 'precondition')
  const next = (await frontKey(d)) === entryKey(cards[0]) ? entryKey(cards[1]) : entryKey(cards[0])
  await switchTo(d, next)
  assert.equal(await frontKey(d), next, 'the other card is in front')
  await sleep(FADE.settleMs)
  const m = await d.run('(' + READ + ')()')
  assert.deepEqual(fades(m), { top: FADE.off, bottom: FADE.on }, show(m))
})