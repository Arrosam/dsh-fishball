/**
 * fishball-ui's question deck (owner-approved design v9, relayed by the lead, 2026-12-10), with the owner's
 * approach D (2026-12-11): the deck registers only in DSH's `conversation.input.dock` (the closed pile, and
 * the open answer window over the conversation); the card is the answer editor (options, pick warning, the
 * answer field with its confirm arrow, Skip); every answer change is written as ONE block at the start of
 * DSH's composer draft through the session's public input face, and DSH's own Send sends it (no POST).
 * Black-box rows written from the requirements alone (client.asks*.js was read only to wire the harness:
 * hook names and copy), in a real Chromium page (./support/deck-live.mjs) on DSH's page styles, with trusted
 * pointer and keyboard input and a scripted session input (draft, draftRev, phase; insertText recorded).
 *
 * Techniques: decision tables (DT) for manager / frame / card partitions, kinds, option and text → block
 * answer; equivalence partitions (EP) for titles, image markers, storage, block formatting and host faces;
 * boundary values (BVA) for the pile count (0, 1, 99, 100), the pairing width (471/472 for the 440px content
 * rule, 599/600 for narrow), the behind-card caps, blank text and "typed" text for the pick warning; state
 * transitions (ST) for open/close, arrivals, confirm, adoption, DSH's send phases (accepted / refused),
 * staleness and returned answers; for the window height, EP of its re-measure triggers, BVA of the distance
 * around the clamp at 0 and the rounding, a DT of the reference top, and ST of open → move → event and
 * close → reopen. The hit-area rows probe Chromium's elementFromPoint beside, above and on each back tab and
 * move the real pointer there.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { removedPermissionCard } from './support/ask-card.mjs'
import { DECK_LIVE, deckLive } from './support/deck-live.mjs'
import { BLOCK, HOOK, MANAGER, OTHER, REVIEW, STORE, WORDS, asWritten, blockOf, contributedRow, deckFrame, draftOf, entryKey, free, freeCards, headerOf, multi, projectedCard, qCard, reviewCard, single } from './support/deck-cards.mjs'
import { QUIET_MS, SETTLE, answer, assertDraft, assertNoSendPort, capture, closeDeck, confirmBy, deckCase, draftNow, frontKey, openedWith, order, pick, pickedLabels, show, sleep, tickOf, until } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())
/** A fresh page that has shown `frame`, with the deck opened from the pile. */
const opened = openedWith(live)

/** Layout numbers of the requirement (R5, R6, R8, R10) and the test's own tolerances. */
const GEOM = Object.freeze({
  pairContent: 440, sidePad: 16, narrowPad: 8, narrowBelow: 600, wideBehind: 4, singleBehind: 3,
  lift: -6, liftSeconds: '0.18s', liftSettleMs: 320, epsilon: 1, edge: 3, room: 6,
  imageMax: Object.freeze({ wide: 260, narrow: 200 }), wide: 760, narrow: 520, singleColumn: 440,
  sentMs: 2600, sentSlackMs: 900, far: Object.freeze({ x: 1150, y: 880 }),
})
/** An SVG data URL of a w×h image of one colour. */
const svg = (w, h, fill) => 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '"><rect width="' + w + '" height="' + h + '" fill="' + fill + '"/></svg>')

/** Of `labels`, those clicked an odd number of times in `clicks`, in option order (what a multi-select toggle leaves picked). */
const toggled = (labels, clicks) => labels.filter((l) => clicks.filter((c) => c === l).length % 2 === 1)
/**
 * Answer the front question by `act`: { clicks } (option clicks, then the composer's text is captured), { text } (typed),
 * and { skip } (Skip, after any clicks); `afterPick` (optional) runs between the clicks and the capture.
 */
async function perform(d, act, afterPick) {
  await pick(d, act.clicks ?? [])
  if (afterPick) await afterPick()
  if (act.skip) await d.clickOn(HOOK.skip)
  else if (act.clicks) await capture(d)
  else await answer(d, act.text)
}

/** Step with › until `key` is the front (at most `n` steps); answers the state. */
async function bringToFront(d, key, n = 8) {
  let s = await d.state()
  for (let i = 0; i < n && s.deck?.front?.key !== key; i++) { await d.clickOn(HOOK.next); s = await d.state() }
  assert.equal(s.deck?.front?.key, key, 'precondition: ' + key + ' is the front: ' + show(s.deck && order(s)))
  return s
}
/** Wait until the front card stops moving (its entry motion after an answer's slide): a pointer aimed at it then lands. */
async function frontSteady(d, budget = 2000) {
  const read = () => d.run('(() => { const r = document.querySelector(' + show(HOOK.front) + ')?.getBoundingClientRect(); return r ? [r.x, r.y, r.width, r.height].join() : null })()')
  const end = Date.now() + budget
  let last = await read()
  while (Date.now() < end) { await sleep(60); const now = await read(); if (now !== null && now === last) return; last = now }
}
/** The [card, question] of the deck entry `key` among `cards` (undefined when none). */
const entryOf = (cards, key) => cards.flatMap((card) => card.questions.map((q) => [card, q])).find(([card, q]) => entryKey(card, q) === key)
/** The expanded entry now: [card, question] of the front among `cards`, asserted to be one of them. */
async function expanded(d, cards) {
  const key = await frontKey(d)
  const entry = entryOf(cards, key)
  assert.ok(entry, 'precondition: the front ' + key + ' is one of the cards')
  return entry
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
    assert.equal((await d.state()).deck.count, '1 / 1')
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
  assert.equal(s.deck.count, '1 / 1')
  assert.equal(s.deck.front.key, entryKey(own))
  assert.deepEqual(s.deck.backs, [])
})

deckCase('DECK-MGR-ST-01', 'registrations', 'R1 (approach D): only the dock entry fishball-asks (order -10) of conversation.input.dock, declaring the list slot fishball.waiting.row; nothing in conversation.composer closed or open; DSH\'s composer stays; open → the window drawn in the dock seat and the pile line not shown; close ⌄ → the pile line again, open not stored', async (t) => {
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
  assert.ok(s.deck.text.includes(WORDS.waiting), 'head: ' + s.deck.text)
  await d.clickOn(HOOK.close)
  const closed = await until(d, (x) => x.deck === null)
  assert.equal(closed.deck, null, 'close ⌄ closes the window')
  assert.deepEqual(await d.run('deckProbe.composerEntries()'), [])
  assert.equal(closed.defaultComposer, true)
  assert.notEqual(closed.storage.open, '1')
  assert.equal(closed.pile?.visible, true, 'the pile line is back')
  assert.equal(closed.pile?.count, '1')
  await assertNoSendPort(d, 'registrations')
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

deckCase('DECK-PILE-ST-04', 'answered count', 'R3: no answer → no ✓; 2 of 3 answered, closed → the pile reads "✓ 2"', async (t) => {
  const d = await opened(t, deckFrame(freeCards(3, 'FBTEST-DONE')))
  await d.clickOn(HOOK.close)
  assert.equal((await until(d, (x) => x.deck === null)).pile?.done, null, 'nothing answered')
  await d.openDeck()
  await answer(d, 'FBTEST one')
  await answer(d, 'FBTEST two')
  assert.equal((await d.posts()).length, 0, 'one entry is still unanswered')
  await d.clickOn(HOOK.close)
  const s = await until(d, (x) => x.deck === null)
  assert.equal(s.pile.done, WORDS.done(2), show(s.pile))
})

deckCase('DECK-PILE-ST-05', 'sent not counted', 'R3/R5: 3 entries, one answered and sent from DSH\'s composer (sending, then plain with the draft cleared) → the window reads n / 2 and, closed, the pile reads 2', async (t) => {
  const d = await opened(t, deckFrame(freeCards(3, 'FBTEST-FLIGHT')))
  await answer(d, 'FBTEST flight')
  await d.sendDraft(true)
  const s = await until(d, (x) => /\/ 2$/.test(x.deck?.count ?? ''))
  assert.match(s.deck.count, /\/ 2$/)
  await d.clickOn(HOOK.close)
  const closed = await until(d, (x) => x.deck === null)
  assert.equal(closed.pile?.count, '2', show(closed.pile))
  await assertNoSendPort(d)
})

// ============================================================================ R4 the open window
deckCase('DECK-WIN-ST-01', 'counter and stepping', 'R4: head "Waiting for you", "1 / 3"; › → "2 / 3" and the next entry in front; ‹ → "1 / 3" again', async (t) => {
  const cards = freeCards(3, 'FBTEST-STEP')
  const d = await opened(t, deckFrame(cards))
  let s = await d.state()
  assert.ok(s.deck.text.includes(WORDS.waiting))
  assert.equal(s.deck.count, '1 / 3')
  await d.clickOn(HOOK.next)
  s = await d.state()
  assert.equal(s.deck.count, '2 / 3')
  assert.equal(s.deck.front.key, entryKey(cards[1]))
  await d.clickOn(HOOK.prev)
  s = await d.state()
  assert.equal(s.deck.count, '1 / 3')
  assert.equal(s.deck.front.key, entryKey(cards[0]))
})
for (const [n, disabled] of [[1, true], [2, false]]) {
  deckCase('DECK-WIN-BVA-01', n + ' card(s)', 'R4/R5: with ' + n + ' card(s) ‹ and › are ' + (disabled ? 'disabled' : 'enabled'), async (t) => {
    const d = await opened(t, deckFrame(freeCards(n, 'FBTEST-NAV')))
    const s = await d.state()
    assert.equal(s.deck.prev, disabled)
    assert.equal(s.deck.next, disabled)
  })
}

deckCase('DECK-WIN-ST-02', 'arrivals join the back', 'R4: while open, a frame adding a card (even one asked earlier) never changes the front; N grows and the new entry is behind', async (t) => {
  const [a, b] = freeCards(2, 'FBTEST-ARR')
  const early = qCard([free('q', 'FBTEST-ARR early?')], { askedAt: a.askedAt - 3_600_000 })
  const d = await opened(t, deckFrame([a, b]), { width: GEOM.wide })
  const before = await frontKey(d)
  await d.deliver(deckFrame([a, b, early]))
  const s = await d.state()
  assert.equal(s.deck.front.key, before)
  assert.match(s.deck.count, /\/ 3$/)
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

// The owner's lab bug (2026-12-11): a long UNBROKEN answer (501 × 退 in the card field, echoed by the footer status) made
// the answer block wider than the card. Whatever the answer's length and spaces, the answer block, each option, the
// composer copy card and the footer status stay within the front card body's width; the status keeps one line
// (ellipsized) and the field wraps (no sideways overflow).
const WIDE_ANSWERS = Object.freeze([
  ['a short answer', 'FBTEST short'],
  ['a long text with spaces', 'FBTEST word '.repeat(60).trim()],
  ['600 unbroken CJK characters', '退'.repeat(600)],
])
/** Page-side: the front body's box and the right / left edges of the answer block, options, composer copy card and status; the status's lines; the field's overflow. */
const ANSWER_BOX = String(function answerBox() {
  const front = document.querySelector('[data-fishball-deck-front]')
  const body = front?.querySelector('.fb-deck-body')
  if (!body) return null
  const edge = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, height: r.height } }
  const status = front.querySelector('.fb-deck-state')
  const area = front.querySelector('[data-fishball-deck-composer] textarea')
  const line = status ? parseFloat(getComputedStyle(status).lineHeight) : NaN
  return {
    body: edge(body),
    parts: [
      ...[...front.querySelectorAll('.fb-deck-answer')].map((el) => ['answer block', edge(el)]),
      ...[...front.querySelectorAll('[data-fishball-deck-option]')].map((el) => ['option ' + el.getAttribute('data-fishball-deck-option'), edge(el)]),
      ...[...front.querySelectorAll('.fb-cmp-card')].map((el) => ['composer copy card', edge(el)]),
      ...(status ? [['status', edge(status)]] : []),
    ],
    status: status ? { text: status.textContent, height: status.getBoundingClientRect().height, line } : null,
    field: area ? { scrollWidth: area.scrollWidth, clientWidth: area.clientWidth } : null,
  }
})
for (const lang of ['en', 'zh']) {
  for (const [row, text] of WIDE_ANSWERS) {
    deckCase('DECK-LAYOUT-EP-03', row + ' ' + lang, 'Layout (the owner\'s lab bug, ' + lang + '): ' + row + ' typed in the card field → the answer block, each option, the composer copy card and the footer status end within the front card body (right edge ≤ its right, left ≥ its left); the status keeps one line; the field wraps (no sideways overflow)', async (t) => {
      const d = await opened(t, deckFrame([qCard([single('q', 'FBTEST-W which size?', ['Small', 'Large'])]), qCard([free('q', 'FBTEST-W other?')])]), { lang })
      await d.replace(text)
      await until(d, (x) => Boolean(x.deck?.front?.status?.text))
      const m = await d.run('(' + ANSWER_BOX + ')()')
      assert.ok(m && m.status, 'precondition: a front body and a status: ' + show(m))
      assert.ok(m.status.text.startsWith(WORDS.status.answered[lang]('').slice(0, 4)), 'precondition: the answered status: ' + show(m.status.text.slice(0, 40)))
      const out = m.parts.filter(([, box]) => box.right > m.body.right + GEOM.epsilon || box.left < m.body.left - GEOM.epsilon)
      assert.deepEqual(out.map(([name, box]) => [name, Math.round(box.left), Math.round(box.right)]), [], 'inside the card body [' + Math.round(m.body.left) + ', ' + Math.round(m.body.right) + ']')
      assert.ok(m.status.height < 2 * m.status.line, 'the status keeps one line: ' + show(m.status.height) + ' vs line ' + show(m.status.line))
      assert.ok(m.field.scrollWidth <= m.field.clientWidth + GEOM.epsilon, 'the field wraps: ' + show(m.field))
    })
  }
}

// ============================================================================ R4 exit animations play once (the owner, 2026-12-11)
// B (the owner, 2026-12-11: 「不要现在的回答完成动画了。改成：卡片边框先轻微闪一下绿光；再用现有的切换标签动画，把这张问题卡片滑下去。
// 动画直接复用，不要另写一套。」): an answer, a Skip and a manual switch (‹ ›) all drop copies of the cards leaving the
// front down and out — the fling and its stamp are gone. Those copies are the deck's exit animation and play once, in
// the window they were made for: closing the window right after and reopening it from the pile shows no copy of those
// cards again. Hooks: an exit copy is a .fb-deck-ghost element carrying the card's data-key; the removed fling's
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
/** Close ⌄ at once, wait for the window to be gone, reopen it from the pile; answers the probe mark at the reopen. */
async function closeAndReopen(d) {
  await d.clickOn(HOOK.close)
  assert.equal((await until(d, (x) => x.deck === null)).deck, null, 'the window closed')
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
  ['manual switch ›', null, async (d) => { await d.clickOn(HOOK.next); await d.clickOn(HOOK.next) }],
  ['manual switch ‹', (d) => d.clickOn(HOOK.next), (d) => d.clickOn(HOOK.prev)],
  ['answer, then sent from DSH\'s composer (sent note)', null, async (d) => { await answer(d, 'FBTEST-EXIT early'); await d.sendDraft(true) }],
])
for (const [row, before, act] of EXITS) {
  deckCase('DECK-EXIT-ST-01', row, 'R4 exit / B1: ' + row + ' → its exit copies (drop-out ghosts, no fling, no stamp) play; close ⌄ at once and reopen from the pile → no copy of those cards appears in the reopened window', async (t) => {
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

deckCase('DECK-EXIT-ST-02', 'fresh answer animates', 'R4 exit / B2, the control: answer, close ⌄, reopen (no replay); then answering the front in the reopened window drops that card (a ghost of it, no fling)', async (t) => {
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

deckCase('DECK-EXIT-ST-03', 'last answer closes', 'R4 exit / R7 / B5: answering the last card drops it and closes the window; the user sends from DSH\'s composer, the frame drops the cards, a new card arrives and the owner reopens from the pile at once → no copy of the answered cards', async (t) => {
  const cards = freeCards(2, 'FBTEST-EXIT3')
  const d = await exitDeck(t, deckFrame(cards))
  const start = await exitMark(d)
  await answer(d, 'FBTEST-EXIT3 one')
  await answer(d, 'FBTEST-EXIT3 two')
  assert.equal((await until(d, (x) => x.deck === null, GEOM.sentMs + GEOM.sentSlackMs)).deck, null, 'the window closed after the last answer')
  const exited = [...new Set((await exitsSince(d, start)).map((x) => x.key))]
  assert.deepEqual(cards.map((c) => entryKey(c)).filter((k) => !exited.includes(k)), [], 'precondition: both cards dropped: ' + show(exited))
  await d.sendDraft(true)
  await d.deliver(deckFrame([]))
  const mark = await exitMark(d)
  await d.deliver(deckFrame([qCard([free('q', 'FBTEST-EXIT3 new?')])]))
  await d.openDeck()
  await assertNoReplay(d, mark, exited, 'reopened after the last answer and the send')
  await assertNoFling(d, 'last answer')
  await assertNoSendPort(d)
})

// ============================================================================ R10 / B5 the last card's exit plays to its end
// When the LAST card leaves the deck (the last answerable question confirmed or skipped, or the last cards sent
// from DSH's composer) its exit copies (drop-outs) play to their end: the window may slide away, but it stays MOUNTED,
// the copy inside it, until every exit in flight has ended; only then is the deck no longer open (fishball-asks:open
// cleared) and the window unmounted. B5: an answer flashes first, then drops (a Skip drops at once); while it drops
// nothing surfaces in its place (the live front card is not shown). Real Chromium timers, sampled page-side every frame.
const LAST = Object.freeze({ watchMs: 4000, sampleMs: 16 })
/** Page-side: samples every frame the deck root, the live front, every exit copy (.fb-deck-ghost), the stored open state and the confirm / skip time. */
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
    if (e.type === 'keydown' && e.key === 'Enter' && !e.shiftKey && el.closest(hooks.composer)) acts.push(performance.now() - start)
    if (e.type === 'click' && (el.closest(hooks.send) || el.closest(hooks.skip))) acts.push(performance.now() - start)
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
    samples.push({ t, root: !!root, open: stored(), front: shown(document.querySelector(hooks.front)), flying })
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
/** The R10 / B5 oracle over one watch; `flash`: the drop waits for the flash (an answer) or starts at once (a Skip). */
function assertLastExit({ samples, ghosts, acts }, { flash }, note) {
  assert.ok(ghosts.length > 0, note + ': precondition: the last exit played (drop copies): ' + show(ghosts))
  assert.ok(ghosts.every((g) => g.to !== null), note + ': every exit ended within the watch: ' + show(ghosts))
  assert.ok(acts.length > 0, note + ': precondition: the confirm / Skip was seen')
  const from = Math.min(...ghosts.map((g) => g.from)) - acts[0]
  if (flash) assert.ok(from >= FLASH.ms - FLASH.slackMs, note + ': the drop started ' + Math.round(from) + 'ms after the confirm, before the ' + FLASH.ms + 'ms flash')
  else assert.ok(from < FLASH.ms - FLASH.slackMs, note + ': a Skip drops at once (started after ' + Math.round(from) + 'ms)')
  const inFlight = samples.filter((s) => s.flying.length > 0)
  assert.ok(inFlight.length > 0, note + ': precondition: sampled in flight')
  const bad = inFlight.filter((s) => !s.root || s.flying.some((f) => !f.inRoot) || s.open !== '1')
  assert.deepEqual(bad.slice(0, 3), [], note + ': while an exit is in flight the window is mounted, the copy inside it, the deck still open')
  assert.deepEqual(inFlight.filter((s) => s.front).slice(0, 3), [], note + ': nothing surfaces while the last card drops (the live front is not shown)')
  const end = Math.max(...ghosts.map((g) => g.to))
  const gone = samples.find((s) => !s.root)
  assert.ok(gone, note + ': the window unmounts afterwards')
  assert.ok(gone.t >= end, note + ': unmounted at ' + Math.round(gone.t) + 'ms, before the exit ended at ' + Math.round(end) + 'ms')
  assert.notEqual(samples.at(-1).open, '1', note + ': the deck is no longer open at the end')
}
/** Confirm on the card without waiting for the deck to move on (the watch measures it). */
const enter = async (d, text) => { await d.replace(text); await d.key('Enter') }
const LAST_ROWS = Object.freeze([
  ['a single card, answered', 1, async (d) => enter(d, 'FBTEST-LAST one'), true],
  ['a single card, skipped', 1, async (d) => d.clickOn(HOOK.skip), false],
  ['two cards, the second answered last', 2, async (d) => enter(d, 'FBTEST-LAST two'), true, async (d) => answer(d, 'FBTEST-LAST first')],
  ['two cards, the second skipped last', 2, async (d) => d.clickOn(HOOK.skip), false, async (d) => answer(d, 'FBTEST-LAST first')],
])
for (const [row, n, act, flash, before] of LAST_ROWS) {
  deckCase('DECK-LAST-ST-01', row, 'R10 / B5: ' + row + ' → ' + (flash ? 'the border flash, then' : 'at once') + ' the last card drops inside the still-mounted window (the deck still open), nothing surfacing in its place; only after the drop ends is the window unmounted and the deck closed', async (t) => {
    const d = await opened(t, deckFrame(freeCards(n, 'FBTEST-LAST')))
    // The earlier card's own drop ends first: the watch then sees only the last card's exit.
    if (before) { await before(d); await sleep(EXIT.watchMs); await frontSteady(d) }
    const watch = await watchLast(d, () => act(d))
    assertLastExit(watch, { flash }, row)
    const s = await d.state()
    assert.equal(s.deck, null)
    assert.equal(s.pile?.done, WORDS.done(n), show(s.pile))
  })
}

// ============================================================================ B the answered card's flash and slide
/**
 * B2–B6. The flash is the one edge flash class (HOOK.flash) on the front card's body, its outline soft green; its
 * duration is MOTION.flash.ms (client.asks-resources.js), restated here. The slide reuses the manual switch: the same
 * drop copies (ghost classes) moving straight down.
 */
const FLASH = Object.freeze({ ms: 520, slackMs: 120, watchMs: 2400, sampleMs: 16, quietMs: 1500 })
/** Page-side: every frame the live front (key, shown), its body's flash and outline colour, the composer copy's flash, each exit copy's top; the confirm / Skip / switch times; the removed fling classes. */
const FLASH_PROBE = String(function installFlashProbe(hooks, sampleMs, capMs) {
  const t0 = performance.now()
  const now = () => performance.now() - t0
  const samples = [], acts = [], removed = []
  const ghosts = new Map()
  const onAct = (e) => {
    const el = e.target instanceof Element ? e.target : null
    if (!el) return
    if (e.type === 'keydown' && e.key === 'Enter' && !e.shiftKey && el.closest(hooks.composer)) acts.push({ t: now(), kind: 'confirm' })
    if (e.type !== 'click') return
    const kind = el.closest(hooks.send) ? 'confirm' : el.closest(hooks.skip) ? 'skip' : el.closest(hooks.next) || el.closest(hooks.prev) || el.closest(hooks.tab) ? 'switch' : null
    if (kind) acts.push({ t: now(), kind })
  }
  document.addEventListener('keydown', onAct, true)
  document.addEventListener('click', onAct, true)
  const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const tick = () => {
    const t = now()
    const front = document.querySelector(hooks.front)
    const body = document.querySelector(hooks.frontBody)
    const cmp = document.querySelector(hooks.cmpCard)
    for (const g of document.querySelectorAll('.' + hooks.ghost)) {
      if (!ghosts.has(g)) ghosts.set(g, { key: g.getAttribute('data-key'), classes: [...g.classList].sort(), from: t, tops: [] })
      if (g.isConnected) ghosts.get(g).tops.push(g.getBoundingClientRect().top)
    }
    for (const name of hooks.removedExit) if (document.querySelector('.' + name)) removed.push(name)
    samples.push({
      t, front: front?.getAttribute('data-fishball-deck-card') ?? null, frontShown: shown(front),
      flash: !!body?.classList.contains(hooks.flash), outline: body ? getComputedStyle(body).outlineColor : null,
      cmpFlash: !!cmp?.classList.contains(hooks.flash), cmpOutline: cmp ? getComputedStyle(cmp).outlineColor : null,
    })
    if (t < capMs) setTimeout(tick, sampleMs)
  }
  tick()
  window.flashProbe = { read: () => ({ samples, acts, removed, ghosts: [...ghosts.values()] }) }
})
/** A page showing `frame` with the deck open (after `options.before(d)`), then the flash probe installed. */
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
  const t = String(text ?? '')
  const n = t.match(/-?[\d.]+/g)?.map(Number) ?? []
  if (/^oklab\(/.test(t)) return [...oklabToRgb(n[0], n[1], n[2]), n[3] ?? 1]
  if (/^oklch\(/.test(t)) { const h = (n[2] * Math.PI) / 180; return [...oklabToRgb(n[0], n[1] * Math.cos(h), n[1] * Math.sin(h)), n[3] ?? 1] }
  if (/^color\(/.test(t)) return [n[0], n[1], n[2], n[3] ?? 1]
  return [n[0] / 255, n[1] / 255, n[2] / 255, n[3] ?? 1]
}
/** B2 "soft green": the most visible sampled outline is green (its green channel above red and blue). */
function assertGreen(outlines, note) {
  const colours = outlines.map(rgbaOf).filter(([, , , a]) => a > 0)
  assert.ok(colours.length > 0, note + ': the flash shows a coloured outline: ' + show(outlines.slice(0, 5)))
  const [r, g, b] = colours.sort((x, y) => y[3] - x[3])[0]
  assert.ok(g > r && g > b, note + ': the flash is green: ' + show([r, g, b]) + ' from ' + show(outlines.find((o) => rgbaOf(o)[3] > 0)))
}
const ROTATION = Object.freeze({ confirm: Object.freeze([['Enter', (d) => d.key('Enter')], ['the arrow', (d) => d.clickOn(HOOK.send)]]) })

for (const [way, press] of ROTATION.confirm) {
  deckCase('DECK-FLASH-ST-01', 'confirm by ' + way, 'B1/B2: three cards; the front confirmed by ' + way + ' → the block holds the answer at once (the card still in front); the front body flashes (the flash class, a green outline) at once; only after the ' + FLASH.ms + 'ms flash a drop copy of it moves straight down, carrying the same classes as a manual switch\'s copy; the next card surfaces; no fling, no stamp', async (t) => {
    const cards = freeCards(3, 'FBTEST-FL')
    const [[c0, q0], [c1, q1]] = cards.map((c) => [c, c.questions[0]])
    const d = await flashDeck(t, deckFrame(cards))
    await d.replace('FBTEST answered')
    await press(d)
    const draft = await draftNow(d)
    const early = await flashRead(d)
    assert.equal(early.samples.at(-1).front, entryKey(c0), 'precondition: read while the answered card is still in front')
    assert.ok(draft.includes(headerOf(c0, q0) + BLOCK.newline + 'FBTEST answered'), 'the answer is in the block at once: ' + show(draft))
    await sleep(FLASH.watchMs)
    const { samples, acts, removed, ghosts } = await flashRead(d)
    const at = acts.find((a) => a.kind === 'confirm')?.t
    assert.ok(at !== undefined, 'precondition: the confirm was seen')
    const flashing = samples.filter((s) => s.flash && s.t >= at)
    assert.ok(flashing.length > 0, 'the front body flashes')
    assert.ok(flashing[0].t - at < FLASH.slackMs, 'the flash starts at the confirm (after ' + Math.round(flashing[0].t - at) + 'ms)')
    assert.ok(flashing.every((s) => s.front === entryKey(c0)), 'it is the answered card that flashes')
    assertGreen(flashing.map((s) => s.outline), way)
    const drops = ghosts.filter((g) => g.key === entryKey(c0))
    assert.ok(drops.length > 0, 'a drop copy of the answered card: ' + show(ghosts.map((g) => g.key)))
    const from = Math.min(...drops.map((g) => g.from)) - at
    assert.ok(from >= FLASH.ms - FLASH.slackMs, 'the slide starts only after the flash (' + Math.round(from) + 'ms < ' + FLASH.ms + 'ms)')
    assert.ok(drops.some((g) => g.tops.length > 1 && g.tops.at(-1) > g.tops[0]), 'the copy moves down: ' + show(drops.map((g) => g.tops.slice(0, 2).concat(g.tops.slice(-1)))))
    assert.deepEqual(removed, [], 'no fling, no stamp')
    assert.equal(samples.at(-1).front, entryKey(c1), 'the next card surfaced')
    const s = await d.state()
    assert.equal(tickOf(s, entryKey(c0)), true, 'the answered card is behind with ✓')
    await assertDraft(d, draftOf([[c0, q0, 'FBTEST answered']], [c1, q1]))
    // The control: a manual switch's drop copy carries the same classes (the switch animation is reused).
    const mark = ghosts.length
    await d.clickOn(HOOK.next)
    await sleep(FLASH.quietMs)
    const switched = (await flashRead(d)).ghosts.slice(mark)
    assert.ok(switched.length > 0, 'precondition: the switch dropped a copy')
    assert.deepEqual(drops[0].classes, switched[0].classes, 'the answer\'s copy is the switch\'s')
  })
}

/** B3 DT: what is done while the flash is pending → the deck rotates once. [row, act, the front after it, whether ‹ › / tab moved it]. */
const DURING = Object.freeze([
  ['a second Enter', (d) => d.key('Enter'), 1],
  ['the arrow', (d) => d.clickOn(HOOK.send), 1],
  ['Skip', (d) => d.clickOn(HOOK.skip), 1],
  ['›', (d) => d.clickOn(HOOK.next), 1],
  ['a tab click on the third card', async (d, cards) => { const p = await tabSpot(d, entryKey(cards[2])); assert.ok(p, 'precondition: its tab is reachable'); await d.click(p.x, p.y) }, 2],
])
for (const [row, act, front] of DURING) {
  deckCase('DECK-FLASH-ST-02', row + ' during the flash', 'B3: three cards; Enter confirms the first, then ' + row + ' while its flash is pending → one rotation only: card ' + (front + 1) + ' in front and staying there after the flash and the drop; the first answered (✓), the second neither answered nor skipped', async (t) => {
    const cards = freeCards(3, 'FBTEST-DUR')
    const [[c0, q0], [c1, q1]] = cards.map((c) => [c, c.questions[0]])
    const d = await flashDeck(t, deckFrame(cards), { width: GEOM.wide })
    await d.replace('FBTEST once')
    await d.key('Enter')
    await act(d, cards)
    await sleep(FLASH.watchMs)
    const { acts } = await flashRead(d)
    assert.ok(acts.length >= 2 && acts[1].t - acts[0].t < FLASH.ms, 'precondition: the second act came during the flash: ' + show(acts))
    const s = await settled(d)
    assert.equal(s.deck.front.key, entryKey(cards[front]), 'one rotation: ' + show(order(s)))
    assert.equal(s.deck.count, (front + 1) + ' / 3')
    assert.equal(tickOf(s, entryKey(c0)), true, 'the first is answered')
    const second = front === 1 ? draftOf([[c0, q0, 'FBTEST once']], [c1, q1]) : draftOf([[c0, q0, 'FBTEST once']], [cards[2], cards[2].questions[0]])
    await assertDraft(d, second, 'the second card is neither answered nor skipped')
  })
}

deckCase('DECK-FLASH-ST-03', 'Skip slides at once', 'B4: Skip on the front → no flash on it; its drop copy starts at once (before the flash duration); the next card surfaces; the block holds [skip]', async (t) => {
  const cards = freeCards(2, 'FBTEST-SK')
  const [[c0, q0], [c1, q1]] = cards.map((c) => [c, c.questions[0]])
  const d = await flashDeck(t, deckFrame(cards))
  await d.clickOn(HOOK.skip)
  await sleep(FLASH.watchMs)
  const { samples, acts, ghosts, removed } = await flashRead(d)
  const at = acts.find((a) => a.kind === 'skip')?.t
  assert.ok(at !== undefined, 'precondition: the Skip was seen')
  assert.deepEqual(samples.filter((s) => s.flash && s.t >= at).slice(0, 2), [], 'no flash on a Skip')
  const drops = ghosts.filter((g) => g.key === entryKey(c0))
  assert.ok(drops.length > 0, 'a drop copy of the skipped card')
  assert.ok(Math.min(...drops.map((g) => g.from)) - at < FLASH.ms - FLASH.slackMs, 'the slide starts at once')
  assert.deepEqual(removed, [])
  assert.equal(samples.at(-1).front, entryKey(c1))
  await assertDraft(d, draftOf([[c0, q0, BLOCK.skip]], [c1, q1]))
})

deckCase('DECK-FLASH-EP-01', 'reduced motion', 'B6: with prefers-reduced-motion: reduce, Enter confirms and the next card is in front at once (no wait for the flash)', async (t) => {
  const cards = freeCards(2, 'FBTEST-RM')
  const d = await flashDeck(t, deckFrame(cards), { before: (x) => x.reduceMotion() })
  assert.equal(await d.run('matchMedia("(prefers-reduced-motion: reduce)").matches'), true, 'precondition: reduced motion')
  await d.replace('FBTEST reduced')
  await d.key('Enter')
  await sleep(FLASH.quietMs)
  const { samples, acts } = await flashRead(d)
  const at = acts.find((a) => a.kind === 'confirm')?.t
  assert.ok(at !== undefined, 'precondition: the confirm was seen')
  const surfaced = samples.find((s) => s.t >= at && s.front === entryKey(cards[1]))
  assert.ok(surfaced, 'the next card surfaced')
  assert.ok(surfaced.t - at < FLASH.ms - FLASH.slackMs, 'at once (after ' + Math.round(surfaced.t - at) + 'ms, the flash being ' + FLASH.ms + 'ms)')
})

deckCase('DECK-FLASH-EP-02', 'one shared flash', 'B2: the pick flash on the composer copy and the answered card\'s border flash are the same flash class, each in its own colour (the pick in the question\'s kind colour, the answer in green)', async (t) => {
  const cards = [qCard([single('q', 'FBTEST-SH which?', ['North', 'South'])]), qCard([free('q', 'FBTEST-SH other?')])]
  const d = await flashDeck(t, deckFrame(cards))
  await d.clickOn(HOOK.option('North'))
  await sleep(FLASH.ms + FLASH.slackMs)
  await capture(d)
  await sleep(FLASH.quietMs)
  const { samples } = await flashRead(d)
  const picks = samples.filter((s) => s.cmpFlash).map((s) => s.cmpOutline)
  const answers = samples.filter((s) => s.flash).map((s) => s.outline)
  assert.ok(picks.length > 0, 'the pick flashes the composer copy with the flash class')
  assert.ok(answers.length > 0, 'the answer flashes the card body with the flash class')
  assertGreen(answers, 'the answer')
  const visible = (list) => list.map(rgbaOf).filter(([, , , a]) => a > 0).sort((x, y) => y[3] - x[3])[0]
  assert.notDeepEqual(visible(picks)?.slice(0, 3), visible(answers)?.slice(0, 3), 'each use its own colour')
})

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
  deckCase('DECK-GEOM-BVA-01', 'width ' + width, 'R5: at a ' + width + 'px column the window pairs two tabs per row iff (its width − 2·side) ≥ 440 with side 8px below 600px and 16px from 600px, is marked narrow iff its width < 600, and keeps the front card that side padding from its sides', async (t) => {
    const d = await opened(t, deckFrame(freeCards(6, 'FBTEST-W')), { width })
    const s = await d.state()
    const g = await geometry(d)
    const w = g.root.width
    t.diagnostic('window width ' + w)
    const pad = w < GEOM.narrowBelow ? GEOM.narrowPad : GEOM.sidePad
    assert.equal(s.deck.pair, w - 2 * pad >= GEOM.pairContent, 'pairing at ' + w + 'px (content ' + (w - 2 * pad) + 'px)')
    assert.equal(s.deck.narrow, w < GEOM.narrowBelow, 'narrow at ' + w + 'px')
    assert.ok(Math.abs(g.front.box.left - g.root.left - pad) <= GEOM.epsilon, 'left side padding ' + (g.front.box.left - g.root.left) + ' ≠ ' + pad)
    assert.ok(Math.abs(g.root.right - g.front.box.right - pad) <= GEOM.epsilon, 'right side padding ' + (g.root.right - g.front.box.right) + ' ≠ ' + pad)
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

deckCase('DECK-GEOM-01', 'sheet height', 'R5: section.fb-deck-sheet is as tall as the distance from the closest [data-conversation-scroll] ancestor\'s top to the seat\'s top', async (t) => {
  const d = await opened(t, deckFrame(freeCards(3, 'FBTEST-SHEET')))
  const g = await geometry(d)
  assert.ok(g.sheet && g.scroll, 'sheet and scroll ancestor: ' + show(g))
  const expected = g.root.top - g.scroll.top
  assert.ok(Math.abs(g.sheet.height - expected) <= GEOM.epsilon, 'sheet ' + g.sheet.height + ' vs ' + expected)
})

// ============================================================================ R5 the window height (design v5 ①, v4 ④)
// Contract: while open, the <section> sheet's inline height is max(0, round(root.top − scrollArea.top)) px, the
// scroll area being the root's closest [data-conversation-scroll] ancestor (reference top 0 without one).
// Measured on mount; re-measured on a root resize, a scroll-area resize, window 'resize' and a scroll event on
// the scroll area (the seat can move without any size change: DSH clamps scrollTop after the window opened).
// After the window closes, scroll events on the scroll area reach nothing.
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
const HEIGHT_PROBE = String(function installHeightProbe(spec, hooks, step) {
  const area = document.getElementById(spec.ids.scroll)
  // The deck (open window included) is drawn by the dock entry (approach D): the seat that moves is the dock's.
  const seat = document.getElementById(spec.ids.dock)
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
    const raw = r.getBoundingClientRect().top - (ref ? ref.getBoundingClientRect().top : 0)
    return { inline: r.querySelector(hooks.sheet)?.style.height ?? null, raw, expected: Math.max(0, Math.round(raw)) + 'px' }
  }
  const grow = (el, prop) => { el.style[prop] = (el.getBoundingClientRect().height + step) + 'px' }
  window.heightProbe = {
    measure,
    listeners: () => listeners.length,
    /** Move the seat (no size change, no event) so that root.top − reference top = distance; answers the new distance. */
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
  await d.run('(' + HEIGHT_PROBE + ')(' + show(d.spec) + ',' + show(HOOK) + ',' + HEIGHT.step + '), true')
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

deckCase('DECK-HEIGHT-ST-01', 'open', 'R5 height: on open the sheet\'s inline height is round(root.top − scroll area top) px', async (t) => {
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
  deckCase('DECK-HEIGHT-ST-02', row, 'R5 height: the seat moves up ' + HEIGHT.move + 'px without a size change → the height stays stale; then a ' + row + ' → re-measured', async (t) => {
    const d = await heightDeck(t)
    const before = await assertMeasured(d, 'on open')
    await place(d, before.raw - HEIGHT.move)
    const stale = await assertStays(d, before.inline, 'a move alone does not re-measure')
    assert.notEqual(stale.expected, before.inline, 'precondition: the move changed the contract height: ' + show(stale))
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
  deckCase('DECK-HEIGHT-BVA-01', 'distance ' + distance, 'R5 height: root.top − scroll area top = ' + distance + 'px, then a scroll event → ' + px + 'px (rounded, never negative)', async (t) => {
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
    const top = await d.run('document.querySelector(' + show(HOOK.deck) + ').getBoundingClientRect().top')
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

deckCase('DECK-HEIGHT-ST-05', 'field reopen', 'R5 height (the field defect): open → close ⌄ → a draft in DSH\'s composer, the seat ' + HEIGHT.raise + 'px higher → reopen: measured there; the seat moves back down without a size change and a scroll event arrives → corrected to the first height', async (t) => {
  const d = await heightDeck(t)
  const first = await assertMeasured(d, 'first open')
  assert.ok(first.raw > HEIGHT.raise, 'precondition: room for the raise: ' + show(first))
  await d.clickOn(HOOK.close)
  assert.equal((await until(d, (x) => x.deck === null)).deck, null, 'closed')
  await d.run('(() => { const a = document.querySelector("[data-fbtest-default-composer] textarea"); a.focus(); return true })()')
  await d.tab.type('FBTEST draft in DSH composer')
  await d.run('heightProbe.shift(-' + HEIGHT.raise + '), true')
  await d.openDeck()
  const reopened = await assertMeasured(d, 'reopened with the seat higher')
  assert.notEqual(reopened.inline, first.inline, 'measured anew on reopen, not the first height')
  await d.run('heightProbe.shift(' + HEIGHT.raise + '), true')
  await d.settle()
  await assertStays(d, reopened.inline, 'the move down alone changes nothing')
  await fire(d, 'scroll')
  const corrected = await assertMeasured(d, 'after the scroll event')
  assert.equal(corrected.inline, first.inline, 'back to the first height')
  assert.deepEqual(await d.errors(), [])
})

deckCase('DECK-HEIGHT-ST-06', 'unmount', 'R5 height: open adds a scroll listener on the scroll area; close ⌄ removes it, and later moves and scroll events raise no error', async (t) => {
  const d = await heightPage(t)
  const baseline = await d.run('heightProbe.listeners()')
  await d.openDeck()
  assert.ok(await d.run('heightProbe.listeners()') > baseline, 'open: a scroll listener on the scroll area')
  await d.clickOn(HOOK.close)
  assert.equal((await until(d, (x) => x.deck === null)).deck, null, 'closed')
  assert.equal(await d.run('heightProbe.listeners()'), baseline, 'close: the scroll listener is gone')
  await d.run('heightProbe.shift(-' + HEIGHT.move + '), true')
  await fire(d, 'scroll')
  await sleep(HEIGHT.quietMs)
  assert.equal(await measure(d), null, 'no window')
  assert.deepEqual(await d.errors(), [])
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
/** Page-side: a point of `key`'s own tab that is the top element there (its centre when visible), or null. */
const TAB_SPOT = String(function tabSpot(key) {
  const layer = [...document.querySelectorAll('.fb-deck-layer.fb-deck-back')].find((el) => el.getAttribute('data-key') === key)
  const tab = layer?.querySelector('.fb-deck-tab')
  if (!tab) return null
  const r = tab.getBoundingClientRect()
  const mine = (x, y) => document.elementFromPoint(x, y)?.closest('.fb-deck-tab') === tab
  const c = { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  if (mine(c.x, c.y)) return c
  for (let y = r.top + 1; y < r.bottom; y += 2) for (let x = r.left + 2; x < r.right; x += 8) if (mine(x, y)) return { x, y }
  return null
})
const tabSpot = (d, key) => d.run('(' + TAB_SPOT + ')(' + JSON.stringify(key) + ')')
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

  deckCase('DECK-HIT-EP-02', mode + ' outside does not select', 'R6 (' + mode + '): a click beside a back tab, above it or on the window background where no card\'s own tab or body is under the pointer changes neither the front nor n / N', async (t) => {
    const d = await opened(t, deckFrame(freeCards(n, 'FBTEST-NOSEL')), { width })
    await steady(d)
    const g = await geometry(d)
    const candidates = g.layers.flatMap((L) => outsidePoints(L, g.sheet).map((p) => ({ ...p, depth: L.depth })))
    candidates.push({ where: 'window background', x: g.sheet.left + GEOM.edge, y: g.sheet.top + GEOM.edge, depth: 0 })
    const wrong = []
    let tried = 0
    for (const p of candidates) {
      if (await ownerAt(d, p) !== null) continue
      tried += 1
      const before = await settled(d)
      await d.click(p.x, p.y)
      const after_ = await settled(d)
      if (after_.deck?.front?.key !== before.deck.front.key || after_.deck?.count !== before.deck.count) wrong.push({ point: p.where, depth: p.depth, x: Math.round(p.x), y: Math.round(p.y), from: before.deck.front.key, to: after_.deck?.front?.key })
    }
    t.diagnostic(tried + ' empty points clicked')
    assert.ok(tried > 0, 'precondition: an empty point exists')
    assert.deepEqual(wrong, [], 'a click outside every card selected one')
  })
}

for (const [mode, width, n, depths] of [['paired', GEOM.wide, 5, [1, 2, 3, 4]], ['single', GEOM.singleColumn, 4, [1, 3]]]) {
  for (const depth of depths) {
    deckCase('DECK-HIT-ST-02', mode + ' click depth ' + depth, 'R6 (' + mode + '): a click on the tab of the card at depth ' + depth + ' makes it the front (n / N follows) and moves the ' + depth + ' card(s) in front of it to the back, in order', async (t) => {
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
      assert.equal(s.deck.count, (depth + 1) + ' / ' + n)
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


// ============================================================================ R7 answering
deckCase('DECK-ANS-DT-01', 'single choice', 'R7: single choice — a click on an option puts its label in the composer copy (radio, checked); another option replaces it; editing "Stable" to "Stable, but" unchecks it', async (t) => {
  const d = await opened(t, deckFrame([qCard([single('q', 'FBTEST-S which branch?', ['Preview', 'Stable'])])]))
  const checked = pickedLabels
  let s = await d.state()
  assert.deepEqual(s.deck.front.options.map((o) => o.role), ['radio', 'radio'])
  assert.deepEqual(checked(s), [], 'nothing pre-selected')
  await d.clickOn(HOOK.option('Preview'))
  s = await d.state()
  assert.equal(s.deck.composer.value, 'Preview')
  assert.deepEqual(checked(s), ['Preview'])
  await d.clickOn(HOOK.option('Stable'))
  s = await d.state()
  assert.equal(s.deck.composer.value, 'Stable', 'single choice replaces the text')
  assert.deepEqual(checked(s), ['Stable'])
  await d.replace('Stable, but')
  s = await d.state()
  assert.equal(s.deck.composer.value, 'Stable, but')
  assert.deepEqual(checked(s), [], 'an edited text no longer equals the label')
  assert.equal((await d.posts()).length, 0)
})

deckCase('DECK-ANS-DT-02', 'multiple choice', 'R7: multi choice — clicks toggle labels in a ", "-separated list (Lint → "Lint"; Smoke tests → "Lint, Smoke tests"; Lint again → "Smoke tests"); checkboxes checked while listed', async (t) => {
  const d = await opened(t, deckFrame([qCard([multi('q', 'FBTEST-M which checks?', ['Lint', 'Smoke tests'])])]))
  const checked = pickedLabels
  assert.deepEqual((await d.state()).deck.front.options.map((o) => o.role), ['checkbox', 'checkbox'])
  for (const [label, value, on] of [['Lint', 'Lint', ['Lint']], ['Smoke tests', 'Lint, Smoke tests', ['Lint', 'Smoke tests']], ['Lint', 'Smoke tests', ['Smoke tests']]]) {
    await d.clickOn(HOOK.option(label))
    const s = await d.state()
    assert.equal(s.deck.composer.value, value, 'after ' + label)
    assert.deepEqual(checked(s), on, 'after ' + label)
  }
})

/**
 * Option labels of the multi-select fix (the lead, 2026-12-11): labels holding the ", " separator, a label that is a
 * prefix of another, labels with leading / trailing spaces (core accepts them) and a single-select comma label.
 */
const CHOICE = Object.freeze({
  comma: Object.freeze(['Yes, ship it', 'No', 'Later, maybe']),
  prefix: Object.freeze(['Yes', 'Yes, ship it']),
  spaced: Object.freeze([' Red', 'Blue ', 'Green']),
  proceed: Object.freeze(['Yes, proceed', 'No']),
  separator: ', ',
})
const [SHIP, NO, LATER] = CHOICE.comma
const [YES] = CHOICE.prefix
const [RED, BLUE] = CHOICE.spaced
const [PROCEED] = CHOICE.proceed
// ST of the multi-select toggles: every click flips one option; after each, the picked options are exactly those
// clicked an odd number of times and the composer copy lists them in option order joined by ", ".
const TOGGLES = Object.freeze([
  ['comma labels, on then off', CHOICE.comma, [SHIP, LATER, NO, SHIP, LATER, NO]],
  ['comma labels, another order', CHOICE.comma, [LATER, NO, SHIP, NO]],
  ['a label prefix of another', CHOICE.prefix, [SHIP, YES, SHIP, YES]],
])
for (const [row, labels, clicks] of TOGGLES) {
  deckCase('DECK-ANS-ST-05', row, 'R7 (multi-select fix): options ' + show(labels) + ', clicks ' + show(clicks) + ' → after each click the checked options are exactly those clicked an odd number of times, and the composer copy lists them in option order joined by ", "', async (t) => {
    const d = await opened(t, deckFrame([qCard([multi('q', 'FBTEST-TOGGLE ' + row + '?', labels)])]))
    for (const [i, label] of clicks.entries()) {
      await pick(d, [label])
      const on = toggled(labels, clicks.slice(0, i + 1))
      const s = await d.state()
      assert.deepEqual(pickedLabels(s), on, 'checked after click ' + (i + 1) + ' (' + label + ')')
      assert.equal(s.deck.composer.value, on.join(CHOICE.separator), 'text after click ' + (i + 1) + ' (' + label + ')')
    }
  })
}

/**
 * The pick warning (R6, the owner's rule "丢字二次确认", 2026-12-11; reported broken for single-select). ST: each
 * row is a sequence of steps on the front card, each followed by what the front shows: whether ONE warning
 * (the language's words) is up, the field's text, and the checked options. `labelsOnly` (where which options
 * stay checked is not specified) asks only that the text be exactly the checked labels, `has` among them.
 * "Typed" (BVA / EP): single-select — non-blank and not exactly (trimmed) one option's label; multi-select —
 * any comma-separated item that is not an option label (labels may hold ", ").
 */
const PICKS = Object.freeze({ labels: Object.freeze(['Lint', 'Smoke tests', 'Docs']), notes: 'FBTEST notes', more: 'FBTEST notes more', extra: 'Lint, FBTEST extra', edited: 'FBTEST edited in the composer' })
const [LINT, SMOKE] = PICKS.labels
const STEP = Object.freeze({
  type: (text) => ['type', text], click: (label) => ['click', label], next: ['next'], prev: ['prev'], tab: ['tab'],
  /** The user edits the answer in DSH's composer block (adoption): `from` → `to` in the draft. */
  adopt: (from, to) => ['adopt', [from, to]],
})
const warned = (value, picked = []) => ({ warn: true, value, picked })
const applied = (value, picked) => ({ warn: false, value, picked })
const ofLabels = (picked) => applied(picked.join(CHOICE.separator), picked)
const typed = (value) => ({ warn: false, value })
const WARN_ROWS = Object.freeze([
  // multi-select
  ['multi: free text, the same option twice', 'en', multi, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), warned(PICKS.notes)], [STEP.click(LINT), ofLabels([LINT])]]],
  ['multi: free text, the same option twice (zh)', 'zh', multi, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), warned(PICKS.notes)], [STEP.click(LINT), ofLabels([LINT])]]],
  ['multi: empty, then only picked labels: no warning', 'en', multi, [
    [STEP.click(LINT), ofLabels([LINT])], [STEP.click(SMOKE), ofLabels([LINT, SMOKE])], [STEP.click(LINT), ofLabels([SMOKE])]]],
  ['multi: spaces only is not typed', 'en', multi, [
    [STEP.type('   '), typed('   ')], [STEP.click(LINT), { warn: false, labelsOnly: true, has: LINT }]]],
  ['multi: picked labels plus typed text', 'en', multi, [
    [STEP.click(LINT), ofLabels([LINT])], [STEP.type(PICKS.extra), typed(PICKS.extra)],
    [STEP.click(SMOKE), { warn: true, value: PICKS.extra }], [STEP.click(SMOKE), { warn: false, labelsOnly: true, has: SMOKE }]]],
  ['multi: labels holding ", " typed exactly are not typed text', 'en', multi, [
    [STEP.type(CHOICE.comma[0] + CHOICE.separator + CHOICE.comma[2]), typed(CHOICE.comma[0] + CHOICE.separator + CHOICE.comma[2])],
    [STEP.click(CHOICE.comma[1]), ofLabels([...CHOICE.comma])]], CHOICE.comma],
  ['multi: typing removes the warning', 'en', multi, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), warned(PICKS.notes)],
    [STEP.type(PICKS.more), typed(PICKS.more)], [STEP.click(LINT), warned(PICKS.more)], [STEP.click(LINT), ofLabels([LINT])]]],
  ['multi: another option moves the warning', 'en', multi, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), warned(PICKS.notes)],
    [STEP.click(SMOKE), warned(PICKS.notes)], [STEP.click(SMOKE), ofLabels([SMOKE])]]],
  ['multi: moved, then back to the first option', 'en', multi, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), warned(PICKS.notes)], [STEP.click(SMOKE), warned(PICKS.notes)],
    [STEP.click(LINT), warned(PICKS.notes)], [STEP.click(LINT), ofLabels([LINT])]]],
  ['multi: switching cards removes the warning', 'en', multi, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), warned(PICKS.notes)],
    [STEP.next, applied('', [])], [STEP.prev, applied(PICKS.notes, [])], [STEP.click(LINT), warned(PICKS.notes)], [STEP.click(LINT), ofLabels([LINT])]]],
  // single-select (the owner's report)
  ['single: free text, the same option twice', 'en', single, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), warned(PICKS.notes)], [STEP.click(LINT), applied(LINT, [LINT])]]],
  ['single: free text, the same option twice (zh)', 'zh', single, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), warned(PICKS.notes)], [STEP.click(LINT), applied(LINT, [LINT])]]],
  ['single: empty, then a label replaced by a label: no warning', 'en', single, [
    [STEP.click(LINT), applied(LINT, [LINT])], [STEP.click(SMOKE), applied(SMOKE, [SMOKE])]]],
  ['single: spaces only is not typed', 'en', single, [
    [STEP.type('   '), typed('   ')], [STEP.click(LINT), applied(LINT, [LINT])]]],
  ['single: a label typed with spaces around is not typed', 'en', single, [
    [STEP.type('  ' + SMOKE + ' '), typed('  ' + SMOKE + ' ')], [STEP.click(LINT), applied(LINT, [LINT])]]],
  ['single: a label plus words is typed', 'en', single, [
    [STEP.type(LINT + ' please'), typed(LINT + ' please')], [STEP.click(LINT), warned(LINT + ' please')], [STEP.click(LINT), applied(LINT, [LINT])]]],
  ['single: another option moves the warning', 'en', single, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), warned(PICKS.notes)],
    [STEP.click(SMOKE), warned(PICKS.notes)], [STEP.click(SMOKE), applied(SMOKE, [SMOKE])]]],
  ['single: typing removes the warning', 'en', single, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), warned(PICKS.notes)],
    [STEP.type(PICKS.more), typed(PICKS.more)], [STEP.click(LINT), warned(PICKS.more)], [STEP.click(LINT), applied(LINT, [LINT])]]],
  ['single: ‹ › removes the warning', 'en', single, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), warned(PICKS.notes)],
    [STEP.next, applied('', [])], [STEP.prev, applied(PICKS.notes, [])], [STEP.click(LINT), warned(PICKS.notes)], [STEP.click(LINT), applied(LINT, [LINT])]]],
  ['single: a back tab removes the warning', 'en', single, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), warned(PICKS.notes)], [STEP.tab, applied('', [])],
    [STEP.tab, applied(PICKS.notes, [])], [STEP.click(LINT), warned(PICKS.notes)], [STEP.click(LINT), applied(LINT, [LINT])]]],
  ['single: adoption removes the warning', 'en', single, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), warned(PICKS.notes)],
    [STEP.adopt(PICKS.notes, PICKS.edited), typed(PICKS.edited)], [STEP.click(LINT), warned(PICKS.edited)], [STEP.click(LINT), applied(LINT, [LINT])]]],
])
/** Do one step of a WARN_ROWS sequence on the deck. */
async function stepOn(d, [kind, arg]) {
  if (kind === 'type') await d.replace(arg)
  else if (kind === 'click') await pick(d, [arg])
  else if (kind === 'tab') {
    const s = await settled(d)
    const p = await tabSpot(d, s.deck.backs[0].key)
    assert.ok(p, 'precondition: a back tab is reachable')
    await d.click(p.x, p.y)
    await settled(d)
  } else if (kind === 'adopt') {
    const [from, to] = arg
    const end = Date.now() + 3000
    let draft = await draftNow(d)
    while (!draft.includes(from) && Date.now() < end) { await sleep(30); draft = await draftNow(d) }
    assert.ok(draft.includes(from), 'precondition: the block holds ' + show(from) + ': ' + show(draft))
    await d.setDraft(draft.replace(from, to))
  } else await d.clickOn(HOOK[kind])
}
for (const [row, lang, make, steps, labels = PICKS.labels] of WARN_ROWS) {
  deckCase('DECK-ANS-ST-06', row, 'R6 (pick warning, ' + lang + '): ' + steps.map(([[kind, arg], want]) => kind + (arg === undefined ? '' : ' ' + show(arg)) + ' → ' + (want.warn ? 'warning' : 'no warning') + (want.value === undefined ? '' : ', text ' + show(want.value))).join('; '), async (t) => {
    const d = await opened(t, deckFrame([qCard([make('q', 'FBTEST-WARN ' + row + '?', labels)]), qCard([make('q', 'FBTEST-WARN other?', labels)])]), { lang })
    for (const [i, [step, want]] of steps.entries()) {
      await stepOn(d, step)
      const s = await d.state()
      const at = 'after step ' + (i + 1) + ' (' + step.map((x) => (typeof x === 'string' ? x : show(x))).join(' ') + ')'
      const { warnings, options } = s.deck.front
      assert.equal(warnings.length, want.warn ? 1 : 0, at + ': warnings ' + show(warnings))
      if (want.warn) assert.ok(warnings[0].text.includes(WORDS.pickWarning[lang]), at + ': ' + warnings[0].text)
      if (want.value !== undefined) assert.equal(s.deck.composer.value, want.value, at + ': text')
      if (want.picked !== undefined) assert.deepEqual(pickedLabels(s), want.picked, at + ': checked')
      if (want.labelsOnly) {
        assert.equal(s.deck.composer.value, pickedLabels(s).join(CHOICE.separator), at + ': only the checked labels ' + show(options))
        assert.ok(pickedLabels(s).includes(want.has), at + ': ' + want.has + ' checked')
      }
    }
  })
}

deckCase('DECK-ANS-ST-01', 'Enter confirms', 'R2/R7/A4: Enter with text confirms the front question: the card slides down (B) and goes behind with ✓ on its tab, the next unanswered card is the front with its own empty field; DSH\'s draft holds the answered section, then the new front\'s header with nothing under it; nothing is POSTed', async (t) => {
  const cards = freeCards(3, 'FBTEST-CAP')
  const d = await opened(t, deckFrame(cards))
  await answer(d, 'FBTEST captured')
  const s = await d.state()
  assert.equal(s.deck.composer.value, '')
  assert.equal(s.deck.front.key, entryKey(cards[1]))
  const back = s.deck.backs.find((b) => b.key === entryKey(cards[0]))
  assert.ok(back, 'the answered card is behind: ' + show(s.deck.backs))
  assert.ok(back.tab.includes(WORDS.tick), 'its tab shows ✓: ' + back.tab)
  assert.equal(s.deck.backs.at(-1).key, entryKey(cards[0]), 'at the back')
  await assertDraft(d, draftOf([[cards[0], cards[0].questions[0], 'FBTEST captured']], [cards[1], cards[1].questions[0]]), 'the section, then the expanded front\'s header')
  await assertNoSendPort(d, 'Enter')
})

for (const [label, text] of [['empty', ''], ['spaces', '   ']]) {
  deckCase('DECK-ANS-BVA-01', label, 'R2/A4: ' + label + ' text: Enter and the arrow confirm nothing (front unchanged, no ✓); the draft holds only the front\'s header with nothing but blanks under it (no answer)', async (t) => {
    const cards = freeCards(2, 'FBTEST-BLANK')
    const d = await opened(t, deckFrame(cards))
    if (text) await d.type(text)
    await d.key('Enter')
    await d.clickOn(HOOK.send).catch(() => {})
    // B2: a confirm moves the deck only after its flash; wait past it before reading.
    await sleep(FLASH.ms + FLASH.slackMs)
    const s = await d.state()
    assert.equal(s.deck.front.key, entryKey(cards[0]))
    assert.equal(s.deck.backs.some((b) => b.tab.includes(WORDS.tick)), false)
    const open = draftOf([], [cards[0], cards[0].questions[0]])
    assert.ok(s.draft.startsWith(open) && s.draft.slice(open.length).trim() === '', 'only the expanded header, nothing answered: ' + show(s.draft))
    await assertNoSendPort(d, label)
  })
}

for (const lang of ['en', 'zh']) {
  deckCase('DECK-ANS-ST-02', 'Shift+Enter and the arrow ' + lang, 'R2 (' + lang + '): Shift+Enter inserts a newline (no confirm); the arrow (aria-label "' + WORDS.sendLabel[lang] + '") then confirms the two-line text, which the block keeps as two lines', async (t) => {
    const cards = freeCards(2, 'FBTEST-NL')
    const d = await opened(t, deckFrame(cards), { lang })
    await d.type('one')
    await d.key('Enter', ['shift'])
    await d.type('two')
    let s = await d.state()
    assert.equal(s.deck.composer.value, 'one\ntwo')
    assert.equal(s.deck.front.key, entryKey(cards[0]), 'no confirm')
    assert.equal(s.deck.send.label, WORDS.sendLabel[lang])
    s = await confirmBy(d, () => d.clickOn(HOOK.send))
    assert.equal(s.deck.front.key, entryKey(cards[1]), 'confirmed by the arrow')
    assert.equal(tickOf(s, entryKey(cards[0])), true, 'its tab shows ✓')
    await assertDraft(d, draftOf([[cards[0], cards[0].questions[0], 'one\ntwo']], [cards[1], cards[1].questions[0]]))
  })
}

const IME_ENTERS = Object.freeze([
  ['isComposing', '{ key: "Enter", code: "Enter", keyCode: 229, isComposing: true, bubbles: true, cancelable: true }'],
  ['keyCode 229 only', '{ key: "Enter", code: "Enter", keyCode: 229, bubbles: true, cancelable: true }'],
])
for (const [row, init] of IME_ENTERS) {
  deckCase('DECK-ANS-ST-03', 'Enter while composing: ' + row, 'R2: an Enter keydown during IME composition (' + row + ') confirms nothing', async (t) => {
    const cards = freeCards(2, 'FBTEST-IME')
    const d = await opened(t, deckFrame(cards))
    await d.type('拼音')
    await d.run('(() => { const a = document.querySelector(' + JSON.stringify(HOOK.composer) + '); a.dispatchEvent(new KeyboardEvent("keydown", ' + init + ')); return true })()')
    await d.settle()
    const s = await d.state()
    assert.equal(s.deck.front.key, entryKey(cards[0]))
    assert.equal(s.deck.backs.some((b) => b.tab.includes(WORDS.tick)), false, 'nothing confirmed')
  })
}

deckCase('DECK-ANS-ST-04', 'drafts', 'R7: a draft typed on a card is kept when stepping away and back, and across a reload (fishball-asks:drafts)', async (t) => {
  const cards = freeCards(2, 'FBTEST-DRAFT')
  const frame = deckFrame(cards)
  const d = await opened(t, frame)
  await d.type('FBTEST draft A')
  await d.clickOn(HOOK.next)
  assert.equal((await d.state()).deck.composer.value, '', 'the other card has no draft')
  await d.clickOn(HOOK.prev)
  assert.equal((await d.state()).deck.composer.value, 'FBTEST draft A')
  const stored = JSON.parse((await d.state()).storage.drafts ?? '{}')
  assert.equal(stored[entryKey(cards[0])], 'FBTEST draft A', 'stored under the entry key: ' + show(stored))
  await d.reload()
  await d.deliver(frame)
  let s = await until(d, (x) => x.deck !== null)
  if (!s.deck) { await d.openDeck(); s = await d.state() }
  if (s.deck.front.key !== entryKey(cards[0])) { await d.clickOn(HOOK.prev); s = await d.state() }
  assert.equal(s.deck.front.key, entryKey(cards[0]))
  assert.equal(s.deck.composer.value, 'FBTEST draft A', 'the draft survived the reload')
  assert.equal((await d.posts()).length, 0)
})

const STORAGE_FAULTS = Object.freeze([
  ['absent', 'function () { Object.defineProperty(window, "sessionStorage", { configurable: true, get: () => undefined }) }'],
  ['getter throws', 'function () { Object.defineProperty(window, "sessionStorage", { configurable: true, get() { throw new DOMException("fbtest: storage refused", "SecurityError") } }) }'],
  ['methods throw', 'function () { const no = () => { throw new DOMException("fbtest: storage refused", "QuotaExceededError") }; Object.defineProperty(window, "sessionStorage", { configurable: true, get: () => ({ length: 0, key: no, getItem: no, setItem: no, removeItem: no, clear: no }) }) }'],
])
for (const [label, fault] of STORAGE_FAULTS) {
  deckCase('DECK-STORE-EP-01', 'sessionStorage ' + label, 'R2/R3 (the lead, 2026-12-10): with sessionStorage ' + label + ' the deck still opens, keeps a draft across stepping, confirms answers and writes the block (state lives in memory)', async (t) => {
    const cards = freeCards(2, 'FBTEST-STORE')
    const d = await live.open(t, { beforeLoad: fault })
    await d.deliver(deckFrame(cards))
    await d.openDeck()
    await d.type('FBTEST kept')
    await d.clickOn(HOOK.next)
    await d.clickOn(HOOK.prev)
    assert.equal((await d.state()).deck.composer.value, 'FBTEST kept')
    await capture(d)
    await answer(d, 'FBTEST second')
    await assertDraft(d, blockOf([[cards[0], cards[0].questions[0], 'FBTEST kept'], [cards[1], cards[1].questions[0], 'FBTEST second']]))
    await assertNoSendPort(d, label)
  })
}

// ============================================================================ R3 the composer block
/**
 * The draft after answering in order (A4/A5): the `done` sections, then the next card's open header while one is
 * left (the next unanswered card is the front); none left → the window closed, the block ends with [/ask].
 */
const draftAfter = (done, next) => draftOf(done, next ? [next, next.questions[0]] : null)
/**
 * Each rule's own one-question card, how it is answered, and the answer line of its block section (R3: the
 * field's text trimmed, or [skip]). All in one deck: after each answer DSH's draft is exactly the block of the
 * answers so far, in deck arrival order; the last answer closes the window (R7).
 */
const RULES = Object.freeze([
  ['skip', () => single('q', 'FBTEST-WIRE skip?', ['A', 'B']), { skip: true }, BLOCK.skip],
  ['single, option clicked', () => single('q', 'FBTEST-WIRE label?', ['Preview', 'Stable']), { clicks: ['Stable'] }, 'Stable'],
  ['single, other text', () => single('q', 'FBTEST-WIRE other?', ['Preview', 'Stable']), { text: 'Preview please' }, 'Preview please'],
  ['free text', () => free('q', 'FBTEST-WIRE free?'), { text: 'Nightly report' }, 'Nightly report'],
  ['free text, padded', () => free('q', 'FBTEST-WIRE padded?'), { text: '   FBTEST padded   ' }, 'FBTEST padded'],
  ['multi, labels typed', () => multi('q', 'FBTEST-WIRE multi?', ['Lint', 'Smoke tests']), { text: 'Lint, Smoke tests' }, 'Lint, Smoke tests'],
  ['multi, labels clicked in reverse', () => multi('q', 'FBTEST-WIRE clicks?', ['Lint', 'Smoke tests']), { clicks: ['Smoke tests', 'Lint'] }, 'Lint, Smoke tests'],
  ['multi, labels and free parts', () => multi('q', 'FBTEST-WIRE mixed?', ['Lint', 'Smoke tests']), { text: 'Lint, also docs, more' }, 'Lint, also docs, more'],
])
deckCase('DECK-BLOCK-DT-01', 'answer rules', 'R3/A4: ' + RULES.map(([rule, , , line]) => rule + ' → ' + show(line)).join('; ') + ' → after each answer DSH\'s draft is exactly the sections of the answered questions in arrival order, then the new front\'s header (nothing under it); after the last the window closes and the block ends with [/ask]; no POST', async (t) => {
  const cards = RULES.map(([, make]) => qCard([make()]))
  const d = await opened(t, deckFrame(cards))
  const done = []
  for (const [i, [rule, , act, line]] of RULES.entries()) {
    assert.equal(await frontKey(d), entryKey(cards[i]), 'front for ' + rule)
    await frontSteady(d)
    await perform(d, act)
    done.push([cards[i], cards[i].questions[0], line])
    await assertDraft(d, draftAfter(done, cards[i + 1]), 'the block after ' + rule)
  }
  await assertNoSendPort(d)
})

/** DT of option labels (comma / prefix / spaced) × clicks / typed / skip × single / multi → the answer line. */
const LABEL_LINES = Object.freeze([
  ['multi, one comma label clicked', () => multi('q', 'FBTEST-LW ship?', CHOICE.comma), { clicks: [SHIP] }, SHIP],
  ['multi, two comma labels clicked in reverse order', () => multi('q', 'FBTEST-LW reverse?', CHOICE.comma), { clicks: [LATER, SHIP] }, SHIP + ', ' + LATER],
  ['multi, all clicked in mixed order', () => multi('q', 'FBTEST-LW all?', CHOICE.comma), { clicks: [NO, LATER, SHIP] }, SHIP + ', ' + NO + ', ' + LATER],
  ['multi, a comma label ticked and unticked', () => multi('q', 'FBTEST-LW untick?', CHOICE.comma), { clicks: [SHIP, NO, SHIP] }, NO],
  ['multi, comma label + free text typed', () => multi('q', 'FBTEST-LW typed?', CHOICE.comma), { text: SHIP + ', call me first' }, SHIP + ', call me first'],
  ['multi prefix, the longer label clicked', () => multi('q', 'FBTEST-LW click long?', CHOICE.prefix), { clicks: [SHIP] }, SHIP],
  ['multi, spaced labels clicked', () => multi('q', 'FBTEST-LW spaced?', CHOICE.spaced), { clicks: [RED, BLUE] }, (RED + ', ' + BLUE).trim()],
  ['single, a spaced label clicked', () => single('q', 'FBTEST-LW red?', CHOICE.spaced), { clicks: [RED] }, RED.trim()],
  ['single, a comma label clicked', () => single('q', 'FBTEST-LW proceed?', CHOICE.proceed), { clicks: [PROCEED] }, PROCEED],
  ['single, a comma label typed with a trailing space', () => single('q', 'FBTEST-LW proceed typed?', CHOICE.proceed), { text: PROCEED + ' ' }, PROCEED],
  ['multi, a comma label picked, then Skip', () => multi('q', 'FBTEST-LW skip?', CHOICE.comma), { clicks: [SHIP], skip: true }, BLOCK.skip],
])
deckCase('DECK-BLOCK-DT-02', 'option labels', 'R3/R6/A4: ' + LABEL_LINES.map(([rule]) => rule).join('; ') + ' → each clicked option shows checked before the answer is confirmed, and the block\'s answer line is the field\'s text trimmed (labels in option order) or [skip]; the next front\'s header follows the sections', async (t) => {
  const questions = LABEL_LINES.map(([, make]) => make())
  const cards = questions.map((q) => qCard([q]))
  const d = await opened(t, deckFrame(cards))
  const done = []
  for (const [i, [rule, , act, line]] of LABEL_LINES.entries()) {
    assert.equal(await frontKey(d), entryKey(cards[i]), 'front for ' + rule)
    const labels = questions[i].options.map((o) => o.label)
    const expected = questions[i].multi_select ? toggled(labels, act.clicks ?? []) : (act.clicks ?? []).slice(-1)
    await frontSteady(d)
    await perform(d, act, async () => assert.deepEqual(pickedLabels(await d.state()), expected, 'checked for ' + rule))
    done.push([cards[i], questions[i], line])
    await assertDraft(d, draftAfter(done, cards[i + 1]), 'the block after ' + rule)
  }
})

/** EP of the block's own formatting: whitespace runs in the question, an id needing encoding, a multi-line answer. */
deckCase('DECK-BLOCK-EP-01', 'formatting', 'R3: a question with newline / tab / space runs reads with single spaces, trimmed; a question id "q 1/ä?" is encodeURIComponent-ed in the header; a two-line answer keeps its lines; the block ends with [/ask] and a newline', async (t) => {
  const spaced = qCard([free('q', '  FBTEST-F  spaced\n\tquestion   here?  ')])
  const odd = qCard([free('q 1/ä?', 'FBTEST-F odd id?')])
  const lines = qCard([free('q', 'FBTEST-F lines?')])
  const d = await opened(t, deckFrame([spaced, odd, lines]))
  await answer(d, 'FBTEST spaced answer')
  await answer(d, 'FBTEST odd answer')
  await d.type('first line')
  await d.key('Enter', ['shift'])
  await d.type('second line')
  await capture(d)
  const want = [
    '[ask:' + spaced.cardId + '/q] FBTEST-F spaced question here?', 'FBTEST spaced answer',
    '[ask:' + odd.cardId + '/' + encodeURIComponent('q 1/ä?') + '] FBTEST-F odd id?', 'FBTEST odd answer',
    '[ask:' + lines.cardId + '/q] FBTEST-F lines?', 'first line', 'second line', '[/ask]', '',
  ].join('\n')
  assert.equal(blockOf([[spaced, spaced.questions[0], 'FBTEST spaced answer'], [odd, odd.questions[0], 'FBTEST odd answer'], [lines, lines.questions[0], 'first line\nsecond line']]), want, 'the oracle agrees with the literal')
  await assertDraft(d, want)
})

/**
 * The insertText span contract: start 0, end = the previous block's length, the draft revision captured now. A block
 * ending with an expanded card's open header has no [/ask]: it runs to the draft's end (A4).
 */
function blockLength(draft) {
  if (!draft.startsWith('[ask:')) return 0
  const end = draft.indexOf(BLOCK.end + BLOCK.newline)
  return end < 0 ? draft.length : end + (BLOCK.end + BLOCK.newline).length
}
function assertSpans(inserts, note) {
  for (const [i, x] of inserts.entries()) {
    const end = blockLength(x.draftBefore)
    assert.equal(x.phase, DECK_LIVE.phase.plain, note + ': insert ' + i + ' only while plain: ' + show(x))
    assert.deepEqual(x.span, { start: 0, end, draftRev: x.rev }, note + ': insert ' + i + ' span: ' + show(x))
    assert.equal(x.ok, true, note + ': insert ' + i + ' applied: ' + show(x))
  }
}
deckCase('DECK-BLOCK-ST-01', 'every change writes', 'R3/A4/A6: opening writes the front\'s header; a pick (not confirmed) writes its label under it; typing in the field rewrites it; blank text leaves the header alone; › moves the header to the new front and the picked card keeps its section, ‹ moves it back; each insertText spans {start 0, end = the previous block\'s length (to the draft\'s end while a header is open), the current draftRev}; an unchanged frame writes nothing', async (t) => {
  const card = qCard([single('q', 'FBTEST-W which branch?', ['Preview', 'Stable'])])
  const other = qCard([free('q', 'FBTEST-W other?')])
  const frame = deckFrame([card, other])
  const d = await opened(t, frame)
  const q = card.questions[0]
  const open = (text) => draftOf([], [card, q, asWritten(text)])
  await assertDraft(d, open(''), 'opened, nothing answered: the expanded front\'s header')
  await d.clickOn(HOOK.option('Stable'))
  await assertDraft(d, open('Stable'), 'a pick writes')
  await d.replace('Stable plus')
  await assertDraft(d, open('Stable plus'), 'typing writes')
  await d.replace('')
  await assertDraft(d, open(''), 'blank text: the header with nothing under it')
  assertSpans(await d.inserts(), 'writes')
  await d.clickOn(HOOK.option('Preview'))
  await assertDraft(d, open('Preview'))
  await d.clickOn(HOOK.next)
  await assertDraft(d, draftOf([[card, q, 'Preview']], [other, other.questions[0]]), '› moves the header; the picked card keeps its section')
  await d.clickOn(HOOK.prev)
  await assertDraft(d, open('Preview'), '‹ moves it back')
  await sleep(200)
  const count = (await d.inserts()).length
  await d.deliver(frame)
  await sleep(200)
  assert.equal((await d.inserts()).length, count, 'no write when the draft is unchanged')
  assertSpans(await d.inserts(), 'all')
})

deckCase('DECK-BLOCK-ST-02', 'the user\'s text stays', 'R3/A5/A6: an answer, then close ⌄ → the block ends with [/ask] (the unanswered front\'s header removed); the user\'s own text after [/ask] stays theirs while closed; reopened, the front\'s header goes before that text, which becomes the expanded card\'s answer (its field shows it); closed again, that card\'s section is an answered section ending with [/ask]', async (t) => {
  const cards = freeCards(3, 'FBTEST-OWN')
  const d = await opened(t, deckFrame(cards))
  const one = [cards[0], cards[0].questions[0], 'FBTEST one']
  await answer(d, one[2])
  await assertDraft(d, draftOf([one], [cards[1], cards[1].questions[0]]), 'open: the section, then the front\'s header')
  await closeDeck(d)
  const b1 = blockOf([one])
  await assertDraft(d, b1, 'closed: the header without an answer is removed, the block ends with [/ask]')
  const own = 'FBTEST my own words\nsecond line'
  await d.setDraft(b1 + own)
  await sleep(200)
  assert.equal(await draftNow(d), b1 + own, 'closed: the user\'s text after [/ask] is left as it is')
  await d.openDeck()
  assert.equal(await frontKey(d), entryKey(cards[1]), 'precondition: reopened on the same front')
  await assertDraft(d, draftOf([one], [cards[1], cards[1].questions[0], own]), 'opened: the header before the user\'s text')
  assert.equal((await d.state()).deck.composer.value, own, 'the expanded card\'s field shows that text')
  await closeDeck(d)
  await assertDraft(d, blockOf([one, [cards[1], cards[1].questions[0], own]]), 'closed with text: an answered section ending with [/ask]')
  assertSpans(await d.inserts(), 'own text')
})

deckCase('DECK-BLOCK-ST-03', 'arrival order', 'R3: a two-question card and a one-question card answered out of order (the later card first) → the block lists the questions in deck arrival order, each card\'s questions together', async (t) => {
  const a = qCard([free('q1', 'FBTEST-G a1?'), free('q2', 'FBTEST-G a2?')])
  const b = qCard([free('q1', 'FBTEST-G b1?')])
  const d = await opened(t, deckFrame([a, b]))
  await d.clickOn(HOOK.next)
  await d.clickOn(HOOK.next)
  assert.equal(await frontKey(d), entryKey(b))
  await answer(d, 'FBTEST b1')
  await assertDraft(d, draftOf([[b, b.questions[0], 'FBTEST b1']], await expanded(d, [a])), 'the section, then the next front\'s header')
  await bringToFront(d, entryKey(a, a.questions[0]))
  await answer(d, 'FBTEST a1')
  await bringToFront(d, entryKey(a, a.questions[1]))
  await answer(d, 'FBTEST a2')
  await assertDraft(d, blockOf([[a, a.questions[0], 'FBTEST a1'], [a, a.questions[1], 'FBTEST a2'], [b, b.questions[0], 'FBTEST b1']]))
})

deckCase('DECK-BLOCK-ST-04', 'not while sending', 'R3/R5: while DSH\'s phase is "sending" an answer change calls no insertText; DSH refuses (plain, the draft kept past the ' + SETTLE.ms + 'ms settle window) → nothing is sent and the block then carries the change', async (t) => {
  const cards = freeCards(3, 'FBTEST-HOLD')
  const d = await opened(t, deckFrame(cards))
  await answer(d, 'FBTEST one')
  await assertDraft(d, draftOf([[cards[0], cards[0].questions[0], 'FBTEST one']], [cards[1], cards[1].questions[0]]))
  await d.setPhase(DECK_LIVE.phase.sending)
  await answer(d, 'FBTEST two')
  await sleep(200)
  assert.deepEqual((await d.inserts()).filter((x) => x.phase !== DECK_LIVE.phase.plain), [], 'no insertText while sending')
  await d.endSend(false)
  await sleep(SETTLE.outside)
  const s = await d.state()
  assert.match(s.deck.count, /\/ 3$/, 'nothing was sent')
  assert.deepEqual(s.sent, [])
  await assertDraft(d, draftOf([[cards[0], cards[0].questions[0], 'FBTEST one'], [cards[1], cards[1].questions[0], 'FBTEST two']], [cards[2], cards[2].questions[0]]), 'back to plain: the change is written')
})

// ============================================================================ R4 adoption of the user's edits in DSH's composer
deckCase('DECK-ADOPT-ST-01', 'edited answer', 'R4/A4/A6: the user edits an answered section in DSH\'s composer (the front\'s header after it) → the deck adopts it, does not overwrite the draft; brought to the front that card\'s field shows the edit and its header goes last with the edit under it; the next write carries the edit', async (t) => {
  const cards = freeCards(3, 'FBTEST-ADOPT')
  const [[c0, q0], [c1, q1], [c2, q2]] = cards.map((c) => [c, c.questions[0]])
  const d = await opened(t, deckFrame(cards))
  await answer(d, 'FBTEST one')
  await assertDraft(d, draftOf([[c0, q0, 'FBTEST one']], [c1, q1]))
  const editedText = 'FBTEST one, edited\nin the composer'
  const edited = draftOf([[c0, q0, editedText]], [c1, q1])
  const before = (await d.inserts()).length
  await d.setDraft(edited)
  await sleep(200)
  assert.equal(await draftNow(d), edited, 'the user\'s edit is not overwritten')
  assert.equal((await d.inserts()).length, before, 'no write over the edit')
  const s = await bringToFront(d, entryKey(c0))
  assert.equal(s.deck.composer.value, editedText, 'the field shows the adopted text')
  await assertDraft(d, draftOf([], [c0, q0, asWritten(editedText)]), 'expanded: its header last, the edit under it')
  await bringToFront(d, entryKey(c1))
  await answer(d, 'FBTEST two')
  await assertDraft(d, draftOf([[c0, q0, editedText], [c1, q1, 'FBTEST two']], [c2, q2]), 'the next write keeps the edit')
})

deckCase('DECK-ADOPT-ST-02', 'skip and answer', 'R4: the user turns an answer into [skip] and an unanswered question\'s section is added by hand (before the front\'s header) → the first counts as skipped, the second as answered with that text (ticks), and the next write keeps both', async (t) => {
  const cards = freeCards(4, 'FBTEST-ADOPT2')
  const d = await opened(t, deckFrame(cards))
  await answer(d, 'FBTEST one')
  const open1 = [cards[1], cards[1].questions[0]]
  await assertDraft(d, draftOf([[cards[0], cards[0].questions[0], 'FBTEST one']], open1))
  await d.setDraft(draftOf([[cards[0], cards[0].questions[0], BLOCK.skip], [cards[2], cards[2].questions[0], 'FBTEST three by hand']], open1))
  await sleep(200)
  const s = await bringToFront(d, entryKey(cards[2]))
  assert.equal(s.deck.composer.value, 'FBTEST three by hand', 'the hand-written answer is the field\'s text')
  await bringToFront(d, entryKey(cards[1]))
  await answer(d, 'FBTEST two')
  await assertDraft(d, draftOf([[cards[0], cards[0].questions[0], BLOCK.skip], [cards[1], cards[1].questions[0], 'FBTEST two'], [cards[2], cards[2].questions[0], 'FBTEST three by hand']], [cards[3], cards[3].questions[0]]))
  const after_ = await d.state()
  for (const c of [cards[0], cards[2]]) assert.notEqual(tickOf(after_, entryKey(c)), false, 'answered: ' + show(after_.deck.backs))
})

deckCase('DECK-ADOPT-ST-03', 'deleted section', 'R4: the user deletes one question\'s section from the block → that question\'s answer stays as it was (the field, the ✓)', async (t) => {
  const cards = freeCards(3, 'FBTEST-ADOPT3')
  const d = await opened(t, deckFrame(cards))
  await answer(d, 'FBTEST one')
  await answer(d, 'FBTEST two')
  const open2 = [cards[2], cards[2].questions[0]]
  await assertDraft(d, draftOf([[cards[0], cards[0].questions[0], 'FBTEST one'], [cards[1], cards[1].questions[0], 'FBTEST two']], open2))
  await d.setDraft(draftOf([[cards[1], cards[1].questions[0], 'FBTEST two']], open2))
  await sleep(200)
  const s0 = await d.state()
  assert.equal(tickOf(s0, entryKey(cards[0])), true, 'still answered: ' + show(s0.deck.backs))
  const s = await bringToFront(d, entryKey(cards[0]))
  assert.equal(s.deck.composer.value, 'FBTEST one', 'its answer as it was')
})

// ============================================================================ R5 send detection
deckCase('DECK-SENT-ST-01', 'accepted send', 'R5/A4/A8: one of 3 answered, the next front\'s header (nothing under it) after its section; DSH sends the draft (sending, then plain with the draft cleared) → only the answered question leaves (n / 2), "Sent 1 answer · waiting for Fishball" shows, the window stays and the draft again holds just the expanded front\'s header; nothing POSTed', async (t) => {
  const cards = freeCards(3, 'FBTEST-SEND')
  const d = await opened(t, deckFrame(cards))
  await answer(d, 'FBTEST sent')
  await assertDraft(d, draftOf([[cards[0], cards[0].questions[0], 'FBTEST sent']], [cards[1], cards[1].questions[0]]))
  await d.sendDraft(true)
  const s = await until(d, (x) => x.sent.length > 0)
  assert.ok(s.deck, 'entries remain, the window stays')
  assert.match(s.deck.count, /\/ 2$/, 'the sent question left')
  assert.equal(order(s).includes(entryKey(cards[0])), false)
  assert.ok(s.sent.every((x) => x.n === '1'), show(s.sent))
  assert.ok(s.sent.some((x) => x.text.includes(WORDS.sent(1)) && x.text.includes(WORDS.sentTail)), show(s.sent))
  await assertDraft(d, draftOf([], await expanded(d, cards.slice(1))), 'after the send: only the expanded front\'s header, none of the sent answer')
  await assertNoSendPort(d)
})

deckCase('DECK-SENT-ST-02', 'all sent closes', 'R5/R7: both questions answered (the window closes after the last), reopened from the pile; DSH sends the draft → both leave and the window closes, nothing left', async (t) => {
  const cards = freeCards(2, 'FBTEST-ALL')
  const d = await opened(t, deckFrame(cards))
  await answer(d, 'FBTEST one')
  await answer(d, 'FBTEST two')
  const closed = await until(d, (x) => x.deck === null)
  assert.equal(closed.deck, null, 'the last answer closes the window')
  assert.equal(closed.pile?.done, WORDS.done(2))
  await d.openDeck()
  await d.sendDraft(true)
  const s = await until(d, (x) => x.deck === null)
  assert.equal(s.deck, null, 'nothing left: the window closed')
  assert.equal(s.pile?.count ?? null, null, 'no pending entry: ' + show(s.pile))
  assert.equal(s.defaultComposer, true)
})

deckCase('DECK-SENT-ST-03', 'refused send', 'R5/A4: DSH refuses (sending, then plain with the block still in the draft) → nothing is marked sent (n / 3, ✓ kept, no sent line); the user types after the expanded front\'s header in DSH\'s composer → that card\'s field shows it, still nothing sent; a later accepted send → both answers sent (n / 1)', async (t) => {
  const cards = freeCards(3, 'FBTEST-REFUSE')
  const d = await opened(t, deckFrame(cards))
  await answer(d, 'FBTEST kept')
  const b1 = draftOf([[cards[0], cards[0].questions[0], 'FBTEST kept']], [cards[1], cards[1].questions[0]])
  await assertDraft(d, b1)
  await d.sendDraft(false)
  await sleep(SETTLE.outside)
  let s = await d.state()
  assert.match(s.deck.count, /\/ 3$/)
  assert.equal(tickOf(s, entryKey(cards[0])), true)
  assert.deepEqual(s.sent, [])
  assert.equal(s.draft, b1)
  await d.setDraft(b1 + 'FBTEST more')
  s = await until(d, (x) => x.deck?.composer?.value === 'FBTEST more')
  assert.equal(s.deck.front.key, entryKey(cards[1]))
  assert.equal(s.deck.composer.value, 'FBTEST more', 'the text after the expanded header is that card\'s answer')
  assert.match(s.deck.count, /\/ 3$/, 'an edit is not a send')
  assert.deepEqual(s.sent, [])
  await d.sendDraft(true)
  s = await until(d, (x) => /\/ 1$/.test(x.deck?.count ?? ''))
  assert.match(s.deck.count, /\/ 1$/, 'the accepted send: both answered questions left')
})

deckCase('DECK-SENT-ST-04', 'refused, then the draft cleared by hand', 'R5: DSH returns to plain with the block kept; ' + SETTLE.outside + 'ms later (past the ' + SETTLE.ms + 'ms settle window: refused) the user deletes the whole draft by hand (no send phase) → nothing is marked sent: the question stays answered in the deck', async (t) => {
  const cards = freeCards(3, 'FBTEST-REFUSE2')
  const d = await opened(t, deckFrame(cards))
  await answer(d, 'FBTEST kept')
  await assertDraft(d, draftOf([[cards[0], cards[0].questions[0], 'FBTEST kept']], [cards[1], cards[1].questions[0]]))
  await d.sendDraft(false)
  await sleep(SETTLE.outside)
  await d.setDraft('')
  await sleep(300)
  const s = await d.state()
  assert.match(s.deck.count, /\/ 3$/, 'no question left: ' + show(order(s)))
  assert.deepEqual(s.sent, [], 'no sent line')
  assert.equal(tickOf(s, entryKey(cards[0])), true, 'still answered')
})

deckCase('DECK-SENT-ST-06', 'cleared just after plain', 'R5: DSH returns to plain with the block still in the draft and clears it ' + SETTLE.inside + 'ms later (within the ' + SETTLE.ms + 'ms settle window) → an accepted send: the question leaves (n / 2) and the sent line shows', async (t) => {
  const cards = freeCards(3, 'FBTEST-LATECLEAR')
  const d = await opened(t, deckFrame(cards))
  await answer(d, 'FBTEST late')
  await assertDraft(d, draftOf([[cards[0], cards[0].questions[0], 'FBTEST late']], [cards[1], cards[1].questions[0]]))
  await d.sendDraft(false)
  await sleep(SETTLE.inside)
  await d.setDraft('')
  const s = await until(d, (x) => x.sent.length > 0)
  assert.match(s.deck.count, /\/ 2$/, 'the question left')
  assert.ok(s.sent.some((x) => x.text.includes(WORDS.sent(1))), show(s.sent))
})

deckCase('DECK-SENT-ST-05', 'own text only', 'R5/A5: the window closed (no card expanded), nothing answered → the deck writes nothing (no header); the user sends their own text (sending, plain, cleared) → nothing leaves the deck (the pile still 2), no sent line, no write', async (t) => {
  const cards = freeCards(2, 'FBTEST-OWNSEND')
  const d = await live.open(t)
  await d.deliver(deckFrame(cards))
  await sleep(200)
  assert.equal(await draftNow(d), '', 'closed, nothing answered: no block, no header')
  await d.setDraft('FBTEST just chatting')
  await d.sendDraft(true)
  await sleep(200)
  const s = await d.state()
  assert.equal(s.deck, null, 'still closed')
  assert.equal(s.pile?.count, '2')
  assert.deepEqual(s.sent, [])
  assert.deepEqual(await d.inserts(), [])
})

// ============================================================================ R11 the composer link: the manager's own dock, live frames only
deckCase('DECK-LINK-ST-01', 'another session', 'R11: a block written in the manager\'s conversation; switched to another session (its own draft, then one holding an edited copy of the block) → no insertText, nothing adopted, the stored composer record untouched; back in the manager\'s, the card\'s answer is as it was', async (t) => {
  const cards = freeCards(2, 'FBTEST-LINK')
  const d = await opened(t, deckFrame(cards))
  await answer(d, 'FBTEST one')
  const b1 = draftOf([[cards[0], cards[0].questions[0], 'FBTEST one']], [cards[1], cards[1].questions[0]])
  await assertDraft(d, b1)
  const record = await d.stored(STORE.composer)
  const count = (await d.inserts()).length
  await d.switchSession(OTHER)
  await d.setDraft('FBTEST other conversation')
  await sleep(200)
  await d.setDraft(blockOf([[cards[0], cards[0].questions[0], 'FBTEST edited elsewhere']]))
  await sleep(300)
  assert.equal((await d.inserts()).length, count, 'no insertText in another session')
  assert.equal(await d.stored(STORE.composer), record, 'the stored composer record is untouched')
  await d.setDraft(b1)
  await d.switchSession(MANAGER)
  await sleep(200)
  let s = await d.state()
  if (!s.deck) { await d.openDeck(); s = await d.state() }
  s = await bringToFront(d, entryKey(cards[0]))
  assert.equal(s.deck.composer.value, 'FBTEST one', 'nothing adopted from the other session')
})

deckCase('DECK-LINK-ST-02', 'before the first live frame', 'R11: a block written, then a reload (DSH\'s draft now empty; sessionStorage kept) → before any frame arrives: no insertText and the stored composer record untouched (the block is not cleared)', async (t) => {
  const cards = freeCards(2, 'FBTEST-EARLYLINK')
  const d = await opened(t, deckFrame(cards))
  await answer(d, 'FBTEST one')
  await assertDraft(d, draftOf([[cards[0], cards[0].questions[0], 'FBTEST one']], [cards[1], cards[1].questions[0]]))
  const record = await d.stored(STORE.composer)
  assert.ok(record, 'precondition: a stored composer record')
  await d.reload()
  await d.setDraft(blockOf([[cards[0], cards[0].questions[0], 'FBTEST edited before a frame']]))
  await sleep(400)
  assert.deepEqual(await d.inserts(), [], 'no insertText before the first live frame')
  assert.equal(await d.stored(STORE.composer), record, 'the stored composer record is untouched')
})

deckCase('DECK-LINK-ST-03', 'stale stream', 'R11: the stream goes stale (no live frame) → an answer-block edit in DSH\'s composer is not adopted or overwritten and nothing is written; the stored record is untouched', async (t) => {
  const cards = freeCards(2, 'FBTEST-STALELINK')
  const d = await opened(t, deckFrame(cards))
  await answer(d, 'FBTEST one')
  await assertDraft(d, draftOf([[cards[0], cards[0].questions[0], 'FBTEST one']], [cards[1], cards[1].questions[0]]))
  const record = await d.stored(STORE.composer)
  const count = (await d.inserts()).length
  await d.fail(false)
  await d.setDraft('')
  await sleep(300)
  assert.equal((await d.inserts()).length, count, 'no write while stale')
  assert.equal(await d.stored(STORE.composer), record, 'the record is untouched')
})

// ============================================================================ R12 guarded writes
deckCase('DECK-GUARD-ST-01', 'rendered draftRev', 'R12: captureInsertion answers a skewed draftRev → the block is still written, its span carrying the draftRev of the rendered draft', async (t) => {
  const cards = freeCards(2, 'FBTEST-REV')
  const d = await opened(t, deckFrame(cards))
  await d.skewCapture(1000)
  await answer(d, 'FBTEST one')
  await assertDraft(d, draftOf([[cards[0], cards[0].questions[0], 'FBTEST one']], [cards[1], cards[1].questions[0]]), 'written with the rendered draftRev')
  assertSpans(await d.inserts(), 'rendered draftRev')
})

/**
 * R12 DT: what the draft holds (written by the user while the window is closed, nothing answered) before the deck's
 * next write — opening the window (A6) → written (the front's header before the user's text) or skipped (no
 * insertText call at all).
 */
const GUARDS = Object.freeze([
  ['a \\r in the raw draft', async (d) => d.setDraft('FBTEST own\r\nline'), false],
  ['no \\r (control)', async (d) => d.setDraft('FBTEST own\nline'), true],
  ['a header line below the user\'s text, no block at the start', async (d, c) => d.setDraft('FBTEST own\n' + blockOf([[c[1], c[1].questions[0], 'FBTEST hand']])), false],
])
for (const [row, prepare, writes] of GUARDS) {
  deckCase('DECK-GUARD-DT-01', row, 'R12/A6: ' + row + ' → opening the window ' + (writes ? 'writes the front\'s header at the start, the user\'s text under it' : 'writes nothing: no insertText, the draft as the user left it'), async (t) => {
    const cards = freeCards(3, 'FBTEST-GUARD')
    const d = await live.open(t)
    await d.deliver(deckFrame(cards))
    await prepare(d, cards)
    const draft = await draftNow(d)
    await sleep(200)
    const count = (await d.inserts()).length
    await d.openDeck()
    await sleep(300)
    if (writes) await assertDraft(d, draftOf([], [cards[0], cards[0].questions[0], draft]))
    else {
      assert.equal((await d.inserts()).length, count, 'no insertText')
      assert.equal(await draftNow(d), draft, 'no block is added')
    }
  })
}

// BVA of a reference chip's offset against the old block [0, length): inside → skipped, at its end → written.
for (const [row, at, writes] of [['offset 0', () => 0, false], ['offset length − 1', (n) => n - 1, false], ['offset length (just after)', (n) => n, true]]) {
  deckCase('DECK-GUARD-BVA-01', row, 'R12: a reference chip starting at ' + row + ' of the old block → the next answer ' + (writes ? 'is written' : 'is not written (no insertText)'), async (t) => {
    const cards = freeCards(3, 'FBTEST-CHIP')
    const d = await opened(t, deckFrame(cards))
    await answer(d, 'FBTEST one')
    const b1 = draftOf([[cards[0], cards[0].questions[0], 'FBTEST one']], [cards[1], cards[1].questions[0]])
    await assertDraft(d, b1)
    await d.setOccurrences([{ offset: at(b1.length), length: 1 }])
    const count = (await d.inserts()).length
    await answer(d, 'FBTEST two')
    await sleep(300)
    if (writes) await assertDraft(d, draftOf([[cards[0], cards[0].questions[0], 'FBTEST one'], [cards[1], cards[1].questions[0], 'FBTEST two']], [cards[2], cards[2].questions[0]]))
    else {
      assert.equal((await d.inserts()).length, count, 'no insertText over a chip')
      assert.equal(await draftNow(d), b1)
    }
  })
}

// ============================================================================ A one card, one answer: the expanded card
// The owner (2026-12-11): 「如果当前界面展开了卡，那就回答那个卡，如果没展开卡，那就正常发消息，不对任何卡片产生影响。」 The expanded
// card is the FRONT card of the OPEN window (A3: at most one; closed → none). While an answerable card is expanded,
// DSH's draft starts with the block whose LAST section is its header, without [/ask]: everything after it is its
// answer (A4); answers confirmed earlier keep their sections before it, in arrival order. No card expanded: no
// header for an unanswered question; answered sections end with [/ask], the text after it is the owner's (A5).
// Transitions (A6): open adds the header (own text then follows it), a switch moves it (the old front keeps a section
// only with text), close removes it or turns its section into an answered one. A reload keeps the expanded card
// (A7: open and order in sessionStorage). A sent header with nothing under it marks nothing sent (A8).
/** The A3/A4/A5 decision table: [row, frame cards, options, what is done, the expected draft]. */
const EXPANDED_ROWS = Object.freeze([
  ['closed, nothing answered', () => freeCards(2, 'FBTEST-X1'), {}, null, () => ''],
  ['open, the front unanswered, nothing answered', () => freeCards(2, 'FBTEST-X2'), { open: true }, null,
    ([c0]) => headerOf(c0, c0.questions[0]) + BLOCK.newline],
  ['open, the front unanswered, another answered', () => freeCards(3, 'FBTEST-X3'), { open: true }, (d) => answer(d, 'FBTEST one'),
    ([c0, c1]) => draftOf([[c0, c0.questions[0], 'FBTEST one']], [c1, c1.questions[0]])],
  ['open, an answered card brought back to the front', () => freeCards(3, 'FBTEST-X4'), { open: true }, async (d, [c0]) => { await answer(d, 'FBTEST one'); await bringToFront(d, entryKey(c0)) },
    ([c0]) => draftOf([], [c0, c0.questions[0], asWritten('FBTEST one')])],
  ['closed after an answer', () => freeCards(3, 'FBTEST-X5'), { open: true }, async (d) => { await answer(d, 'FBTEST one'); await closeDeck(d) },
    ([c0]) => blockOf([[c0, c0.questions[0], 'FBTEST one']])],
  ['open, a review card in front', () => [reviewCard('fbtest-x6-review', 'FBTEST-X6 review'), qCard([free('q', 'FBTEST-X6 later?')])], { open: true }, null,
    ([review]) => draftOf([], [review, review.questions[0]])],
  ['open, a projected card in front', () => [projectedCard([single('q', 'FBTEST-X7 which?', ['North', 'South'])], 'fishball-taskboard:feedback'), qCard([free('q', 'FBTEST-X7 later?')])], { open: true }, null,
    ([card]) => draftOf([], [card, card.questions[0]])],
])
for (const [row, make, { open }, act, want] of EXPANDED_ROWS) {
  deckCase('DECK-EXPAND-DT-01', row, 'A3/A4/A5: ' + row + ' → DSH\'s draft is exactly ' + (open ? 'the answered sections, then the front\'s header last (no [/ask]), its answer under it' : 'the answered sections ending with [/ask], no header of an unanswered question (nothing answered: empty)'), async (t) => {
    const cards = make()
    const d = await live.open(t)
    await d.deliver(deckFrame(cards))
    if (open) await d.openDeck()
    if (act) await act(d, cards)
    await assertDraft(d, want(cards))
    await sleep(200)
    assert.equal(await draftNow(d), want(cards), 'it stays so')
    if (!open && !act) assert.deepEqual(await d.inserts(), [], 'closed, nothing answered: nothing written')
    await assertNoSendPort(d, row)
  })
}

/** A4 (EP of the expanded question): text typed after its header in DSH's composer → the card's field and checks. */
const TYPED_AFTER = Object.freeze([
  ['free text', () => qCard([free('q', 'FBTEST-T which size?')]), 'Large', []],
  ['a single-choice label', () => qCard([single('q', 'FBTEST-T which size?', ['Small', 'Large'])]), 'Large', ['Large']],
  ['multi-choice labels', () => qCard([multi('q', 'FBTEST-T which checks?', ['Lint', 'Smoke tests', 'Docs'])]), 'Lint, Docs', ['Lint', 'Docs']],
  ['a review card\'s option', () => reviewCard('fbtest-typed-review', 'FBTEST-T review'), REVIEW.option.final, [REVIEW.option.final]],
  ['two lines', () => qCard([free('q', 'FBTEST-T notes?')]), 'FBTEST line one\nFBTEST line two', []],
])
for (const [row, make, text, checked] of TYPED_AFTER) {
  deckCase('DECK-EXPAND-EP-01', row, 'A4: window open, the front unanswered: the draft is exactly its header and a newline; the owner types ' + show(text) + ' after it in DSH\'s composer → the front card\'s field shows it' + (checked.length ? ', ' + show(checked) + ' checked' : '') + '; DSH sends that draft → the card leaves as sent (Sent 1 answer), the other card stays', async (t) => {
    const card = make()
    const other = qCard([free('q', 'FBTEST-T other?')])
    const d = await opened(t, deckFrame([card, other]))
    const header = headerOf(card, card.questions[0]) + BLOCK.newline
    assert.equal(await frontKey(d), entryKey(card), 'precondition: the card is the front')
    await assertDraft(d, header, 'the expanded header alone')
    await d.setDraft(header + text)
    const s = await until(d, (x) => x.deck?.composer?.value === text)
    assert.equal(s.deck.composer.value, text, 'the field shows the text typed after the header')
    assert.deepEqual(pickedLabels(s), checked)
    assert.equal(await draftNow(d), header + text, 'the owner\'s typing is not overwritten')
    await d.sendDraft(true)
    const sent = await until(d, (x) => x.sent.length > 0 && /\/ 1$/.test(x.deck?.count ?? ''))
    assert.ok(sent.sent.some((x) => x.text.includes(WORDS.sent(1))), 'the card was sent: ' + show(sent.sent))
    assert.equal(order(sent).includes(entryKey(card)), false, 'the sent card left')
    assert.equal(sent.deck.front.key, entryKey(other))
  })
}

deckCase('DECK-EXPAND-ST-01', 'open and close, nothing answered', 'A6: closed → no block; open → the front\'s header (and a newline) alone; close ⌄ → removed (empty draft); reopened → the header again', async (t) => {
  const cards = freeCards(2, 'FBTEST-OC')
  const d = await live.open(t)
  await d.deliver(deckFrame(cards))
  const header = draftOf([], [cards[0], cards[0].questions[0]])
  await sleep(200)
  assert.equal(await draftNow(d), '', 'closed')
  await d.openDeck()
  await assertDraft(d, header, 'open')
  await closeDeck(d)
  await assertDraft(d, '', 'closed: the header without an answer is removed')
  await d.openDeck()
  await assertDraft(d, header, 'reopened')
  assertSpans(await d.inserts(), 'open and close')
})

deckCase('DECK-EXPAND-ST-02', 'switching the front', 'A3/A6: three cards: open → card 1\'s header; › → card 2\'s (card 1 had no text: no section); text typed on card 2 (not confirmed) → under its header; › → card 2 keeps a section, card 3\'s header last; ‹ → card 2 expanded again, card 3 (no text) dropped; a click on card 1\'s back tab → card 2\'s section, card 1\'s header last; always exactly one header without [/ask]', async (t) => {
  const cards = freeCards(3, 'FBTEST-SW')
  const [[c0, q0], [c1, q1], [c2, q2]] = cards.map((c) => [c, c.questions[0]])
  const d = await opened(t, deckFrame(cards), { width: GEOM.wide })
  await assertDraft(d, draftOf([], [c0, q0]), 'open')
  await d.clickOn(HOOK.next)
  await assertDraft(d, draftOf([], [c1, q1]), '› with no text on the old front')
  await d.type('FBTEST typed')
  await assertDraft(d, draftOf([], [c1, q1, asWritten('FBTEST typed')]), 'typed on the front')
  await d.clickOn(HOOK.next)
  await assertDraft(d, draftOf([[c1, q1, 'FBTEST typed']], [c2, q2]), '› keeps the typed card\'s section')
  await d.clickOn(HOOK.prev)
  await assertDraft(d, draftOf([], [c1, q1, asWritten('FBTEST typed')]), '‹ back')
  const s = await settled(d)
  assert.ok(s.deck.backs.some((b) => b.key === entryKey(c0)), 'precondition: card 1 is behind: ' + show(s.deck.backs))
  const p = await tabSpot(d, entryKey(c0))
  assert.ok(p, 'precondition: card 1\'s tab is reachable')
  await d.click(p.x, p.y)
  await settled(d)
  assert.equal(await frontKey(d), entryKey(c0), 'the tab brought card 1 to the front')
  await assertDraft(d, draftOf([[c1, q1, 'FBTEST typed']], [c0, q0]), 'a back tab moves the header too')
  const draft = await draftNow(d)
  assert.equal(draft.split(BLOCK.newline).filter((line) => line.startsWith('[ask:')).length, 2, 'two sections, one of them the open header')
  assert.equal(draft.includes(BLOCK.end), false, 'no [/ask] while a card is expanded')
})

deckCase('DECK-EXPAND-ST-03', 'close with typed text', 'A6: text typed on the front (not confirmed) is under its header; close ⌄ → an answered section ending with [/ask]; reopened → its header last again with the text under it, the field showing it', async (t) => {
  const cards = freeCards(2, 'FBTEST-CT')
  const [c0, q0] = [cards[0], cards[0].questions[0]]
  const d = await opened(t, deckFrame(cards))
  await d.type('FBTEST typed')
  await assertDraft(d, draftOf([], [c0, q0, asWritten('FBTEST typed')]))
  await closeDeck(d)
  await assertDraft(d, blockOf([[c0, q0, 'FBTEST typed']]), 'closed')
  await d.openDeck()
  assert.equal(await frontKey(d), entryKey(c0), 'precondition: reopened on the same front')
  await assertDraft(d, draftOf([], [c0, q0, asWritten('FBTEST typed')]), 'reopened')
  assert.equal((await d.state()).deck.composer.value, 'FBTEST typed')
})

/** A7 (BVA of the front's place before the reload: first, middle, last of three; and closed). */
for (const [row, steps, open] of [['the first card', 0, true], ['the second card', 1, true], ['the last card', 2, true], ['closed, the second card in front', 1, false]]) {
  deckCase('DECK-EXPAND-ST-04', 'reload: ' + row, 'A7: three cards, ' + row + (open ? ' expanded' : ', then close ⌄') + '; a reload in the same tab (open and order kept in sessionStorage: ' + STORE.open + ', ' + STORE.order + ') → ' + (open ? 'the same card is expanded and the draft (kept by DSH) keeps its header' : 'no card expanded (no header); opened, the same card is in front'), async (t) => {
    const cards = freeCards(3, 'FBTEST-RL')
    const frame = deckFrame(cards)
    const d = await opened(t, frame)
    for (let i = 0; i < steps; i++) await d.clickOn(HOOK.next)
    const [card, q] = [cards[steps], cards[steps].questions[0]]
    assert.equal(await frontKey(d), entryKey(card), 'precondition: the front before the reload')
    if (!open) await closeDeck(d)
    assert.ok(await d.stored(STORE.order), 'the deck order is stored')
    const kept = await draftNow(d)
    await d.reload()
    // DSH keeps the session's draft across a reload; the harness's draft lives in the page, so it is put back.
    await d.setDraft(kept)
    await d.deliver(frame)
    if (open) {
      const s = await until(d, (x) => x.deck?.front?.key === entryKey(card))
      assert.equal(s.deck?.front?.key, entryKey(card), 'the same card is expanded after the reload: ' + show(s.deck && order(s)))
      await sleep(300)
      assert.equal(await draftNow(d), draftOf([], [card, q]), 'its header stays at the start of the draft')
      return
    }
    await sleep(300)
    assert.equal((await d.state()).deck, null, 'still closed')
    assert.equal(await draftNow(d), '', 'closed: no header')
    await d.openDeck()
    assert.equal(await frontKey(d), entryKey(card), 'opened: the same card in front')
  })
}

for (const [row, before, count, sentN] of [['the header alone', null, '1 / 2', 0], ['an answer, then the next front\'s header', (d) => answer(d, 'FBTEST one'), '1 / 1', 1]]) {
  deckCase('DECK-EXPAND-ST-05', row, 'A8: DSH sends a draft holding ' + row + ' (nothing under the header) → ' + (sentN ? 'only the answered question is marked sent' : 'nothing is marked sent: no sent line, both cards stay') + ' (' + count + ')', async (t) => {
    const cards = freeCards(2, 'FBTEST-HS')
    const d = await opened(t, deckFrame(cards))
    if (before) await before(d)
    const front = await expanded(d, cards)
    await assertDraft(d, draftOf(before ? [[cards[0], cards[0].questions[0], 'FBTEST one']] : [], front))
    await d.sendDraft(true)
    await sleep(SETTLE.outside)
    const s = await d.state()
    assert.equal(s.deck?.count, count, 'n / N: ' + show(s.deck?.count))
    assert.equal(s.sent.length > 0, sentN > 0, 'the sent line: ' + show(s.sent))
    assert.ok(order(s).includes(entryKey(front[0], front[1])), 'the expanded card was not sent')
  })
}

deckCase('DECK-EXPAND-DT-02', 'a contributed row in front', 'A4/A5: a contributed (non-answerable) row in front gets no header: nothing typed → empty draft; text typed on a question card before → that card\'s section, the block ending with [/ask]', async (t) => {
  const cards = freeCards(2, 'FBTEST-ROW')
  const row = contributedRow('fbtest-row-front', 'FBTEST-ROW contributed')
  const d = await opened(t, deckFrame(cards, [row]), { rowSlot: true, width: GEOM.wide })
  const toRow = async () => {
    let s = await d.state()
    for (let i = 0; i < 4 && !s.deck?.front?.rows.includes(row.id); i++) { await d.clickOn(HOOK.next); s = await d.state() }
    assert.deepEqual(s.deck?.front?.rows, [row.id], 'precondition: the row is in front: ' + show(s.deck?.front))
  }
  await toRow()
  await assertDraft(d, '', 'a row in front, nothing typed: no header')
  await bringToFront(d, entryKey(cards[0]))
  await d.type('FBTEST typed')
  await assertDraft(d, draftOf([], [cards[0], cards[0].questions[0], asWritten('FBTEST typed')]), 'a card in front: its header')
  await toRow()
  await assertDraft(d, blockOf([[cards[0], cards[0].questions[0], 'FBTEST typed']]), 'a row in front: the typed card\'s section, ending with [/ask]')
})

// ============================================================================ E the footer status follows the block (F1)
// The owner's bug F1 (2026-12-11): a confirmed answer edited in the composer (Small → Large) still read "✓ Answered ·
// “Small”" on the card and in fishball-asks:answers while the message carried Large. E1: the front card's footer status
// is what the question's line in the block says — blank: no status text and no data-fishball-deck-ok; [skip]: "✓
// Skipped"; else "✓ Answered · “<the current text>”", confirmed or not. E2: one owner per question's text — after any
// edit following a confirm (typing on the card, a pick, an edit of the block in DSH's composer) fishball-asks:answers no
// longer holds the question, its text is in fishball-asks:drafts; a skip edited to text drops the skip; text edited to
// [skip] drops the draft and records the skip. E3: the sent message carries the latest text.
/** The stored map at `storeKey` (an object keyed by entry key; {} when absent). */
async function storedMap(d, storeKey) {
  const raw = await d.stored(storeKey)
  if (raw === null) return {}
  const value = JSON.parse(raw)
  assert.ok(value && typeof value === 'object' && !Array.isArray(value), storeKey + ' is a map keyed by entry key: ' + raw)
  return value
}
/** E2: where the question `key` lives in sessionStorage: { answer: held in answers, draft: its draft text or null }. */
async function ownerOf(d, key) {
  const [answers, drafts] = [await storedMap(d, STORE.answers), await storedMap(d, STORE.drafts)]
  return { answer: Object.hasOwn(answers, key), draft: Object.hasOwn(drafts, key) ? drafts[key] : null }
}
/** E1: assert the front's footer status: null → no status text and no ok mark; else exactly `want` with the ok mark. */
async function assertStatus(d, want, note) {
  const s = await until(d, (x) => (x.deck?.front?.status?.text || null) === want)
  const status = s.deck?.front?.status ?? null
  if (want === null) {
    assert.ok(!status || status.text === '', note + ': no status text: ' + show(status))
    assert.ok(!status || status.ok === false, note + ': no ok mark: ' + show(status))
    return
  }
  assert.deepEqual(status, { text: want, ok: true }, note)
}
const SIZE = Object.freeze({ labels: Object.freeze(['Small', 'Large']), small: 'Small', large: 'Large' })
/** Two cards, a size question first; Small picked and confirmed, then the size card brought back to the front. */
async function confirmedSmall(t, lang = 'en') {
  const cards = [qCard([single('q', 'FBTEST-E which size?', SIZE.labels)]), qCard([free('q', 'FBTEST-E other?')])]
  const d = await opened(t, deckFrame(cards), { lang })
  await pick(d, [SIZE.small])
  await capture(d)
  await bringToFront(d, entryKey(cards[0]))
  await assertStatus(d, WORDS.status.answered[lang](SIZE.small), 'precondition: confirmed Small')
  assert.deepEqual(await ownerOf(d, entryKey(cards[0])), { answer: true, draft: null }, 'precondition: Small is the confirmed answer')
  return { d, cards, entries: cards.map((c) => [c, c.questions[0]]) }
}

for (const lang of ['en', 'zh']) {
  deckCase('DECK-STATUS-DT-01', 'the line → the status ' + lang, 'E1 (' + lang + '): a free question: nothing typed → no status, no ok mark; text typed (not confirmed) → "' + WORDS.status.answered[lang]('<text>') + '"; cleared → no status again; skipped (brought back) → "' + WORDS.status.skipped[lang] + '"', async (t) => {
    const cards = freeCards(2, 'FBTEST-ST')
    const d = await opened(t, deckFrame(cards), { lang })
    await assertStatus(d, null, 'nothing typed')
    await d.replace('FBTEST typed')
    await assertStatus(d, WORDS.status.answered[lang]('FBTEST typed'), 'typed, not confirmed')
    await d.replace('')
    await assertStatus(d, null, 'cleared')
    await confirmBy(d, () => d.clickOn(HOOK.skip))
    await bringToFront(d, entryKey(cards[0]))
    await assertStatus(d, WORDS.status.skipped[lang], 'skipped')
  })
}

/** E2 ST: confirmed Small, then edited to Large by `how` → the status and storage follow; the send carries Large. */
const EDITS = Object.freeze([
  ['typed on the card', async (d) => d.replace(SIZE.large)],
  ['the other option picked', async (d) => pick(d, [SIZE.large])],
  ['the block edited in DSH\'s composer', async (d, [[c0, q0]]) => d.setDraft(draftOf([], [c0, q0, SIZE.large]))],
])
for (const [row, edit] of EDITS) {
  deckCase('DECK-STATUS-ST-01', 'confirm, then ' + row, 'E1/E2/E3 (F1): Small picked and confirmed (status Small, held in answers) → ' + row + ' Large → the status reads Large; answers no longer holds the question, drafts holds Large; the draft DSH sends carries Large', async (t) => {
    const { d, cards, entries } = await confirmedSmall(t)
    const key = entryKey(cards[0])
    await edit(d, entries)
    await assertStatus(d, WORDS.status.answered.en(SIZE.large), 'after the edit')
    assert.deepEqual(await ownerOf(d, key), { answer: false, draft: SIZE.large }, 'one owner: the draft')
    await d.setPhase(DECK_LIVE.phase.sending)
    const sent = await draftNow(d)
    assert.ok(sent.includes(headerOf(...entries[0]) + BLOCK.newline + SIZE.large) && !sent.includes(SIZE.small), 'the sent draft carries Large: ' + show(sent))
    await d.endSend(true)
  })
}

deckCase('DECK-STATUS-ST-02', 'composer edit while behind', 'E1/E2: Small confirmed; while another card is in front the owner edits the size section in DSH\'s composer to Large → brought back, the size card reads Large and its field shows it; answers no longer holds it, drafts holds Large', async (t) => {
  const { d, cards, entries } = await confirmedSmall(t)
  await bringToFront(d, entryKey(cards[1]))
  await assertDraft(d, draftOf([[...entries[0], SIZE.small]], entries[1]), 'precondition: Small in the block')
  await d.setDraft(draftOf([[...entries[0], SIZE.large]], entries[1]))
  await sleep(QUIET_MS)
  const s = await bringToFront(d, entryKey(cards[0]))
  assert.equal(s.deck.composer.value, SIZE.large)
  await assertStatus(d, WORDS.status.answered.en(SIZE.large), 'brought back')
  assert.deepEqual(await ownerOf(d, entryKey(cards[0])), { answer: false, draft: SIZE.large })
})

/** E2 ST of skips: [row, from, edit, the status after, the owner after]. */
const SKIP_EDITS = Object.freeze([
  ['skip, then text typed on the card', 'skip', async (d) => d.replace('FBTEST now text'), WORDS.status.answered.en('FBTEST now text'), { answer: false, draft: 'FBTEST now text' }],
  ['skip, then text in DSH\'s composer', 'skip', async (d, [c0, q0]) => d.setDraft(draftOf([], [c0, q0, 'FBTEST composer text'])), WORDS.status.answered.en('FBTEST composer text'), { answer: false, draft: 'FBTEST composer text' }],
  ['text confirmed, then [skip] in DSH\'s composer', 'text', async (d, [c0, q0]) => d.setDraft(draftOf([], [c0, q0, BLOCK.skip])), WORDS.status.skipped.en, { answer: true, draft: null }],
])
for (const [row, from, edit, status, owner] of SKIP_EDITS) {
  deckCase('DECK-STATUS-ST-03', row, 'E1/E2: ' + row + ' → the status reads ' + show(status) + '; answers ' + (owner.answer ? 'holds the skip' : 'no longer holds the question') + ', drafts ' + (owner.draft === null ? 'holds no draft of it' : 'holds the text'), async (t) => {
    const cards = freeCards(2, 'FBTEST-SKE')
    const entry0 = [cards[0], cards[0].questions[0]]
    const d = await opened(t, deckFrame(cards))
    if (from === 'skip') await confirmBy(d, () => d.clickOn(HOOK.skip))
    else await answer(d, 'FBTEST confirmed text')
    await bringToFront(d, entryKey(cards[0]))
    assert.equal((await ownerOf(d, entryKey(cards[0]))).answer, true, 'precondition: confirmed')
    await edit(d, entry0)
    await assertStatus(d, status, row)
    await sleep(QUIET_MS)
    assert.deepEqual(await ownerOf(d, entryKey(cards[0])), owner, 'one owner')
  })
}

deckCase('DECK-STATUS-ST-04', 'reload after an edit', 'E2: Small confirmed, then Large typed on the card; a reload in the same tab → storage holds only the latest (no answer, the draft Large); the size card, expanded again, reads Large', async (t) => {
  const { d, cards } = await confirmedSmall(t)
  await d.replace(SIZE.large)
  await assertStatus(d, WORDS.status.answered.en(SIZE.large), 'edited')
  const kept = await draftNow(d)
  await d.reload()
  // DSH keeps the session's draft across a reload; the harness's draft lives in the page, so it is put back.
  await d.setDraft(kept)
  await d.deliver(deckFrame(cards))
  assert.deepEqual(await ownerOf(d, entryKey(cards[0])), { answer: false, draft: SIZE.large }, 'only the latest is stored')
  const s = await until(d, (x) => x.deck?.front?.key === entryKey(cards[0]))
  assert.equal(s.deck?.front?.key, entryKey(cards[0]), 'precondition: the size card is expanded again')
  await assertStatus(d, WORDS.status.answered.en(SIZE.large), 'after the reload')
})

// ============================================================================ D why a card came back; the answer's length
// Item D (2026-12-11). D3: a question whose given-back answer (returnedAnswers[]) carries a reason shows that reason,
// as given, on the card (data-fishball-deck-refused); none without a reason. D4: a question with maxLength N: while the
// field's trimmed text is longer than N code points the card shows "At most N characters." / "最多 N 字。"
// (data-fishball-deck-too-long) and neither the arrow nor Enter confirms; at N it confirms; no maxLength, no bound.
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
    await d.clickOn(HOOK.next)
    s = await d.state()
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

/** D4 BVA: N = LIMIT.max; texts of N-1, N, N+1 code points (plain and astral) and N padded with blanks. */
const LIMIT = Object.freeze({ max: 5, astral: '\u{1F600}', plain: 'x', pad: '  ' })
const LENGTHS = Object.freeze([
  ['N-1', LIMIT.plain.repeat(LIMIT.max - 1), true],
  ['N', LIMIT.plain.repeat(LIMIT.max), true],
  ['N+1', LIMIT.plain.repeat(LIMIT.max + 1), false],
  ['N astral (2N UTF-16 units)', LIMIT.astral.repeat(LIMIT.max), true],
  ['N+1 astral', LIMIT.astral.repeat(LIMIT.max + 1), false],
  ['N padded with blanks (trimmed)', LIMIT.pad + LIMIT.plain.repeat(LIMIT.max) + LIMIT.pad, true],
])
for (const [row, text, ok] of LENGTHS) {
  for (const [way, press] of ROTATION.confirm) {
    deckCase('DECK-LONG-BVA-01', row + ', ' + way, 'D4: maxLength ' + LIMIT.max + ', field text of ' + row + ' → ' + (ok ? 'no too-long line; ' + way + ' confirms' : 'the line "' + WORDS.tooLong.en(LIMIT.max) + '"; ' + way + ' does nothing (the card stays in front, unanswered)'), async (t) => {
      const cards = [qCard([free('q', 'FBTEST-L short?', { maxLength: LIMIT.max })]), qCard([free('q', 'FBTEST-L other?')])]
      const d = await opened(t, deckFrame(cards))
      await d.replace(text)
      let s = await d.state()
      assert.equal(s.deck.composer.value, text, 'precondition: the field holds the text')
      assert.deepEqual(s.deck.front.tooLong, ok ? [] : [WORDS.tooLong.en(LIMIT.max)])
      if (ok) {
        s = await confirmBy(d, () => press(d))
        assert.equal(s.deck.front.key, entryKey(cards[1]), 'confirmed')
        assert.equal(tickOf(s, entryKey(cards[0])), true)
        return
      }
      await press(d)
      await sleep(FLASH.ms + FLASH.slackMs)
      s = await d.state()
      assert.equal(s.deck.front.key, entryKey(cards[0]), 'not confirmed')
      assert.deepEqual(await ownerOf(d, entryKey(cards[0])), { answer: false, draft: text }, 'no confirmed answer')
    })
  }
}
deckCase('DECK-LONG-ST-01', 'the line follows the text', 'D4 (zh): maxLength ' + LIMIT.max + ': N+1 → "' + WORDS.tooLong.zh(LIMIT.max) + '"; cut to N → gone and Enter confirms; a question without maxLength takes 600 characters with no line', async (t) => {
  const cards = [qCard([free('q', 'FBTEST-L bounded?', { maxLength: LIMIT.max })]), qCard([free('q', 'FBTEST-L unbounded?')])]
  const d = await opened(t, deckFrame(cards), { lang: 'zh' })
  await d.replace(LIMIT.plain.repeat(LIMIT.max + 1))
  assert.deepEqual((await d.state()).deck.front.tooLong, [WORDS.tooLong.zh(LIMIT.max)])
  await d.replace(LIMIT.plain.repeat(LIMIT.max))
  assert.deepEqual((await d.state()).deck.front.tooLong, [])
  let s = await confirmBy(d, () => d.key('Enter'))
  assert.equal(s.deck.front.key, entryKey(cards[1]))
  const long = LIMIT.plain.repeat(600)
  await d.replace(long)
  assert.deepEqual((await d.state()).deck.front.tooLong, [], 'no maxLength: unbounded')
  await confirmBy(d, () => d.key('Enter'))
  s = await until(d, (x) => x.deck === null)
  assert.equal(s.pile?.done, WORDS.done(2), 'both confirmed, the window closed: ' + show(s.pile))
})

// ============================================================================ R13 close runs once
deckCase('DECK-CLOSE-ST-01', 'double close', 'R13: close ⌄ pressed twice while the window is closing → it closes once (the pile back, open not stored, no error); reopened at once, the window stays open (no second close lands later)', async (t) => {
  const d = await opened(t, deckFrame(freeCards(2, 'FBTEST-CLOSE2')))
  await d.run('(() => { const b = document.querySelector(' + show(HOOK.close) + '); b.click(); b.click(); return true })()')
  await sleep(60)
  await d.run('(() => { document.querySelector(' + show(HOOK.close) + ')?.click(); return true })()')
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

// ============================================================================ R7 answered state
const CLOSES = Object.freeze([
  ['2 cards, answer 1', 2, ['a'], false],
  ['2 cards, answer 2', 2, ['a', 'a'], true],
  ['2 cards, skip 2', 2, ['s', 's'], true],
  ['3 cards, answer 1 and skip 1', 3, ['a', 's'], false],
  ['3 cards, skip, answer, answer', 3, ['s', 'a', 'a'], true],
])
for (const [row, n, acts, closes] of CLOSES) {
  deckCase('DECK-DONE-BVA-01', row, 'R7: ' + row + ' → ' + (closes ? 'the last unanswered one confirmed: the window closes after its flash and drop; the pile reads ✓ ' + acts.length : 'one still unanswered: the window stays, the answered tabs show ✓'), async (t) => {
    const cards = freeCards(n, 'FBTEST-DONE-' + n)
    const d = await opened(t, deckFrame(cards))
    for (const act of acts) {
      if (act === 's') await d.clickOn(HOOK.skip)
      else await answer(d, 'FBTEST done')
    }
    if (closes) {
      const s = await until(d, (x) => x.deck === null)
      assert.equal(s.deck, null, 'closed')
      assert.equal(s.pile?.done, WORDS.done(acts.length), show(s.pile))
    } else {
      await sleep(400)
      const s = await d.state()
      assert.ok(s.deck, 'still open')
      for (const c of cards.slice(0, acts.length)) assert.equal(tickOf(s, entryKey(c)), true, 'answered ✓: ' + show(s.deck.backs))
    }
  })
}

deckCase('DECK-STALE-ST-01', 'stale locks', 'a stale stream locks the options, Skip and the field and shows the stale notice; a fresh frame unlocks them', async (t) => {
  const card = qCard([single('q1', 'FBTEST-STALE a?', ['Yes', 'No']), single('q2', 'FBTEST-STALE b?', ['Yes', 'No'])])
  const d = await opened(t, deckFrame([card]))
  await answer(d, 'Yes')
  await d.fail(false)
  const s = await d.state()
  assert.equal(s.deck.notice, 'stale')
  assert.ok(s.deck.front.options.every((o) => o.disabled), 'options locked')
  assert.equal(s.deck.front.skip?.disabled, true, 'Skip locked')
  assert.equal(s.deck.composer.disabled, true, 'field locked')
  await d.deliver(deckFrame([card]))
  const r = await d.state()
  assert.equal(r.deck.notice, null)
  assert.ok(r.deck.front.options.every((o) => !o.disabled))
  assert.equal(r.deck.front.skip?.disabled, false)
  assert.equal(r.deck.composer.disabled, false)
  await assertNoSendPort(d)
})

// ============================================================================ returned answers
deckCase('DECK-RET-ST-01', 'returned answers', 'returnedAnswers on a pending card arrive as an answer (the pile reads ✓ 1) and the block carries it; nothing is posted', async (t) => {
  const card = qCard([single('q1', 'FBTEST-RET which?', ['Preview', 'Stable'])])
  const other = qCard([free('q', 'FBTEST-RET other?')])
  const returned = { ...card, returnedAnswers: [{ id: 'q1', selected: ['Preview'], returnedAt: card.askedAt + 600_000 }] }
  const d = await live.open(t)
  await d.deliver(deckFrame([returned, other]))
  const s = await until(d, (x) => x.pile?.done === WORDS.done(1))
  assert.equal(s.pile?.done, WORDS.done(1), show(s.pile))
  await assertDraft(d, blockOf([[card, card.questions[0], 'Preview']]))
  await assertNoSendPort(d)
})

// ============================================================================ R9 a host without the input face
deckCase('DECK-HOST-EP-01', 'no input face', 'R9: a dock without inputActions / useInput still draws the pile and the deck; picks, typing and confirm work (the slide, ✓), the last answer closes the window; no error', async (t) => {
  const cards = [qCard([single('q', 'FBTEST-HOST pick?', ['Yes', 'No'])]), qCard([free('q', 'FBTEST-HOST text?')])]
  const d = await live.open(t, { noInput: true })
  await d.deliver(deckFrame(cards))
  assert.equal((await d.state()).pile?.count, '2')
  await d.openDeck()
  await d.clickOn(HOOK.option('Yes'))
  assert.equal((await d.state()).deck.composer.value, 'Yes')
  let s = await confirmBy(d, () => d.key('Enter'))
  assert.equal(s.deck.front.key, entryKey(cards[1]))
  assert.equal(tickOf(s, entryKey(cards[0])), true)
  await answer(d, 'FBTEST host')
  s = await until(d, (x) => x.deck === null)
  assert.equal(s.deck, null)
  assert.equal(s.pile?.done, WORDS.done(2))
  assert.deepEqual(await d.inserts(), [], 'nothing written')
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

// ============================================================================ R8 review cards
for (const lang of ['en', 'zh']) {
  deckCase('DECK-REV-ST-01', 'task review ' + lang, 'R8 (' + lang + '): a card of source fishball-taskboard:review is a Review — tag "' + WORDS.reviewTag[lang] + '", the "' + WORDS.taskReview[lang] + '" chip — and answers like a question: its option, the field and the arrow, no Skip (requiresAnswer); a pick writes the block; typed text over the pick warns first; Enter flings it, ✓ on its tab, the next card in front', async (t) => {
    const review = reviewCard('fbtest-rev-' + lang, 'FBTEST review task')
    const question = qCard([free('q', 'FBTEST-REV question?')])
    const d = await opened(t, deckFrame([review, question]), { lang })
    let s = await d.state()
    const q = review.questions[0]
    assert.equal(s.deck.front.key, entryKey(review))
    assert.equal(s.deck.front.tag, WORDS.reviewTag[lang])
    assert.ok(s.deck.front.text.includes(WORDS.taskReview[lang]), 'the chip: ' + s.deck.front.text)
    assert.deepEqual(s.deck.front.options.map((o) => o.label), [REVIEW.option.final])
    assert.equal(s.deck.front.skip, null, 'no Skip on a requiresAnswer card')
    assert.ok(s.deck.composer && !s.deck.composer.disabled, 'the field is enabled')
    assert.equal(s.deck.send?.label, WORDS.sendLabel[lang])
    await d.clickOn(HOOK.option(REVIEW.option.final))
    assert.equal((await d.state()).deck.composer.value, REVIEW.option.final)
    await assertDraft(d, draftOf([], [review, q, asWritten(REVIEW.option.final)]))
    await d.replace('FBTEST fix the docs first')
    await d.clickOn(HOOK.option(REVIEW.option.final))
    // The warned click leaves focus on the option: confirm from the field (Enter there).
    s = await d.state()
    assert.equal(s.deck.front.warnings.length, 1, 'the pick warning')
    assert.ok(s.deck.front.warnings[0].text.includes(WORDS.pickWarning[lang]))
    assert.equal(s.deck.composer.value, 'FBTEST fix the docs first')
    await capture(d)
    s = await d.state()
    assert.equal(s.deck.front.key, entryKey(question), 'the next card')
    assert.equal(tickOf(s, entryKey(review)), true, '✓ on the review\'s tab')
    await assertDraft(d, draftOf([[review, q, 'FBTEST fix the docs first']], [question, question.questions[0]]))
    await assertNoSendPort(d)
  })
}

deckCase('DECK-REV-ST-02', 'stale and withdrawn', 'R8: with a question and a review: the review is after the question (askedAt); while stale its option and field lock like any card\'s; a frame without the review withdraws it and the question stays', async (t) => {
  const card = qCard([free('q', 'FBTEST-REV question?')])
  const review = reviewCard('fbtest-rev-st', 'FBTEST review st')
  const d = await opened(t, deckFrame([review, card]))
  let s = await d.state()
  assert.equal(s.deck.front.key, entryKey(card))
  await d.clickOn(HOOK.next)
  s = await d.state()
  assert.equal(s.deck.front.key, entryKey(review))
  await d.fail(false)
  s = await d.state()
  assert.ok(s.deck.front.options.every((o) => o.disabled), 'locked while stale')
  assert.equal(s.deck.composer.disabled, true)
  await d.deliver(deckFrame([card]))
  s = await d.state()
  assert.equal(s.deck.count, '1 / 1')
  assert.equal(s.deck.front.key, entryKey(card))
})
