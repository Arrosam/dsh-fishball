/**
 * The approval card's layout and keyboard (contract C8), from the contract alone, on Chromium's own layout in the live deck
 * page (./support/deck-live.mjs): nothing wider than the card, long words wrap, one column of options, every control by Tab.
 * Techniques: EP (light / dark × 740 / 390 px × the card's states), ST (Tab → Show all → checkbox → Allow once → send).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { deckLive } from './support/deck-live.mjs'
import { answerBody, entryKey } from './support/deck-cards.mjs'
import { allowReady, assertPosts, confirmBy, deckCase, frontKey, pickedLabels, show, until } from './support/deck-steps.mjs'
import { ASKED, MASKED, NOTE, PRESS, allowBody, approvalCard, danger, faceOf, field, openApproval, pressOn, rejectBody, showCard, unavailableCard, untilFace } from './support/approval-card.mjs'

const live = deckLive()
after(() => live.stop())
const PX = 1
const WIDTHS = Object.freeze([[740, { width: 1200, height: 900 }], [390, { width: 390, height: 844 }]])
/** A word with no place to break, or, when `piece` has a space, words. */
const word = (n, piece = 'fbtest') => piece.repeat(Math.ceil(n / piece.length)).slice(0, n)
/** Session titles of 200 characters (the owner, 2026-12-24). */
const TITLE = Object.freeze({ unbroken: word(200, 'untitled'), spaced: word(200, 'long title ') })
const wide = (more = {}, assessment = {}) => approvalCard({
  target: word(90), title: TITLE.unbroken, toolName: word(80), reason: word(160), ...more,
  assessment: { risk: 'high', labels: ['full-access', 'recursive-delete', 'credential', word(90)], mode: word(60), requestedMode: word(60), workdir: '/' + word(200), fields: [field('command', word(170)), field(word(80), 'curl ', danger(word(70)), MASKED, word(70))], ...assessment },
})
const long = () => wide({}, { fields: [field('command', word(900)), field('patch', Array.from({ length: 12 }, () => word(200)).join('\n'))] })
/** [row, the card, what is done before it is measured]. */
const STATES = Object.freeze([
  ['short', () => wide()], ['a long title with spaces', () => wide({ title: TITLE.spaced })],
  ['long, collapsed', long], ['long, expanded', long, (d) => pressOn(d, PRESS.expand)],
  ['blocked', () => wide({}, { blocked: 'incomplete' })], ['over', () => unavailableCard(wide(), 'request-ended')],
  ['over, its rejected call whole', () => unavailableCard(long(), 'rejection-undelivered'), (d) => pressOn(d, PRESS.expand)],
])
/** Page-side: how far the page scrolls sideways (px). */
const PAGE_OVERFLOW = 'document.documentElement.scrollWidth - document.documentElement.clientWidth'
/** Page-side: whatever of the front card reaches past its body or hides text sideways, what cuts the session's title off, and where the options are. */
const LAYOUT = String(function layout(px, title) {
  const front = document.querySelector('[data-fishball-deck-front]')
  const area = front.querySelector('[data-fishball-deck-scroll]')
  const view = area.getBoundingClientRect()
  const name = (el) => el.tagName + '.' + el.className + [...el.attributes].map((a) => a.name).filter((n) => n.startsWith('data-fishball')).join(' ')
  // An element nobody can see (a visually hidden input) takes no room.
  const seen = [...area.querySelectorAll('*')].filter((el) => el.checkVisibility({ checkVisibilityCSS: true }) && el.offsetWidth !== 1 && el.getClientRects().length > 0)
  const lines = seen.flatMap((el) => [...el.childNodes].filter((n) => n.nodeType === 3 && n.nodeValue.trim()).flatMap((n) => { const range = document.createRange(); range.selectNodeContents(n); return [...range.getClientRects()].map((r) => [el, r]) }))
  const past = [...seen.map((el) => [el, el.getBoundingClientRect()]), ...lines].filter(([, r]) => r.right > view.right + px || r.left < view.left - px).map(([el]) => name(el))
  const clipped = seen.filter((el) => el.textContent.includes(title) && getComputedStyle(el).overflowY !== 'visible' && el.scrollHeight > el.clientHeight + px).map(name)
  const options = [...front.querySelectorAll('[data-fishball-deck-option]')].map((el) => { const r = el.getBoundingClientRect(); return { label: el.getAttribute('data-fishball-deck-option'), left: Math.round(r.left), width: Math.round(r.width), top: r.top, bottom: r.bottom } })
  return {
    past: [...new Set(past)], sideways: [...new Set(seen.filter((el) => el.scrollWidth > el.clientWidth + px && el.clientWidth > 0 && getComputedStyle(el).display !== 'inline').map(name))], clipped,
    area: area.scrollWidth - area.clientWidth, options, text: area.textContent.length,
  }
})
for (const dark of [false, true]) {
  for (const [width, viewport] of WIDTHS) {
    deckCase('APPR-C8-EP-01', (dark ? 'dark ' : 'light ') + width + 'px', 'C8 EP: ' + STATES.map(([row]) => row).join('; ') + ', every name and path one long word, the session\'s title 200 characters (the owner, 2026-12-24) → nothing reaches past the card or scrolls sideways, the title is not cut off; the options are one column, Allow once above Reject', async (t) => {
      const d = await live.open(t, { width, viewport, lang: dark ? 'zh' : 'en' })
      if (dark) { await d.run('document.body.setAttribute("data-ds-dark-theme", ""), true'); await d.settle() }
      // The harness's own page may already be wider than a narrow viewport: only what a card adds counts.
      const before = await d.run(PAGE_OVERFLOW)
      for (const [row, make, act] of STATES) {
        const card = make()
        const face = await showCard(d, card)
        assert.ok(face.approval?.includes(card.approval.title), row + ': the approval block has the whole title')
        await act?.(d)
        const { past, sideways, clipped, area, options } = await d.run('(' + LAYOUT + ')(' + PX + ', ' + show(card.approval.title) + ')')
        const page = await d.run(PAGE_OVERFLOW)
        assert.deepEqual({ past, sideways, clipped, area: Math.max(area, 0), page }, { past: [], sideways: [], clipped: [], area: 0, page: before }, row)
        if (row.startsWith('over')) { assert.deepEqual(options, [], row); continue }
        const [first, second] = options
        assert.deepEqual([options.map(({ label }) => label), first.left === second.left && first.width === second.width, first.bottom <= second.top], [[ASKED.allow, ASKED.reject], true, true], row + ': ' + show(options))
      }
    })
  }
}

// ============================================================================ the keyboard
const KEY = Object.freeze({
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 }, Space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' }, Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 }, ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
})
const press = async (d, name) => { await d.tab.press(KEY[name]); await d.settle() }
/** Whether the focus is on (or, for a hooked label, in) `selector`. */
const focused = (d, selector) => d.run('!!document.activeElement?.closest(' + show(selector) + ') || !!document.querySelector(' + show(selector) + ')?.contains(document.activeElement)')
/** Tab from the card's start until `selector` has the focus; an option may be one arrow away from the other (a radio group). */
async function tabTo(d, selector) {
  await d.run('(() => { const front = document.querySelector("[data-fishball-deck-front]"); front.tabIndex = -1; front.focus({ preventScroll: true }); front.removeAttribute("tabindex"); return true })()')
  const group = [PRESS.allow, PRESS.reject]
  for (let i = 0; i < 30; i++) {
    if (await focused(d, selector)) return
    if (group.includes(selector) && await focused(d, group.find((other) => other !== selector))) {
      await press(d, selector === PRESS.allow ? 'ArrowUp' : 'ArrowDown')
      if (await focused(d, selector)) return
    }
    await press(d, 'Tab')
  }
  assert.fail('Tab never reaches ' + selector)
}
deckCase('APPR-C8-ST-01', 'to Allow once', 'C8 ST: a long card by keyboard alone: Show all, the checkbox, Allow once, each reached by Tab and worked by a key; aria-checked says so; Enter in the composer → ONE POST', async (t) => {
  const { d, card } = await openApproval(live, t, approvalCard({ assessment: { fields: [field('command', word(400))] } }))
  await tabTo(d, PRESS.expand)
  await press(d, 'Enter')
  assert.equal((await untilFace(d, (face) => face.expand?.expanded === 'true')).expand.expanded, 'true')
  await tabTo(d, PRESS.reviewed)
  await press(d, 'Space')
  assert.equal((await untilFace(d, (face) => face.reviewed?.checked)).reviewed.checked, true)
  await tabTo(d, PRESS.allow)
  await allowReady(d)
  await press(d, 'Space')
  await until(d, (s) => pickedLabels(s).length > 0)
  assert.deepEqual((await faceOf(d)).options.map(({ role, checked }) => [role, checked]), [['radio', 'true'], ['radio', 'false']])
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [allowBody(card)], 'by keyboard')
})
deckCase('APPR-C8-ST-02', 'Reject and Skip', 'C8 ST: Reject reached and chosen by keyboard, then sent with a reason; Skip reached and pressed by keyboard', async (t) => {
  const first = await openApproval(live, t)
  await tabTo(first.d, PRESS.reject)
  await press(first.d, 'Space')
  await until(first.d, (s) => pickedLabels(s).length > 0)
  assert.deepEqual((await faceOf(first.d)).options.map(({ checked }) => checked), ['false', 'true'])
  await first.d.setDraft(NOTE)
  await confirmBy(first.d, () => first.d.enter())
  await assertPosts(first.d, [rejectBody(first.card, NOTE)], 'Reject')
  const second = await openApproval(live, t)
  await tabTo(second.d, PRESS.skip)
  await confirmBy(second.d, () => press(second.d, 'Enter'))
  assert.equal(await frontKey(second.d), entryKey(second.next))
  await assertPosts(second.d, [answerBody(second.card, second.card.questions[0], [])], 'Skip')
})
