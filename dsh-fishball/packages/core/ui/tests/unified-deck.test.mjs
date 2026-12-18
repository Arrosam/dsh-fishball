/**
 * C03 — one ask deck for every source (the lead's split task C03, 2026-12-19): in the manager's (main's) conversation the
 * same deck lists the pending questions of main's cards AND of every task card in the `asks` frame, and maps every answer,
 * draft, close and retry to the ISSUER's own round (the card's sessionId and that issuer's deckId from frame.decks).
 * Black-box rows written from the C03 requirements R1–R9 alone (the asks chunks were read only for the public hooks the
 * earlier rows already use), on the live deck page (./support/deck-live.mjs).
 *
 * Harness notes:
 * - every frame here carries core's round fields itself ({managerSessionId, deckId, queuedCount, decks, cards}), so
 *   deck-live keeps it unstamped; the answer route's reply is always given explicitly ({ok, queued, closed}) because
 *   deck-live simulates a round for the manager only;
 * - the deck-close route is answered by this file's stand-in of core (CLOSE_ROUTE below, installed in the page after
 *   every boot and reload): it records every body as written and answers a scripted reply per issuer round
 *   ({sessionId, deckId}), by default {ok: true, closed: false} (nothing held: no effect).
 *
 * Techniques: EP (sources: main / task A / task B; dismissal gestures; failed close and failed answer kinds), DT (which
 * conversation is shown; which source's card is in front × what the front shows; which card is answered × the posted
 * body; arrival source × moment), BVA (the queued sum 0 / 1 / 3 across sources; one and two questions per card), ST
 * (switch A → B → A; answer held → dismiss → close → next round; failure → frame change → Retry; reload / remount).
 *
 * R10 (DESIGN §41 'Implementation (C03)', the lead's review, 2026-12-19): a close of the deck (a dismissal, or the deck
 * emptying after a taken answer) closes the round in hand first (an answer posting or kept for Retry), then EVERY other
 * round known to hold answers — queuedCount > 0 in the latest frame, or this tab's own answer just taken with
 * closed:false although no frame shows it yet — one deck-close per round, in turn; a round known to hold nothing gets no
 * deck-close (main alone included). Rows C03-R10-*: the sweep over several rounds, main alone, frame lag, the answer in
 * hand closing its own round, and the rest of a close surviving a stream drop (ST / DT).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { DECK_LIVE, deckLive } from './support/deck-live.mjs'
import { HOOK, MANAGER, OTHER, contributedRow, entryKey, free, qCard, single, wireAnswer } from './support/deck-cards.mjs'
import { QUIET_MS, answer, assertDraft, closeDeck, confirmBy, deckCase, dshSaw, order, outsideSpot, pick, pickedLabels, show, sleep, switchTo, until, untilValue } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())

/** Test data: the issuers (main and two or three tasks), their task ids and round ids. */
const WHO = Object.freeze({ main: 'main', a: 'a', b: 'b', c: 'c' })
const SESSION = Object.freeze({ main: MANAGER, a: 'fbtest-c03-task-a', b: 'fbtest-c03-task-b', c: 'fbtest-c03-task-c' })
const TASK = Object.freeze({ a: 'T-C03A', b: 'T-C03B', c: 'T-C03C' })
/** Each issuer's current round id, and the next one core publishes once that round closed. */
const ROUND = Object.freeze({
  main: 'fbtest-c03-round-main.1', a: 'fbtest-c03-round-a.1', b: 'fbtest-c03-round-b.1', c: 'fbtest-c03-round-c.1',
  mainNext: 'fbtest-c03-round-main.2', aNext: 'fbtest-c03-round-a.2', bNext: 'fbtest-c03-round-b.2',
})
/** The question id every card here uses: question ids are only unique within a card (R3). */
const Q = 'q1'
const Q2 = 'q2'
const LABELS = Object.freeze(['Lint', 'Docs'])
/** The columns' width: paired tabs, four cards drawn behind the front. */
const WIDE = 760
const AT = Date.UTC(2026, 11, 18, 9, 0)
const MINUTE = 60_000
/** Core's replies (the C02 contract). */
const REPLY = Object.freeze({
  held: Object.freeze({ status: 200, json: Object.freeze({ ok: true, queued: true, closed: false }) }),
  closedRound: Object.freeze({ status: 200, json: Object.freeze({ ok: true, queued: true, closed: true }) }),
  closeDone: Object.freeze({ status: 200, json: Object.freeze({ ok: true, closed: true }) }),
  closeNoop: Object.freeze({ status: 200, json: Object.freeze({ ok: true, closed: false }) }),
})
/** What a submission id is replaced by once checked (a non-blank string). */
const SUBMISSION = '<a submission id>'
/** R2: the front card's task hook. */
const TASK_HOOK = 'data-fishball-deck-task'
/** The queued-replies line (the existing hook and words: N reply / replies queued). */
const QUEUED = Object.freeze({ hook: 'data-fishball-deck-queued', words: (n) => n + (n === 1 ? ' reply queued' : ' replies queued') })

/** One of `who`'s open question cards (a task's carries its taskId); `minutes` after AT. */
function cardOf(who, minutes, questions, extra = {}) {
  const task = who === WHO.main ? {} : { sessionId: SESSION[who], taskId: TASK[who] }
  return qCard(questions, { askedAt: AT + minutes * MINUTE, ...task, ...extra })
}
const freeQ = (id, text) => free(id, text)
const choiceQ = (id, text) => single(id, text, LABELS)
/** A listed issuer round: [who, deckId, queuedCount]. */
const round = (who, deckId = ROUND[who], queuedCount = 0) => Object.freeze({ who, deckId, queuedCount })
/**
 * The asks frame as core publishes it: main's legacy {deckId, queuedCount} (main's current round, listed or not) and
 * one decks entry per listed issuer round (a task's with its taskId).
 */
function frameOf(cards, rounds, { main = round(WHO.main), rows } = {}) {
  const decks = rounds.map((r) => ({ sessionId: SESSION[r.who], ...(r.who === WHO.main ? {} : { taskId: TASK[r.who] }), deckId: r.deckId, queuedCount: r.queuedCount }))
  const legacy = rounds.find((r) => r.who === WHO.main) ?? main
  return { managerSessionId: MANAGER, deckId: legacy.deckId, queuedCount: legacy.queuedCount, decks, cards, ...(rows ? { rows } : {}) }
}
/** A card as core lists it once some of its questions are held: only `ids` left. */
const withQuestions = (card, ids) => ({ ...card, questions: card.questions.filter((q) => ids.includes(q.id)) })

/** Page-side: core's deck-close route (records every body; scripted replies per round key, else the fallback). */
const CLOSE_ROUTE = String(function installCloseRoute(route, fallback) {
  const fake = window.__c03 ?? (window.__c03 = { closes: [], replies: {}, fallback, held: [] })
  const base = window.fetch
  window.fetch = async (input, init = {}) => {
    const url = new URL(String(input), document.baseURI)
    if (!url.pathname.endsWith('/' + route)) return base(input, init)
    let body
    try { body = JSON.parse(String(init.body)) } catch { body = String(init.body) }
    fake.closes.push(body)
    const queue = fake.replies[JSON.stringify([body?.sessionId, body?.deckId])]
    const reply = (Array.isArray(queue) && queue.length ? queue.shift() : null) ?? fake.fallback
    // {hold: true, …}: core answers only when the case releases it (window.__c03.held, oldest first).
    if (reply.hold) await new Promise((resolve) => fake.held.push(resolve))
    if (reply.network) throw new TypeError('fbtest: no answer (network)')
    return new Response(JSON.stringify(reply.json), { status: reply.status, headers: { 'content-type': 'application/json' } })
  }
  return true
})
const installClose = (d) => d.run('(' + CLOSE_ROUTE + ')(' + show(DECK_LIVE.closeRoute) + ', ' + show(REPLY.closeNoop) + ')')
/** Core answers the next deck-closes of `who`'s round `deckId` with `replies` in turn. */
const scriptClose = (d, who, deckId, replies) => d.run('(window.__c03.replies[' + show(JSON.stringify([SESSION[who], deckId])) + '] = ' + show(replies) + ', true)')
/** Every deck-close body the page posted, as written. */
const closes = (d) => d.run('window.__c03.closes')
/** Core answers the oldest held deck-close now; answers whether one was held. */
const releaseClose = async (d) => { const out = await d.run('(() => { const r = window.__c03.held.shift(); r?.(); return !!r })()'); await d.settle(); return out }
/** The answer route's bodies as the page wrote them. */
const rawPosts = (d) => d.run('deckProbe.posts.map((p) => p.body)')
/** A body with a non-blank submission id replaced by SUBMISSION (left as written otherwise). */
const checked = (body) => (typeof body?.submissionId === 'string' && body.submissionId.trim() ? { ...body, submissionId: SUBMISSION } : body)
const postsChecked = async (d) => (await rawPosts(d)).map(checked)
/** The body R4 expects for one answer to `card`'s question `q` in round `deckId`. */
const bodyFor = (card, deckId, q, selected, custom) => ({
  sessionId: card.sessionId, deckId, submissionId: SUBMISSION,
  cards: [{ cardId: card.cardId, version: card.version, answers: [wireAnswer(q, selected, custom)] }],
})
const pair = (who, deckId) => ({ sessionId: SESSION[who], deckId })
const pairOf = (body) => ({ sessionId: body?.sessionId, deckId: body?.deckId })
const samePair = (a, b) => a.sessionId === b.sessionId && a.deckId === b.deckId

/** A fresh page (the close route installed) that has shown `frame`; `open`: the deck opened from the pile. */
async function pageWith(t, frame, { open = true, ...options } = {}) {
  const d = await live.open(t, { width: WIDE, ...options })
  await installClose(d)
  await d.deliver(frame)
  if (open) await d.openDeck()
  return d
}
/** A reload (storage kept), the close route installed again. */
async function reloadPage(d) { await d.reload(); await installClose(d) }
/** Wait until the answer route has `n` bodies; answers them checked. */
const postsOnce = (d, n) => untilValue(() => postsChecked(d), (list) => list.length >= n)
/** Assert the answer route got exactly `bodies` (after a quiet wait). */
async function assertBodies(d, bodies, note) {
  await postsOnce(d, bodies.length)
  await sleep(QUIET_MS)
  assert.deepEqual(await postsChecked(d), bodies, note)
}
/** The front card's task hooks: [{value, text, shown}] (the front itself included). */
const frontTaskHooks = (d) => d.run('(() => { const f = document.querySelector(' + show(HOOK.front) + '); if (!f) return null; const els = [f, ...f.querySelectorAll("*")].filter((el) => el.hasAttribute(' + show(TASK_HOOK) + ')); return els.map((el) => ({ value: el.getAttribute(' + show(TASK_HOOK) + '), text: el.textContent, shown: el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden" })) })()')
/** The queued-replies lines shown now: [{count, text}]. */
const queuedLines = (d) => d.run('[...document.querySelectorAll("[' + QUEUED.hook + ']")].filter((el) => !el.closest("[inert]") && el.getClientRects().length > 0).map((el) => ({ count: el.getAttribute(' + show(QUEUED.hook) + '), text: el.textContent }))')
const entriesOf = (s) => (s.deck?.front ? 1 + s.deck.backs.length : 0)
/** The Retry of the deck (an uncertain answer or a failed close), anywhere on the page. */
const retryShown = (d) => d.run('document.querySelector(' + show(HOOK.answerRetry) + ') !== null')
/** Answer the front card with typed `text` (DSH's composer, Enter) after the route is set to `reply`. */
async function answerWith(d, reply, text) { await d.reply(reply); return answer(d, text) }
/** Pick `label` on the front card and send it (Enter) after the route is set to `reply`. */
async function pickAndSend(d, reply, label) {
  await d.reply(reply)
  await pick(d, [label])
  await until(d, (s) => pickedLabels(s).includes(label))
  return confirmBy(d, () => d.enter())
}
/** Dismiss the open window by `way` (the owner's close gesture) and wait until it is gone. */
const DISMISS = Object.freeze({
  'a click outside': (d) => closeDeck(d),
  'Escape': async (d) => { await d.run('(document.activeElement?.blur?.(), true)'); await d.key('Escape'); return until(d, (s) => s.deck === null) },
})

// ============================================================================ R1 one deck for all sources
deckCase('C03-R1-ORDER-ST-01', 'main and two tasks', 'R1: main\'s two-question card (asked 2nd), task A\'s card (asked 1st), task B\'s card (asked 3rd) and a contributed row → one deck: A, main 1/2, main 2/2, B, then the row; main\'s tabs read "· 1/2" / "· 2/2"; the row in front is not answerable (Enter is DSH\'s own, nothing posted)', async (t) => {
  const A = cardOf(WHO.a, 1, [freeQ(Q, 'FBTEST-C03 A asks first?')])
  const M = cardOf(WHO.main, 2, [freeQ(Q, 'FBTEST-C03 main first?'), freeQ(Q2, 'FBTEST-C03 main second?')])
  const B = cardOf(WHO.b, 3, [freeQ(Q, 'FBTEST-C03 B asks last?')])
  const row = contributedRow('fbtest-c03-row', 'FBTEST-C03 row')
  const frame = frameOf([B, M, A], [round(WHO.main), round(WHO.a), round(WHO.b)], { rows: [row] })
  // The pile's count with a row present is not asserted here (R8's rows count questions only, without rows).
  const d = await pageWith(t, frame, { rowSlot: true })
  const s = await d.state()
  const questions = [entryKey(A), entryKey(M, M.questions[0]), entryKey(M, M.questions[1]), entryKey(B)]
  const keys = order(s)
  assert.deepEqual(keys.slice(0, 4), questions, 'oldest first across sources, one entry per question: ' + show(keys))
  assert.equal(keys.length, 5, 'four questions and the row: ' + show(keys))
  assert.equal(questions.includes(keys[4]), false, 'the row comes after the questions')
  const tabs = Object.fromEntries(s.deck.backs.map((b) => [b.key, b.tab]))
  assert.ok(tabs[questions[1]]?.includes('· 1/2') && tabs[questions[2]]?.includes('· 2/2'), 'main\'s i/n: ' + show(tabs))
  const atRow = await switchTo(d, keys[4])
  assert.deepEqual(atRow.deck.front.rows, [row.id], 'the row in front')
  await d.setDraft('FBTEST-C03 typed at the row')
  await d.enter()
  assert.equal(await dshSaw(d, 'key'), 1, 'Enter with the row in front is DSH\'s own')
  await sleep(QUIET_MS)
  assert.deepEqual(await rawPosts(d), [], 'nothing posted for a contributed row')
})

deckCase('C03-R1-ORDER-BVA-01', 'a task card of two questions', 'R1: task A\'s card of 2 questions and main\'s card of 1 → 3 entries, A\'s read "· 1/2" and "· 2/2" and stay consecutive; the pile counts 3', async (t) => {
  const A = cardOf(WHO.a, 1, [freeQ(Q, 'FBTEST-C03 A one?'), freeQ(Q2, 'FBTEST-C03 A two?')])
  const M = cardOf(WHO.main, 2, [freeQ(Q, 'FBTEST-C03 main?')])
  const d = await pageWith(t, frameOf([M, A], [round(WHO.main), round(WHO.a)]), { open: false })
  assert.equal((await d.state()).pile?.count, '3')
  await d.openDeck()
  const s = await d.state()
  assert.deepEqual(order(s), [entryKey(A, A.questions[0]), entryKey(A, A.questions[1]), entryKey(M)])
  const tab = s.deck.backs.find((b) => b.key === entryKey(A, A.questions[1]))?.tab ?? ''
  assert.ok(tab.includes('· 2/2'), 'A\'s second entry: ' + tab)
  const other = await switchTo(d, entryKey(A, A.questions[1]))
  const first = other.deck.backs.find((b) => b.key === entryKey(A, A.questions[0]))?.tab ?? ''
  assert.ok(first.includes('· 1/2'), 'A\'s first entry: ' + first)
})

deckCase('C03-R1-EP-01', 'task cards only', 'R1: a frame with no card of main\'s (main not listed in decks, its legacy round id still given) and two task cards → the pile counts 2 and the deck shows both, oldest first', async (t) => {
  const A = cardOf(WHO.a, 1, [freeQ(Q, 'FBTEST-C03 only A?')])
  const B = cardOf(WHO.b, 2, [freeQ(Q, 'FBTEST-C03 only B?')])
  const d = await pageWith(t, frameOf([B, A], [round(WHO.a), round(WHO.b)]), { open: false })
  assert.equal((await d.state()).pile?.count, '2')
  await d.openDeck()
  assert.deepEqual(order(await d.state()), [entryKey(A), entryKey(B)])
})

/** R1 access (DT): which conversation is shown → whether anything is drawn. */
const ACCESS = Object.freeze([
  ['main\'s conversation', MANAGER, true],
  ['another conversation', OTHER, false],
  ['task A\'s own conversation', SESSION.a, false],
])
for (const [row, session, draws] of ACCESS) {
  deckCase('C03-R1-ACCESS-DT-01', row, 'R1: main\'s card and task A\'s card in the frame, ' + row + ' shown → ' + (draws ? 'the pile counts 2' : 'nothing drawn: no pile, no deck'), async (t) => {
    const A = cardOf(WHO.a, 1, [freeQ(Q, 'FBTEST-C03 access A?')])
    const M = cardOf(WHO.main, 2, [freeQ(Q, 'FBTEST-C03 access main?')])
    const d = await pageWith(t, frameOf([M, A], [round(WHO.main), round(WHO.a)]), { open: false, session })
    const s = await d.state()
    assert.equal(s.deck, null, 'no window')
    if (draws) assert.equal(s.pile?.count, '2', show(s.pile))
    else assert.equal(s.pile, null, 'no pile: ' + show(s.pile))
  })
}

// ============================================================================ R2 task identification
deckCase('C03-R2-TASK-DT-01', 'main, task A, task B', 'R2: the front of task A\'s question carries an element [' + TASK_HOOK + '="' + TASK.a + '"] whose text contains ' + TASK.a + ' (likewise B with ' + TASK.b + '); main\'s card in front has no such element', async (t) => {
  const A = cardOf(WHO.a, 1, [freeQ(Q, 'FBTEST-C03 which task A?')])
  const M = cardOf(WHO.main, 2, [freeQ(Q, 'FBTEST-C03 which task main?')])
  const B = cardOf(WHO.b, 3, [freeQ(Q, 'FBTEST-C03 which task B?')])
  const d = await pageWith(t, frameOf([A, M, B], [round(WHO.main), round(WHO.a), round(WHO.b)]))
  for (const [card, task] of [[A, TASK.a], [M, null], [B, TASK.b], [A, TASK.a]]) {
    await switchTo(d, entryKey(card))
    const hooks = await frontTaskHooks(d)
    if (task === null) { assert.deepEqual(hooks, [], 'main\'s card: no task element'); continue }
    assert.ok(hooks.length > 0, task + ': a task element on the front card')
    assert.deepEqual([...new Set(hooks.map((h) => h.value))], [task], task + ': its value is the card\'s taskId: ' + show(hooks))
    assert.ok(hooks.some((h) => h.shown && h.text.includes(task)), task + ': its text shows the taskId: ' + show(hooks))
  }
})

// ============================================================================ R3 switching between same question ids
deckCase('C03-R3-SWITCH-ST-01', 'A → B → A', 'R3: task A\'s and task B\'s cards both use question id ' + Q + ' with different texts → two distinct entry keys; B\'s tab → B\'s text in front; A\'s tab → A\'s text; B again → B\'s', async (t) => {
  const A = cardOf(WHO.a, 1, [freeQ(Q, 'FBTEST-C03 the A text?')])
  const B = cardOf(WHO.b, 2, [freeQ(Q, 'FBTEST-C03 the B text?')])
  const d = await pageWith(t, frameOf([A, B], [round(WHO.a), round(WHO.b)]))
  let s = await d.state()
  assert.notEqual(entryKey(A), entryKey(B))
  assert.deepEqual(order(s), [entryKey(A), entryKey(B)], 'two entries, no collision')
  for (const card of [B, A, B]) {
    s = await switchTo(d, entryKey(card))
    assert.equal(s.deck.front.question, card.questions[0].question, 'the selected card\'s text in front')
  }
})

// ============================================================================ R4 request mapping
/** DT: which card is answered and how → the one body posted. */
const MAPPING = Object.freeze([
  ['task B, typed text', WHO.b, (d) => answerWith(d, REPLY.held, 'FBTEST-C03 B words'), (card) => bodyFor(card, ROUND.b, card.questions[0], [], 'FBTEST-C03 B words')],
  ['task A, an option', WHO.a, (d) => pickAndSend(d, REPLY.held, LABELS[1]), (card) => bodyFor(card, ROUND.a, card.questions[0], [LABELS[1]])],
  ['task B, Skip', WHO.b, async (d) => { await d.reply(REPLY.held); return confirmBy(d, () => d.clickOn(HOOK.skip)) }, (card) => bodyFor(card, ROUND.b, card.questions[0], [])],
  ['main, typed text', WHO.main, (d) => answerWith(d, REPLY.held, 'FBTEST-C03 main words'), (card) => bodyFor(card, ROUND.main, card.questions[0], [], 'FBTEST-C03 main words')],
])
for (const [row, who, act, expected] of MAPPING) {
  deckCase('C03-R4-MAP-DT-01', row, 'R4: main\'s, task A\'s and task B\'s cards (all question id ' + Q + ', each its own round); ' + row + ' answered → exactly one POST {sessionId: the card\'s session, deckId: that issuer\'s deckId from frame.decks, submissionId, cards: [that card only, its version, one answer]}', async (t) => {
    const cards = { [WHO.a]: cardOf(WHO.a, 1, [choiceQ(Q, 'FBTEST-C03 map A?')]), [WHO.main]: cardOf(WHO.main, 2, [choiceQ(Q, 'FBTEST-C03 map main?')]), [WHO.b]: cardOf(WHO.b, 3, [choiceQ(Q, 'FBTEST-C03 map B?')]) }
    // Main's legacy deckId differs from every task's, so a task answer that borrows it shows.
    const d = await pageWith(t, frameOf(Object.values(cards), [round(WHO.main), round(WHO.a), round(WHO.b)]))
    await switchTo(d, entryKey(cards[who]))
    await act(d)
    await assertBodies(d, [expected(cards[who])], row)
  })
}

// ============================================================================ R5 drafts stay with their card
deckCase('C03-R5-DRAFT-ST-01', 'A drafted, B answered', 'R5: ' + LABELS[0] + ' picked on task A\'s card (its draft); B\'s tab → B\'s own empty draft; B answered with text → the post holds only B (B\'s session and round); A again → its draft back (' + LABELS[0] + ' picked), its options enabled; ' + LABELS[1] + ' clicked and sent → A posted with A\'s session and round', async (t) => {
  const A = cardOf(WHO.a, 1, [choiceQ(Q, 'FBTEST-C03 draft A?')])
  const B = cardOf(WHO.b, 2, [freeQ(Q, 'FBTEST-C03 draft B?')])
  const M = cardOf(WHO.main, 3, [freeQ(Q, 'FBTEST-C03 draft main?')])
  const d = await pageWith(t, frameOf([A, B, M], [round(WHO.main), round(WHO.a), round(WHO.b)]))
  await switchTo(d, entryKey(A))
  await pick(d, [LABELS[0]])
  await assertDraft(d, LABELS[0], 'A\'s draft')
  await switchTo(d, entryKey(B))
  await assertDraft(d, '', 'B has its own (empty) draft')
  await answerWith(d, REPLY.closedRound, 'FBTEST-C03 B answer')
  await assertBodies(d, [bodyFor(B, ROUND.b, B.questions[0], [], 'FBTEST-C03 B answer')], 'only B posted')
  let s = await switchTo(d, entryKey(A))
  await assertDraft(d, LABELS[0], 'A\'s draft comes back')
  s = await until(d, (x) => pickedLabels(x).includes(LABELS[0]))
  assert.deepEqual(pickedLabels(s), [LABELS[0]], 'A shows its pick again')
  assert.deepEqual(s.deck.front.options.map((o) => o.disabled), LABELS.map(() => false), 'A\'s options are not locked')
  await pick(d, [LABELS[1]])
  await assertDraft(d, LABELS[1], 'A\'s option is clickable')
  await d.reply(REPLY.closedRound)
  await confirmBy(d, () => d.enter())
  await assertBodies(d, [bodyFor(B, ROUND.b, B.questions[0], [], 'FBTEST-C03 B answer'), bodyFor(A, ROUND.a, A.questions[0], [LABELS[1]])], 'A answered in its own round')
})

// ============================================================================ R6 close per round
/** Task A's one-question choice card and task B's two-question card; B's first answered and held (closed:false). */
async function heldOnB(t) {
  const A = cardOf(WHO.a, 1, [choiceQ(Q, 'FBTEST-C03 close A?')])
  const B = cardOf(WHO.b, 2, [freeQ(Q, 'FBTEST-C03 close B one?'), freeQ(Q2, 'FBTEST-C03 close B two?')])
  const d = await pageWith(t, frameOf([A, B], [round(WHO.a), round(WHO.b)]))
  await switchTo(d, entryKey(B, B.questions[0]))
  await answerWith(d, REPLY.held, 'FBTEST-C03 B held')
  await assertBodies(d, [bodyFor(B, ROUND.b, B.questions[0], [], 'FBTEST-C03 B held')], 'precondition: B\'s answer posted in B\'s round')
  assert.deepEqual(await closes(d), [], 'precondition: no deck-close while cards remain')
  // Core's next frame: B's first question held (queuedCount 1), its second still open.
  await d.deliver(frameOf([A, withQuestions(B, [Q2])], [round(WHO.a), round(WHO.b, ROUND.b, 1)]))
  return { d, A, B }
}
/** Assert every deck-close names one listed round, B's exactly once, never B with main's round or main with B's. */
function assertCloses(list, listed, note) {
  for (const body of list) assert.ok(listed.some((p) => samePair(p, pairOf(body))), note + ': a close names one listed issuer round: ' + show(body))
  assert.equal(list.filter((b) => samePair(pairOf(b), pair(WHO.b, ROUND.b))).length, 1, note + ': one deck-close for B\'s round: ' + show(list))
  assert.equal(list.some((b) => b.deckId === ROUND.main), false, note + ': never main\'s deckId: ' + show(list))
  assert.equal(list.some((b) => b.sessionId === SESSION.main && b.deckId === ROUND.b), false, note + ': B\'s round never under main\'s session')
}
for (const [way, dismiss] of Object.entries(DISMISS)) {
  deckCase('C03-R6-CLOSE-ST-01', way, 'R6: B\'s answer held (closed:false), then ' + way + ' → a deck-close with B\'s {sessionId, deckId} (any other close names another listed round; none with main\'s deckId); core closes B\'s round (closed:true) and publishes B\'s next round → A\'s card is not locked: reopened, its option posts A\'s own session and round; B\'s remaining question posts B\'s NEW round', async (t) => {
    const { d, A, B } = await heldOnB(t)
    await scriptClose(d, WHO.b, ROUND.b, [REPLY.closeDone])
    await dismiss(d)
    await untilValue(() => closes(d), (list) => list.some((b) => samePair(pairOf(b), pair(WHO.b, ROUND.b))))
    await sleep(QUIET_MS)
    assertCloses(await closes(d), [pair(WHO.a, ROUND.a), pair(WHO.b, ROUND.b)], way)
    // Core after the close: B's round is the next one, nothing held; A's round untouched.
    await d.deliver(frameOf([A, withQuestions(B, [Q2])], [round(WHO.a), round(WHO.b, ROUND.bNext)]))
    await d.openDeck()
    const s = await switchTo(d, entryKey(A))
    assert.deepEqual(s.deck.front.options.map((o) => o.disabled), LABELS.map(() => false), 'A\'s options are not locked by B\'s closed round')
    await pickAndSend(d, REPLY.closedRound, LABELS[0])
    await switchTo(d, entryKey(B, B.questions[1]))
    await answerWith(d, REPLY.closedRound, 'FBTEST-C03 B two')
    await assertBodies(d, [
      bodyFor(B, ROUND.b, B.questions[0], [], 'FBTEST-C03 B held'),
      bodyFor(A, ROUND.a, A.questions[0], [LABELS[0]]),
      bodyFor(B, ROUND.bNext, B.questions[1], [], 'FBTEST-C03 B two'),
    ], 'each answer in its own issuer\'s current round')
  })
}

deckCase('C03-R6-AUTO-ST-01', 'last visible card', 'R6: task A\'s card answered (closed:true), then task B\'s, the last visible card, answered and held (closed:false) → the held round is closed automatically with B\'s {sessionId, deckId}; no deck-close with main\'s deckId', async (t) => {
  const A = cardOf(WHO.a, 1, [freeQ(Q, 'FBTEST-C03 auto A?')])
  const B = cardOf(WHO.b, 2, [freeQ(Q, 'FBTEST-C03 auto B?')])
  const d = await pageWith(t, frameOf([A, B], [round(WHO.a), round(WHO.b)]))
  await switchTo(d, entryKey(A))
  await answerWith(d, REPLY.closedRound, 'FBTEST-C03 auto A')
  await answerWith(d, REPLY.held, 'FBTEST-C03 auto B')
  const list = await untilValue(() => closes(d), (x) => x.some((b) => samePair(pairOf(b), pair(WHO.b, ROUND.b))))
  await sleep(QUIET_MS)
  assert.ok(list.some((b) => samePair(pairOf(b), pair(WHO.b, ROUND.b))), 'B\'s held round closed: ' + show(list))
  assertCloses(await closes(d), [pair(WHO.a, ROUND.a), pair(WHO.b, ROUND.b)], 'auto close')
  assert.deepEqual(await postsChecked(d), [bodyFor(A, ROUND.a, A.questions[0], [], 'FBTEST-C03 auto A'), bodyFor(B, ROUND.b, B.questions[0], [], 'FBTEST-C03 auto B')])
})

/** EP of a close that did not close: [row, core's reply]. */
const CLOSE_FAILS = Object.freeze([
  ['500', { status: 500, json: { error: 'fbtest' } }],
  ['refused (409)', { status: 409, json: { ok: false, code: 'fbtest-refused' } }],
  ['no answer', { network: true }],
])
for (const [row, failure] of CLOSE_FAILS) {
  deckCase('C03-R6-RETRY-EP-01', row, 'R6: B\'s answer held; the window dismissed; B\'s deck-close fails (' + row + ') → Retry shows; Retry → the deck-close is sent again with B\'s same {sessionId, deckId} and nothing else', async (t) => {
    const { d } = await heldOnB(t)
    await scriptClose(d, WHO.b, ROUND.b, [failure, REPLY.closeDone])
    await DISMISS['a click outside'](d)
    await untilValue(() => closes(d), (list) => list.some((b) => samePair(pairOf(b), pair(WHO.b, ROUND.b))))
    assert.equal(await untilValue(() => retryShown(d), Boolean), true, 'a failed close shows Retry')
    const before = (await closes(d)).length
    await d.clickOn(HOOK.answerRetry)
    const list = await untilValue(async () => (await closes(d)).slice(before), (x) => x.length > 0)
    await sleep(QUIET_MS)
    const again = (await closes(d)).slice(before)
    assert.ok(list.length > 0, 'Retry sent a deck-close')
    assert.deepEqual(again.map(pairOf), again.map(() => pair(WHO.b, ROUND.b)), 'Retry re-sends B\'s round: ' + show(again))
  })
}

// ============================================================================ R7 retry maps to the original batch
/** EP of an answer whose result is uncertain: [row, core's reply]. */
const UNCERTAIN = Object.freeze([
  ['no answer', { network: true }],
  ['500', { status: 500, json: { error: 'fbtest' } }],
])
for (const [row, failure] of UNCERTAIN) {
  deckCase('C03-R7-RETRY-EP-01', row, 'R7: task B\'s answer gets ' + row + ' → Retry offered; the frame changes meanwhile (an older main card arrives, main\'s round moves on) and task A\'s card is put in front; Retry → the SAME body again (same submissionId, sessionId, deckId, version), never A\'s card nor main\'s round', async (t) => {
    const A = cardOf(WHO.a, 2, [freeQ(Q, 'FBTEST-C03 retry A?')])
    const B = cardOf(WHO.b, 3, [freeQ(Q, 'FBTEST-C03 retry B?'), freeQ(Q2, 'FBTEST-C03 retry B two?')])
    const d = await pageWith(t, frameOf([A, B], [round(WHO.a), round(WHO.b)]))
    await switchTo(d, entryKey(B, B.questions[0]))
    await d.reply(failure)
    await d.setDraft('FBTEST-C03 retry words')
    await d.enter()
    const [first] = await untilValue(() => rawPosts(d), (list) => list.length >= 1)
    assert.deepEqual(checked(first), bodyFor(B, ROUND.b, B.questions[0], [], 'FBTEST-C03 retry words'), 'precondition: B\'s body')
    assert.equal(await untilValue(() => retryShown(d), Boolean), true, 'an uncertain answer offers Retry')
    const early = cardOf(WHO.main, 1, [freeQ(Q, 'FBTEST-C03 retry main arrived?')])
    await d.deliver(frameOf([early, A, B], [round(WHO.main, ROUND.mainNext), round(WHO.a), round(WHO.b)]))
    await switchTo(d, entryKey(A))
    await d.reply(REPLY.held)
    await d.clickOn(HOOK.answerRetry)
    const list = await untilValue(() => rawPosts(d), (x) => x.length >= 2)
    await sleep(QUIET_MS)
    assert.deepEqual(await rawPosts(d), [first, first], 'Retry re-posts the identical body: ' + show(list))
  })
}

deckCase('C03-R7-RELOAD-ST-01', 'pending across a reload', 'R7: task B\'s answer gets no answer (uncertain, kept); the page reloads and core\'s frame comes again → B\'s pending answer is replayed with its original body (sessionId = B\'s session, B\'s round, the same submissionId), automatically or by the offered Retry, never dropped', async (t) => {
  const A = cardOf(WHO.a, 1, [freeQ(Q, 'FBTEST-C03 reload A?')])
  const B = cardOf(WHO.b, 2, [freeQ(Q, 'FBTEST-C03 reload B?'), freeQ(Q2, 'FBTEST-C03 reload B two?')])
  const frame = frameOf([A, B], [round(WHO.a), round(WHO.b)])
  const d = await pageWith(t, frame)
  await switchTo(d, entryKey(B, B.questions[0]))
  await d.reply({ network: true })
  await d.setDraft('FBTEST-C03 reload words')
  await d.enter()
  const [first] = await untilValue(() => rawPosts(d), (list) => list.length >= 1)
  assert.deepEqual(checked(first), bodyFor(B, ROUND.b, B.questions[0], [], 'FBTEST-C03 reload words'), 'precondition: B\'s body')
  assert.equal(await untilValue(() => retryShown(d), Boolean), true, 'precondition: uncertain')
  await reloadPage(d)
  await d.reply(REPLY.held)
  await d.deliver(frame)
  let posts = await untilValue(() => rawPosts(d), (list) => list.length > 0)
  if (!posts.length) {
    assert.equal(await untilValue(() => retryShown(d), Boolean), true, 'after the reload B\'s pending answer is replayed or offered for Retry (not dropped)')
    await d.clickOn(HOOK.answerRetry)
    posts = await untilValue(() => rawPosts(d), (list) => list.length > 0)
  }
  await sleep(QUIET_MS)
  assert.deepEqual(await rawPosts(d), [first], 'the original body replayed once')
})

// ============================================================================ R8 counts and removal
/** BVA of the queued sum across frame.decks: [row, queuedCount per listed round]. */
const SUMS = Object.freeze([
  ['0 held anywhere', { main: 0, a: 0, b: 0 }],
  ['1 held, a task\'s only', { main: 0, a: 1, b: 0 }],
  ['3 held across main and a task', { main: 1, a: 2, b: 0 }],
])
for (const [row, held] of SUMS) {
  const sum = Object.values(held).reduce((x, y) => x + y, 0)
  deckCase('C03-R8-QUEUED-BVA-01', row, 'R8: main 1 pending question, task A 2, task B 1 → the pile counts 4; queuedCount main ' + held.main + ' / A ' + held.a + ' / B ' + held.b + ' → ' + (sum ? 'the queued-replies line shows ' + sum + ' ("' + QUEUED.words(sum) + '")' : 'no queued-replies line'), async (t) => {
    const M = cardOf(WHO.main, 1, [freeQ(Q, 'FBTEST-C03 count main?')])
    const A = cardOf(WHO.a, 2, [freeQ(Q, 'FBTEST-C03 count A one?'), freeQ(Q2, 'FBTEST-C03 count A two?')])
    const B = cardOf(WHO.b, 3, [freeQ(Q, 'FBTEST-C03 count B?')])
    const rounds = [WHO.main, WHO.a, WHO.b].map((who) => round(who, ROUND[who], held[who]))
    const d = await pageWith(t, frameOf([M, A, B], rounds), { open: false })
    assert.equal((await d.state()).pile?.count, '4', 'pending questions across all sources')
    const lines = await untilValue(() => queuedLines(d), (x) => (sum ? x.length > 0 : true))
    if (!sum) { await sleep(QUIET_MS); assert.deepEqual((await queuedLines(d)).filter((l) => Number(l.count) > 0), [], 'no queued count shown'); return }
    assert.deepEqual(lines.map((l) => l.count), [String(sum)], 'the sum over frame.decks: ' + show(lines))
    assert.ok(lines[0].text.includes(QUEUED.words(sum)), show(lines))
  })
}

deckCase('C03-R8-REMOVE-ST-01', 'B answered', 'R8: main\'s, task A\'s and task B\'s cards (3 entries); B answered and taken → only B\'s entry leaves (main\'s and A\'s stay); closed, the pile counts 2', async (t) => {
  const M = cardOf(WHO.main, 1, [freeQ(Q, 'FBTEST-C03 remove main?')])
  const A = cardOf(WHO.a, 2, [freeQ(Q, 'FBTEST-C03 remove A?')])
  const B = cardOf(WHO.b, 3, [freeQ(Q, 'FBTEST-C03 remove B?')])
  const d = await pageWith(t, frameOf([M, A, B], [round(WHO.main), round(WHO.a), round(WHO.b)]))
  await switchTo(d, entryKey(B))
  await answerWith(d, REPLY.closedRound, 'FBTEST-C03 remove B')
  const s = await until(d, (x) => entriesOf(x) === 2)
  assert.deepEqual([...order(s)].sort(), [entryKey(M), entryKey(A)].sort(), 'only B left: ' + show(order(s)))
  // Core's frame once B's round closed: B no longer listed.
  await d.deliver(frameOf([M, A], [round(WHO.main), round(WHO.a)]))
  const closed = await closeDeck(d)
  assert.equal(closed.pile?.count, '2', show(closed.pile))
})

// ============================================================================ R9 refresh / remount, arrivals
deckCase('C03-R9-REMOUNT-ST-01', 'refresh after B closed', 'R9: B answered and its round closed (closed:true), the window closed; a reload with a frame that no longer lists B → only A (pile 1, no arrival dot); nothing posted for B after the reload (no answer, no deck-close); answering A posts only A\'s session and round', async (t) => {
  const A = cardOf(WHO.a, 1, [freeQ(Q, 'FBTEST-C03 remount A?')])
  const B = cardOf(WHO.b, 2, [freeQ(Q, 'FBTEST-C03 remount B?')])
  const d = await pageWith(t, frameOf([A, B], [round(WHO.a), round(WHO.b)]))
  await switchTo(d, entryKey(B))
  await answerWith(d, REPLY.closedRound, 'FBTEST-C03 remount B')
  const withoutB = frameOf([A], [round(WHO.a)])
  await d.deliver(withoutB)
  await closeDeck(d)
  await reloadPage(d)
  await d.deliver(withoutB)
  const s = await until(d, (x) => x.pile !== null || x.deck !== null)
  if (s.deck) assert.deepEqual(order(s), [entryKey(A)], 'only A after the refresh')
  else {
    assert.equal(s.pile?.count, '1', 'only A after the refresh: ' + show(s.pile))
    assert.equal(s.pile.dot, false, 'the initial backfill is no arrival')
  }
  await sleep(QUIET_MS)
  assert.deepEqual(await rawPosts(d), [], 'no answer replayed after the refresh')
  assert.deepEqual((await closes(d)).filter((b) => b.sessionId === SESSION.b), [], 'no deck-close replayed for B')
  if (!(await d.state()).deck) await d.openDeck()
  assert.deepEqual(order(await d.state()), [entryKey(A)], 'only A in the deck')
  await answerWith(d, REPLY.closedRound, 'FBTEST-C03 remount A')
  await assertBodies(d, [bodyFor(A, ROUND.a, A.questions[0], [], 'FBTEST-C03 remount A')], 'only A posted')
})

/** DT of arrivals: [row, the arriving card's issuer, live (after a first frame) or in the initial backfill]. */
const ARRIVALS = Object.freeze([
  ['main, initial', WHO.main, false],
  ['task, initial', WHO.c, false],
  ['main, live', WHO.main, true],
  ['task, live', WHO.c, true],
])
for (const [row, who, later] of ARRIVALS) {
  deckCase('C03-R9-ARRIVAL-DT-01', row, 'R9: a ' + (who === WHO.main ? 'main' : 'task') + ' card ' + (later ? 'arriving on the live stream after the first frame (the pile closed) → the arrival dot, the deck not opened' : 'in the first frame (initial backfill) → no arrival dot'), async (t) => {
    const A = cardOf(WHO.a, 1, [freeQ(Q, 'FBTEST-C03 arrival A?')])
    const X = cardOf(who, 2, [freeQ(Q, 'FBTEST-C03 arrival X?')])
    const both = frameOf([A, X], [round(WHO.a), round(who)])
    const d = await pageWith(t, later ? frameOf([A], [round(WHO.a)]) : both, { open: false })
    let s = await d.state()
    assert.equal(s.pile?.dot, false, 'the first frame is no arrival')
    if (!later) { assert.equal(s.pile?.count, '2'); return }
    await d.deliver(both)
    s = await until(d, (x) => x.pile?.count === '2')
    assert.equal(s.pile?.count, '2')
    assert.equal(s.pile.dot, true, 'a live arrival shows the dot')
    assert.equal(s.deck, null, 'no auto-open')
  })
}

// ============================================================================ R10 a close sweeps every round known to hold answers
/** The deck-closes posted so far as {sessionId, deckId}, in order. */
const closePairs = async (d) => (await closes(d)).map(pairOf)
/** How many deck-closes name `p`. */
const countOf = (list, p) => list.filter((x) => samePair(x, p)).length
/** Wait until a deck-close names every pair of `pairs`, then a quiet wait; answers every close pair posted. */
async function closesNaming(d, pairs) {
  await untilValue(() => closePairs(d), (list) => pairs.every((p) => countOf(list, p) > 0))
  await sleep(QUIET_MS)
  return closePairs(d)
}
const byKey = (list) => [...list].map((p) => JSON.stringify([p.sessionId, p.deckId])).sort()

for (const [way, dismiss] of Object.entries(DISMISS)) {
  deckCase('C03-R10-SWEEP-DT-01', way, 'R10 (a): main (1 open question, queuedCount 0), task A (queuedCount 1, a question still open), task B (queuedCount 1, a question still open), task C (queuedCount 0); nothing answered in this tab; ' + way + ' → exactly one deck-close for A\'s and one for B\'s {sessionId, deckId}; none for main or C', async (t) => {
    const M = cardOf(WHO.main, 1, [freeQ(Q, 'FBTEST-C03 sweep main?')])
    const A = cardOf(WHO.a, 2, [freeQ(Q2, 'FBTEST-C03 sweep A?')])
    const B = cardOf(WHO.b, 3, [freeQ(Q2, 'FBTEST-C03 sweep B?')])
    const C = cardOf(WHO.c, 4, [freeQ(Q, 'FBTEST-C03 sweep C?')])
    const d = await pageWith(t, frameOf([M, A, B, C], [round(WHO.main), round(WHO.a, ROUND.a, 1), round(WHO.b, ROUND.b, 1), round(WHO.c)]))
    await scriptClose(d, WHO.a, ROUND.a, [REPLY.closeDone])
    await scriptClose(d, WHO.b, ROUND.b, [REPLY.closeDone])
    await dismiss(d)
    const list = await closesNaming(d, [pair(WHO.a, ROUND.a), pair(WHO.b, ROUND.b)])
    assert.deepEqual(byKey(list), byKey([pair(WHO.a, ROUND.a), pair(WHO.b, ROUND.b)]), 'one deck-close per held round, nothing else: ' + show(list))
    assert.deepEqual(await rawPosts(d), [], 'no answer posted')
  })
}

for (const [way, dismiss] of Object.entries(DISMISS)) {
  deckCase('C03-R10-MAIN-DT-01', way, 'R10 (b) regression: only main\'s cards (main listed, queuedCount 0), nothing answered; ' + way + ' → the window closes and no deck-close is posted', async (t) => {
    const M1 = cardOf(WHO.main, 1, [freeQ(Q, 'FBTEST-C03 main only one?')])
    const M2 = cardOf(WHO.main, 2, [freeQ(Q, 'FBTEST-C03 main only two?')])
    const d = await pageWith(t, frameOf([M1, M2], [round(WHO.main)]))
    const s = await dismiss(d)
    assert.equal(s.deck, null, 'the window closed')
    await sleep(QUIET_MS)
    assert.deepEqual(await closes(d), [], 'a round known to hold nothing gets no deck-close')
    assert.deepEqual(await rawPosts(d), [])
  })
}

deckCase('C03-R10-LAG-ST-01', 'B taken, no frame yet', 'R10 (c): task A (1 question) and task B (2 questions), every queuedCount 0; B\'s first question answered and taken with closed:false; the window dismissed (a click outside) BEFORE any frame shows B\'s queuedCount → a deck-close for B\'s round is still sent, exactly once; none for A or main', async (t) => {
  const A = cardOf(WHO.a, 1, [freeQ(Q, 'FBTEST-C03 lag A?')])
  const B = cardOf(WHO.b, 2, [freeQ(Q, 'FBTEST-C03 lag B one?'), freeQ(Q2, 'FBTEST-C03 lag B two?')])
  const d = await pageWith(t, frameOf([A, B], [round(WHO.a), round(WHO.b)]))
  await switchTo(d, entryKey(B, B.questions[0]))
  await answerWith(d, REPLY.held, 'FBTEST-C03 lag B')
  await assertBodies(d, [bodyFor(B, ROUND.b, B.questions[0], [], 'FBTEST-C03 lag B')], 'precondition: B\'s answer taken')
  await scriptClose(d, WHO.b, ROUND.b, [REPLY.closeDone])
  await closeDeck(d)
  const list = await closesNaming(d, [pair(WHO.b, ROUND.b)])
  assert.deepEqual(list, [pair(WHO.b, ROUND.b)], 'B\'s round closed once, nothing else: ' + show(list))
})

deckCase('C03-R10-HAND-ST-01', 'B in hand closes its round, A follows', 'R10 (d): task A holds an answer (queuedCount 1) with another A card still listed; B\'s answer posted, core\'s reply delayed; the owner dismisses (a click outside) during the post → no deck-close while it posts; B\'s reply closed:true → a deck-close for A\'s {sessionId, deckId} follows, exactly once; none for B (its round closed by the answer) or main', async (t) => {
  const A = cardOf(WHO.a, 1, [freeQ(Q, 'FBTEST-C03 hand A?')])
  const B = cardOf(WHO.b, 2, [freeQ(Q, 'FBTEST-C03 hand B?')])
  const M = cardOf(WHO.main, 3, [freeQ(Q, 'FBTEST-C03 hand main?')])
  const d = await pageWith(t, frameOf([A, B, M], [round(WHO.main), round(WHO.a, ROUND.a, 1), round(WHO.b)]))
  await scriptClose(d, WHO.a, ROUND.a, [REPLY.closeDone])
  await switchTo(d, entryKey(B))
  await d.reply({ ...REPLY.closedRound, hold: true })
  await d.setDraft('FBTEST-C03 hand B')
  await confirmBy(d, () => d.enter())
  await postsOnce(d, 1)
  const p = await outsideSpot(d)
  await d.click(p.x, p.y)
  await sleep(QUIET_MS)
  assert.deepEqual(await closes(d), [], 'no deck-close while the answer in hand posts')
  await d.release()
  const list = await closesNaming(d, [pair(WHO.a, ROUND.a)])
  assert.deepEqual(list, [pair(WHO.a, ROUND.a)], 'A\'s held round closed once; no close for B or main: ' + show(list))
  assert.deepEqual(await postsChecked(d), [bodyFor(B, ROUND.b, B.questions[0], [], 'FBTEST-C03 hand B')], 'B posted once in its own round')
})

deckCase('C03-R10-DROP-ST-01', 'stream stale between closes', 'R10 (e): task A and task B both hold an answer (queuedCount 1 each, a question of each still listed); dismissed (a click outside) → the first deck-close (held by core) names one of them; the stream goes stale, then core answers it closed:true; the stream live again (core\'s frame: that round the next one, holding nothing; the other still holding) → the other round\'s deck-close is sent, exactly once; the first is not repeated', async (t) => {
  const A = cardOf(WHO.a, 1, [freeQ(Q2, 'FBTEST-C03 drop A?')])
  const B = cardOf(WHO.b, 2, [freeQ(Q2, 'FBTEST-C03 drop B?')])
  const d = await pageWith(t, frameOf([A, B], [round(WHO.a, ROUND.a, 1), round(WHO.b, ROUND.b, 1)]))
  const hold = { ...REPLY.closeDone, hold: true }
  await scriptClose(d, WHO.a, ROUND.a, [hold])
  await scriptClose(d, WHO.b, ROUND.b, [hold])
  await closeDeck(d)
  const [firstPair] = await untilValue(() => closePairs(d), (list) => list.length >= 1)
  const first = samePair(firstPair, pair(WHO.a, ROUND.a)) ? WHO.a : WHO.b
  const second = first === WHO.a ? WHO.b : WHO.a
  assert.ok(samePair(firstPair, pair(first, ROUND[first])), 'the first close names A\'s or B\'s round: ' + show(firstPair))
  await sleep(QUIET_MS)
  assert.equal((await closes(d)).length, 1, 'closes go in turn: the second waits for the first\'s reply')
  await d.fail(false)
  assert.equal(await releaseClose(d), true, 'core answers the first close')
  await sleep(QUIET_MS)
  // The stream is live again: core's frame after the first round closed.
  const next = { [WHO.a]: ROUND.aNext, [WHO.b]: ROUND.bNext }
  await d.deliver(frameOf([A, B], [round(first, next[first], 0), round(second, ROUND[second], 1)]))
  const secondPair = pair(second, ROUND[second])
  await untilValue(() => closePairs(d), (list) => countOf(list, secondPair) > 0)
  // The second close is held too; core answers it, then nothing more may follow.
  await releaseClose(d)
  await sleep(QUIET_MS)
  const list = await closePairs(d)
  assert.equal(countOf(list, secondPair), 1, 'the rest of the close goes on once live again: ' + show(list))
  assert.equal(countOf(list, firstPair), 1, 'the first close is not repeated: ' + show(list))
  assert.equal(list.length, 2, 'nothing else: ' + show(list))
})
