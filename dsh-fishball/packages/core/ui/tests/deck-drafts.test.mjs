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
 * R2  Adopt: a card expanded while the composer is bound to no card → the composer's draft becomes its draft, no
 *     setDraft; the composer empty and the card has a kept draft → setDraft(text), addAttachments(ids); both non-empty →
 *     the composer's text wins and the kept attachment ids are released (releaseDraftAttachment).
 * R3  Switch: another card B expanded while bound to A (still in the deck) → A's text and ids kept, the composer's ids
 *     removed (removeAttachment, NOT released), B's kept text written (setDraft, '' when none) and its ids put back
 *     (addAttachments); back to A the same way. A card shows options picked only from its own draft.
 * R4  A send while B is expanded posts only B's own draft (the owner's repro: nothing posted for B with A's label).
 * R5  An option click writes into the composer only for the bound card.
 * R6  No rebinding while an answer post is in flight; on 200 setDraft('') (if unchanged), the sent ids removed and
 *     released, bound to no card, then R2 for the next expanded card; on a refusal the card returns with its draft still
 *     in the composer (no setDraft, nothing removed).
 * R7  Skip keeps the skipped card's draft; the next card's draft comes in (setDraft('') when none); once core drops the
 *     skipped card from the frame its kept draft is discarded and its kept ids released.
 * R8  Closing the window changes nothing in the composer; sends while closed are DSH's own; reopening on the same card
 *     finds its draft as it was, no setDraft.
 * R9  A contributed (non-answerable) row in front rebinds nothing; sends are DSH's own.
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
 * Techniques: ST (switch → back, send in flight → 200 / refusal, skip → frame drop, close → reopen, reload, undo states),
 * DT (R2 composer text × kept draft; R10 phases; R11 how the card went × a kept draft; H1 phase × window × edited;
 * M1 chips × command; M2 stored fields), EP (R4 send ways; M2 malformed stored data), BVA (H1 the same text re-typed:
 * another draftRev; M1 undo back to exactly the written text).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { DECK_LIVE, deckLive } from './support/deck-live.mjs'
import { MANAGER, OTHER, RETIRED_STORE, STORE, answerBody, contributedRow, deckFrame, entryKey, free, qCard, single } from './support/deck-cards.mjs'
import { QUIET_MS, SEND_WAYS, assertDraft, assertPosts, bodiesOf, clickBackTab, closeDeck, confirmBy, deckCase, dshSaw, frontKey, openedWith, pick, pickedLabels, show, sleep, stepNext, switchTo, until, untilValue } from './support/deck-steps.mjs'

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
  deckCase('DECK-DRAFT-ST-01', 'owner repro, ' + way, 'R4/R3 (the owner\'s M1 repro): two single-choice cards with the same options; Lint picked on A (written into the composer, A shows it); B\'s tab clicked → the composer holds B\'s own (empty) draft and B shows nothing picked; ' + way + ' → nothing posted, B still in front with nothing picked; A\'s tab → A\'s draft back (Lint) and Lint picked again; Enter → A answered with Lint', async (t) => {
    const [A, B] = [choiceCard('A'), choiceCard('B')]
    const d = await deckOf(t, [A, B])
    await pick(d, [DR.labels[0]])
    let s = await until(d, (x) => x.draft === DR.labels[0])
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
    await switchFor(d, A, DR.labels[0])
    s = await until(d, (x) => pickedLabels(x).length === 1)
    assert.deepEqual(pickedLabels(s), [DR.labels[0]], 'A shows Lint picked again')
    assert.deepEqual(await d.setDrafts(), [DR.labels[0], '', DR.labels[0]], 'the pick, B\'s empty draft, A\'s draft back')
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
deckCase('DECK-DRAFT-DT-01', 'composer typed, no kept draft', 'R2: on a fresh page text and an image typed in DSH\'s composer before the window opens; opened on A (no kept draft) → adopted: no setDraft, nothing added or removed, the binding on A; Enter → A answered with that text and image', async (t) => {
  const [A, B] = [freeCard('A'), freeCard('B')]
  const d = await live.open(t)
  await d.setAttachmentParts(PARTS)
  await d.deliver(deckFrame([A, B]))
  await compose(d, DR.a, [ID.a1])
  const m = await mark(d)
  await d.openDeck()
  await assertUntouched(d, m, 'adopted')
  assert.equal((await d.input()).draft, DR.a)
  assert.equal(await boundKey(d), entryKey(A))
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(A, A.questions[0], [], DR.a, [DR.att.a1])], 'adopted draft')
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
deckCase('DECK-DRAFT-DT-01', 'both non-empty', 'R2/R6: B holds a kept draft (text and an image); A sent and held, the owner types new text meanwhile; on 200 the edited text is not cleared and the composer is bound to no card; B in front → the composer\'s text wins: no setDraft, B\'s kept image released (not added); Enter → B answered with the composer\'s text, no attachments', async (t) => {
  const { d, A, B } = await keptOnB(t)
  await compose(d, DR.a)
  await d.reply({ hold: true, status: 200, json: { ok: true } })
  const m = await mark(d)
  await d.enter()
  await untilValue(() => d.posts(), (p) => p.length === 1)
  await d.setDraft(DR.meanwhile)
  await d.release()
  const calls = await untilValue(() => since(d, m), (c) => c.released.length > 0)
  await sleep(QUIET_MS)
  assert.deepEqual(await since(d, m), { setDrafts: [], removed: [], released: [ID.b1], added: [] }, 'the composer wins, B\'s kept image released: ' + show(calls))
  assert.equal((await d.input()).draft, DR.meanwhile)
  assert.equal(await frontKey(d), entryKey(B))
  await d.reply({ status: 200, json: { ok: true } })
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(A, A.questions[0], [], DR.a), answerBody(B, B.questions[0], [], DR.meanwhile)])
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
deckCase('DECK-DRAFT-ST-09', 'pick on an unbound card', 'R5/R6: two single-choice cards; A sent with text, held; B in front, the composer still bound to A → a click on B\'s option writes nothing; on 200 B adopts the empty composer → the same click writes it (setDraft(Lint)) and Enter answers B with it', async (t) => {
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
  await assertDraft(d, DR.labels[0], 'the pick written for B')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(A, A.questions[0], [], DR.a), answerBody(B, B.questions[0], [DR.labels[0]])])
})

// ============================================================================ R7 Skip keeps the draft
for (const [row, kept] of [['B without a kept draft', false], ['B with a kept draft', true]]) {
  deckCase('DECK-DRAFT-ST-05', row, 'R7: text and an image on A, Skip on A → {id, selected: []} posted; B in front, the composer holds B\'s draft (' + (kept ? 'its text loaded and its image added' : 'setDraft(\'\')') + '), A\'s image removed (not released), A\'s text kept under A; Enter on B never answers it with A\'s text; core drops A from the frame → A\'s kept draft discarded and its image released', async (t) => {
    const { d, A, B } = kept ? await keptOnB(t) : await twoCards(t)
    await compose(d, DR.a, [ID.a1])
    const m = await mark(d)
    await confirmBy(d, () => d.clickOn('[data-fishball-deck-front] [data-fishball-deck-skip]'))
    await assertPosts(d, [answerBody(A, A.questions[0], [])], 'the skip')
    const want = kept ? DR.bKept : ''
    await assertDraft(d, want, 'B\'s draft in the composer')
    await sleep(QUIET_MS)
    assert.deepEqual(await since(d, m), { setDrafts: [want], removed: [ID.a1], released: [], added: kept ? [[ID.b1]] : [] }, 'the skip switched drafts')
    assert.equal((await keptTexts(d))[entryKey(A)], DR.a, 'A\'s text kept under A')
    await d.enter()
    await sleep(QUIET_MS)
    const bodies = await bodiesOf(d)
    assert.ok(!bodies.some((b) => b.cards?.[0]?.cardId === B.cardId && b.cards[0].answers[0].custom === DR.a), 'B answered with A\'s text: ' + show(bodies))
    if (!kept) assert.equal(bodies.length, 1, 'the blank Enter on B posted nothing')
    // Core drops A (B too once it was answered with its own kept draft).
    await d.deliver(deckFrame(kept ? [] : [B]))
    assert.deepEqual((await untilValue(() => d.attachCalls(), (c) => c.released.includes(ID.a1))).released.filter((id) => id === ID.a1), [ID.a1], 'A\'s kept image released once A left the frame')
    assert.equal(Object.hasOwn(await keptTexts(d), entryKey(A)), false, 'A\'s kept text discarded')
  })
}

// ============================================================================ R8 close and reopen
deckCase('DECK-DRAFT-ST-06', 'close and reopen', 'R8: text and an image on A; the window closed (a click outside) → nothing written or removed; Enter while closed is DSH\'s own (nothing posted); the owner edits the text; reopened on A → no setDraft, the edited text and the image as they are; B\'s tab → the edited text kept under A; back on A → it returns; Enter answers A with it and the image', async (t) => {
  const [A, B] = [freeCard('A'), freeCard('B')]
  const d = await deckOf(t, [A, B])
  await compose(d, DR.a, [ID.a1])
  const m = await mark(d)
  await closeDeck(d)
  await assertUntouched(d, m, 'closed')
  await d.enter()
  assert.equal(await dshSaw(d, 'key'), 1, 'DSH\'s own Enter while closed')
  assert.deepEqual(await bodiesOf(d), [], 'nothing posted while closed')
  const edited = DR.a + ' (edited while closed)'
  await d.setDraft(edited)
  await d.openDeck()
  assert.equal(await frontKey(d), entryKey(A), 'reopened on A')
  await assertUntouched(d, m, 'reopened')
  assert.deepEqual(await d.input().then((i) => [i.draft, i.attachmentIds]), [edited, [ID.a1]])
  await switchFor(d, B, '')
  assert.equal((await keptTexts(d))[entryKey(A)], edited, 'the edited text kept under A')
  await switchFor(d, A, edited)
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(A, A.questions[0], [], edited, [DR.att.a1])])
})

// ============================================================================ R9 a contributed row in front
deckCase('DECK-DRAFT-ST-07', 'a row in front', 'R9: two cards and a contributed row; walking to the row; text typed with the row in front → no setDraft, nothing removed; Enter is DSH\'s own (nothing posted); the last expanded card brought back → the text is its draft', async (t) => {
  const [A, B] = [freeCard('A'), freeCard('B')]
  const d = await deckOf(t, [A, B], { rows: [contributedRow('fbtest-dr-row', 'FBTEST-DR row')], rowSlot: true, width: 760 })
  await compose(d, DR.a)
  let s = await d.state()
  let last = s.deck.front.key
  for (let i = 0; i < 4 && !s.deck.front.rows.length; i++) { last = s.deck.front.key; s = await stepNext(d) }
  assert.equal(s.deck.front.rows.length, 1, 'precondition: the row in front: ' + show(s.deck.front))
  await sleep(QUIET_MS)
  const m = await mark(d)
  await d.setDraft(DR.b)
  await d.enter()
  assert.equal(await dshSaw(d, 'key'), 1, 'DSH\'s own Enter with the row in front')
  await assertUntouched(d, m, 'the row in front')
  assert.deepEqual(await bodiesOf(d), [])
  assert.equal((await d.input()).draft, DR.b)
  await switchTo(d, last)
  await assertDraft(d, DR.b, 'the text typed at the row belongs to the last expanded card ' + last)
  await confirmBy(d, () => d.enter())
  const card = [A, B].find((c) => entryKey(c) === last)
  await assertPosts(d, [answerBody(card, card.questions[0], [], DR.b)])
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
    deckCase('DECK-DRAFT-DT-03', row + (kept ? ', B kept' : ', B none'), 'R11/H1: text and an image on A (bound); A ' + row + ' and B in front → A\'s binding retired at once: setDraft(\'\'), A\'s image removed then released; then B\'s draft ' + (kept ? 'loaded (setDraft(its text), addAttachments([its image]))' : 'adopted (the empty composer, nothing more written)') + '; B is never answered with A\'s text', async (t) => {
      const { d, A, B } = kept ? await keptOnB(t) : await twoCards(t)
      await compose(d, DR.a, [ID.a1])
      const m = await mark(d)
      await d.deliver(frameOf(A, B))
      await until(d, (s) => s.deck?.front?.key === entryKey(B))
      const want = kept ? DR.bKept : ''
      await assertDraft(d, want, 'B\'s draft loaded')
      await untilValue(() => since(d, m), (c) => c.released.length > 0)
      await sleep(QUIET_MS)
      assert.deepEqual(await since(d, m), { setDrafts: kept ? ['', want] : [''], removed: [ID.a1], released: [ID.a1], added: kept ? [[ID.b1]] : [] }, row)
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
/**
 * H1 decision table: A bound (text and an image, B behind it with no kept draft), then 'prepare', then A withdrawn by a
 * live frame. 'cleared': whether A's draft is cleared and its image removed then released at once.
 */
const RETIRE = Object.freeze([
  ['phase claimed (editable)', async (d) => d.setPhase(DECK_LIVE.phase.claimed), true],
  ...HELD_PHASES.map((phase) => ['phase ' + phase + ' (not editable)', async (d) => d.setPhase(phase), false]),
  ['window closed, composer unchanged', async (d) => { await closeDeck(d) }, true],
  ['window closed, other text typed', async (d) => { await closeDeck(d); await d.setDraft(DR.meanwhile) }, false],
  ['window closed, the same text re-typed (another draftRev)', async (d) => { await closeDeck(d); await d.setDraft(DR.a) }, false],
])
for (const [row, prepare, cleared] of RETIRE) {
  deckCase('DECK-DRAFT-DT-04', row, 'H1: text and an image on A (bound), B behind with no kept draft; ' + row + '; A withdrawn by a live frame → ' + (cleared ? 'retired at once: setDraft(\'\') once, A\'s image removed then released, no expansion awaited' : 'nothing cleared, removed or released (A\'s text and image stay in the composer)'), async (t) => {
    const { d, B } = await twoCards(t)
    await compose(d, DR.a, [ID.a1])
    await prepare(d)
    const draft = (await d.input()).draft
    const m = await mark(d)
    await d.deliver(deckFrame([B]))
    if (cleared) await untilValue(() => since(d, m), (c) => c.released.length > 0)
    await sleep(QUIET_MS)
    assert.deepEqual(await since(d, m), cleared ? CLEARED_A : NOTHING, row)
    assert.deepEqual(await d.input().then((i) => [i.draft, i.attachmentIds]), cleared ? ['', []] : [draft, [ID.a1]], 'the composer after the retirement')
  })
}
deckCase('DECK-DRAFT-ST-10', 'edited while closed, adopted', 'H1: text and an image on A (bound); the window closed and other text typed; A withdrawn (nothing cleared); reopened on B → B adopts the composer\'s content as it is (no setDraft, nothing removed, added or released); Enter answers B with the typed text and the image', async (t) => {
  const { d, B } = await twoCards(t)
  await compose(d, DR.a, [ID.a1])
  await closeDeck(d)
  await d.setDraft(DR.meanwhile)
  const m = await mark(d)
  await d.deliver(deckFrame([B]))
  await d.openDeck()
  assert.equal(await frontKey(d), entryKey(B), 'reopened on B')
  await assertUntouched(d, m, 'B adopts the composer\'s content')
  assert.equal(await boundKey(d), entryKey(B), 'bound to B')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(B, B.questions[0], [], DR.meanwhile, [DR.att.a1])], 'B answered with the composer\'s content')
})
/** H1 with A's own answer post in flight when A is withdrawn: the route's answer × whether the owner edited meanwhile. */
const IN_FLIGHT_GONE = Object.freeze([
  ['taken', Object.freeze({ status: 200, json: Object.freeze({ ok: true }) }), false, CLEARED_A],
  ['refused', DR.refused, false, CLEARED_A],
  ['refused, edited meanwhile', DR.refused, true, NOTHING],
])
for (const [row, answer, edited, want] of IN_FLIGHT_GONE) {
  deckCase('DECK-DRAFT-ST-11', row, 'H1: text and an image on A; A sent, the route holding the answer; A withdrawn by a live frame meanwhile → nothing touched while the post is in flight' + (edited ? '; the owner types other text' : '') + '; the post ' + row.split(',')[0] + ' → ' + (want === NOTHING ? 'nothing cleared, removed or released; the typed text and the image stay' : 'setDraft(\'\') once, the image removed and released once'), async (t) => {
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
    if (edited) assert.deepEqual(await d.input().then((i) => [i.draft, i.attachmentIds]), [DR.meanwhile, [ID.a1]], 'the typed text stays')
  })
}

// ============================================================================ M2 the stored binding
deckCase('DECK-DRAFT-ST-12', 'stored binding', 'M2/H3: two single-choice cards; opened on A → localStorage "fishball-asks:drafts.<manager>" holds {draftKey: A, drafts: {}}; Lint picked on A and an image attached; B\'s tab → {draftKey: B, drafts: {A: {text: "Lint", references: [], command: null, picks: [0]}}} and no attachment id stored; nothing in the old sessionStorage keys; the open state still in sessionStorage', async (t) => {
  const { d, A, B } = await twoCards(t, choiceCard)
  assert.deepEqual(await bindingOf(d), { draftKey: entryKey(A), drafts: {} }, 'bound to A, nothing kept')
  await pick(d, [DR.labels[0]])
  await assertDraft(d, DR.labels[0], 'the pick written')
  await d.setAttachments([ID.a1])
  await switchFor(d, B, '')
  assert.deepEqual(await bindingOf(d), { draftKey: entryKey(B), drafts: { [entryKey(A)]: keptDraft(DR.labels[0], { picks: [0] }) } }, 'A\'s draft kept with its pick')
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
deckCase('DECK-DRAFT-ST-14', 'another manager session', 'M2: manager M: text and an image on A, B\'s tab (A\'s image kept with A); another conversation\'s binding stored (C kept); the manager becomes that session (its frame, the page switched to it; the composer empty: B\'s draft) → A\'s kept image released, M\'s stored texts untouched; C expanded → its stored kept text loaded', async (t) => {
  const { d, A, B } = await twoCards(t)
  await compose(d, DR.a, [ID.a1])
  await switchFor(d, B, '')
  const C = qCard([free('q', 'FBTEST-DR C?')], { sessionId: OTHER })
  await d.run('localStorage.setItem(' + JSON.stringify(STORE.drafts(OTHER)) + ', ' + JSON.stringify(JSON.stringify({ draftKey: null, drafts: { [entryKey(C)]: keptDraft(SEEDED) } })) + '), true')
  const m = await mark(d)
  await d.deliver(deckFrame([C], undefined, OTHER))
  await d.switchSession(OTHER)
  assert.deepEqual((await untilValue(() => since(d, m), (c) => c.released.length > 0)).released, [ID.a1], 'A\'s kept image released')
  assert.equal((await keptTexts(d))[entryKey(A)], DR.a, 'M\'s kept text stays stored')
  if (!(await d.state()).deck) await d.openDeck()
  assert.equal(await frontKey(d), entryKey(C), 'C in front')
  await assertDraft(d, SEEDED, 'C\'s stored kept text loaded')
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
/**
 * Page-side: dispatch one gesture on DSH's editor and answer {prevented, reached}: whether it was default-prevented and
 * whether it reached the editor itself (a capture-phase stop on the composer card never lets it reach the target).
 * init.mod stands for the platform's Mod key (Meta on macOS, Control elsewhere).
 */
const GESTURE = String(function gesture(seat, selector, type, init) {
  const editor = document.getElementById(seat).querySelector(selector)
  const mod = /Mac|iP(hone|ad|od)/.test(navigator.platform) ? 'metaKey' : 'ctrlKey'
  const options = { bubbles: true, cancelable: true, composed: true, ...init }
  if (options.mod) { delete options.mod; options[mod] = true }
  let reached = false
  const seen = () => { reached = true }
  editor.addEventListener(type, seen)
  const event = type === 'keydown' ? new KeyboardEvent(type, options) : new InputEvent(type, options)
  editor.dispatchEvent(event)
  editor.removeEventListener(type, seen)
  return { prevented: event.defaultPrevented, reached }
})
/** The undo and redo gestures [name, type, init], and a plain key that is neither. */
const UNDO = Object.freeze([
  ['Mod+Z', 'keydown', { key: 'z', code: 'KeyZ', mod: true }],
  ['beforeinput historyUndo', 'beforeinput', { inputType: 'historyUndo' }],
])
const REDO = Object.freeze([
  ['Mod+Shift+Z', 'keydown', { key: 'Z', code: 'KeyZ', mod: true, shiftKey: true }],
  ['Ctrl+Y', 'keydown', { key: 'y', code: 'KeyY', ctrlKey: true }],
  ['beforeinput historyRedo', 'beforeinput', { inputType: 'historyRedo' }],
])
const PLAIN_KEY = Object.freeze([['z', 'keydown', { key: 'z', code: 'KeyZ' }]])
const gestureOn = (d, type, init) => d.run('(' + GESTURE + ')(' + [DECK_LIVE.ids.composer, DECK_LIVE.composer.input, type, init].map((v) => JSON.stringify(v)).join(', ') + ')')
/** Assert each gesture of 'list' is stopped (never reaches the editor; a keydown default-prevented) or passes through. */
async function assertGestures(d, list, stopped, note) {
  for (const [name, type, init] of list) {
    const got = await gestureOn(d, type, init)
    assert.equal(got.reached, !stopped, note + ': ' + name + (stopped ? ' stopped' : ' passes through') + ': ' + show(got))
    if (type === 'keydown') assert.equal(got.prevented, stopped, note + ': ' + name + ' default-prevented')
  }
}
deckCase('DECK-DRAFT-ST-15', 'undo isolation', 'M1 (ST): opened on A, nothing written by the deck → undo and redo pass; B given a kept text, back on A (the deck wrote \'\') → undo stopped; B\'s tab (the deck wrote its kept text) → undo and redo stopped; the owner types → both pass; the owner\'s text back to exactly the written one (another revision) → undo stopped, redo passes; Enter answers B (200, setDraft(\'\')) → undo stopped while still empty; the owner types → undo passes; a plain "z" always passes', async (t) => {
  const { d, A, B } = await twoCards(t)
  await assertGestures(d, [...UNDO, ...REDO, ...PLAIN_KEY], false, 'no deck write yet')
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