/**
 * fishball-ui's question deck (owner-approved design v9, relayed by the lead, 2026-12-10): the closed pile in
 * DSH's `conversation.input.dock`, the deck window in the `conversation.composer` chain, answering into the
 * composer copy, sending, returned answers, images and contributed review rows. Black-box rows written from
 * the requirements R1–R11 alone (client.asks*.js was not read), in a real Chromium page
 * (./support/deck-live.mjs) on DSH's page styles, with trusted pointer and keyboard input.
 *
 * Techniques: decision tables (DT) for manager / frame / card partitions, option and text → wire answer,
 * refusal reply × language; equivalence partitions (EP) for titles, image markers and storage; boundary
 * values (BVA) for the pile count (0, 1, 99, 100), the pairing width (471/472 for the 440px content rule,
 * 599/600 for narrow), the behind-card caps and blank text; state transitions (ST) for open/close, arrivals,
 * capture, send, refusal, staleness and returned answers; for the window height, EP of its re-measure triggers, BVA of
 * the distance around the clamp at 0 and the rounding, a DT of the reference top, and ST of open → move → event and
 * close → reopen. The hit-area rows (R6) probe Chromium's
 * elementFromPoint beside, above and on each back tab and move the real pointer there.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { removedPermissionCard } from './support/ask-card.mjs'
import { BROWSER, DECK_LIVE, deckLive } from './support/deck-live.mjs'
import { HOOK, MANAGER, OTHER, STORE, WORDS, deckFrame, entryKey, free, freeCards, multi, qCard, reviewRow, single } from './support/deck-cards.mjs'

const live = deckLive()
after(() => live.stop())

/** Layout numbers of the requirement (R5, R6, R8, R10) and the test's own tolerances. */
const GEOM = Object.freeze({
  pairContent: 440, sidePad: 16, narrowPad: 8, narrowBelow: 600, wideBehind: 4, singleBehind: 3,
  lift: -6, liftSeconds: '0.18s', liftSettleMs: 320, epsilon: 1, edge: 3, room: 6,
  imageMax: Object.freeze({ wide: 260, narrow: 200 }), wide: 760, narrow: 520, singleColumn: 440,
  sentMs: 2600, sentSlackMs: 900, far: Object.freeze({ x: 1150, y: 880 }),
})
const show = (v) => JSON.stringify(v)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/** An SVG data URL of a w×h image of one colour. */
const svg = (w, h, fill) => 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '"><rect width="' + w + '" height="' + h + '" fill="' + fill + '"/></svg>')

/** A browser row: skipped where no Chromium exists. */
function deckCase(id, row, title, fn) {
  caseTest(id, row, title, async (t) => {
    if (!chromeBinary()) { t.skip(BROWSER.skipNoChrome); return }
    await fn(t)
  })
}
/** A fresh page that has shown `frame`, with the deck opened from the pile. */
async function opened(t, frame, options) {
  const d = await live.open(t, options)
  await d.deliver(frame)
  await d.openDeck()
  return d
}
/** Poll the page state until `check(state)` holds; answers the last state. */
async function until(d, check, budget = 3000) {
  const end = Date.now() + budget
  let s = await d.state()
  while (!check(s) && Date.now() < end) { await sleep(30); s = await d.state() }
  return s
}
/** Capture `text` as the front question's answer (typed, then Enter). */
async function answer(d, text) { await d.replace(text); await d.key('Enter') }
const frontKey = async (d) => (await d.state()).deck?.front?.key ?? null
const order = (s) => [s.deck.front.key, ...s.deck.backs.map((b) => b.key)]
const bodiesOf = async (d) => (await d.posts()).map((p) => p.body)
/** The front's options whose aria-checked is "true", in option order. */
const pickedLabels = (s) => s.deck.front.options.filter((o) => o.checked === 'true').map((o) => o.label)
/** Of `labels`, those clicked an odd number of times in `clicks`, in option order (what a multi-select toggle leaves picked). */
const toggled = (labels, clicks) => labels.filter((l) => clicks.filter((c) => c === l).length % 2 === 1)
/** Click each option label in turn on the front card. */
async function pick(d, clicks) { for (const label of clicks) await d.clickOn(HOOK.option(label)) }
/** Capture the composer copy's text as it is (focus, then Enter). */
async function capture(d) { await d.run('document.querySelector(' + JSON.stringify(HOOK.composer) + ').focus(), true'); await d.key('Enter') }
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
  const d = await opened(t, deckFrame(cards))
  const s = await d.state()
  assert.equal(s.pile.count, '1', show(s.pile))
  assert.equal(s.deck.count, '1 / 1')
  assert.equal(s.deck.front.key, entryKey(own))
  assert.deepEqual(s.deck.backs, [])
})

deckCase('DECK-MGR-ST-01', 'registrations', 'R1/R4: the pile is dock entry fishball-asks (order -10); no composer entry while closed; open → one conversation.composer entry fishball-asks-deck that selects only the manager and declares fishball.waiting.row {list, session}; close ⌄ → disposed, the default composer back, open not stored', async (t) => {
  const d = await live.open(t)
  await d.deliver(deckFrame([qCard([free('q', 'FBTEST-REG?')])]))
  assert.deepEqual(await d.run('deckProbe.dockEntries()'), [{ id: 'fishball-asks', order: -10 }])
  assert.deepEqual(await d.run('deckProbe.composerEntries()'), [], 'closed: no composer entry')
  await d.openDeck()
  const [entry, ...more] = await d.run('deckProbe.composerEntries()')
  assert.equal(more.length, 0)
  assert.equal(entry.id, 'fishball-asks-deck')
  assert.equal(entry.other, null, 'another session is not selected')
  assert.deepEqual(entry.mine, { sessionId: MANAGER })
  assert.deepEqual(entry.children, { 'fishball.waiting.row': { kind: 'list', scope: 'session' } })
  const s = await d.state()
  assert.equal(s.defaultComposer, false)
  assert.equal(s.storage.open, '1')
  assert.ok(s.deck.text.includes(WORDS.waiting), 'head: ' + s.deck.text)
  await d.clickOn(HOOK.close)
  const closed = await until(d, (x) => x.deck === null)
  assert.equal(closed.deck, null, 'close ⌄ closes the window')
  assert.deepEqual(await d.run('deckProbe.composerEntries()'), [])
  assert.equal(closed.defaultComposer, true)
  assert.notEqual(closed.storage.open, '1')
  assert.equal(closed.pile?.count, '1', 'the pile is back')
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

deckCase('DECK-ENTRY-ST-01', 'arrival order', 'R2: entries follow askedAt (whatever the frame order), a card\'s questions consecutive, then the contributed rows', async (t) => {
  const first = qCard([free('a', 'FBTEST-O1 first?'), free('b', 'FBTEST-O1 second?')])
  const second = qCard([free('a', 'FBTEST-O2?')])
  const third = qCard([free('a', 'FBTEST-O3?')])
  const row = reviewRow('fbtest-order-row', 'FBTEST-O review')
  const d = await opened(t, deckFrame([third, first, second], [row]), { width: GEOM.wide, rowSlot: true })
  const s = await d.state()
  const keys = order(s)
  assert.deepEqual(keys.slice(0, 4), [entryKey(first, first.questions[0]), entryKey(first, first.questions[1]), entryKey(second), entryKey(third)])
  assert.equal(keys.length, 5)
  const last = s.deck.backs.at(-1)
  assert.equal(last.depth, 4)
  assert.ok(last.tab.startsWith(WORDS.tag.review) && last.tab.includes('FBTEST-O review'), 'the row is last: ' + show(last))
})

deckCase('DECK-ENTRY-DT-01', 'kinds', 'R2: a question with an approve:true option → tag Approval, a High risk chip, "Approves the high-risk action" on that option only; options without approve and free text → Question, no chip; a contributed row → Review', async (t) => {
  const approval = qCard([single('q', 'FBTEST-K deploy to prod?', ['Hold', { label: 'Deploy', approve: true }])])
  const plain = qCard([single('q', 'FBTEST-K which mirror?', ['North', 'South'])])
  const text = qCard([free('q', 'FBTEST-K any notes?')])
  const d = await opened(t, deckFrame([approval, plain, text], [reviewRow('fbtest-kind-row', 'FBTEST-K review')]), { rowSlot: true })
  const seen = []
  for (let i = 0; i < 4; i++) {
    const s = await d.state()
    seen.push(s.deck.front)
    await d.clickOn(HOOK.next)
  }
  const [a, p, f, r] = seen
  assert.equal(a.tag, WORDS.tag.approval)
  assert.ok(a.text.includes(WORDS.highRisk), 'High risk chip: ' + a.text)
  assert.deepEqual(a.options.map((o) => [o.label, o.text.includes(WORDS.approves)]), [['Hold', false], ['Deploy', true]])
  for (const [front, label] of [[p, 'options'], [f, 'free text']]) {
    assert.equal(front.tag, WORDS.tag.question, label)
    assert.equal(front.text.includes(WORDS.highRisk), false, label + ': no High risk chip')
    assert.equal(front.text.includes(WORDS.approves), false, label)
  }
  assert.equal(r.tag, WORDS.tag.review)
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
  assert.equal((await d.state()).pile.done, null, 'nothing answered')
  await d.openDeck()
  await answer(d, 'FBTEST one')
  await answer(d, 'FBTEST two')
  assert.equal((await d.posts()).length, 0, 'one entry is still unanswered')
  await d.clickOn(HOOK.close)
  const s = await until(d, (x) => x.deck === null)
  assert.equal(s.pile.done, WORDS.done(2), show(s.pile))
})

deckCase('DECK-PILE-ST-05', 'in flight not counted', 'R3: N counts entries not in flight: 3 entries, one answered and sent with "Send answered" (held) → the pile reads 2', async (t) => {
  const d = await opened(t, deckFrame(freeCards(3, 'FBTEST-FLIGHT')))
  await d.reply({ hold: true, status: 200, json: { ok: true } })
  await answer(d, 'FBTEST flight')
  await d.clickOn(HOOK.early)
  const s = await until(d, (x) => x.posts === 1 && x.pile?.count === '2')
  assert.equal(s.posts, 1)
  assert.equal(s.pile?.count, '2', show(s.pile))
  await d.release()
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

deckCase('DECK-LAYOUT-EP-02', 'review row', 'R4 layout (the owner, 2026-12-11) / R11: a review row (non-answerable) card\'s content — its chips and the fishball.waiting.row slot — sits at the bottom of the scroll area, the free space above it', async (t) => {
  const d = await opened(t, deckFrame([], [reviewRow('fbtest-layout-row', 'FBTEST-L review')]), { rowSlot: true })
  const m = await cardLayout(d)
  assert.equal(m.answer, null, 'precondition: no answer block on a review card')
  assert.equal(m.parts.row.length, 1, 'precondition: the row slot draws: ' + show(m.parts))
  assertCardParts(m, 'review')
  assert.equal(assertCardLayout(m, 'review'), false, 'precondition: a short review card')
  assert.ok(m.message.top - m.area.top > GEOM.epsilon, 'blank space above: ' + show(m))
})

// ============================================================================ R4 exit animations play once (the owner, 2026-12-11)
// An answer or a Skip flings a copy of the card sideways; a manual switch (‹ ›) drops copies of the cards in front
// down and out. Those copies are the deck's exit animation and play once, in the window they were made for: closing
// the window right after and reopening it from the pile shows no copy of those cards again. Hooks: an exit copy is a
// .fb-deck-ghost element carrying the card's data-key; a fling's copy is also .fb-deck-flung.
const EXIT = Object.freeze({
  /** How long a row watches the reopened window: well past any exit animation (a fling takes about 1s). */
  watchMs: 1600,
  budgetMs: 3000,
})
/** Page-side, installed before the deck opens: records every exit copy as it appears (inserted or reclassed). */
const EXIT_PROBE = String(function installExitProbe() {
  const seen = []
  const ghost = 'fb-deck-ghost'
  const note = (el) => seen.push({ key: el.getAttribute('data-key'), flung: el.classList.contains('fb-deck-flung') })
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'attributes') { if (r.target.classList.contains(ghost) && !String(r.oldValue ?? '').split(/\s+/).includes(ghost)) note(r.target); continue }
      for (const n of r.addedNodes) if (n.nodeType === 1) for (const el of [n, ...n.querySelectorAll('.' + ghost)]) if (el.classList.contains(ghost)) note(el)
    }
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true })
  window.exitProbe = { count: () => seen.length, since: (n) => seen.slice(n) }
})
/** A fresh page with the exit probe, showing `frame`, the deck opened. */
async function exitDeck(t, frame) {
  const d = await live.open(t)
  await d.run('(' + EXIT_PROBE + ')(), true')
  await d.deliver(frame)
  await d.openDeck()
  return d
}
const exitMark = (d) => d.run('exitProbe.count()')
const exitsSince = (d, mark) => d.run('exitProbe.since(' + mark + ')')
/** Close ⌄ at once, wait for the window to be gone, reopen it from the pile; answers the probe mark at the reopen. */
async function closeAndReopen(d) {
  await d.clickOn(HOOK.close)
  assert.equal((await until(d, (x) => x.deck === null)).deck, null, 'the window closed')
  const mark = await exitMark(d)
  await d.openDeck()
  return mark
}
/** Assert that over the watch period after `mark` no copy of `keys` and no fling appeared. */
async function assertNoReplay(d, mark, keys, note) {
  await sleep(EXIT.watchMs)
  const after_ = await exitsSince(d, mark)
  assert.deepEqual(after_.filter((x) => keys.includes(x.key)), [], note + ': an exit copy of the exited card(s) replayed in the reopened window')
  assert.deepEqual(after_.filter((x) => x.flung), [], note + ': a fling played in the reopened window without an answer')
  assert.ok((await d.state()).deck, note + ': the reopened window is open')
}
/** The exit rows: what is done on the open deck (`before` first, its own animation let finish), and whether it flings. */
const EXITS = Object.freeze([
  ['answer', null, (d) => answer(d, 'FBTEST-EXIT answer'), true],
  ['skip', null, (d) => d.clickOn(HOOK.skip), true],
  ['manual switch ›', null, async (d) => { await d.clickOn(HOOK.next); await d.clickOn(HOOK.next) }, false],
  ['manual switch ‹', (d) => d.clickOn(HOOK.next), (d) => d.clickOn(HOOK.prev), false],
  ['answer, then Send answered (sent note)', null, async (d) => { await answer(d, 'FBTEST-EXIT early'); await d.clickOn(HOOK.early) }, true],
])
for (const [row, before, act, flings] of EXITS) {
  deckCase('DECK-EXIT-ST-01', row, 'R4 exit (the owner, 2026-12-11): ' + row + ' → its exit copies (' + (flings ? 'a fling' : 'drop-out ghosts') + ') play; close ⌄ at once and reopen from the pile → no copy of those cards and no fling appears in the reopened window', async (t) => {
    const d = await exitDeck(t, deckFrame(freeCards(4, 'FBTEST-EXIT')))
    if (before) { await before(d); await sleep(EXIT.watchMs) }
    const start = await exitMark(d)
    await act(d)
    const exits = await exitsSince(d, start)
    assert.ok(exits.length > 0, 'precondition: the exit animation played')
    assert.ok(exits.every((x) => x.flung === flings), (flings ? 'answers fling' : 'switches drop, no fling') + ': ' + show(exits))
    const mark = await closeAndReopen(d)
    await assertNoReplay(d, mark, exits.map((x) => x.key), row)
  })
}

deckCase('DECK-EXIT-ST-02', 'fresh answer animates', 'R4 exit (the owner, 2026-12-11), the control: answer, close ⌄, reopen (no replay); then answering the front in the reopened window flings that card', async (t) => {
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
  while (!fresh.some((x) => x.flung && x.key === front) && Date.now() < end) { await sleep(30); fresh = await exitsSince(d, again) }
  assert.ok(fresh.some((x) => x.flung && x.key === front), 'the fresh answer flings its card: ' + show(fresh))
  assert.deepEqual(fresh.filter((x) => first.includes(x.key)), [], 'still no copy of the first answered card')
})

deckCase('DECK-EXIT-ST-03', 'last send closes', 'R4 exit (the owner, 2026-12-11) / R8: answering the last card sends everything (both cards fling); the frame without them closes the window; a new card arrives and the owner reopens from the pile at once → no copy of the sent cards and no fling', async (t) => {
  const cards = freeCards(2, 'FBTEST-EXIT3')
  const d = await exitDeck(t, deckFrame(cards))
  const start = await exitMark(d)
  await answer(d, 'FBTEST-EXIT3 one')
  await answer(d, 'FBTEST-EXIT3 two')
  assert.equal((await d.posts()).length, 1, 'precondition: the last answer sent everything')
  const exited = (await exitsSince(d, start)).filter((x) => x.flung).map((x) => x.key)
  assert.deepEqual([...new Set(exited)].sort(), cards.map((c) => entryKey(c)).sort(), 'precondition: both cards flung')
  await d.deliver(deckFrame([]))
  assert.equal((await until(d, (x) => x.deck === null, GEOM.sentMs + GEOM.sentSlackMs)).deck, null, 'the window closed')
  const mark = await exitMark(d)
  await d.deliver(deckFrame([qCard([free('q', 'FBTEST-EXIT3 new?')])]))
  await d.openDeck()
  await assertNoReplay(d, mark, exited, 'reopened after the last send')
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
  const seat = document.getElementById(spec.ids.composer)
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
async function heightDeck(t, options) {
  const d = await heightPage(t, options)
  await d.openDeck()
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
  const d = await heightDeck(t, { before: (x) => x.run('heightProbe.shift(-' + (x.spec.height + HEIGHT.step) + '), true') })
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
 * The multi-select pick warning (the owner, 2026-12-11: "有输入的时候点选项会弹出提示…再次点击才会生效"). ST: each row
 * is a sequence of steps on the front card, each followed by what the front shows: whether ONE warning
 * (role=status, the language's words) is up, the composer text, and the checked options. `labelsOnly` (where
 * which options stay checked is not specified) asks only that the text be exactly the checked labels, `has` among them.
 */
const PICKS = Object.freeze({ labels: Object.freeze(['Lint', 'Smoke tests', 'Docs']), notes: 'FBTEST notes', more: 'FBTEST notes more', extra: 'Lint, FBTEST extra' })
const [LINT, SMOKE] = PICKS.labels
const STEP = Object.freeze({
  type: (text) => ['type', text], click: (label) => ['click', label], next: ['next'], prev: ['prev'],
})
const warned = (value, picked = []) => ({ warn: true, value, picked })
const applied = (value, picked) => ({ warn: false, value, picked })
const ofLabels = (picked) => applied(picked.join(CHOICE.separator), picked)
const typed = (value) => ({ warn: false, value })
const WARN_ROWS = Object.freeze([
  ['free text, the same option twice', 'en', multi, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), warned(PICKS.notes)], [STEP.click(LINT), ofLabels([LINT])]]],
  ['free text, the same option twice (zh)', 'zh', multi, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), warned(PICKS.notes)], [STEP.click(LINT), ofLabels([LINT])]]],
  ['empty, then only picked labels: no warning', 'en', multi, [
    [STEP.click(LINT), ofLabels([LINT])], [STEP.click(SMOKE), ofLabels([LINT, SMOKE])], [STEP.click(LINT), ofLabels([SMOKE])]]],
  ['picked labels plus typed text', 'en', multi, [
    [STEP.click(LINT), ofLabels([LINT])], [STEP.type(PICKS.extra), typed(PICKS.extra)],
    [STEP.click(SMOKE), { warn: true, value: PICKS.extra }], [STEP.click(SMOKE), { warn: false, labelsOnly: true, has: SMOKE }]]],
  ['typing removes the warning', 'en', multi, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), warned(PICKS.notes)],
    [STEP.type(PICKS.more), typed(PICKS.more)], [STEP.click(LINT), warned(PICKS.more)], [STEP.click(LINT), ofLabels([LINT])]]],
  ['another option moves the warning', 'en', multi, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), warned(PICKS.notes)],
    [STEP.click(SMOKE), warned(PICKS.notes)], [STEP.click(SMOKE), ofLabels([SMOKE])]]],
  ['moved, then back to the first option', 'en', multi, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), warned(PICKS.notes)], [STEP.click(SMOKE), warned(PICKS.notes)],
    [STEP.click(LINT), warned(PICKS.notes)], [STEP.click(LINT), ofLabels([LINT])]]],
  ['switching cards removes the warning', 'en', multi, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), warned(PICKS.notes)],
    [STEP.next, applied('', [])], [STEP.prev, applied(PICKS.notes, [])], [STEP.click(LINT), warned(PICKS.notes)], [STEP.click(LINT), ofLabels([LINT])]]],
  ['single-select is unchanged', 'en', single, [
    [STEP.type(PICKS.notes), typed(PICKS.notes)], [STEP.click(LINT), applied(LINT, [LINT])], [STEP.click(SMOKE), applied(SMOKE, [SMOKE])]]],
])
/** Do one step of a WARN_ROWS sequence on the deck. */
async function stepOn(d, [kind, arg]) {
  if (kind === 'type') await d.replace(arg)
  else if (kind === 'click') await pick(d, [arg])
  else await d.clickOn(HOOK[kind])
}
for (const [row, lang, make, steps] of WARN_ROWS) {
  deckCase('DECK-ANS-ST-06', row, 'R7 (pick warning, ' + lang + '): ' + steps.map(([[kind, arg], want]) => kind + (arg === undefined ? '' : ' ' + show(arg)) + ' → ' + (want.warn ? 'warning' : 'no warning') + (want.value === undefined ? '' : ', text ' + show(want.value))).join('; '), async (t) => {
    const d = await opened(t, deckFrame([qCard([make('q', 'FBTEST-WARN ' + row + '?', PICKS.labels)]), qCard([make('q', 'FBTEST-WARN other?', PICKS.labels)])]), { lang })
    for (const [i, [step, want]] of steps.entries()) {
      await stepOn(d, step)
      const s = await d.state()
      const at = 'after step ' + (i + 1) + ' (' + step.join(' ') + ')'
      const { warnings, options } = s.deck.front
      assert.equal(warnings.length, want.warn ? 1 : 0, at + ': warnings ' + show(warnings))
      if (want.warn) {
        assert.equal(warnings[0].role, 'status', at)
        assert.ok(warnings[0].text.includes(WORDS.pickWarning[lang]), at + ': ' + warnings[0].text)
      }
      if (want.value !== undefined) assert.equal(s.deck.composer.value, want.value, at + ': text')
      if (want.picked !== undefined) assert.deepEqual(pickedLabels(s), want.picked, at + ': checked')
      if (want.labelsOnly) {
        assert.equal(s.deck.composer.value, pickedLabels(s).join(CHOICE.separator), at + ': only the checked labels ' + show(options))
        assert.ok(pickedLabels(s).includes(want.has), at + ': ' + want.has + ' checked')
      }
    }
  })
}

deckCase('DECK-ANS-ST-01', 'Enter captures', 'R7: Enter with text captures it for the front question: no POST yet, the composer empties, the card goes behind with ✓ on its tab, the next unanswered card is the front', async (t) => {
  const cards = freeCards(3, 'FBTEST-CAP')
  const d = await opened(t, deckFrame(cards))
  await answer(d, 'FBTEST captured')
  const s = await d.state()
  assert.equal((await d.posts()).length, 0, 'nothing posted while entries are unanswered')
  assert.equal(s.deck.composer.value, '')
  assert.equal(s.deck.front.key, entryKey(cards[1]))
  const back = s.deck.backs.find((b) => b.key === entryKey(cards[0]))
  assert.ok(back, 'the answered card is behind: ' + show(s.deck.backs))
  assert.ok(back.tab.includes(WORDS.tick), 'its tab shows ✓: ' + back.tab)
  assert.equal(s.deck.backs.at(-1).key, entryKey(cards[0]), 'at the back')
})

for (const [label, text] of [['empty', ''], ['spaces', '   ']]) {
  deckCase('DECK-ANS-BVA-01', label, 'R7: ' + label + ' text: Enter and the send button capture nothing (front unchanged, no ✓)', async (t) => {
    const cards = freeCards(2, 'FBTEST-BLANK')
    const d = await opened(t, deckFrame(cards))
    if (text) await d.type(text)
    await d.key('Enter')
    await d.clickOn(HOOK.send).catch(() => {})
    const s = await d.state()
    assert.equal(s.deck.front.key, entryKey(cards[0]))
    assert.equal(s.deck.backs.some((b) => b.tab.includes(WORDS.tick)), false)
    assert.equal(s.deck.early, null, 'nothing answered')
  })
}

deckCase('DECK-ANS-ST-02', 'Shift+Enter and the send button', 'R7: Shift+Enter inserts a newline (no capture); the send button then captures the two-line text', async (t) => {
  const cards = freeCards(2, 'FBTEST-NL')
  const d = await opened(t, deckFrame(cards))
  await d.type('one')
  await d.key('Enter', ['shift'])
  await d.type('two')
  let s = await d.state()
  assert.equal(s.deck.composer.value, 'one\ntwo')
  assert.equal(s.deck.front.key, entryKey(cards[0]), 'no capture')
  assert.equal(s.deck.send.label, WORDS.sendLabel)
  await d.clickOn(HOOK.send)
  s = await d.state()
  assert.equal(s.deck.front.key, entryKey(cards[1]), 'captured by the send button')
  assert.equal(s.deck.early?.n, '1')
})

deckCase('DECK-ANS-ST-03', 'Enter while composing', 'R7: an Enter keydown during IME composition (isComposing) captures nothing', async (t) => {
  const cards = freeCards(2, 'FBTEST-IME')
  const d = await opened(t, deckFrame(cards))
  await d.type('拼音')
  await d.run('(() => { const a = document.querySelector(' + JSON.stringify(HOOK.composer) + '); a.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 229, isComposing: true, bubbles: true, cancelable: true })); return true })()')
  await d.settle()
  const s = await d.state()
  assert.equal(s.deck.front.key, entryKey(cards[0]))
  assert.equal(s.deck.early, null)
})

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
  deckCase('DECK-STORE-EP-01', 'sessionStorage ' + label, 'R7/R8 (the lead, 2026-12-10): with sessionStorage ' + label + ' the deck still opens, keeps a draft across stepping, captures answers and sends one POST (state lives in memory)', async (t) => {
    const cards = freeCards(2, 'FBTEST-STORE')
    const d = await live.open(t, { beforeLoad: fault })
    await d.deliver(deckFrame(cards))
    await d.openDeck()
    await d.type('FBTEST kept')
    await d.clickOn(HOOK.next)
    await d.clickOn(HOOK.prev)
    assert.equal((await d.state()).deck.composer.value, 'FBTEST kept')
    await d.key('Enter')
    await answer(d, 'FBTEST second')
    const bodies = await bodiesOf(d)
    assert.deepEqual(bodies, [{ cards: [
      { cardId: cards[0].cardId, answers: [{ id: 'q', selected: [], custom: 'FBTEST kept' }] },
      { cardId: cards[1].cardId, answers: [{ id: 'q', selected: [], custom: 'FBTEST second' }] },
    ] }])
  })
}

// ============================================================================ R8 sending
/** Each rule's own one-question card, what is done on it, and the wire answer (R8's mapping). */
const WIRE = Object.freeze([
  ['skip', () => single('q', 'FBTEST-WIRE skip?', ['A', 'B']), { skip: true }, { selected: [] }],
  ['single, text = a label', () => single('q', 'FBTEST-WIRE label?', ['Preview', 'Stable']), { clicks: ['Stable'] }, { selected: ['Stable'] }],
  ['single, other text', () => single('q', 'FBTEST-WIRE other?', ['Preview', 'Stable']), { text: 'Preview please' }, { selected: [], custom: 'Preview please' }],
  ['free text', () => free('q', 'FBTEST-WIRE free?'), { text: 'Nightly report' }, { selected: [], custom: 'Nightly report' }],
  ['multi, labels only', () => multi('q', 'FBTEST-WIRE multi?', ['Lint', 'Smoke tests']), { text: 'Lint, Smoke tests' }, { selected: ['Lint', 'Smoke tests'] }],
  ['multi, repeated label, text order', () => multi('q', 'FBTEST-WIRE dedup?', ['Lint', 'Smoke tests']), { text: 'Smoke tests, Lint, Lint' }, { selected: ['Smoke tests', 'Lint'] }],
  ['multi, labels and free parts', () => multi('q', 'FBTEST-WIRE mixed?', ['Lint', 'Smoke tests']), { text: 'Lint, also docs, more' }, { selected: ['Lint'], custom: 'also docs, more' }],
  ['multi, no label', () => multi('q', 'FBTEST-WIRE none?', ['Lint', 'Smoke tests']), { text: 'nothing listed' }, { selected: [], custom: 'nothing listed' }],
])
deckCase('DECK-SEND-DT-01', 'wire mapping', 'R8: every rule of the mapping in one deck (skip; single = label; single other; free; multi labels; multi dedup in text order; multi labels + rest as custom; multi no label) → once all are answered ONE POST to the page-relative route, cards in arrival order', async (t) => {
  const cards = WIRE.map(([, make]) => qCard([make()]))
  const d = await opened(t, deckFrame(cards))
  for (const [i, [rule, , act]] of WIRE.entries()) {
    assert.equal(await frontKey(d), entryKey(cards[i]), 'front for ' + rule)
    await perform(d, act)
    if (i < WIRE.length - 1) assert.equal((await d.posts()).length, 0, 'not yet after ' + rule)
  }
  const posts = await d.posts()
  assert.equal(posts.length, 1, 'one POST')
  assert.equal(posts[0].method, 'POST')
  const base = await d.run('document.baseURI')
  assert.equal(new URL(posts[0].written, base).href, new URL('api/fishball/asks/answer', base).href, 'page-relative route: ' + posts[0].written)
  assert.deepEqual(posts[0].body, { cards: WIRE.map(([, , , wire], i) => ({ cardId: cards[i].cardId, answers: [{ id: 'q', ...wire }] })) })
})

// DT of the multi-select fix: option labels (comma / prefix / spaced) × how the answer is given (clicks, typed text,
// skip) × single or multi → the wire answer. Picked options go out as their exact original labels, never as custom.
const LABEL_WIRE = Object.freeze([
  ['multi, one comma label clicked', () => multi('q', 'FBTEST-LW ship?', CHOICE.comma), { clicks: [SHIP] }, { selected: [SHIP] }],
  ['multi, two comma labels clicked in reverse order', () => multi('q', 'FBTEST-LW reverse?', CHOICE.comma), { clicks: [LATER, SHIP] }, { selected: [SHIP, LATER] }],
  ['multi, all clicked in mixed order', () => multi('q', 'FBTEST-LW all?', CHOICE.comma), { clicks: [NO, LATER, SHIP] }, { selected: [SHIP, NO, LATER] }],
  ['multi, a comma label ticked and unticked', () => multi('q', 'FBTEST-LW untick?', CHOICE.comma), { clicks: [SHIP, NO, SHIP] }, { selected: [NO] }],
  ['multi, comma label + free text typed', () => multi('q', 'FBTEST-LW typed?', CHOICE.comma), { text: SHIP + ', call me first' }, { selected: [SHIP], custom: 'call me first' }],
  ['multi prefix, the longer label typed', () => multi('q', 'FBTEST-LW long?', CHOICE.prefix), { text: SHIP }, { selected: [SHIP] }],
  ['multi prefix, the shorter label typed', () => multi('q', 'FBTEST-LW short?', CHOICE.prefix), { text: YES }, { selected: [YES] }],
  ['multi prefix, both typed', () => multi('q', 'FBTEST-LW both?', CHOICE.prefix), { text: SHIP + ', ' + YES }, { selected: [SHIP, YES] }],
  ['multi prefix, the longer label clicked', () => multi('q', 'FBTEST-LW click long?', CHOICE.prefix), { clicks: [SHIP] }, { selected: [SHIP] }],
  ['multi, spaced labels clicked', () => multi('q', 'FBTEST-LW spaced?', CHOICE.spaced), { clicks: [RED, BLUE] }, { selected: [RED, BLUE] }],
  ['multi, spaced labels typed trimmed', () => multi('q', 'FBTEST-LW spaced typed?', CHOICE.spaced), { text: RED.trim() + ', ' + BLUE.trim() }, { selected: [RED, BLUE] }],
  ['single, a spaced label clicked', () => single('q', 'FBTEST-LW red?', CHOICE.spaced), { clicks: [RED] }, { selected: [RED] }],
  ['single, a spaced label typed trimmed', () => single('q', 'FBTEST-LW blue?', CHOICE.spaced), { text: BLUE.trim() }, { selected: [BLUE] }],
  ['single, a comma label clicked', () => single('q', 'FBTEST-LW proceed?', CHOICE.proceed), { clicks: [PROCEED] }, { selected: [PROCEED] }],
  ['single, a comma label typed with a trailing space', () => single('q', 'FBTEST-LW proceed typed?', CHOICE.proceed), { text: PROCEED + ' ' }, { selected: [PROCEED] }],
  ['single, a prefix of the label typed', () => single('q', 'FBTEST-LW prefix?', CHOICE.proceed), { text: YES }, { selected: [], custom: YES }],
  ['multi, a comma label picked, then Skip', () => multi('q', 'FBTEST-LW skip?', CHOICE.comma), { clicks: [SHIP], skip: true }, { selected: [] }],
])
deckCase('DECK-SEND-DT-02', 'option labels', 'R7/R8 (multi-select fix): ' + LABEL_WIRE.map(([rule]) => rule).join('; ') + ' → each clicked option shows checked before the answer is captured, and the ONE POST carries, per card, exactly {id, selected: <the exact original labels>} (custom only for free text)', async (t) => {
  const questions = LABEL_WIRE.map(([, make]) => make())
  const cards = questions.map((q) => qCard([q]))
  const d = await opened(t, deckFrame(cards))
  for (const [i, [rule, , act]] of LABEL_WIRE.entries()) {
    assert.equal(await frontKey(d), entryKey(cards[i]), 'front for ' + rule)
    const labels = questions[i].options.map((o) => o.label)
    const expected = questions[i].multi_select ? toggled(labels, act.clicks ?? []) : (act.clicks ?? []).slice(-1)
    await perform(d, act, async () => assert.deepEqual(pickedLabels(await d.state()), expected, 'checked for ' + rule))
  }
  await until(d, (s) => s.posts > 0) // the send follows the last answer asynchronously: a harness wait, not an oracle
  const bodies = await bodiesOf(d)
  assert.equal(bodies.length, 1, 'one POST')
  assert.deepEqual(bodies[0], { cards: LABEL_WIRE.map(([, , , wire], i) => ({ cardId: cards[i].cardId, answers: [{ id: 'q', ...wire }] })) })
})

deckCase('DECK-SEND-ST-01', 'grouped by card', 'R8: a two-question card and a one-question card answered out of order (the later card first) → one POST, cards in arrival order, each card\'s answers together', async (t) => {
  const a = qCard([free('q1', 'FBTEST-G a1?'), free('q2', 'FBTEST-G a2?')])
  const b = qCard([free('q1', 'FBTEST-G b1?')])
  const d = await opened(t, deckFrame([a, b]))
  await d.clickOn(HOOK.next)
  await d.clickOn(HOOK.next)
  assert.equal(await frontKey(d), entryKey(b))
  await answer(d, 'FBTEST b1')
  await answer(d, 'FBTEST a1')
  await answer(d, 'FBTEST a2')
  const bodies = await bodiesOf(d)
  assert.equal(bodies.length, 1)
  const [body] = bodies
  assert.deepEqual(body.cards.map((c) => c.cardId), [a.cardId, b.cardId])
  const answers = Object.fromEntries(body.cards.map((c) => [c.cardId, Object.fromEntries(c.answers.map((x) => [x.id, x]))]))
  assert.deepEqual(answers, {
    [a.cardId]: { q1: { id: 'q1', selected: [], custom: 'FBTEST a1' }, q2: { id: 'q2', selected: [], custom: 'FBTEST a2' } },
    [b.cardId]: { q1: { id: 'q1', selected: [], custom: 'FBTEST b1' } },
  })
})

deckCase('DECK-SEND-ST-02', 'Send answered', 'R8: "Send answered" is hidden with 0 answered, shows 1 after one capture; pressed → one POST with that answer only; the rest stay (N 2); "Sent 1 answer… · waiting for Fishball" shows, then is gone after 2.6s', async (t) => {
  const cards = freeCards(3, 'FBTEST-EARLY')
  const d = await opened(t, deckFrame(cards))
  assert.equal((await d.state()).deck.early, null, '0 answered: hidden')
  await answer(d, 'FBTEST early')
  const s1 = await d.state()
  assert.ok(s1.deck.early?.text.includes(WORDS.sendAnswered), show(s1.deck.early))
  assert.equal(s1.deck.early.n, '1')
  await d.clickOn(HOOK.early)
  const sentAt = Date.now()
  assert.deepEqual(await bodiesOf(d), [{ cards: [{ cardId: cards[0].cardId, answers: [{ id: 'q', selected: [], custom: 'FBTEST early' }] }] }])
  const s2 = await until(d, (x) => x.sent.length > 0)
  assert.ok(s2.deck, 'entries remain, the window stays')
  assert.match(s2.deck.count, /\/ 2$/, 'the sent entry left at once')
  assert.ok(s2.sent.every((x) => x.n === '1'), show(s2.sent))
  assert.ok(s2.sent.some((x) => x.text.includes(WORDS.sent(1)) && x.text.includes(WORDS.sentTail)), show(s2.sent))
  await sleep(Math.max(0, GEOM.sentMs - GEOM.sentSlackMs - (Date.now() - sentAt)))
  assert.ok((await d.state()).sent.length > 0, 'still shown before 2.6s')
  const s3 = await until(d, (x) => x.sent.length === 0, GEOM.sentMs + GEOM.sentSlackMs)
  assert.deepEqual(s3.sent, [], 'gone after 2.6s')
  assert.equal(s3.posts, 1)
})

deckCase('DECK-SEND-ST-03', 'all sent closes', 'R8 (+ the lead\'s update 3): the last capture sends everything; then a live frame without those cards closes the window, disposes the composer entry and brings the default composer back', async (t) => {
  const cards = freeCards(2, 'FBTEST-ALL')
  const d = await opened(t, deckFrame(cards))
  await answer(d, 'FBTEST one')
  await answer(d, 'FBTEST two')
  assert.equal((await d.posts()).length, 1)
  const s1 = await until(d, (x) => x.sent.length > 0)
  assert.ok(s1.sent.some((x) => x.n === '2' && x.text.includes(WORDS.sent(2))), show(s1.sent))
  await d.deliver(deckFrame([]))
  const s2 = await until(d, (x) => x.deck === null, GEOM.sentMs + GEOM.sentSlackMs)
  assert.equal(s2.deck, null, 'the window closed')
  assert.deepEqual(await d.run('deckProbe.composerEntries()'), [])
  assert.equal(s2.defaultComposer, true)
})

const REFUSALS = Object.freeze([
  ['409 expired', { status: 409, json: { ok: false, code: 'expired' } }, WORDS.expired],
  ['200 ok:false', { status: 200, json: { ok: false, code: 'already-settled' } }, null],
  ['500', { status: 500, json: { error: 'fbtest' } }, null],
])
for (const lang of ['en', 'zh']) {
  for (const [why, reply, reason] of REFUSALS) {
    deckCase('DECK-REFUSE-DT-01', lang + ', ' + why, 'R8 (' + lang + '): a refused "Send answered" (' + why + ') brings the entries back with their answers and shows an alert starting with the batch sentence, then the reason; sending again posts the same body', async (t) => {
      const cards = freeCards(3, 'FBTEST-REF')
      const d = await opened(t, deckFrame(cards), { lang })
      await d.reply(reply)
      await answer(d, 'FBTEST r1')
      await answer(d, 'FBTEST r2')
      await d.clickOn(HOOK.early)
      const s = await until(d, (x) => x.alerts.length > 0)
      assert.equal(s.posts, 1)
      const alert = s.deck.alerts.find((a) => a.startsWith(WORDS.refusal[lang]))
      assert.ok(alert, 'the window shows the refusal: ' + show(s.alerts))
      assert.ok(alert.slice(WORDS.refusal[lang].length).trim().length > 0, 'a reason follows: ' + alert)
      if (reason && lang === 'en') assert.ok(alert.includes(reason), alert)
      assert.equal(s.deck.early?.n, '2', 'both answers kept')
      assert.match(s.deck.count, /\/ 3$/, 'the entries are back')
      await d.reply({ status: 200, json: { ok: true } })
      await d.clickOn(HOOK.early)
      const bodies = await bodiesOf(d)
      assert.equal(bodies.length, 2)
      assert.deepEqual(bodies[1], bodies[0], 'the same answers again')
    })
  }
}

deckCase('DECK-REFUSE-ST-01', 'refused last send', 'R8 (+ the lead\'s update 4): a refused automatic send of the last answer shows the refusal in the pile line as well, and every entry comes back answered', async (t) => {
  const cards = freeCards(2, 'FBTEST-LAST')
  const d = await opened(t, deckFrame(cards))
  await d.reply({ status: 409, json: { ok: false, code: 'expired' } })
  await answer(d, 'FBTEST l1')
  await answer(d, 'FBTEST l2')
  const s = await until(d, (x) => x.alerts.length > 0)
  assert.equal(s.posts, 1)
  assert.ok(s.pile?.text.includes(WORDS.refusal.en), 'the pile shows the refusal: ' + show(s.pile))
  await d.clickOn(HOOK.close).catch(() => {})
  const closed = await d.state()
  assert.equal(closed.pile?.count, '2')
  assert.equal(closed.pile?.done, WORDS.done(2))
})

deckCase('DECK-STALE-ST-01', 'stale locks', 'R8: a stale stream locks the options, Skip, "Send answered" and the composer copy and shows the stale notice; a fresh frame unlocks them', async (t) => {
  const card = qCard([single('q1', 'FBTEST-STALE a?', ['Yes', 'No']), single('q2', 'FBTEST-STALE b?', ['Yes', 'No'])])
  const d = await opened(t, deckFrame([card]))
  await answer(d, 'Yes')
  await d.fail(false)
  const s = await d.state()
  assert.equal(s.deck.notice, 'stale')
  assert.ok(s.deck.front.options.every((o) => o.disabled), 'options locked')
  assert.equal(s.deck.front.skip?.disabled, true, 'Skip locked')
  assert.equal(s.deck.early?.disabled, true, 'Send answered locked')
  assert.equal(s.deck.composer.disabled, true, 'composer locked')
  await d.deliver(deckFrame([card]))
  const r = await d.state()
  assert.equal(r.deck.notice, null)
  assert.ok(r.deck.front.options.every((o) => !o.disabled))
  assert.equal(r.deck.front.skip?.disabled, false)
  assert.equal(r.deck.composer.disabled, false)
  assert.equal((await d.posts()).length, 0)
})

// ============================================================================ R9 returned answers
deckCase('DECK-RET-ST-01', 'returned answers', 'R9: returnedAnswers on a pending card arrive as a captured answer (nothing posted); sent, the same returnedAt does not adopt it again, a newer returnedAt does', async (t) => {
  const card = qCard([single('q1', 'FBTEST-RET which?', ['Preview', 'Stable'])])
  const other = qCard([free('q', 'FBTEST-RET other?')])
  const returned = (at) => ({ ...card, returnedAnswers: [{ id: 'q1', selected: ['Preview'], returnedAt: at }] })
  const T1 = card.askedAt + 600_000
  const d = await opened(t, deckFrame([returned(T1), other]))
  let s = await d.state()
  assert.equal(s.posts, 0, 'nothing sent on arrival')
  assert.equal(s.deck.early?.n, '1', 'the returned answer counts as captured')
  await d.clickOn(HOOK.early)
  assert.deepEqual(await bodiesOf(d), [{ cards: [{ cardId: card.cardId, answers: [{ id: 'q1', selected: ['Preview'] }] }] }])
  await d.deliver(deckFrame([returned(T1), other]))
  s = await d.state()
  assert.equal(s.deck.early, null, 'the same returnedAt is adopted once')
  await d.deliver(deckFrame([returned(T1 + 1), other]))
  s = await until(d, (x) => x.deck?.early?.n === '1')
  assert.equal(s.deck.early?.n, '1', 'a newer returnedAt brings it back captured')
  assert.ok(order(s).includes(entryKey(card)), 'the entry reappears')
  assert.equal(s.posts, 1)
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

// ============================================================================ R11 review rows
for (const lang of ['en', 'zh']) {
  for (const [label, step] of [['task review', undefined], ['step review', { name: 'FBTEST second check', stage: 1, stages: 2 }]]) {
    deckCase('DECK-REV-ST-01', label + ' ' + lang, 'R11 (' + lang + '): a contributed ' + label + ' is a Review entry; in front, fishball.waiting.row draws inside the card with {row, stale: false, expanded: true, refresh}; the chip reads ' + (step ? '"Review stage 1/2: <step>"' : '"Task review"') + '; the composer copy is disabled (placeholder "' + WORDS.reviewPlaceholder + '" in en)', async (t) => {
      const row = reviewRow('fbtest-rev-' + lang, 'FBTEST review task', step ? { step } : {})
      const d = await opened(t, deckFrame([], [row]), { rowSlot: true, lang })
      const s = await d.state()
      assert.equal(s.deck.front.rows.length, 1, 'the row slot draws inside the front card: ' + show(s.deck.front))
      assert.equal(s.deck.front.rows[0], row.id)
      assert.equal(s.deck.front.tag && s.deck.front.tag.length > 0, true)
      if (lang === 'en') assert.equal(s.deck.front.tag, WORDS.tag.review)
      const props = await d.run('deckProbe.rowProps[' + JSON.stringify(row.id) + ']')
      assert.deepEqual(props, { id: row.id, title: row.title, stale: false, expanded: true, refresh: 'function' })
      assert.equal(s.deck.composer.disabled, true)
      if (lang === 'en') assert.equal(s.deck.composer.placeholder, WORDS.reviewPlaceholder)
      const chip = step ? (lang === 'en' ? WORDS.stage.en(1, 2, step.name) : WORDS.stage.zh) : WORDS.taskReview[lang]
      assert.ok(s.deck.front.text.includes(chip), 'chip ' + chip + ' in ' + s.deck.front.text)
      if (step && lang === 'zh') assert.ok(s.deck.front.text.includes('1/2') && s.deck.front.text.includes(step.name), s.deck.front.text)
    })
  }
}

deckCase('DECK-REV-ST-02', 'stale and withdrawn', 'R11: with a question and a review: the review is after the question; while stale its slot gets stale: true; a frame without the row withdraws it and the question stays', async (t) => {
  const card = qCard([free('q', 'FBTEST-REV question?')])
  const row = reviewRow('fbtest-rev-st', 'FBTEST review st')
  const d = await opened(t, deckFrame([card], [row]), { rowSlot: true })
  let s = await d.state()
  assert.equal(s.deck.front.key, entryKey(card))
  await d.clickOn(HOOK.next)
  s = await d.state()
  assert.deepEqual(s.deck.front.rows, [row.id])
  await d.fail(false)
  assert.equal((await d.run('deckProbe.rowProps[' + JSON.stringify(row.id) + ']')).stale, true)
  await d.deliver(deckFrame([card], []))
  s = await d.state()
  assert.equal(s.deck.count, '1 / 1')
  assert.equal(s.deck.front.key, entryKey(card))
  assert.deepEqual(s.deck.front.rows, [])
})
