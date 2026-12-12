/**
 * Issue 7 (the lead's review fixes, 2026-12-12): "A second send must not reach chat while the last card's answer is
 * posting." Black box from the requirements alone, in the live deck page (./support/deck-live.mjs; the answer route is
 * held with {hold: true} until release()):
 * - while an answer POST is pending, every further send from THAT conversation's composer (Enter and the send button)
 *   is swallowed: no chat message (DSH's own handlers never see it), nothing new posted, also after the last card has
 *   left and the window has closed, and also when the draft was changed meanwhile;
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
 * Techniques: ST SEND-GUARD-ST-01…07 (pending → swallowed sends → settled (taken / refused) → normal again; locked;
 * focus), DT SEND-GUARD-DT-01 (where the further send comes from: this composer / another conversation's / this composer
 * showing another session), DT SEND-GUARD-DT-02 (the post's start × how it settles × language → the block's calls), EP
 * of the core frame while pending (the card kept / gone) and of the host (SEND-GUARD-EP-01: no blocks face).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { deckLive } from './support/deck-live.mjs'
import { HOOK, MANAGER, OTHER, WORDS, answerBody, deckFrame, entryKey, freeCards, qCard, single } from './support/deck-cards.mjs'
import { QUIET_MS, SEND_WAYS, assertPosts, bodiesOf, confirmBy, deckCase, dshSaw, frontKey, openedWith, show, sleep, until, untilValue } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())
const opened = openedWith(live)

/** Test data and harness waits: the drafts; how long the last card's exit and the window's close may take (ms). */
const G = Object.freeze({ words: 'FBTEST-GUARD the answer', changed: 'FBTEST-GUARD changed meanwhile', after: 'FBTEST-GUARD a chat message', closeMs: 5000 })
const TAKEN = Object.freeze({ hold: true, status: 200, json: { ok: true } })
const REFUSED = Object.freeze({ hold: true, status: 409, json: { ok: false, code: 'FBTEST_CODE' } })
const FAILED = Object.freeze({ hold: true, network: true })
/** The ways a post starts: [name, act, the posted body for the first card]. */
const STARTS = Object.freeze([
  ['Enter', (d) => d.enter(), (card) => answerBody(card, card.questions[0], [], G.words)],
  ['the send button', (d) => d.clickSend(), (card) => answerBody(card, card.questions[0], [], G.words)],
  ['Skip', (d) => d.clickOn(HOOK.skip), (card) => answerBody(card, card.questions[0], [])],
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
/** Wait until the window has closed (the last card's exit ended). */
async function closed(d, note) {
  const s = await until(d, (x) => x.deck === null, G.closeMs)
  assert.equal(s.deck, null, note + ': precondition: the window closed after the last card left: ' + show(s.deck?.front?.key))
}

// ============================================================================ one card: the last card's post
for (const [row, gone] of [['the frame keeps the card', false], ['core\'s frame drops the card meanwhile', true]]) {
  deckCase('SEND-GUARD-ST-01', 'one card, ' + row, 'Issue 7: one card answered, the POST pending (' + row + '); the card leaves and the window closes; Enter and the send button are then swallowed (no chat message, no second POST); the POST taken (200) → the unchanged draft is cleared; afterwards (no card) a send is DSH\'s own again', async (t) => {
    const { d } = await pendingWith(t, 1, TAKEN)
    if (gone) await d.deliver(deckFrame([]))
    await closed(d, row)
    await assertSwallowed(d, 1, 'pending, window closed')
    await d.release()
    assert.deepEqual(await untilValue(() => d.setDrafts(), (v) => v.length > 0), [''], 'the unchanged draft cleared once taken')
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
deckCase('SEND-GUARD-ST-03', 'refusal after the close', 'Issue 7: one card; its POST refused only after the closing animation (the window closed); meanwhile Enter and the send button are swallowed; refused → the card returns, the draft kept (nothing cleared), no chat message; from then on a send follows the existing rules: the card expanded → it answers it (the same body again); not expanded → DSH\'s own message, and opened again it answers it', async (t) => {
  const { d, cards } = await pendingWith(t, 1, REFUSED)
  const card = cards[0]
  const body = answerBody(card, card.questions[0], [], G.words)
  await closed(d, 'refusal')
  await sleep(QUIET_MS)
  await assertSwallowed(d, 1, 'pending, window closed')
  await d.release()
  const back = await until(d, (x) => x.pile?.count === '1' || x.deck?.front?.key === entryKey(card))
  assert.ok(back.pile?.count === '1' || back.deck?.front?.key === entryKey(card), 'the card returns: ' + show({ pile: back.pile, front: back.deck?.front?.key }))
  assert.equal((await d.input()).draft, G.words, 'the draft kept')
  assert.deepEqual(await d.setDrafts(), [], 'nothing cleared')
  await d.reply({ status: 200, json: { ok: true } })
  if (back.deck?.front?.key === entryKey(card)) {
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [body, body], 'answered again')
    assert.equal(await dshSaw(d, 'key'), 0)
    return
  }
  await d.enter()
  await sleep(QUIET_MS)
  assert.equal(await dshSaw(d, 'key'), 1, 'no card expanded: DSH\'s own message')
  assert.equal((await bodiesOf(d)).length, 1)
  await d.openDeck()
  await until(d, (x) => x.deck?.front?.key === entryKey(card))
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [body, body], 'answered again from the reopened card')
})

// ============================================================================ a draft changed while pending
deckCase('SEND-GUARD-ST-04', 'draft changed, one card', 'Issue 7: one card; while its POST is pending DSH\'s draft is changed; Enter and the send button → still swallowed (before and after the window closed); taken → the changed draft is NOT cleared; afterwards (no card) a send is DSH\'s own', async (t) => {
  const { d } = await pendingWith(t, 1, TAKEN)
  await d.setDraft(G.changed)
  await assertSwallowed(d, 1, 'pending, the draft changed')
  await closed(d, 'draft changed')
  await assertSwallowed(d, 1, 'pending, the draft changed, window closed')
  await d.release()
  await sleep(QUIET_MS)
  assert.equal((await d.input()).draft, G.changed, 'the changed draft kept')
  assert.equal((await d.setDrafts()).includes(''), false, 'the changed draft was cleared')
  await d.deliver(deckFrame([]))
  await assertDshOwn(d, 1, 'after the POST settled')
})
deckCase('SEND-GUARD-ST-05', 'draft changed, two cards', 'Issue 7: two cards; the first\'s POST pending; the draft changed and sent → swallowed (the second card not answered); taken → the changed draft kept; sent again → the second card is answered with it', async (t) => {
  const { d, cards } = await pendingWith(t, 2, TAKEN)
  await until(d, (x) => x.deck?.front?.key === entryKey(cards[1]))
  await d.setDraft(G.changed)
  await assertSwallowed(d, 1, 'pending, the draft changed')
  await d.release()
  await sleep(QUIET_MS)
  assert.equal((await d.input()).draft, G.changed, 'the changed draft kept')
  await d.deliver(deckFrame([cards[1]]))
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(cards[0], cards[0].questions[0], [], G.words), answerBody(cards[1], cards[1].questions[0], [], G.changed)], 'the second card answered with the changed draft')
})

// ============================================================================ whose composer is guarded
deckCase('SEND-GUARD-DT-01', 'another conversation\'s composer', 'Issue 7: the POST pending (one card, window closed); another conversation\'s composer sends as usual (its own handlers see Enter and the send button, nothing posted); this conversation\'s composer is still swallowed', async (t) => {
  const { d } = await pendingWith(t, 1, TAKEN, { otherComposer: true })
  await closed(d, 'other composer')
  await d.enter([], true)
  await d.clickSend(true)
  await sleep(QUIET_MS)
  assert.equal(await dshSaw(d, 'key', true), 1, 'the other conversation\'s Enter reached its handler')
  assert.equal(await dshSaw(d, 'click', true), 1, 'the other conversation\'s send button reached its handler')
  await assertSwallowed(d, 1, 'this conversation, pending')
  await d.release()
})
deckCase('SEND-GUARD-DT-01', 'this composer showing another session', 'Issue 7: the POST pending (one card, window closed); the page switched to another session → a send from the composer is that session\'s own message (DSH sees it, nothing posted); switched back while still pending → swallowed again; settled → DSH\'s own again', async (t) => {
  const { d } = await pendingWith(t, 1, TAKEN)
  await closed(d, 'session switch')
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
/** A's answer Lint with the attachment parts 'parts' (none: no attachments field). */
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
