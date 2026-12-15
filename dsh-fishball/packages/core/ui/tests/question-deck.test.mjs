/**
 * fishball-ui's question deck (owner-approved design v9, relayed by the lead, 2026-12-10), with the owner's native
 * composer requirements R1–R6 (2026-12-11): the deck registers only in DSH's `conversation.input.dock` (the closed
 * pile, and the open answer window over the conversation); a card shows the question, its options and Skip — no
 * answer field; while a card is expanded, a send from DSH's own composer is captured as that question's answer and
 * POSTed at once through core's answer route (one card, one question), never delivered as a chat message. After the
 * independent review (the lead, 2026-12-11): the card leaves optimistically as the post starts and comes back with
 * the refusal (worded in the page's current language, over an older given-back reason) when core refuses; Enter is
 * left to DSH only while its candidate menu has a highlighted row, within 10 ms of a compositionend, or while its
 * editor is aria-disabled; a disabled send button is never intercepted; an option or Skip press keeps the focus;
 * picks are ignored unless DSH's phase is plain or claimed.
 * The owner's send-back (2026-12-11, UI-1…UI-5): the pager and the collapse ⌄ are gone (a card is switched by a click on
 * its back tab, the window closed by a click outside the cards: support/deck-steps.mjs clickBackTab / stepNext /
 * closeDeck), and the window is at most 720px tall (UI-4, DECK-HEIGHT-BVA-03/04, -ST-07); the window's own rows are
 * deck-window.test.mjs, the composer's attachments deck-attachments.test.mjs.
 * The owner's rework (2026-12-12): per-card drafts (item 1, revised by the owner's confirmed decisions 2026-12-13: a skip
 * over text asks first and discards the skipped card's draft, the next card gets its own, DECK-FLASH-ST-03 and DECK-FOCUS-ST-01; the rows of R1–R11 are deck-drafts.test.mjs), the cap raised to
 * 1080px (item 2), and the front card 6px wider on each side to reach under DSH's composer (item 3, DECK-GEOM-BVA-01; its
 * own rows are deck-under.test.mjs; since M3 of the audit fixes the 6px are measured from DSH's composer card).
 * Black-box rows written from the requirements alone (client.asks*.js is not read: hooks and words come from the
 * requirements and the earlier rows), in a real Chromium page (./support/deck-live.mjs) on DSH's page styles, with
 * trusted pointer and keyboard input, a stand-in of DSH's composer card (its editor, command-menu and send buttons,
 * DSH's own handlers recorded) and a scripted session input (draft, phase; setDraft recorded).
 *
 * Techniques: decision tables (DT) for manager / frame / card partitions, kinds, the send gestures (key × modifiers ×
 * composition × menu × phase), the interception's conditions (window × front × session × live frame), the draft text
 * → wire answer, and the route's answer → what the card shows; equivalence partitions (EP) for titles, image
 * markers, storage, refusals and host faces; boundary values (BVA) for the pile count (0, 1, 99, 100), the pairing
 * width (471/472 for the 440px content rule, 599/600 for narrow), the behind-card caps, blank drafts and maxLength
 * (499 / 500 / 501, astral, padded); state transitions (ST) for open/close, arrivals, a send in flight, refusal →
 * resend, the pick tooltip (shown → second click / gone → shown again / moved), staleness and given-back answers; for
 * the window height, EP of its re-measure triggers, BVA of the distance around the clamp at 0 and the rounding, a
 * DT of the reference top, and ST of open → move → event and close → reopen. The hit-area rows probe Chromium's
 * elementFromPoint beside, above and on each back tab and move the real pointer there.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { removedPermissionCard } from './support/ask-card.mjs'
import { DECK_LIVE, deckLive } from './support/deck-live.mjs'
import { HOOK, LIST_SEPARATOR, MANAGER, MAX_SHEET_PX, OLD_MAX_SHEET_PX, OTHER, REVIEW, STORE, WORDS, answerBody, contributedRow, deckFrame, entryKey, free, freeCards, multi, projectedCard, qCard, reviewCard, single } from './support/deck-cards.mjs'
import { QUIET_MS, SEND_WAYS, answer, assertDraft, assertNoPost, assertPosts, bodiesOf, clickBackTab, closeDeck, confirmBy, deckCase, sendAgain, sendDraft, dshSaw, frontKey, openedWith, order, outsideSpot, pick, pickedLabels, show, skipWithText, sleep, stepNext, switchTo, tabSpot, until, untilValue } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())
/** A fresh page that has shown 'frame', with the deck opened from the pile. */
const opened = openedWith(live)

/** Layout numbers of the requirement (R5, R6, R8, R10) and the test's own tolerances. */
const GEOM = Object.freeze({
  pairContent: 440, sidePad: 16, narrowPad: 8, narrowBelow: 600, wideBehind: 4, singleBehind: 3,
  lift: -6, liftSeconds: '0.18s', liftSettleMs: 320, epsilon: 1, edge: 3, room: 6,
  /** Rework item 3 (2026-12-12): the card stack reaches this far beyond the sheet's content box on each side. */
  outset: 6,
  imageMax: Object.freeze({ wide: 260, narrow: 200 }), wide: 760, narrow: 520, singleColumn: 440,
  far: Object.freeze({ x: 1150, y: 880 }),
})
/** An SVG data URL of a w×h image of one colour. */
const svg = (w, h, fill) => 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '"><rect width="' + w + '" height="' + h + '" fill="' + fill + '"/></svg>')

/** Bring 'key' to the front by clicking back tabs (UI-2: the pager is gone); answers the state. */
const bringToFront = (d, key) => switchTo(d, key)
/** How many entries the open window holds (UI-2: no "n / N" any more): the front and the cards behind it (below the caps). */
const entries = (s) => (s.deck?.front ? 1 + s.deck.backs.length : 0)
/** Wait until the front card stops moving (its entry motion after a slide): a pointer aimed at it then lands. */
async function frontSteady(d, budget = 2000) {
  const read = () => d.run('(() => { const r = document.querySelector(' + show(HOOK.front) + ')?.getBoundingClientRect(); return r ? [r.x, r.y, r.width, r.height].join() : null })()')
  const end = Date.now() + budget
  let last = await read()
  while (Date.now() < end) { await sleep(60); const now = await read(); if (now !== null && now === last) return; last = now }
}
/** R3: no answered mark anywhere: no footer status, no ✓ on a back tab, no "✓ n" on the pile. */
function assertNoAnsweredMarks(s, note) {
  assert.equal(s.deck?.front?.status ?? null, null, note + ': no footer status: ' + show(s.deck?.front?.status))
  assert.deepEqual((s.deck?.backs ?? []).filter((b) => b.tab.includes(WORDS.tick)).map((b) => b.key), [], note + ': no ✓ on a tab')
  assert.equal(s.pile?.done ?? null, null, note + ': no ✓ n on the pile')
}

// ============================================================================ R1 manager only
const MGR = Object.freeze({
  rows: Object.freeze([
    ['manager session, frame names it', { session: MANAGER, manager: MANAGER }, true],
    ['another session', { session: OTHER, manager: MANAGER }, false],
    ['frame without a manager (null)', { session: MANAGER, manager: null }, false],
    ['frame without a manager (absent)', { session: MANAGER, manager: undefined }, false],
    ['frame names another manager', { session: MANAGER, manager: OTHER }, false],
  ]),
})
for (const [row, { session, manager }, draws] of MGR.rows) {
  deckCase('DECK-MGR-DT-01', row, 'R1: ' + row + ' → ' + (draws ? 'the pile draws (count 1) and opens the deck' : 'nothing draws: no pile, the default composer stays, no deck entry'), async (t) => {
    const d = await live.open(t, { session })
    const card = qCard([free('q', 'FBTEST-R1 manager only?')])
    const frame = { cards: [card] }
    if (manager !== undefined) frame.managerSessionId = manager
    await d.deliver(frame)
    const s = await d.state()
    assert.equal(s.deck, null, 'no window before a click')
    if (!draws) {
      assert.equal(s.pile, null, 'no pile: ' + show(s.pile))
      assert.equal(s.defaultComposer, true)
      assert.deepEqual(await d.run('deckProbe.composerEntries()'), [])
      return
    }
    assert.equal(s.pile?.count, '1')
    await d.openDeck()
    assert.equal(entries(await d.state()), 1)
  })
}

deckCase('DECK-MGR-EP-01', 'card partitions', 'R1: of an own open question card, a managed-question card, an answered and a closed own card, an own card of another session and the removed permission card, only the first is an entry (N = 1)', async (t) => {
  const own = qCard([free('q', 'FBTEST-EP the only entry?')])
  const cards = [
    own,
    { ...qCard([free('q', 'FBTEST-EP managed')]), kind: 'managed-question' },
    qCard([free('q', 'FBTEST-EP answered')], { state: 'answered' }),
    qCard([free('q', 'FBTEST-EP closed')], { state: 'closed' }),
    qCard([free('q', 'FBTEST-EP other session')], { sessionId: OTHER }),
    removedPermissionCard({ sessionId: MANAGER }),
  ]
  const d = await live.open(t)
  await d.deliver(deckFrame(cards))
  assert.equal((await d.state()).pile?.count, '1', 'closed pile')
  await d.openDeck()
  const s = await d.state()
  assert.equal(entries(s), 1)
  assert.equal(s.deck.front.key, entryKey(own))
  assert.deepEqual(s.deck.backs, [])
})

deckCase('DECK-MGR-ST-01', 'registrations', 'R1 (approach D): only the dock entry fishball-asks (order -10) of conversation.input.dock, declaring the list slot fishball.waiting.row; nothing in conversation.composer closed or open; DSH\'s composer stays; open → the window drawn in the dock seat and the pile line not shown; a click outside the cards (UI-3) → the pile line again, open not stored', async (t) => {
  const d = await live.open(t)
  await d.deliver(deckFrame([qCard([free('q', 'FBTEST-REG?')])]))
  const [dock, ...moreDocks] = await d.run('deckProbe.dockEntries()')
  assert.equal(moreDocks.length, 0, 'one dock entry')
  assert.equal(dock.id, 'fishball-asks')
  assert.equal(dock.order, -10)
  assert.equal(dock.children?.['fishball.waiting.row']?.kind, 'list', 'the child list slot: ' + show(dock.children))
  assert.deepEqual(await d.run('deckProbe.composerEntries()'), [], 'closed: no composer entry')
  let s = await d.state()
  assert.equal(s.pile?.visible, true, 'closed: the pile line')
  assert.equal(s.defaultComposer, true)
  await d.openDeck()
  assert.deepEqual(await d.run('deckProbe.composerEntries()'), [], 'open: no composer entry')
  assert.equal((await d.run('deckProbe.dockEntries()')).length, 1, 'open: still the one dock entry')
  assert.equal((await d.run('deckProbe.slotNames()')).includes(DECK_LIVE.slot.composer), false, 'nothing registered in conversation.composer')
  s = await d.state()
  assert.equal(s.defaultComposer, true, 'DSH\'s composer stays visible')
  assert.equal(await d.run('!!document.getElementById(' + show(DECK_LIVE.ids.dock) + ').querySelector(' + show(HOOK.deck) + ')'), true, 'the window is drawn by the dock component')
  assert.ok(s.pile === null || s.pile.visible === false, 'open: the pile line is not shown: ' + show(s.pile))
  assert.equal(s.storage.open, '1')
  assert.equal(s.deck.text.includes(WORDS.waiting), false, 'no head title: ' + s.deck.text)
  const closed = await closeDeck(d)
  assert.deepEqual(await d.run('deckProbe.composerEntries()'), [])
  assert.equal(closed.defaultComposer, true)
  assert.notEqual(closed.storage.open, '1')
  assert.equal(closed.pile?.visible, true, 'the pile line is back')
  assert.equal(closed.pile?.count, '1')
  await assertNoPost(d, 'registrations')
})

// ============================================================================ R2 entries, titles, kinds
deckCase('DECK-ENTRY-EP-01', 'title partitions', 'R2: a card\'s title is its first non-blank header, else its first question text (header given | empty | spaces | absent | blank first, header on the second); back tabs read "<tag><title>" and "<title> · i/n" when the card has n > 1 questions', async (t) => {
  const given = qCard([free('q', 'FBTEST-T1 given header?', { header: 'FBTEST header' })])
  const empty = qCard([free('q', 'FBTEST-T2 empty header?', { header: '' })])
  const spaces = qCard([free('q', 'FBTEST-T3 spaces header?', { header: '   ' })])
  const later = qCard([free('q1', 'FBTEST-T4 first blank?', { header: ' ' }), free('q2', 'FBTEST-T4 second?', { header: 'FBTEST second header' })])
  const d = await opened(t, deckFrame([given, empty, spaces, later]), { width: GEOM.wide })
  const s = await d.state()
  assert.equal(s.deck.front.key, entryKey(given))
  assert.equal(s.deck.front.title, 'FBTEST header')
  assert.equal(s.deck.front.tag, WORDS.tag.question)
  const tabs = Object.fromEntries(s.deck.backs.map((b) => [b.key, b.tab]))
  const q = WORDS.tag.question
  assert.deepEqual(tabs, {
    [entryKey(empty)]: q + 'FBTEST-T2 empty header?',
    [entryKey(spaces)]: q + 'FBTEST-T3 spaces header?',
    [entryKey(later, later.questions[0])]: q + 'FBTEST second header · 1/2',
    [entryKey(later, later.questions[1])]: q + 'FBTEST second header · 2/2',
  })
})

deckCase('DECK-ENTRY-ST-01', 'arrival order', 'R2/R8: entries follow askedAt (whatever the frame order), a card\'s questions consecutive; a review card is an entry in its own askedAt place', async (t) => {
  const first = qCard([free('a', 'FBTEST-O1 first?'), free('b', 'FBTEST-O1 second?')])
  const second = qCard([free('a', 'FBTEST-O2?')])
  const third = qCard([free('a', 'FBTEST-O3?')])
  const review = reviewCard('fbtest-order-review', 'FBTEST-O review')
  const d = await opened(t, deckFrame([review, third, first, second]), { width: GEOM.wide })
  const s = await d.state()
  assert.deepEqual(order(s), [entryKey(first, first.questions[0]), entryKey(first, first.questions[1]), entryKey(second), entryKey(third), entryKey(review)])
  const last = s.deck.backs.at(-1)
  assert.equal(last.depth, 4)
  assert.ok(last.tab.startsWith(WORDS.tag.review) && last.tab.includes('FBTEST-O review'), 'the review is last: ' + show(last))
})

/**
 * R8 kinds (DT): source × an approve:true option → tag, the High risk chip, the Task review chip. A review is
 * a card of source 'fishball-taskboard:review'; any other projected or own card is Approval with an
 * approve:true option, else Question.
 */
const KINDS = Object.freeze([
  ['own, approve option', () => qCard([single('q', 'FBTEST-K deploy to prod?', ['Hold', { label: 'Deploy', approve: true }])]), 'approval'],
  ['own, options without approve', () => qCard([single('q', 'FBTEST-K which mirror?', ['North', 'South'])]), 'question'],
  ['own, free text', () => qCard([free('q', 'FBTEST-K any notes?')]), 'question'],
  ['review source', () => reviewCard('fbtest-kind-review', 'FBTEST-K review'), 'review'],
  ['other projected source, approve option', () => projectedCard([single('q', 'FBTEST-K projected approve?', ['No', { label: 'Yes', approve: true }])], 'fishball-taskboard:feedback'), 'approval'],
  ['other projected source, no approve', () => projectedCard([single('q', 'FBTEST-K projected plain?', ['Fine', 'Not fine'])], 'fishball-taskboard:feedback'), 'question'],
])
deckCase('DECK-ENTRY-DT-01', 'kinds', 'R8: ' + KINDS.map(([row, , kind]) => row + ' → ' + kind).join('; ') + '; Approval shows the High risk chip and "Approves the high-risk action" on the approve option only; only a review shows the Task review chip', async (t) => {
  const cards = KINDS.map(([, make]) => make())
  const d = await opened(t, deckFrame(cards))
  for (const [i, [row, , kind]] of KINDS.entries()) {
    const front = (await bringToFront(d, entryKey(cards[i]))).deck.front
    const tag = { approval: WORDS.tag.approval, question: WORDS.tag.question, review: WORDS.tag.review }[kind]
    assert.equal(front.tag, tag, row)
    assert.equal(front.text.includes(WORDS.taskReview.en), kind === 'review', row + ': the Task review chip: ' + front.text)
    assert.equal(front.text.includes(WORDS.highRisk), kind === 'approval', row + ': the High risk chip: ' + front.text)
    if (kind === 'approval') assert.deepEqual(front.options.map((o) => o.text.includes(WORDS.approves)), cards[i].questions[0].options.map((o) => o.approve === true), row)
  }
})

// ============================================================================ R3 the closed pile
for (const [n, shown] of [[1, '1'], [99, '99'], [100, WORDS.cap]]) {
  deckCase('DECK-PILE-BVA-01', n + ' entries', 'R3: ' + n + ' pending entries → the pile reads "' + WORDS.waiting + ' · ' + shown + '" with data-fishball-asks-count=' + n + ' (99+ above 99), the front\'s tag and title on the line', async (t) => {
    const card = qCard(Array.from({ length: n }, (_x, i) => free('q' + i, 'FBTEST-BVA question ' + (i + 1) + '?')))
    const d = await live.open(t)
    await d.deliver(deckFrame([card]))
    const s = await d.state()
    assert.ok(s.pile, 'the pile draws')
    assert.equal(s.pile.count, String(n))
    assert.ok(s.pile.text.includes(WORDS.waiting + ' · ' + shown), s.pile.text)
    if (n > 99) assert.equal(s.pile.text.includes('· ' + n), false)
    assert.ok(s.pile.text.includes(WORDS.tag.question) && s.pile.text.includes('FBTEST-BVA question 1?'), 'front tag and title: ' + s.pile.text)
    assert.equal(s.deck, null, 'not opened by an arrival')
  })
}
deckCase('DECK-PILE-BVA-01', '0 entries', 'R3: an empty frame → no pile line', async (t) => {
  const d = await live.open(t)
  await d.deliver(deckFrame([]))
  const s = await d.state()
  assert.equal(s.pile?.count ?? null, null, show(s.pile))
  assert.equal(s.deck, null)
})

for (const lang of ['en', 'zh']) {
  deckCase('DECK-PILE-ST-01', 'open by click ' + lang, 'R3 (' + lang + '): the pile toggle (aria-label "' + WORDS.openLabel[lang] + '", class fb-deck-pile) opens the deck on a click', async (t) => {
    const d = await live.open(t, { lang })
    await d.deliver(deckFrame([qCard([free('q', 'FBTEST-OPEN?')])]))
    const s = await d.state()
    assert.equal(s.pile.label, WORDS.openLabel[lang])
    assert.ok(String(s.pile.toggleClass).split(/\s+/).includes('fb-deck-pile'))
    await d.openDeck()
    assert.ok((await d.state()).deck, 'the deck opened')
  })
}

deckCase('DECK-PILE-ST-02', 'arrival dot', 'R3: first frame → no dot; the same frame again → no dot; a new entry on the live stream while closed → the amber dot, and the deck does not open', async (t) => {
  const d = await live.open(t)
  const a = qCard([free('q', 'FBTEST-DOT a?')])
  await d.deliver(deckFrame([a]))
  assert.equal((await d.state()).pile.dot, false, 'first frame')
  await d.deliver(deckFrame([a]))
  assert.equal((await d.state()).pile.dot, false, 'unchanged frame')
  await d.deliver(deckFrame([a, qCard([free('q', 'FBTEST-DOT b?')])]))
  const s = await d.state()
  assert.equal(s.pile.dot, true, 'arrival while closed')
  assert.equal(s.pile.count, '2')
  assert.equal(s.deck, null, 'no auto-open')
})

deckCase('DECK-PILE-ST-03', 'conversation switch', 'R3: entries first seen because the user switched into the manager\'s conversation are no arrival: no dot', async (t) => {
  const d = await live.open(t, { session: OTHER })
  await d.deliver(deckFrame([qCard([free('q', 'FBTEST-SWITCH?')])]))
  assert.equal((await d.state()).pile, null, 'nothing in another conversation')
  await d.switchSession(MANAGER)
  const s = await d.state()
  assert.equal(s.pile?.count, '1')
  assert.equal(s.pile.dot, false, 'a switch is not an arrival')
})


deckCase('DECK-PILE-ST-04', 'no answered count', 'R3: 3 entries; one answered from DSH\'s composer (posted at once) and one skipped → one card left in the window, no ✓ on any tab; closed, the pile reads 1 with no "✓ n"', async (t) => {
  const d = await opened(t, deckFrame(freeCards(3, 'FBTEST-DONE')))
  await answer(d, 'FBTEST one')
  await confirmBy(d, () => d.clickOn(HOOK.skip))
  const s = await until(d, (x) => entries(x) === 1)
  assert.equal(entries(s), 1, 'both left the deck')
  assertNoAnsweredMarks(s, 'open')
  const closed = await closeDeck(d)
  assert.equal(closed.pile?.count, '1', show(closed.pile))
  assertNoAnsweredMarks(closed, 'closed')
})


// ============================================================================ R4 the open window
deckCase('DECK-WIN-ST-01', 'switching by back tabs', 'R4 / UI-2 (the owner, 2026-12-11, 2026-12-13): no head title, no pager; a click on the tab right behind → that card in front, the old front behind; a click on the tab of the first card (now at depth 2) → it is in front again; the window stays open throughout', async (t) => {
  const cards = freeCards(3, 'FBTEST-STEP')
  const d = await opened(t, deckFrame(cards))
  let s = await d.state()
  assert.equal(s.deck.text.includes(WORDS.waiting), false, 'no head title')
  assert.equal(s.pager, 0, 'no pager hooks')
  s = await clickBackTab(d, entryKey(cards[1]))
  assert.equal(s.deck.front.key, entryKey(cards[1]))
  assert.ok(s.deck.backs.some((b) => b.key === entryKey(cards[0])), 'the old front is behind: ' + show(s.deck.backs))
  s = await clickBackTab(d, entryKey(cards[0]))
  assert.equal(s.deck.front.key, entryKey(cards[0]))
  assert.equal(s.storage.open, '1', 'still open')
})

deckCase('DECK-WIN-ST-02', 'arrivals join the back', 'R4: while open, a frame adding a card (even one asked earlier) never changes the front; N grows and the new entry is behind', async (t) => {
  const [a, b] = freeCards(2, 'FBTEST-ARR')
  const early = qCard([free('q', 'FBTEST-ARR early?')], { askedAt: a.askedAt - 3_600_000 })
  const d = await opened(t, deckFrame([a, b]), { width: GEOM.wide })
  const before = await frontKey(d)
  await d.deliver(deckFrame([a, b, early]))
  const s = await d.state()
  assert.equal(s.deck.front.key, before)
  assert.equal(entries(s), 3)
  assert.ok(s.deck.backs.some((x) => x.key === entryKey(early)), 'the arrival is behind: ' + show(s.deck.backs))
})

deckCase('DECK-WIN-DT-01', 'front content', 'R4: the front shows its chips and ask time, then the card context, the question detail, the question, its options and the footer (Skip), in that order', async (t) => {
  const card = qCard([single('q', 'FBTEST-C the question?', ['FBTEST-C yes', 'FBTEST-C no'], { header: 'FBTEST-C head', detail: 'FBTEST-C detail words' })], { context: 'FBTEST-C context words' })
  const d = await opened(t, deckFrame([card]))
  const { front } = (await d.state()).deck
  assert.ok(front.context?.includes('FBTEST-C context words'), show(front))
  assert.ok(front.detail?.includes('FBTEST-C detail words'))
  assert.equal(front.question, 'FBTEST-C the question?')
  const time = new Date(card.askedAt).toLocaleString('en')
  const at = (s) => front.text.indexOf(s)
  const marks = [time, 'FBTEST-C context words', 'FBTEST-C detail words', 'FBTEST-C the question?', 'FBTEST-C yes', 'Skip']
  assert.ok(marks.every((m) => at(m) >= 0), 'every part shows: ' + front.text)
  assert.deepEqual([...marks].sort((x, y) => at(x) - at(y)), marks, 'order: ' + front.text)
})

deckCase('DECK-WIN-ST-03', 'open survives a reload', 'R4 (+ the lead\'s update 3): an open deck is stored (fishball-asks:open = 1) and is open again after a reload', async (t) => {
  const frame = deckFrame(freeCards(2, 'FBTEST-RELOAD'))
  const d = await opened(t, frame)
  assert.equal((await d.state()).storage.open, '1')
  await d.reload()
  await d.deliver(frame)
  const s = await until(d, (x) => x.deck !== null)
  assert.ok(s.deck, 'the deck is open after the reload')
})

// ============================================================================ R4 the front card's layout (the owner, 2026-12-11)
// Every description (the meta line with chips and time, the context with its images, the question's detail) sits
// directly above the question and its options. A short card keeps all of it together at the bottom of the card's
// scroll area, the free space above it; a long card scrolls, opens at its top (message first) and nothing is cut.
// Hooks: the scroll area [data-fishball-deck-scroll], the descriptions .fb-deck-message, the question and options
// .fb-deck-answer (a review row has no answer block: its row is the last thing in the message).
/** The layout rows' own numbers (CSS px / ms). */
const LAYOUT = Object.freeze({
  /** Long text: this many repetitions of a sentence overflow any column the rows use. */
  longRepeat: 160,
  /** Tall images: three 400×300 images (each capped at the R10 height) overflow the default column. */
  tallImages: 3,
  /** How long a row waits for the card to stop moving after the window opens. */
  steadyMs: 2000, pollMs: 60,
})
/** Page-side: the front card's scroll area, its message and answer block, and where the descriptions are. */
const CARD_LAYOUT = String(function cardLayout() {
  const front = document.querySelector('[data-fishball-deck-front]')
  const area = front?.querySelector('[data-fishball-deck-scroll]')
  if (!area) return null
  const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom } }
  const message = front.querySelector('.fb-deck-message')
  const answer = front.querySelector('.fb-deck-answer')
  const within = (selector) => [...front.querySelectorAll(selector)].map((el) => ({ inMessage: !!message?.contains(el), inAnswer: !!answer?.contains(el) }))
  return {
    area: rect(area), clientHeight: area.clientHeight, scrollHeight: area.scrollHeight, scrollTop: area.scrollTop,
    message: rect(message), answer: rect(answer),
    parts: { context: within('[data-fishball-deck-context]'), detail: within('[data-fishball-deck-detail]'), figure: within('figure.fb-deck-figure'), row: within('[data-fbtest-row]'), question: within('.fb-deck-q-text'), option: within('[data-fishball-deck-option]') },
    loaded: [...front.querySelectorAll('img')].every((i) => i.complete && i.naturalWidth > 0),
  }
})
/** The front card's layout once its images loaded and it stopped moving (the window's own opening motion). */
async function cardLayout(d) {
  const read = () => d.run('(' + CARD_LAYOUT + ')()')
  const end = Date.now() + LAYOUT.steadyMs
  let last = await read()
  while (Date.now() < end) {
    await sleep(LAYOUT.pollMs)
    const now = await read()
    if (now?.loaded && show(now) === show(last)) return now
    last = now
  }
  return last
}
const near = (a, b) => Math.abs(a - b) <= GEOM.epsilon
/**
 * Assert the requirement's layout: the descriptions directly above the answer block (no gap); content that fits sits
 * at the bottom with all the free space above it; content that does not fit scrolls from its top. Answers whether it
 * overflowed.
 */
function assertCardLayout(m, note) {
  assert.ok(m?.message, note + ': a message block: ' + show(m))
  const last = m.answer ?? m.message
  const content = last.bottom - m.message.top
  if (m.answer) assert.ok(near(m.answer.top, m.message.bottom), note + ': no gap between the descriptions and the question block: ' + show(m))
  const overflow = m.scrollHeight > m.clientHeight
  if (!overflow) {
    assert.ok(near(last.bottom, m.area.bottom), note + ': the content ends at the scroll area\'s bottom: ' + show(m))
    assert.ok(near(m.message.top - m.area.top, m.clientHeight - content), note + ': all the free space is above the descriptions: ' + show(m))
  } else {
    assert.equal(m.scrollTop, 0, note + ': opened scrolled to its top')
    assert.ok(near(m.message.top, m.area.top), note + ': the message is first, at the scroll area\'s top: ' + show(m))
    assert.ok(Math.abs(m.scrollHeight - content) <= GEOM.epsilon, note + ': nothing cut (scrollHeight = content): ' + show(m))
  }
  return overflow
}
/** Assert every description is in the message and the question and options in the answer block. */
function assertCardParts(m, note) {
  for (const part of ['context', 'detail', 'figure', 'row']) assert.ok(m.parts[part].every((p) => p.inMessage && !p.inAnswer), note + ': ' + part + ' is a description: ' + show(m.parts))
  for (const part of ['question', 'option']) assert.ok(m.parts[part].every((p) => p.inAnswer), note + ': ' + part + ' is in the answer block: ' + show(m.parts))
}
const longWords = (tag) => ('FBTEST-' + tag + ' a long description sentence. ').repeat(LAYOUT.longRepeat)
const pic = (w, h, fill) => ({ url: svg(w, h, fill), width: w, height: h })
/** Short cards (EP): no descriptions; context and detail; context with an image; a narrow window. */
const SHORT_CARDS = Object.freeze([
  ['question only', () => qCard([single('q', 'FBTEST-L only?', ['Yes', 'No'])]), {}],
  ['context and detail', () => qCard([single('q', 'FBTEST-L both?', ['Yes', 'No'], { detail: 'FBTEST-L detail' })], { context: 'FBTEST-L context' }), {}],
  ['context with an image', () => qCard([free('q', 'FBTEST-L image?')], { context: 'FBTEST-L before ![pic](image:1) after', images: [pic(200, 100, '#3a7')] }), {}],
  ['multi choice, narrow window', () => qCard([multi('q', 'FBTEST-L narrow?', ['Lint', 'Docs'], { detail: 'FBTEST-L detail' })], { context: 'FBTEST-L context' }), { width: GEOM.narrow }],
])
for (const [row, make, options] of SHORT_CARDS) {
  deckCase('DECK-LAYOUT-EP-01', row, 'R4 layout (the owner, 2026-12-11): a short card (' + row + ') → the descriptions directly above the question and options (no gap), the whole content at the bottom of the scroll area, the free space above it', async (t) => {
    const d = await opened(t, deckFrame([make()]), options)
    const m = await cardLayout(d)
    assertCardParts(m, row)
    assert.equal(assertCardLayout(m, row), false, 'precondition: a short card fits: ' + show(m))
    assert.ok(m.message.top - m.area.top > GEOM.epsilon, 'blank space above the message: ' + show(m))
  })
}

const LONG_CARDS = Object.freeze([
  ['long text', () => qCard([single('q', 'FBTEST-L long?', ['Yes', 'No'], { detail: longWords('detail') })], { context: longWords('context') })],
  ['tall images', () => qCard([free('q', 'FBTEST-L tall?')], { context: 'FBTEST-L images', images: Array.from({ length: LAYOUT.tallImages }, () => pic(400, 300, '#a73')) })],
])
for (const [row, make] of LONG_CARDS) {
  deckCase('DECK-LAYOUT-ST-01', row, 'R4 layout (the owner, 2026-12-11): a long card (' + row + ') opens scrolled to its top with the message first; the question and options follow the descriptions at the end; scrolled to the end, the last option is at the scroll area\'s bottom (nothing cut)', async (t) => {
    const d = await opened(t, deckFrame([make()]))
    const m = await cardLayout(d)
    assertCardParts(m, row)
    assert.equal(assertCardLayout(m, row), true, 'precondition: a long card overflows: ' + show(m))
    await d.run('(() => { const a = document.querySelector("[data-fishball-deck-front] [data-fishball-deck-scroll]"); a.scrollTop = a.scrollHeight; return true })()')
    const end = await cardLayout(d)
    assert.ok(end.scrollTop > 0, 'the scroll area scrolls')
    assert.ok(near(end.answer.bottom, end.area.bottom), 'the answer block ends the content: ' + show(end))
  })
}

// BVA around the exact fit: the column is sized so that the scroll area is the content's height − 1, = and + 1 px
// (the window's height follows the column, R5). The fit is measured first on a page of the default column.
for (const offset of [-1, 0, 1]) {
  deckCase('DECK-LAYOUT-BVA-01', 'fit ' + (offset > 0 ? '+' : '') + offset, 'R4 layout (the owner, 2026-12-11): a scroll area ' + (offset ? Math.abs(offset) + 'px ' + (offset > 0 ? 'taller' : 'shorter') + ' than' : 'exactly as tall as') + ' the card\'s content → ' + (offset < 0 ? 'it scrolls, from its top' : 'nothing scrolls, the content fills it from the bottom' + (offset ? ', the 1px free above' : ' edge to edge')), async (t) => {
    const make = () => qCard([single('q', 'FBTEST-FIT the question?', ['Yes', 'No'], { detail: 'FBTEST-FIT detail' })], { context: 'FBTEST-FIT context' })
    const probe = await cardLayout(await opened(t, deckFrame([make()])))
    const content = Math.ceil(probe.answer.bottom - probe.message.top)
    const height = DECK_LIVE.height - (probe.clientHeight - content) + offset
    const d = await opened(t, deckFrame([make()]), { height })
    const m = await cardLayout(d)
    assert.equal(m.clientHeight, content + offset, 'precondition: the scroll area is the content ' + offset + 'px: ' + show(m))
    assert.equal(assertCardLayout(m, 'fit ' + offset), offset < 0, 'overflow iff the area is shorter than the content')
    if (offset === 0) assert.ok(near(m.message.top, m.area.top), 'exact fit: the message at the top: ' + show(m))
  })
}

deckCase('DECK-LAYOUT-EP-02', 'review card', 'R4 layout (the owner, 2026-12-11) / R8: a review card — a question card like any other — keeps its descriptions directly above its question and options, the content at the bottom of the scroll area, the free space above it', async (t) => {
  const d = await opened(t, deckFrame([reviewCard('fbtest-layout-review', 'FBTEST-L review')]))
  const m = await cardLayout(d)
  assert.ok(m.answer, 'a review card has the answer block: ' + show(m))
  assertCardParts(m, 'review')
  assert.equal(assertCardLayout(m, 'review'), false, 'precondition: a short review card')
  assert.ok(m.message.top - m.area.top > GEOM.epsilon, 'blank space above: ' + show(m))
})


// The owner's lab bug (2026-12-11): a long UNBROKEN text made the answer block wider than the card. With the answer
// field gone (R1), the long texts a card shows are its refusal line and its option labels: whatever their length and
// spaces, the answer block, each option and the refusal line stay within the front card body's width.
const WIDE_TEXTS = Object.freeze([
  ['a short text', 'FBTEST short'],
  ['a long text with spaces', 'FBTEST word '.repeat(60).trim()],
  ['600 unbroken CJK characters', '退'.repeat(600)],
])
/** Page-side: the front body's box and the left / right edges of the answer block, the options and the refusal line. */
const ANSWER_BOX = String(function answerBox() {
  const front = document.querySelector('[data-fishball-deck-front]')
  const body = front?.querySelector('.fb-deck-body')
  if (!body) return null
  const edge = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right } }
  return {
    body: edge(body),
    parts: [
      ...[...front.querySelectorAll('.fb-deck-answer')].map((el) => ['answer block', edge(el)]),
      ...[...front.querySelectorAll('[data-fishball-deck-option]')].map((el) => ['option', edge(el)]),
      ...[...front.querySelectorAll('[data-fishball-deck-refused]')].map((el) => ['refusal line', edge(el)]),
    ],
  }
})
for (const lang of ['en', 'zh']) {
  for (const [row, text] of WIDE_TEXTS) {
    deckCase('DECK-LAYOUT-EP-03', row + ' ' + lang, 'Layout (the owner\'s lab bug, ' + lang + '): ' + row + ' as an option label and as the given-back reason → the answer block, each option and the refusal line end within the front card body (right edge ≤ its right, left ≥ its left)', async (t) => {
      const card = qCard([single('q', 'FBTEST-W which size?', ['Small', text])])
      const given = { ...card, returnedAnswers: [{ id: 'q', selected: [], custom: 'FBTEST given back', returnedAt: card.askedAt + 1, reason: text }] }
      const d = await opened(t, deckFrame([given, qCard([free('q', 'FBTEST-W other?')])]), { lang })
      const s = await until(d, (x) => (x.deck?.front?.refused ?? []).length > 0)
      assert.deepEqual(s.deck.front.refused, [text], 'precondition: the reason line shows')
      const m = await d.run('(' + ANSWER_BOX + ')()')
      const out = m.parts.filter(([, box]) => box.right > m.body.right + GEOM.epsilon || box.left < m.body.left - GEOM.epsilon)
      assert.deepEqual(out.map(([name, box]) => [name, Math.round(box.left), Math.round(box.right)]), [], 'inside the card body [' + Math.round(m.body.left) + ', ' + Math.round(m.body.right) + ']')
    })
  }
}

// ============================================================================ R4 exit animations play once (the owner, 2026-12-11)
// B (the owner, 2026-12-11; R6 of the native composer requirements keeps the drop: 「不要现在的回答完成动画了。改成：卡片边框先轻微闪一下绿光；再用现有的切换标签动画，把这张问题卡片滑下去。
// 动画直接复用，不要另写一套。」): an answer, a Skip and a manual switch (‹ ›) all drop copies of the cards leaving the
// front down and out — the fling and its stamp are gone. Those copies are the deck's exit animation and play once, in
// the window they were made for: closing the window right after and reopening it from the pile shows no copy of those
// cards again (UI-2/UI-3, the owner 2026-12-11: the switch is a back tab's click, the close a click outside the cards). Hooks: an exit copy is a .fb-deck-ghost element carrying the card's data-key; the removed fling's
// classes (HOOK.removedExit) must never appear.
const EXIT = Object.freeze({
  /** How long a row watches the reopened window: well past any exit animation (a drop takes well under 1s). */
  watchMs: 1600,
  budgetMs: 3000,
})
/** Page-side, installed before the deck opens: records every exit copy as it appears (inserted or reclassed). */
const EXIT_PROBE = String(function installExitProbe(hooks) {
  const seen = []
  const removed = []
  const note = (el) => seen.push({ key: el.getAttribute('data-key'), classes: [...el.classList].sort() })
  const look = (el) => {
    if (el.classList.contains(hooks.ghost)) note(el)
    for (const name of hooks.removedExit) if (el.classList.contains(name)) removed.push(name)
  }
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'attributes') { if (!String(r.oldValue ?? '').split(/\s+/).includes(hooks.ghost)) look(r.target); continue }
      for (const n of r.addedNodes) if (n.nodeType === 1) for (const el of [n, ...n.querySelectorAll('*')]) look(el)
    }
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true })
  window.exitProbe = { count: () => seen.length, since: (n) => seen.slice(n), removed: () => removed }
})
/** A fresh page with the exit probe, showing `frame`, the deck opened. */
async function exitDeck(t, frame) {
  const d = await live.open(t)
  await d.run('(' + EXIT_PROBE + ')(' + show(HOOK) + '), true')
  await d.deliver(frame)
  await d.openDeck()
  return d
}
const exitMark = (d) => d.run('exitProbe.count()')
const exitsSince = (d, mark) => d.run('exitProbe.since(' + mark + ')')
/** B1: no element ever carried a class of the removed fling (fling copy, stamp, fling layer). */
async function assertNoFling(d, note) { assert.deepEqual(await d.run('exitProbe.removed()'), [], note + ': the removed fling / stamp appeared') }
/** Close at once by a click outside the cards, wait for the window to be gone, reopen it from the pile; answers the probe mark at the reopen. */
async function closeAndReopen(d) {
  await closeDeck(d)
  const mark = await exitMark(d)
  await d.openDeck()
  return mark
}
/** Assert that over the watch period after `mark` no copy of `keys` appeared. */
async function assertNoReplay(d, mark, keys, note) {
  await sleep(EXIT.watchMs)
  const after_ = await exitsSince(d, mark)
  assert.deepEqual(after_.filter((x) => keys.includes(x.key)), [], note + ': an exit copy of the exited card(s) replayed in the reopened window')
  assert.ok((await d.state()).deck, note + ': the reopened window is open')
}
/** The exit rows: what is done on the open deck (`before` first, its own animation let finish). Every one drops (B). */
const EXITS = Object.freeze([
  ['answer', null, (d) => answer(d, 'FBTEST-EXIT answer')],
  ['skip', null, (d) => d.clickOn(HOOK.skip)],
  ['manual switch, the tab behind', null, async (d) => { await stepNext(d); await stepNext(d) }],
  ['manual switch, a deeper tab', null, async (d) => { const s = await d.state(); await clickBackTab(d, s.deck.backs.find((b) => b.depth === 2).key) }],
])
for (const [row, before, act] of EXITS) {
  deckCase('DECK-EXIT-ST-01', row, 'R4 exit / B1: ' + row + ' → its exit copies (drop-out ghosts, no fling, no stamp) play; closed at once by a click outside and reopened from the pile → no copy of those cards appears in the reopened window', async (t) => {
    const d = await exitDeck(t, deckFrame(freeCards(4, 'FBTEST-EXIT')))
    if (before) { await before(d); await sleep(EXIT.watchMs) }
    const start = await exitMark(d)
    await act(d)
    const exits = await exitsSince(d, start)
    assert.ok(exits.length > 0, 'precondition: the exit animation played')
    const mark = await closeAndReopen(d)
    await assertNoReplay(d, mark, exits.map((x) => x.key), row)
    await assertNoFling(d, row)
  })
}

deckCase('DECK-EXIT-ST-02', 'fresh answer animates', 'R4 exit / B2, the control: answer, close (a click outside), reopen (no replay); then answering the front in the reopened window drops that card (a ghost of it, no fling)', async (t) => {
  const d = await exitDeck(t, deckFrame(freeCards(3, 'FBTEST-EXIT2')))
  const start = await exitMark(d)
  await answer(d, 'FBTEST-EXIT2 first')
  const first = (await exitsSince(d, start)).map((x) => x.key)
  const mark = await closeAndReopen(d)
  await assertNoReplay(d, mark, first, 'reopened')
  const front = await frontKey(d)
  const again = await exitMark(d)
  await answer(d, 'FBTEST-EXIT2 second')
  const end = Date.now() + EXIT.budgetMs
  let fresh = await exitsSince(d, again)
  while (!fresh.some((x) => x.key === front) && Date.now() < end) { await sleep(30); fresh = await exitsSince(d, again) }
  assert.ok(fresh.some((x) => x.key === front), 'the fresh answer drops its card: ' + show(fresh))
  assert.deepEqual(fresh.filter((x) => first.includes(x.key)), [], 'still no copy of the first answered card')
  await assertNoFling(d, 'fresh answer')
})

deckCase('DECK-EXIT-ST-03', 'last answer closes', 'R4 exit / R6: answering the last card from DSH\'s composer posts it, drops it and closes the window; the frame drops the card, a new card arrives and the owner reopens from the pile at once → no copy of the answered cards', async (t) => {
  const cards = freeCards(2, 'FBTEST-EXIT3')
  const d = await exitDeck(t, deckFrame(cards))
  const start = await exitMark(d)
  await answer(d, 'FBTEST-EXIT3 one')
  await answer(d, 'FBTEST-EXIT3 two')
  assert.equal((await until(d, (x) => x.deck === null, LAST.watchMs)).deck, null, 'the window closed after the last answer')
  const exited = [...new Set((await exitsSince(d, start)).map((x) => x.key))]
  assert.deepEqual(cards.map((c) => entryKey(c)).filter((k) => !exited.includes(k)), [], 'precondition: both cards dropped: ' + show(exited))
  assert.equal((await bodiesOf(d)).length, 2, 'one post per answer')
  await d.deliver(deckFrame([]))
  const mark = await exitMark(d)
  await d.deliver(deckFrame([qCard([free('q', 'FBTEST-EXIT3 new?')])]))
  await d.openDeck()
  await assertNoReplay(d, mark, exited, 'reopened after the last answer')
  await assertNoFling(d, 'last answer')
})

// ============================================================================ R10 / B5 the last card's exit plays to its end
// When the LAST card leaves the deck (the last answerable question answered from DSH's composer or skipped) its exit copies (drop-outs) play to their end: the window may slide away, but it stays MOUNTED,
// the copy inside it, until every exit in flight has ended; only then is the deck no longer open (fishball-asks:open
// cleared) and the window unmounted. R6: an answer's drop starts with its flash, a Skip drops at once; while it drops
// nothing surfaces in its place (the live front card is not shown). Real Chromium timers, sampled page-side every frame.
const LAST = Object.freeze({ watchMs: 4000, sampleMs: 16 })
/** Page-side: samples every frame the deck root, the live front, every exit copy (.fb-deck-ghost), the stored open state and the send / skip time. */
const LAST_PROBE = String(function installLastProbe(sampleMs, watchMs, hooks) {
  const samples = []
  const start = performance.now()
  const stored = () => { try { return sessionStorage.getItem('fishball-asks:open') } catch { return null } }
  const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden' && Number(getComputedStyle(el).opacity) > 0
  const ghosts = new Map()
  const acts = []
  const onAct = (e) => {
    const el = e.target instanceof Element ? e.target : null
    if (!el) return
    if (e.type === 'keydown' && e.key === 'Enter' && !e.shiftKey && el.closest(hooks.dshInput)) acts.push(performance.now() - start)
    if (e.type === 'click' && (el.closest(hooks.dshSend) || el.closest(hooks.skip))) acts.push(performance.now() - start)
  }
  document.addEventListener('keydown', onAct, true)
  document.addEventListener('click', onAct, true)
  const tick = () => {
    const t = performance.now() - start
    const root = document.querySelector(hooks.deck)
    for (const g of document.querySelectorAll('.' + hooks.ghost)) if (!ghosts.has(g)) ghosts.set(g, { key: g.getAttribute('data-key'), from: t, to: null })
    const flying = []
    for (const [g, rec] of ghosts) {
      if (rec.to === null && !g.isConnected) rec.to = t
      if (g.isConnected) flying.push({ key: rec.key, inRoot: !!root && root.contains(g) })
    }
    const front = document.querySelector(hooks.front)
    samples.push({ t, root: !!root, open: stored(), front: shown(front), frontKey: front?.getAttribute('data-fishball-deck-card') ?? null, flying })
    if (t < watchMs) setTimeout(tick, sampleMs)
  }
  tick()
  window.lastProbe = { samples: () => samples, ghosts: () => [...ghosts.values()], acts: () => acts }
})
/** Start sampling now, run `act`, wait the watch period; answers { samples, ghosts, acts }. */
async function watchLast(d, act) {
  await d.run('(' + LAST_PROBE + ')(' + LAST.sampleMs + ',' + LAST.watchMs + ',' + show(HOOK) + '), true')
  await act()
  await sleep(LAST.watchMs)
  return { samples: await d.run('lastProbe.samples()'), ghosts: await d.run('lastProbe.ghosts()'), acts: await d.run('lastProbe.acts()') }
}
/** The R10 / R6 oracle over one watch: the drop starts at once (an answer's with its flash, a Skip's without one). */
function assertLastExit({ samples, ghosts, acts }, note) {
  assert.ok(ghosts.length > 0, note + ': precondition: the last exit played (drop copies): ' + show(ghosts))
  assert.ok(ghosts.every((g) => g.to !== null), note + ': every exit ended within the watch: ' + show(ghosts))
  assert.ok(acts.length > 0, note + ': precondition: the send / Skip was seen')
  const from = Math.min(...ghosts.map((g) => g.from)) - acts[0]
  assert.ok(from < FLASH.atOnceMs, note + ': the drop starts at once (started after ' + Math.round(from) + 'ms)')
  const inFlight = samples.filter((s) => s.flying.length > 0)
  assert.ok(inFlight.length > 0, note + ': precondition: sampled in flight')
  const bad = inFlight.filter((s) => !s.root || s.flying.some((f) => !f.inRoot) || s.open !== '1')
  assert.deepEqual(bad.slice(0, 3), [], note + ': while an exit is in flight the window is mounted, the copy inside it, the deck still open')
  // The dropping card itself may still be drawn in the frame its copy appears; any OTHER live front is a card surfacing.
  assert.deepEqual(inFlight.filter((s) => s.front && !s.flying.some((f) => f.key === s.frontKey)).slice(0, 3), [], note + ': nothing surfaces while the last card drops (no other live front is shown)')
  const end = Math.max(...ghosts.map((g) => g.to))
  const gone = samples.find((s) => !s.root)
  assert.ok(gone, note + ': the window unmounts afterwards')
  assert.ok(gone.t >= end, note + ': unmounted at ' + Math.round(gone.t) + 'ms, before the exit ended at ' + Math.round(end) + 'ms')
  assert.notEqual(samples.at(-1).open, '1', note + ': the deck is no longer open at the end')
}
/** Send 'text' from DSH's composer without waiting for the deck to move on (the watch measures it). */
const enter = async (d, text) => { await d.setDraft(text); await d.enter() }
const LAST_ROWS = Object.freeze([
  ['a single card, answered', 1, async (d) => enter(d, 'FBTEST-LAST one')],
  ['a single card, skipped', 1, async (d) => d.clickOn(HOOK.skip)],
  ['two cards, the second answered last', 2, async (d) => enter(d, 'FBTEST-LAST two'), async (d) => answer(d, 'FBTEST-LAST first')],
  ['two cards, the second skipped last', 2, async (d) => d.clickOn(HOOK.skip), async (d) => answer(d, 'FBTEST-LAST first')],
])
for (const [row, n, act, before] of LAST_ROWS) {
  deckCase('DECK-LAST-ST-01', row, 'R10 / R6: ' + row + ' → at once the last card drops inside the still-mounted window (the deck still open), nothing surfacing in its place; only after the drop ends is the window unmounted and the deck closed', async (t) => {
    const d = await opened(t, deckFrame(freeCards(n, 'FBTEST-LAST')))
    // The earlier card's own drop ends first: the watch then sees only the last card's exit.
    if (before) { await before(d); await sleep(EXIT.watchMs); await frontSteady(d) }
    const watch = await watchLast(d, () => act(d))
    assertLastExit(watch, row)
    const s = await d.state()
    assert.equal(s.deck, null)
    assertNoAnsweredMarks(s, row)
    assert.equal(s.pile?.count ?? null, null, 'nothing pending: no pile count: ' + show(s.pile))
  })
}

// ============================================================================ R6 the answered card's flash and slide
/**
 * R6 (the owner, 2026-12-11): an ANSWER flashes the front card's border soft green AND slides it down by the tab-switch
 * animation at the same moment (the slide starts when the flash begins); a SKIP slides at once without a flash; under
 * prefers-reduced-motion everything slides at once with no flash. The flash is the one edge flash class (HOOK.flash) on
 * the front card's body; the slide reuses the manual switch's drop copies (ghost classes). "At once" here: within
 * FLASH.atOnceMs of the act (a few frames; far below any flash duration).
 */
const FLASH = Object.freeze({ atOnceMs: 120, watchMs: 2400, sampleMs: 16, quietMs: 1500 })
/** Page-side: every frame the live front (key, shown), its body's flash and outline colour, each exit copy's top; the send / Skip / switch times; the removed fling classes. */
const FLASH_PROBE = String(function installFlashProbe(hooks, sampleMs, capMs) {
  const t0 = performance.now()
  const now = () => performance.now() - t0
  const samples = [], acts = [], removed = []
  const ghosts = new Map()
  const onAct = (e) => {
    const el = e.target instanceof Element ? e.target : null
    if (!el) return
    if (e.type === 'keydown' && e.key === 'Enter' && !e.shiftKey && el.closest(hooks.dshInput)) acts.push({ t: now(), kind: 'send' })
    if (e.type !== 'click') return
    const kind = el.closest(hooks.dshSend) ? 'send' : el.closest(hooks.skip) ? 'skip' : el.closest(hooks.tab) ? 'switch' : null
    if (kind) acts.push({ t: now(), kind })
  }
  document.addEventListener('keydown', onAct, true)
  document.addEventListener('click', onAct, true)
  const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  // The border flash's paint, wherever it is drawn: the element's or its ::before / ::after's outline, border or box-shadow colour.
  const paintOf = (el) => [null, '::before', '::after'].flatMap((pseudo) => { const s = getComputedStyle(el, pseudo); return [s.outlineColor, s.borderTopColor, s.boxShadow] })
  const tick = () => {
    const t = now()
    const front = document.querySelector(hooks.front)
    const body = document.querySelector(hooks.frontBody)
    for (const g of document.querySelectorAll('.' + hooks.ghost)) {
      if (!ghosts.has(g)) ghosts.set(g, { key: g.getAttribute('data-key'), classes: [...g.classList].sort(), from: t, to: null, tops: [], flash: g.classList.contains(hooks.flash) || !!g.querySelector('.' + hooks.flash), flashFrames: 0, outlines: [] })
      const rec = ghosts.get(g)
      if (g.isConnected) {
        rec.tops.push(g.getBoundingClientRect().top)
        const flashed = g.classList.contains(hooks.flash) ? g : g.querySelector('.' + hooks.flash)
        if (flashed) { rec.flash = true; rec.flashFrames += 1; rec.flashOn = flashed === g ? 'the copy itself' : [...flashed.classList].join(' '); rec.outlines.push(...paintOf(flashed)) }
        else if (rec.flashFrames > 0 && rec.flashOff === undefined) rec.flashOff = Math.round(t - rec.from)
      }
    }
    for (const [g, rec] of ghosts) if (rec.to === null && !g.isConnected) rec.to = t
    for (const name of hooks.removedExit) if (document.querySelector('.' + name)) removed.push(name)
    samples.push({
      t, front: front?.getAttribute('data-fishball-deck-card') ?? null, frontShown: shown(front),
      flash: !!body?.classList.contains(hooks.flash), paint: body ? paintOf(body) : [],
      anyFlash: document.querySelectorAll('.' + hooks.flash).length > 0,
    })
    if (t < capMs) setTimeout(tick, sampleMs)
  }
  tick()
  window.flashProbe = { read: () => ({ samples, acts, removed, ghosts: [...ghosts.values()] }) }
})
/** A page showing 'frame' with the deck open (after options.before(d)), then the flash probe installed. */
async function flashDeck(t, frame, options = {}) {
  const d = await opened(t, frame, options)
  if (options.before) await options.before(d)
  await frontSteady(d)
  await d.run('(' + FLASH_PROBE + ')(' + show(HOOK) + ',' + FLASH.sampleMs + ',' + (FLASH.watchMs * 4) + '), true')
  return d
}
const flashRead = (d) => d.run('flashProbe.read()')
/** OKLab (L, a, b) → linear sRGB (Björn Ottosson's matrices): enough to tell the hue's dominant channel. */
function oklabToRgb(L, a, b) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s]
}
/** A computed CSS colour as [r, g, b, alpha] (rgb(), rgba(), color(srgb …), oklab() or oklch(); Chromium serialises an animated color-mix in OKLab). */
function rgbaOf(text) {
  // The first colour function of the value (a box-shadow carries lengths after it).
  const t = String(text ?? '').match(/(?:rgba?|oklab|oklch|color)\([^)]*\)/)?.[0] ?? ''
  const n = t.match(/-?[\d.]+/g)?.map(Number) ?? []
  if (/^oklab\(/.test(t)) return [...oklabToRgb(n[0], n[1], n[2]), n[3] ?? 1]
  if (/^oklch\(/.test(t)) { const h = (n[2] * Math.PI) / 180; return [...oklabToRgb(n[0], n[1] * Math.cos(h), n[1] * Math.sin(h)), n[3] ?? 1] }
  if (/^color\(/.test(t)) return [n[0], n[1], n[2], n[3] ?? 1]
  return [n[0] / 255, n[1] / 255, n[2] / 255, n[3] ?? 1]
}
/**
 * R6 "soft green": while the card flashes, some painted colour of it (outline, border or box-shadow) is green (its green
 * channel above red and blue). The card's own resting border is painted too, so the flash is any green among them.
 */
function assertGreen(paints, note) {
  const colours = paints.map(rgbaOf).filter(([, , , a]) => a > 0)
  assert.ok(colours.length > 0, note + ': the flash shows a coloured paint: ' + show(paints.slice(0, 6)))
  assert.ok(colours.some(([r, g, b]) => g > r && g > b), note + ': a green paint while flashing: ' + show([...new Set(paints)].slice(0, 8)))
}
/** The first time after 'at' the answered card 'key' flashes: on the live front's body or on its drop copy. */
function flashStart({ samples, ghosts }, key, at) {
  const live = samples.find((s) => s.t >= at && s.flash && s.front === key)?.t ?? Infinity
  const copy = Math.min(...ghosts.filter((g) => g.key === key && g.flash).map((g) => g.from), Infinity)
  return Math.min(live, copy)
}
/** Every outline colour the answered card 'key' showed while flashing (live body or drop copy). */
const flashOutlines = ({ samples, ghosts }, key) => [...samples.filter((s) => s.flash && s.front === key).flatMap((s) => s.paint), ...ghosts.filter((g) => g.key === key).flatMap((g) => g.outlines)]

for (const [way, press] of SEND_WAYS) {
  deckCase('DECK-FLASH-ST-01', 'answer by ' + way, 'R6: three cards; the front answered from DSH\'s composer by ' + way + ' → its border flashes green AND its drop copy (the manual switch\'s copy) moves down from the same moment (both within ' + FLASH.atOnceMs + 'ms of the send); the next card surfaces; no fling, no stamp', async (t) => {
    const cards = freeCards(3, 'FBTEST-FL')
    const [c0, c1] = cards
    const d = await flashDeck(t, deckFrame(cards))
    await d.setDraft('FBTEST answered')
    await press(d)
    await sleep(FLASH.watchMs)
    const read = await flashRead(d)
    const at = read.acts.find((a) => a.kind === 'send')?.t
    assert.ok(at !== undefined, 'precondition: the send was seen')
    const key = entryKey(c0)
    const flashAt = flashStart(read, key, at)
    assert.ok(flashAt - at < FLASH.atOnceMs, 'the answered card flashes at once (after ' + Math.round(flashAt - at) + 'ms)')
    const copies = read.ghosts.filter((g) => g.key === key).map((g) => ({ inDomMs: g.to === null ? null : Math.round(g.to - g.from), flashFrames: g.flashFrames, flashOn: g.flashOn ?? null, flashClassGoneAtMs: g.flashOff ?? null }))
    assertGreen(flashOutlines(read, key), way + ' (flash class on the live card in ' + read.samples.filter((s) => s.flash && s.front === key).length + ' frame(s); drop copies ' + show(copies) + ')')
    const drops = read.ghosts.filter((g) => g.key === key)
    assert.ok(drops.length > 0, 'a drop copy of the answered card: ' + show(read.ghosts.map((g) => g.key)))
    const slideAt = Math.min(...drops.map((g) => g.from))
    assert.ok(slideAt - at < FLASH.atOnceMs, 'the slide starts at once, with the flash (after ' + Math.round(slideAt - at) + 'ms; the flash after ' + Math.round(flashAt - at) + 'ms)')
    assert.ok(drops.some((g) => g.tops.length > 1 && g.tops.at(-1) > g.tops[0]), 'the copy moves down')
    assert.deepEqual(read.removed, [], 'no fling, no stamp')
    assert.equal(read.samples.at(-1).front, entryKey(c1), 'the next card surfaced')
    await assertPosts(d, [answerBody(c0, c0.questions[0], [], 'FBTEST answered')], way)
    // The control: a manual switch's drop copy carries the same classes (the switch animation is reused).
    const mark = read.ghosts.length
    await stepNext(d)
    await sleep(FLASH.quietMs)
    const switched = (await flashRead(d)).ghosts.slice(mark)
    assert.ok(switched.length > 0, 'precondition: the switch dropped a copy')
    assert.deepEqual(drops[0].classes.filter((c) => c !== HOOK.flash), switched[0].classes, 'the answer\'s copy is the switch\'s')
  })
}

deckCase('DECK-FLASH-ST-03', 'Skip slides at once', 'R6: Skip on the front (with text: confirmed by the second click while "click again to skip" shows, the owner\'s confirmed decision) → no flash anywhere; its drop copy starts at once; the next card surfaces; the skip is posted at once as {id, selected: []}; once taken the skipped card\'s draft is discarded (setDraft(\'\') once, nothing kept under it) and the next card has its own (empty) draft', async (t) => {
  const cards = freeCards(2, 'FBTEST-SK')
  const [c0, c1] = cards
  const d = await flashDeck(t, deckFrame(cards))
  await d.setDraft('FBTEST my own words')
  await skipWithText(d)
  await sleep(FLASH.watchMs)
  const { samples, acts, ghosts, removed } = await flashRead(d)
  // The confirming (last) Skip click starts the skip; the first only asked.
  const at = acts.filter((a) => a.kind === 'skip').at(-1)?.t
  assert.ok(at !== undefined, 'precondition: the Skip was seen')
  assert.deepEqual(samples.filter((s) => s.anyFlash && s.t >= at).slice(0, 2), [], 'no flash on a Skip')
  const drops = ghosts.filter((g) => g.key === entryKey(c0))
  assert.ok(drops.length > 0, 'a drop copy of the skipped card')
  assert.ok(Math.min(...drops.map((g) => g.from)) - at < FLASH.atOnceMs, 'the slide starts at once')
  assert.deepEqual(removed, [])
  assert.equal(samples.at(-1).front, entryKey(c1))
  await assertPosts(d, [answerBody(c0, c0.questions[0], [])], 'skip')
  assert.equal((await d.input()).draft, '', 'the next card has its own (empty) draft')
  assert.deepEqual(await d.setDrafts(), [''], 'the skipped card\'s draft discarded once: setDraft(\'\')')
  assert.equal(JSON.parse(await d.local(STORE.drafts(MANAGER)) ?? '{}').drafts?.[entryKey(c0)], undefined, 'nothing kept under the skipped card (M2: localStorage, per manager session)')
})

for (const [row, act] of [['an answer', async (d) => { await d.setDraft('FBTEST reduced'); await d.enter() }], ['a Skip', (d) => d.clickOn(HOOK.skip)]]) {
  deckCase('DECK-FLASH-EP-01', 'reduced motion, ' + row, 'R6: with prefers-reduced-motion: reduce, ' + row + ' → no flash at all, and the next card is in front at once', async (t) => {
    const cards = freeCards(2, 'FBTEST-RM')
    const d = await flashDeck(t, deckFrame(cards), { before: (x) => x.reduceMotion() })
    assert.equal(await d.run('matchMedia("(prefers-reduced-motion: reduce)").matches'), true, 'precondition: reduced motion')
    await act(d)
    await sleep(FLASH.quietMs)
    const { samples, acts } = await flashRead(d)
    const at = acts.find((a) => a.kind === 'send' || a.kind === 'skip')?.t
    assert.ok(at !== undefined, 'precondition: the act was seen')
    assert.deepEqual(samples.filter((s) => s.anyFlash && s.t >= at).slice(0, 2), [], 'no flash under reduced motion')
    const surfaced = samples.find((s) => s.t >= at && s.front === entryKey(cards[1]))
    assert.ok(surfaced, 'the next card surfaced')
    assert.ok(surfaced.t - at < FLASH.atOnceMs, 'at once (after ' + Math.round(surfaced.t - at) + 'ms)')
  })
}

// ============================================================================ R5 stack geometry
/** Page-side: the deck's geometry (viewport CSS px). */
const GEOMETRY = String(function geometry() {
  const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } }
  const root = document.querySelector('[data-fishball-deck]')
  if (!root) return null
  const front = root.querySelector('[data-fishball-deck-front]')
  const scroll = root.closest('[data-conversation-scroll]')
  return {
    root: rect(root), sheet: rect(root.querySelector('section.fb-deck-sheet')), scroll: rect(scroll), stack: rect(root.querySelector('.fb-deck-stack')),
    front: front && { box: rect(front), tab: rect(front.querySelector('.fb-deck-tab')) },
    layers: [...root.querySelectorAll('.fb-deck-layer.fb-deck-back')].map((el) => ({ key: el.getAttribute('data-key'), depth: Number(el.getAttribute('data-fishball-deck-depth')), layer: rect(el), tab: rect(el.querySelector('.fb-deck-tab')), body: rect(el.querySelector('.fb-deck-body')) })),
  }
})
const geometry = (d) => d.run('(' + GEOMETRY + ')()')

// R5 as corrected by the lead (2026-12-10): the pairing rule uses the active layout's side padding,
// (width − 2·side) ≥ 440 with side = 8px below 600px and 16px from 600px. Boundaries: 455/456 (narrow, 439/440),
// 471/472 (the old 16px reading's edge, both paired now), 599/600 (narrow/wide).
for (const width of [GEOM.singleColumn, 455, 456, 471, 472, 599, 600, GEOM.wide]) {
  deckCase('DECK-GEOM-BVA-01', 'width ' + width, 'R5: at a ' + width + 'px column the window pairs two tabs per row iff (its width − 2·side) ≥ 440 with side 8px below 600px and 16px from 600px, is marked narrow iff its width < 600; rework item 3 as measured since M3 (the audit fixes, 2026-12-12): the front card\'s left edge = DSH\'s composer card\'s left − 6px (here the composer card spans the column)', async (t) => {
    const d = await opened(t, deckFrame(freeCards(6, 'FBTEST-W')), { width })
    const s = await d.state()
    const g = await geometry(d)
    const w = g.root.width
    t.diagnostic('window width ' + w)
    const pad = w < GEOM.narrowBelow ? GEOM.narrowPad : GEOM.sidePad
    assert.equal(s.deck.pair, w - 2 * pad >= GEOM.pairContent, 'pairing at ' + w + 'px (content ' + (w - 2 * pad) + 'px)')
    assert.equal(s.deck.narrow, w < GEOM.narrowBelow, 'narrow at ' + w + 'px')
    const composerLeft = await d.run('document.querySelector(' + show('#' + DECK_LIVE.ids.composer + ' ' + DECK_LIVE.composer.card) + ').getBoundingClientRect().left')
    assert.ok(Math.abs(g.front.box.left - (composerLeft - GEOM.outset)) <= GEOM.epsilon, 'the front card\'s left ' + g.front.box.left + ' ≠ the composer card\'s left − ' + GEOM.outset + ' (' + (composerLeft - GEOM.outset) + ')')
    assert.equal(s.deck.backs.length, s.deck.pair ? GEOM.wideBehind : GEOM.singleBehind, 'cards behind with 6 entries')
  })
}

for (const [mode, width, n, behind] of [['paired', GEOM.wide, 1, 0], ['paired', GEOM.wide, 2, 1], ['paired', GEOM.wide, 5, 4], ['paired', GEOM.wide, 6, 4], ['single', GEOM.singleColumn, 4, 3], ['single', GEOM.singleColumn, 5, 3]]) {
  deckCase('DECK-GEOM-BVA-02', mode + ' ' + n + ' entries', 'R5: ' + mode + ' tabs with ' + n + ' entries → ' + behind + ' card(s) behind at depths 1..' + behind + (mode === 'paired' ? ', odd depths on the right, even on the left' : ''), async (t) => {
    const d = await opened(t, deckFrame(freeCards(n, 'FBTEST-DEPTH')), { width })
    const { deck } = await d.state()
    assert.equal(deck.pair, mode === 'paired', 'precondition: ' + mode)
    assert.deepEqual(deck.backs.map((b) => b.depth), Array.from({ length: behind }, (_x, i) => i + 1))
    if (mode === 'paired') assert.deepEqual(deck.backs.map((b) => b.side), deck.backs.map((b) => (b.depth % 2 ? 'right' : 'left')))
  })
}

deckCase('DECK-GEOM-01', 'sheet height', 'R5: section.fb-deck-sheet is as tall as the distance from the closest [data-conversation-scroll] ancestor\'s top to the seat\'s base (the deck root\'s bottom)', async (t) => {
  const d = await opened(t, deckFrame(freeCards(3, 'FBTEST-SHEET')))
  const g = await geometry(d)
  assert.ok(g.sheet && g.scroll, 'sheet and scroll ancestor: ' + show(g))
  const expected = g.root.bottom - g.scroll.top
  assert.ok(Math.abs(g.sheet.height - expected) <= GEOM.epsilon, 'sheet ' + g.sheet.height + ' vs ' + expected)
})

// ============================================================================ R5 the window height (design v5 ①, v4 ④)
// Contract: while open, the <section> sheet's inline height is min(1080, max(0, round(root.bottom − scrollArea.top))) px
// (the seat's base: while open the deck root keeps only the Sleeve's hidden origin bar in flow (3f4bc8f27, DESIGN "Show
// the deck": the real bar grows into the card), so the window reaches down past it to where DSH's composer stack begins;
// before the Sleeve the open root held nothing in flow, and its top and bottom were one line)
// (UI-4, the owner 2026-12-11: a cap of 720 CSS px, raised by 50% to 1080 by the rework item 2, 2026-12-12), the
// scroll area being the root's closest [data-conversation-scroll] ancestor (reference top 0 without one).
// Measured on mount; re-measured on a root resize, a scroll-area resize, window 'resize' and a scroll event on
// the scroll area (the seat can move without any size change: DSH clamps scrollTop after the window opened).
// After the window closes, scroll events on the scroll area reach nothing.
// Since the rework item 3 (2026-12-12) the deck also observes DSH's composer card and the card stack (the frame under
// the composer follows them), so a move of the seat alone may itself re-measure: DECK-HEIGHT-ST-02 no longer requires the
// height to stay stale after the move (it records whether it did) and keeps its oracle: after the trigger the height is
// the contract's, changed from before the move. The probe makes the seat relative before the window opens, so that a
// move is an offset change only (not a change of the containing block of the window's absolute parts).
/** The rows' own numbers (CSS px / ms). */
const HEIGHT = Object.freeze({
  /** A move of the seat that changes no size. */
  move: 40,
  /** A resize step of the scroll area or the root. */
  step: 24,
  /** The field defect: the seat sat 1688 − 1380 = 308px higher on reopen, then moved down without a size change. */
  raise: 308,
  /** How far the column is pushed down the page in the reference-top rows. */
  pageOffset: 37,
  /** How long a row waits to show that nothing re-measured (several frames). */
  quietMs: 250,
  /** The column's content in the real-scroll row: this many column heights, so it overflows. */
  overflow: 3,
  /** How long a row waits for a re-measure. */
  budgetMs: 3000,
})

/**
 * Page-side, installed before the deck opens: measures the window height against the contract, moves the
 * composer seat without resizing anything (position: relative; top), fires the triggers, and records the
 * scroll listeners the scroll area holds (added, removed, or aborted through their signal).
 */
const HEIGHT_PROBE = String(function installHeightProbe(spec, hooks, step, cap) {
  const area = document.getElementById(spec.ids.scroll)
  // The deck (open window included) is drawn by the dock entry (approach D): the seat that moves is the dock's.
  const seat = document.getElementById(spec.ids.dock)
  // Relative from the start (top 0: no visual change), so that a move later is an offset change only: switching the
  // seat to position: relative while open would change the containing block of the window's absolute parts.
  seat.style.position = 'relative'
  const listeners = []
  const capture = (o) => (typeof o === 'boolean' ? o : !!o?.capture)
  const drop = (fn, c) => { const i = listeners.findIndex((r) => r.fn === fn && r.capture === c); if (i >= 0) listeners.splice(i, 1) }
  const add = area.addEventListener.bind(area)
  const remove = area.removeEventListener.bind(area)
  area.addEventListener = (type, fn, o) => {
    add(type, fn, o)
    if (type !== 'scroll' || listeners.some((r) => r.fn === fn && r.capture === capture(o))) return
    listeners.push({ fn, capture: capture(o) })
    o?.signal?.addEventListener('abort', () => drop(fn, capture(o)))
  }
  area.removeEventListener = (type, fn, o) => { remove(type, fn, o); if (type === 'scroll') drop(fn, capture(o)) }
  const root = () => document.querySelector(hooks.deck)
  const measure = () => {
    const r = root()
    if (!r) return null
    const ref = r.closest('[data-conversation-scroll]')
    const raw = r.getBoundingClientRect().bottom - (ref ? ref.getBoundingClientRect().top : 0)
    return { inline: r.querySelector(hooks.sheet)?.style.height ?? null, raw, expected: Math.min(cap, Math.max(0, Math.round(raw))) + 'px', box: r.querySelector(hooks.sheet)?.getBoundingClientRect().height ?? null }
  }
  const grow = (el, prop) => { el.style[prop] = (el.getBoundingClientRect().height + step) + 'px' }
  window.heightProbe = {
    measure,
    listeners: () => listeners.length,
    /** Move the seat (no size change, no event) so that root.bottom − reference top = distance; answers the new distance. */
    place(distance) {
      const now = measure().raw
      seat.style.position = 'relative'
      seat.style.top = ((parseFloat(seat.style.top) || 0) + distance - now) + 'px'
      return measure().raw
    },
    /** Shift the seat by dy (no size change, no event); works while the window is closed too. */
    shift(dy) { seat.style.position = 'relative'; seat.style.top = ((parseFloat(seat.style.top) || 0) + dy) + 'px' },
    fire: {
      scroll: () => area.dispatchEvent(new Event('scroll')),
      windowResize: () => window.dispatchEvent(new Event('resize')),
      areaResize: () => grow(area, 'height'),
      rootResize: () => grow(root(), 'minHeight'),
    },
  }
})
/** A fresh page with the height probe installed, then `before(d)` (page set-up), showing `n` cards in the closed pile. */
async function heightPage(t, { before, n = 2, ...options } = {}) {
  const d = await live.open(t, options)
  await d.run('(' + HEIGHT_PROBE + ')(' + show(d.spec) + ',' + show(HOOK) + ',' + HEIGHT.step + ',' + MAX_SHEET_PX + '), true')
  if (before) await before(d)
  await d.deliver(deckFrame(freeCards(n, 'FBTEST-HEIGHT')))
  return d
}
/** heightPage, then the deck opened from the pile. */
async function heightDeck(t, options = {}) {
  const d = await heightPage(t, options)
  if (!options.scriptOpen) { await d.openDeck(); return d }
  // The pile line rides the dock seat: lifted out of the column it cannot take a pointer, so it is clicked by script.
  await d.run('document.querySelector(' + show(HOOK.toggle) + ').click(), true')
  assert.ok(await d.wait('!!document.querySelector(' + show(HOOK.deck) + ')'), 'the deck opened')
  await d.settle()
  return d
}
const measure = (d) => d.run('heightProbe.measure()')
const place = async (d, distance) => { const raw = await d.run('heightProbe.place(' + distance + ')'); await d.settle(); return raw }
const fire = async (d, trigger) => { await d.run('heightProbe.fire.' + trigger + '(), true'); await d.settle() }
/** Wait for the inline height to agree with the contract; answers the last measurement. */
async function untilMeasured(d) {
  const end = Date.now() + HEIGHT.budgetMs
  let m = await measure(d)
  while (m && m.inline !== m.expected && Date.now() < end) { await sleep(30); m = await measure(d) }
  return m
}
/** Assert the window shows the contract's height now (after waiting for it). */
async function assertMeasured(d, note) {
  const m = await untilMeasured(d)
  assert.ok(m, note + ': the window is open')
  assert.equal(m.inline, m.expected, note + ': ' + show(m))
  return m
}
/** Assert the inline height stays `inline` over the quiet period (no re-measure without an event). */
async function assertStays(d, inline, note) {
  await sleep(HEIGHT.quietMs)
  const m = await measure(d)
  assert.equal(m.inline, inline, note + ': ' + show(m))
  return m
}

deckCase('DECK-HEIGHT-ST-01', 'open', 'R5 height: on open the sheet\'s inline height is round(root.bottom − scroll area top) px', async (t) => {
  const d = await heightDeck(t)
  const m = await assertMeasured(d, 'measured on mount')
  assert.ok(m.raw > 0, 'precondition: the seat is below the scroll area top: ' + show(m))
  assert.deepEqual(await d.errors(), [])
})

// The triggers (EP) after a move that changed no size, and the move with no event at all (the boundary).
const TRIGGERS = Object.freeze([
  ['scroll event on the scroll area', 'scroll'],
  ['window resize', 'windowResize'],
  ['scroll-area resize', 'areaResize'],
  ['root resize', 'rootResize'],
])
for (const [row, trigger] of TRIGGERS) {
  deckCase('DECK-HEIGHT-ST-02', row, 'R5 height: the seat moves up ' + HEIGHT.move + 'px without a size change (since the rework item 3 this alone may already re-measure: the deck observes DSH\'s composer card and the stack too); then a ' + row + ' → the contract height, changed from before the move', async (t) => {
    const d = await heightDeck(t)
    const before = await assertMeasured(d, 'on open')
    await place(d, before.raw - HEIGHT.move)
    await sleep(HEIGHT.quietMs)
    const moved = await measure(d)
    assert.notEqual(moved.expected, before.inline, 'precondition: the move changed the contract height: ' + show(moved))
    t.diagnostic('after the move alone: ' + (moved.inline === before.inline ? 'stale' : 're-measured') + ' ' + show(moved))
    await fire(d, trigger)
    const after = await assertMeasured(d, 'after the ' + row)
    assert.notEqual(after.inline, before.inline, 'the height changed')
    assert.deepEqual(await d.errors(), [])
  })
}

deckCase('DECK-HEIGHT-ST-03', 'no move', 'R5 height: a scroll event without any move or size change leaves the height as it was', async (t) => {
  const d = await heightDeck(t)
  const before = await assertMeasured(d, 'on open')
  await fire(d, 'scroll')
  await assertStays(d, before.inline, 'same geometry, same height')
  assert.equal((await measure(d)).expected, before.inline)
})

// BVA of the distance around the clamp at 0 and the rounding: distance → px.
const DISTANCES = Object.freeze([[-HEIGHT.move, 0], [-1, 0], [-0.25, 0], [0, 0], [0.25, 0], [0.75, 1], [1, 1], [HEIGHT.move + 0.25, HEIGHT.move], [HEIGHT.move + 0.75, HEIGHT.move + 1]])
for (const [distance, px] of DISTANCES) {
  deckCase('DECK-HEIGHT-BVA-01', 'distance ' + distance, 'R5 height: root.bottom − scroll area top = ' + distance + 'px, then a scroll event → ' + px + 'px (rounded, never negative)', async (t) => {
    const d = await heightDeck(t)
    await assertMeasured(d, 'on open')
    const raw = await place(d, distance)
    assert.equal(raw, distance, 'precondition: the seat sits at the distance')
    await fire(d, 'scroll')
    const m = await assertMeasured(d, 'after the scroll event')
    assert.equal(m.inline, px + 'px')
  })
}

deckCase('DECK-HEIGHT-BVA-02', 'clamped on open', 'R5 height: the seat is already above the scroll area top when the window opens → 0px', async (t) => {
  // The seat is lifted by the whole column plus a step: whatever the layout, its top is above the column's.
  const d = await heightDeck(t, { scriptOpen: true, before: (x) => x.run('heightProbe.shift(-' + (x.spec.height + HEIGHT.step) + '), true') })
  const m = await assertMeasured(d, 'on open')
  assert.ok(m.raw < 0, 'precondition: root above the scroll area: ' + show(m))
  assert.equal(m.inline, '0px')
})

// DT: the reference top — the closest [data-conversation-scroll] ancestor's top, or 0 without one — with the
// column pushed down the page so the two differ.
for (const [row, ancestor] of [['scroll ancestor', true], ['no scroll ancestor', false]]) {
  deckCase('DECK-HEIGHT-DT-01', row, 'R5 height: with the column ' + HEIGHT.pageOffset + 'px down the page and ' + (ancestor ? 'a' : 'no') + ' [data-conversation-scroll] ancestor, the reference top is ' + (ancestor ? 'that ancestor\'s top' : '0'), async (t) => {
    const d = await heightDeck(t, { before: (x) => x.run('(() => { document.body.style.paddingTop = ' + show(HEIGHT.pageOffset + 'px') + '; ' + (ancestor ? '' : 'document.querySelector("[data-conversation-scroll]").removeAttribute("data-conversation-scroll"); ') + 'return true })()') })
    const m = await assertMeasured(d, 'on open')
    const top = await d.run('document.querySelector(' + show(HOOK.deck) + ').getBoundingClientRect().bottom')
    const scrollTop = await d.run('document.getElementById(' + show(d.spec.ids.scroll) + ').getBoundingClientRect().top')
    assert.equal(scrollTop, HEIGHT.pageOffset, 'precondition: the column starts ' + HEIGHT.pageOffset + 'px down')
    assert.equal(m.inline, Math.max(0, Math.round(ancestor ? top - scrollTop : top)) + 'px')
  })
}

deckCase('DECK-HEIGHT-ST-04', 'real scroll', 'R5 height: in an overflowing conversation, scrolling the scroll area (a real scrollTop change and its scroll event) re-measures', async (t) => {
  const d = await heightDeck(t, { before: async (x) => {
    await x.run('(() => { const a = document.getElementById(' + show(x.spec.ids.scroll) + '); document.getElementById(' + show(x.spec.ids.transcript) + ').style.minHeight = (a.clientHeight * ' + HEIGHT.overflow + ') + "px"; a.scrollTop = a.scrollHeight; return true })()')
  } })
  const before = await assertMeasured(d, 'on open at the bottom')
  await d.run('(() => { const a = document.getElementById(' + show(d.spec.ids.scroll) + '); a.scrollTop -= ' + HEIGHT.move + '; return true })()')
  await d.settle()
  const after = await assertMeasured(d, 'after scrolling up ' + HEIGHT.move + 'px')
  assert.notEqual(after.inline, before.inline, 'the seat moved down and the height followed: ' + show({ before, after }))
})

deckCase('DECK-HEIGHT-ST-05', 'field reopen', 'R5 height (the field defect): open → close (a click outside) → a draft in DSH\'s composer, the seat ' + HEIGHT.raise + 'px higher → reopen: measured there; the seat moves back down without a size change (which since the rework item 3 may already re-measure: recorded) and a scroll event arrives → corrected to the first height', async (t) => {
  const d = await heightDeck(t)
  const first = await assertMeasured(d, 'first open')
  assert.ok(first.raw > HEIGHT.raise, 'precondition: room for the raise: ' + show(first))
  await closeDeck(d)
  await d.setDraft('FBTEST draft in DSH composer')
  await d.run('heightProbe.shift(-' + HEIGHT.raise + '), true')
  await d.openDeck()
  const reopened = await assertMeasured(d, 'reopened with the seat higher')
  assert.notEqual(reopened.inline, first.inline, 'measured anew on reopen, not the first height')
  await d.run('heightProbe.shift(' + HEIGHT.raise + '), true')
  await d.settle()
  // Since the rework item 3 (2026-12-12) a move of the seat may re-measure by itself (see the contract above): recorded only.
  await sleep(HEIGHT.quietMs)
  const moved = await measure(d)
  t.diagnostic('after the move down alone: ' + (moved.inline === reopened.inline ? 'stale' : 're-measured') + ' ' + show(moved))
  await fire(d, 'scroll')
  const corrected = await assertMeasured(d, 'after the scroll event')
  assert.equal(corrected.inline, first.inline, 'back to the first height')
  assert.deepEqual(await d.errors(), [])
})

deckCase('DECK-HEIGHT-ST-06', 'unmount', 'R5 height: open adds a scroll listener on the scroll area; closing it (a click outside) removes it, and later moves and scroll events raise no error', async (t) => {
  const d = await heightPage(t)
  const baseline = await d.run('heightProbe.listeners()')
  await d.openDeck()
  assert.ok(await d.run('heightProbe.listeners()') > baseline, 'open: a scroll listener on the scroll area')
  await closeDeck(d)
  assert.equal(await d.run('heightProbe.listeners()'), baseline, 'close: the scroll listener is gone')
  await d.run('heightProbe.shift(-' + HEIGHT.move + '), true')
  await fire(d, 'scroll')
  await sleep(HEIGHT.quietMs)
  assert.equal(await measure(d), null, 'no window')
  assert.deepEqual(await d.errors(), [])
})

// ============================================================================ UI-4 the window's height cap (the owner, 2026-12-11; rework item 2, 2026-12-12)
// The sheet's height is the measured distance (above) but never more than MAX_SHEET_PX (1080 CSS px since the rework;
// 720 before). BVA of the measured distance 721 (the old cap + 1, no longer clamped) / 1079 / 1080 / 1081 / 2400 →
// 721 / 1079 / 1080 / 1080 / 1080 (the seat placed, then a scroll event re-measures); a column taller than the cap on
// open; a long card still scrolls inside the capped window.
/** A column taller than the cap (CSS px): the measured distance on open is far above 1080. */
const TALL = Object.freeze({ column: 2000 })
for (const [distance, px] of [[OLD_MAX_SHEET_PX + 1, OLD_MAX_SHEET_PX + 1], [MAX_SHEET_PX - 1, MAX_SHEET_PX - 1], [MAX_SHEET_PX, MAX_SHEET_PX], [MAX_SHEET_PX + 1, MAX_SHEET_PX], [2400, MAX_SHEET_PX]]) {
  deckCase('DECK-HEIGHT-BVA-03', 'measured ' + distance, 'UI-4: root.bottom − scroll area top = ' + distance + 'px, then a scroll event → the sheet is ' + px + 'px tall (inline height and its box; never more than ' + MAX_SHEET_PX + 'px)', async (t) => {
    const d = await heightDeck(t, { height: TALL.column, scriptOpen: true })
    await assertMeasured(d, 'on open')
    const raw = await place(d, distance)
    assert.equal(raw, distance, 'precondition: the seat sits at the distance')
    await fire(d, 'scroll')
    const m = await assertMeasured(d, 'after the scroll event')
    assert.equal(m.inline, px + 'px')
    assert.ok(Math.abs(m.box - px) <= GEOM.epsilon, 'the sheet\'s box is ' + m.box + 'px')
  })
}
deckCase('DECK-HEIGHT-BVA-04', 'tall column on open', 'UI-4: a ' + TALL.column + 'px conversation column (the seat far more than ' + MAX_SHEET_PX + 'px below its top) → on open the sheet is ' + MAX_SHEET_PX + 'px tall', async (t) => {
  const d = await heightDeck(t, { height: TALL.column, scriptOpen: true })
  const m = await assertMeasured(d, 'on open')
  assert.ok(m.raw > MAX_SHEET_PX, 'precondition: measured above the cap: ' + show(m))
  assert.equal(m.inline, MAX_SHEET_PX + 'px')
  assert.ok(Math.abs(m.box - MAX_SHEET_PX) <= GEOM.epsilon, 'the sheet\'s box: ' + show(m))
})
deckCase('DECK-HEIGHT-ST-07', 'long card in the capped window', 'UI-4: a long card in a window capped at ' + MAX_SHEET_PX + 'px (a ' + TALL.column + 'px column) → the front card\'s scroll area overflows and opens at its top; scrolled to the end the answer block ends the content', async (t) => {
  const [, make] = LONG_CARDS[0]
  // The pile line sits below the viewport in so tall a column: it is clicked by script.
  const d = await live.open(t, { height: TALL.column })
  await d.deliver(deckFrame([make()]))
  await d.run('document.querySelector(' + show(HOOK.toggle) + ').click(), true')
  assert.ok(await d.wait('!!document.querySelector(' + show(HOOK.front) + ')'), 'the deck opened')
  const sheet = await d.run('document.querySelector(' + show(HOOK.sheet) + ').getBoundingClientRect().height')
  assert.ok(Math.abs(sheet - MAX_SHEET_PX) <= GEOM.epsilon, 'precondition: the capped window (' + sheet + 'px)')
  const m = await cardLayout(d)
  assert.equal(assertCardLayout(m, 'capped'), true, 'the long card scrolls inside the front card: ' + show(m))
  await d.run('(() => { const a = document.querySelector("[data-fishball-deck-front] [data-fishball-deck-scroll]"); a.scrollTop = a.scrollHeight; return true })()')
  const end = await cardLayout(d)
  assert.ok(end.scrollTop > 0, 'the scroll area scrolls')
  assert.ok(near(end.answer.bottom, end.area.bottom), 'the answer block ends the content: ' + show(end))
})

// ============================================================================ R6 the hit area
/** Page-side: which card's own tab or body is under (x, y): a back card's key, 'front', or null. */
const OWNER = String(function owner(x, y) {
  const el = document.elementFromPoint(x, y)
  const part = el?.closest('.fb-deck-tab, .fb-deck-body')
  if (!part) return null
  const layer = part.closest('.fb-deck-layer')
  if (part.closest('[data-fishball-deck-front]')) return 'front'
  if (layer?.matches('.fb-deck-back')) return layer.getAttribute('data-key')
  return null
})
const ownerAt = (d, p) => d.run('(' + OWNER + ')(' + p.x + ',' + p.y + ')')
/** Page-side: every back card's lift: computed translate/transition, tab and body tops, the hover mark. */
const LIFTS = String(function lifts() {
  return [...document.querySelectorAll('.fb-deck-layer.fb-deck-back')].map((el) => {
    const s = getComputedStyle(el)
    return { key: el.getAttribute('data-key'), hover: el.hasAttribute('data-fishball-deck-hover'), translate: s.translate, transform: s.transform, property: s.transitionProperty, duration: s.transitionDuration,
      tab: el.querySelector('.fb-deck-tab').getBoundingClientRect().top, body: el.querySelector('.fb-deck-body').getBoundingClientRect().top }
  })
})
/** Page-side: a point of `key`'s own body that is the top element there (scanning its box), or null. */
const BODY_SPOT = String(function bodySpot(key, box) {
  for (let y = box.top + 1; y < box.bottom; y += 2) {
    for (let x = box.left + 2; x < box.right; x += 12) {
      const b = document.elementFromPoint(x, y)?.closest('.fb-deck-body')
      if (b && b.closest('.fb-deck-layer')?.getAttribute('data-key') === key) return { x, y }
    }
  }
  return null
})
/** The deck once its back cards are settled (no key drawn twice while a card moves). */
const settled = (d) => until(d, (s) => s.deck && new Set(s.deck.backs.map((b) => b.key)).size === s.deck.backs.length && !s.deck.backs.some((b) => b.key === s.deck.front?.key), 1500)
/** Wait until no back card moves (the window's own opening or reordering motion has ended). */
async function steady(d, budget = 2000) {
  const end = Date.now() + budget
  let last = show(await d.run('(' + LIFTS + ')()'))
  while (Date.now() < end) {
    await sleep(120)
    const now = show(await d.run('(' + LIFTS + ')()'))
    if (now === last) return
    last = now
  }
}
const lifts = async (d) => Object.fromEntries((await d.run('(' + LIFTS + ')()')).map((l) => [l.key, l]))
const lifted = (l) => l.hover || (l.translate !== 'none' && l.translate !== '0px' && l.translate !== '0px 0px')
const centre = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 })
async function away(d) { await d.move(GEOM.far.x, GEOM.far.y); await sleep(GEOM.liftSettleMs) }
/** Points strictly outside `layer`'s tab and body: beside its tab (both sides, near and far) and in the band above it. */
function outsidePoints({ layer, tab, body }, bounds) {
  const y = tab.top + tab.height / 2
  const pts = []
  if (tab.left - layer.left >= GEOM.room) pts.push(['beside the tab, far left', layer.left + GEOM.edge, y], ['beside the tab, near left', tab.left - GEOM.edge, y])
  if (layer.right - tab.right >= GEOM.room) pts.push(['beside the tab, far right', layer.right - GEOM.edge, y], ['beside the tab, near right', tab.right + GEOM.edge, y])
  if (tab.top - layer.top >= GEOM.room) pts.push(['the band above the tab', tab.left + tab.width / 2, layer.top + GEOM.edge])
  const inside = (r, x, yy) => x >= r.left && x <= r.right && yy >= r.top && yy <= r.bottom
  return pts.map(([where, x, yy]) => ({ where, x, y: yy })).filter((p) => !inside(tab, p.x, p.y) && !inside(body, p.x, p.y) && inside(bounds, p.x, p.y))
}

for (const [mode, width, n] of [['paired', GEOM.wide, 5], ['single', GEOM.singleColumn, 4]]) {
  deckCase('DECK-HIT-ST-01', mode + ' tab hover lifts', 'R6 (' + mode + '): the pointer on each back card\'s tab lifts that card alone — the hover mark, computed translate "0px -6px", tab and body both 6px higher, a 0.18s transition — and leaving drops it back', async (t) => {
    const d = await opened(t, deckFrame(freeCards(n, 'FBTEST-LIFT')), { width })
    await away(d)
    await steady(d)
    const g = await geometry(d)
    const rest = await lifts(d)
    for (const L of g.layers) {
      const p = await tabSpot(d, L.key)
      assert.ok(p, 'depth ' + L.depth + ': some point of its tab is reachable (elementFromPoint)')
      assert.equal(await ownerAt(d, p), L.key)
      await d.move(p.x, p.y)
      await sleep(GEOM.liftSettleMs)
      const now = await lifts(d)
      const up = now[L.key]
      assert.deepEqual(Object.values(now).filter(lifted).map((l) => l.key), [L.key], 'depth ' + L.depth + ': only it is lifted')
      assert.equal(up.translate, '0px ' + GEOM.lift + 'px', 'computed translate: ' + show(up))
      assert.ok(Math.abs(up.tab - rest[L.key].tab - GEOM.lift) <= 0.5, 'the tab moved ' + (up.tab - rest[L.key].tab))
      assert.ok(Math.abs(up.body - rest[L.key].body - GEOM.lift) <= 0.5, 'the body moved ' + (up.body - rest[L.key].body))
      const props = up.property.split(',').map((x) => x.trim())
      const durations = up.duration.split(',').map((x) => x.trim())
      const at = props.findIndex((x) => ['translate', 'transform', 'all'].includes(x))
      assert.ok(at >= 0 && durations[at % durations.length] === GEOM.liftSeconds, 'transition ' + up.property + ' / ' + up.duration)
      await away(d)
      const dropped = (await lifts(d))[L.key]
      assert.equal(lifted(dropped), false, 'depth ' + L.depth + ' dropped back: ' + show(dropped))
    }
  })

  deckCase('DECK-HIT-EP-01', mode + ' outside does not lift', 'R6 (' + mode + '): the pointer beside each back tab within its layer box, in the band above it and on the window background lifts no card other than the one whose own tab or body is under it (elementFromPoint)', async (t) => {
    const d = await opened(t, deckFrame(freeCards(n, 'FBTEST-OUT')), { width })
    await steady(d)
    const g = await geometry(d)
    const points = g.layers.flatMap((L) => outsidePoints(L, g.sheet).map((p) => ({ ...p, of: L.key, depth: L.depth })))
    points.push({ where: 'window background', x: g.sheet.left + GEOM.edge, y: g.sheet.top + GEOM.edge, of: null, depth: 0 })
    t.diagnostic(points.length + ' points')
    assert.ok(points.length > 1, 'precondition: there are points outside the tabs: ' + show(g.layers))
    const wrong = []
    for (const p of points) {
      const owner = await ownerAt(d, p)
      await away(d)
      await d.move(p.x, p.y)
      await sleep(GEOM.liftSettleMs)
      const up = Object.values(await lifts(d)).filter(lifted).map((l) => l.key)
      const expected = owner && owner !== 'front' ? [owner] : []
      if (show(up) !== show(expected)) wrong.push({ point: p.where, depth: p.depth, x: Math.round(p.x), y: Math.round(p.y), under: owner, lifted: up })
    }
    assert.deepEqual(wrong, [], 'cards lifted from outside their own tab and body')
  })

  deckCase('DECK-HIT-EP-02', mode + ' outside closes, never selects', 'R6 / UI-3 (' + mode + ', the owner 2026-12-11): a click beside a back tab (the empty band, which takes no pointer), above it or on the window background where no card\'s own tab or body is under the pointer closes the window (the pile line back, open not stored) and selects no card: reopened, the same card is in front with the same cards behind', async (t) => {
    const d = await opened(t, deckFrame(freeCards(n, 'FBTEST-NOSEL')), { width })
    await steady(d)
    const g = await geometry(d)
    const candidates = g.layers.flatMap((L) => outsidePoints(L, g.sheet).map((p) => ({ ...p, depth: L.depth })))
    candidates.push({ where: 'window background', x: g.sheet.left + GEOM.edge, y: g.sheet.top + GEOM.edge, depth: 0 })
    const empty = []
    for (const p of candidates) if (await ownerAt(d, p) === null) empty.push(p)
    t.diagnostic(empty.length + ' empty points')
    assert.ok(empty.length > 0, 'precondition: an empty point exists')
    const wrong = []
    for (const p of empty) {
      if (!(await d.state()).deck) { await d.openDeck(); await steady(d) }
      const before = await settled(d)
      await d.click(p.x, p.y)
      const closed = await until(d, (x) => x.deck === null)
      const where = { point: p.where, depth: p.depth, x: Math.round(p.x), y: Math.round(p.y) }
      if (closed.deck !== null) { wrong.push({ ...where, observed: 'stayed open, front ' + closed.deck.front?.key }); continue }
      if (closed.storage.open === '1' || closed.pile?.visible !== true) wrong.push({ ...where, observed: 'closed but open stored ' + closed.storage.open + ' / pile ' + show(closed.pile?.visible) })
      await d.openDeck()
      const again = await settled(d)
      if (show(order(again)) !== show(order(before))) wrong.push({ ...where, observed: 'reopened as ' + show(order(again)) + ', was ' + show(order(before)) })
    }
    assert.deepEqual(wrong, [], 'a click outside every card must close the window and select nothing')
  })
}

for (const [mode, width, n, depths] of [['paired', GEOM.wide, 5, [1, 2, 3, 4]], ['single', GEOM.singleColumn, 4, [1, 3]]]) {
  for (const depth of depths) {
    deckCase('DECK-HIT-ST-02', mode + ' click depth ' + depth, 'R6 / UI-3 (' + mode + '): a click on the tab of the card at depth ' + depth + ' makes it the front and moves the ' + depth + ' card(s) in front of it to the back, in order; the window stays open', async (t) => {
      const cards = freeCards(n, 'FBTEST-ROT')
      const d = await opened(t, deckFrame(cards), { width })
      const all = cards.map((c) => entryKey(c))
      const before = await d.state()
      assert.deepEqual(order(before), all.slice(0, 1 + before.deck.backs.length), 'precondition: arrival order')
      const target = before.deck.backs.find((b) => b.depth === depth)
      const p = await tabSpot(d, target.key)
      assert.ok(p, 'precondition: its tab is reachable')
      await d.click(p.x, p.y)
      const s = await settled(d)
      const rotated = [...all.slice(depth), ...all.slice(0, depth)]
      assert.equal(s.deck.front.key, target.key)
      assert.equal(s.storage.open, '1', 'a back tab\'s click does not close the window')
      assert.deepEqual(order(s), rotated.slice(0, 1 + s.deck.backs.length), 'the cards in front went to the back in order')
    })
  }
}

deckCase('DECK-HIT-ST-03', 'tab to body keeps the lift', 'R6: from a back card\'s tab to a point of its own body (found by elementFromPoint) the card stays lifted', async (t) => {
  const d = await opened(t, deckFrame(freeCards(5, 'FBTEST-BODY')), { width: GEOM.wide })
  const g = await geometry(d)
  let checked = 0
  for (const L of g.layers) {
    const p = await tabSpot(d, L.key)
    if (!p) continue
    await away(d)
    await d.move(p.x, p.y)
    await sleep(GEOM.liftSettleMs)
    // The lifted card's body: scan its box for a point whose top element is its own body.
    const now = (await geometry(d)).layers.find((x) => x.key === L.key)
    const spot = await d.run('(' + BODY_SPOT + ')(' + JSON.stringify(L.key) + ',' + JSON.stringify(now.body) + ')')
    if (!spot) { t.diagnostic('depth ' + L.depth + ': no visible body point'); continue }
    checked += 1
    await d.move(spot.x, spot.y)
    await sleep(GEOM.liftSettleMs)
    const up = (await lifts(d))[L.key]
    assert.equal(lifted(up), true, 'depth ' + L.depth + ' dropped when the pointer moved from its tab to its body')
  }
  assert.ok(checked > 0, 'precondition: a back card shows part of its body')
})


// ============================================================================ R1 no answer field on the card
/** EP of the card kinds: [row, make, whether Skip shows (only on a card that does not require an answer)]. */
const FIELDLESS = Object.freeze([
  ['a free-text question', () => qCard([free('q', 'FBTEST-R1 notes?')]), true],
  ['a single-choice question', () => qCard([single('q', 'FBTEST-R1 which?', ['North', 'South'])]), true],
  ['a multi-choice question', () => qCard([multi('q', 'FBTEST-R1 checks?', ['Lint', 'Docs'])]), true],
  ['an approval card', () => qCard([single('q', 'FBTEST-R1 deploy?', ['Hold', { label: 'Deploy', approve: true }])]), true],
  ['a task review (requiresAnswer)', () => reviewCard('fbtest-r1-review', 'FBTEST-R1 review'), false],
])
for (const lang of ['en', 'zh']) {
  for (const [row, make, skip] of FIELDLESS) {
    deckCase('DECK-FIELD-EP-01', row + ' ' + lang, 'R1 (' + lang + '): ' + row + ' in front → the card shows its question and options' + (skip ? ' and Skip' : ', no Skip') + ', and no text field, no send arrow, no second input; the hooks data-fishball-deck-composer / -send appear nowhere in the deck; DSH\'s composer stays editable, its send button enabled', async (t) => {
      const card = make()
      const d = await opened(t, deckFrame([card, qCard([free('q', 'FBTEST-R1 other?')])]), { lang })
      const s = await d.state()
      assert.equal(s.deck.front.key, entryKey(card), 'precondition: the card in front')
      assert.equal(s.deck.front.question, card.questions[0].question)
      assert.deepEqual(s.deck.front.options.map((o) => o.label), (card.questions[0].options ?? []).map((o) => o.label))
      assert.equal(s.deck.front.skip !== null, skip, 'Skip ' + (skip ? 'shows' : 'is absent') + ': ' + show(s.deck.front.skip))
      assert.equal(s.deck.front.fields, 0, 'no text field on the card')
      assert.equal(s.deck.fields, 0, 'no text field anywhere in the deck')
      assert.equal(s.deck.removedHooks, 0, 'no data-fishball-deck-composer / data-fishball-deck-send')
      assert.deepEqual(s.dshComposer, { editable: true, sendDisabled: false, inert: false }, 'DSH\'s composer is never disabled or blocked')
    })
  }
}

// ============================================================================ R2 a send from DSH's composer while a card is expanded
// The fixture: two free-text cards, the first expanded, DSH's draft DRAFT.words. A send captured → exactly one POST of
// the expanded question's answer, DSH's own handler never sees the gesture, the keydown is default-prevented. Not a
// send (or not intercepted) → DSH's handler sees it and nothing is posted.
const DRAFT = Object.freeze({ words: 'FBTEST the answer words' })
/** The two-card deck of the send rows, the first card expanded, DSH's draft DRAFT.words (or 'draft'). */
async function expandedWith(t, { draft = DRAFT.words, ...options } = {}) {
  const cards = freeCards(2, 'FBTEST-SEND')
  const d = await opened(t, deckFrame(cards), options)
  await d.setDraft(draft)
  return { d, cards, card: cards[0], q: cards[0].questions[0] }
}
/** The captured send's oracle: one POST of the expanded question's custom text; DSH saw no gesture; the card left; the draft cleared through setDraft(''). */
async function assertCaptured({ d, card, q }, note, kind = 'key') {
  await assertPosts(d, [answerBody(card, q, [], DRAFT.words)], note)
  assert.equal(await dshSaw(d, kind), 0, note + ': DSH\'s own handler saw the send')
  const s = await until(d, (x) => x.deck?.front?.key !== entryKey(card))
  assert.notEqual(s.deck?.front?.key, entryKey(card), note + ': the answered card left the deck')
  assert.deepEqual(await d.setDrafts(), [''], note + ': DSH\'s draft cleared with setDraft(\'\')')
  assert.equal((await d.input()).draft, '', note)
}
/** The not-intercepted oracle: DSH's handler saw the gesture; nothing posted; the card and DSH's draft untouched. */
async function assertNotIntercepted({ d, card }, note, kind = 'key', draft = DRAFT.words) {
  assert.equal(await dshSaw(d, kind), 1, note + ': DSH\'s own handler saw it: ' + show(await d.dsh()))
  await assertNoPost(d, note)
  const s = await d.state()
  if (s.deck) assert.equal(s.deck.front.key, entryKey(card), note + ': the card stays')
  assert.equal((await d.input()).draft, draft, note + ': DSH\'s draft untouched')
  assert.deepEqual(await d.setDrafts(), [], note + ': no draft written')
}

/** DT of the keydown on DSH's editor: [row, KeyboardEventInit, outcome: send | none | swallowed, set-up]. */
const GESTURES = Object.freeze([
  ['plain Enter', {}, 'send'],
  ['Ctrl+Enter', { ctrlKey: true }, 'send'],
  ['Cmd+Enter', { metaKey: true }, 'send'],
  ['Shift+Enter (newline)', { shiftKey: true }, 'none'],
  ['Alt+Enter', { altKey: true }, 'none'],
  ['AltGraph+Enter', { modifierAltGraph: true }, 'none'],
  ['Ctrl+Cmd+Enter', { ctrlKey: true, metaKey: true }, 'none'],
  ['Shift+Ctrl+Enter', { shiftKey: true, ctrlKey: true }, 'none'],
  ['Shift+Cmd+Enter', { shiftKey: true, metaKey: true }, 'none'],
  ['Enter while composing (isComposing)', { isComposing: true }, 'none'],
  ['Enter with keyCode 229', { keyCode: 229 }, 'none'],
  ['Enter while the editor carries data-composer-composing', {}, 'none', (d) => d.setComposing(true)],
  ['Enter while DSH\'s candidate menu has a highlighted row', {}, 'none', (d) => d.setCandidates({ highlighted: true })],
  ['Enter while DSH\'s candidate menu shows no highlighted row', {}, 'send', (d) => d.setCandidates({ highlighted: false })],
  ['Enter with the + launcher expanded (aria-expanded true, no candidate menu)', {}, 'send', (d) => d.setMenu(true)],
  ['a held (repeated) Enter', { repeat: true }, 'swallowed'],
])
for (const [row, init, outcome, setUp] of GESTURES) {
  deckCase('DECK-SEND-DT-01', row, 'R2: a card expanded, DSH\'s draft non-blank; ' + row + ' on DSH\'s editor → ' + { send: 'a send: captured as the answer (one POST), default-prevented, DSH\'s handler never sees it', none: 'not a send: DSH\'s handler sees it, nothing posted, the card and draft stay', swallowed: 'swallowed: default-prevented, DSH\'s handler never sees it, nothing posted' }[outcome], async (t) => {
    const x = await expandedWith(t)
    if (setUp) await setUp(x.d)
    const prevented = await x.d.keydown(init)
    if (outcome === 'send') {
      assert.equal(prevented, true, 'default-prevented')
      await assertCaptured(x, row)
    } else if (outcome === 'none') {
      await assertNotIntercepted(x, row)
    } else {
      assert.equal(prevented, true, 'default-prevented')
      assert.equal(await dshSaw(x.d, 'key'), 0, 'DSH\'s handler saw a held Enter')
      await assertNoPost(x.d, row)
      assert.equal((await x.d.input()).draft, DRAFT.words)
    }
  })
}
/** Trusted keyboard rows (DevTools input): [row, modifiers, sends]. */
for (const [row, modifiers, sends] of [['Enter', [], true], ['Ctrl+Enter', ['control'], true], ['Cmd+Enter', ['meta'], true], ['Shift+Enter', ['shift'], false], ['Alt+Enter', ['alt'], false]]) {
  deckCase('DECK-SEND-DT-01', 'trusted ' + row, 'R2: a trusted ' + row + ' in DSH\'s editor with a card expanded → ' + (sends ? 'captured (one POST, DSH never sees it)' : 'not a send (DSH sees it, nothing posted)'), async (t) => {
    const x = await expandedWith(t)
    await x.d.enter(modifiers)
    if (sends) await assertCaptured(x, row)
    else await assertNotIntercepted(x, row)
  })
}

/** R2 phases: interception acts only while DSH's InputState.phase is 'plain' or 'claimed'. */
for (const phase of Object.values(DECK_LIVE.phase)) {
  const intercepts = phase === DECK_LIVE.phase.plain || phase === DECK_LIVE.phase.claimed
  deckCase('DECK-SEND-DT-02', 'phase ' + phase, 'R2: a card expanded, DSH\'s phase "' + phase + '", plain Enter → ' + (intercepts ? 'captured as the answer' : 'not intercepted (DSH\'s handler sees it, nothing posted)'), async (t) => {
    const x = await expandedWith(t)
    await x.d.setPhase(phase)
    await x.d.keydown()
    if (intercepts) await assertPosts(x.d, [answerBody(x.card, x.q, [], DRAFT.words)], phase)
    else await assertNotIntercepted(x, phase)
    if (intercepts) assert.equal(await dshSaw(x.d, 'key'), 0)
  })
}

/** BVA of DSH keymap's composition window: an Enter 'delayMs' after a compositionend on the composer card (within 10 ms: not a send). */
const COMPOSITION = Object.freeze({ windowMs: 10, rows: Object.freeze([['at once', 0, false], ['5 ms later', 5, false], ['40 ms later', 40, true]]) })
for (const [row, delayMs, sends] of COMPOSITION.rows) {
  deckCase('DECK-SEND-BVA-02', row, 'R2 (IME, DSH keymap\'s Safari window): an Enter ' + row + ' after a compositionend on the composer card → ' + (sends ? 'past the ' + COMPOSITION.windowMs + ' ms window: a send, captured' : 'within ' + COMPOSITION.windowMs + ' ms: not a send (DSH\'s handler sees it, nothing posted)'), async (t) => {
    const x = await expandedWith(t)
    const prevented = await x.d.enterAfterComposition(delayMs)
    if (!sends) { await assertNotIntercepted(x, row); return }
    assert.equal(prevented, true, 'default-prevented')
    await assertCaptured(x, row)
  })
}

/** DT of a locked composer: DSH's editor aria-disabled="true", or its send button disabled → nothing intercepted. */
deckCase('DECK-SEND-DT-05', 'locked editor', 'R2: a card expanded, DSH\'s editor aria-disabled="true" (DSH locked it) → a plain Enter and a click on the send button stay DSH\'s: its handlers see both, nothing posted', async (t) => {
  const x = await expandedWith(t)
  await x.d.setLocked(true)
  await x.d.keydown()
  await x.d.clickSend()
  assert.equal(await dshSaw(x.d, 'click'), 1, 'DSH\'s click handler ran')
  await assertNotIntercepted(x, 'locked editor')
})
deckCase('DECK-SEND-DT-05', 'disabled send button', 'R2: a card expanded, DSH\'s send button disabled → a click on it is never intercepted: nothing posted, the card stays', async (t) => {
  const x = await expandedWith(t)
  await x.d.setSendDisabled(true)
  await x.d.clickSend()
  await assertNoPost(x.d, 'disabled send button')
  assert.equal((await x.d.state()).deck.front.key, entryKey(x.card))
  assert.deepEqual(await x.d.setDrafts(), [])
})

/** DT of a click on DSH's send button: [row, draft, attachments, outcome]. */
const CLICKS = Object.freeze([
  ['a non-blank draft', DRAFT.words, [], 'send'],
  ['a blank draft with an attachment', '', ['fbtest-attachment-1'], 'swallowed'],
  ['an empty draft, no attachment (DSH\'s Stop / Continue)', '', [], 'none'],
  ['a whitespace draft, no attachment', '   ', [], 'none'],
])
for (const [row, draft, attachments, outcome] of CLICKS) {
  deckCase('DECK-SEND-DT-03', row, 'R2: a card expanded; a click on DSH\'s send button with ' + row + ' → ' + { send: 'a send: captured (one POST), DSH\'s click handler never runs', swallowed: 'a send with nothing to answer: swallowed (nothing posted, DSH\'s handler never runs)', none: 'not intercepted: DSH\'s click handler runs, nothing posted' }[outcome], async (t) => {
    const x = await expandedWith(t, { draft })
    if (attachments.length) await x.d.setAttachments(attachments)
    await x.d.clickSend()
    if (outcome === 'send') await assertCaptured(x, row, 'click')
    else if (outcome === 'none') await assertNotIntercepted(x, row, 'click', draft)
    else {
      assert.equal(await dshSaw(x.d, 'click'), 0, 'DSH\'s handler ran')
      await assertNoPost(x.d, row)
    }
  })
}

/**
 * DT of R2's condition "a card expanded" (window open × answerable front × the manager's own session × a live frame ×
 * the deck's own conversation's composer): only all together intercept. Each row: the set-up after the deck opened,
 * then DSH's draft made non-blank and a plain Enter (in the other conversation's editor for the last row). The draft is
 * typed after the set-up: since the rework (2026-12-12, R3) walking to the row through another question card swaps
 * the composer's draft to that card's.
 */
/** What a plain Enter does: answers the expanded question; DSH's own; swallowed (R3-H2: stale with a card still expanded). */
const ENTER = Object.freeze({ answers: 'answers', dsh: 'dsh', swallowed: 'swallowed' })
const ENTER_DOES = Object.freeze({
  [ENTER.answers]: 'is captured as the expanded question\'s answer',
  [ENTER.dsh]: 'behaves exactly as normal: DSH\'s handler sees it, nothing posted, no card affected',
  [ENTER.swallowed]: 'is swallowed (R3-H2, fix round 3: the stream stale while the card is still expanded in the open window): no POST, DSH\'s handler never sees it, the draft untouched',
})
const EXPANDED = Object.freeze([
  ['all hold (control)', async () => {}, ENTER.answers],
  ['the window closed by a click outside', (d) => closeDeck(d), ENTER.dsh],
  ['a contributed (non-answerable) row in front', async (d) => {
    let s = await d.state()
    for (let i = 0; i < 4 && !s.deck?.front?.rows.length; i++) s = await stepNext(d)
    assert.equal(s.deck?.front?.rows.length, 1, 'precondition: the row is in front: ' + show(s.deck?.front))
  }, ENTER.dsh],
  ['another session', (d) => d.switchSession(OTHER), ENTER.dsh],
  ['a stale stream (no live frame)', (d) => d.fail(false), ENTER.swallowed],
  ['a closed stream (no live frame)', (d) => d.fail(true), ENTER.swallowed],
  ['the other conversation\'s composer', async () => {}, ENTER.dsh, true],
])
for (const [row, setUp, outcome, other = false] of EXPANDED) {
  deckCase('DECK-SEND-DT-04', row, 'R2: ' + row + ' → a plain Enter ' + ENTER_DOES[outcome], async (t) => {
    const cards = freeCards(2, 'FBTEST-COND')
    const frame = deckFrame(cards, [contributedRow('fbtest-cond-row', 'FBTEST-COND row')])
    const d = await opened(t, frame, { rowSlot: true, otherComposer: true, width: GEOM.wide })
    await setUp(d)
    await d.setDraft(DRAFT.words)
    const written = (await d.setDrafts()).length
    await d.enter([], other)
    if (outcome === ENTER.answers) {
      await assertPosts(d, [answerBody(cards[0], cards[0].questions[0], [], DRAFT.words)], row)
      assert.equal(await dshSaw(d, 'key'), 0, 'DSH saw a captured send')
      return
    }
    assert.equal(await dshSaw(d, 'key', other), outcome === ENTER.dsh ? 1 : 0, outcome === ENTER.dsh ? 'DSH\'s handler saw it' : 'DSH\'s handler saw a swallowed send')
    await assertNoPost(d, row)
    assert.equal((await d.input()).draft, DRAFT.words, 'DSH\'s draft untouched')
    assert.deepEqual((await d.setDrafts()).slice(written), [], 'no draft written by the Enter')
  })
}
deckCase('DECK-SEND-ST-04', 'never opened', 'R2: the pile closed (never opened) → a plain Enter and a click on DSH\'s send button behave as normal (DSH\'s handlers run, nothing posted)', async (t) => {
  const d = await live.open(t)
  await d.deliver(deckFrame(freeCards(2, 'FBTEST-CLOSED')))
  await d.setDraft(DRAFT.words)
  await d.enter()
  await d.clickSend()
  assert.equal(await dshSaw(d, 'key'), 1)
  assert.equal(await dshSaw(d, 'click'), 1)
  await assertNoPost(d, 'closed')
})

// ------------------------------------------------------------------ R2 what a captured send does (ST)
deckCase('DECK-SEND-ST-01', 'accepted', 'R2: three cards, the first expanded; a slash-command line "/goal x" sent with Enter → it is the answer (one POST {cards: [{cardId, answers: [{id, selected: [], custom: "/goal x"}]}]} to the page-relative api/fishball/asks/answer), not a command and not a message (DSH\'s handler never sees it); on 200 {ok: true}: setDraft(\'\'), the card leaves (two cards left), the next card in front, no sent note in the open window (no head row); no answered mark', async (t) => {
  const cards = freeCards(3, 'FBTEST-OK')
  const [c0, c1] = cards
  const d = await opened(t, deckFrame(cards))
  await d.setDraft('/goal x')
  const s = await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(c0, c0.questions[0], [], '/goal x')], 'the command line is the answer')
  assert.equal(await dshSaw(d, 'key'), 0, 'not delivered as a message or command')
  assert.equal(await d.submits(), 0, 'DSH\'s submit() never called')
  assert.deepEqual(await d.setDrafts(), [''])
  assert.equal(s.deck.front.key, entryKey(c1), 'the next card in front')
  assert.equal(entries(s), 2, 'the answered card left')
  assert.equal(order(s).includes(entryKey(c0)), false)
  assertNoAnsweredMarks(s, 'after the answer')
  assert.deepEqual(s.sent, [], 'no sent note in the open window')
})

/**
 * EP of the route's refusals (R2/R5): [row, reply, the refusal line (en) or null when only its presence is given,
 * uncertain: core may have stored it (no answer, a 5xx), so it is sent again by the deck's Retry with the identical body].
 */
const REFUSALS = Object.freeze([
  ['409, an unknown code', { status: 409, json: { ok: false, code: 'FBTEST_CODE' } }, WORDS.refusedCode.en('FBTEST_CODE'), false],
  ['200 ok:false', { status: 200, json: { ok: false } }, null, false],
  ['409 expired', { status: 409, json: { ok: false, code: 'expired' } }, null, false],
  ['500', { status: 500, json: { error: 'fbtest' } }, null, true],
  ['no answer (status 0)', { network: true }, null, true],
])
/**
 * The optimistic leave (after review, the lead 2026-12-11): the route holds the answer; Enter → the card leaves at once
 * while the post is in flight (no sent note in the open window: no head row, the owner 2026-12-13); then the route answers 'reply'. Answers the state once the card is
 * back with its refusal line.
 */
async function refusedAfterLeave(x, reply) {
  await x.d.reply({ hold: true, ...reply })
  await x.d.enter()
  const gone = await until(x.d, (y) => y.deck?.front?.key !== entryKey(x.card))
  assert.notEqual(gone.deck?.front?.key, entryKey(x.card), 'the card leaves as soon as the post starts')
  assert.deepEqual(gone.sent, [], 'no sent note in the open window while the post is in flight')
  await x.d.release()
  return until(x.d, (y) => y.deck?.front?.key === entryKey(x.card) && (y.deck?.front?.refused ?? []).length > 0)
}
for (const [row, reply, line, uncertain] of REFUSALS) {
  deckCase('DECK-SEND-ST-02', row, 'R2/R5: the card leaves as the post starts (no sent note in the open window); the route refuses (' + row + ') → the card comes back as the expanded front with the refusal' + (line ? ' "' + line + '"' : '') + ' on its face, still no sent note, nothing cleared (no setDraft, the draft kept), nothing reaches DSH; sent again' + (uncertain ? ' (by the offered Retry)' : '') + ' after the route accepts → the same body again, the card leaves and the line is gone', async (t) => {
    const x = await expandedWith(t)
    const s = await refusedAfterLeave(x, reply)
    const body = answerBody(x.card, x.q, [], DRAFT.words)
    await assertPosts(x.d, [body], row)
    assert.equal(s.deck.front.key, entryKey(x.card), 'the card is the expanded front again')
    assert.equal(s.deck.front.refused.length, 1, 'one refusal line: ' + show(s.deck.front.refused))
    if (line) assert.equal(s.deck.front.refused[0], line)
    else assert.ok(s.deck.front.refused[0].length > 0, 'a refusal sentence')
    assert.deepEqual(s.sent, [], 'no sent note in the open window')
    assert.equal((await x.d.input()).draft, DRAFT.words, 'DSH\'s draft kept')
    assert.deepEqual(await x.d.setDrafts(), [], 'nothing cleared')
    assert.equal(await dshSaw(x.d, 'key'), 0, 'not delivered as a message')
    await x.d.reply({ status: 200, json: { ok: true } })
    const after_ = await sendAgain(x.d, uncertain)
    await assertPosts(x.d, [body, body], 'resent')
    assert.notEqual(after_.deck?.front?.key, entryKey(x.card), 'the card left')
    assert.deepEqual(await x.d.setDrafts(), [''])
  })
}
deckCase('DECK-SEND-ST-02', 'the page language at render time', 'R5: an unknown refusal code on an en page reads "' + WORDS.refusedCode.en('FBTEST_CODE') + '"; the page switched to zh → the same refusal reads "' + WORDS.refusedCode.zh('FBTEST_CODE') + '"', async (t) => {
  const x = await expandedWith(t)
  await refusedAfterLeave(x, { status: 409, json: { ok: false, code: 'FBTEST_CODE' } })
  await x.d.setLang('zh')
  const s = await until(x.d, (y) => show(y.deck?.front?.refused) === show([WORDS.refusedCode.zh('FBTEST_CODE')]))
  assert.deepEqual(s.deck.front.refused, [WORDS.refusedCode.zh('FBTEST_CODE')])
})
deckCase('DECK-SEND-ST-02', 'zh, an unknown code', 'R5 (zh): an unknown refusal code is shown as-is after the sentence: "' + WORDS.refusedCode.zh('FBTEST_CODE') + '"', async (t) => {
  const x = await expandedWith(t, { lang: 'zh' })
  const s = await refusedAfterLeave(x, { status: 409, json: { ok: false, code: 'FBTEST_CODE' } })
  assert.deepEqual(s.deck.front.refused, [WORDS.refusedCode.zh('FBTEST_CODE')])
})
deckCase('DECK-SEND-ST-06', 'refusal over an older reason', 'R5: a card given back earlier with a reason (returnedAnswers) shows that reason; this page\'s post of it is refused → the card shows the refusal, not the older reason', async (t) => {
  const [card, other] = freeCards(2, 'FBTEST-PREC')
  const q = card.questions[0]
  const given = { ...card, returnedAnswers: [{ id: q.id, selected: [], custom: 'FBTEST given back', returnedAt: card.askedAt + 1, reason: 'FBTEST the older reason' }] }
  const d = await opened(t, deckFrame([given, other]))
  assert.deepEqual((await d.state()).deck.front.refused, ['FBTEST the older reason'], 'precondition: the older reason shows')
  await d.setDraft(DRAFT.words)
  const s = await refusedAfterLeave({ d, card }, { status: 409, json: { ok: false, code: 'FBTEST_CODE' } })
  assert.deepEqual(s.deck.front.refused, [WORDS.refusedCode.en('FBTEST_CODE')], 'the refusal takes precedence')
})

deckCase('DECK-SEND-ST-03', 'in flight', 'R2: the route holds the answer → the card leaves as the post starts; while the post is in flight a further Enter and a click on DSH\'s send button are swallowed (no second POST, DSH never sees them); released (200) → the card stays gone and DSH\'s draft is cleared', async (t) => {
  const x = await expandedWith(t)
  await x.d.reply({ hold: true, status: 200, json: { ok: true } })
  await x.d.enter()
  const gone = await until(x.d, (y) => y.deck?.front?.key !== entryKey(x.card))
  assert.notEqual(gone.deck?.front?.key, entryKey(x.card), 'the card left as the post started')
  await untilValue(() => x.d.posts(), (p) => p.length === 1)
  await x.d.enter()
  await x.d.clickSend()
  await sleep(QUIET_MS)
  assert.equal((await bodiesOf(x.d)).length, 1, 'one POST while in flight')
  assert.equal(await dshSaw(x.d, 'key') + await dshSaw(x.d, 'click'), 0, 'DSH saw a send while one was in flight')
  await x.d.release()
  assert.deepEqual(await untilValue(() => x.d.setDrafts(), (v) => v.length > 0), [''], 'cleared on the 200')
  const s = await x.d.state()
  assert.equal(order(s).includes(entryKey(x.card)), false, 'the card stays gone')
  assert.equal((await bodiesOf(x.d)).length, 1)
})

for (const [row, draft] of [['empty', ''], ['spaces', '   '], ['blank lines and tabs', '\n\t \n']]) {
  deckCase('DECK-SEND-BVA-01', row, 'R2: a card expanded, DSH\'s draft ' + row + ' → Enter is swallowed: nothing posted, DSH\'s handler never sees it, the card stays', async (t) => {
    const x = await expandedWith(t, { draft })
    await x.d.keydown()
    assert.equal(await dshSaw(x.d, 'key'), 0, 'DSH saw it')
    await assertNoPost(x.d, row)
    assert.equal((await x.d.state()).deck.front.key, entryKey(x.card))
  })
}

/** R2 maxLength (BVA on code points of the trimmed draft; review cards carry 500). */
const LIMIT = Object.freeze({ max: 500, plain: 'x', astral: '\u{1F600}', pad: '  ' })
const LENGTHS = Object.freeze([
  ['499', LIMIT.plain.repeat(LIMIT.max - 1), true],
  ['500', LIMIT.plain.repeat(LIMIT.max), true],
  ['501', LIMIT.plain.repeat(LIMIT.max + 1), false],
  ['500 astral (1000 UTF-16 units)', LIMIT.astral.repeat(LIMIT.max), true],
  ['501 astral', LIMIT.astral.repeat(LIMIT.max + 1), false],
  ['500 padded with blanks (trimmed)', LIMIT.pad + LIMIT.plain.repeat(LIMIT.max) + LIMIT.pad, true],
])
for (const [row, text, ok] of LENGTHS) {
  deckCase('DECK-LONG-BVA-01', row, 'R2: maxLength ' + LIMIT.max + ', a draft of ' + row + ' code points sent → ' + (ok ? 'posted (trimmed), no length hint' : 'held: the hint "' + WORDS.tooLong.en(LIMIT.max) + '", nothing posted, nothing reaches DSH, the text kept'), async (t) => {
    const cards = [qCard([free('q', 'FBTEST-L bounded?', { maxLength: LIMIT.max })]), qCard([free('q', 'FBTEST-L other?')])]
    const d = await opened(t, deckFrame(cards))
    await d.setDraft(text)
    await d.enter()
    assert.equal(await dshSaw(d, 'key'), 0, 'DSH saw it')
    if (ok) {
      await assertPosts(d, [answerBody(cards[0], cards[0].questions[0], [], text.trim())], row)
      return
    }
    const s = await until(d, (x) => (x.deck?.front?.tooLong ?? []).length > 0)
    assert.deepEqual(s.deck.front.tooLong, [WORDS.tooLong.en(LIMIT.max)])
    await assertNoPost(d, row)
    assert.equal((await d.input()).draft, text, 'the text kept')
    assert.equal(s.deck.front.key, entryKey(cards[0]))
  })
}
deckCase('DECK-LONG-ST-01', 'cut back, zh, review', 'R2 (zh): a task review (maxLength 500): 501 characters sent → "' + WORDS.tooLong.zh(LIMIT.max) + '", nothing posted; cut to 500 and sent → posted; a question without maxLength takes 600 characters', async (t) => {
  const review = reviewCard('fbtest-long-review', 'FBTEST-L review', { question: REVIEW.question.final })
  review.questions[0].maxLength = LIMIT.max
  const plain = qCard([free('q', 'FBTEST-L unbounded?')])
  const d = await opened(t, deckFrame([review, plain]), { lang: 'zh' })
  // v2 (2026-12-15): the review requires a choice; Send back (退回) selected, its reason typed. The owner's second ruling
  // (the same day): Send back puts no mark in the draft, so the reason is the draft alone.
  await pick(d, [REVIEW.option.sendBack])
  await until(d, (x) => pickedLabels(x).includes(REVIEW.option.sendBack))
  await d.setDraft('退'.repeat(LIMIT.max + 1))
  await d.enter()
  const s = await until(d, (x) => (x.deck?.front?.tooLong ?? []).length > 0)
  assert.deepEqual(s.deck.front.tooLong, [WORDS.tooLong.zh(LIMIT.max)])
  await assertNoPost(d, '501')
  await d.setDraft('退'.repeat(LIMIT.max))
  await confirmBy(d, () => d.enter())
  const long = LIMIT.plain.repeat(600)
  await d.setDraft(long)
  await d.enter()
  await assertPosts(d, [answerBody(review, review.questions[0], [REVIEW.option.sendBack], '退'.repeat(LIMIT.max)), answerBody(plain, plain.questions[0], [], long)])
})

// ------------------------------------------------------------------ R2 the draft's text → the wire answer (DT)
/**
 * [row, question, draft, selected, custom]: single — the trimmed text equal to a trimmed label selects that label as
 * given, else custom; multi — the text read as a ", " list against the known labels (a label may hold ", "), labels
 * selected as given, free items joined by ", " as custom. 'anyOrder': only the selected set is asserted (the order of
 * labels listed out of option order is not given).
 */
const WIRE = Object.freeze([
  // v2 (the owner, 2026-12-15): on a single-choice question typed text is the note, never a pick (only a click selects).
  ['single, a label', single('q', 'FBTEST-WI branch?', ['Preview', 'Stable']), 'Stable', [], 'Stable'],
  ['single, a label padded', single('q', 'FBTEST-WI padded?', ['Preview', 'Stable']), '  Stable  ', [], 'Stable'],
  ['single, another case', single('q', 'FBTEST-WI case?', ['Preview', 'Stable']), 'stable', [], 'stable'],
  ['single, a label plus words', single('q', 'FBTEST-WI words?', ['Preview', 'Stable']), 'Stable please', [], 'Stable please'],
  ['single, two labels', single('q', 'FBTEST-WI two?', ['Preview', 'Stable']), 'Preview, Stable', [], 'Preview, Stable'],
  ['single, a spaced label typed', single('q', 'FBTEST-WI spaced?', [' Red', 'Blue ']), 'Red', [], 'Red'],
  ['single, a comma label typed', single('q', 'FBTEST-WI proceed?', ['Yes, proceed', 'No']), 'Yes, proceed', [], 'Yes, proceed'],
  ['single, two lines', single('q', 'FBTEST-WI lines?', ['Preview', 'Stable']), 'FBTEST one\nFBTEST two', [], 'FBTEST one\nFBTEST two'],
  ['free, padded text', free('q', 'FBTEST-WI free?'), '   FBTEST padded   ', [], 'FBTEST padded'],
  ['multi, one label', multi('q', 'FBTEST-WI m1?', ['Lint', 'Smoke tests', 'Docs']), 'Lint', ['Lint']],
  ['multi, two labels', multi('q', 'FBTEST-WI m2?', ['Lint', 'Smoke tests', 'Docs']), 'Lint, Docs', ['Lint', 'Docs']],
  ['multi, labels out of option order', multi('q', 'FBTEST-WI m3?', ['Lint', 'Smoke tests', 'Docs']), 'Docs, Lint', ['Lint', 'Docs'], undefined, true],
  ['multi, a label and a note', multi('q', 'FBTEST-WI m4?', ['Lint', 'Smoke tests', 'Docs']), 'Lint, my note', ['Lint'], 'my note'],
  ['multi, a label and two free items', multi('q', 'FBTEST-WI m5?', ['Lint', 'Smoke tests', 'Docs']), 'Lint, a, b', ['Lint'], 'a, b'],
  ['multi, free text only', multi('q', 'FBTEST-WI m6?', ['Lint', 'Smoke tests', 'Docs']), 'my note', [], 'my note'],
  ['multi, labels holding ", "', multi('q', 'FBTEST-WI m7?', ['Yes, ship it', 'No', 'Later, maybe']), 'Yes, ship it, Later, maybe', ['Yes, ship it', 'Later, maybe']],
  ['multi, a comma label and a note', multi('q', 'FBTEST-WI m8?', ['Yes, ship it', 'No', 'Later, maybe']), 'Yes, ship it, call me first', ['Yes, ship it'], 'call me first'],
])
for (const [row, q, draft, selected, custom, anyOrder] of WIRE) {
  deckCase('DECK-WIRE-DT-01', row, 'R2: ' + row + ': the draft ' + show(draft) + ' sent → the posted answer {id, selected: ' + show(selected) + (custom === undefined ? '' : ', custom: ' + show(custom)) + '}', async (t) => {
    const card = qCard([q])
    const d = await opened(t, deckFrame([card, qCard([free('q', 'FBTEST-WI other?')])]))
    await answer(d, draft)
    const [body] = await untilValue(() => bodiesOf(d), (b) => b.length > 0)
    if (!anyOrder) { assert.deepEqual(body, answerBody(card, q, selected, custom)); return }
    const [{ answers: [got] }] = body.cards
    assert.deepEqual([...got.selected].sort(), [...selected].sort(), 'the selected labels')
    assert.deepEqual({ ...body, cards: [{ ...body.cards[0], answers: [{ ...got, selected }] }] }, answerBody(card, q, selected, custom))
  })
}
deckCase('DECK-WIRE-ST-01', 'one card, one question', 'R2/R5: a two-question card: the first question expanded and answered → exactly that question posted (one card, one answer); the second, now in front, answered → a second POST with only it', async (t) => {
  const card = qCard([free('a', 'FBTEST-ONE first?'), single('b', 'FBTEST-ONE second?', ['Yes', 'No'])])
  const d = await opened(t, deckFrame([card]))
  assert.equal(await frontKey(d), entryKey(card, card.questions[0]))
  await answer(d, 'FBTEST first answer')
  assert.equal(await frontKey(d), entryKey(card, card.questions[1]))
  // v2: the option is clicked (selected), then sent.
  await pick(d, ['Yes'])
  await until(d, (s) => pickedLabels(s).includes('Yes'))
  await sendDraft(d)
  await assertPosts(d, [answerBody(card, card.questions[0], [], 'FBTEST first answer'), answerBody(card, card.questions[1], ['Yes'])])
})


// ============================================================================ R4 options and DSH's draft
/** Test data: option labels (with ", " and prefixes for the list rows). */
const CHOICE = Object.freeze({
  labels: Object.freeze(['Lint', 'Smoke tests', 'Docs']),
  comma: Object.freeze(['Yes, ship it', 'No', 'Later, maybe']),
  typed: 'FBTEST notes',
})
const [LINT, SMOKE, DOCS] = CHOICE.labels
const [SHIP, NO, LATER] = CHOICE.comma
/** Of 'labels', those clicked an odd number of times in 'clicks', in option order (what multi-select toggles leave picked). */
const toggled = (labels, clicks) => labels.filter((l) => clicks.filter((c) => c === l).length % 2 === 1)
/** Every order of 'items' (small lists only). */
const orders = (items) => (items.length <= 1 ? [items] : items.flatMap((x, i) => orders([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [x, ...rest])))
/** Whether 'draft' is exactly the ", " list of 'labels' in some order (R4 does not give the order of a toggled-in label). */
const isListOf = (draft, labels) => orders(labels).some((o) => o.join(LIST_SEPARATOR) === draft)

/** DT: DSH's draft → the checked options (single, v2: typed text never checks one; multi: the list names it). */
const CHECKED = Object.freeze([
  ['single, empty', single, '', []],
  ['single, a label', single, SMOKE, []],
  ['single, a label plus words', single, SMOKE + ' please', []],
  ['single, two labels', single, LINT + LIST_SEPARATOR + DOCS, []],
  ['multi, empty', multi, '', []],
  ['multi, two labels', multi, LINT + LIST_SEPARATOR + DOCS, [LINT, DOCS]],
  ['multi, a label and a free item', multi, SMOKE + LIST_SEPARATOR + CHOICE.typed, [SMOKE]],
  ['multi, free text only', multi, CHOICE.typed, []],
])
for (const [row, make, draft, checked] of CHECKED) {
  deckCase('DECK-PICK-DT-01', row, 'R4: DSH\'s draft ' + show(draft) + ' → the checked options ' + show(checked) + ' (' + (make === single ? 'radio' : 'checkbox') + ' roles); no tooltip', async (t) => {
    const d = await opened(t, deckFrame([qCard([make('q', 'FBTEST-CHK ' + row + '?', CHOICE.labels)])]))
    await d.setDraft(draft)
    const s = await until(d, (x) => show(pickedLabels(x)) === show(checked))
    assert.deepEqual(s.deck.front.options.map((o) => o.role), CHOICE.labels.map(() => (make === single ? 'radio' : 'checkbox')))
    assert.deepEqual(pickedLabels(s), checked)
    assert.deepEqual(s.tooltips, [])
  })
}

/** ST of clicks over a blank or labels-only draft: each click writes at once through setDraft (no tooltip). */
deckCase('DECK-PICK-ST-01', 'single selects at once', 'R4 / v2 (the owner, 2026-12-15): single choice, DSH\'s draft blank: click Lint → Lint checked, the draft only the invisible mark (no label written, no whole-draft write); click Smoke tests → Smoke tests checked, still one mark; the draft replaced by spaces (the mark gone) → nothing checked; click Docs → Docs checked, the spaces kept plus one mark; no tooltip, nothing posted, setDraft never called by a pick', async (t) => {
  const d = await opened(t, deckFrame([qCard([single('q', 'FBTEST-P1 which?', CHOICE.labels)])]))
  await pick(d, [LINT])
  let s = await until(d, (x) => x.draft === WORDS.mark && show(pickedLabels(x)) === show([LINT]))
  assert.deepEqual([s.draft, pickedLabels(s)], [WORDS.mark, [LINT]])
  await pick(d, [SMOKE])
  s = await until(d, (x) => show(pickedLabels(x)) === show([SMOKE]))
  assert.deepEqual([s.draft, pickedLabels(s)], [WORDS.mark, [SMOKE]])
  await d.setDraft('   ')
  s = await until(d, (x) => pickedLabels(x).length === 0)
  assert.deepEqual(pickedLabels(s), [], 'the mark deleted: the selection cleared')
  await pick(d, [DOCS])
  s = await until(d, (x) => show(pickedLabels(x)) === show([DOCS]))
  assert.equal(s.draft.split(WORDS.mark).join(''), '   ', 'the typed text kept')
  assert.equal(s.draft.split(WORDS.mark).length - 1, 1, 'one mark')
  assert.deepEqual(await d.setDrafts(), [], 'a pick never rewrites the whole draft')
  assert.deepEqual(s.tooltips, [], 'no tooltip')
  await assertNoPost(d, 'picks')
})
const TOGGLES = Object.freeze([
  ['labels, on then off', CHOICE.labels, [LINT, DOCS, LINT, SMOKE, DOCS]],
  ['comma labels', CHOICE.comma, [SHIP, LATER, NO, SHIP]],
])
for (const [row, labels, clicks] of TOGGLES) {
  deckCase('DECK-PICK-ST-02', row, 'R4: multi choice, ' + show(labels) + ', clicks ' + show(clicks) + ' from a blank draft → after each click DSH\'s draft is the ", " list of exactly the options clicked an odd number of times, written by setDraft, and those are checked; no tooltip', async (t) => {
    const d = await opened(t, deckFrame([qCard([multi('q', 'FBTEST-P2 ' + row + '?', labels)])]))
    for (const [i, label] of clicks.entries()) {
      await pick(d, [label])
      const on = toggled(labels, clicks.slice(0, i + 1))
      const s = await until(d, (x) => isListOf(x.draft, on))
      assert.ok(isListOf(s.draft, on), 'after click ' + (i + 1) + ' (' + label + '): ' + show(s.draft) + ' lists ' + show(on))
      assert.deepEqual(pickedLabels(s), on, 'checked after click ' + (i + 1))
      assert.deepEqual(s.tooltips, [], 'no tooltip')
    }
    assert.equal((await d.setDrafts()).length, clicks.length, 'one setDraft per click')
  })
}

/** R4 (after review): picks are ignored while DSH's InputState.phase is not 'plain' or 'claimed'. */
for (const phase of Object.values(DECK_LIVE.phase)) {
  const writes = phase === DECK_LIVE.phase.plain || phase === DECK_LIVE.phase.claimed
  deckCase('DECK-PICK-DT-02', 'phase ' + phase, 'R4: DSH\'s phase "' + phase + '", a blank draft; a click on Lint → ' + (writes ? 'selected at once (v2: the mark in the draft, Lint checked)' : 'ignored: nothing written, no tooltip'), async (t) => {
    const d = await opened(t, deckFrame([qCard([single('q', 'FBTEST-PH which?', CHOICE.labels)])]))
    await d.setPhase(phase)
    await pick(d, [LINT])
    if (writes) { const s = await until(d, (x) => x.draft === WORDS.mark); assert.deepEqual([s.draft, pickedLabels(s)], [WORDS.mark, [LINT]]); return }
    await sleep(QUIET_MS)
    const s = await d.state()
    assert.deepEqual(await d.setDrafts(), [], 'a pick while ' + phase + ' wrote the draft')
    assert.deepEqual(s.tooltips, [], 'no tooltip')
    assert.equal(s.draft, '')
  })
}

// ------------------------------------------------------------------ R4 focus stays in DSH's composer
deckCase('DECK-FOCUS-ST-01', 'option and Skip keep the focus', 'R4/R2 (after review): the focus in DSH\'s editor; a click on an option writes it and the focus stays in the editor, so the next Enter there (no refocus) answers with it; then text in the draft and Skip confirmed (two clicks, the owner\'s confirmed decision) → skipped, the focus still in the editor; the skipped draft discarded and the next card has its own (empty) draft, so an Enter there now is swallowed (never the skipped card\'s text); text typed for it and the next Enter there (no refocus) answers it', async (t) => {
  const pickCard = qCard([single('q', 'FBTEST-FOCUS which?', CHOICE.labels)])
  const skipCard = qCard([free('q', 'FBTEST-FOCUS skip me?')])
  const last = qCard([free('q', 'FBTEST-FOCUS last?')])
  const d = await opened(t, deckFrame([pickCard, skipCard, last]))
  await d.focusEditor()
  await pick(d, [LINT])
  await until(d, (x) => x.draft === LINT)
  assert.equal(await d.focusInEditor(), true, 'the option click kept the focus in DSH\'s editor')
  await confirmBy(d, () => d.enterHere())
  await d.setDraft('FBTEST typed on')
  await confirmBy(d, () => skipWithText(d))
  assert.equal(await d.focusInEditor(), true, 'the Skip click kept the focus in DSH\'s editor')
  await assertDraft(d, '', 'the next card\'s own draft (none) in the composer')
  await d.enterHere()
  await sleep(QUIET_MS)
  assert.equal((await bodiesOf(d)).length, 2, 'the blank Enter after the Skip posted nothing: ' + show(await bodiesOf(d)))
  assert.equal(await frontKey(d), entryKey(last), 'the last card stays in front')
  assert.equal(await d.focusInEditor(), true, 'the focus still in DSH\'s editor')
  await d.setDraft('FBTEST for the last')
  await confirmBy(d, () => d.enterHere())
  await assertPosts(d, [answerBody(pickCard, pickCard.questions[0], [LINT]), answerBody(skipCard, skipCard.questions[0], []), answerBody(last, last.questions[0], [], 'FBTEST for the last')])
  assert.equal(await dshSaw(d, 'key'), 0, 'every Enter was a captured send or swallowed')
})

// ------------------------------------------------------------------ UI-6 an option click moves the focus into DSH's composer
// UI-6 (the owner, relayed by the lead 2026-12-11): after a click on an option of the expanded card — whether it wrote
// the pick into DSH's draft or only showed the overwrite tooltip — the keyboard focus moves into DSH's composer editor
// with the caret at the END of its text (one task after the click), so Enter then answers. Not while DSH's editor is
// locked (aria-disabled="true"), not for a pick ignored outside phases plain / claimed; Skip moves no focus; the move
// never closes the window (UI-3). Each row starts with the focus outside the editor.
/** Page-side: whether the focus is in DSH's editor, and whether the caret is collapsed at the end of its text. */
const CARET = String(function caret(selector) {
  const editor = document.querySelector(selector)
  const active = document.activeElement
  const inEditor = !!editor && !!active && (active === editor || editor.contains(active))
  const sel = getSelection()
  let offset = null
  if (inEditor && sel.rangeCount) {
    const r = sel.getRangeAt(0)
    if (editor.contains(r.endContainer)) { const pre = document.createRange(); pre.selectNodeContents(editor); pre.setEnd(r.endContainer, r.endOffset); offset = pre.toString().length }
  }
  return { inEditor, collapsed: sel.isCollapsed, offset, length: editor?.textContent.length ?? null, text: editor?.textContent ?? null, active: active?.tagName ?? null }
})
const caretOf = (d) => d.run('(' + CARET + ')(' + show(HOOK.dshInput) + ')')
const atEnd = (c) => c.inEditor && c.collapsed && c.offset === c.length
/** The focus leaves DSH's editor (nothing focused). */
const blurAll = (d) => d.run('(document.activeElement?.blur?.(), getSelection().removeAllRanges(), true)')
/** DT rows: [row, make, the draft before, the click, set-up, moves (the focus lands at the end), what the click writes (null: nothing)]. */
const FOCUS_ROWS = Object.freeze([
  // v2 (2026-12-15): a single-choice click selects and writes only the invisible mark ('mark': the draft plus it).
  ['single, blank draft, selected', single, '', LINT, null, true, 'mark'],
  ['multi, blank draft, written', multi, '', LINT, null, true, LINT],
  ['multi, a label in the draft, written', multi, DOCS, LINT, null, true, 'list'],
  ['single, typed text, selected (text kept)', single, CHOICE.typed, LINT, null, true, 'mark'],
  ['multi, typed text, tooltip only', multi, CHOICE.typed, LINT, null, true, null],
  ['single, blank draft, editor locked', single, '', LINT, (d) => d.setLocked(true), false, undefined],
  ['multi, typed text (tooltip), editor locked', multi, CHOICE.typed, LINT, (d) => d.setLocked(true), false, undefined],
  ['single, phase sending (pick ignored)', single, '', LINT, (d) => d.setPhase(DECK_LIVE.phase.sending), false, null],
  ['single, Skip clicked', single, '', null, null, false, null],
])
for (const [row, make, draft, click, setUp, moves, writes] of FOCUS_ROWS) {
  deckCase('DECK-FOCUS-DT-02', row, 'UI-6: the focus outside DSH\'s editor, DSH\'s draft ' + show(draft) + '; ' + (click ? 'a click on the option ' + click : 'a click on Skip') + ' (' + row + ') → ' + (moves ? 'the focus moves into DSH\'s editor with the caret collapsed at the end of its text' : 'the focus does not move into DSH\'s editor') + '; the window stays open', async (t) => {
    const cards = [qCard([make('q', 'FBTEST-UI6 ' + row + '?', CHOICE.labels)]), qCard([free('q', 'FBTEST-UI6 other?')])]
    const d = await opened(t, deckFrame(cards))
    await d.setDraft(draft)
    if (setUp) await setUp(d)
    await blurAll(d)
    assert.equal((await caretOf(d)).inEditor, false, 'precondition: the focus is outside the editor')
    await d.clickOn(click ? HOOK.option(click) : HOOK.skip)
    if (moves) {
      const c = await untilValue(() => caretOf(d), atEnd)
      assert.ok(atEnd(c), 'the focus in DSH\'s editor, the caret at the end: ' + show(c))
      if (writes === LINT) assert.equal(c.text, LINT, 'the pick is written')
      if (writes === 'list') assert.ok(isListOf(c.text, [LINT, DOCS]), 'the pick is written: ' + c.text)
      if (writes === null) assert.equal(c.text, draft, 'tooltip only: the draft unchanged')
      if (writes === 'mark') assert.equal(c.text, draft + WORDS.mark, 'selected: the typed text kept, the mark added')
    } else {
      await sleep(QUIET_MS)
      const c = await caretOf(d)
      assert.equal(c.inEditor, false, 'the focus moved into DSH\'s editor: ' + show(c))
    }
    const s = await d.state()
    assert.ok(s.deck, 'the window stays open')
    assert.equal(s.storage.open, '1')
  })
}
deckCase('DECK-FOCUS-ST-02', 'option → Enter answers', 'UI-6: the focus outside DSH\'s editor; a click on the option Lint (a blank draft) → the focus in the editor at the end of "Lint" → Enter there (no refocus) → one POST {selected: [Lint]}, DSH\'s handler never sees it, the next card in front; then typed text and a click on Docs (v2: selected, the text kept) → the focus at the end of the draft → Enter → Docs with the typed text as its note', async (t) => {
  const first = qCard([single('q', 'FBTEST-UI6 ST which?', CHOICE.labels)])
  const second = qCard([single('q', 'FBTEST-UI6 ST again?', CHOICE.labels)])
  const d = await opened(t, deckFrame([first, second, qCard([free('q', 'FBTEST-UI6 ST last?')])]))
  await blurAll(d)
  await pick(d, [LINT])
  assert.ok(atEnd(await untilValue(() => caretOf(d), atEnd)), 'the focus at the end of the pick')
  const s = await confirmBy(d, () => d.enterHere())
  assert.equal(s.deck.front.key, entryKey(second), 'the next card in front')
  await d.setDraft(CHOICE.typed)
  await blurAll(d)
  await pick(d, [DOCS])
  const c = await untilValue(() => caretOf(d), atEnd)
  assert.ok(atEnd(c) && c.text === CHOICE.typed + WORDS.mark, 'selected: the focus at the end of the draft (the typed text and the mark): ' + show(c))
  await confirmBy(d, () => d.enterHere())
  await assertPosts(d, [answerBody(first, first.questions[0], [LINT]), answerBody(second, second.questions[0], [DOCS], CHOICE.typed)])
  assert.equal(await dshSaw(d, 'key'), 0, 'every Enter was a captured send')
})

// ------------------------------------------------------------------ R4 the pick tooltip
/** The tooltip's own numbers: how long a row waits for it to fade out (ms); how close the fade durations must be (sampling jitter). */
const TOOLTIP = Object.freeze({ goneMs: 10000, fadeToleranceMs: 50, sampleMs: 8000, visible: 0.01 })
/** Visible tooltips now (opacity above zero). */
const shownTips = (s) => s.tooltips.filter((x) => x.opacity > TOOLTIP.visible)
/** Tooltips still drawn at all (any opacity above exactly zero): "gone" is none of these. */
const drawnTips = (s) => s.tooltips.filter((x) => x.opacity > 0)
/** The tooltip's offset from an option's box (where it sits relative to the option it is next to). */
const offsetFrom = (tip, option) => ({ dx: tip.box.x - option.box.x, dy: tip.box.y - option.box.y })
const optionOf = (s, label) => s.deck.front.options.find((o) => o.label === label)
const boxCentre = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })
/** The option whose box centre is nearest the tooltip's (the option the tooltip is next to). */
function nearestOption(s, tip) {
  const c = boxCentre(tip.box)
  const dist = (o) => Math.hypot(boxCentre(o.box).x - c.x, boxCentre(o.box).y - c.y)
  return [...s.deck.front.options].sort((a, b) => dist(a) - dist(b))[0]?.label
}
/**
 * Click 'label' and wait for the tooltip next to it. The first option's tooltip is next to it when that option is the
 * nearest; 'reference' (a state with the tooltip shown next to another option) instead asks the tooltip to sit at
 * the same offset from 'label' as it sat from that option (a tooltip above an option may lie nearer the one above).
 */
async function clickForTooltip(d, label, note, reference) {
  const at = (x) => {
    const tip = shownTips(x)[0]
    if (!tip || shownTips(x).length !== 1) return false
    if (!reference) return nearestOption(x, tip) === label
    const want = offsetFrom(shownTips(reference.state)[0], optionOf(reference.state, reference.label))
    const got = offsetFrom(tip, optionOf(x, label))
    return Math.abs(got.dx - want.dx) <= GEOM.epsilon && Math.abs(got.dy - want.dy) <= GEOM.epsilon
  }
  await pick(d, [label])
  const s = await until(d, (x) => at(x) && x.tooltips[0].opacity >= shownTips(reference?.state ?? x)[0].opacity - TOOLTIP.visible)
  assert.ok(at(s), note + ': one tooltip next to ' + label + ': ' + show({ tooltips: s.tooltips, options: s.deck.front.options.map((o) => [o.label, o.box]), draft: s.draft }))
  const tip = shownTips(s)[0]
  assert.equal(tip.text, WORDS.pickTooltip, note + ': its words')
  assert.equal(tip.role, 'status', note + ': role status')
  return s
}
/** Wait until no tooltip is visible any more (its fade-out ended). */
async function tooltipGone(d) {
  const s = await until(d, (x) => drawnTips(x).length === 0, TOOLTIP.goneMs)
  assert.deepEqual(drawnTips(s), [], 'the tooltip fades out (opacity 0 or removed)')
  return s
}
/** The typed-text rows: [row, make, the typed draft, what a confirmed overwrite of LINT leaves: draft check]. */
// v2 (the owner, 2026-12-15): a single-choice click never changes typed text, so the tooltip is multi-select's only
// (DECK-PICK-ST-06 covers single choice).
const TYPED = Object.freeze([
  ['multi, free text', multi, CHOICE.typed, (draft) => draft === LINT],
  ['multi, a label and a free item', multi, SMOKE + LIST_SEPARATOR + CHOICE.typed, (draft) => !draft.includes(CHOICE.typed) && draft.split(LIST_SEPARATOR).every((x) => CHOICE.labels.includes(x)) && draft.split(LIST_SEPARATOR).includes(LINT)],
])
for (const lang of ['en', 'zh']) {
  for (const [row, make, typed, overwritten] of TYPED) {
    deckCase('DECK-PICK-ST-03', row + ' ' + lang, 'R4 (' + lang + '): DSH\'s draft ' + show(typed) + ' (typed text a pick would drop); click Lint → nothing changes (no setDraft) and the tooltip "' + WORDS.pickTooltip + '" (role status) shows next to Lint; click Lint again while it shows → the typed text is overwritten through setDraft', async (t) => {
      const d = await opened(t, deckFrame([qCard([make('q', 'FBTEST-TIP ' + row + '?', CHOICE.labels)])]), { lang })
      await d.setDraft(typed)
      await clickForTooltip(d, LINT, 'first click')
      assert.deepEqual(await d.setDrafts(), [], 'the first click changes nothing')
      assert.equal((await d.input()).draft, typed)
      await pick(d, [LINT])
      const s = await until(d, (x) => overwritten(x.draft))
      assert.ok(overwritten(s.draft), 'overwritten: ' + show(s.draft))
      assert.equal((await d.setDrafts()).length, 1, 'one setDraft')
      assert.ok(pickedLabels(s).includes(LINT), 'Lint checked')
      await assertNoPost(d, row)
    })
  }
}
deckCase('DECK-PICK-ST-06', 'single keeps typed text', 'v2 (the owner, 2026-12-15): single choice, typed text (also a label plus words) in DSH\'s draft; click Lint → no tooltip, Lint checked at once, the typed text unchanged plus one mark, nothing posted, no setDraft', async (t) => {
  for (const typed of [CHOICE.typed, LINT + ' please']) {
    const d = await opened(t, deckFrame([qCard([single('q', 'FBTEST-KEEP which?', CHOICE.labels)])]))
    await d.setDraft(typed)
    await pick(d, [LINT])
    const s = await until(d, (x) => show(pickedLabels(x)) === show([LINT]))
    assert.deepEqual([pickedLabels(s), s.draft, s.tooltips], [[LINT], typed + WORDS.mark, []], show(typed))
    assert.deepEqual(await d.setDrafts(), [], 'no whole-draft write')
    await assertNoPost(d, typed)
  }
})
deckCase('DECK-PICK-ST-04', 'another option moves it', 'R4: multi choice, typed text; click Lint → tooltip next to Lint; click Smoke tests → the tooltip moves next to Smoke tests (one tooltip), nothing written; click Smoke tests again → overwritten with Smoke tests', async (t) => {
  const d = await opened(t, deckFrame([qCard([multi('q', 'FBTEST-MOVE which?', CHOICE.labels)])]))
  await d.setDraft(CHOICE.typed)
  const first = await clickForTooltip(d, LINT, 'Lint')
  await clickForTooltip(d, SMOKE, 'moved to Smoke tests', { state: first, label: LINT })
  assert.deepEqual(await d.setDrafts(), [], 'a click on another option overwrites nothing')
  await pick(d, [SMOKE])
  await until(d, (x) => x.draft === SMOKE)
  assert.deepEqual(await d.setDrafts(), [SMOKE])
})
deckCase('DECK-PICK-ST-05', 'after it has gone', 'R4: multi choice, typed text; click Lint → tooltip; it fades out; click Lint again (no tooltip visible) → the tooltip shows again and nothing is written; a further click while it shows → overwritten', async (t) => {
  const d = await opened(t, deckFrame([qCard([multi('q', 'FBTEST-GONE which?', CHOICE.labels)])]))
  await d.setDraft(CHOICE.typed)
  await clickForTooltip(d, LINT, 'first')
  await tooltipGone(d)
  assert.deepEqual(await d.setDrafts(), [])
  await clickForTooltip(d, LINT, 'after it had gone')
  assert.deepEqual(await d.setDrafts(), [], 'a click after the tooltip has gone writes nothing')
  assert.equal((await d.input()).draft, CHOICE.typed)
  await pick(d, [LINT])
  await until(d, (x) => x.draft === LINT)
  assert.deepEqual(await d.setDrafts(), [LINT])
  const s = await tooltipGone(d)
  assert.equal(s.deck.front.notApproving.length + (s.deck.front.status ? 1 : 0), 0, 'no permanent warning line')
})

/** Page-side: from now on samples the first tooltip's opacity every frame until it is gone or the cap passes. */
const FADE_PROBE = String(function installFadeProbe(selector, capMs) {
  const t0 = performance.now()
  const samples = []
  let done = false
  const tick = () => {
    const el = document.querySelector(selector)
    const t = performance.now() - t0
    samples.push({ t, present: !!el, opacity: el ? Number(getComputedStyle(el).opacity) : 0 })
    if (t > capMs || (samples.some((s) => s.opacity > 0) && (!el || Number(getComputedStyle(el).opacity) === 0))) { done = true; return }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  window.fadeProbe = { done: () => done, samples: () => samples }
})
/** From opacity samples: the fade-in (first appearance → full) and fade-out (last full → gone) durations. */
function fades(samples, visible) {
  const max = Math.max(...samples.map((s) => s.opacity))
  const full = (s) => s.opacity >= max - visible
  const appear = samples.find((s) => s.present)
  const firstFull = samples.find(full)
  const lastFull = samples.findLast(full)
  const gone = samples.find((s) => s.t > lastFull.t && s.opacity <= visible)
  return { max, fadeIn: firstFull.t - appear.t, fadeOut: gone ? gone.t - lastFull.t : null }
}
deckCase('DECK-PICK-BVA-01', 'fades', 'R4: the tooltip fades in, holds and fades out, the fade-in and fade-out durations equal (within ' + TOOLTIP.fadeToleranceMs + 'ms of frame sampling)', async (t) => {
  const d = await opened(t, deckFrame([qCard([multi('q', 'FBTEST-FADE which?', CHOICE.labels)])]))
  await d.setDraft(CHOICE.typed)
  await d.run('(' + FADE_PROBE + ')(' + show(HOOK.tooltip) + ',' + TOOLTIP.sampleMs + '), true')
  await pick(d, [LINT])
  await untilValue(() => d.run('fadeProbe.done()'), (x) => x === true, TOOLTIP.goneMs)
  const f = fades(await d.run('fadeProbe.samples()'), TOOLTIP.visible)
  t.diagnostic(show(f))
  assert.ok(f.fadeOut !== null, 'the tooltip faded out: ' + show(f))
  assert.ok(f.fadeIn > 0 && f.fadeOut > 0, 'both fades take time: ' + show(f))
  assert.ok(Math.abs(f.fadeIn - f.fadeOut) <= TOOLTIP.fadeToleranceMs, 'fade-in ' + Math.round(f.fadeIn) + 'ms vs fade-out ' + Math.round(f.fadeOut) + 'ms')
})
/** Page-side: wait until the tooltip has reached its full opacity and starts fading out (still visible), then click 'option' at once; answers the opacity at the click (0 when never caught). */
const CLICK_WHILE_FADING = String(async function clickWhileFading(tipSelector, optionSelector, visible, budgetMs) {
  const end = performance.now() + budgetMs
  let max = 0
  while (performance.now() < end) {
    const el = document.querySelector(tipSelector)
    const o = el ? Number(getComputedStyle(el).opacity) : 0
    if (o > max) max = o
    if (max > visible && o > visible && o < max - visible * 5) { document.querySelector(optionSelector).click(); return o }
    await new Promise((r) => requestAnimationFrame(r))
  }
  return 0
})
deckCase('DECK-PICK-BVA-02', 'during the fade-out', 'R4 (the boundary): a second click on the same option while the tooltip is fading out (below full, still visible) → overwritten', async (t) => {
  const d = await opened(t, deckFrame([qCard([multi('q', 'FBTEST-EDGE which?', CHOICE.labels)])]))
  await d.setDraft(CHOICE.typed)
  await clickForTooltip(d, LINT, 'first')
  const at = await d.run('(' + CLICK_WHILE_FADING + ')(' + show(HOOK.tooltip) + ',' + show(HOOK.option(LINT)) + ',' + TOOLTIP.visible + ',' + TOOLTIP.goneMs + ')')
  assert.ok(at > TOOLTIP.visible, 'precondition: clicked while the tooltip was fading out (opacity ' + at + ')')
  await until(d, (x) => x.draft === LINT)
  assert.deepEqual(await d.setDrafts(), [LINT], 'overwritten while still visible')
})

// ============================================================================ R5 why a card came back
// R5 (kept from item D, 2026-12-11): when core gives answers back (returnedAnswers[] with {id, selected, custom?,
// returnedAt, reason?}) the card is shown again and its reason shows, as given, on the card (data-fishball-deck-refused);
// none without a reason. The answer's length (R2) is DECK-LONG-*.
/** Test data: a given-back answer, with `reason` when given (the Task Board's words). */
const returnedOf = (card, q, extra = {}) => ({ id: q.id, selected: [], custom: 'FBTEST given back', returnedAt: card.askedAt + 600_000, ...extra })
const REASON = Object.freeze({ busy: '未完成：会话 fbtest worker 正在工作（running），请在它空闲后重试。', other: 'FBTEST any words the provider gave' })
for (const [row, make, reason] of [
  ['a review card, the busy reason', () => reviewCard('fbtest-refused-review', 'FBTEST-D review'), REASON.busy],
  ['a question card, any reason', () => qCard([free('q', 'FBTEST-D question?')]), REASON.other],
  ['a review card, no reason', () => reviewCard('fbtest-refused-plain', 'FBTEST-D plain'), null],
]) {
  deckCase('DECK-REFUSED-EP-01', row, 'D3/D5: ' + row + ' given back → ' + (reason ? 'the card shows the reason as given' : 'no reason line') + '; the next card (nothing given back) shows none', async (t) => {
    const card = make()
    const q = card.questions[0]
    const given = { ...card, returnedAnswers: [returnedOf(card, q, reason ? { reason } : {})] }
    const other = qCard([free('q', 'FBTEST-D other?')])
    const d = await opened(t, deckFrame([given, other]))
    let s = await d.state()
    assert.equal(s.deck.front.key, entryKey(card), 'precondition: the given-back card in front')
    assert.deepEqual(s.deck.front.refused, reason ? [reason] : [], 'the reason line')
    s = await stepNext(d)
    assert.equal(s.deck.front.key, entryKey(other))
    assert.deepEqual(s.deck.front.refused, [], 'no reason on a card with nothing given back')
  })
}
deckCase('DECK-REFUSED-EP-02', 'per question', 'D3: a two-question card with only its second question given back with a reason → the reason shows on the second question\'s entry only', async (t) => {
  const card = qCard([free('a', 'FBTEST-D first?'), free('b', 'FBTEST-D second?')])
  const given = { ...card, returnedAnswers: [returnedOf(card, card.questions[1], { reason: REASON.other })] }
  const d = await opened(t, deckFrame([given]))
  const s = await bringToFront(d, entryKey(card, card.questions[0]))
  assert.deepEqual(s.deck.front.refused, [], 'the first question has none')
  const second = await bringToFront(d, entryKey(card, card.questions[1]))
  assert.deepEqual(second.deck.front.refused, [REASON.other])
})

// ============================================================================ R13 close runs once
deckCase('DECK-CLOSE-ST-01', 'double close', 'R13 / UI-3: two clicks outside the cards in a row, the second while the window is closing → it closes once (the pile back, open not stored, no error); reopened at once, the window stays open (no second close lands later)', async (t) => {
  const d = await opened(t, deckFrame(freeCards(2, 'FBTEST-CLOSE2')))
  const p = await outsideSpot(d)
  await d.click(p.x, p.y)
  await d.click(p.x, p.y)
  const closed = await until(d, (x) => x.deck === null)
  assert.equal(closed.deck, null)
  assert.notEqual(closed.storage.open, '1')
  assert.equal(closed.pile?.visible, true)
  await d.openDeck()
  await sleep(800)
  const s = await d.state()
  assert.ok(s.deck, 'the reopened window stays open')
  assert.equal(s.storage.open, '1')
  assert.deepEqual(await d.errors(), [])
})


// ============================================================================ staleness, storage faults, a host without the input face
deckCase('DECK-STALE-ST-01', 'stale locks', 'a stale stream locks the options and Skip and shows the stale notice (a send while the card stays expanded is swallowed: send-guard\'s SEND-GUARD-STALE rows); a fresh frame unlocks them', async (t) => {
  const card = qCard([single('q1', 'FBTEST-STALE a?', ['Yes', 'No']), single('q2', 'FBTEST-STALE b?', ['Yes', 'No'])])
  const d = await opened(t, deckFrame([card]))
  await d.fail(false)
  const s = await d.state()
  assert.equal(s.deck.notice, 'stale')
  assert.ok(s.deck.front.options.every((o) => o.disabled), 'options locked')
  assert.equal(s.deck.front.skip?.disabled, true, 'Skip locked')
  await d.deliver(deckFrame([card]))
  const r = await d.state()
  assert.equal(r.deck.notice, null)
  assert.ok(r.deck.front.options.every((o) => !o.disabled))
  assert.equal(r.deck.front.skip?.disabled, false)
  await assertNoPost(d, 'stale')
})

const STORAGE_FAULTS = Object.freeze([
  ['absent', 'function () { Object.defineProperty(window, "sessionStorage", { configurable: true, get: () => undefined }) }'],
  ['getter throws', 'function () { Object.defineProperty(window, "sessionStorage", { configurable: true, get() { throw new DOMException("fbtest: storage refused", "SecurityError") } }) }'],
  ['methods throw', 'function () { const no = () => { throw new DOMException("fbtest: storage refused", "QuotaExceededError") }; Object.defineProperty(window, "sessionStorage", { configurable: true, get: () => ({ length: 0, key: no, getItem: no, setItem: no, removeItem: no, clear: no }) }) }'],
])
for (const [label, fault] of STORAGE_FAULTS) {
  deckCase('DECK-STORE-EP-01', 'sessionStorage ' + label, 'R2 (the lead, 2026-12-10): with sessionStorage ' + label + ' the deck still opens, switches by its back tabs, captures a send from DSH\'s composer (one POST) and skips (state lives in memory)', async (t) => {
    const cards = freeCards(2, 'FBTEST-STORE')
    const d = await live.open(t, { beforeLoad: fault })
    await d.deliver(deckFrame(cards))
    await d.openDeck()
    await stepNext(d)
    await stepNext(d)
    await answer(d, 'FBTEST kept')
    await confirmBy(d, () => d.clickOn(HOOK.skip))
    await assertPosts(d, [answerBody(cards[0], cards[0].questions[0], [], 'FBTEST kept'), answerBody(cards[1], cards[1].questions[0], [])], label)
  })
}

deckCase('DECK-HOST-EP-01', 'no input face', 'R9: a dock without inputActions / useInput still draws the pile and the deck; option clicks raise no error; Skip posts the skip and the last card closes the window; no error', async (t) => {
  const cards = [qCard([single('q', 'FBTEST-HOST pick?', ['Yes', 'No'])]), qCard([free('q', 'FBTEST-HOST text?')])]
  const d = await live.open(t, { noInput: true })
  await d.deliver(deckFrame(cards))
  assert.equal((await d.state()).pile?.count, '2')
  await d.openDeck()
  await d.clickOn(HOOK.option('Yes'))
  await confirmBy(d, () => d.clickOn(HOOK.skip))
  await confirmBy(d, () => d.clickOn(HOOK.skip))
  const s = await until(d, (x) => x.deck === null)
  assert.equal(s.deck, null)
  await assertPosts(d, cards.map((c) => answerBody(c, c.questions[0], [])))
  assert.deepEqual(await d.errors(), [])
})

// ============================================================================ R10 images
const IMAGES = Object.freeze([
  { url: svg(400, 300, '#a33'), width: 400, height: 300, caption: 'one' },
  { url: svg(300, 300, '#3a3'), width: 300, height: 300, caption: 'two' },
  { url: svg(200, 100, '#33a'), width: 200, height: 100, caption: 'three' },
  { url: svg(240, 120, '#aa3'), width: 240, height: 120, caption: 'four' },
])
/** Page-side: the context's text runs and figures in document order. */
const SEQUENCE = String(function sequence() {
  const ctx = document.querySelector('[data-fishball-deck-front] [data-fishball-deck-context]')
  if (!ctx) return null
  const out = []
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 1 && child.matches('figure.fb-deck-figure')) {
        const img = child.querySelector('img')
        out.push({ image: img?.getAttribute('src'), width: img?.getAttribute('width'), height: img?.getAttribute('height'), caption: child.querySelector('figcaption')?.textContent.trim() ?? null })
      } else if (child.nodeType === 3) {
        const text = child.textContent.replace(/\s+/g, ' ').trim()
        if (!text) continue
        if (out.length && out.at(-1).text !== undefined) out.at(-1).text += ' ' + text
        else out.push({ text })
      } else if (child.nodeType === 1) walk(child)
    }
  }
  walk(ctx)
  return out
})
deckCase('DECK-IMG-EP-01', 'marker grammar', 'R10 (+ the lead\'s update 1): "![c](image:2)", "[c](image:1)" and "![c]( image:3 )" place images 2, 1, 3 between the text around them with the marker caption; "![m](image:9)" (missing) stays text; image 4 (unreferenced) follows the context; each img has its width/height', async (t) => {
  const context = 'Before ![Chart A](image:2) middle [plain](image:1) after ![x]( image:3 ) end ![missing](image:9) tail'
  const d = await opened(t, deckFrame([qCard([free('q', 'FBTEST-IMG?')], { context, images: IMAGES })]))
  const seq = await d.run('(' + SEQUENCE + ')()')
  assert.ok(seq, 'a context')
  const shape = seq.map((x) => (x.text !== undefined ? 'text' : 'image'))
  assert.deepEqual(shape, ['text', 'image', 'text', 'image', 'text', 'image', 'text', 'image'], show(seq))
  const imgs = seq.filter((x) => x.image)
  assert.deepEqual(imgs.map((x) => [x.image, x.caption, x.width, x.height]), [
    [IMAGES[1].url, 'Chart A', '300', '300'], [IMAGES[0].url, 'plain', '400', '300'], [IMAGES[2].url, 'x', '200', '100'], [IMAGES[3].url, 'four', '240', '120'],
  ])
  const texts = seq.filter((x) => x.text !== undefined).map((x) => x.text)
  assert.ok(texts[0].includes('Before') && texts[1].includes('middle') && texts[2].includes('after'), show(texts))
  assert.ok(texts[3].includes('end') && texts[3].includes('image:9') && texts[3].includes('tail'), 'a missing image stays text: ' + show(texts))
})

for (const [mode, width] of [['wide', GEOM.wide], ['narrow', GEOM.narrow]]) {
  deckCase('DECK-IMG-BVA-01', mode, 'R10 (' + mode + '): a 1200×900 image shows within the card\'s width and at most ' + GEOM.imageMax[mode] + 'px tall, its aspect kept', async (t) => {
    const big = { url: svg(1200, 900, '#555'), width: 1200, height: 900 }
    const d = await opened(t, deckFrame([qCard([free('q', 'FBTEST-SIZE?')], { context: 'FBTEST size', images: [big] })]), { width })
    assert.ok(await d.wait('(() => { const i = document.querySelector(' + JSON.stringify(HOOK.figure + ' img') + '); return !!i && i.complete && i.getBoundingClientRect().height > 0 })()'), 'the image loads')
    const m = await d.run('(() => { const i = document.querySelector(' + JSON.stringify(HOOK.figure + ' img') + '); const r = i.getBoundingClientRect(); const card = i.closest("[data-fishball-deck-front]").getBoundingClientRect(); return { w: r.width, h: r.height, card: card.width, maxHeight: getComputedStyle(i).maxHeight } })()')
    t.diagnostic(show(m))
    assert.ok(m.h <= GEOM.imageMax[mode] + 0.5, 'height ' + m.h)
    assert.ok(m.w <= m.card + 0.5, 'width ' + m.w + ' within ' + m.card)
    assert.ok(Math.abs(m.w / m.h - 1200 / 900) < 0.02, 'aspect ' + m.w / m.h)
    assert.equal(m.maxHeight, GEOM.imageMax[mode] + 'px')
  })
}

deckCase('DECK-IMG-ST-01', 'viewer', 'R10 (+ the lead\'s update 6): clicking an image opens the viewer showing it whole and takes focus; Esc closes it and focus returns to the image; clicking the viewer closes it too', async (t) => {
  const d = await opened(t, deckFrame([qCard([free('q', 'FBTEST-VIEW?')], { context: 'FBTEST view', images: [IMAGES[0]] })]))
  await d.clickOn(HOOK.figure + ' button')
  let s = await until(d, (x) => x.viewer)
  assert.equal(s.viewer, true, 'the viewer opened')
  const v = await d.run('(() => { const v = document.querySelector("[data-fishball-deck-viewer]"); const i = v.querySelector("img"); const r = i.getBoundingClientRect(); return { src: i.getAttribute("src"), w: r.width, h: r.height, inView: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth, focus: v.contains(document.activeElement) } })()')
  assert.equal(v.src, IMAGES[0].url)
  assert.ok(v.inView && Math.abs(v.w / v.h - 4 / 3) < 0.02, 'shown whole: ' + show(v))
  assert.equal(v.focus, true, 'focus is in the viewer')
  await d.key('Escape')
  s = await until(d, (x) => !x.viewer)
  assert.equal(s.viewer, false, 'Esc closes it')
  assert.equal(await d.run('!!document.activeElement?.closest(' + JSON.stringify(HOOK.figure) + ')'), true, 'focus back on the image')
  await d.clickOn(HOOK.figure + ' button')
  await until(d, (x) => x.viewer)
  await d.clickOn(HOOK.viewer)
  s = await until(d, (x) => !x.viewer)
  assert.equal(s.viewer, false, 'a click closes it')
})

/**
 * v9 image display (relayed by the lead, 2026-12-11): the viewer shows the image whole — scaled down to fit the
 * viewer's box with its aspect kept, never cut off — and never upscales a small one. EP of the image against the
 * viewer box (taller, wider, smaller), each row closing by one of the two ways (Esc, click).
 */
const VIEW_FIT = Object.freeze({
  rows: Object.freeze([
    ['tall 400×3000', { url: svg(400, 3000, '#7a3'), width: 400, height: 3000 }, 'Escape', false],
    ['wide 3000×400', { url: svg(3000, 400, '#37a'), width: 3000, height: 400 }, 'click', false],
    ['small 120×80', { url: svg(120, 80, '#a37'), width: 120, height: 80 }, 'click', true],
  ]),
  /** Sub-pixel layout rounding allowed on edges and sizes. */
  px: 1,
})
/** Page-side: the viewer img's rect and natural size, the viewer's rect and its rect clipped by every clipping ancestor and the viewport. */
const VIEWER_FIT = String(function viewerFit() {
  const v = document.querySelector('[data-fishball-deck-viewer]')
  const i = v?.querySelector('img')
  if (!v || !i || !i.complete || !i.naturalWidth) return null
  const rect = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height })
  const box = rect(v.getBoundingClientRect())
  const visible = { left: Math.max(box.left, 0), top: Math.max(box.top, 0), right: Math.min(box.right, innerWidth), bottom: Math.min(box.bottom, innerHeight) }
  for (let a = v.parentElement; a; a = a.parentElement) {
    const cs = getComputedStyle(a)
    if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue
    const r = a.getBoundingClientRect()
    visible.left = Math.max(visible.left, r.left); visible.top = Math.max(visible.top, r.top)
    visible.right = Math.min(visible.right, r.right); visible.bottom = Math.min(visible.bottom, r.bottom)
  }
  return { img: rect(i.getBoundingClientRect()), natural: { width: i.naturalWidth, height: i.naturalHeight }, viewer: box, visible, objectFit: getComputedStyle(i).objectFit }
})
const inside = (inner, outer, px) => inner.left >= outer.left - px && inner.top >= outer.top - px && inner.right <= outer.right + px && inner.bottom <= outer.bottom + px
for (const [row, image, close, natural] of VIEW_FIT.rows) {
  deckCase('DECK-IMG-ST-02', row, 'R10 (v9 image display): a ' + row + ' image clicked → the viewer shows it whole: its img lies inside the viewer\'s rect and visible rect, rendered ratio = natural ratio' + (natural ? ', at its natural size (no upscaling)' : ', scaled down to fit') + '; ' + (close === 'Escape' ? 'Esc' : 'a click') + ' closes it', async (t) => {
    const d = await opened(t, deckFrame([qCard([free('q', 'FBTEST-FIT?')], { context: 'FBTEST fit', images: [image] })]))
    await d.clickOn(HOOK.figure + ' button')
    let s = await until(d, (x) => x.viewer)
    assert.equal(s.viewer, true, 'the viewer opened')
    assert.ok(await d.wait('(' + VIEWER_FIT + ')() !== null'), 'the viewer image loads')
    const m = await d.run('(' + VIEWER_FIT + ')()')
    t.diagnostic(show(m))
    assert.deepEqual(m.natural, { width: image.width, height: image.height }, 'natural size')
    assert.ok(inside(m.img, m.viewer, VIEW_FIT.px), 'img inside the viewer: ' + show(m))
    assert.ok(inside(m.img, m.visible, VIEW_FIT.px), 'img inside the viewer\'s visible rect: ' + show(m))
    assert.ok(Math.abs(m.img.width - m.img.height * image.width / image.height) <= VIEW_FIT.px, 'aspect kept (width vs height·ratio): ' + show(m))
    if (natural) {
      assert.ok(Math.abs(m.img.width - image.width) <= VIEW_FIT.px && Math.abs(m.img.height - image.height) <= VIEW_FIT.px, 'natural size, not upscaled: ' + show(m))
    } else {
      assert.ok(m.img.width < image.width && m.img.height < image.height, 'scaled down: ' + show(m))
    }
    if (close === 'Escape') await d.key('Escape')
    else await d.clickOn(HOOK.viewer)
    s = await until(d, (x) => !x.viewer)
    assert.equal(s.viewer, false, (close === 'Escape' ? 'Esc' : 'a click') + ' closes it')
  })
}

// ============================================================================ R5 review cards
for (const lang of ['en', 'zh']) {
  deckCase('DECK-REV-ST-01', 'task review ' + lang, 'R5/R8 (' + lang + '): a card of source fishball-taskboard:review is a Review — tag "' + WORDS.reviewTag[lang] + '", the "' + WORDS.taskReview[lang] + '" chip, its Chinese options ' + REVIEW.option.final + ' and ' + REVIEW.option.sendBack + ', no Skip (requiresAnswer), no field; its option clicked (v2: selected, only the invisible mark in DSH\'s draft) and sent → {selected: [' + REVIEW.option.final + ']}; the next card in front', async (t) => {
    const review = reviewCard('fbtest-rev-' + lang, 'FBTEST review task')
    const question = qCard([free('q', 'FBTEST-REV question?')])
    const d = await opened(t, deckFrame([review, question]), { lang })
    let s = await d.state()
    const q = review.questions[0]
    assert.equal(s.deck.front.key, entryKey(review))
    assert.equal(s.deck.front.tag, WORDS.reviewTag[lang])
    assert.ok(s.deck.front.text.includes(WORDS.taskReview[lang]), 'the chip: ' + s.deck.front.text)
    assert.equal(s.deck.front.question, REVIEW.question.final)
    assert.deepEqual(s.deck.front.options.map((o) => o.label), [REVIEW.option.final, REVIEW.option.sendBack])
    assert.equal(s.deck.front.skip, null, 'no Skip on a requiresAnswer card')
    assert.equal(s.deck.front.fields, 0, 'no field')
    await pick(d, [REVIEW.option.final])
    await assertDraft(d, WORDS.mark, 'v2: the option selected, only the mark in DSH\'s draft')
    s = await confirmBy(d, () => d.enter())
    assert.equal(s.deck.front.key, entryKey(question), 'the next card')
    await assertPosts(d, [answerBody(review, q, [REVIEW.option.final])])
  })
}
deckCase('DECK-REV-ST-03', 'send back', 'R5 / v2 (2026-12-15): a review answered with ' + REVIEW.option.sendBack + ' clicked and typed words (the send-back reason) → ONE post selecting ' + REVIEW.option.sendBack + ' with the words as custom', async (t) => {
  const review = reviewCard('fbtest-rev-back', 'FBTEST review back')
  const d = await opened(t, deckFrame([review, qCard([free('q', 'FBTEST-REV other?')])]), { lang: 'zh' })
  await pick(d, [REVIEW.option.sendBack])
  await until(d, (s) => pickedLabels(s).includes(REVIEW.option.sendBack))
  await d.setDraft((await d.input()).draft + 'FBTEST 先修文档')
  await sendDraft(d)
  await assertPosts(d, [answerBody(review, review.questions[0], [REVIEW.option.sendBack], 'FBTEST 先修文档')])
})
deckCase('DECK-REV-ST-02', 'stale and withdrawn', 'R8: with a question and a review: the review is after the question (askedAt); while stale its option locks like any card\'s; a frame without the review withdraws it and the question stays', async (t) => {
  const card = qCard([free('q', 'FBTEST-REV question?')])
  const review = reviewCard('fbtest-rev-st', 'FBTEST review st')
  const d = await opened(t, deckFrame([review, card]))
  let s = await d.state()
  assert.equal(s.deck.front.key, entryKey(card))
  s = await stepNext(d)
  assert.equal(s.deck.front.key, entryKey(review))
  await d.fail(false)
  s = await d.state()
  assert.ok(s.deck.front.options.every((o) => o.disabled), 'locked while stale')
  await d.deliver(deckFrame([card]))
  s = await until(d, (x) => entries(x) === 1)
  assert.equal(entries(s), 1)
  assert.equal(s.deck.front.key, entryKey(card))
})
