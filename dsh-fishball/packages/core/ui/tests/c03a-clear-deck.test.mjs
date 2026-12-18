/**
 * C03a (清空不撤卡 / clearing main never withdraws a task's card; split task C03a, owner-approved) — the deck side. Black
 * box, from the C03a requirements and DESIGN §41 (C03's one deck in main's conversation, S06's clear) only, on the live
 * deck page (./support/deck-live.mjs: fishball-ui's real entry and asks chunks in Chromium, fed `asks` frames).
 *
 * Requirement facts restated (never read from the chunks):
 * - a clear gives main a NEW Session id; core's frame then names it (`managerSessionId`), passing through no manager
 *   (null) while the switch runs. Task cards keep their card id, versions, issuer and round (deckId) across it; the old
 *   main's own card is no longer listed;
 * - the deck is drawn only in main's conversation, so the page still showing the OLD main's conversation draws nothing
 *   once the frame names the new main; the page does not follow a clear while open: the owner reloads it and it opens
 *   the new main's conversation, where every pending task question is drawn exactly once and stays answerable;
 * - switching the displayed conversation (the owner's, or the frame naming another main) never withdraws, answers or
 *   closes anything: no POST of any kind. Unsent local drafts are not answers (they may be lost; not asserted);
 * - an answer body names the card's issuer round ({sessionId: SA, deckId: A's round}) and the card's version, never a
 *   main id or main's round; closing is per round, a round known to hold answers gets exactly one deck-close, a round
 *   holding nothing none; an answer or close whose reply arrives after the switch is posted once and never again, and
 *   creates no duplicate entry.
 *
 * Harness: every frame carries core's round fields itself, so deck-live keeps it unstamped; the answer route's reply is
 * given explicitly per send; the page-side RECORDER (installed after every boot and reload) records EVERY non-GET fetch
 * the page makes (answer, deck-close or anything else, e.g. a withdrawal) and answers the deck-close route with scripted
 * replies per issuer round (default {ok: true, closed: false}). A reload keeps storage and opens the conversation the
 * page is set to (the new main's after a clear).
 *
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | C03a-2 | ST | M1's page: A (3 q), B (1 q), M1's card; a draft on A; frame → no main → M2; reload into M2 | M1's page draws nothing once M2 is named; in M2: pile 4, entries A q1–q3 and B once each; no POST at all |
 * | C03a-3 | DT | in M2 after the reload: A q1, q2 held, q3 closes the round | three bodies naming SA, A's unchanged round and version; no deck-close; nothing for B or a main |
 * | C03a-3 | DT | in M2 after the reload: A q1, q2 held, the deck dismissed; then dismissed again in A's next round | one deck-close {SA, A's round}; none repeated, none for B or a main |
 * | C03a-R5 | ST | A's answer posting in M1 (reply held); frame → no main → M2; the reply arrives; reload into M2 (q1 held) | one answer POST in all; no deck-close in M1; in M2 q2, q3 and B once each, q1 not drawn; the dismissal then closes A's round once |
 * | C03a-R6 | ST | A holds an answer; M1 dismissed, A's deck-close held; frame → M2; the reply arrives; reload into M2 (A's next round) | one deck-close in all; no answer POST; none after the reload |
 * | C03a-R7 | DT | A holds an answer, a draft on A; the owner shows another conversation and back / the frame names no main then M2 | no POST of any kind |
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { DECK_LIVE, deckLive } from './support/deck-live.mjs'
import { MANAGER, OTHER, entryKey, free, qCard, wireAnswer } from './support/deck-cards.mjs'
import { QUIET_MS, answer, closeDeck, confirmBy, deckCase, order, show, sleep, switchTo, until, untilValue } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())

/** This file's case data: the issuers before and after the clear, their rounds, core's replies, the recorder's names. */
const K = Object.freeze({
  /** M1: main before the clear (the page's conversation at open); M2: main after it. */
  session: Object.freeze({ m1: MANAGER, m2: 'fbtest-c03a-main-after-clear', a: 'fbtest-c03a-task-a-session', b: 'fbtest-c03a-task-b-session', other: OTHER }),
  task: Object.freeze({ a: 'T-FBTEST-C03A-A', b: 'T-FBTEST-C03A-B' }),
  /** Each issuer's round; a task's survives the clear, main's is per main Session. aNext: A's round after it closed. */
  round: Object.freeze({ m1: 'fbtest-c03a-round-m1.1', m2: 'fbtest-c03a-round-m2.1', a: 'fbtest-c03a-round-a.1', aNext: 'fbtest-c03a-round-a.2', b: 'fbtest-c03a-round-b.1' }),
  question: Object.freeze({ one: 'q1', two: 'q2', three: 'q3' }),
  /** Core's replies (the C02 contract). */
  reply: Object.freeze({
    held: Object.freeze({ status: 200, json: Object.freeze({ ok: true, queued: true, closed: false }) }),
    closedRound: Object.freeze({ status: 200, json: Object.freeze({ ok: true, queued: true, closed: true }) }),
    closeDone: Object.freeze({ status: 200, json: Object.freeze({ ok: true, closed: true }) }),
    closeNoop: Object.freeze({ status: 200, json: Object.freeze({ ok: true, closed: false }) }),
  }),
  /** What a non-blank submission id is replaced by once checked. */
  submission: '<a submission id>',
  width: 760,
  at: Date.UTC(2026, 11, 19, 9, 0),
  minuteMs: 60_000,
  get: 'GET',
})
const S = K.session
const Q = K.question

/** One open card of issuer `who` ('m1', 'a', 'b'), asked `minutes` after K.at; a task's carries its Session and task id. */
function cardOf(who, minutes, questions) {
  const issuer = who === 'm1' ? { sessionId: S.m1 } : { sessionId: S[who], taskId: K.task[who] }
  return qCard(questions, { askedAt: K.at + minutes * K.minuteMs, ...issuer })
}
const textsOf = (label, ids) => ids.map((id) => free(id, 'FBTEST-C03A ' + label + ' ' + id + '?'))
/** The fixture cards: A's three questions, B's one, M1's one. */
function fixture() {
  return { A: cardOf('a', 1, textsOf('A', [Q.one, Q.two, Q.three])), B: cardOf('b', 2, textsOf('B', [Q.one])), M: cardOf('m1', 3, textsOf('main', [Q.one])) }
}
/** A listed issuer round: [who, deckId, queuedCount]. */
const round = (who, deckId = K.round[who], queuedCount = 0) => Object.freeze({ who, deckId, queuedCount })
/**
 * Core's asks frame for main `manager` (null while the clear switches): main's own {deckId, queuedCount} (`main`, none
 * without a manager) and one decks entry per listed round (a task's with its taskId).
 */
function frameOf(manager, cards, rounds, main) {
  const decks = rounds.map((r) => ({ sessionId: S[r.who], ...(r.who === 'a' || r.who === 'b' ? { taskId: K.task[r.who] } : {}), deckId: r.deckId, queuedCount: r.queuedCount }))
  return { managerSessionId: manager, deckId: main?.deckId ?? null, queuedCount: main?.queuedCount ?? 0, decks, cards }
}
/** Before the clear: M1's frame with A, B and M1's card. */
const beforeClear = (c, a = round('a')) => frameOf(S.m1, [c.A, c.B, c.M], [round('m1'), a, round('b')], round('m1'))
/** While the clear switches: no main; the task cards and rounds unchanged. */
const switching = (c, a = round('a'), cards = [c.A, c.B]) => frameOf(null, cards, [a, round('b')])
/** After the clear: M2's frame; M1's card no longer listed; the task cards (versions, issuers) and rounds unchanged. */
const afterClear = (c, a = round('a'), cards = [c.A, c.B]) => frameOf(S.m2, cards, [round('m2'), a, round('b')], round('m2'))
/** A card as core lists it once some of its questions are held: only `ids` left. */
const withQuestions = (card, ids) => ({ ...card, questions: card.questions.filter((q) => ids.includes(q.id)) })

/** Page-side: records every non-GET fetch ({path, body}); answers the deck-close route with scripted replies per round. */
const RECORDER = String(function installRecorder(closeRoute, fallback, get) {
  const rec = window.__c03a ?? (window.__c03a = { posts: [], replies: {}, held: [] })
  const base = window.fetch
  window.fetch = async (input, init = {}) => {
    const url = new URL(String(input), document.baseURI)
    const method = String(init.method ?? get).toUpperCase()
    if (method === get) return base(input, init)
    let body
    try { body = JSON.parse(String(init.body)) } catch { body = String(init.body) }
    rec.posts.push({ path: url.pathname, body })
    if (!url.pathname.endsWith('/' + closeRoute)) return base(input, init)
    const queue = rec.replies[JSON.stringify([body?.sessionId, body?.deckId])]
    const reply = (Array.isArray(queue) && queue.length ? queue.shift() : null) ?? fallback
    if (reply.hold) await new Promise((resolve) => rec.held.push(resolve))
    return new Response(JSON.stringify(reply.json), { status: reply.status, headers: { 'content-type': 'application/json' } })
  }
  return true
})
const install = (d) => d.run('(' + RECORDER + ')(' + show(DECK_LIVE.closeRoute) + ', ' + show(K.reply.closeNoop) + ', ' + show(K.get) + ')')
/** Core answers the next deck-closes of `who`'s round `deckId` with `replies` in turn. */
const scriptClose = (d, who, deckId, replies) => d.run('(window.__c03a.replies[' + show(JSON.stringify([S[who], deckId])) + '] = ' + show(replies) + ', true)')
/** Core answers the oldest held deck-close now. */
const releaseClose = async (d) => { const out = await d.run('(() => { const r = window.__c03a.held.shift(); r?.(); return !!r })()'); await d.settle(); return out }
/** Every non-GET fetch since the last boot, and the deck-close / answer ones. */
const allPosts = (d) => d.run('window.__c03a.posts')
const pathIs = (route) => (p) => p.path.endsWith('/' + route)
const closesOf = async (d) => (await allPosts(d)).filter(pathIs(DECK_LIVE.closeRoute)).map((p) => p.body)
const answersOf = async (d) => (await allPosts(d)).filter(pathIs(DECK_LIVE.answerRoute)).map((p) => p.body)
const pairOf = (body) => ({ sessionId: body?.sessionId, deckId: body?.deckId })
const pair = (who, deckId = K.round[who]) => ({ sessionId: S[who], deckId })
/** A body with a non-blank submission id replaced by K.submission (left as written otherwise). */
const checked = (body) => (typeof body?.submissionId === 'string' && body.submissionId.trim() ? { ...body, submissionId: K.submission } : body)
/** The body one answer to A's question `q` posts: A's Session, A's round, A's version. */
const bodyForA = (card, q, text, deckId = K.round.a) => ({ sessionId: S.a, deckId, submissionId: K.submission, cards: [{ cardId: card.cardId, version: card.version, answers: [wireAnswer(q, [], text)] }] })

/**
 * A fresh page in M1's conversation that has shown `frame` (the recorder installed). Every page is the old main's until a
 * case reloads it; the posts recorded across a reload are kept in `log` (the recorder restarts with the page).
 */
async function pageWith(t, frame, { open = true } = {}) {
  const d = await live.open(t, { width: K.width })
  await install(d)
  await d.deliver(frame)
  if (open) await d.openDeck()
  d.log = []
  return d
}
/** The owner reloads the page and it opens the NEW main's conversation (storage kept); core's first frame `frame`. */
async function reloadIntoNewMain(d, frame) {
  d.log.push(...await allPosts(d))
  // deck-live boots the conversation its spec names: after a clear the reloaded page opens main's new Session.
  d.spec.session = S.m2
  await d.reload()
  await install(d)
  await d.deliver(frame)
}
/** Every non-GET fetch over the page's whole life (before and after reloads). */
const lifePosts = async (d) => [...d.log, ...await allPosts(d)]
/** The page draws nothing: neither the pile nor the deck window. */
async function assertNothingDrawn(d, note) {
  const s = await until(d, (x) => x.deck === null && x.pile === null)
  assert.equal(s.deck, null, note + ': no deck window')
  assert.equal(s.pile, null, note + ': no pile')
}
/** The pile counts `n`, the deck opens and lists exactly `keys` (each once). */
async function assertEntries(d, keys, note) {
  const closed = await until(d, (x) => x.pile !== null || x.deck !== null)
  if (!closed.deck) {
    assert.equal(closed.pile?.count, String(keys.length), note + ': the pile counts every pending question once: ' + show(closed.pile))
    await d.openDeck()
  }
  const shown = order(await d.state())
  assert.deepEqual([...shown].sort(), [...keys].sort(), note + ': each pending question drawn exactly once: ' + show(shown))
  assert.equal(new Set(shown).size, shown.length, note + ': no duplicate entry')
}
/** Answer the front card with typed `text` (DSH's composer, Enter) after the route is set to `reply`. */
async function answerWith(d, reply, text) { await d.reply(reply); return answer(d, text) }
/** No deck-close names a main (old or new) or B, and none names main's rounds. */
function assertNoForeignClose(list, note) {
  for (const body of list) {
    assert.equal([S.m1, S.m2, S.b].includes(body?.sessionId), false, note + ': no deck-close for a main or B: ' + show(body))
    assert.equal([K.round.m1, K.round.m2].includes(body?.deckId), false, note + ': never main\'s round: ' + show(body))
  }
}
/** A's questions as deck entries (by question id). */
const aKeys = (c, ids) => ids.map((id) => entryKey(c.A, c.A.questions.find((q) => q.id === id)))

// ================================================================== C03a-2 switch and reload: nothing sent, each question once
deckCase('C03a-2', 'M1 → no main → M2, reload', 'the deck open in M1\'s conversation (a draft typed on A, B in front); core\'s frame names no main, then M2 → M1\'s page draws nothing; reloaded into M2 → the pile counts 4 and the deck lists A\'s q1, q2, q3 and B\'s q1 exactly once each; no POST of any kind throughout (no answer, close or withdrawal)', async (t) => {
  const c = fixture()
  const d = await pageWith(t, beforeClear(c))
  await switchTo(d, aKeys(c, [Q.one])[0])
  await d.setDraft('FBTEST-C03A unsent draft on A')
  await switchTo(d, entryKey(c.B))
  await d.deliver(switching(c))
  await assertNothingDrawn(d, 'no main named')
  await d.deliver(afterClear(c))
  await assertNothingDrawn(d, 'the old main\'s conversation once M2 is named')
  await sleep(QUIET_MS)
  assert.deepEqual(await allPosts(d), [], 'nothing posted by the switch in M1\'s page')
  await reloadIntoNewMain(d, afterClear(c))
  await assertEntries(d, [...aKeys(c, [Q.one, Q.two, Q.three]), entryKey(c.B)], 'in M2 after the reload')
  for (const key of aKeys(c, [Q.three, Q.one])) assert.equal((await switchTo(d, key)).deck.front.key, key, 'A\'s question is answerable in front')
  await sleep(QUIET_MS)
  assert.deepEqual(await lifePosts(d), [], 'no POST of any kind over the whole sequence')
})

// ================================================================== C03a-3 answering from the new main's deck
deckCase('C03a-3', 'the last answer closes A\'s round', 'reloaded into M2 after the clear: A\'s q1 and q2 answered (held), q3 answered (closed:true) → three answer bodies, each {sessionId: SA, deckId: A\'s unchanged round, A\'s version, one answer}; no deck-close (A\'s round closed by its last answer, B and M2 hold nothing); B\'s entry still drawn', async (t) => {
  const c = fixture()
  const d = await pageWith(t, beforeClear(c), { open: false })
  await d.deliver(switching(c))
  await d.deliver(afterClear(c))
  await reloadIntoNewMain(d, afterClear(c))
  await assertEntries(d, [...aKeys(c, [Q.one, Q.two, Q.three]), entryKey(c.B)], 'precondition')
  const ids = [Q.one, Q.two, Q.three]
  const expected = []
  for (const [i, id] of ids.entries()) {
    const text = 'FBTEST-C03A answer ' + id
    await switchTo(d, aKeys(c, [id])[0])
    await answerWith(d, i === ids.length - 1 ? K.reply.closedRound : K.reply.held, text)
    expected.push(bodyForA(c.A, c.A.questions[i], text))
  }
  await untilValue(() => answersOf(d), (list) => list.length >= ids.length)
  await sleep(QUIET_MS)
  assert.deepEqual((await answersOf(d)).map(checked), expected, 'each answer in A\'s own round, A\'s version, once')
  assert.deepEqual(await closesOf(d), [], 'no deck-close: A\'s round closed by its last answer, nothing held elsewhere')
  assert.deepEqual(order(await d.state()), [entryKey(c.B)], 'only B\'s question left, drawn once')
  assert.deepEqual(d.log, [], 'nothing posted before the reload')
})

deckCase('C03a-3', 'explicit close after held answers', 'reloaded into M2 after the clear: A\'s q1 and q2 answered (held), the deck dismissed → exactly one deck-close {SA, A\'s round} (none for B, M1 or M2); core publishes A\'s next round (q3 open, nothing held); the deck reopened and dismissed again → no further deck-close', async (t) => {
  const c = fixture()
  const d = await pageWith(t, beforeClear(c), { open: false })
  await d.deliver(afterClear(c))
  await reloadIntoNewMain(d, afterClear(c))
  await assertEntries(d, [...aKeys(c, [Q.one, Q.two, Q.three]), entryKey(c.B)], 'precondition')
  for (const id of [Q.one, Q.two]) {
    await switchTo(d, aKeys(c, [id])[0])
    await answerWith(d, K.reply.held, 'FBTEST-C03A held ' + id)
  }
  await untilValue(() => answersOf(d), (list) => list.length >= 2)
  await scriptClose(d, 'a', K.round.a, [K.reply.closeDone])
  await closeDeck(d)
  await untilValue(() => closesOf(d), (list) => list.length > 0)
  await sleep(QUIET_MS)
  assert.deepEqual((await closesOf(d)).map(pairOf), [pair('a')], 'one deck-close for A\'s round')
  // Core after the close: A's next round, q3 still open, nothing held.
  await d.deliver(afterClear(c, round('a', K.round.aNext), [withQuestions(c.A, [Q.three]), c.B]))
  await d.openDeck()
  await closeDeck(d)
  await sleep(QUIET_MS)
  const closes = await closesOf(d)
  assert.deepEqual(closes.map(pairOf), [pair('a')], 'the close is not repeated; a round holding nothing gets none')
  assertNoForeignClose(closes, 'explicit close')
  assert.deepEqual((await answersOf(d)).map(checked), [Q.one, Q.two].map((id, i) => bodyForA(c.A, c.A.questions[i], 'FBTEST-C03A held ' + id)), 'two answers, A\'s round')
})

// ================================================================== extra rows: callbacks in flight across the switch
deckCase('C03a-R5', 'answer reply after the switch', 'A\'s q1 answered in M1\'s page, core\'s reply held; the frame names no main, then M2; the reply (held, closed:false) arrives → one answer POST in all and no deck-close from M1\'s page; reloaded into M2 (A\'s round holds q1) → q2, q3 and B drawn once each, q1 not drawn, nothing replayed; dismissed → one deck-close {SA, A\'s round}', async (t) => {
  const c = fixture()
  const d = await pageWith(t, beforeClear(c))
  await switchTo(d, aKeys(c, [Q.one])[0])
  await d.reply({ ...K.reply.held, hold: true })
  await d.setDraft('FBTEST-C03A in flight')
  await confirmBy(d, () => d.enter())
  await untilValue(() => answersOf(d), (list) => list.length >= 1)
  const heldA = round('a', K.round.a, 1)
  const remaining = [withQuestions(c.A, [Q.two, Q.three]), c.B]
  await d.deliver(switching(c, heldA, remaining))
  await d.deliver(afterClear(c, heldA, remaining))
  await d.release()
  await sleep(QUIET_MS)
  await assertNothingDrawn(d, 'M1\'s page once M2 is named')
  assert.deepEqual((await answersOf(d)).map(checked), [bodyForA(c.A, c.A.questions[0], 'FBTEST-C03A in flight')], 'posted once, in A\'s round')
  assert.deepEqual(await closesOf(d), [], 'no deck-close from the old main\'s page')
  await reloadIntoNewMain(d, afterClear(c, heldA, remaining))
  await assertEntries(d, [...aKeys(c, [Q.two, Q.three]), entryKey(c.B)], 'in M2 after the reload')
  await sleep(QUIET_MS)
  assert.deepEqual(await answersOf(d), [], 'the answer is not posted again after the reload')
  await scriptClose(d, 'a', K.round.a, [K.reply.closeDone])
  await closeDeck(d)
  await untilValue(() => closesOf(d), (list) => list.length > 0)
  await sleep(QUIET_MS)
  assert.deepEqual((await lifePosts(d)).filter(pathIs(DECK_LIVE.closeRoute)).map((p) => pairOf(p.body)), [pair('a')], 'A\'s held answer is closed from the new main\'s deck, once')
  assert.equal((await lifePosts(d)).filter(pathIs(DECK_LIVE.answerRoute)).length, 1, 'one answer POST in all')
})

deckCase('C03a-R6', 'close reply after the switch', 'A\'s round holds an answer; the deck dismissed in M1\'s page → A\'s deck-close posted, core\'s reply held; the frame names no main, then M2; the reply (closed:true) arrives → one deck-close in all, no answer POST; reloaded into M2 (A\'s next round, nothing held) → nothing posted, A\'s questions drawn once each', async (t) => {
  const c = fixture()
  const heldA = round('a', K.round.a, 1)
  const remaining = [withQuestions(c.A, [Q.two, Q.three]), c.B]
  const d = await pageWith(t, frameOf(S.m1, [...remaining, c.M], [round('m1'), heldA, round('b')], round('m1')))
  await scriptClose(d, 'a', K.round.a, [{ ...K.reply.closeDone, hold: true }])
  await closeDeck(d)
  await untilValue(() => closesOf(d), (list) => list.length > 0)
  await d.deliver(switching(c, heldA, remaining))
  await d.deliver(afterClear(c, heldA, remaining))
  assert.equal(await releaseClose(d), true, 'core answers the held close')
  await sleep(QUIET_MS)
  assert.deepEqual((await closesOf(d)).map(pairOf), [pair('a')], 'one deck-close, A\'s round')
  await assertNothingDrawn(d, 'M1\'s page once M2 is named')
  const next = afterClear(c, round('a', K.round.aNext), remaining)
  await reloadIntoNewMain(d, next)
  await assertEntries(d, [...aKeys(c, [Q.two, Q.three]), entryKey(c.B)], 'in M2 after the reload')
  await closeDeck(d)
  await sleep(QUIET_MS)
  assert.deepEqual(await allPosts(d), [], 'nothing posted after the reload: A\'s next round holds nothing')
  assert.deepEqual((await lifePosts(d)).map((p) => p.path.endsWith('/' + DECK_LIVE.closeRoute)), [true], 'one POST in all, the close')
})

/** DT: the ways the displayed conversation stops being main's while A holds an answer and a draft sits on A. */
const SWITCHES = Object.freeze([
  ['the owner shows another conversation and comes back', async (d) => { await d.showSession(S.other); await sleep(QUIET_MS); await d.showSession(S.m1) }],
  ['the frame names no main, then the new main', async (d, c, heldA, remaining) => { await d.deliver(switching(c, heldA, remaining)); await d.deliver(afterClear(c, heldA, remaining)) }],
])
for (const [row, act] of SWITCHES) {
  deckCase('C03a-R7', row, 'A\'s round holds an answer (queuedCount 1), a draft typed on A\'s q2, the deck open in M1\'s conversation; ' + row + ' → no POST of any kind (no answer, close or withdrawal)', async (t) => {
    const c = fixture()
    const heldA = round('a', K.round.a, 1)
    const remaining = [withQuestions(c.A, [Q.two, Q.three]), c.B]
    const d = await pageWith(t, frameOf(S.m1, [...remaining, c.M], [round('m1'), heldA, round('b')], round('m1')))
    await switchTo(d, aKeys(c, [Q.two])[0])
    await d.setDraft('FBTEST-C03A draft before the switch')
    await act(d, c, heldA, remaining)
    await sleep(QUIET_MS)
    assert.deepEqual(await allPosts(d), [], 'switching posted nothing')
  })
}
