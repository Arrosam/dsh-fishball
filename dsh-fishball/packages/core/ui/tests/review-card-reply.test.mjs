/**
 * The unified card reply (the owner's review-card-reply v2, 2026-12-15), black box in the live deck page
 * (./support/deck-live.mjs), from the requirements alone:
 * U1 a click on an option of a single-choice review or approval card only SELECTS it: no request, the composer's visible
 *    text unchanged; the selection rides as an invisible mark (U+2060 WORD JOINER) in DSH's draft. A plain question
 *    writes the option's label as editable text instead (the owner's ruling, 2026-12-15, correcting the reading that
 *    marked every question; ask-text-pick.test.mjs), so the U7 rows use a review card (an approval's Allow once is never
 *    restored: approval-card-choice.test.mjs) and the U8 row an approval.
 * U2 only a send (Enter or DSH's Send button) posts, exactly ONE answer: the selected option plus the text (if any).
 * U3 the mark never reaches the posted answer, nor a chat message; pasted or copied text never carries it in or out.
 * U4 a needsNote option without text is held back with "“A” needs text" / "「A」需填写文字"; nothing posted. Text with no
 *    option on a review card is its Send back (the owner's second ruling, 2026-12-15: a send without the mark is the
 *    rejection; accept-only-mark.test.mjs covers it for both card kinds).
 * U5 a review card's note has no length cap: 500, 501 and 620 code points (astral and multibyte too) post complete with
 *    the selected option; a double send posts once; a refused post brings the card back with its selection and text.
 * U6 deleting the mark clears the accepting selection (over text the send is then the rejection); an IME composition is never written into (the click selects nothing then).
 * U7 while the mark is in the draft the selection holds: after a reload that restores the draft with its mark, and after
 *    an undo that brings a deleted mark back (a redo that deletes it again clears it again); mark and selection go together.
 * U8 the mark is no typed content: Skip over a draft holding only the mark skips at once, without its confirmation.
 * Techniques: ST (select → type → send), DT (send way × draft), BVA (500 / 501 / 620 characters, astral), EP (paste, copy, IME).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { ASKED, approvalCard } from './support/approval-card.mjs'
import { deckLive } from './support/deck-live.mjs'
import { HOOK, REVIEW, REVIEW_SOURCE, WORDS, answerBody, deckFrame, entryKey, free, projectedCard, qCard, reviewCard, single } from './support/deck-cards.mjs'
import { QUIET_MS, REDO, SEND_WAYS, UNDO, assertNoPost, assertPosts, bodiesOf, closeDeck, confirmBy, deckCase, dshSaw, gestureOn, openedWith, pick, pickedLabels, show, sleep, until, untilValue } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())
const opened = openedWith(live)

/** Test data. */
const MARK = WORDS.mark
const NOTE = 'FBTEST 版本号用 3.2.0'
const [ACCEPT, BACK] = [REVIEW.option.final, REVIEW.option.sendBack]
/** A Task Board review card as projected (two options, choiceRequired, 退回 needsNote); card answers have no length bound. */
function review(id = 'fbtest-rcr') {
  return reviewCard(id, 'FBTEST-RCR task')
}
const nextCard = () => qCard([free('q', 'FBTEST-RCR next?')])
const visible = (draft) => draft.split(MARK).join('')
const marks = (draft) => draft.split(MARK).length - 1
/** Every posted body holds no mark (U3). */
async function assertNoMarkPosted(d, note) {
  const text = JSON.stringify(await bodiesOf(d))
  assert.equal(text.includes(MARK) || text.includes('\\u2060'), false, note + ': the mark reached a posted answer: ' + text)
}
/** Click 'label' and wait until it alone is selected. */
async function select(d, label) {
  await pick(d, [label])
  return until(d, (s) => show(pickedLabels(s)) === show([label]))
}
const front = (d, card) => until(d, (s) => s.deck?.front?.key === entryKey(card))

for (const [way, send] of SEND_WAYS) {
  deckCase('RCR-ST-01', 'accept with a note, ' + way, 'U1/U2/U3: a review card; ' + ACCEPT + ' clicked → no request, the draft empty to the eye (one mark); the note typed; sent by ' + way + ' → ONE POST {selected: [' + ACCEPT + '], custom: the note} without the mark; DSH\'s own handler never ran', async (t) => {
    const card = review()
    const d = await opened(t, deckFrame([card, nextCard()]), { lang: 'zh' })
    let s = await select(d, ACCEPT)
    assert.deepEqual([visible(s.draft), marks(s.draft)], ['', 1], 'selected: nothing visible, one mark')
    await assertNoPost(d, 'the click')
    await d.setDraft(s.draft + NOTE)
    s = await until(d, (x) => x.draft.endsWith(NOTE))
    assert.deepEqual(pickedLabels(s), [ACCEPT], 'typing never changes the selection')
    await confirmBy(d, () => send(d))
    await assertPosts(d, [answerBody(card, card.questions[0], [ACCEPT], NOTE)], way)
    await assertNoMarkPosted(d, way)
    assert.equal(await dshSaw(d, 'key') + await dshSaw(d, 'click'), 0, 'DSH\'s own handler ran')
    assert.equal(await d.submits(), 0)
  })
  deckCase('RCR-DT-01', 'send back needs a note, ' + way, 'U4: a review card; ' + BACK + ' clicked, no text → the line "「' + BACK + '」需填写文字"; sent by ' + way + ' → nothing posted, the card stays; text typed → the line gone; sent → ONE POST {selected: [' + BACK + '], custom}', async (t) => {
    const card = review()
    const d = await opened(t, deckFrame([card, nextCard()]), { lang: 'zh' })
    let s = await select(d, BACK)
    s = await until(d, (x) => (x.deck.front.noteNeeded ?? []).length === 1)
    assert.deepEqual(s.deck.front.noteNeeded, [WORDS.noteNeeded.zh(BACK)])
    await send(d)
    await assertNoPost(d, BACK + ' without text')
    s = await d.state()
    assert.equal(s.deck.front.key, entryKey(card), 'the card stays')
    assert.deepEqual(pickedLabels(s), [BACK], 'still selected')
    await d.setDraft(s.draft + NOTE)
    s = await until(d, (x) => (x.deck.front.noteNeeded ?? []).length === 0)
    assert.deepEqual(s.deck.front.noteNeeded, [])
    await confirmBy(d, () => send(d))
    await assertPosts(d, [answerBody(card, card.questions[0], [BACK], NOTE)], way)
    await assertNoMarkPosted(d, way)
  })
  deckCase('RCR-DT-02', 'text without an option, ' + way, 'U4 (the owner\'s second ruling, 2026-12-15): a review card; text typed, nothing clicked → no choice line, ' + BACK + ' shows selected; sent by ' + way + ' → ONE POST {selected: [' + BACK + '], custom: the text}, never a chat message', async (t) => {
    const card = review()
    const d = await opened(t, deckFrame([card, nextCard()]), { lang: 'zh' })
    await d.setDraft(NOTE)
    const s = await until(d, (x) => pickedLabels(x).length === 1)
    assert.deepEqual([s.deck.front.choiceNeeded, pickedLabels(s)], [[], [BACK]])
    await confirmBy(d, () => send(d))
    await assertPosts(d, [answerBody(card, card.questions[0], [BACK], NOTE)], way)
    assert.equal(await dshSaw(d, 'key') + await dshSaw(d, 'click'), 0, 'not a chat message')
  })
}

/** BVA of the removed length cap: [row, note]. The complete note posts; no length hook or hint exists. */
const LONG_NOTES = Object.freeze([
  ['500 characters', 'x'.repeat(500)],
  ['501 characters', 'x'.repeat(501)],
  ['501 astral characters (1002 UTF-16 units)', '🚀'.repeat(501)],
  ['620 mixed multibyte/astral characters', '退回 🚀'.repeat(155)],
])
const noTooLongHook = (d) => d.run('document.querySelector(' + JSON.stringify(HOOK.removedTooLong) + ') === null')
for (const [row, note] of LONG_NOTES) {
  deckCase('RCR-BVA-01', row, 'U5: a review card (no length cap); ' + ACCEPT + ' clicked and a note of ' + row + ' (plus the mark) → ONE POST {selected: [' + ACCEPT + '], custom: the complete note}, no length hint or hook', async (t) => {
    const card = review('fbtest-rcr-' + row.length)
    const d = await opened(t, deckFrame([card, nextCard()]), { lang: 'zh' })
    const s0 = await select(d, ACCEPT)
    await d.setDraft(s0.draft + note)
    assert.equal(await noTooLongHook(d), true, row + ': no too-long hook')
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [answerBody(card, card.questions[0], [ACCEPT], note)], row)
  })
}
deckCase('RCR-BVA-02', '620 mixed characters, send back', 'U5: a review card (no length cap); ' + BACK + ' clicked and a 620-code-point multibyte/astral reason typed → ONE POST {selected: [' + BACK + '], custom: the complete reason}, no length hint or hook', async (t) => {
  const card = review('fbtest-rcr-back-long')
  const d = await opened(t, deckFrame([card, nextCard()]), { lang: 'zh' })
  await select(d, BACK)
  const reason = '退回 🚀'.repeat(155)
  await d.setDraft(reason)
  assert.equal(await noTooLongHook(d), true, 'no too-long hook')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(card, card.questions[0], [BACK], reason)], 'send back 620')
})

deckCase('RCR-ST-02', 'double send posts once', 'U5: a review card, ' + ACCEPT + ' clicked; the route holds the post; the Send button clicked twice and Enter pressed twice → exactly one POST; released → the card gone', async (t) => {
  const card = review()
  const d = await opened(t, deckFrame([card, nextCard()]))
  await select(d, ACCEPT)
  await d.reply({ hold: true, status: 200, json: { ok: true } })
  await d.clickSend()
  await d.clickSend()
  await d.enter()
  await d.enter()
  await untilValue(() => d.posts(), (p) => p.length > 0)
  await sleep(QUIET_MS)
  assert.equal((await d.posts()).length, 1, 'one POST')
  await d.release()
  await assertPosts(d, [answerBody(card, card.questions[0], [ACCEPT])], 'one answer')
  assert.equal(await dshSaw(d, 'key') + await dshSaw(d, 'click'), 0, 'no chat message')
})

deckCase('RCR-ST-03', 'refused: selection and text back', 'U5: a review card, ' + BACK + ' clicked with a reason; the route refuses (409) → the card back in front with ' + BACK + ' still selected and the reason in the draft; sent again after the route accepts → the same body again', async (t) => {
  const card = review()
  const d = await opened(t, deckFrame([card, nextCard()]))
  const s0 = await select(d, BACK)
  await d.setDraft(s0.draft + NOTE)
  await until(d, (x) => x.draft.endsWith(NOTE))
  await d.reply({ hold: true, status: 409, json: { ok: false, code: 'FBTEST_CODE' } })
  await d.enter()
  await until(d, (x) => x.deck?.front?.key !== entryKey(card))
  await d.release()
  const s = await until(d, (x) => x.deck?.front?.key === entryKey(card) && (x.deck.front.refused ?? []).length > 0)
  // Send back carries no mark (the owner's second ruling, 2026-12-15): only an accepting pick puts one in the draft.
  assert.deepEqual([pickedLabels(s), visible(s.draft), marks(s.draft)], [[BACK], NOTE, 0], 'the selection and the text are back')
  await d.reply({ status: 200, json: { ok: true } })
  await confirmBy(d, () => d.enter())
  const body = answerBody(card, card.questions[0], [BACK], NOTE)
  await assertPosts(d, [body, body], 'resent')
})

deckCase('RCR-ST-04', 'the mark deleted', 'U6 (the owner\'s second ruling, 2026-12-15): a review card, ' + ACCEPT + ' clicked, a note typed; the mark deleted from the draft (the note alone) → ' + ACCEPT + ' no longer selected, ' + BACK + ' shows selected, no choice line; Enter → ONE POST {selected: [' + BACK + '], custom: the note}', async (t) => {
  const card = review()
  const d = await opened(t, deckFrame([card, nextCard()]), { lang: 'zh' })
  await select(d, ACCEPT)
  await d.setDraft(NOTE)
  const s = await until(d, (x) => show(pickedLabels(x)) === show([BACK]))
  assert.deepEqual([pickedLabels(s), s.deck.front.choiceNeeded], [[BACK], []])
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(card, card.questions[0], [BACK], NOTE)], 'the note alone is the Send back')
})

deckCase('RCR-EP-01', 'IME composition', 'U6: a review card; DSH\'s editor composing (IME) → a click on ' + ACCEPT + ' inserts nothing and selects nothing; the composition ended → the click selects it with one mark', async (t) => {
  const card = review()
  const d = await opened(t, deckFrame([card, nextCard()]))
  await d.setComposing(true)
  await pick(d, [ACCEPT])
  await sleep(QUIET_MS)
  let s = await d.state()
  assert.deepEqual([pickedLabels(s), s.draft, await d.inserts()], [[], '', []], 'nothing written into the composition')
  await d.setComposing(false)
  s = await select(d, ACCEPT)
  assert.equal(marks(s.draft), 1)
})

/** Page-side: dispatch a paste of 'text' (text/plain) on DSH's editor; answers whether it was default-prevented. */
const PASTE = String(function paste(text) {
  const editor = document.querySelector('[data-composer-input]')
  const data = new DataTransfer()
  data.setData('text/plain', text)
  const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
  editor.dispatchEvent(event)
  return event.defaultPrevented
})
deckCase('RCR-EP-02', 'paste carries no mark', 'U3/U6: a review card, ' + ACCEPT + ' clicked; text holding two marks pasted into DSH\'s editor → the paste is taken over: the text arrives without them through insertText, the draft still holds exactly one mark, ' + ACCEPT + ' still selected; a paste without a mark stays DSH\'s own', async (t) => {
  const card = review()
  const d = await opened(t, deckFrame([card, nextCard()]))
  await select(d, ACCEPT)
  assert.equal(await d.run('(' + PASTE + ')(' + JSON.stringify(MARK + 'FBTEST pasted' + MARK) + ')'), true, 'the marked paste was taken over')
  const s = await until(d, (x) => visible(x.draft) === 'FBTEST pasted')
  assert.deepEqual([marks(s.draft), pickedLabels(s)], [1, [ACCEPT]], show(s.draft))
  assert.deepEqual((await d.inserts()).map((i) => i.text), [MARK, 'FBTEST pasted'], 'the mark, then the clean paste')
  assert.equal(await d.run('(' + PASTE + ')("FBTEST plain")'), false, 'a paste without a mark is DSH\'s own')
})

/** Page-side: a copy from DSH's editor, its clipboard written by the editor (as DSH's does) with 'text'; answers what the clipboard holds after. */
const COPY = String(function copy(text) {
  const editor = document.querySelector('[data-composer-input]')
  const data = new DataTransfer()
  const write = (event) => { event.clipboardData.setData('text/plain', text); event.clipboardData.setData('text/html', '<p>' + text + '</p>'); event.preventDefault() }
  editor.addEventListener('copy', write, { once: true })
  editor.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }))
  return [data.getData('text/plain'), data.getData('text/html')]
})
deckCase('RCR-EP-03', 'copy carries no mark', 'U3: a copy out of DSH\'s editor whose clipboard the editor wrote with the mark → the clipboard holds the text without it (plain and HTML)', async (t) => {
  const d = await opened(t, deckFrame([review(), nextCard()]))
  await select(d, ACCEPT)
  const [plain, html] = await d.run('(' + COPY + ')(' + JSON.stringify(MARK + 'FBTEST copied') + ')')
  assert.deepEqual([plain, html], ['FBTEST copied', '<p>FBTEST copied</p>'])
})

deckCase('RCR-ST-05', 'chat send strips a left mark', 'U3: the deck closed; the owner\'s chat draft holds a mark (left from a card) → Enter is held once and the mark taken out (DSH never saw that Enter); the next Enter is DSH\'s own with the text alone', async (t) => {
  const d = await opened(t, deckFrame([qCard([single('q', 'FBTEST-RCR which?', ['A', 'B'])])]))
  await closeDeck(d)
  await d.setDraft('FBTEST chat' + MARK)
  await d.enter()
  const s = await until(d, (x) => x.draft === 'FBTEST chat')
  assert.equal(s.draft, 'FBTEST chat', 'the mark taken out')
  assert.equal(await dshSaw(d, 'key'), 0, 'the marked send never reached DSH')
  await d.enter()
  assert.equal(await untilValue(() => dshSaw(d, 'key'), (n) => n === 1), 1, 'the clean send is DSH\'s own')
  assert.deepEqual(await bodiesOf(d), [], 'no answer posted')
})

/**
 * A review's single-choice question without choiceRequired (both options accepting, so both carry the mark): the case
 * where a lost selection would post the note alone. Only an approval or a review carries the mark (the owner's ruling,
 * 2026-12-15); a plain question writes its label (ask-text-pick.test.mjs).
 */
const plainCard = () => projectedCard([single('q', 'FBTEST-RCR which?', ['FBTEST A', 'FBTEST B'])], REVIEW_SOURCE)
const [OPT_A, OPT_B] = ['FBTEST A', 'FBTEST B']

deckCase('RCR-ST-06', 'reload keeps the selection', 'U7: a review\'s single-choice card without choiceRequired; ' + OPT_B + ' clicked and a note typed; the page reloads and DSH restores the same draft (mark included) → ' + OPT_B + ' shows selected again; Enter → ONE POST {selected: [' + OPT_B + '], custom: the note}, never the note alone', async (t) => {
  const card = plainCard()
  const frame = deckFrame([card, nextCard()])
  const d = await opened(t, frame)
  const s0 = await select(d, OPT_B)
  await d.setDraft(s0.draft + NOTE)
  const typed = (await until(d, (x) => x.draft.endsWith(NOTE))).draft
  assert.equal(marks(typed), 1)
  await d.reload()
  await d.deliver(frame)
  if (!(await d.state()).deck) await d.openDeck()
  await front(d, card)
  // DSH restores its own composer draft of the conversation (the mark with it).
  await d.setDraft(typed)
  const s = await until(d, (x) => x.draft === typed && pickedLabels(x).length > 0)
  assert.deepEqual(pickedLabels(s), [OPT_B], 'the restored mark holds its selection')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(card, card.questions[0], [OPT_B], NOTE)], 'after the reload')
  await assertNoMarkPosted(d, 'after the reload')
})

deckCase('RCR-ST-07', 'undo restores mark and selection', 'U7: a review\'s single-choice card without choiceRequired (history kept); ' + OPT_A + ' clicked, a note typed; the mark deleted → nothing selected; undo → the mark AND ' + OPT_A + ' back; redo → both gone again; undo once more and Enter → ONE POST {selected: [' + OPT_A + '], custom: the note}', async (t) => {
  const card = plainCard()
  const d = await opened(t, deckFrame([card, nextCard()]), { history: true })
  const s0 = await select(d, OPT_A)
  await d.setDraft(s0.draft + NOTE)
  const typed = (await until(d, (x) => x.draft.endsWith(NOTE))).draft
  await d.setDraft(NOTE)
  let s = await until(d, (x) => x.draft === NOTE && pickedLabels(x).length === 0)
  assert.deepEqual(pickedLabels(s), [], 'the mark deleted: nothing selected')
  const [, undoType, undoInit] = UNDO[0]
  const [, redoType, redoInit] = REDO[0]
  await gestureOn(d, undoType, undoInit)
  s = await until(d, (x) => x.draft === typed)
  s = await until(d, (x) => pickedLabels(x).length > 0)
  assert.deepEqual([s.draft, pickedLabels(s)], [typed, [OPT_A]], 'the undo brought back the mark and the selection together')
  await gestureOn(d, redoType, redoInit)
  s = await until(d, (x) => x.draft === NOTE && pickedLabels(x).length === 0)
  assert.deepEqual([s.draft, pickedLabels(s)], [NOTE, []], 'the redo took both away again')
  await gestureOn(d, undoType, undoInit)
  await until(d, (x) => x.draft === typed && pickedLabels(x).length > 0)
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(card, card.questions[0], [OPT_A], NOTE)], 'after the undo')
})

deckCase('RCR-EP-04', 'Skip over the mark alone', 'U8: an approval card; ' + ASKED.allow + ' clicked (the draft holds only the mark) → one Skip click skips at once: no confirmation tooltip, ONE POST {selected: []}', async (t) => {
  const card = approvalCard()
  const d = await opened(t, deckFrame([card, nextCard()]))
  const s0 = await select(d, ASKED.allow)
  assert.deepEqual([visible(s0.draft), marks(s0.draft)], ['', 1])
  await confirmBy(d, () => d.clickOn(HOOK.skip))
  assert.deepEqual((await d.state()).tooltips, [], 'no Skip confirmation for the mark alone')
  await assertPosts(d, [answerBody(card, card.questions[0], [])], 'skipped at once')
})