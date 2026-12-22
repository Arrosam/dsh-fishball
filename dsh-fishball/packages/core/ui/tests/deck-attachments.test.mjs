/**
 * Images and files from DSH's composer ride with a card answer (the owner's send-back, 2026-12-11, UI-5), black box in
 * the live deck page (./support/deck-live.mjs: the scripted session input's attachmentIds, a stand-in of DSH's
 * conversation service — serializeDraftAttachments(ids) → {attachments: SubmitAttachment[]}, releaseDraftAttachment(id)
 * — and inputActions.removeAttachment(id), all recorded), from the requirements alone.
 * UI-5 While a card is expanded, a send from DSH's composer (Enter or its send button) with text AND attachments posts ONE
 *      answer {cards: [{cardId, answers: [{id, selected, custom?}]}], attachments: [the serialized parts, in order]};
 *      without attachments the body has no attachments field. After 200 {ok: true}: setDraft('') (when the draft is
 *      unchanged) and every SENT attachment leaves the composer: removeAttachment(id) and releaseDraftAttachment(id)
 *      for each; attachments added after the send stay. A refusal removes nothing (the card comes back with it). A
 *      rejecting serializeDraftAttachments posts nothing: the card stays expanded in front, draft and attachments stay.
 *      Blank text with attachments only is swallowed (nothing posted); with no card expanded a send is DSH's own.
 * Techniques: DT (text × attachments × send way → body and clean-up), EP (part kinds and orders; refusals), ST (held
 * post → attachment added / draft edited → accepted; refused → resent; serialization rejected → recovered).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { deckLive } from './support/deck-live.mjs'
import { answerBody, deckFrame, entryKey, freeCards } from './support/deck-cards.mjs'
import { QUIET_MS, SEND_WAYS, assertNoPost, assertPosts, closeDeck, confirmBy, deckCase, dshSaw, openedWith, sendAgain, show, sleep, until, untilValue } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())
const opened = openedWith(live)

/** Test data: draft attachment ids and the SubmitAttachment parts DSH's conversation service serializes for them. */
const ATT = Object.freeze({
  png: Object.freeze({ id: 'fbtest-att-png', part: Object.freeze({ type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=', name: 'fbtest-shot.png' }) }),
  jpeg: Object.freeze({ id: 'fbtest-att-jpeg', part: Object.freeze({ type: 'image', mediaType: 'image/jpeg', data: '/9j/4AAQSkZJRg==' }) }),
  file: Object.freeze({ id: 'fbtest-att-file', part: Object.freeze({ type: 'file', receiptId: 'fbtest-receipt-1' }) }),
  late: Object.freeze({ id: 'fbtest-att-late', part: Object.freeze({ type: 'file', receiptId: 'fbtest-receipt-late' }) }),
  words: 'FBTEST see the screenshot',
})
const partsOf = (list) => Object.fromEntries(list.map((a) => [a.id, a.part]))
const ALL = [ATT.png, ATT.jpeg, ATT.file, ATT.late]
/** Two free-text cards, the first expanded; DSH's draft `draft`, the attachments `list` in the composer. */
async function attachedWith(t, { draft = ATT.words, list = [ATT.png], ...options } = {}) {
  const cards = freeCards(2, 'FBTEST-ATT')
  const d = await opened(t, deckFrame(cards), options)
  await d.setAttachmentParts(partsOf(ALL))
  await d.setDraft(draft)
  await d.setAttachments(list.map((a) => a.id))
  return { d, cards, card: cards[0], q: cards[0].questions[0] }
}
/** The input's attachment ids now. */
const attachedIds = async (d) => (await d.input()).attachmentIds
/** Assert every id of `ids` left the composer (removeAttachment and releaseDraftAttachment, each once) and only those. */
async function assertLeft(d, ids, note) {
  const calls = await untilValue(() => d.attachCalls(), (c) => c.removed.length >= ids.length && c.released.length >= ids.length)
  assert.deepEqual([...calls.removed].sort(), [...ids].sort(), note + ': removeAttachment for each sent attachment')
  assert.deepEqual([...calls.released].sort(), [...ids].sort(), note + ': releaseDraftAttachment for each sent attachment')
}
/** Assert no attachment left the composer (nothing removed, nothing released) after a quiet wait. */
async function assertNoneLeft(d, ids, note) {
  await sleep(QUIET_MS)
  const calls = await d.attachCalls()
  assert.deepEqual([calls.removed, calls.released], [[], []], note + ': nothing removed or released')
  assert.deepEqual(await attachedIds(d), ids, note + ': the attachments stay in the composer')
}

// ============================================================================ DT: text × attachments × send way
const SENDS = Object.freeze([
  ['one image', [ATT.png]],
  ['image, file, image (order kept)', [ATT.png, ATT.file, ATT.jpeg]],
  ['a file only', [ATT.file]],
])
for (const [row, list] of SENDS) {
  for (const [way, press] of SEND_WAYS) {
    deckCase('DECK-ATTACH-DT-01', row + ', ' + way, 'UI-5: a card expanded, text and ' + row + ' in DSH\'s composer, sent by ' + way + ' → the ids serialized through DSH\'s conversation service in composer order; ONE POST {cards: [the one answer], attachments: [those parts, in order]}; DSH\'s handler never sees it; on 200: setDraft(\'\'), removeAttachment and releaseDraftAttachment for every sent id, the composer left without them, the card gone', async (t) => {
      const x = await attachedWith(t, { list })
      const s = await confirmBy(x.d, () => press(x.d))
      await assertPosts(x.d, [answerBody(x.card, x.q, [], ATT.words, list.map((a) => a.part))], row)
      assert.deepEqual((await x.d.attachCalls()).serialized.at(-1), list.map((a) => a.id), 'serialized the composer\'s ids in order')
      assert.equal(await x.d.dsh().then((g) => g.length), 0, 'DSH\'s own handler saw the send')
      assert.notEqual(s.deck?.front?.key, entryKey(x.card), 'the card left')
      assert.deepEqual(await untilValue(() => x.d.setDrafts(), (v) => v.length > 0), [''], 'the draft cleared through setDraft(\'\')')
      await assertLeft(x.d, list.map((a) => a.id), row)
      assert.deepEqual(await attachedIds(x.d), [], 'the composer holds no sent attachment')
    })
  }
}
deckCase('DECK-ATTACH-DT-01', 'no attachment', 'UI-5 (unchanged rule): text only → the POST body has NO attachments field; nothing removed or released', async (t) => {
  const x = await attachedWith(t, { list: [] })
  await confirmBy(x.d, () => x.d.enter())
  await assertPosts(x.d, [answerBody(x.card, x.q, [], ATT.words)], 'text only')
  const [body] = (await x.d.posts()).map((p) => p.body)
  assert.equal(Object.hasOwn(body, 'attachments'), false, 'no attachments field: ' + show(body))
  const calls = await x.d.attachCalls()
  assert.deepEqual([calls.removed, calls.released], [[], []])
})
for (const [way, press, kind] of [['Enter', (d) => d.keydown(), 'key'], ['the send button', (d) => d.clickSend(), 'click']]) {
  for (const [row, draft] of [['empty', ''], ['spaces', '   ']]) {
    deckCase('DECK-ATTACH-BVA-01', row + ' text, ' + way, 'UI-5 (unchanged rule): a card expanded, ' + row + ' text with an image attached, sent by ' + way + ' → swallowed: nothing posted, DSH\'s handler never sees it, the card stays, nothing removed or released', async (t) => {
      const x = await attachedWith(t, { draft, list: [ATT.png] })
      await press(x.d)
      assert.equal(await dshSaw(x.d, kind), 0, 'DSH saw it')
      await assertNoPost(x.d, row)
      assert.equal((await x.d.state()).deck.front.key, entryKey(x.card), 'the card stays')
      await assertNoneLeft(x.d, [ATT.png.id], row)
    })
  }
}
deckCase('DECK-ATTACH-EP-01', 'no card expanded', 'UI-5: the window closed (a click outside; the owner\'s empty chat draft in the composer), then chat text and an image in DSH\'s composer, Enter and the send button → DSH\'s own: its handlers see both, nothing serialized by the deck, nothing posted, nothing removed or released', async (t) => {
  // Chat and question drafts are separate (the owner's confirmed decision): the chat draft is composed after the close.
  const x = await attachedWith(t, { draft: '', list: [] })
  await closeDeck(x.d)
  await x.d.setDraft(ATT.words)
  await x.d.setAttachments([ATT.png.id])
  await x.d.enter()
  await x.d.clickSend()
  assert.equal(await dshSaw(x.d, 'key'), 1)
  assert.equal(await dshSaw(x.d, 'click'), 1)
  await assertNoPost(x.d, 'closed')
  assert.deepEqual((await x.d.attachCalls()).serialized.filter((ids) => ids.length > 0), [], 'the deck serialized the draft\'s attachments')
  await assertNoneLeft(x.d, [ATT.png.id], 'closed')
})

// ============================================================================ ST: refusals, serialization, late changes
/** [row, reply, uncertain: no answer, so it is sent again by the deck's Retry with the identical body (sendAgain)]. */
const REFUSALS = Object.freeze([
  ['409 images-unsupported', { status: 409, json: { ok: false, code: 'images-unsupported' } }, false],
  ['400 invalid-arguments', { status: 400, json: { ok: false, code: 'invalid-arguments' } }, false],
  ['no answer (network)', { network: true }, true],
])
for (const [row, reply, uncertain] of REFUSALS) {
  deckCase('DECK-ATTACH-ST-01', row, 'UI-5: text and two attachments sent; the route refuses (' + row + ') → the card comes back in front with a refusal line; nothing removed or released, no setDraft, draft and attachments stay; sent again' + (uncertain ? ' (by the offered Retry)' : '') + ' once the route accepts → the same body again, then the attachments leave', async (t) => {
    const list = [ATT.png, ATT.file]
    const x = await attachedWith(t, { list })
    await x.d.reply(reply)
    await x.d.enter()
    const s = await until(x.d, (y) => y.deck?.front?.key === entryKey(x.card) && (y.deck?.front?.refused ?? []).length > 0)
    assert.equal(s.deck.front.key, entryKey(x.card), 'the card is back in front')
    assert.equal(s.deck.front.refused.length, 1, 'with the refusal')
    const body = answerBody(x.card, x.q, [], ATT.words, list.map((a) => a.part))
    await assertPosts(x.d, [body], row)
    await assertNoneLeft(x.d, list.map((a) => a.id), row)
    assert.deepEqual(await x.d.setDrafts(), [], 'nothing cleared')
    assert.equal((await x.d.input()).draft, ATT.words)
    await x.d.reply({ status: 200, json: { ok: true } })
    await sendAgain(x.d, uncertain)
    await assertPosts(x.d, [body, body], 'resent')
    await assertLeft(x.d, list.map((a) => a.id), 'accepted')
  })
}
deckCase('DECK-ATTACH-ST-02', 'serialization rejects', 'UI-5: DSH\'s serializeDraftAttachments rejects (a file still uploading) → nothing posted, the card stays expanded in front, the draft and the attachments stay, nothing removed or released; once it serializes again, Enter posts the answer with the attachments', async (t) => {
  const list = [ATT.png, ATT.file]
  const x = await attachedWith(t, { list })
  await x.d.rejectSerialize(true)
  await x.d.enter()
  await untilValue(() => x.d.attachCalls(), (c) => c.serialized.length > 0)
  await assertNoPost(x.d, 'rejected')
  const s = await x.d.state()
  assert.equal(s.deck?.front?.key, entryKey(x.card), 'the card stays expanded in front')
  assert.equal(s.draft, ATT.words, 'the draft stays')
  assert.deepEqual(await x.d.setDrafts(), [])
  await assertNoneLeft(x.d, list.map((a) => a.id), 'rejected')
  await x.d.rejectSerialize(false)
  await confirmBy(x.d, () => x.d.enter())
  await assertPosts(x.d, [answerBody(x.card, x.q, [], ATT.words, list.map((a) => a.part))], 'serialized again')
  await assertLeft(x.d, list.map((a) => a.id), 'serialized again')
})
deckCase('DECK-ATTACH-ST-03', 'attached after the send', 'UI-5: text and an image sent, the route holding the answer; meanwhile the owner attaches a file → on 200 only the sent image leaves (removeAttachment / releaseDraftAttachment), the later file stays in the composer', async (t) => {
  const x = await attachedWith(t, { list: [ATT.png] })
  await x.d.reply({ hold: true, status: 200, json: { ok: true } })
  await x.d.enter()
  await untilValue(() => x.d.posts(), (p) => p.length === 1)
  await x.d.setAttachments([ATT.png.id, ATT.late.id])
  await x.d.release()
  await assertLeft(x.d, [ATT.png.id], 'accepted')
  await sleep(QUIET_MS)
  const calls = await x.d.attachCalls()
  assert.deepEqual([calls.removed, calls.released], [[ATT.png.id], [ATT.png.id]], 'only the sent attachment left')
  assert.deepEqual(await attachedIds(x.d), [ATT.late.id], 'the later attachment stays')
})
deckCase('DECK-ATTACH-ST-04', 'draft edited meanwhile', 'UI-5: text and an image sent, the route holding the answer; meanwhile the owner edits the draft → on 200 the draft is not cleared (as before), but the sent image still leaves the composer', async (t) => {
  const x = await attachedWith(t, { list: [ATT.png] })
  await x.d.reply({ hold: true, status: 200, json: { ok: true } })
  await x.d.enter()
  await untilValue(() => x.d.posts(), (p) => p.length === 1)
  await x.d.setDraft('FBTEST typed meanwhile')
  await x.d.release()
  await assertLeft(x.d, [ATT.png.id], 'accepted')
  await sleep(QUIET_MS)
  assert.deepEqual(await x.d.setDrafts(), [], 'the edited draft was cleared')
  assert.equal((await x.d.input()).draft, 'FBTEST typed meanwhile')
})

// ============================================================================ C-R5: an answer that takes no files
/** Core refuses a direct answer with files: `reason: 'files-not-taken'` beside the code (the review of f08cff6b0, R5). */
const NOT_TAKEN = Object.freeze({ status: 400, json: { ok: false, code: 'invalid-arguments', reason: 'files-not-taken' } })
const SAYS = Object.freeze({
  en: [/\bfiles?\b[^.]*\bcannot be sent\b/i, /\btext only\b/i, /\btask\W+s own view\b/i],
  zh: [/不能带附件/, /只发送文字/, /任务自己的页面/],
})
for (const [lang, words] of Object.entries(SAYS)) {
  deckCase('C-R5-DT-01', lang, 'text and a file sent, refused as files-not-taken → the card is back in front and says that files cannot be sent with this answer, to send text only or to add them in the task\'s own view; draft and file stay; the file removed, the text alone is accepted', async (t) => {
    const x = await attachedWith(t, { list: [ATT.file], lang })
    await x.d.reply(NOT_TAKEN)
    await x.d.enter()
    const s = await until(x.d, (y) => y.deck?.front?.key === entryKey(x.card) && (y.deck?.front?.refused ?? []).length > 0)
    assert.equal(s.deck.front.refused.length, 1, 'one refusal line')
    for (const word of words) assert.match(show(s.deck.front.refused[0]), word)
    await assertNoneLeft(x.d, [ATT.file.id], lang)
    assert.equal((await x.d.input()).draft, ATT.words, 'the draft is kept')
    await x.d.setAttachments([])
    await x.d.reply({ status: 200, json: { ok: true } })
    await x.d.enter()
    await assertPosts(x.d, [answerBody(x.card, x.q, [], ATT.words, [ATT.file.part]), answerBody(x.card, x.q, [], ATT.words)], lang)
  })
}
