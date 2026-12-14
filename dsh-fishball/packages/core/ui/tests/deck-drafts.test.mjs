/**
 * Per-card drafts (the owner's rework item 1, 2026-12-12: the M1 cross-answer bug — an option picked on card A, a switch
 * to card B, Enter answered B with A's option), black box in the live deck page (./support/deck-live.mjs: the scripted
 * session input with setDraft / addAttachments / removeAttachment recorded, DSH's conversation service's
 * releaseDraftAttachment and blocks recorded, localStorage read through the page), from the requirements alone.
 * R1  DSH's composer draft (text + attachment ids) belongs to at most ONE question card (the bound card); after a reload
 *     kept texts come back, attachments do not.
 * M2  (the audit fixes, 2026-12-12) the binding lives in localStorage 'fishball-asks:drafts.' + the manager session id as
 *     JSON {draftKey: entry key | null, drafts: {entryKey: {text, references, command, picks}}}, never attachment ids;
 *     the key is removed when nothing is bound and nothing kept; malformed data reads as nothing kept (a malformed field as
 *     empty); the old sessionStorage keys are not written; another manager session has its own binding, and leaving one
 *     releases the attachments of the drafts kept for it.
 * R2  (the owner's confirmed decisions, 2026-12-13: chat and question drafts are SEPARATE) the window opening on a card
 *     never adopts the owner's chat draft: the chat draft is saved apart (its ids removed, not released) and the card's own
 *     draft written; the composer empty after a taken answer (bound to no card) and the card has a kept draft →
 *     setDraft(text), addAttachments(ids); an edit made after the send (late) stays in the composer UNBOUND: never adopted
 *     by the next card, never replacing that card's kept draft (nothing loaded or released), no send answers the card;
 *     once the owner empties the composer the card's own draft is loaded.
 * R3  Switch: another card B expanded while bound to A (still in the deck) → A's text and ids kept, the composer's ids
 *     removed (removeAttachment, NOT released), B's kept text written (setDraft, '' when none) and its ids put back
 *     (addAttachments); back to A the same way. A card shows options picked only from its own draft.
 * R4  A send while B is expanded posts only B's own draft (the owner's repro: nothing posted for B with A's label).
 * R5  An option click writes into the composer only for the bound card.
 * R6  No rebinding while an answer post is in flight; on 200 setDraft('') (if unchanged), the sent ids removed and
 *     released, bound to no card, then R2 for the next expanded card; on a refusal the card returns with its draft still
 *     in the composer (no setDraft, nothing removed).
 * R7  (confirmed decision) Skip with text first only shows "click again to skip" (nothing posted); a second click while it
 *     shows posts the skip and, once taken, discards the skipped card's draft (setDraft(''), its ids removed then released,
 *     nothing kept under it); the next card's own draft comes in.
 * R8  (confirmed decision) Closing the window saves the card's draft under it and restores the owner's chat draft; sends
 *     while closed are DSH's own; reopening saves the chat draft apart and brings the card's draft back.
 * R9  (confirmed decision) A contributed (non-answerable) row in front holds the owner's chat draft, never the previous
 *     card's; sends are DSH's own.
 * R10 No rebinding while DSH's phase is not plain / claimed; it happens once DSH is editable again.
 * R11 / H1 The bound card gone (withdrawn, answered elsewhere) on a live frame → the binding retired at once; when the
 *     composer still holds that card's draft at the draftRev it last saw while expanded and DSH is editable (plain /
 *     claimed): setDraft('') once, its ids removed then released; edited since (another draftRev) → nothing cleared or
 *     released and the next card adopts it; its own answer post in flight → retired once the post settles.
 * M1  A kept draft keeps its reference chips (occurrences minus occurrenceId) and command chip (claim.token); loaded back
 *     with setDraft({text, references, command?: {token}}), a draft without chips as a plain string. Undo isolation:
 *     after a deck write an undo (Mod+Z, beforeinput historyUndo) is stopped in the capture phase while the composer
 *     shows exactly the written text; a redo (Mod+Shift+Z, Ctrl+Y, historyRedo) while the revision is the write's; after
 *     a taken answer's clear an undo while still empty.
 * N-H1 (the audit follow-ups, 2026-12-12) a taken answer's clean-up (setDraft('') when the composer still shows exactly the
 *     sent text, the sent attachments still in the draft removed then released) belongs to the posting conversation and its
 *     sent draft: another conversation's composer is never touched; back in the manager's conversation (DSH still holding
 *     the sent draft) it runs before any rebinding, once DSH is editable; a refused answer keeps A's draft; a live frame
 *     dropping A meanwhile never lets another card adopt the sent draft.
 * N-H2 retiring a gone card's binding never takes an attachment added while the window was closed; the attachment snapshot
 *     is runtime only (never stored).
 * N-H3 after an option pick no undo / redo gesture brings back a previous card's typed states (the harness keeps Lexical's
 *     history: typing pushes, setDraft merges); option writes go only through setDraft.
 * N-M2 stored kept drafts are validated on load: malformed picks are dropped (the text read on its own, one post, not
 *     posting after), malformed chips load the text as plain text, malformed JSON or wrong types keep nothing.
 * R3-H2 (fix round 3, 2026-12-12) undo isolation does not depend on the asks stream being live: with B's draft written
 *     behind the undo fence and the stream then stale or closed (the window open, the editor mounted), an undo crossing
 *     the fence (Mod+Z, beforeinput historyUndo) and a redo while nothing changed since the write (Mod+Shift+Z, Ctrl+Y,
 *     historyRedo) are stopped; B's composer never shows A's content, also after a reconnect; an undo within B's own edits
 *     passes; another conversation's composer history is not held by the manager conversation's fence. Switching cards
 *     while the stream is stale or closed (the browser-verified repro: Notes / Web) writes the target card's own draft
 *     (never the previous card's text or its later edit) and raises the fence for that write; Enter stays swallowed.
 * NEW-1 residual (the final re-review, 2026-12-14) DSH's Lexical merges consecutive typing of one kind inside its
 *     1,000 ms window into one undo entry: typing after an accepted answer or Skip that continues the retained late edit
 *     inside the window never lets an undo or redo bring back the submitted / discarded text; the next card's own ordinary
 *     edit keeps its undo and redo (deck-live `mergeTyping`, the editor clock held by the case).
 * Techniques: ST (switch → back, send in flight → 200 / refusal, skip → frame drop, close → reopen, reload, undo states),
 * DT (R2 composer text × kept draft; R10 phases; R11 how the card went × a kept draft; H1 phase × window × edited;
 * M1 chips × command; M2 stored fields), EP (R4 send ways; M2 malformed stored data), BVA (H1 the same text re-typed:
 * another draftRev; M1 undo back to exactly the written text; the merge window's end).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { DECK_LIVE, deckLive } from './support/deck-live.mjs'
import { HOOK, MANAGER, OTHER, RETIRED_STORE, STORE, WORDS, answerBody, contributedRow, deckFrame, entryKey, free, multi, qCard, single } from './support/deck-cards.mjs'
import { GESTURE, PLAIN_KEY, QUIET_MS, REDO, SEND_WAYS, UNDO, assertDraft, assertNoPost, assertPosts, bodiesOf, clickBackTab, closeDeck, confirmBy, deckCase, dshSaw, frontKey, gestureOn, openedWith, outsideSpot, pick, pickedLabels, show, skipWithText, sleep, stepNext, switchTo, until, untilValue } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())
const opened = openedWith(live)

/** Test data: option labels, words, and draft attachment ids with the parts DSH's conversation service serializes. */
const DR = Object.freeze({
  labels: Object.freeze(['Lint', 'Docs']),
  a: 'FBTEST A words', b: 'FBTEST B words', bKept: 'FBTEST B kept', meanwhile: 'FBTEST typed meanwhile',
  att: Object.freeze({
    a1: Object.freeze({ type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=', name: 'fbtest-a1.png' }),
    a2: Object.freeze({ type: 'file', receiptId: 'fbtest-receipt-a2' }),
    b1: Object.freeze({ type: 'image', mediaType: 'image/jpeg', data: '/9j/4AAQSkZJRg==' }),
  }),
  refused: Object.freeze({ status: 409, json: Object.freeze({ ok: false, code: 'fbtest-refused' }) }),
})
const ID = Object.freeze({ a1: 'fbtest-dr-a1', a2: 'fbtest-dr-a2', b1: 'fbtest-dr-b1' })
const PARTS = Object.freeze({ [ID.a1]: DR.att.a1, [ID.a2]: DR.att.a2, [ID.b1]: DR.att.b1 })
const partsOf = (ids) => ids.map((id) => PARTS[id])
const freeCard = (name) => qCard([free('q', 'FBTEST-DR ' + name + '?')])
const choiceCard = (name) => qCard([single('q', 'FBTEST-DR ' + name + ' which?', DR.labels)])
const sorted = (list) => [...list].sort()

/** A fresh page showing `cards` (and `rows`), the deck opened, the attachment parts known. */
async function deckOf(t, cards, { rows, ...options } = {}) {
  const d = await opened(t, deckFrame(cards, rows), options)
  await d.setAttachmentParts(PARTS)
  return d
}
/** The input's attachment ids now. */
const idsOf = async (d) => (await d.input()).attachmentIds
/** The stored draft binding of `sessionId`'s conversation (M2: localStorage), parsed; null when the key is absent. */
async function bindingOf(d, sessionId = MANAGER) {
  const raw = await d.local(STORE.drafts(sessionId))
  return raw === null ? null : JSON.parse(raw)
}
/** The entry key of the card the composer is bound to (null when none). */
const boundKey = async (d) => (await bindingOf(d))?.draftKey ?? null
/** The kept draft texts ({entryKey: text}). */
const keptTexts = async (d) => Object.fromEntries(Object.entries((await bindingOf(d))?.drafts ?? {}).map(([key, kept]) => [key, kept.text]))
/** One stored kept draft (M2): no chips, no command, no picks unless given. */
const keptDraft = (text, extra = {}) => ({ text, references: [], command: null, picks: null, ...extra })
/** A fresh card A and B on an opened deck. */
async function twoCards(t, make = freeCard) {
  const [A, B] = [make('A'), make('B')]
  return { d: await deckOf(t, [A, B]), A, B }
}
/** A mark of every recorded composer call so far, to read only the later ones with `since`. */
async function mark(d) {
  const c = await d.attachCalls()
  return { setDrafts: (await d.setDrafts()).length, removed: c.removed.length, released: c.released.length, added: c.added.length }
}
/** The composer calls after `m` (`added`: the non-empty addAttachments lists). */
async function since(d, m) {
  const c = await d.attachCalls()
  return { setDrafts: (await d.setDrafts()).slice(m.setDrafts), removed: c.removed.slice(m.removed), released: c.released.slice(m.released), added: c.added.slice(m.added).filter((ids) => ids.length > 0) }
}
/** Assert nothing touched the composer after `m` (after a quiet wait). */
async function assertUntouched(d, m, note) {
  await sleep(QUIET_MS)
  assert.deepEqual(await since(d, m), { setDrafts: [], removed: [], released: [], added: [] }, note + ': no composer call')
}
/** The user types `text` and attaches `ids` in DSH's composer. */
async function compose(d, text, ids = []) { await d.setDraft(text); await d.setAttachments(ids) }
/** Bring `card` forward by its back tab and wait for the composer to hold `draft`; answers the calls since the switch. */
async function switchFor(d, card, draft) {
  const m = await mark(d)
  await clickBackTab(d, entryKey(card))
  await assertDraft(d, draft, 'the composer holds ' + show(draft) + ' for ' + entryKey(card))
  await sleep(QUIET_MS)
  return since(d, m)
}
/** Two free cards A and B, B holding a kept draft (DR.bKept + b1), the composer back on A (empty). */
async function keptOnB(t) {
  const { d, A, B } = await twoCards(t)
  await switchFor(d, B, '')
  await compose(d, DR.bKept, [ID.b1])
  await switchFor(d, A, '')
  assert.deepEqual(await idsOf(d), [], 'precondition: A has no attachment')
  return { d, A, B }
}

// ============================================================================ R4 the owner's repro, R3 options per card
for (const [way, press] of SEND_WAYS) {
  deckCase('DECK-DRAFT-ST-01', 'owner repro, ' + way, 'R4/R3 (the owner\'s M1 repro): two single-choice cards with the same options; Lint picked on A (v2: selected, only the invisible mark in the composer, A shows it); B\'s tab clicked → the composer holds B\'s own (empty) draft and B shows nothing picked; ' + way + ' → nothing posted, B still in front with nothing picked; A\'s tab → A\'s draft back (the mark) and Lint picked again; Enter → A answered with Lint', async (t) => {
    const [A, B] = [choiceCard('A'), choiceCard('B')]
    const d = await deckOf(t, [A, B])
    await pick(d, [DR.labels[0]])
    let s = await until(d, (x) => x.draft === WORDS.mark)
    assert.deepEqual(pickedLabels(s), [DR.labels[0]], 'A shows Lint picked')
    await switchFor(d, B, '')
    s = await d.state()
    assert.equal(s.deck.front.key, entryKey(B))
    assert.deepEqual(pickedLabels(s), [], 'B never shows A\'s option')
    await press(d)
    await sleep(QUIET_MS)
    assert.deepEqual(await bodiesOf(d), [], 'nothing posted for B (its draft is empty)')
    s = await d.state()
    assert.equal(s.deck.front.key, entryKey(B), 'B stays in front')
    assert.deepEqual(pickedLabels(s), [], 'B still shows nothing picked')
    await switchFor(d, A, WORDS.mark)
    s = await until(d, (x) => pickedLabels(x).length === 1)
    assert.deepEqual(pickedLabels(s), [DR.labels[0]], 'A shows Lint picked again')
    assert.deepEqual(await d.setDrafts(), ['', WORDS.mark], 'B\'s empty draft, A\'s draft back (the pick itself is no whole-draft write)')
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [answerBody(A, A.questions[0], [DR.labels[0]])], 'A answered with its own option')
  })
}

deckCase('DECK-DRAFT-ST-02', 'switch and back', 'R3/R1/M2: A with text and two attachments; B\'s tab → A\'s ids removed (not released), setDraft(\'\'), nothing added, the binding on B and A\'s text kept in localStorage; B given text and an image; A\'s tab → B\'s id removed (not released), setDraft(A\'s text), addAttachments(A\'s ids); B again → B\'s draft back; Enter → B answered with only its own draft and image; then A alone in front → R2 loads A\'s kept draft and ids, and Enter answers A with them', async (t) => {
  const [A, B] = [freeCard('A'), freeCard('B')]
  const d = await deckOf(t, [A, B])
  assert.equal(await boundKey(d), entryKey(A), 'R1: the composer bound to the expanded card')
  await compose(d, DR.a, [ID.a1, ID.a2])
  let calls = await switchFor(d, B, '')
  assert.deepEqual({ ...calls, removed: sorted(calls.removed) }, { setDrafts: [''], removed: sorted([ID.a1, ID.a2]), released: [], added: [] }, 'A → B')
  assert.deepEqual(await idsOf(d), [], 'the composer holds no attachment of A')
  assert.equal(await boundKey(d), entryKey(B), 'R1: bound to B')
  assert.equal((await keptTexts(d))[entryKey(A)], DR.a, 'R1: A\'s text kept')
  await compose(d, DR.b, [ID.b1])
  calls = await switchFor(d, A, DR.a)
  assert.deepEqual(calls, { setDrafts: [DR.a], removed: [ID.b1], released: [], added: [[ID.a1, ID.a2]] }, 'B → A')
  assert.deepEqual(await idsOf(d), [ID.a1, ID.a2], 'A\'s attachments back, in order')
  assert.equal(await boundKey(d), entryKey(A))
  assert.equal((await keptTexts(d))[entryKey(B)], DR.b, 'R1: B\'s text kept')
  calls = await switchFor(d, B, DR.b)
  assert.deepEqual(calls.added, [[ID.b1]], 'A → B again: B\'s image back')
  assert.deepEqual(await idsOf(d), [ID.b1])
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(B, B.questions[0], [], DR.b, [DR.att.b1])], 'B answered with its own draft')
  assert.deepEqual((await untilValue(() => d.attachCalls(), (c) => c.released.length > 0)).released, [ID.b1], 'only B\'s sent image released')
  // A alone now: the composer bound to no card after the 200, empty → A's kept draft loaded (R2).
  await assertDraft(d, DR.a, 'A\'s kept text loaded')
  assert.deepEqual(await untilValue(() => idsOf(d), (ids) => ids.length === 2), [ID.a1, ID.a2], 'A\'s kept attachments put back')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(B, B.questions[0], [], DR.b, [DR.att.b1]), answerBody(A, A.questions[0], [], DR.a, [DR.att.a1, DR.att.a2])], 'A answered with its own draft')
})

// ============================================================================ R2 adopt (DT: the composer's text × the card's kept draft)
deckCase('DECK-DRAFT-DT-01', 'composer typed, no kept draft', 'R2 (separate drafts): on a fresh page text and an image typed in DSH\'s composer (the owner\'s chat draft) before the window opens; opened on A (no kept draft) → NOT adopted: the chat image removed (not released), A\'s own empty draft written (setDraft(\'\')), the binding on A; a blank Enter on A posts nothing; the window closed → the chat draft back (setDraft(its text), addAttachments([its image])), nothing posted', async (t) => {
  const [A, B] = [freeCard('A'), freeCard('B')]
  const d = await live.open(t)
  await d.setAttachmentParts(PARTS)
  await d.deliver(deckFrame([A, B]))
  await compose(d, DR.a, [ID.a1])
  const m = await mark(d)
  await d.openDeck()
  await assertDraft(d, '', 'A\'s own (empty) draft, never the chat draft')
  await sleep(QUIET_MS)
  assert.deepEqual(await since(d, m), { setDrafts: [''], removed: [ID.a1], released: [], added: [] }, 'the chat draft saved apart')
  assert.deepEqual(await idsOf(d), [], 'the chat image out of the composer')
  assert.equal(await boundKey(d), entryKey(A))
  await d.enter()
  await sleep(QUIET_MS)
  assert.deepEqual(await bodiesOf(d), [], 'A is never answered with the chat draft')
  const back = await mark(d)
  await closeDeck(d)
  await assertDraft(d, DR.a, 'the chat draft restored on close')
  await sleep(QUIET_MS)
  assert.deepEqual(await since(d, back), { setDrafts: [DR.a], removed: [], released: [], added: [[ID.a1]] }, 'the chat draft back with its image')
  assert.deepEqual(await idsOf(d), [ID.a1])
  assert.deepEqual(await bodiesOf(d), [], 'nothing posted')
})
deckCase('DECK-DRAFT-DT-01', 'composer empty, no kept draft', 'R2: A answered (200), the composer cleared and bound to no card; B in front with no kept draft → it adopts the empty composer: setDraft(\'\') of the answer only, nothing added; text typed then answers B', async (t) => {
  const [A, B] = [freeCard('A'), freeCard('B')]
  const d = await deckOf(t, [A, B])
  await compose(d, DR.a)
  await confirmBy(d, () => d.enter())
  await sleep(QUIET_MS)
  assert.deepEqual(await d.setDrafts(), [''], 'only the answer\'s clear')
  assert.deepEqual((await d.attachCalls()).added.filter((ids) => ids.length), [])
  await compose(d, DR.b)
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(A, A.questions[0], [], DR.a), answerBody(B, B.questions[0], [], DR.b)])
})
deckCase('DECK-DRAFT-DT-01', 'composer empty, kept draft', 'R2: B holds a kept draft (text and an image); A answered (200), the composer cleared and bound to no card; B in front → its kept draft loaded: setDraft(B\'s text), addAttachments([B\'s image]), nothing released; Enter → B answered with them', async (t) => {
  const { d, A, B } = await keptOnB(t)
  await compose(d, DR.a)
  const m = await mark(d)
  await confirmBy(d, () => d.enter())
  await assertDraft(d, DR.bKept, 'B\'s kept text loaded')
  await sleep(QUIET_MS)
  assert.deepEqual(await since(d, m), { setDrafts: ['', DR.bKept], removed: [], released: [], added: [[ID.b1]] }, 'cleared, then B\'s draft loaded')
  assert.deepEqual(await idsOf(d), [ID.b1])
  assert.equal(await boundKey(d), entryKey(B))
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(A, A.questions[0], [], DR.a), answerBody(B, B.questions[0], [], DR.bKept, [DR.att.b1])])
})
deckCase('DECK-DRAFT-DT-01', 'both non-empty', 'R2/R6 (late edits stay unbound): B holds a kept draft (text and an image); A sent and held, the owner types new text meanwhile; on 200 the edited text is not cleared (no setDraft), nothing removed or released, the composer bound to no card; B in front does not take the late text: its kept draft neither loaded nor released, and Enter on B posts nothing; the owner empties the composer → B\'s kept draft loaded (setDraft(its text), addAttachments([its image])); Enter → B answered with its own kept draft', async (t) => {
  const { d, A, B } = await keptOnB(t)
  await compose(d, DR.a)
  await d.reply({ hold: true, status: 200, json: { ok: true } })
  const m = await mark(d)
  await d.enter()
  await untilValue(() => d.posts(), (p) => p.length === 1)
  await d.setDraft(DR.meanwhile)
  await d.release()
  await until(d, (x) => x.deck?.front?.key === entryKey(B))
  await assertUntouched(d, m, 'the late edit stays unbound')
  assert.equal((await d.input()).draft, DR.meanwhile, 'the late text stays visible')
  assert.equal(await frontKey(d), entryKey(B))
  assert.equal(await boundKey(d), null, 'bound to no card')
  assert.equal((await keptTexts(d))[entryKey(B)], DR.bKept, 'B\'s own kept draft is not replaced')
  await d.reply({ status: 200, json: { ok: true } })
  await d.enter()
  await sleep(QUIET_MS)
  assert.deepEqual(await bodiesOf(d), [answerBody(A, A.questions[0], [], DR.a)], 'B is never answered with the late text')
  const emptied = await mark(d)
  await d.setDraft('')
  await assertDraft(d, DR.bKept, 'B\'s kept draft once the owner emptied the composer')
  await sleep(QUIET_MS)
  assert.deepEqual(await since(d, emptied), { setDrafts: [DR.bKept], removed: [], released: [], added: [[ID.b1]] }, 'B\'s own draft loaded')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(A, A.questions[0], [], DR.a), answerBody(B, B.questions[0], [], DR.bKept, [DR.att.b1])])
})

// ============================================================================ R6 a post in flight, R5 picks of an unbound card
deckCase('DECK-DRAFT-ST-03', 'in flight, then 200', 'R6: A sent with text and an image, the route holding the answer; B in front meanwhile → no rebinding: no setDraft, nothing removed, the composer keeps A\'s draft and image; on 200 → setDraft(\'\'), the image removed and released, B adopts the empty composer (nothing more written); text typed answers B', async (t) => {
  const [A, B] = [freeCard('A'), freeCard('B')]
  const d = await deckOf(t, [A, B])
  await compose(d, DR.a, [ID.a1])
  await d.reply({ hold: true, status: 200, json: { ok: true } })
  const m = await mark(d)
  await d.enter()
  await untilValue(() => d.posts(), (p) => p.length === 1)
  await until(d, (x) => x.deck?.front?.key === entryKey(B))
  await assertUntouched(d, m, 'in flight')
  assert.deepEqual(await d.input().then((i) => [i.draft, i.attachmentIds]), [DR.a, [ID.a1]], 'the composer keeps A\'s draft')
  await d.release()
  await untilValue(() => since(d, m), (c) => c.released.length > 0)
  await sleep(QUIET_MS)
  assert.deepEqual(await since(d, m), { setDrafts: [''], removed: [ID.a1], released: [ID.a1], added: [] }, 'accepted')
  await compose(d, DR.b)
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(A, A.questions[0], [], DR.a, [DR.att.a1]), answerBody(B, B.questions[0], [], DR.b)])
})
deckCase('DECK-DRAFT-ST-04', 'in flight, refused', 'R6: B holds a kept draft; A sent with text and an image, held, then refused → A back in front with the refusal, its draft and image still in the composer (no setDraft, nothing removed or released, B\'s draft not loaded); sent again and accepted → then B\'s kept draft loaded', async (t) => {
  const { d, A, B } = await keptOnB(t)
  await compose(d, DR.a, [ID.a1])
  await d.reply({ hold: true, ...DR.refused })
  const m = await mark(d)
  await d.enter()
  await untilValue(() => d.posts(), (p) => p.length === 1)
  await d.release()
  const s = await until(d, (x) => x.deck?.front?.key === entryKey(A) && (x.deck.front.refused ?? []).length > 0)
  assert.equal(s.deck.front.key, entryKey(A), 'A back in front with the refusal')
  await assertUntouched(d, m, 'refused')
  assert.deepEqual(await d.input().then((i) => [i.draft, i.attachmentIds]), [DR.a, [ID.a1]], 'A\'s draft still in the composer')
  await d.reply({ status: 200, json: { ok: true } })
  await confirmBy(d, () => d.enter())
  await assertDraft(d, DR.bKept, 'B\'s kept draft loaded after the 200')
  const body = answerBody(A, A.questions[0], [], DR.a, [DR.att.a1])
  await assertPosts(d, [body, body], 'resent')
})
deckCase('DECK-DRAFT-ST-09', 'pick on an unbound card', 'R5/R6: two single-choice cards; A sent with text, held; B in front, the composer still bound to A → a click on B\'s option writes nothing; on 200 B adopts the empty composer → the same click selects it (v2: the mark inserted) and Enter answers B with it', async (t) => {
  const [A, B] = [choiceCard('A'), choiceCard('B')]
  const d = await deckOf(t, [A, B])
  await compose(d, DR.a)
  await d.reply({ hold: true, status: 200, json: { ok: true } })
  await d.enter()
  await untilValue(() => d.posts(), (p) => p.length === 1)
  await until(d, (x) => x.deck?.front?.key === entryKey(B))
  const m = await mark(d)
  await pick(d, [DR.labels[0]])
  await assertUntouched(d, m, 'a pick on B while bound to A')
  assert.equal((await d.input()).draft, DR.a)
  await d.release()
  await assertDraft(d, '', 'cleared on the 200')
  await pick(d, [DR.labels[0]])
  await assertDraft(d, WORDS.mark, 'the pick selected for B (the mark)')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(A, A.questions[0], [], DR.a), answerBody(B, B.questions[0], [DR.labels[0]])])
})

// ============================================================================ R7 Skip with text asks first, then discards the draft
for (const [row, kept] of [['B without a kept draft', false], ['B with a kept draft', true]]) {
  deckCase('DECK-DRAFT-ST-05', row, 'R7 (confirmed decision): text and an image on A; Skip on A → only the "click again to skip" tooltip: nothing posted, no composer call, A still in front; Skip again while it shows → {id, selected: []} posted; once taken A\'s draft is discarded (setDraft(\'\'), its image removed then released, nothing kept under A), then B\'s own draft (' + (kept ? 'its kept text loaded and its image added' : 'nothing more written') + '); Enter on B never answers it with A\'s text', async (t) => {
    const { d, A, B } = kept ? await keptOnB(t) : await twoCards(t)
    await compose(d, DR.a, [ID.a1])
    const m = await mark(d)
    await d.clickOn(HOOK.skip)
    const tip = await until(d, (x) => x.tooltips.length > 0)
    assert.deepEqual(tip.tooltips.map((x) => x.text), [WORDS.skipTooltip], 'the skip confirmation tooltip')
    assert.equal(tip.deck.front.key, entryKey(A), 'A still in front')
    assert.deepEqual(await bodiesOf(d), [], 'the first click posts nothing')
    assert.deepEqual(await since(d, m), { setDrafts: [], removed: [], released: [], added: [] }, 'the first click touches no draft')
    await confirmBy(d, () => d.clickOn(HOOK.skip))
    await assertPosts(d, [answerBody(A, A.questions[0], [])], 'the confirmed skip')
    const want = kept ? DR.bKept : ''
    await assertDraft(d, want, 'B\'s own draft in the composer')
    await untilValue(() => since(d, m), (c) => c.released.length > 0)
    await sleep(QUIET_MS)
    assert.deepEqual(await since(d, m), { setDrafts: kept ? ['', want] : [''], removed: [ID.a1], released: [ID.a1], added: kept ? [[ID.b1]] : [] }, 'A\'s draft discarded, then B\'s own')
    assert.deepEqual(await idsOf(d), kept ? [ID.b1] : [])
    assert.equal(Object.hasOwn(await keptTexts(d), entryKey(A)), false, 'nothing kept under A')
    await d.enter()
    await sleep(QUIET_MS)
    const bodies = await bodiesOf(d)
    assert.ok(!bodies.some((b) => b.cards?.[0]?.cardId === B.cardId && b.cards[0].answers[0].custom === DR.a), 'B answered with A\'s text: ' + show(bodies))
    if (!kept) assert.equal(bodies.length, 1, 'the blank Enter on B posted nothing')
  })
}

/** A held confirmed Skip settles: [row, the route's answer, whether core took it]. */
const HELD_SKIP = Object.freeze([
  ['taken', Object.freeze({ status: 200, json: Object.freeze({ ok: true }) }), true],
  ['refused', DR.refused, false],
])
for (const [row, reply, taken] of HELD_SKIP) {
  deckCase('DECK-DRAFT-ST-16', row, 'R7 (the skip discards only on acceptance): text and an image on A, B behind; Skip confirmed (two clicks) with the route holding the skip → while it is pending A\'s text and image stay in the composer: no setDraft, nothing removed or released; ' + (taken ? 'taken → only then setDraft(\'\'), the image removed then released, nothing kept under A' : 'refused → A back in front with the refusal, its text and image still in the composer: nothing cleared, removed or released'), async (t) => {
    const { d, A } = await twoCards(t)
    await compose(d, DR.a, [ID.a1])
    await d.reply({ hold: true, ...reply })
    const m = await mark(d)
    await skipWithText(d)
    await untilValue(() => d.posts(), (p) => p.length === 1)
    await assertUntouched(d, m, 'the confirmed skip pending')
    assert.deepEqual(await d.input().then((i) => [i.draft, i.attachmentIds]), [DR.a, [ID.a1]], 'the text and image intact while the skip is pending')
    await d.release()
    if (taken) {
      await untilValue(() => since(d, m), (c) => c.released.length > 0)
      await sleep(QUIET_MS)
      assert.deepEqual(await since(d, m), { setDrafts: [''], removed: [ID.a1], released: [ID.a1], added: [] }, 'discarded only once taken')
      assert.deepEqual(await d.input().then((i) => [i.draft, i.attachmentIds]), ['', []])
      assert.equal(Object.hasOwn(await keptTexts(d), entryKey(A)), false, 'nothing kept under A')
    } else {
      const s = await until(d, (x) => x.deck?.front?.key === entryKey(A) && (x.deck.front.refused ?? []).length > 0)
      assert.equal(s.deck?.front?.key, entryKey(A), 'A back in front with the refusal')
      await assertUntouched(d, m, 'the skip refused')
      assert.deepEqual(await d.input().then((i) => [i.draft, i.attachmentIds]), [DR.a, [ID.a1]], 'the text and image intact after the refusal')
    }
    await assertPosts(d, [answerBody(A, A.questions[0], [])], 'the one skip')
  })
}

// ============================================================================ R8 close and reopen
deckCase('DECK-DRAFT-ST-06', 'close and reopen', 'R8 (confirmed decision: closing restores the chat draft): text and an image on A; the window closed (a click outside) → A\'s draft saved under A (its image removed, not released) and the owner\'s empty chat draft back (setDraft(\'\')); Enter while closed is DSH\'s own (nothing posted); the owner types chat text; reopened on A → the chat text saved apart, A\'s draft back (setDraft(A\'s text), addAttachments([its image])); closed again → the chat text back, A\'s image out (not released); reopened → Enter answers A with its own text and image', async (t) => {
  const [A, B] = [freeCard('A'), freeCard('B')]
  const d = await deckOf(t, [A, B])
  await compose(d, DR.a, [ID.a1])
  let m = await mark(d)
  await closeDeck(d)
  await assertDraft(d, '', 'the owner\'s (empty) chat draft back on close')
  await sleep(QUIET_MS)
  assert.deepEqual(await since(d, m), { setDrafts: [''], removed: [ID.a1], released: [], added: [] }, 'closed')
  assert.equal((await keptTexts(d))[entryKey(A)], DR.a, 'A\'s text kept under A')
  await d.enter()
  assert.equal(await dshSaw(d, 'key'), 1, 'DSH\'s own Enter while closed')
  assert.deepEqual(await bodiesOf(d), [], 'nothing posted while closed')
  const chat = 'FBTEST chat typed while closed'
  await d.setDraft(chat)
  m = await mark(d)
  await d.openDeck()
  assert.equal(await frontKey(d), entryKey(A), 'reopened on A')
  await assertDraft(d, DR.a, 'A\'s draft back, never the chat text')
  await sleep(QUIET_MS)
  assert.deepEqual(await since(d, m), { setDrafts: [DR.a], removed: [], released: [], added: [[ID.a1]] }, 'reopened')
  m = await mark(d)
  await closeDeck(d)
  await assertDraft(d, chat, 'the chat text back on close')
  await sleep(QUIET_MS)
  assert.deepEqual(await since(d, m), { setDrafts: [chat], removed: [ID.a1], released: [], added: [] }, 'closed again')
  await d.openDeck()
  await assertDraft(d, DR.a, 'A\'s draft back again')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(A, A.questions[0], [], DR.a, [DR.att.a1])])
})

/** NEW-3 (the fix owner's review, 2026-12-14): when DSH's Send is clicked after the closing click (ms), and the bound under which that click still falls inside the closing. */
const CLOSING_SEND = Object.freeze({ atMs: 120, withinMs: 300 })
deckCase('DECK-DRAFT-ST-17', 'native Send while closing', 'R8 / NEW-3: text on A; the window closed by a click outside and DSH\'s Send button clicked ' + CLOSING_SEND.atMs + 'ms into the closing → DSH\'s own Send handler sees the click (a chat send), no question answer is posted, the window does not reopen and stays closed', async (t) => {
  const { d } = await twoCards(t)
  await d.setDraft(DR.a)
  const p = await outsideSpot(d)
  const start = Date.now()
  await d.click(p.x, p.y)
  await sleep(Math.max(0, CLOSING_SEND.atMs - (Date.now() - start)))
  const at = Date.now() - start
  await d.clickSend()
  assert.ok(at < CLOSING_SEND.withinMs, 'precondition: Send clicked during the closing (' + at + 'ms after the closing click)')
  const s = await until(d, (x) => x.deck === null)
  assert.equal(s.deck, null, 'the window closed')
  await sleep(QUIET_MS)
  assert.equal(await dshSaw(d, 'click'), 1, 'DSH\'s own Send handler saw the click')
  assert.deepEqual(await bodiesOf(d), [], 'no question answer posted')
  assert.equal((await d.state()).deck, null, 'the window stays closed')
})

// ============================================================================ R9 a contributed row in front
deckCase('DECK-DRAFT-ST-07', 'a row in front', 'R9 (confirmed decision: a contributed row holds the chat draft): two cards and a contributed row; text typed on A; walking to the row → the composer holds the owner\'s (empty) chat draft, never A\'s text; text typed with the row in front → no deck write; Enter is DSH\'s own (nothing posted); the last expanded card brought back → its own draft (A\'s text on A, empty otherwise), never the row\'s text; the window closed → the text typed at the row is the chat draft; nothing ever posted', async (t) => {
  const [A, B] = [freeCard('A'), freeCard('B')]
  const d = await deckOf(t, [A, B], { rows: [contributedRow('fbtest-dr-row', 'FBTEST-DR row')], rowSlot: true, width: 760 })
  await compose(d, DR.a)
  let s = await d.state()
  let last = s.deck.front.key
  for (let i = 0; i < 4 && !s.deck.front.rows.length; i++) { last = s.deck.front.key; s = await stepNext(d) }
  assert.equal(s.deck.front.rows.length, 1, 'precondition: the row in front: ' + show(s.deck.front))
  await assertDraft(d, '', 'the owner\'s (empty) chat draft with the row in front')
  await sleep(QUIET_MS)
  const m = await mark(d)
  await d.setDraft(DR.b)
  await d.enter()
  assert.equal(await dshSaw(d, 'key'), 1, 'DSH\'s own Enter with the row in front')
  await assertUntouched(d, m, 'the row in front')
  assert.deepEqual(await bodiesOf(d), [])
  assert.equal((await d.input()).draft, DR.b)
  await switchTo(d, last)
  const own = last === entryKey(A) ? DR.a : ''
  await assertDraft(d, own, 'the last expanded card ' + last + ' shows its own draft, not the row\'s text')
  await closeDeck(d)
  await assertDraft(d, DR.b, 'the text typed at the row is the owner\'s chat draft')
  assert.deepEqual(await bodiesOf(d), [], 'nothing posted')
})

// ============================================================================ R10 DSH's phase gates the rebinding (DT)
const PHASES = Object.freeze([
  [DECK_LIVE.phase.claimed, false],
  [DECK_LIVE.phase.adjudicating, true],
  [DECK_LIVE.phase.submitting, true],
  [DECK_LIVE.phase.sending, true],
])
for (const [phase, gated] of PHASES) {
  deckCase('DECK-DRAFT-DT-02', 'phase ' + phase, 'R10: text and an image on A, DSH\'s phase "' + phase + '", B\'s tab clicked → ' + (gated ? 'no rebinding (no setDraft, nothing removed, A\'s draft stays in the composer) until DSH is plain again, then' : 'at once') + ' B\'s draft (setDraft(\'\')), A\'s image removed; a blank Enter on B posts nothing; back on A its draft returns', async (t) => {
    const [A, B] = [freeCard('A'), freeCard('B')]
    const d = await deckOf(t, [A, B])
    await compose(d, DR.a, [ID.a1])
    await d.setPhase(phase)
    const m = await mark(d)
    await clickBackTab(d, entryKey(B))
    if (gated) {
      await assertUntouched(d, m, phase)
      assert.deepEqual(await d.input().then((i) => [i.draft, i.attachmentIds]), [DR.a, [ID.a1]], 'A\'s draft stays while ' + phase)
      await d.setPhase(DECK_LIVE.phase.plain)
    }
    await assertDraft(d, '', 'B\'s draft once editable')
    await sleep(QUIET_MS)
    assert.deepEqual(await since(d, m), { setDrafts: [''], removed: [ID.a1], released: [], added: [] })
    if (!gated) await d.setPhase(DECK_LIVE.phase.plain)
    await d.enter()
    await sleep(QUIET_MS)
    assert.deepEqual(await bodiesOf(d), [], 'B is never answered with A\'s draft')
    await switchFor(d, A, DR.a)
    assert.deepEqual(await idsOf(d), [ID.a1])
  })
}

// ============================================================================ R11 the bound card gone (DT: how it went × a kept draft on B)
const GONE = Object.freeze([
  ['withdrawn (absent from the frame)', (A, B) => deckFrame([B])],
  ['answered elsewhere (state answered)', (A, B) => deckFrame([{ ...A, state: 'answered' }, B])],
])
for (const [row, frameOf] of GONE) {
  for (const kept of [false, true]) {
    deckCase('DECK-DRAFT-DT-03', row + (kept ? ', B kept' : ', B none'), 'R11/H1: text and an image on A (bound); A ' + row + ' and B in front → A\'s whole draft lost at once (its image removed then released, its text never kept or carried over): ' + (kept ? 'B\'s own kept draft written in its place (setDraft(its text) only, addAttachments([its image]))' : 'setDraft(\'\'), nothing more written') + '; B is never answered with A\'s text', async (t) => {
      const { d, A, B } = kept ? await keptOnB(t) : await twoCards(t)
      await compose(d, DR.a, [ID.a1])
      const m = await mark(d)
      await d.deliver(frameOf(A, B))
      await until(d, (s) => s.deck?.front?.key === entryKey(B))
      const want = kept ? DR.bKept : ''
      await assertDraft(d, want, 'B\'s draft loaded')
      await untilValue(() => since(d, m), (c) => c.released.length > 0)
      await sleep(QUIET_MS)
      assert.deepEqual(await since(d, m), { setDrafts: [want], removed: [ID.a1], released: [ID.a1], added: kept ? [[ID.b1]] : [] }, row)
      assert.deepEqual(await idsOf(d), kept ? [ID.b1] : [])
      await d.enter()
      await sleep(QUIET_MS)
      const bodies = await bodiesOf(d)
      assert.deepEqual(bodies, kept ? [answerBody(B, B.questions[0], [], DR.bKept, [DR.att.b1])] : [], 'B answered only with its own draft')
    })
  }
}
// ============================================================================ H1 retiring a gone card's binding (DT)
/** The non-editable DSH phases (R10 / H1: no clearing while DSH holds the draft). */
const HELD_PHASES = Object.freeze([DECK_LIVE.phase.adjudicating, DECK_LIVE.phase.submitting, DECK_LIVE.phase.sending])
/** What a retirement that clears A's draft records: setDraft('') once, A's image removed and released. */
const CLEARED_A = Object.freeze({ setDrafts: Object.freeze(['']), removed: Object.freeze([ID.a1]), released: Object.freeze([ID.a1]), added: Object.freeze([]) })
const NOTHING = Object.freeze({ setDrafts: Object.freeze([]), removed: Object.freeze([]), released: Object.freeze([]), added: Object.freeze([]) })
/** A's draft kept under A (the window closed: the chat draft in the composer) dropped: only its image released. */
const RELEASED_A = Object.freeze({ setDrafts: Object.freeze([]), removed: Object.freeze([]), released: Object.freeze([ID.a1]), added: Object.freeze([]) })
/** What A's withdrawal does: [the composer calls, the composer after it given the draft shown before, the words]. */
const RETIRED = Object.freeze({
  cleared: Object.freeze([CLEARED_A, () => ['', []], 'retired at once: setDraft(\'\') once, A\'s image removed then released, no expansion awaited']),
  held: Object.freeze([NOTHING, (draft) => [draft, [ID.a1]], 'nothing cleared, removed or released (A\'s text and image stay in the composer)']),
  closed: Object.freeze([RELEASED_A, (draft) => [draft, []], 'A\'s draft (saved under A at the close) dropped: only its image released, no setDraft; the owner\'s chat draft in the composer untouched']),
})
/**
 * H1 decision table: A bound (text and an image, B behind it with no kept draft), then 'prepare', then A withdrawn by a
 * live frame; 'outcome' names a RETIRED row. Closing the window (R8) saves A's draft under A and restores the owner's chat
 * draft, so text typed while closed is chat text, never A's, whatever it spells.
 */
const RETIRE = Object.freeze([
  ['phase claimed (editable)', async (d) => d.setPhase(DECK_LIVE.phase.claimed), RETIRED.cleared],
  ...HELD_PHASES.map((phase) => ['phase ' + phase + ' (not editable)', async (d) => d.setPhase(phase), RETIRED.held]),
  ['window closed, chat draft unchanged', async (d) => { await closeDeck(d) }, RETIRED.closed],
  ['window closed, chat text typed', async (d) => { await closeDeck(d); await d.setDraft(DR.meanwhile) }, RETIRED.closed],
  ['window closed, A\'s text typed as chat text', async (d) => { await closeDeck(d); await d.setDraft(DR.a) }, RETIRED.closed],
])
for (const [row, prepare, [calls, composerAfter, words]] of RETIRE) {
  deckCase('DECK-DRAFT-DT-04', row, 'H1: text and an image on A (bound), B behind with no kept draft; ' + row + '; A withdrawn by a live frame → ' + words, async (t) => {
    const { d, B } = await twoCards(t)
    await compose(d, DR.a, [ID.a1])
    await prepare(d)
    const draft = (await d.input()).draft
    const m = await mark(d)
    await d.deliver(deckFrame([B]))
    if (calls.released.length) await untilValue(() => since(d, m), (c) => c.released.length > 0)
    await sleep(QUIET_MS)
    assert.deepEqual(await since(d, m), calls, row)
    assert.deepEqual(await d.input().then((i) => [i.draft, i.attachmentIds]), composerAfter(draft), 'the composer after the retirement')
  })
}
deckCase('DECK-DRAFT-ST-10', 'chat typed while closed, not adopted', 'H1/R2/R8 (separate drafts): text and an image on A (bound); the window closed (A\'s draft saved under A, the empty chat draft back) and chat text typed; A withdrawn → only A\'s kept image released, the chat text untouched; reopened on B → the chat text saved apart and B\'s own empty draft written (setDraft(\'\')), nothing added; a blank Enter on B posts nothing; closed again → the chat text back', async (t) => {
  const { d, B } = await twoCards(t)
  await compose(d, DR.a, [ID.a1])
  await closeDeck(d)
  await assertDraft(d, '', 'the chat draft back on close')
  await d.setDraft(DR.meanwhile)
  let m = await mark(d)
  await d.deliver(deckFrame([B]))
  await untilValue(() => since(d, m), (c) => c.released.length > 0)
  await sleep(QUIET_MS)
  assert.deepEqual(await since(d, m), RELEASED_A, 'A\'s kept draft dropped')
  assert.equal((await d.input()).draft, DR.meanwhile, 'the chat text untouched')
  m = await mark(d)
  await d.openDeck()
  assert.equal(await frontKey(d), entryKey(B), 'reopened on B')
  await assertDraft(d, '', 'B\'s own (empty) draft, never the chat text')
  await sleep(QUIET_MS)
  assert.deepEqual(await since(d, m), { setDrafts: [''], removed: [], released: [], added: [] }, 'the chat text saved apart')
  assert.equal(await boundKey(d), entryKey(B), 'bound to B')
  await d.enter()
  await sleep(QUIET_MS)
  assert.deepEqual(await bodiesOf(d), [], 'B is never answered with the chat text')
  await closeDeck(d)
  await assertDraft(d, DR.meanwhile, 'the chat text back')
})
/** H1 with A's own answer post in flight when A is withdrawn: the route's answer × whether the owner edited meanwhile. */
const IN_FLIGHT_GONE = Object.freeze([
  ['taken', Object.freeze({ status: 200, json: Object.freeze({ ok: true }) }), false, CLEARED_A],
  ['refused', DR.refused, false, CLEARED_A],
  // A withdrawn card whose refused post was edited meanwhile keeps the late edit visible and unbound (the owner's
  // decision, 2026-12-14): only the sent image a1 leaves, never the text typed after the send.
  ['refused, edited meanwhile', DR.refused, true, Object.freeze({ ...NOTHING, removed: Object.freeze([ID.a1]), released: Object.freeze([ID.a1]) })],
])
for (const [row, answer, edited, want] of IN_FLIGHT_GONE) {
  deckCase('DECK-DRAFT-ST-11', row, 'H1: text and an image on A; A sent, the route holding the answer; A withdrawn by a live frame meanwhile → nothing touched while the post is in flight' + (edited ? '; the owner types other text' : '') + '; the post ' + row.split(',')[0] + ' → ' + (edited ? 'no setDraft: the typed text stays visible and unbound; only the sent image removed and released once' : 'setDraft(\'\') once, the image removed and released once'), async (t) => {
    const { d, A, B } = await twoCards(t)
    await compose(d, DR.a, [ID.a1])
    await d.reply({ hold: true, ...answer })
    const m = await mark(d)
    await d.enter()
    await untilValue(() => d.posts(), (p) => p.length === 1)
    await d.deliver(deckFrame([B]))
    await assertUntouched(d, m, 'in flight')
    if (edited) await d.setDraft(DR.meanwhile)
    await d.release()
    if (want !== NOTHING) await untilValue(() => since(d, m), (c) => c.released.length > 0)
    await sleep(QUIET_MS)
    assert.deepEqual(await since(d, m), want, row)
    await assertPosts(d, [answerBody(A, A.questions[0], [], DR.a, [DR.att.a1])], 'A\'s one post')
    if (edited) assert.deepEqual(await d.input().then((i) => [i.draft, i.attachmentIds]), [DR.meanwhile, []], 'the typed text stays, the sent image gone')
  })
}

// ============================================================================ M2 the stored binding
deckCase('DECK-DRAFT-ST-12', 'stored binding', 'M2/H3: two single-choice cards; opened on A → localStorage "fishball-asks:drafts.<manager>" holds {draftKey: A, drafts: {}, home: null}; Lint picked on A and an image attached; B\'s tab → {draftKey: B, drafts: {A: {text: the mark (v2), references: [], command: null, picks: [0]}}, home: null} and no attachment id stored; nothing in the old sessionStorage keys; the open state still in sessionStorage', async (t) => {
  const { d, A, B } = await twoCards(t, choiceCard)
  // home: the owner's chat draft saved apart while a card is expanded (R2/R8); null while it is empty.
  assert.deepEqual(await bindingOf(d), { draftKey: entryKey(A), drafts: {}, home: null }, 'bound to A, nothing kept')
  await pick(d, [DR.labels[0]])
  await assertDraft(d, WORDS.mark, 'the pick selected (the mark)')
  await d.setAttachments([ID.a1])
  await switchFor(d, B, '')
  assert.deepEqual(await bindingOf(d), { draftKey: entryKey(B), drafts: { [entryKey(A)]: keptDraft(WORDS.mark, { picks: [0] }) }, home: null }, 'A\'s draft kept with its pick')
  assert.equal((await d.local(STORE.drafts(MANAGER))).includes(ID.a1), false, 'no attachment id stored')
  for (const key of RETIRED_STORE) assert.equal(await d.stored(key), null, 'nothing in sessionStorage ' + key)
  assert.equal(await d.stored(STORE.open), '1', 'the open state stays in sessionStorage')
})
deckCase('DECK-DRAFT-ST-13', 'key removed', 'M2: one card A, text typed, Enter answers it (200) → setDraft(\'\'), nothing bound and nothing kept → the localStorage key is removed', async (t) => {
  const A = freeCard('A')
  const d = await deckOf(t, [A])
  await compose(d, DR.a)
  assert.equal(await boundKey(d), entryKey(A), 'precondition: bound to A')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(A, A.questions[0], [], DR.a)])
  assert.equal(await untilValue(() => d.local(STORE.drafts(MANAGER)), (raw) => raw === null), null, 'the key removed')
})
/** A page source that stores 'raw' under 'key' in localStorage before fishball-ui's entry loads. */
const seedSource = (key, raw) => '() => localStorage.setItem(' + JSON.stringify(key) + ', ' + JSON.stringify(raw) + ')'
const SEEDED = 'FBTEST seeded kept text'
/** M2 EP of stored data (A's kept draft seeded before load) → whether A's kept text is loaded when A is expanded. */
const STORED_DATA = Object.freeze([
  ['well-formed', (A) => [MANAGER, JSON.stringify({ draftKey: null, drafts: { [entryKey(A)]: keptDraft(SEEDED) } })], true],
  ['draftKey malformed (a number)', (A) => [MANAGER, JSON.stringify({ draftKey: 42, drafts: { [entryKey(A)]: keptDraft(SEEDED) } })], true],
  ['not JSON', () => [MANAGER, '{"draftKey": nul'], false],
  ['a JSON array', () => [MANAGER, '[]'], false],
  ['drafts malformed (a string)', () => [MANAGER, JSON.stringify({ draftKey: null, drafts: 'FBTEST' })], false],
  ['another manager session\'s key', (A) => [OTHER, JSON.stringify({ draftKey: null, drafts: { [entryKey(A)]: keptDraft(SEEDED) } })], false],
])
for (const [row, seed, loaded] of STORED_DATA) {
  deckCase('DECK-DRAFT-EP-01', row, 'M2: localStorage seeded before the page loads (' + row + '); the deck opened on A with an empty composer → ' + (loaded ? 'A\'s kept text loaded (setDraft) and Enter answers A with it' : 'nothing kept: no setDraft, the composer stays empty'), async (t) => {
    const A = freeCard('A')
    const [session, raw] = seed(A)
    const d = await opened(t, deckFrame([A, freeCard('B')]), { beforeLoad: seedSource(STORE.drafts(session), raw) })
    assert.equal(await frontKey(d), entryKey(A), 'precondition: A in front')
    if (!loaded) {
      await sleep(QUIET_MS)
      assert.deepEqual(await d.setDrafts(), [], 'nothing written')
      assert.equal((await d.input()).draft, '')
      return
    }
    await assertDraft(d, SEEDED, 'A\'s kept text loaded')
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [answerBody(A, A.questions[0], [], SEEDED)])
  })
}
const CHAT = 'FBTEST the owner\'s chat draft'
deckCase('DECK-DRAFT-ST-14', 'another manager session', 'M2 (DESIGN, the owner\'s decision 2026-12-14: a conversation that lost the manager restores the owner\'s chat draft): manager M: chat text typed before the window opens; text and an image on A, B\'s tab (A\'s image kept with A); another conversation\'s binding stored (C kept); the manager becomes that session (its frame, the page switched to it) → A\'s kept image released; C expanded → its stored kept text loaded; M\'s conversation shown again → its composer holds the chat text (no question draft) and M\'s stored card binding is gone', async (t) => {
  const [A, B] = [freeCard('A'), freeCard('B')]
  const d = await live.open(t)
  await d.setAttachmentParts(PARTS)
  await d.deliver(deckFrame([A, B]))
  await d.setDraft(CHAT)
  await d.openDeck()
  await assertDraft(d, '', 'A\'s own draft, the chat text saved apart')
  await compose(d, DR.a, [ID.a1])
  await switchFor(d, B, '')
  const C = qCard([free('q', 'FBTEST-DR C?')], { sessionId: OTHER })
  await d.run('localStorage.setItem(' + JSON.stringify(STORE.drafts(OTHER)) + ', ' + JSON.stringify(JSON.stringify({ draftKey: null, drafts: { [entryKey(C)]: keptDraft(SEEDED) } })) + '), true')
  const m = await mark(d)
  await d.deliver(deckFrame([C], undefined, OTHER))
  await d.switchSession(OTHER)
  assert.deepEqual((await untilValue(() => since(d, m), (c) => c.released.length > 0)).released, [ID.a1], 'A\'s kept image released')
  if (!(await d.state()).deck) await d.openDeck()
  assert.equal(await frontKey(d), entryKey(C), 'C in front')
  await assertDraft(d, SEEDED, 'C\'s stored kept text loaded')
  await d.showSession(MANAGER, true)
  assert.equal(await untilValue(async () => (await d.input(MANAGER)).draft, (draft) => draft === CHAT), CHAT, 'M\'s composer holds the owner\'s chat text again')
  assert.deepEqual((await d.input(MANAGER)).attachmentIds, [], 'no question attachment left in M\'s composer')
  assert.equal(await untilValue(() => d.local(STORE.drafts(MANAGER)), (raw) => raw === null), null, 'M\'s stored card binding gone')
})

// ============================================================================ M1 structured content (DT: chips × command)
const CHIPPED = 'FBTEST see @notes now'
const COMMAND = Object.freeze({ token: '/goal ', text: '/goal FBTEST see @notes now' })
const CHIP_TEXT = '@notes'
/** A reference chip (DSH's DraftReference) over CHIP_TEXT in 'text'. */
const chipIn = (text) => ({ source: 'fbtest', ref: 'fbtest-ref-notes', offset: text.indexOf(CHIP_TEXT), length: CHIP_TEXT.length, label: 'notes', clipboardText: CHIP_TEXT, appearance: 'file' })
const STRUCTURE = Object.freeze([
  ['no chips', DR.a, false, false],
  ['a reference chip', CHIPPED, true, false],
  ['a command chip', COMMAND.text, false, true],
  ['both chips', COMMAND.text, true, true],
])
for (const [row, text, chips, command] of STRUCTURE) {
  deckCase('DECK-DRAFT-DT-05', row, 'M1: A\'s draft with ' + row + '; B\'s tab → A\'s kept draft stores {text, references: [the chips minus occurrenceId], command: ' + (command ? 'the token' : 'null') + ', picks: null}; back on A → setDraft(' + (chips || command ? 'the semantic document {text, references' + (command ? ', command: {token}' : '') + '}' : 'the plain string') + ') and the composer shows the chips again', async (t) => {
    const { d, A, B } = await twoCards(t)
    const references = chips ? [chipIn(text)] : []
    await d.setDraft(text)
    if (chips) await d.setOccurrences(references)
    if (command) { await d.setPhase(DECK_LIVE.phase.claimed); await d.setClaim(COMMAND.token) }
    await switchFor(d, B, '')
    assert.deepEqual((await bindingOf(d)).drafts[entryKey(A)], keptDraft(text, { references, command: command ? COMMAND.token : null }), 'A\'s kept draft')
    const m = await mark(d)
    await switchFor(d, A, text)
    const doc = chips || command ? { text, references, ...(command ? { command: { token: COMMAND.token } } : {}) } : text
    assert.deepEqual((await since(d, m)).setDrafts, [doc], 'A\'s draft written back')
    const input = await d.input()
    assert.deepEqual(input.occurrences.map(({ occurrenceId: _id, ...rest }) => rest), references, 'the reference chips back')
    assert.equal(input.claim?.token ?? null, command ? COMMAND.token : null, 'the command chip back')
  })
}

// ============================================================================ M1 undo isolation (ST over the composer's states)
/** Assert each gesture of 'list' is stopped (never reaches the editor; a keydown default-prevented) or passes through. */
async function assertGestures(d, list, stopped, note) {
  for (const [name, type, init] of list) {
    const got = await gestureOn(d, type, init)
    assert.equal(got.reached, !stopped, note + ': ' + name + (stopped ? ' stopped' : ' passes through') + ': ' + show(got))
    if (type === 'keydown') assert.equal(got.prevented, stopped, note + ': ' + name + ' default-prevented')
  }
}
deckCase('DECK-DRAFT-ST-15', 'undo isolation', 'M1 (ST): opened on A (an ownership change with nothing to write: NEW-1, every ownership change fences history) → undo and redo held, a plain "z" passes; B given a kept text, back on A (the deck wrote \'\') → undo stopped; B\'s tab (the deck wrote its kept text) → undo and redo stopped; the owner types → both pass; the owner\'s text back to exactly the written one (another revision) → undo stopped, redo passes; Enter answers B (200, setDraft(\'\')) → undo stopped while still empty; the owner types → undo passes; a plain "z" always passes', async (t) => {
  const { d, A, B } = await twoCards(t)
  await assertGestures(d, [...UNDO, ...REDO], true, 'opened on A: the initial empty ownership fences history without a write')
  await assertGestures(d, PLAIN_KEY, false, 'opened on A')
  assert.deepEqual(await d.setDrafts(), [], 'precondition: nothing written by the deck')
  await switchFor(d, B, '')
  await compose(d, DR.bKept)
  await switchFor(d, A, '')
  await assertGestures(d, UNDO, true, 'the deck wrote A\'s empty draft')
  await switchFor(d, B, DR.bKept)
  await assertGestures(d, [...UNDO, ...REDO], true, 'the deck wrote B\'s kept text')
  await assertGestures(d, PLAIN_KEY, false, 'the deck wrote B\'s kept text')
  await d.setDraft(DR.bKept + ' more')
  await assertGestures(d, [...UNDO, ...REDO], false, 'the owner typed')
  await d.setDraft(DR.bKept)
  await assertGestures(d, UNDO, true, 'the written text again')
  await assertGestures(d, REDO, false, 'the written text again, another revision')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(B, B.questions[0], [], DR.bKept)])
  await assertDraft(d, '', 'cleared by the taken answer')
  await assertGestures(d, UNDO, true, 'empty after the taken answer')
  await d.setDraft(DR.meanwhile)
  await assertGestures(d, UNDO, false, 'the owner typed after the answer')
})

// ============================================================================ R1 / M2 the stored binding across a reload
deckCase('DECK-DRAFT-ST-08', 'reload', 'R1/M2: text and an image on A; B\'s tab → localStorage holds the binding on B and A\'s text (no attachment id); the page reloads → A brought to the front: its kept text comes back (setDraft), its image does not (no addAttachments of it); Enter answers A with the text and no attachments', async (t) => {
  const [A, B] = [freeCard('A'), freeCard('B')]
  const d = await deckOf(t, [A, B])
  await compose(d, DR.a, [ID.a1])
  await switchFor(d, B, '')
  assert.equal(await boundKey(d), entryKey(B))
  assert.deepEqual(await keptTexts(d), { [entryKey(A)]: DR.a }, 'only A\'s text kept (B is the composer\'s)')
  assert.equal((await d.local(STORE.drafts(MANAGER))).includes(ID.a1), false, 'M2: no attachment id stored')
  await d.reload()
  await d.deliver(deckFrame([A, B]))
  if (!(await d.state()).deck) await d.openDeck()
  await d.setAttachmentParts(PARTS)
  if ((await frontKey(d)) !== entryKey(A)) await switchTo(d, entryKey(A))
  await assertDraft(d, DR.a, 'A\'s kept text back after the reload')
  assert.ok(!(await d.attachCalls()).added.some((ids) => ids.includes(ID.a1)), 'attachments do not survive a reload')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(A, A.questions[0], [], DR.a)])
})


// ============================================================================ N-H1 a taken answer's clean-up belongs to the posting conversation
/**
 * N-H1 (the lead's audit, 2026-12-12): A's answer (text and image a1) posted, the route holding it; the owner leaves the
 * manager's conversation and the answer settles while away. The clean-up of a taken answer (setDraft(''), the sent image
 * removed then released) belongs to the manager's conversation and its sent draft: another conversation's composer is
 * never touched; back in the manager's conversation it runs before any rebinding; a refused answer leaves A's draft as it
 * is. DSH keeps the manager's draft while away (the harness: one input per conversation).
 */
const ELSEWHERE = Object.freeze({ text: 'FBTEST another conversation\'s draft', id: 'fbtest-dr-other-1' })
/** How the owner is away while A's answer settles: [row, dock] (dock: the deck's dock entry stays mounted, now for the other conversation). */
const AWAY = Object.freeze([
  ['the dock unmounted, another conversation shown', false],
  ['another conversation shown in the same dock', true],
])
const TAKEN = Object.freeze({ status: 200, json: Object.freeze({ ok: true }) })
/** One logged composer call ({session, op, arg}; the conversation service's release has session null). */
const call = (session, op, arg) => Object.freeze({ session, op, arg })
const CLEAR_TEXT = call(MANAGER, 'setDraft', '')
const REMOVE_A1 = call(MANAGER, 'removeAttachment', ID.a1)
const RELEASE_A1 = call(null, 'release', ID.a1)
/** A taken answer's clean-up when the composer still shows exactly A's sent text: the text cleared, a1 removed then released. */
const CLEAN_A1 = Object.freeze([CLEAR_TEXT, REMOVE_A1, RELEASE_A1])
/** Binding B afterwards: its kept draft loaded (text, then its image) or nothing written (the empty composer adopted). */
const bindB = (kept) => (kept ? [call(MANAGER, 'setDraft', DR.bKept), call(MANAGER, 'addAttachments', [ID.b1])] : [])
const callKey = (c) => show([c.session, c.op, c.arg])
/** Whether a call touches the other conversation's composer or its attachment. */
const touchesElsewhere = (c) => c.session === OTHER || show(c.arg).includes(ELSEWHERE.id)
/** The calls logged after index 'from' (an empty addAttachments list writes nothing and is left out). */
const callsSince = async (d, from) => (await d.calls()).slice(from).filter((c) => !(c.op === 'addAttachments' && c.arg.length === 0))
/** The composer of 'session' (the shown one by default): [draft, attachment ids]. */
const contentOf = async (d, session) => d.input(session).then((i) => [i.draft, i.attachmentIds])
/**
 * Wait for, then assert, exactly the calls 'clean' and 'bind' after index 'from' (no other conversation touched): every
 * clean-up call before the first binding call, and an attachment removed before it is released.
 */
async function assertCleanThenBind(d, from, clean, bind, note) {
  await untilValue(() => callsSince(d, from), (list) => list.length >= clean.length + bind.length)
  await sleep(QUIET_MS)
  const calls = await callsSince(d, from)
  assert.deepEqual(calls.filter(touchesElsewhere), [], note + ': another conversation\'s composer untouched')
  const got = calls.map(callKey)
  assert.deepEqual([...got].sort(), [...clean, ...bind].map(callKey).sort(), note + ': exactly the clean-up and the binding: ' + show(got))
  const at = (c) => got.indexOf(callKey(c))
  for (const b of bind) for (const c of clean) assert.ok(at(c) < at(b), note + ': ' + callKey(c) + ' before ' + callKey(b) + ': ' + show(got))
  if (clean.includes(REMOVE_A1) && clean.includes(RELEASE_A1)) assert.ok(at(REMOVE_A1) < at(RELEASE_A1), note + ': a1 removed, then released: ' + show(got))
}
/**
 * A and B (B holding a kept draft, text and image b1, when 'kept'); text and image a1 on A; the other conversation holds
 * its own draft (text and an attachment); A sent with the route holding 'reply'. Answers once A's POST is pending, with
 * the call log's length then.
 */
async function sentFromA(t, kept, reply) {
  const { d, A, B } = kept ? await keptOnB(t) : await twoCards(t)
  await compose(d, DR.a, [ID.a1])
  await d.setDraft(ELSEWHERE.text, OTHER)
  await d.setAttachments([ELSEWHERE.id], OTHER)
  await d.reply({ hold: true, ...reply })
  const from = (await d.calls()).length
  await d.enter()
  await untilValue(() => d.posts(), (p) => p.length === 1)
  return { d, A, B, from, sent: answerBody(A, A.questions[0], [], DR.a, [DR.att.a1]) }
}
/** The owner leaves (another conversation shown, 'dock' as AWAY says), 'meanwhile' runs, the held answer settles; the other conversation stays untouched. */
async function settleAway(d, dock, from, meanwhile = async () => {}) {
  await d.showSession(OTHER, dock)
  await meanwhile()
  await d.release()
  await sleep(QUIET_MS)
  assert.deepEqual((await callsSince(d, from)).filter(touchesElsewhere), [], 'away: another conversation\'s composer untouched')
  assert.deepEqual(await contentOf(d, OTHER), [ELSEWHERE.text, [ELSEWHERE.id]], 'away: the other conversation\'s draft as it was')
}
/** Back in the manager's conversation (its dock mounted again); the window opened when it closed meanwhile. */
async function comeBack(d) {
  await d.showSession(MANAGER, true)
  if (!(await d.state()).deck) await d.openDeck()
}
/** B is answered only with its own draft: its kept one as it is, or (none kept) a blank Enter posts nothing and typed text answers it. */
async function assertBAnsweredOwn(d, B, kept, sent) {
  await d.reply(TAKEN)
  if (!kept) {
    await d.enter()
    await sleep(QUIET_MS)
    assert.deepEqual(await bodiesOf(d), [sent], 'a blank Enter on B posts nothing (never A\'s text)')
    await d.setDraft(DR.b)
  }
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [sent, kept ? answerBody(B, B.questions[0], [], DR.bKept, [DR.att.b1]) : answerBody(B, B.questions[0], [], DR.b)], 'B answered with its own draft')
}
const AWAY_OR_VISIBLE = Object.freeze([['the conversation stays visible (control)', null], ...AWAY])
for (const [row, dock] of AWAY_OR_VISIBLE) {
  for (const kept of [false, true]) {
    deckCase('DECK-DRAFT-NH1-DT-01', row + (kept ? ', B kept' : ', B none'), 'N-H1: text and image a1 on A, A sent and held; ' + row + '; the answer taken' + (dock === null ? '' : ' while away; back in the manager\'s conversation') + ' → another conversation\'s composer never touched; setDraft(\'\'), a1 removed then released, all before B\'s binding (' + (kept ? 'its kept text and image loaded' : 'the empty composer adopted') + '); the composer holds B\'s own draft and B is answered only with it, never with A\'s text', async (t) => {
      const { d, B, from, sent } = await sentFromA(t, kept, TAKEN)
      if (dock === null) await d.release()
      else { await settleAway(d, dock, from); await comeBack(d) }
      await assertCleanThenBind(d, from, CLEAN_A1, bindB(kept), row)
      assert.deepEqual(await contentOf(d), kept ? [DR.bKept, [ID.b1]] : ['', []], 'the composer holds B\'s own draft')
      assert.equal(await frontKey(d), entryKey(B), 'B in front')
      await assertBAnsweredOwn(d, B, kept, sent)
    })
  }
}
for (const [row, dock] of AWAY) {
  deckCase('DECK-DRAFT-NH1-DT-02', row, 'N-H1: B holds a kept draft; text and image a1 on A, A sent and held; ' + row + '; the answer refused while away; back → A in front with its draft (text and a1) still in the composer: nothing cleared, removed, released or rebound, no other conversation touched; Enter answers A with it again', async (t) => {
    const { d, A, from, sent } = await sentFromA(t, true, DR.refused)
    await settleAway(d, dock, from)
    await comeBack(d)
    const s = await until(d, (x) => x.deck?.front?.key === entryKey(A))
    assert.equal(s.deck?.front?.key, entryKey(A), 'A back in front')
    await sleep(QUIET_MS)
    assert.deepEqual((await callsSince(d, from)).map(callKey), [], 'no composer call')
    assert.deepEqual(await contentOf(d), [DR.a, [ID.a1]], 'A\'s draft still in the composer')
    await d.reply(TAKEN)
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [sent, sent], 'A answered again with its own draft')
  })
}
for (const phase of HELD_PHASES) {
  deckCase('DECK-DRAFT-NH1-DT-03', 'phase ' + phase, 'N-H1: B holds a kept draft; text and image a1 on A, A sent and held; the owner away (the dock unmounted), DSH\'s manager composer "' + phase + '" (not editable), the answer taken; back → nothing cleared and no rebinding (A\'s text and a1 stay, B\'s kept draft not loaded); DSH plain again → setDraft(\'\'), a1 removed then released, then B\'s kept draft loaded; B answered with it', async (t) => {
    const { d, B, from, sent } = await sentFromA(t, true, TAKEN)
    await settleAway(d, false, from, () => d.setPhase(phase, MANAGER))
    await comeBack(d)
    await sleep(QUIET_MS)
    assert.deepEqual((await callsSince(d, from)).map(callKey), [], 'nothing cleared or rebound while ' + phase)
    assert.deepEqual(await contentOf(d), [DR.a, [ID.a1]], 'A\'s sent draft stays while ' + phase)
    await d.setPhase(DECK_LIVE.phase.plain)
    await assertCleanThenBind(d, from, CLEAN_A1, bindB(true), 'editable again')
    await assertBAnsweredOwn(d, B, true, sent)
  })
}
for (const kept of [false, true]) {
  deckCase('DECK-DRAFT-NH1-DT-04', kept ? 'B kept' : 'B none', 'N-H1/R2 (late edits stay unbound): text and image a1 on A, A sent and held; the owner away (the dock unmounted), the manager\'s draft text changed meanwhile, the answer taken; back → the changed text stays (no setDraft), a1 removed then released, the composer bound to no card: B does not take it (' + (kept ? 'its kept text and image neither loaded nor released' : 'nothing written') + ') and Enter on B posts nothing; the owner empties the composer → B\'s own draft (' + (kept ? 'its kept text and image loaded' : 'nothing written') + '); B answered only with its own draft', async (t) => {
    const { d, B, from, sent } = await sentFromA(t, kept, TAKEN)
    const changed = DR.a + ' FBTEST changed'
    await settleAway(d, false, from, () => d.setDraft(changed, MANAGER))
    await comeBack(d)
    await assertCleanThenBind(d, from, [REMOVE_A1, RELEASE_A1], [], 'text changed')
    assert.deepEqual(await contentOf(d), [changed, []], 'the changed text stays visible, a1 gone')
    assert.equal(await frontKey(d), entryKey(B), 'B in front')
    await d.reply(TAKEN)
    await d.enter()
    await sleep(QUIET_MS)
    assert.deepEqual(await bodiesOf(d), [sent], 'B is never answered with the late text')
    const emptied = (await d.calls()).length
    await d.setDraft('')
    await assertCleanThenBind(d, emptied, [], bindB(kept), 'the composer emptied')
    assert.deepEqual(await contentOf(d), kept ? [DR.bKept, [ID.b1]] : ['', []], 'the composer holds B\'s own draft')
    await assertBAnsweredOwn(d, B, kept, sent)
  })
}
/** N-H1 (e): a live frame drops A while the clean-up is pending: [row, the steps after A was sent]. */
const DROPPED = Object.freeze([
  ['while away', async (d, B, from) => {
    await settleAway(d, false, from, async () => {})
    await d.deliver(deckFrame([B]))
    await comeBack(d)
  }],
  ['back, DSH not editable', async (d, B, from) => {
    await settleAway(d, false, from, () => d.setPhase(DECK_LIVE.phase.sending, MANAGER))
    await comeBack(d)
    await d.deliver(deckFrame([B]))
    await sleep(QUIET_MS)
    assert.deepEqual((await callsSince(d, from)).map(callKey), [], 'nothing cleared, adopted or unbound while DSH is not editable')
    assert.deepEqual(await contentOf(d), [DR.a, [ID.a1]], 'A\'s sent draft stays until it can be cleared')
    await d.setPhase(DECK_LIVE.phase.plain)
  }],
])
for (const [row, steps] of DROPPED) {
  deckCase('DECK-DRAFT-NH1-ST-01', row, 'N-H1 (ST): B holds a kept draft; text and image a1 on A, A sent and held, taken while the owner is away; a live frame drops A ' + row + ' → the sent draft is never adopted or kept by B nor left unbound: setDraft(\'\'), a1 removed then released, then B\'s kept draft loaded; B answered with it', async (t) => {
    const { d, B, from, sent } = await sentFromA(t, true, TAKEN)
    await steps(d, B, from)
    await assertCleanThenBind(d, from, CLEAN_A1, bindB(true), row)
    assert.deepEqual(await contentOf(d), [DR.bKept, [ID.b1]], 'B\'s own draft in the composer')
    await assertBAnsweredOwn(d, B, true, sent)
  })
}

// ============================================================================ N-H2 retiring a gone card keeps attachments added while closed
/** An attachment the owner adds while the window is closed (F). */
const LATE = Object.freeze({ id: 'fbtest-dr-late', part: Object.freeze({ type: 'file', receiptId: 'fbtest-receipt-dr-late' }) })
/**
 * N-H2 decision table: [row, A's draft before the close (text, ids), the composer's ids after the owner's changes while
 * closed, what the retirement of A records (exactly)]. Closing (R8) saves A's draft, X included, under A and restores the
 * owner's (empty) chat draft, so X is out of the composer while closed and F is a chat attachment: A's withdrawal only
 * releases what A kept, never F. (The former row "X removed by the owner while closed" no longer exists: X is not in the
 * composer then.)
 */
const RETIRE_LATE = Object.freeze([
  ['an empty composer, F added', ['', []], [LATE.id], { setDrafts: [], removed: [], released: [] }],
  ['text and X, F added', [DR.a, [ID.a1]], [LATE.id], { setDrafts: [], removed: [], released: [ID.a1] }],
])
/** Assert the stored binding (localStorage) names no attachment id. */
async function assertNoIdStored(d, note) {
  const raw = (await d.local(STORE.drafts(MANAGER))) ?? ''
  for (const id of [ID.a1, LATE.id]) assert.equal(raw.includes(id), false, note + ': attachment id ' + id + ' stored: ' + raw)
}
for (const [row, [text, ids], closedIds, want] of RETIRE_LATE) {
  deckCase('DECK-DRAFT-NH2-DT-01', row, 'N-H2: A expanded with ' + show(text) + ' and ' + show(ids) + '; the window closed (A\'s draft saved under A); ' + row + '; A withdrawn by a live frame → no setDraft, nothing removed, ' + (want.released.length ? 'only X (kept under A) released' : 'nothing released') + '; F stays in the composer, never removed or released; the stored binding never holds an attachment id', async (t) => {
    const { d, B } = await twoCards(t)
    await d.setAttachmentParts({ [LATE.id]: LATE.part })
    await compose(d, text, ids)
    await closeDeck(d)
    await d.setAttachments(closedIds)
    await assertNoIdStored(d, 'closed')
    const m = await mark(d)
    await d.deliver(deckFrame([B]))
    if (want.released.length) await untilValue(() => since(d, m), (c) => c.released.length >= want.released.length)
    await sleep(QUIET_MS)
    const calls = await since(d, m)
    assert.deepEqual({ removed: calls.removed, released: calls.released }, { removed: want.removed, released: want.released }, row + ': removed and released')
    assert.deepEqual(calls.setDrafts, want.setDrafts, row + ': no composer text write')
    assert.ok((await idsOf(d)).includes(LATE.id), 'F stays in the composer: ' + show(await idsOf(d)))
    await assertNoIdStored(d, 'retired')
  })
}

// ============================================================================ N-H3 undo / redo never cross into a previous card's history after a pick
/**
 * N-H3: the harness editor keeps Lexical's history ({history: true}): the owner's typing pushes undo steps, the deck's
 * setDraft merges (no step, the redo stack kept). A's typed states must never come back on B after an option pick,
 * whichever undo (Mod+Z, beforeinput historyUndo) or redo (Mod+Shift+Z, Ctrl+Y, beforeinput historyRedo) gesture.
 */
const A_TEXTS = Object.freeze(['FBTEST a1', 'FBTEST a1 a2', 'FBTEST a1 a2 a3'])
/** How often each gesture is repeated: one more than A's undo entries, so a leak would reach every one of them. */
const WALK = A_TEXTS.length + 1
const multiCard = (name) => qCard([multi('q', 'FBTEST-DR ' + name + ' which ones?', DR.labels)])
/**
 * A free card A and B ('make'); A's three typed states (then 'undos' undos on A, which pass: the deck wrote nothing; with
 * 'cleared' the owner then empties A's draft, one more undo step); B's tab (setDraft('')).
 */
async function typedOnA(t, make, { undos = 0, cleared = false } = {}) {
  const [A, B] = [freeCard('A'), make('B')]
  const d = await deckOf(t, [A, B], { history: true })
  for (const text of A_TEXTS) await d.setDraft(text)
  const [, type, init] = UNDO[0]
  for (let i = 0; i < undos; i++) await gestureOn(d, type, init)
  const top = A_TEXTS.length - 1 - undos
  assert.deepEqual(await d.history(), { undo: ['', ...A_TEXTS.slice(0, top)], current: A_TEXTS[top], redo: A_TEXTS.slice(top + 1).reverse() }, 'precondition: A\'s undo history')
  if (cleared) await d.setDraft('')
  await switchFor(d, B, '')
  return { d, A, B }
}
/** The marks before a pick: setDraft calls and the drafts shown so far. */
const pickMark = async (d) => ({ setDrafts: (await d.setDrafts()).length, timeline: (await d.timeline()).length })
/** Every gesture of 'list', WALK times each: after each the draft satisfies 'ok' and is never one of A's texts (or 'banned'). */
async function walk(d, list, ok, note, banned = A_TEXTS) {
  for (const [name, type, init] of list) {
    for (let i = 1; i <= WALK; i++) {
      await gestureOn(d, type, init)
      await d.settle()
      const draft = (await d.input()).draft
      assert.ok(!banned.includes(draft), note + ': ' + name + ' #' + i + ' brought back a previous owner\'s text ' + show(draft))
      assert.ok(ok(draft), note + ': ' + name + ' #' + i + ': ' + show(draft))
    }
  }
}
/** Since mark 'm': the composer never showed A's text, and no option write went any other way than one whole-draft setDraft. */
async function assertIsolated(d, m, writes, note) {
  const shown = (await d.timeline()).slice(m.timeline).filter((x) => x.session === MANAGER).map((x) => x.draft)
  assert.deepEqual(shown.filter((x) => A_TEXTS.includes(x)), [], note + ': the composer showed A\'s text: ' + show(shown))
  assert.deepEqual((await d.setDrafts()).slice(m.setDrafts, m.setDrafts + writes.length), writes, note + ': the option writes are whole-draft setDraft calls')
  assert.deepEqual(await d.inserts(), [], note + ': no other write path (insertText)')
}
const [LINT, DOCS] = DR.labels
const isLint = (draft) => draft === LINT
deckCase('DECK-DRAFT-NH3-ST-01', 'undo and redo after a pick', 'N-H3 (multi-select: v2 leaves whole-draft option writes to it): A typed in three steps; B\'s tab (empty); Lint clicked on B → setDraft("Lint"); every undo gesture ' + WALK + ' times → still "Lint", never A\'s text; every redo gesture ' + WALK + ' times → still "Lint"; Enter answers B with Lint', async (t) => {
  const { d, B } = await typedOnA(t, multiCard)
  const m = await pickMark(d)
  await pick(d, [LINT])
  await assertDraft(d, LINT, 'the pick written')
  await walk(d, UNDO, isLint, 'undo after the pick')
  await walk(d, REDO, isLint, 'redo after the pick')
  await assertIsolated(d, m, [LINT], 'after the pick')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(B, B.questions[0], [LINT])], 'B answered with its pick')
})
deckCase('DECK-DRAFT-NH3-ST-02', 'A\'s states on the redo stack', 'N-H3 (multi-select: v2 leaves whole-draft option writes to it): A typed in three steps, then undone twice (two of A\'s states on the redo stack); B\'s tab; Lint clicked on B → every redo gesture ' + WALK + ' times → still "Lint", never A\'s text; every undo gesture neither', async (t) => {
  const { d } = await typedOnA(t, multiCard, { undos: 2 })
  const m = await pickMark(d)
  await pick(d, [LINT])
  await assertDraft(d, LINT, 'the pick written')
  await walk(d, REDO, isLint, 'redo after the pick')
  await walk(d, UNDO, isLint, 'undo after the pick')
  await assertIsolated(d, m, [LINT], 'after the pick')
})
deckCase('DECK-DRAFT-NH3-ST-03', 'typed after the pick', 'N-H3 (multi-select: v2 leaves whole-draft option writes to it): A typed in three steps; B\'s tab; Lint clicked on B; for each undo gesture: the owner types more on B → that one undo returns to "Lint" (B\'s own step); every further undo gesture ' + WALK + ' times → held at "Lint", never A\'s text', async (t) => {
  const { d } = await typedOnA(t, multiCard)
  const m = await pickMark(d)
  await pick(d, [LINT])
  await assertDraft(d, LINT, 'the pick written')
  for (const [name, type, init] of UNDO) {
    await d.setDraft(LINT + ' FBTEST more')
    await gestureOn(d, type, init)
    await assertDraft(d, LINT, name + ': one undo back to the label')
    await walk(d, UNDO, isLint, name + ': further undos')
  }
  await assertIsolated(d, m, [LINT], 'after the pick')
})
deckCase('DECK-DRAFT-NH3-ST-04', 'multi-select, two picks', 'N-H3: A typed in three steps; B (multi-select Lint / Docs) by its tab; Lint then Docs clicked → two whole-draft setDraft writes; every undo and redo gesture ' + WALK + ' times → the two picks\' draft stays, never A\'s text; Enter answers B with both', async (t) => {
  const { d, B } = await typedOnA(t, multiCard)
  const m = await pickMark(d)
  await pick(d, [LINT, DOCS])
  const s = await until(d, (x) => pickedLabels(x).length === 2)
  assert.deepEqual(pickedLabels(s), [LINT, DOCS], 'both picked')
  const picked = s.draft
  await walk(d, UNDO, (x) => x === picked, 'undo after two picks')
  await walk(d, REDO, (x) => x === picked, 'redo after two picks')
  await assertIsolated(d, m, [LINT, picked], 'after two picks')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(B, B.questions[0], [LINT, DOCS])], 'B answered with both')
})
deckCase('DECK-DRAFT-NH3-ST-05', 'confirmed overwrite', 'N-H3 (multi-select: v2 leaves whole-draft option writes to it): A typed in three steps; B\'s tab; text typed on B; Lint clicked (the overwrite tooltip, nothing written) and clicked again → setDraft("Lint"); every undo and redo gesture ' + WALK + ' times → only B\'s own states ("Lint", the typed text or empty), never A\'s text', async (t) => {
  const { d } = await typedOnA(t, multiCard)
  const typed = 'FBTEST b typed'
  await d.setDraft(typed)
  const m = await pickMark(d)
  await d.clickOn('[data-fishball-deck-front] [data-fishball-deck-option="' + LINT + '"]')
  const tip = await until(d, (x) => x.tooltips.length > 0)
  assert.equal(tip.tooltips.length, 1, 'precondition: the overwrite tooltip')
  assert.equal(tip.draft, typed, 'the first click writes nothing')
  await pick(d, [LINT])
  await assertDraft(d, LINT, 'the confirmed overwrite')
  const own = (x) => [LINT, typed, ''].includes(x)
  await walk(d, UNDO, own, 'undo after the overwrite')
  await walk(d, REDO, own, 'redo after the overwrite')
  await assertIsolated(d, m, [LINT], 'after the overwrite')
})

/**
 * The owner's own step after a deck write: types 'typed' (or each of its drafts in turn: one burst when they merge); for each
 * redo gesture one undo returns to 'base', the gesture redoes the last typed draft.
 */
async function assertOwnStepRedoes(d, base, burst, note) {
  const steps = [burst].flat()
  for (const step of steps) await d.setDraft(step)
  const typed = steps.at(-1)
  const [undoName, undoType, undoInit] = UNDO[0]
  for (const [name, type, init] of REDO) {
    await gestureOn(d, undoType, undoInit)
    await assertDraft(d, base, note + ': ' + undoName + ' back to ' + show(base))
    await gestureOn(d, type, init)
    await assertDraft(d, typed, note + ': ' + name + ' redoes the owner\'s own edit')
  }
}
deckCase('DECK-DRAFT-NH3-ST-06', 'same option again', 'N-H3 under v2 (the owner, 2026-12-15: a single-choice click only selects): A typed in three steps; B\'s tab; Lint clicked on B (one mark inserted through insertText, no whole-draft write), then Lint clicked again (nothing written: the one mark stays); every undo gesture ' + WALK + ' times → only B\'s own states (the mark, or empty), never A\'s text; every redo gesture neither', async (t) => {
  const { d } = await typedOnA(t, choiceCard)
  const m = await pickMark(d)
  await pick(d, [LINT])
  await assertDraft(d, WORDS.mark, 'the pick selected (the mark)')
  await pick(d, [LINT])
  await sleep(QUIET_MS)
  await assertDraft(d, WORDS.mark, 'the second click writes nothing more')
  assert.deepEqual((await d.inserts()).map((x) => x.text), [WORDS.mark], 'one insertion, the mark')
  assert.deepEqual((await d.setDrafts()).slice(m.setDrafts), [], 'no whole-draft write')
  const own = (x) => [WORDS.mark, ''].includes(x)
  await walk(d, UNDO, own, 'undo after the picks')
  await walk(d, REDO, own, 'redo after the picks')
  const shown = (await d.timeline()).slice(m.timeline).filter((x) => x.session === MANAGER).map((x) => x.draft)
  assert.deepEqual(shown.filter((x) => A_TEXTS.includes(x)), [], 'the composer never showed A\'s text: ' + show(shown))
})
deckCase('DECK-DRAFT-NH3-ST-07', 'same-text bind', 'N-H3 (the undo fence, a same-text bind): A typed in three steps and then emptied by the owner; B (no kept draft) by its tab (an ownership change: nothing written into the empty composer, history fenced); the owner types "b1" → for each redo gesture: one undo back to \'\', the redo passes ("b1" back); then every undo gesture ' + WALK + ' times held at \'\' and every redo brings back only "b1"; never A\'s text', async (t) => {
  const { d } = await typedOnA(t, freeCard, { cleared: true })
  const m = await pickMark(d)
  const typed = 'b1'
  await assertOwnStepRedoes(d, '', typed, 'after the bind')
  await walk(d, UNDO, (x) => x === '', 'further undos')
  await walk(d, REDO, (x) => x === typed, 'redo of the owner\'s own edit')
  await assertIsolated(d, m, [], 'after the bind')
})
// ---------------------------------------------------------------------------- NEW-1: ownership changes fence history without a write (A/B/C)
deckCase('DECK-DRAFT-NH3-ST-08', 'empty Skip', 'NEW-1 (A): A typed in three steps, then emptied by the owner; Skip on A (an empty draft: one click, no confirmation) taken → B (no kept draft) in front, nothing written; every undo and redo gesture ' + WALK + ' times held at \'\', never A\'s text; the owner types on B → its own undo step passes and its redo too', async (t) => {
  const [A, B] = [freeCard('A'), freeCard('B')]
  const d = await deckOf(t, [A, B], { history: true })
  for (const text of A_TEXTS) await d.setDraft(text)
  await d.setDraft('')
  const m = await pickMark(d)
  await confirmBy(d, () => d.clickOn(HOOK.skip))
  await assertPosts(d, [answerBody(A, A.questions[0], [])], 'the empty skip, no confirmation')
  assert.equal(await frontKey(d), entryKey(B), 'B in front')
  await walk(d, [...UNDO, ...REDO], (x) => x === '', 'B after the empty skip')
  await assertIsolated(d, m, [], 'after the empty skip')
  await assertOwnStepRedoes(d, '', 'b1', 'B\'s own edit')
})
deckCase('DECK-DRAFT-NH3-ST-09', 'post-settlement unbound history', 'NEW-1 (B): A typed in three steps and sent (the route holding it); the owner types a late edit meanwhile; taken → the late edit stays, unbound; the owner empties the composer → B (no kept draft) owns it, nothing written; every undo and redo gesture ' + WALK + ' times held at \'\', never A\'s text nor the late edit', async (t) => {
  const [A, B] = [freeCard('A'), freeCard('B')]
  const d = await deckOf(t, [A, B], { history: true })
  for (const text of A_TEXTS) await d.setDraft(text)
  await d.reply({ hold: true, status: 200, json: { ok: true } })
  await d.enter()
  await untilValue(() => d.posts(), (p) => p.length === 1)
  await d.setDraft(DR.meanwhile)
  const m = await pickMark(d)
  await d.release()
  await until(d, (x) => x.deck?.front?.key === entryKey(B))
  await sleep(QUIET_MS)
  assert.equal((await d.input()).draft, DR.meanwhile, 'the late edit stays')
  assert.equal(await boundKey(d), null, 'bound to no card')
  await d.setDraft('')
  assert.equal(await untilValue(() => boundKey(d), (key) => key === entryKey(B)), entryKey(B), 'B owns the emptied composer')
  await walk(d, [...UNDO, ...REDO], (x) => x === '', 'B after the settlement')
  await assertIsolated(d, m, [], 'after the settlement')
})
deckCase('DECK-DRAFT-NH3-ST-10', 'empty chat entering a question', 'NEW-1 (C): on a fresh page the owner types chat in three steps, then empties it; the window opened on A (no kept draft: nothing saved, nothing written) → every undo and redo gesture ' + WALK + ' times held at \'\', never the chat text; the owner types on A → its own undo step passes and its redo too', async (t) => {
  const [A, B] = [freeCard('A'), freeCard('B')]
  const d = await live.open(t, { history: true })
  await d.deliver(deckFrame([A, B]))
  for (const text of A_TEXTS) await d.setDraft(text)
  await d.setDraft('')
  const m = await pickMark(d)
  await d.openDeck()
  assert.equal(await frontKey(d), entryKey(A), 'opened on A')
  assert.equal(await untilValue(() => boundKey(d), (key) => key === entryKey(A)), entryKey(A), 'A owns the composer')
  // walk() names its guard texts "A's"; here they are the owner's earlier chat steps.
  await walk(d, [...UNDO, ...REDO], (x) => x === '', 'A after the empty chat')
  await assertIsolated(d, m, [], 'entering A')
  await assertOwnStepRedoes(d, '', 'a1 own', 'A\'s own edit')
})
/** How A's submission is sent before the late edit: [row, the send (the route holds the post)]. */
const LATE_AFTER = Object.freeze([
  ['an accepted answer', (d) => d.enter()],
  ['an accepted Skip', skipWithText],
])
for (const [row, send] of LATE_AFTER) {
  deckCase('DECK-DRAFT-NH3-ST-11', row, 'NEW-1 (the transition into unbound): A typed in three steps; ' + row + ' sent with the route holding it; the owner types a late edit meanwhile; taken → the late edit stays, bound to no card; before it is erased every undo gesture ' + WALK + ' times is held: the late edit preserved, never the submitted text nor A\'s earlier steps', async (t) => {
    const [A, B] = [freeCard('A'), freeCard('B')]
    const d = await deckOf(t, [A, B], { history: true })
    for (const text of A_TEXTS) await d.setDraft(text)
    await d.reply({ hold: true, status: 200, json: { ok: true } })
    await send(d)
    await untilValue(() => d.posts(), (p) => p.length === 1)
    await d.setDraft(DR.meanwhile)
    await d.release()
    await until(d, (x) => x.deck?.front?.key === entryKey(B))
    await sleep(QUIET_MS)
    assert.equal((await d.input()).draft, DR.meanwhile, 'precondition: the late edit stays')
    assert.equal(await boundKey(d), null, 'precondition: bound to no card')
    await walk(d, UNDO, (x) => x === DR.meanwhile, 'undo over the retained late edit')
    assert.equal((await d.input()).draft, DR.meanwhile, 'the late edit preserved')
  })
}

// ---------------------------------------------------------------------------- NEW-1 residual: DSH's Lexical merges continued typing
/**
 * The final re-review's residual of NEW-1 (2026-12-14): DSH's editor (0.2.2-rc.5, registerHistory with
 * HISTORY_MERGE_DELAY_MS) merges consecutive typing of one kind into ONE undo entry while each keystroke comes less than
 * that window after the previous update. Typing after a settlement inside the window continues the late edit's entry, so
 * one undo would step past the late edit to the submitted (or discarded) text unless the deck holds it. These cases open
 * the page with `mergeTyping` (deck-live models that rule) and hold the editor's clock, so "inside the window" is the
 * case's `advanceEditorClock`, never the machine's speed.
 */
const MERGE = Object.freeze({
  submitted: 'FBTEST A submitted', late: 'FBTEST A late', more: Object.freeze(['x', 'y']),
  /** The owner's ordinary typing on the next card, in two keystroke runs that merge into one entry. */
  own: Object.freeze(['FBTEST b1', 'FBTEST b1 b2']),
  /**
   * How long after the late edit the owner goes on typing (BVA on Lexical's strict `now < previous + delay`): the repro's
   * 155ms, the last merging moment and the window's end (a new undo entry, the committed model's case).
   */
  gaps: Object.freeze([['155ms later', 155], ['1ms inside the window', DECK_LIVE.lexical.mergeMs - 1], ['at the window\'s end', DECK_LIVE.lexical.mergeMs]]),
})
/** The drafts the owner typed by appending MERGE.more to 'base', one keystroke run each: [base + 'x', base + 'xy']. */
const appended = (base) => MERGE.more.map((_, i) => base + MERGE.more.slice(0, i + 1).join(''))
/** A and B free cards on a page whose typing merges as DSH's does, the editor clock held; A's text typed as MERGE.submitted. */
async function mergingOnA(t) {
  const [A, B] = [freeCard('A'), freeCard('B')]
  const d = await deckOf(t, [A, B], { history: true, mergeTyping: true })
  await d.holdEditorClock()
  await d.setDraft(MERGE.submitted)
  return { d, A, B }
}
deckCase('DECK-DRAFT-MERGE-BVA-01', 'the harness merge model', 'deck-live mergeTyping (the model the NEW-1 residual rows stand on, on A with nothing written by the deck): appending text right after typing, and 1ms inside the window, merges into the same undo entry; at the window\'s end a new entry; deleting after inserting a new entry, more deleting merges; an undo ends the run (the next typing pushes and clears the redo stack)', async (t) => {
  const { d } = await mergingOnA(t)
  const steps = [
    ['typing appended at once merges', 0, MERGE.submitted + ' 1', [''], []],
    ['1ms inside the window merges', DECK_LIVE.lexical.mergeMs - 1, MERGE.submitted + ' 12', [''], []],
    ['at the window\'s end pushes', DECK_LIVE.lexical.mergeMs, MERGE.submitted + ' 123', ['', MERGE.submitted + ' 12'], []],
    ['a delete after inserting pushes', 0, MERGE.submitted + ' 12', ['', MERGE.submitted + ' 12', MERGE.submitted + ' 123'], []],
    ['a further delete merges', 0, MERGE.submitted + ' 1', ['', MERGE.submitted + ' 12', MERGE.submitted + ' 123'], []],
  ]
  for (const [note, gap, text, undo, redo] of steps) {
    await d.advanceEditorClock(gap)
    await d.setDraft(text)
    assert.deepEqual(await d.history(), { undo, current: text, redo }, note)
  }
  const [, type, init] = UNDO[0]
  assert.equal((await gestureOn(d, type, init)).reached, true, 'precondition: an undo on A\'s own typing reaches the editor')
  assert.deepEqual(await d.history(), { undo: ['', MERGE.submitted + ' 12'], current: MERGE.submitted + ' 123', redo: [MERGE.submitted + ' 1'] }, 'the undo')
  await d.setDraft(MERGE.submitted + ' 1234')
  assert.deepEqual(await d.history(), { undo: ['', MERGE.submitted + ' 12', MERGE.submitted + ' 123'], current: MERGE.submitted + ' 1234', redo: [] }, 'typing after an undo pushes')
})
for (const [row, send] of LATE_AFTER) {
  for (const [gap, gapMs] of MERGE.gaps) {
    deckCase('DECK-DRAFT-NH3-ST-12', row + ', ' + gap, 'NEW-1 residual (continued typing across settlement): typing merges as DSH\'s Lexical does; A\'s text typed; ' + row + ' sent with the route holding it; the owner edits it to a late text; taken → the late edit stays, unbound; the owner appends "x" ' + gap + ', then "y" → every undo and redo gesture ' + WALK + ' times never shows the submitted text: it shows the late edit or the owner\'s later typing (an undo of that independent edit, or held)', async (t) => {
      const { d, B } = await mergingOnA(t)
      await d.reply({ hold: true, status: 200, json: { ok: true } })
      await send(d)
      await untilValue(() => d.posts(), (p) => p.length === 1)
      await d.setDraft(MERGE.late)
      await d.release()
      await until(d, (x) => x.deck?.front?.key === entryKey(B))
      await sleep(QUIET_MS)
      assert.equal((await d.input()).draft, MERGE.late, 'precondition: the late edit stays')
      assert.equal(await boundKey(d), null, 'precondition: bound to no card')
      await d.advanceEditorClock(gapMs)
      const later = appended(MERGE.late)
      for (const text of later) await d.setDraft(text)
      const own = [MERGE.late, ...later]
      await walk(d, [...UNDO, ...REDO], (x) => own.includes(x), 'after the continued typing', [MERGE.submitted])
    })
  }
  deckCase('DECK-DRAFT-NH3-ST-13', row, 'NEW-1 residual (the new owner\'s own history): typing merges as DSH\'s Lexical does; A\'s text typed; ' + row + ' taken → B in front owning the emptied composer; the owner types on B at once in two keystroke runs (one merged entry) → for each redo gesture one undo returns to \'\' and the redo brings B\'s text back; further undos held at \'\', redos bring back only B\'s text; never the submitted text', async (t) => {
    const { d, B } = await mergingOnA(t)
    await confirmBy(d, () => send(d))
    assert.equal(await frontKey(d), entryKey(B), 'precondition: B in front')
    await assertDraft(d, '', 'precondition: the submitted text cleared')
    assert.equal(await untilValue(() => boundKey(d), (key) => key === entryKey(B)), entryKey(B), 'precondition: B owns the composer')
    const typed = MERGE.own.at(-1)
    await assertOwnStepRedoes(d, '', MERGE.own, 'B\'s own edit')
    await walk(d, UNDO, (x) => x === '', 'further undos', [MERGE.submitted])
    await walk(d, REDO, (x) => x === typed, 'redo of B\'s own edit', [MERGE.submitted])
  })
}

// ============================================================================ R3-H2 the undo fence without a live stream
/** How the asks stream drops while the window stays open: [row, act]. */
const DROPS = Object.freeze([['stale', (d) => d.fail(false)], ['closed', (d) => d.fail(true)]])
/** Where A's typed states sit when B's draft is written: [row, undos on A before the switch]. */
const A_STACKS = Object.freeze([['A\'s states on the undo stack', 0], ['A\'s states on the redo stack too', 2]])
/** The drop happened with B still expanded in the open window and the editor mounted. */
async function assertStillOnB(d, B, note) {
  const s = await d.state()
  assert.equal(s.deck?.front?.key, entryKey(B), note + ': precondition: B still expanded in the open window')
  assert.equal(await d.run('!!document.querySelector(' + JSON.stringify(HOOK_EDITOR) + ')'), true, note + ': precondition: the editor mounted')
}
const HOOK_EDITOR = '#' + DECK_LIVE.ids.composer + ' ' + DECK_LIVE.composer.input
/** The page stream back (the deck's own reconnect; a closed stream through its retry control when it shows one), then 'frame'. */
async function reconnect(d, frame) {
  if (await untilValue(() => d.streams(), (n) => n > 0) === 0 && await d.centre('[data-fishball-stream-retry]')) await d.clickOn('[data-fishball-stream-retry]')
  assert.ok(await untilValue(() => d.streams(), (n) => n > 0) > 0, 'precondition: the page stream reconnected')
  await d.deliver(frame)
}
/** Another conversation's composer: its history is its own while the manager's fence holds (the stream dropped). */
for (const [drop, act] of DROPS) {
  deckCase('DECK-DRAFT-H2-EP-01', drop, 'R3-H2: A typed in three steps, B\'s tab (the fence raised in the manager\'s conversation); the stream ' + drop + '; DSH shows another conversation whose composer holds two typed steps → its undo and redo gestures pass and step its own history; the other conversation\'s composer card outside the column also passes every gesture', async (t) => {
    const [A, B] = [freeCard('A'), freeCard('B')]
    const d = await deckOf(t, [A, B], { history: true, otherComposer: true })
    for (const text of A_TEXTS) await d.setDraft(text)
    await switchFor(d, B, '')
    await act(d)
    const [o1, o2] = ['FBTEST o1', 'FBTEST o2']
    await d.setDraft(o1, OTHER)
    await d.setDraft(o2, OTHER)
    await d.showSession(OTHER)
    for (const [name, type, init] of UNDO) {
      const got = await gestureOn(d, type, init)
      assert.equal(got.reached, true, drop + ': ' + name + ' in the other conversation passes: ' + show(got))
      assert.equal((await d.input(OTHER)).draft, o1, drop + ': ' + name + ' undid the other conversation\'s step')
      await d.setDraft(o2, OTHER)
    }
    const [, undoType, undoInit] = UNDO[0]
    for (const [name, type, init] of REDO) {
      await gestureOn(d, undoType, undoInit)
      const got = await gestureOn(d, type, init)
      assert.equal(got.reached, true, drop + ': ' + name + ' in the other conversation passes: ' + show(got))
      assert.equal((await d.input(OTHER)).draft, o2, drop + ': ' + name + ' redid the other conversation\'s step')
    }
    for (const [name, type, init] of [...UNDO, ...REDO]) {
      const got = await d.run('(' + GESTURE + ')(' + [DECK_LIVE.ids.other, DECK_LIVE.composer.input, type, init].map((v) => JSON.stringify(v)).join(', ') + ')')
      assert.equal(got.reached, true, drop + ': ' + name + ' on the other composer card passes: ' + show(got))
      if (type === 'keydown') assert.equal(got.prevented, false, drop + ': ' + name + ' on the other composer card not default-prevented')
    }
    assert.equal((await d.input(MANAGER)).draft, '', drop + ': the manager\'s B draft untouched')
  })
}
for (const [drop, act] of [['live (control)', async () => {}], ...DROPS]) {
  for (const [stack, undos] of A_STACKS) {
    deckCase('DECK-DRAFT-H2-ST-01', drop + ', ' + stack, 'R3-H2: the stream live, A typed in three steps (' + stack + '); B\'s tab (the deck writes B\'s empty draft behind the fence); then the stream: ' + drop + ' (window open) → every undo (Mod+Z, historyUndo) and redo (Mod+Shift+Z, Ctrl+Y, historyRedo) gesture is stopped and the draft stays empty; the owner types on B → one undo passes (back to empty), a further undo is stopped; a fresh frame (reconnect) → still stopped; B\'s composer never showed A\'s text', async (t) => {
      const { d, A, B } = await typedOnA(t, freeCard, { undos })
      const m = await pickMark(d)
      await act(d)
      await assertStillOnB(d, B, drop)
      await assertGestures(d, UNDO, true, drop + ': an undo across the fence')
      await assertGestures(d, REDO, true, drop + ': a redo with nothing changed since the write')
      assert.equal((await d.input()).draft, '', drop + ': B\'s draft untouched')
      const own = 'FBTEST b own'
      await d.setDraft(own)
      const [undoName, undoType, undoInit] = UNDO[0]
      const passed = await gestureOn(d, undoType, undoInit)
      assert.equal(passed.reached, true, drop + ': ' + undoName + ' within B\'s own edit passes: ' + show(passed))
      await assertDraft(d, '', drop + ': B\'s own edit undone')
      await assertGestures(d, UNDO, true, drop + ': back at the written draft, a further undo')
      await reconnect(d, deckFrame([A, B]))
      assert.equal(await frontKey(d), entryKey(B), 'reconnected: B still in front')
      await assertGestures(d, UNDO, true, 'reconnected: an undo across the fence')
      await assertIsolated(d, m, [], drop)
    })
  }
}
// ============================================================================ R3-H2 switching cards while the stream is stale
/**
 * R3-H2 (browser-verified defect, fix round 3): the per-card drafts and the undo fence do not depend on a live asks stream.
 * While the stream is stale or closed (the notice shown, the last frame kept, Skip locked, the window still open and DSH's
 * composer still editable: its props are session-scoped), a switch between cards writes the target card's own draft, never
 * the previous card's, and raises the fence for that write. Harness limitation: DSH's composer is a stand-in, not Lexical;
 * it models @lexical/history (typing pushes, setDraft merges), so the history isolation is asserted through the undo fence
 * (undo / redo gestures stopped right after a stale switch, an undo within the card's own later edit passing) and through
 * the drafts the composer came to show, not through real Lexical undo stacks.
 */
const H2 = Object.freeze({ notes: 'PRINT-ONLY-427', web: 'WEB-ONLY-582', appended: 'w' })
const H2_WEB_EDITED = H2.web + H2.appended
/** The drafts the manager's composer may ever show in the owner's repro: each card's own, never a mixture. */
const H2_OWN_DRAFTS = Object.freeze(['', H2.notes, H2.web, H2_WEB_EDITED])
/** How the stream stands when the cards are switched: [row, act, whether a send is swallowed (no live frame)]. */
const H2_STREAMS = Object.freeze([['live (control)', async () => {}, false], ...DROPS.map(([row, act]) => [row, act, true])])
/** Assert the stream dropped ('drop': the notice it shows) with the window open on 'card', Skip locked, DSH's composer editable. */
async function assertDroppedOn(d, drop, card, note) {
  const s = await until(d, (x) => x.deck?.notice === drop)
  assert.equal(s.deck?.notice, drop, note + ': precondition: the ' + drop + ' notice: ' + show(s.notices))
  assert.equal(s.deck.front?.key, entryKey(card), note + ': precondition: ' + entryKey(card) + ' still expanded in the open window')
  assert.equal(s.deck.front.skip?.disabled, true, note + ': precondition: Skip locked')
  assert.equal(s.dshComposer?.editable, true, note + ': precondition: DSH\'s composer still editable')
}
/** Right after a deck write: every undo and redo gesture is stopped and the draft stays 'draft'. */
async function assertFenced(d, draft, note) {
  await assertGestures(d, UNDO, true, note + ': an undo right after the switch')
  await assertGestures(d, REDO, true, note + ': a redo right after the switch')
  assert.equal((await d.input()).draft, draft, note + ': the draft untouched by the held gestures')
}
/** Since timeline mark 'from': the manager's composer showed only drafts of 'allowed'. */
async function assertShownOnly(d, from, allowed, note) {
  const shown = (await d.timeline()).slice(from).filter((x) => x.session === MANAGER).map((x) => x.draft)
  assert.deepEqual(shown.filter((x) => !allowed.includes(x)), [], note + ': the composer showed another card\'s draft: ' + show(shown))
}
/**
 * reconnect(), then the window open again: a click on the closed stream's Reconnect control may close the window (the
 * control leaves the DOM under the click); reopening it is the owner's next step and changes no draft (R8).
 */
async function reconnectOpen(d, frame) {
  await reconnect(d, frame)
  await sleep(QUIET_MS)
  if (!(await d.state()).deck) await d.openDeck()
}
for (const [stream, act, swallowed] of H2_STREAMS) {
  deckCase('DECK-DRAFT-H2-ST-02', stream, 'R3-H2 (the owner\'s browser repro): free cards Notes and Web; live: ' + H2.notes + ' typed on Notes, Web\'s tab, ' + H2.web + ' typed, Notes\' tab → ' + H2.notes + '; then the stream ' + stream + ' (window open) → Web\'s tab shows ' + H2.web + ' (undo and redo held right after the switch); "' + H2.appended + '" appended on Web: its own undo passes and its redo too; Notes\' tab → ' + H2.notes + ' (not ' + H2.notes + H2.appended + '), undo and redo held; Web\'s tab → ' + H2_WEB_EDITED + ', held; ' + (swallowed ? 'Enter swallowed (no POST, no chat message); a reconnect with a fresh frame → ' : '') + 'each card keeps its own draft and Enter answers Web, then Notes, with its own', async (t) => {
    const [notes, web] = [freeCard('Notes'), freeCard('Web')]
    const d = await deckOf(t, [notes, web], { history: true })
    const from = (await d.timeline()).length
    await d.setDraft(H2.notes)
    await switchFor(d, web, '')
    await d.setDraft(H2.web)
    await switchFor(d, notes, H2.notes)
    await act(d)
    if (swallowed) await assertDroppedOn(d, stream, notes, stream)
    await switchFor(d, web, H2.web)
    await assertFenced(d, H2.web, stream + ', on Web')
    await assertOwnStepRedoes(d, H2.web, H2_WEB_EDITED, stream + ', Web\'s own edit')
    await switchFor(d, notes, H2.notes)
    await assertFenced(d, H2.notes, stream + ', back on Notes')
    await switchFor(d, web, H2_WEB_EDITED)
    await assertFenced(d, H2_WEB_EDITED, stream + ', back on Web')
    await assertShownOnly(d, from, H2_OWN_DRAFTS, stream)
    if (swallowed) {
      await d.enter()
      await assertNoPost(d, stream + ': Enter on Web')
      assert.equal(await dshSaw(d, 'key'), 0, stream + ': no chat message (DSH\'s handler never saw the Enter)')
      assert.equal(await d.submits(), 0, stream + ': no submit()')
      assert.equal((await d.input()).draft, H2_WEB_EDITED, stream + ': the draft kept')
      await reconnectOpen(d, deckFrame([notes, web]))
      assert.equal(await frontKey(d), entryKey(web), 'reconnected: Web still in front')
      await switchFor(d, notes, H2.notes)
      await switchFor(d, web, H2_WEB_EDITED)
    }
    await confirmBy(d, () => d.enter())
    const webAnswer = answerBody(web, web.questions[0], [], H2_WEB_EDITED)
    await assertPosts(d, [webAnswer], stream + ': Web answered with its own draft')
    await assertDraft(d, H2.notes, stream + ': Notes\' kept draft loaded after Web\'s answer')
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [webAnswer, answerBody(notes, notes.questions[0], [], H2.notes)], stream + ': Notes answered with its own draft')
    await assertShownOnly(d, from, H2_OWN_DRAFTS, stream + ', after the answers')
  })
}
for (const [drop, act] of DROPS) {
  for (const [stack, undos] of A_STACKS) {
    deckCase('DECK-DRAFT-H2-ST-03', drop + ', ' + stack, 'R3-H2: the stream live, A typed in three steps (' + stack + '), B never visited; the stream ' + drop + ' (window open on A); B\'s tab → B\'s empty draft, every undo and redo gesture held ' + WALK + ' times, never A\'s text; back on A while still ' + drop + ' → A\'s last text, undo and redo held; B again → empty, held', async (t) => {
      const [A, B] = [freeCard('A'), freeCard('B')]
      const d = await deckOf(t, [A, B], { history: true })
      for (const text of A_TEXTS) await d.setDraft(text)
      const [, undoType, undoInit] = UNDO[0]
      for (let i = 0; i < undos; i++) await gestureOn(d, undoType, undoInit)
      const last = A_TEXTS[A_TEXTS.length - 1 - undos]
      await act(d)
      await assertDroppedOn(d, drop, A, drop)
      const m = await pickMark(d)
      await switchFor(d, B, '')
      await assertFenced(d, '', drop + ', on B')
      await walk(d, [...UNDO, ...REDO], (x) => x === '', drop + ', on B')
      await assertIsolated(d, m, [''], drop + ', on B')
      await switchFor(d, A, last)
      await assertFenced(d, last, drop + ', back on A')
      await switchFor(d, B, '')
      await assertFenced(d, '', drop + ', B again')
      await assertDroppedOn(d, drop, B, drop + ', still')
    })
  }
}
// ============================================================================ N-M2 stored kept drafts validated on load
/** A stored binding (localStorage, M2 shape) keeping 'kept' for A and bound to no card. */
const storedFor = (A, kept) => JSON.stringify({ draftKey: null, drafts: { [entryKey(A)]: kept } })
/** A fresh page whose localStorage holds 'raw' for the manager before the entry loads; A and B (free) shown, the deck opened on A. */
async function seeded(t, A, raw) {
  const d = await opened(t, deckFrame([A, freeCard('B')]), { beforeLoad: seedSource(STORE.drafts(MANAGER), raw) })
  assert.equal(await frontKey(d), entryKey(A), 'precondition: A in front')
  return d
}
/** DSH's composer block calls of one answer post (H2): raised while it posts, then cleared. */
const POSTED_BLOCKS = Object.freeze([
  Object.freeze({ sessionId: MANAGER, cleared: false, reason: WORDS.posting.en }),
  Object.freeze({ sessionId: MANAGER, cleared: true, reason: null }),
])
const STORED_WORDS = 'FBTEST stored words'
/**
 * N-M2 (a) decision table of stored picks: [row, question kind, kept text, kept picks, the options the text alone names].
 * Two options (Lint, Docs): index 2 is the first out of range, -1 the first below.
 */
// v2 (the owner, 2026-12-15): a single-select draft's selection is its picks while the text holds the mark; the text
// (without the mark) is always the note, and a label in it is never a pick. So the single rows store the words plus the
// mark, and only one well-formed pick of the question selects.
const MARKED_WORDS = STORED_WORDS + WORDS.mark
const STORED_PICKS = Object.freeze([
  ['valid picks (control)', single, MARKED_WORDS, [0], [LINT]],
  ['out of range (= the option count)', single, MARKED_WORDS, [2], []],
  ['negative', single, MARKED_WORDS, [-1], []],
  ['not an integer', single, MARKED_WORDS, [0.5], []],
  ['duplicated', single, MARKED_WORDS, [0, 0], []],
  ['two on a single-select question', single, MARKED_WORDS, [0, 1], []],
  ['another option', single, MARKED_WORDS, [1], [DOCS]],
  ['no mark in the text', single, STORED_WORDS, [0], []],
  ['not a list', single, MARKED_WORDS, '0', []],
  ['multi, duplicated', multi, LINT + ', ' + DOCS, [0, 0], [LINT, DOCS]],
  ['multi, stale', multi, LINT, [1], [LINT]],
])
for (const [row, make, text, picks, named] of STORED_PICKS) {
  deckCase('DECK-DRAFT-NM2-DT-01', row, 'N-M2: A (' + (make === single ? 'single' : 'multi') + '-select Lint / Docs) stored with text ' + show(text) + ' and picks ' + show(picks) + ' (' + row + '); opened on A → the text loaded, highlighted only ' + show(named) + ' (single, v2: a well-formed pick while the mark is there; multi: what the text alone names); Enter posts exactly once with the text read on its own; the block raised then cleared; a further send answers B normally', async (t) => {
    const A = qCard([make('q', 'FBTEST-DR stored which?', DR.labels)])
    const d = await seeded(t, A, storedFor(A, keptDraft(text, { picks })))
    const s = await until(d, (x) => x.draft === text && show(pickedLabels(x)) === show(named))
    assert.equal(s.draft, text, 'the kept text loaded')
    assert.deepEqual(pickedLabels(s), named, 'highlighted by the text alone')
    await confirmBy(d, () => d.enter())
    await sleep(QUIET_MS)
    // A single-select text is the note (v2), a multi-select one a list whose free text alone is custom.
    const first = answerBody(A, A.questions[0], named, make === single ? STORED_WORDS : named.length ? undefined : text)
    await assertPosts(d, [first], 'posted once, the text read on its own')
    assert.deepEqual(await untilValue(() => d.blocks(), (b) => b.length >= POSTED_BLOCKS.length), POSTED_BLOCKS, 'not posting any more')
    const [nextCardId] = JSON.parse((await d.state()).deck.front.key)
    await d.setDraft(DR.b)
    await confirmBy(d, () => d.enter())
    const bodies = await untilValue(() => bodiesOf(d), (list) => list.length === 2)
    assert.deepEqual(bodies.map((b) => [b.cards[0].cardId, b.cards[0].answers[0].custom ?? null]), [[A.cardId, first.cards[0].answers[0].custom ?? null], [nextCardId, DR.b]], 'B answered normally')
  })
}
/**
 * N-M2 (b): text with a reference chip at its very end; [row, stored references, stored command, the references written
 * back (null: plain text)]. DSH's DraftReference fields are source, ref, offset, length, label, clipboardText, appearance?
 * (session | file | folder) and invalid? (a boolean); nothing else may reach setDraft.
 */
const REF_TEXT = 'FBTEST see @notes'
const refAt = (offset, length) => ({ ...chipIn(REF_TEXT), offset, length })
const STORED_CHIPS = Object.freeze([
  ['a valid chip ending at the text\'s end (control)', [chipIn(REF_TEXT)], null, [chipIn(REF_TEXT)]],
  ['a valid chip, appearance file and invalid false', [{ ...chipIn(REF_TEXT), appearance: 'file', invalid: false }], null, [{ ...chipIn(REF_TEXT), appearance: 'file', invalid: false }]],
  ['a valid chip with unknown keys', [{ ...chipIn(REF_TEXT), fbtestExtra: 'FBTEST', fbtestCount: 1 }], null, [chipIn(REF_TEXT)]],
  ['appearance not session / file / folder', [{ ...chipIn(REF_TEXT), appearance: 'fbtest-unknown' }], null, null],
  ['invalid not a boolean', [{ ...chipIn(REF_TEXT), invalid: 'yes' }], null, null],
  ['ending one past the text\'s end', [refAt(REF_TEXT.length - CHIP_TEXT.length + 1, CHIP_TEXT.length)], null, null],
  ['offset negative', [refAt(-1, CHIP_TEXT.length)], null, null],
  ['length negative', [refAt(REF_TEXT.indexOf(CHIP_TEXT), -1)], null, null],
  ['offset not an integer', [refAt(REF_TEXT.indexOf(CHIP_TEXT) + 0.5, CHIP_TEXT.length)], null, null],
  ['length not an integer', [refAt(REF_TEXT.indexOf(CHIP_TEXT), CHIP_TEXT.length - 0.5)], null, null],
  ['references not a list', 'FBTEST', null, null],
  ['command not a token string', [], 42, null],
])
/** DSH's DraftReference fields: the only keys a written reference may carry. */
const REFERENCE_KEYS = Object.freeze(['source', 'ref', 'offset', 'length', 'label', 'clipboardText', 'appearance', 'invalid'])
/** A reference as DSH reads it: invalid false is the same as no invalid. */
const asDsh = ({ invalid, ...rest }) => (invalid === true ? { ...rest, invalid } : rest)
for (const [row, references, command, written] of STORED_CHIPS) {
  deckCase('DECK-DRAFT-NM2-DT-02', row, 'N-M2: A stored with text ' + show(REF_TEXT) + ', references ' + show(references) + ', command ' + show(command) + ' → ' + (written ? 'loaded as the semantic document {text, references: ' + show(written) + '} (only DSH\'s reference fields), the chip back' : 'loaded as plain text: setDraft(the string), no chips'), async (t) => {
    const A = freeCard('A')
    const d = await seeded(t, A, storedFor(A, keptDraft(REF_TEXT, { references, command })))
    await assertDraft(d, REF_TEXT, 'the kept text loaded')
    await sleep(QUIET_MS)
    const writes = await d.setDrafts()
    assert.equal(writes.length, 1, 'one write: ' + show(writes))
    if (written === null) assert.equal(writes[0], REF_TEXT, 'written as plain text')
    else {
      const doc = writes[0]
      assert.equal(doc?.text, REF_TEXT, 'written as the semantic document: ' + show(doc))
      for (const r of doc.references ?? []) assert.deepEqual(Object.keys(r).filter((k) => !REFERENCE_KEYS.includes(k)), [], 'only DSH\'s reference fields: ' + show(r))
      assert.deepEqual((doc.references ?? []).map(asDsh), written.map(asDsh), 'the references written')
    }
    const input = await d.input()
    assert.deepEqual(input.occurrences.map(({ occurrenceId: _id, ...rest }) => asDsh(rest)), (written ?? []).map(asDsh), 'the chips')
    assert.equal(input.claim?.token ?? null, null, 'no command chip')
  })
}
/** N-M2 (c) EP of malformed stored data (whole document or a wrong type) → an empty binding. */
const STORED_WRONG = Object.freeze([
  ['JSON null', () => 'null'],
  ['a JSON string', () => '"FBTEST"'],
  ['a JSON number', () => '42'],
  ['truncated JSON', () => '{"draftKey":null,"drafts":{'],
  ['drafts null', () => JSON.stringify({ draftKey: null, drafts: null })],
  ['drafts a list', () => JSON.stringify({ draftKey: null, drafts: [keptDraft(SEEDED)] })],
  ['the kept draft null', (A) => storedFor(A, null)],
  ['the kept text a number', (A) => storedFor(A, { ...keptDraft(SEEDED), text: 42 })],
])
for (const [row, rawOf] of STORED_WRONG) {
  deckCase('DECK-DRAFT-NM2-EP-02', row, 'N-M2: localStorage holds ' + row + ' for the manager before the page loads; opened on A → nothing kept (no setDraft, the composer empty), no crash: text typed answers A', async (t) => {
    const A = freeCard('A')
    const d = await seeded(t, A, rawOf(A))
    await sleep(QUIET_MS)
    assert.deepEqual(await d.setDrafts(), [], 'nothing written')
    assert.equal((await d.input()).draft, '', 'the composer empty')
    await d.setDraft(DR.a)
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [answerBody(A, A.questions[0], [], DR.a)], 'A answered')
  })
}
