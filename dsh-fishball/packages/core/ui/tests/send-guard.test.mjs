/**
 * Issue 7 (the lead's review fixes, 2026-12-12): "A second send must not reach chat while the last card's answer is
 * posting." Black box from the requirements alone, in the live deck page (./support/deck-live.mjs; the answer route is
 * held with {hold: true} until release()):
 * - while an answer POST is pending, every further send from THAT conversation's composer (Enter and the send button)
 *   is swallowed: no chat message (DSH's own handlers never see it), nothing new posted, also after the last card has
 *   left, and also when the draft was changed meanwhile;
 * - the wake-queue rewrite (32d4929de) keeps the window open, empty, until the last card's POST settles (an answer is
 *   never taken as accepted before core confirms it); taken → the window then closes; refused → the card comes back;
 * - the guard belongs to the composer of the session that posted (another conversation's composer, or this composer
 *   showing another session, sends as usual) and is released when the POST settles:
 *   taken → the draft is cleared if unchanged (kept when changed); refused → the card returns, the draft is kept, and
 *   from then on a send behaves as the existing rules say (with no card expanded it is DSH's own message; with the card
 *   expanded it answers it).
 *
 * H2 (the audit fixes, 2026-12-12): from the moment an answer (or skip) post starts until it settles, the deck raises DSH's
 * composer block for that conversation (conversation.blocks.set(sessionId, {reason: 'Sending your answer…' / '正在发送回答…'}))
 * and clears it (set(sessionId, undefined)) when the post settles (taken, refused, or the request failing); a DSH without
 * blocks is tolerated; sends stay swallowed even from a locked composer; DSH's editor, focused when the post started, gets
 * the focus back once it settles.
 *
 * N-M1 (the audit follow-ups, 2026-12-12): serializing a send's attachments and its POST are one guarded transaction (see
 * the section's comment); SEND-GUARD-NM1-ST-01…03 (serializing → settled / rejected), DT-01 (the composer changed: text /
 * an attachment added / removed), DT-02 (the card gone: withdrawn / answered elsewhere).
 *
 * Fix round 3 (the lead, 2026-12-12):
 * R3-H1 only DSH's primary Send button (the last button of the composer card's control row, aria-busy) and Enter send: a
 *       click on a composer image preview (aria-busy "false" ready / "true" uploading, in the attachments area) or on a
 *       plugin slot's aria-busy button that is not the row's last is no send (no serialization, no POST) and still
 *       reaches its own handler (SEND-GUARD-H1-DT-01, -EP-01);
 * R3-H2 (the stale send policy) while the asks stream is stale (or closed) and an expanded question card is still shown in
 *       the open window of the manager's conversation, a send (Enter, the Send button) is swallowed: no POST and no DSH
 *       chat message; with the window closed sends stay DSH's own even when stale (SEND-GUARD-STALE-DT-01, -ST-01);
 * R3-M1 a frame refreshing the same card / question ids while the send's attachments serialize: an answer-relevant change
 *       (options' labels or approve flag, multi_select, maxLength, the approve request, the card's session, the card no
 *       longer answerable) posts nothing and keeps the card and the draft; a display-only change (question text, header,
 *       detail, an option's description, the card's context) still posts (SEND-GUARD-M1-DT-01, -DT-02);
 * R3-L1 blocks.set throwing synchronously at a post's start leaves no stuck post: a later valid send answers, the guard
 *       released (SEND-GUARD-L1-ST-01).
 *
 * Techniques: ST SEND-GUARD-ST-01…07 (pending → swallowed sends → settled (taken / refused) → normal again; locked;
 * focus), DT SEND-GUARD-DT-01 (where the further send comes from: this composer / another conversation's / this composer
 * showing another session), DT SEND-GUARD-DT-02 (the post's start × how it settles × language → the block's calls), EP
 * of the core frame while pending (the card kept / gone) and of the host (SEND-GUARD-EP-01: no blocks face).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { deckLive } from './support/deck-live.mjs'
import { HOOK, MANAGER, OTHER, WORDS, answerBody, deckFrame, entryKey, freeCards, qCard, single } from './support/deck-cards.mjs'
import { QUIET_MS, SEND_WAYS, assertDraft, assertNoPost, assertPosts, bodiesOf, closeDeck, confirmBy, deckCase, dshSaw, frontKey, openedWith, show, skipWithText, sleep, until, untilValue } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())
const opened = openedWith(live)

/** Test data and harness waits: the drafts; how long the last card's exit and the window's close may take (ms). */
/** heldMs: longer than the last card's exit plus the automatic close that followed it before the rewrite. */
const G = Object.freeze({ words: 'FBTEST-GUARD the answer', changed: 'FBTEST-GUARD changed meanwhile', after: 'FBTEST-GUARD a chat message', own: 'FBTEST-GUARD the second card\'s own', closeMs: 5000, heldMs: 1500 })
const TAKEN = Object.freeze({ hold: true, status: 200, json: { ok: true } })
const REFUSED = Object.freeze({ hold: true, status: 409, json: { ok: false, code: 'FBTEST_CODE' } })
const FAILED = Object.freeze({ hold: true, network: true })
/** The ways a post starts: [name, act, the posted body for the first card]. */
const STARTS = Object.freeze([
  ['Enter', (d) => d.enter(), (card) => answerBody(card, card.questions[0], [], G.words)],
  ['the send button', (d) => d.clickSend(), (card) => answerBody(card, card.questions[0], [], G.words)],
  // The draft holds text, so Skip asks first (the owner's confirmed decision): the confirmed second click starts the post.
  ['Skip', skipWithText, (card) => answerBody(card, card.questions[0], [])],
])
const [BY_ENTER] = STARTS

/** A deck of 'n' free cards, the first expanded, DSH's draft G.words, the route holding 'reply'; sent by 'start' (Enter): answers once the POST is pending. */
async function pendingWith(t, n, reply, options, [, act, bodyOf] = BY_ENTER) {
  const cards = freeCards(n, 'FBTEST-GUARD')
  const d = await opened(t, deckFrame(cards), options)
  await d.setDraft(G.words)
  await d.reply(reply)
  await act(d)
  await untilValue(() => d.posts(), (p) => p.length === 1)
  await assertPosts(d, [bodyOf(cards[0])], 'the first send')
  return { d, cards }
}
/** Every further send (Enter, the send button) is swallowed: no new POST, DSH's own handlers saw nothing, no submit(). */
async function assertSwallowed(d, posts, note) {
  for (const [, send] of SEND_WAYS) await send(d)
  await sleep(QUIET_MS)
  assert.equal((await bodiesOf(d)).length, posts, note + ': a further send was posted')
  assert.equal(await dshSaw(d, 'key'), 0, note + ': DSH\'s handler saw an Enter (a chat message)')
  assert.equal(await dshSaw(d, 'click'), 0, note + ': DSH\'s handler saw the send button (a chat message)')
  assert.equal(await d.submits(), 0, note + ': DSH\'s submit() was called')
}
/** A send now is DSH's own (no card expanded): its handlers see Enter and the button, nothing posted. */
async function assertDshOwn(d, posts, note) {
  await d.setDraft(G.after)
  await d.enter()
  await d.clickSend()
  await sleep(QUIET_MS)
  assert.equal(await dshSaw(d, 'key'), 1, note + ': DSH\'s handler saw the Enter')
  assert.equal(await dshSaw(d, 'click'), 1, note + ': DSH\'s handler saw the send button')
  assert.equal((await bodiesOf(d)).length, posts, note + ': posted')
}
/** Wait until the window has closed (the last card's POST settled as taken, its exit ended). */
async function closed(d, note) {
  const s = await until(d, (x) => x.deck === null, G.closeMs)
  assert.equal(s.deck, null, note + ': the window closed after the last card left and its POST was taken: ' + show(s.deck?.front?.key))
}
/** While the last card's POST is pending: the card has left, yet the window stays open (empty) past its old close. */
async function heldOpen(d, note) {
  await sleep(G.heldMs)
  const s = await d.state()
  assert.notEqual(s.deck, null, note + ': the window closed before the last card\'s POST settled')
  assert.equal(s.deck.front, null, note + ': precondition: the last card left as its POST started: ' + show(s.deck.front?.key))
}

// ============================================================================ one card: the last card's post
for (const [row, gone] of [['the frame keeps the card', false], ['core\'s frame drops the card meanwhile', true]]) {
  deckCase('SEND-GUARD-ST-01', 'one card, ' + row, 'Issue 7: one card answered, the POST pending (' + row + '); the card leaves, the window stays open until the POST settles; Enter and the send button are then swallowed (no chat message, no second POST); the POST taken (200) → the unchanged draft is cleared and the window closes; afterwards (no card) a send is DSH\'s own again', async (t) => {
    const { d } = await pendingWith(t, 1, TAKEN)
    if (gone) await d.deliver(deckFrame([]))
    await heldOpen(d, row)
    await assertSwallowed(d, 1, 'pending, the last card gone')
    await d.release()
    assert.deepEqual(await untilValue(() => d.setDrafts(), (v) => v.length > 0), [''], 'the unchanged draft cleared once taken')
    await closed(d, row)
    if (!gone) await d.deliver(deckFrame([]))
    await assertDshOwn(d, 1, 'after the POST settled')
  })
}

// ============================================================================ several cards
deckCase('SEND-GUARD-ST-02', 'two cards', 'Issue 7: two cards; the first answered, its POST pending; the second is in front; Enter and the send button again with the same draft → swallowed: the second card is NOT answered with that draft, it stays in front; taken → the draft cleared; then a new draft sent → the second card\'s answer is posted with it', async (t) => {
  const { d, cards } = await pendingWith(t, 2, TAKEN)
  const s = await until(d, (x) => x.deck?.front?.key === entryKey(cards[1]))
  assert.equal(s.deck?.front?.key, entryKey(cards[1]), 'the second card in front')
  await assertSwallowed(d, 1, 'pending, the second card in front')
  assert.equal((await d.state()).deck?.front?.key, entryKey(cards[1]), 'the second card stays')
  await d.release()
  assert.deepEqual(await untilValue(() => d.setDrafts(), (v) => v.length > 0), [''], 'cleared once taken')
  await d.deliver(deckFrame([cards[1]]))
  await d.setDraft('FBTEST-GUARD second')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(cards[0], cards[0].questions[0], [], G.words), answerBody(cards[1], cards[1].questions[0], [], 'FBTEST-GUARD second')], 'the second card answered after the guard')
})

// ============================================================================ refused after the close
deckCase('SEND-GUARD-ST-03', 'refusal after the close', 'Issue 7: one card; its POST refused only after the old closing time (the window held open, empty, while pending); meanwhile Enter and the send button are swallowed; refused → the card returns, its draft never lost, no chat message; from then on a send follows the existing rules: the card expanded → its draft still in the composer (nothing cleared) and it answers it (the same body again); not expanded → the owner\'s chat draft in the composer (R8), a send is DSH\'s own message, and opened again the card\'s draft comes back and answers it', async (t) => {
  const { d, cards } = await pendingWith(t, 1, REFUSED)
  const card = cards[0]
  const body = answerBody(card, card.questions[0], [], G.words)
  await heldOpen(d, 'refusal')
  await sleep(QUIET_MS)
  await assertSwallowed(d, 1, 'pending, the last card gone')
  await d.release()
  const back = await until(d, (x) => x.pile?.count === '1' || x.deck?.front?.key === entryKey(card))
  assert.ok(back.pile?.count === '1' || back.deck?.front?.key === entryKey(card), 'the card returns: ' + show({ pile: back.pile, front: back.deck?.front?.key }))
  await d.reply({ status: 200, json: { ok: true } })
  if (back.deck?.front?.key === entryKey(card)) {
    assert.equal((await d.input()).draft, G.words, 'the draft kept')
    assert.deepEqual(await d.setDrafts(), [], 'nothing cleared')
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [body, body], 'answered again')
    assert.equal(await dshSaw(d, 'key'), 0)
    return
  }
  // The window closed (R8, the owner's confirmed decision): the composer holds the owner's chat draft (empty); the refused
  // card's draft is kept under the card, never lost, and comes back when it is expanded again.
  await assertDraft(d, '', 'the owner\'s (empty) chat draft while the window is closed')
  await d.enter()
  await sleep(QUIET_MS)
  assert.equal(await dshSaw(d, 'key'), 1, 'no card expanded: DSH\'s own message')
  assert.equal((await bodiesOf(d)).length, 1)
  await d.openDeck()
  await until(d, (x) => x.deck?.front?.key === entryKey(card))
  await assertDraft(d, G.words, 'the refused card\'s draft back on reopening')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [body, body], 'answered again from the reopened card')
})

// ============================================================================ a draft changed while pending
deckCase('SEND-GUARD-ST-04', 'draft changed, one card', 'Issue 7: one card; while its POST is pending DSH\'s draft is changed; Enter and the send button → still swallowed (before and after the last card left); taken → the changed draft is NOT cleared and the window closes; afterwards (no card) a send is DSH\'s own', async (t) => {
  const { d } = await pendingWith(t, 1, TAKEN)
  await d.setDraft(G.changed)
  await assertSwallowed(d, 1, 'pending, the draft changed')
  await heldOpen(d, 'draft changed')
  await assertSwallowed(d, 1, 'pending, the draft changed, the last card gone')
  await d.release()
  await sleep(QUIET_MS)
  assert.equal((await d.input()).draft, G.changed, 'the changed draft kept')
  assert.equal((await d.setDrafts()).includes(''), false, 'the changed draft was cleared')
  await closed(d, 'draft changed')
  await d.deliver(deckFrame([]))
  await assertDshOwn(d, 1, 'after the POST settled')
})
deckCase('SEND-GUARD-ST-05', 'draft changed, two cards', 'Issue 7 / late edits stay unbound (the owner\'s confirmed decision): two cards; the first\'s POST pending; the draft changed and sent → swallowed (the second card not answered); taken → the changed draft kept, visible and bound to no card: sent again → still nothing posted, never the second card\'s answer; the owner empties the composer and types for the second card → it is answered with that', async (t) => {
  const { d, cards } = await pendingWith(t, 2, TAKEN)
  await until(d, (x) => x.deck?.front?.key === entryKey(cards[1]))
  await d.setDraft(G.changed)
  await assertSwallowed(d, 1, 'pending, the draft changed')
  await d.release()
  await sleep(QUIET_MS)
  assert.equal((await d.input()).draft, G.changed, 'the changed draft kept')
  await d.deliver(deckFrame([cards[1]]))
  await d.reply({ status: 200, json: { ok: true } })
  await d.enter()
  await sleep(QUIET_MS)
  assert.equal((await bodiesOf(d)).length, 1, 'the late edit never answers the second card: ' + show(await bodiesOf(d)))
  assert.equal((await d.input()).draft, G.changed, 'the late edit still visible')
  await d.setDraft('')
  await sleep(QUIET_MS)
  await d.setDraft(G.own)
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(cards[0], cards[0].questions[0], [], G.words), answerBody(cards[1], cards[1].questions[0], [], G.own)], 'the second card answered with its own draft')
})

// ============================================================================ whose composer is guarded
deckCase('SEND-GUARD-DT-01', 'another conversation\'s composer', 'Issue 7: the POST pending (one card, its card gone, the window held open); another conversation\'s composer sends as usual (its own handlers see Enter and the send button, nothing posted); this conversation\'s composer is still swallowed; taken → the window closes', async (t) => {
  const { d } = await pendingWith(t, 1, TAKEN, { otherComposer: true })
  await heldOpen(d, 'other composer')
  await d.enter([], true)
  await d.clickSend(true)
  await sleep(QUIET_MS)
  assert.equal(await dshSaw(d, 'key', true), 1, 'the other conversation\'s Enter reached its handler')
  assert.equal(await dshSaw(d, 'click', true), 1, 'the other conversation\'s send button reached its handler')
  await assertSwallowed(d, 1, 'this conversation, pending')
  await d.release()
  await closed(d, 'other composer')
})
deckCase('SEND-GUARD-DT-01', 'this composer showing another session', 'Issue 7: the POST pending (one card, its card gone, the window held open); the page switched to another session → a send from the composer is that session\'s own message (DSH sees it, nothing posted); switched back while still pending → swallowed again; settled → DSH\'s own again', async (t) => {
  const { d } = await pendingWith(t, 1, TAKEN)
  await heldOpen(d, 'session switch')
  await d.switchSession(OTHER)
  await d.enter()
  await sleep(QUIET_MS)
  assert.equal(await dshSaw(d, 'key'), 1, 'the other session\'s send reached DSH')
  assert.equal((await bodiesOf(d)).length, 1)
  await d.switchSession(d.spec.manager)
  await d.enter()
  await d.clickSend()
  await sleep(QUIET_MS)
  assert.equal(await dshSaw(d, 'key'), 1, 'back in the posting session: Enter swallowed')
  assert.equal(await dshSaw(d, 'click'), 0, 'back in the posting session: the send button swallowed')
  assert.equal((await bodiesOf(d)).length, 1)
  await d.release()
  await untilValue(() => d.setDrafts(), (v) => v.length > 0)
  await closed(d, 'session switch')
  await d.deliver(deckFrame([]))
  await d.enter()
  await sleep(QUIET_MS)
  assert.equal(await dshSaw(d, 'key'), 2, 'settled: DSH\'s own again')
})
// ============================================================================ H2 DSH's composer block while posting
/** The block's recorded calls: raised with the copy of 'lang', then cleared. */
const raised = (lang) => ({ sessionId: MANAGER, cleared: false, reason: WORDS.posting[lang] })
const CLEARED = Object.freeze({ sessionId: MANAGER, cleared: true, reason: null })
const BLOCK_ROWS = Object.freeze([
  ...STARTS.map((start) => [start, TAKEN, 'taken', 'en']),
  [BY_ENTER, REFUSED, 'refused', 'en'],
  [BY_ENTER, FAILED, 'the request failing', 'en'],
  [BY_ENTER, TAKEN, 'taken', 'zh'],
])
for (const [start, reply, settles, lang] of BLOCK_ROWS) {
  deckCase('SEND-GUARD-DT-02', start[0] + ', ' + settles + ', ' + lang, 'H2: two cards; a post started by ' + start[0] + ' (' + lang + ') → while it is pending exactly one blocks.set(manager, {reason: ' + show(WORDS.posting[lang]) + '}); the post settles (' + settles + ') → blocks.set(manager, undefined), nothing more', async (t) => {
    const { d } = await pendingWith(t, 2, reply, { lang }, start)
    assert.deepEqual(await untilValue(() => d.blocks(), (b) => b.length > 0), [raised(lang)], 'raised while pending')
    await d.release()
    await untilValue(() => d.blocks(), (b) => b.length > 1)
    await sleep(QUIET_MS)
    assert.deepEqual(await d.blocks(), [raised(lang), CLEARED], 'cleared once settled')
  })
}
deckCase('SEND-GUARD-EP-01', 'no blocks face', 'H2: a DSH conversation service without blocks; two cards, the first answered and held → further sends swallowed; taken → the draft cleared; the second card then answered as usual', async (t) => {
  const { d, cards } = await pendingWith(t, 2, TAKEN, { noBlocks: true })
  await assertSwallowed(d, 1, 'pending without blocks')
  await d.release()
  assert.deepEqual(await untilValue(() => d.setDrafts(), (v) => v.length > 0), [''], 'cleared once taken')
  await d.setDraft(G.after)
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(cards[0], cards[0].questions[0], [], G.words), answerBody(cards[1], cards[1].questions[0], [], G.after)], 'the second card answered')
})
deckCase('SEND-GUARD-ST-06', 'locked composer', 'H2: two cards; the first\'s POST pending and DSH\'s editor locked (aria-disabled) → Enter and the send button are still swallowed (no chat message, no POST)', async (t) => {
  const { d } = await pendingWith(t, 2, TAKEN)
  await d.setLocked(true)
  await assertSwallowed(d, 1, 'pending, locked')
  await d.setLocked(false)
  await d.release()
})
for (const [settles, reply] of [['taken', TAKEN], ['refused', REFUSED]]) {
  deckCase('SEND-GUARD-ST-07', 'focus back, ' + settles, 'H2: two cards; Enter in DSH\'s focused editor starts the POST; the focus leaves the editor while it is pending; the POST ' + settles + ' → DSH\'s editor has the focus again', async (t) => {
    const { d } = await pendingWith(t, 2, reply)
    await d.run('(document.activeElement?.blur(), true)')
    assert.equal(await d.focusInEditor(), false, 'precondition: the focus left the editor')
    await d.release()
    assert.equal(await untilValue(() => d.focusInEditor(), (on) => on), true, 'the focus back in DSH\'s editor')
  })
}


// ============================================================================ N-M1 serialization and the POST: one guarded transaction
/**
 * N-M1 (the lead's audit, 2026-12-12): a send with attachments first has DSH serialize them, then posts; both are one
 * guarded transaction: from the Enter on the block is raised and every further send is swallowed and an option click
 * writes nothing, the card stays in front; a rejected serialization, a composer changed meanwhile or the card gone posts
 * nothing and releases the guard (and the block); a success posts exactly once with what the Enter captured.
 */
const NM1 = Object.freeze({
  labels: Object.freeze(['Lint', 'Docs']),
  att: Object.freeze({ id: 'fbtest-guard-att', part: Object.freeze({ type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=', name: 'fbtest-guard.png' }) }),
  late: Object.freeze({ id: 'fbtest-guard-late', part: Object.freeze({ type: 'file', receiptId: 'fbtest-guard-receipt' }) }),
  edited: 'FBTEST-GUARD edited meanwhile', later: 'FBTEST-GUARD a later answer',
})
const [LINT, DOCS] = NM1.labels
/** A single-choice card A (Lint / Docs) and a free card B; DSH's draft "Lint" with an image; serialization held; Enter → answers once DSH was asked to serialize. */
async function serializing(t, options) {
  const A = qCard([single('q', 'FBTEST-GUARD which?', NM1.labels)])
  const [B] = freeCards(1, 'FBTEST-GUARD next')
  const d = await opened(t, deckFrame([A, B]), options)
  await d.setAttachmentParts({ [NM1.att.id]: NM1.att.part, [NM1.late.id]: NM1.late.part })
  await d.setDraft(LINT)
  await d.setAttachments([NM1.att.id])
  await d.holdSerialize(true)
  await d.enter()
  await untilValue(() => d.attachCalls(), (c) => c.serialized.length === 1)
  return { d, A, B }
}
/**
 * A's answer to the typed draft "Lint" with the attachment parts 'parts' (none: no attachments field). A plain
 * single-choice question is read from its text (the owner's ruling, 2026-12-15): "Lint" IS that option's label, so it is
 * selected.
 */
const lintBody = (A, parts) => answerBody(A, A.questions[0], [LINT], undefined, parts)
/** The draft and attachment ids now. */
const contentNow = (d) => d.input().then((i) => [i.draft, i.attachmentIds])
/** Wait until the block was raised and cleared once each; assert exactly that. */
async function assertBlockReleased(d, note) {
  await untilValue(() => d.blocks(), (b) => b.length >= 2)
  await sleep(QUIET_MS)
  assert.deepEqual(await d.blocks(), [raised('en'), CLEARED], note + ': the block raised, then cleared')
}
deckCase('SEND-GUARD-NM1-ST-01', 'while serializing', 'N-M1: A answered by Enter with "Lint" and an image, DSH\'s serialization held → from the Enter on the block is raised ("Sending your answer…"); Enter and the send button swallowed (no chat message, no POST, no second serialization); a click on the option Docs writes nothing; A stays in front; serialized → exactly one POST', async (t) => {
  const { d, A } = await serializing(t)
  assert.deepEqual(await untilValue(() => d.blocks(), (b) => b.length > 0), [raised('en')], 'the block raised from the Enter on')
  const writes = (await d.setDrafts()).length
  await assertSwallowed(d, 0, 'serializing')
  assert.equal((await d.attachCalls()).serialized.length, 1, 'no second serialization')
  await d.clickOn(HOOK.option(DOCS))
  await sleep(QUIET_MS)
  assert.deepEqual((await d.setDrafts()).slice(writes), [], 'an option click writes nothing while serializing')
  assert.deepEqual(await d.inserts(), [], 'an option click inserts nothing while serializing')
  assert.deepEqual(await contentNow(d), [LINT, [NM1.att.id]], 'the draft as sent')
  assert.equal(await frontKey(d), entryKey(A), 'A stays in front')
  await d.settleSerialize(true)
  await sleep(QUIET_MS)
  await assertPosts(d, [lintBody(A, [NM1.att.part])], 'one POST once serialized')
})
deckCase('SEND-GUARD-NM1-ST-02', 'success', 'N-M1: A answered by Enter with "Lint" and an image, the serialization held, the route holding the answer; serialized → exactly one POST with the captured text and the serialized part; the block stays raised until the POST settles, then is cleared', async (t) => {
  const { d, A } = await serializing(t)
  await d.reply(TAKEN)
  await d.settleSerialize(true)
  await untilValue(() => d.posts(), (p) => p.length > 0)
  await sleep(QUIET_MS)
  await assertPosts(d, [lintBody(A, [NM1.att.part])], 'exactly one POST')
  assert.deepEqual(await d.blocks(), [raised('en')], 'still raised while the POST is pending')
  await d.release()
  await assertBlockReleased(d, 'settled')
})
deckCase('SEND-GUARD-NM1-ST-03', 'serialization rejects', 'N-M1: A answered by Enter with "Lint" and an image, the serialization held, then rejected → the block cleared, nothing posted, A in front, the draft and the image stay (nothing written, removed or released); a later Enter posts once', async (t) => {
  const { d, A } = await serializing(t)
  await d.settleSerialize(false)
  await assertBlockReleased(d, 'rejected')
  assert.deepEqual(await bodiesOf(d), [], 'nothing posted')
  assert.equal(await frontKey(d), entryKey(A), 'A stays in front')
  assert.deepEqual(await contentNow(d), [LINT, [NM1.att.id]], 'the draft and the image stay')
  const calls = await d.attachCalls()
  assert.deepEqual([await d.setDrafts(), calls.removed, calls.released], [[], [], []], 'nothing written, removed or released')
  await d.holdSerialize(false)
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [lintBody(A, [NM1.att.part])], 'a later Enter posts')
})
/** N-M1 (c): how the composer changes while serializing (a DSH without blocks lets the owner edit): [row, change, the draft after, A's later body]. */
const CHANGED = Object.freeze([
  ['text edited', (d) => d.setDraft(NM1.edited), [NM1.edited, [NM1.att.id]], (A) => answerBody(A, A.questions[0], [], NM1.edited, [NM1.att.part])],
  ['an attachment added', (d) => d.setAttachments([NM1.att.id, NM1.late.id]), [LINT, [NM1.att.id, NM1.late.id]], (A) => lintBody(A, [NM1.att.part, NM1.late.part])],
  ['the attachment removed', (d) => d.setAttachments([]), [LINT, []], (A) => lintBody(A)],
])
for (const [row, change, after, laterBody] of CHANGED) {
  deckCase('SEND-GUARD-NM1-DT-01', row, 'N-M1: a DSH without blocks; A answered by Enter with "Lint" and an image, the serialization held; the composer changes (' + row + '); serialized → nothing posted, the draft as edited, A in front; the guard released: a later Enter posts the draft as it is now', async (t) => {
    const { d, A } = await serializing(t, { noBlocks: true })
    await change(d)
    await d.settleSerialize(true)
    await sleep(QUIET_MS)
    assert.deepEqual(await bodiesOf(d), [], 'nothing posted')
    assert.deepEqual(await contentNow(d), after, 'the draft as edited')
    assert.equal(await frontKey(d), entryKey(A), 'A stays in front')
    await d.holdSerialize(false)
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [laterBody(A)], 'the guard released')
  })
}
/** N-M1 (d): the card leaves the front while serializing: [row, the live frame]. */
const GONE_WHILE = Object.freeze([
  ['A withdrawn', (A, B) => deckFrame([B])],
  ['A answered elsewhere', (A, B) => deckFrame([{ ...A, state: 'answered' }, B])],
])
for (const [row, frameOf] of GONE_WHILE) {
  deckCase('SEND-GUARD-NM1-DT-02', row, 'N-M1: A answered by Enter with "Lint" and an image, the serialization held; ' + row + ' by a live frame, B in front; serialized → nothing posted, the block raised then cleared; the guard released: text typed answers B', async (t) => {
    const { d, A, B } = await serializing(t)
    await d.deliver(frameOf(A, B))
    await until(d, (x) => x.deck?.front?.key === entryKey(B))
    await d.settleSerialize(true)
    await sleep(QUIET_MS)
    assert.deepEqual(await bodiesOf(d), [], 'nothing posted')
    await assertBlockReleased(d, row)
    await d.setAttachments([])
    await d.setDraft(NM1.later)
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [answerBody(B, B.questions[0], [], NM1.later)], 'B answered after the guard')
  })
}

// ============================================================================ R3-H1 which composer button is Send
/**
 * R3-H1 (fix round 3): DSH's composer card holds image previews (<button aria-busy="false|true"> with an <img>, in the
 * attachments area before the editor) and, in its control row, plugin slot content before the primary Send button (the
 * row's last button, aria-busy). Only Enter and that last button send.
 */
const H1 = Object.freeze({
  words: 'FBTEST-H1 the answer',
  att: Object.freeze({ id: 'fbtest-h1-img', part: Object.freeze({ type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=', name: 'fbtest-h1.png' }) }),
})
/** Two free cards, the first expanded; DSH's draft H1.words (bound to it) and one image preview, uploading per 'uploading'. */
async function previewed(t, uploading, options) {
  const cards = freeCards(2, 'FBTEST-H1')
  const d = await opened(t, deckFrame(cards), options)
  await d.setAttachmentParts({ [H1.att.id]: H1.att.part })
  await d.setDraft(H1.words)
  await d.setAttachments([H1.att.id])
  await d.setUploading(uploading ? [H1.att.id] : [])
  const busy = await d.run('document.querySelector(' + JSON.stringify('#' + d.spec.ids.composer + ' [data-fbtest-preview="' + H1.att.id + '"]') + ')?.getAttribute("aria-busy")')
  assert.equal(busy, String(uploading), 'precondition: the preview carries aria-busy="' + uploading + '"')
  return { d, card: cards[0] }
}
/** No send happened: no serialization, no POST, no chat message, the card still in front, the draft and image kept. */
async function assertNoSend(d, card, note) {
  await sleep(QUIET_MS)
  assert.deepEqual((await d.attachCalls()).serialized, [], note + ': serializeDraftAttachments called')
  assert.deepEqual(await bodiesOf(d), [], note + ': posted to the answer route')
  assert.equal(await dshSaw(d, 'click'), 0, note + ': DSH\'s Send handler ran')
  assert.equal(await frontKey(d), entryKey(card), note + ': the card stays in front')
  const input = await d.input()
  assert.deepEqual([input.draft, input.attachmentIds], [H1.words, [H1.att.id]], note + ': the draft and the image kept')
}
const h1Body = (card) => answerBody(card, card.questions[0], [], H1.words, [H1.att.part])
for (const [state, uploading] of [['ready (aria-busy="false")', false], ['uploading (aria-busy="true")', true]]) {
  for (const [way, press] of SEND_WAYS) {
    deckCase('SEND-GUARD-H1-DT-01', 'preview ' + state + ', then ' + way, 'R3-H1: a card expanded, its draft in DSH\'s composer with an image ' + state + '; a click on the image preview → no serialization, no POST, the preview\'s own handler gets the click; the card stays; then ' + way + ' → ONE POST answering the card with the text and the image', async (t) => {
      const { d, card } = await previewed(t, uploading)
      await d.clickPreview(H1.att.id)
      await assertNoSend(d, card, 'the preview click')
      assert.deepEqual(await d.previews(), [H1.att.id], 'the preview got the click (not swallowed)')
      await d.setUploading([])
      await confirmBy(d, () => press(d))
      await assertPosts(d, [h1Body(card)], way + ' after the preview click')
    })
  }
}
deckCase('SEND-GUARD-H1-EP-01', 'a plugin\'s aria-busy button in the row', 'R3-H1: a card expanded, its draft and an image in DSH\'s composer; a plugin slot renders its own aria-busy button in the control row before the Send button → a click on it is no send (no serialization, no POST), its own handler runs; the real Send button (the row\'s last) then answers the card', async (t) => {
  const { d, card } = await previewed(t, false, { slotBusy: true })
  await d.clickSlotBusy()
  await assertNoSend(d, card, 'the slot button click')
  assert.deepEqual(await d.slotClicks(), [true], 'the slot button got the click')
  await confirmBy(d, () => d.clickSend())
  await assertPosts(d, [h1Body(card)], 'the Send button')
})

// ============================================================================ R3-H2 the stale send policy
/** How the asks stream drops: [row, act]. */
const DROPS = Object.freeze([['stale', (d) => d.fail(false)], ['closed', (d) => d.fail(true)]])
const STALE = Object.freeze({ words: 'FBTEST-STALE the draft' })
/** Two free cards, the first expanded, DSH's draft STALE.words; then the stream drops ('drop'). */
async function droppedWith(t, drop) {
  const cards = freeCards(2, 'FBTEST-STALE')
  const d = await opened(t, deckFrame(cards))
  await d.setDraft(STALE.words)
  await drop(d)
  return { d, cards }
}
for (const [row, drop] of DROPS) {
  deckCase('SEND-GUARD-STALE-DT-01', row + ', window open', 'R3-H2: the asks stream ' + row + ' while a question card is expanded in the open window of the manager\'s conversation → Enter and the Send button are swallowed: no POST, no chat message (DSH\'s handlers see nothing, no submit), the card still shown, the draft kept', async (t) => {
    const { d, cards } = await droppedWith(t, drop)
    assert.equal(await frontKey(d), entryKey(cards[0]), 'precondition: the card still expanded in the open window')
    await assertSwallowed(d, 0, row)
    assert.equal(await frontKey(d), entryKey(cards[0]), 'the card still shown')
    assert.equal((await d.input()).draft, STALE.words, 'the draft kept')
  })
  deckCase('SEND-GUARD-STALE-DT-01', row + ', window closed', 'R3-H2: the asks stream ' + row + ', the window closed by a click outside (no card expanded) → Enter and the Send button are DSH\'s own (its handlers see each, nothing posted)', async (t) => {
    const { d } = await droppedWith(t, drop)
    await closeDeck(d)
    await d.enter()
    await d.clickSend()
    await sleep(QUIET_MS)
    assert.equal(await dshSaw(d, 'key'), 1, 'DSH\'s handler saw the Enter')
    assert.equal(await dshSaw(d, 'click'), 1, 'DSH\'s handler saw the Send button')
    await assertNoPost(d, row + ', closed window')
  })
}
deckCase('SEND-GUARD-STALE-ST-01', 'stale → fresh', 'R3-H2 (ST): the stream stale with the card expanded → Enter swallowed; the window closed → Enter is DSH\'s own; reopened (still stale) → swallowed again; a fresh frame → Enter answers the card (one POST with the draft)', async (t) => {
  const { d, cards } = await droppedWith(t, DROPS[0][1])
  await assertSwallowed(d, 0, 'stale, open')
  await closeDeck(d)
  await d.enter()
  await sleep(QUIET_MS)
  assert.equal(await dshSaw(d, 'key'), 1, 'stale, closed: DSH\'s own')
  await d.openDeck()
  assert.equal(await frontKey(d), entryKey(cards[0]), 'precondition: reopened on the card')
  await d.enter()
  await sleep(QUIET_MS)
  assert.equal(await dshSaw(d, 'key'), 1, 'stale, reopened: swallowed again')
  assert.deepEqual(await bodiesOf(d), [], 'stale, reopened: nothing posted')
  await d.deliver(deckFrame(cards))
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(cards[0], cards[0].questions[0], [], STALE.words)], 'fresh: answered')
})

// ============================================================================ R3-M1 a refresh while the attachments serialize
/**
 * R3-M1: A (single choice Lint / Docs, extra fields per row) answered by Enter with "Lint" and an image, the
 * serialization held; a live frame refreshes A with the same card and question ids; then the serialization resolves.
 */
const M1 = Object.freeze({
  request: Object.freeze({ sessionId: 'fbtest-m1-session', requestId: 'apr_' + '1'.repeat(32) }),
  other: Object.freeze({ sessionId: 'fbtest-m1-session', requestId: 'apr_' + '2'.repeat(32) }),
  maxLength: 100,
})
const opt = (label, extra = {}) => ({ label, ...extra })
/** A's question 'q' and card fields as filed, then refreshed: [row, the question as filed, the refresh (card → card)]. */
const withQ = (card, change) => ({ ...card, questions: [change(card.questions[0])] })
const RELEVANT = Object.freeze([
  ['an option relabelled', {}, (A) => withQ(A, (q) => ({ ...q, options: [opt(LINT), opt(DOCS + ' v2')] }))],
  ['an option added', {}, (A) => withQ(A, (q) => ({ ...q, options: [...q.options, opt('FBTEST-M1 Extra')] }))],
  ['the approve flag set on the picked option', { request: M1.request }, (A) => withQ(A, (q) => ({ ...q, options: [opt(LINT, { approve: true }), opt(DOCS)] }))],
  ['the approve flag moved to the other option', { approveOn: LINT, request: M1.request }, (A) => withQ(A, (q) => ({ ...q, options: [opt(LINT), opt(DOCS, { approve: true })] }))],
  ['multi_select turned on', {}, (A) => withQ(A, (q) => ({ ...q, multi_select: true }))],
  ['maxLength lowered by one', { maxLength: M1.maxLength }, (A) => withQ(A, (q) => ({ ...q, maxLength: M1.maxLength - 1 }))],
  ['maxLength set', {}, (A) => withQ(A, (q) => ({ ...q, maxLength: M1.maxLength }))],
  ['the approve request changed', { approveOn: LINT, request: M1.request }, (A) => withQ(A, (q) => ({ ...q, request: M1.other }))],
])
const LEAVES = Object.freeze([
  ['the card\'s session changed', (A) => ({ ...A, sessionId: OTHER })],
  ['the card closed (no longer answerable)', (A) => ({ ...A, state: 'closed' })],
])
const DISPLAY = Object.freeze([
  ['the question text', (A) => withQ(A, (q) => ({ ...q, question: q.question + ' FBTEST-M1 reworded' }))],
  ['the header', (A) => withQ(A, (q) => ({ ...q, header: 'FBTEST-M1 header' }))],
  ['the detail', (A) => withQ(A, (q) => ({ ...q, detail: 'FBTEST-M1 detail' }))],
  ['an option\'s description', (A) => withQ(A, (q) => ({ ...q, options: q.options.map((o) => (o.label === LINT ? { ...o, description: 'FBTEST-M1 what Lint does' } : o)) }))],
  ['the card\'s context', (A) => ({ ...A, context: 'FBTEST-M1 context' })],
])
/** A filed with 'extra' ({approveOn, request, maxLength}); answered by Enter with "Lint" and the image, serialization held. */
async function serializingA(t, { approveOn, request, maxLength } = {}) {
  const options = NM1.labels.map((l) => opt(l, l === approveOn ? { approve: true } : {}))
  const A = qCard([single('q', 'FBTEST-M1 which?', options, { ...(request ? { request } : {}), ...(maxLength ? { maxLength } : {}) })])
  const [B] = freeCards(1, 'FBTEST-M1 next')
  const d = await opened(t, deckFrame([A, B]))
  await d.setAttachmentParts({ [NM1.att.id]: NM1.att.part })
  await d.setDraft(LINT)
  await d.setAttachments([NM1.att.id])
  await d.holdSerialize(true)
  await d.enter()
  await untilValue(() => d.attachCalls(), (c) => c.serialized.length === 1)
  assert.equal((await d.attachCalls()).serialized.length, 1, 'precondition: the serialization started')
  return { d, A, B }
}
/** Refresh A by 'change' while serializing, then let the serialization resolve. */
async function refreshedWhileSerializing(d, A, B, change) {
  await d.deliver(deckFrame([change(A), B]))
  await d.settleSerialize(true)
  await sleep(QUIET_MS)
}
for (const [row, extra, change] of RELEVANT) {
  deckCase('SEND-GUARD-M1-DT-01', row, 'R3-M1: A answered by Enter with "Lint" and an image, serialization held; a frame refreshes A (same ids) with ' + row + '; serialized → nothing posted, A stays in front, the draft and the image kept', async (t) => {
    const { d, A, B } = await serializingA(t, extra)
    await refreshedWhileSerializing(d, A, B, change)
    assert.deepEqual(await bodiesOf(d), [], row + ': nothing posted')
    assert.equal(await frontKey(d), entryKey(A), row + ': A stays in front')
    assert.deepEqual(await contentNow(d), [LINT, [NM1.att.id]], row + ': the draft and the image kept')
  })
}
for (const [row, change] of LEAVES) {
  deckCase('SEND-GUARD-M1-DT-01', row, 'R3-M1: A answered by Enter with "Lint" and an image, serialization held; a frame refreshes A (same ids) with ' + row + ' (A leaves the deck); serialized → nothing posted (what happens to the draft of a card gone from the deck is the existing retire rule, deck-drafts R11/H1)', async (t) => {
    const { d, A, B } = await serializingA(t)
    await refreshedWhileSerializing(d, A, B, change)
    assert.deepEqual(await bodiesOf(d), [], row + ': nothing posted')
  })
}
for (const [row, change] of DISPLAY) {
  deckCase('SEND-GUARD-M1-DT-02', row, 'R3-M1: A answered by Enter with "Lint" and an image, serialization held; a frame refreshes A (same ids) changing only ' + row + ' (display only); serialized → exactly one POST answering A with "Lint" and the image', async (t) => {
    const { d, A, B } = await serializingA(t)
    await refreshedWhileSerializing(d, A, B, change)
    await assertPosts(d, [lintBody(A, [NM1.att.part])], row)
  })
}

// ============================================================================ R3-L1 a throwing composer block
for (const [way, press] of SEND_WAYS) {
  deckCase('SEND-GUARD-L1-ST-01', way, 'R3-L1: two free cards, the first expanded; DSH\'s blocks.set throws synchronously once as a post starts (' + way + ') → no stuck post: a later send with a new draft answers the card then in front (one more POST, the new text), not swallowed and not a chat message', async (t) => {
    const cards = freeCards(2, 'FBTEST-L1')
    const d = await opened(t, deckFrame(cards))
    await d.throwBlocks(1)
    await d.setDraft('FBTEST-L1 first')
    await press(d)
    await untilValue(() => d.blocksThrown(), (n) => n > 0)
    assert.equal(await d.blocksThrown(), 1, 'precondition: blocks.set threw at the post\'s start')
    await sleep(QUIET_MS)
    const before = (await bodiesOf(d)).length
    const front = await frontKey(d)
    const card = cards.find((c) => entryKey(c) === front)
    assert.ok(card, 'precondition: a card in front: ' + show(front))
    await d.setDraft('FBTEST-L1 later')
    await d.enter()
    const bodies = await untilValue(() => bodiesOf(d), (b) => b.length > before)
    assert.deepEqual(bodies.slice(before), [answerBody(card, card.questions[0], [], 'FBTEST-L1 later')], 'the later send answered ' + front)
    assert.equal(await dshSaw(d, 'key'), 0, 'no chat message')
  })
}