/**
 * Choosing and sending on an approval card (contract C5, C6, C7), from the contract alone. Only the owner's click on Allow
 * once, on this card, since it came to the front, with exactly one mark (U+2060) in the draft's first place, allows.
 * The rule itself is proven on the pure model in Node (./support/asks-model.mjs: pickChoice, pickedOf, heldOf, wireAnswerOf
 * for kind 'approval'); what a click writes, and every way back into the editor, on the live deck page (./support/deck-live.mjs).
 * Techniques: DT (chosen × text × send way; mark's place × click; refusal reason), EP (invisible text; ways to bring a mark
 * in; ways to leave the card), ST (click → type → clear → click; mark lost → brought back, also on a stale
 * stream; an unanswered POST → Retry / a reload), attack rows without a click.
 * A note of invisible characters alone is not sent with Allow once, and an attachment without text is no rejection (the lead,
 * 2026-12-24).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { asksModel } from './support/asks-model.mjs'
import { DECK_LIVE, deckLive } from './support/deck-live.mjs'
import { HOOK, REVIEW, deckFrame, entryKey, free, qCard, reviewCard, single } from './support/deck-cards.mjs'
import { QUIET_MS, REDO, SEND_WAYS, UNDO, assertNoPost, assertPosts, bodiesOf, closeDeck, confirmBy, deckCase, dshSaw, gestureOn, outsideSpot, pick, pickedLabels, show, sleep, switchTo, transferTo, until, untilDraft, untilValue } from './support/deck-steps.mjs'
import { ASKED, FACE_WORDS, MARK, NOTE, PRESS, allow, allowBody, allowsOf, approvalCard, assertNeverAllows, assertNothingChosen, changedCard, faceOf, marksIn, nextCard, openApproval, optionOf, pressOn, reject, rejectBody, squash, unavailableCard, untilFace, visible } from './support/approval-card.mjs'

const live = deckLive()
after(() => live.stop())
const APPROVAL = 'approval'

// ============================================================================ C5 / C6 the rule (the model)
const [question] = approvalCard().questions
const [ALLOW, REJECT] = [0, 1]
/** What a send of `text` posts with the options `clicked` in turn beforehand (none: no click), or 'held'; and what shows selected. */
function read(text, ...clicked) {
  const m = asksModel()
  const chosen = clicked.reduce((last, index) => m.pickChoice(question, text, index, last, APPROVAL), undefined)
  const picked = question.options.map(({ label }) => label).filter((_label, i) => m.pickedOf(question, text, chosen, APPROVAL)[i])
  return { picked, sent: m.heldOf(question, text, chosen, APPROVAL) === null ? m.wireAnswerOf(question, text, chosen, APPROVAL) : 'held' }
}
const allowed = (custom) => ({ picked: [ASKED.allow], sent: { id: ASKED.id, selected: [ASKED.allow], ...(custom === undefined ? {} : { custom }), clicked: true } })
const rejected = (custom) => ({ picked: [ASKED.reject], sent: { id: ASKED.id, selected: [ASKED.reject], custom } })
const NOTHING = Object.freeze({ picked: [], sent: 'held' })
const modelRows = (id, row, title, rows) => caseTest(id, row, title, () => {
  assert.deepEqual(Object.fromEntries(rows.map(([text, clicked]) => [show(text), read(text, ...clicked)])), Object.fromEntries(rows.map(([text, , want]) => [show(text), want])))
})
/** White space and characters nobody sees: no text at all. */
const INVISIBLE = Object.freeze(['', ' ', ' \n\t ', '\u00A0', '\u3000', '\u200B', '\u200B\u200C\u200D', '\uFEFF', '\u00AD', '\u202E', '\u2066\u2069', '\u180E', '\u115F', '\u3164', '\uFE0F', '\u{E0041}', ' \u200B \n'])
const TYPED = Object.freeze([NOTE, 'x', 'Allow once', '允许一次', ' Allow once ', 'approve', 'yes', '同意', 'FBTEST line one\nFBTEST line two', '😀', 'Allow once\u200B'])
modelRows('APPR-C5-DT-01', 'invisible text, nothing clicked', 'C5 row 1, EP: white space or invisible characters alone choose nothing and are held', INVISIBLE.map((text) => [text, [], NOTHING]))
modelRows('APPR-C5-DT-01', 'invisible text, Reject clicked', 'C5 row 3, EP: the same with Reject clicked: Reject stays selected and is held', INVISIBLE.map((text) => [text, [REJECT], { picked: [ASKED.reject], sent: 'held' }]))
modelRows('APPR-C5-DT-01', 'text, nothing clicked', 'C5 row 2, EP: any text, "Allow once" too, is the rejection with that text, no clicked', TYPED.map((text) => [text, [], rejected(text.trim())]))
modelRows('APPR-C5-DT-01', 'text, Reject clicked', 'C5 row 4: the same with Reject clicked', TYPED.map((text) => [text, [REJECT], rejected(text.trim())]))
/** [the draft, whether its one mark is in first place]: with Allow once clicked only those allow. */
const PLACES = Object.freeze([
  [MARK, allowed()], [MARK + ' \n', allowed()], [MARK + '\u200B', allowed()], [MARK + ' \u00AD\uFEFF ', allowed()], [MARK + NOTE, allowed(NOTE)], [MARK + 'Reject', allowed('Reject')],
  [NOTE + MARK, NOTHING], ['a' + MARK + 'b', NOTHING], [' ' + MARK, NOTHING], [' ' + MARK + NOTE, NOTHING], ['\u200B' + MARK, NOTHING], ['\n' + MARK + NOTE, NOTHING],
  [MARK + MARK, NOTHING], [MARK + MARK + NOTE, NOTHING], [MARK + NOTE + MARK, NOTHING], [MARK + 'a' + MARK + 'b', NOTHING],
  ['', NOTHING], [NOTE, rejected(NOTE)], ['Allow once', rejected('Allow once')],
])
modelRows('APPR-C6-DT-01', 'the mark\'s place, Allow once clicked', 'C6 DT/BVA: one mark in first place allows (the text is the note); second place, last, doubled, after a space or an invisible character → nothing; no mark → the text alone decides', PLACES.map(([text, want]) => [text, [ALLOW], want]))
modelRows('APPR-C6-DT-01', 'the mark without a click', 'C6 DT: every draft that holds a mark, nothing clicked → nothing chosen, held, never a rejection by itself', PLACES.filter(([text]) => text.includes(MARK)).map(([text]) => [text, [], NOTHING]))
modelRows('APPR-C6-DT-01', 'the mark with Reject clicked last', 'C6: Allow once clicked, then Reject, the mark back in first place → no approval', [[MARK, [ALLOW, REJECT], NOTHING], [MARK + NOTE, [ALLOW, REJECT], NOTHING]])
caseTest('APPR-C6-EP-01', 'control: a review', 'Contract head control: a review\'s accepting option keeps the mark wherever the caret was', () => {
  const m = asksModel()
  const [reviewed] = reviewCard('fbtest-ac-review', 'FBTEST-AC').questions
  const chosen = m.pickChoice(reviewed, NOTE, 0, undefined, 'review')
  for (const text of [MARK + NOTE, NOTE + MARK]) assert.deepEqual(m.wireAnswerOf(reviewed, text, chosen, 'review'), { id: reviewed.id, selected: [REVIEW.option.final], custom: NOTE }, show(text))
})

// ============================================================================ C5 choosing and sending (the page)
/** The note `text` is sent as: none when nobody can see any of it. */
const noteOf = (text) => (/^[\s\p{Cf}]*$/u.test(text) ? undefined : text.trim())
const IMAGE = Object.freeze({ id: 'fbtest-image', part: Object.freeze({ type: 'image', mediaType: 'image/png', data: 'ZmJ0ZXN0' }) })
const step = { [ASKED.allow]: allow, [ASKED.reject]: reject }
/** [chosen, text, the body posted (null: nothing), what the card asks for then]. */
const SENDS = Object.freeze([
  [null, '', null], [null, ' \n ', null], [null, '\u200B\u00AD', null], [null, NOTE, rejectBody], [null, 'Allow once', rejectBody], [null, '允许一次', rejectBody],
  [ASKED.reject, '', null, 'noteNeeded'], [ASKED.reject, ' ', null, 'noteNeeded'], [ASKED.reject, NOTE, rejectBody], [ASKED.reject, 'Allow once', rejectBody],
  [ASKED.allow, '', allowBody], [ASKED.allow, ' ', allowBody], [ASKED.allow, '\u200B\u00AD', allowBody], [ASKED.allow, NOTE, allowBody], [ASKED.allow, 'Reject', allowBody],
])
for (const [way, send] of SEND_WAYS) {
  for (const [chosen, text, body, asks] of SENDS) {
    // DSH disables its Send button over a blank draft; the stand-in does not: such a draft is Enter's only.
    if (body === null && send !== SEND_WAYS[0][1]) continue
    deckCase('APPR-C5-DT-02', (chosen ?? 'nothing') + ' × ' + show(text) + ', ' + way, 'C5 DT: ' + (chosen ?? 'nothing') + ' chosen, the text ' + show(text) + ', sent by ' + way + ' → ' + (body ? 'ONE POST {' + (body === allowBody ? 'Allow once, clicked' : 'Reject') + (noteOf(text) ? ', custom' : '') + '}' : 'nothing posted' + (asks ? ', the card asks for text' : '')), async (t) => {
      const { d, card } = await openApproval(live, t)
      if (chosen) await step[chosen](d)
      if (text) await d.setDraft((await d.input()).draft + text)
      const shown = chosen ?? (body ? ASKED.reject : null)
      const s = await until(d, (x) => show(pickedLabels(x)) === show(shown ? [shown] : []))
      assert.deepEqual(pickedLabels(s), shown ? [shown] : [], 'selected')
      if (body) {
        await confirmBy(d, () => send(d))
        await assertPosts(d, [body(card, noteOf(text))], 'posted')
        return
      }
      await send(d)
      await assertNoPost(d, 'held')
      const { front } = (await d.state()).deck
      assert.equal(front.key, entryKey(card), 'the card stays')
      if (asks) assert.equal(front[asks].length, 1, 'the card asks for text: ' + show(front))
    })
  }
}
for (const chosen of [null, ASKED.reject]) {
  deckCase('APPR-C5-EP-03', 'an image without text, ' + (chosen ?? 'nothing') + ' chosen', 'C5 EP: an image attached, no text, ' + (chosen ?? 'nothing') + ' chosen, sent by Enter and by the Send button → no rejection: nothing more is selected, nothing is posted nor sent as a chat message, the image stays; Send is DSH\'s own', async (t) => {
    const { d, card } = await openApproval(live, t)
    if (chosen) await step[chosen](d)
    await d.setAttachmentParts({ [IMAGE.id]: IMAGE.part })
    await d.setAttachments([IMAGE.id])
    for (const [way, send] of SEND_WAYS) {
      await send(d)
      await assertNoPost(d, way)
      const s = await d.state()
      assert.deepEqual([s.deck.front.key, pickedLabels(s), (await d.input()).attachmentIds, (await sendOf(d)).attr], [entryKey(card), chosen ? [chosen] : [], [IMAGE.id], null], way)
    }
    assert.equal(await dshSaw(d, 'key') + await dshSaw(d, 'click'), 0, 'no chat message')
  })
}
deckCase('APPR-C5-ST-01', 'implied and clicked Reject', 'C5 ST: text → Reject at once; the text cleared → nothing; Reject clicked, text typed and cleared → Reject stays, a send posts nothing', async (t) => {
  const { d } = await openApproval(live, t)
  const picks = []
  const draft = async (text) => { await d.setDraft(text); await sleep(QUIET_MS); picks.push(pickedLabels(await d.state())) }
  await draft('n')
  await draft('')
  await draft('no')
  await draft('\u200B')
  await reject(d)
  await draft('no')
  await draft('')
  assert.deepEqual(picks, [[ASKED.reject], [], [ASKED.reject], [], [ASKED.reject], [ASKED.reject]])
  await d.enter()
  await assertNoPost(d, 'Reject without a reason')
})
deckCase('APPR-C5-ST-02', 'to and fro', 'C5/C6 ST: with a two-line text, Allow once, Allow once again, Reject, Allow once → the visible text never changes; the draft holds one mark in first place on Allow, none on Reject; nothing is posted by a click', async (t) => {
  const text = '  FBTEST one\nFBTEST two '
  const { d, card } = await openApproval(live, t)
  await d.setDraft(text)
  for (const [act, want] of [[allow, MARK + text], [allow, MARK + text], [reject, text], [allow, MARK + text]]) {
    await act(d)
    assert.equal(await untilDraft(d, want), want)
  }
  await assertNoPost(d, 'the clicks')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [allowBody(card, text.trim())], 'the last choice')
})
/** Page-side: DSH's Send button as it is drawn: the rejecting attribute, its words (also generated ones) and its paddings. */
const SEND = String(function sendButton(selector) {
  const button = document.querySelector(selector)
  const looks = [getComputedStyle(button), getComputedStyle(button, '::before'), getComputedStyle(button, '::after')]
  const generated = looks.slice(1).map((look) => look.content).filter((content) => !['none', 'normal'].includes(content)).map((content) => content.replace(/^"|"$/g, ''))
  return { attr: button.getAttribute('data-fishball-deck-rejects'), words: [button.innerText.trim(), ...generated], pads: looks.map((look) => [look.paddingLeft, look.paddingRight]), box: [button.offsetWidth, button.offsetHeight] }
})
const sendOf = (d) => d.run('(' + SEND + ')(' + show(HOOK.dshSend) + ')')
for (const lang of ['en', 'zh']) {
  deckCase('APPR-C5-DT-03', 'the Send button ' + lang, 'C5 DT (' + lang + '): DSH\'s Send button carries data-fishball-deck-rejects="' + FACE_WORDS[lang].rejects + '", shown with 18px on both sides, only while a send would reject; else it is DSH\'s own again', async (t) => {
    const { d, card, next } = await openApproval(live, t, approvalCard(), { lang })
    const own = await sendOf(d)
    const rejects = async (want, note) => {
      const seen = await untilValue(() => sendOf(d), (now) => (now.attr !== null) === want)
      if (!want) { assert.deepEqual(seen, own, note + ': DSH\'s own button'); return }
      assert.equal(seen.attr, FACE_WORDS[lang].rejects, note)
      assert.ok(seen.words.includes(FACE_WORDS[lang].rejects) && seen.pads.some((pad) => show(pad) === show(['18px', '18px'])), note + ': ' + show(seen))
    }
    await rejects(false, 'nothing')
    await d.setDraft(' ')
    await rejects(false, 'blank')
    await d.setDraft(NOTE)
    await rejects(true, 'text alone')
    await allow(d)
    await rejects(false, 'Allow once with text')
    await reject(d)
    await rejects(true, 'Reject with text')
    await d.setDraft('')
    await rejects(false, 'Reject without text')
    await d.setDraft('a' + MARK)
    await rejects(false, 'a mark without a valid Allow')
    await d.setDraft(NOTE)
    await rejects(true, 'text again')
    await switchTo(d, entryKey(next))
    await d.setDraft(NOTE)
    await rejects(false, 'a question in front')
    await switchTo(d, entryKey(card))
    await rejects(true, 'back')
    await closeDeck(d)
    await d.setDraft(NOTE)
    await rejects(false, 'the window closed')
  })
}
deckCase('APPR-C5-EP-01', 'control: a review\'s Send button', 'Contract head control: a review with text (its Send back) leaves DSH\'s Send button alone', async (t) => {
  const { d } = await openApproval(live, t, reviewCard('fbtest-ac-send', 'FBTEST-AC'))
  await d.setDraft(NOTE)
  await until(d, (s) => show(pickedLabels(s)) === show([REVIEW.option.sendBack]))
  assert.equal((await sendOf(d)).attr, null)
})

// ============================================================================ C6 what a click writes
const CHIP = '@notes'
const chipAt = (offset) => ({ source: 'fbtest', ref: 'fbtest-ref', offset, length: CHIP.length, label: 'notes', clipboardText: CHIP, appearance: 'file' })
/** [row, the draft before, its command token (or null)]; every draft holds the chip once. */
const DRAFTS = Object.freeze([
  ['plain', 'see ' + CHIP + ' now', null], ['the chip first', CHIP + ' now', null], ['foreign marks', 'a' + MARK + 'b ' + MARK + CHIP + MARK + ' c' + MARK, null], ['a command chip', '/goal ship ' + CHIP, '/goal '],
])
for (const [row, before, token] of DRAFTS) {
  deckCase('APPR-C6-EP-02', row, 'C6 EP (' + row + '): Allow once → the whole draft with exactly one mark, first; the reference chip kept and moved with its text' + (token ? '; the command chip is plain text' : '') + '; Reject → no mark, the chip back in its place', async (t) => {
    const { d } = await openApproval(live, t)
    await d.setDraft(before)
    await d.setOccurrences([chipAt(before.indexOf(CHIP))])
    if (token) { await d.setPhase(DECK_LIVE.phase.claimed); await d.setClaim(token) }
    const chips = async () => { const { draft, claim, occurrences } = await d.input(); return { draft, command: claim ?? null, chips: occurrences.map(({ offset, length, clipboardText }) => [draft.slice(offset, offset + length), clipboardText]) } }
    await allow(d)
    assert.deepEqual(await chips(), { draft: MARK + visible(before), command: null, chips: [[CHIP, CHIP]] }, 'Allow once')
    await reject(d)
    await untilDraft(d, visible(before))
    assert.deepEqual(await chips(), { draft: visible(before), command: null, chips: [[CHIP, CHIP]] }, 'Reject')
  })
}
deckCase('APPR-C6-ST-01', 'an IME composition', 'C6: during a composition a click on Allow once or Reject chooses nothing and writes nothing; after it Allow once works', async (t) => {
  const { d } = await openApproval(live, t)
  await d.setComposing(true)
  for (const press of [PRESS.allow, PRESS.reject]) {
    await pressOn(d, press)
    await sleep(QUIET_MS)
    assert.deepEqual([pickedLabels(await d.state()), (await d.input()).draft], [[], ''], press)
  }
  await d.setComposing(false)
  await allow(d)
})

// ============================================================================ C6 a mark nobody clicked for
/** [row, how the draft came to hold it]. Every way a mark can enter DSH's editor without a click on Allow once. */
const BROUGHT = Object.freeze([
  ['typed alone', (d) => d.setDraft(MARK)], ['typed before a text', (d) => d.setDraft(MARK + NOTE)], ['typed twice', (d) => d.setDraft(MARK + MARK)], ['typed after a text', (d) => d.setDraft(NOTE + MARK)],
  ['typed before "Allow once"', (d) => d.setDraft(MARK + 'Allow once')],
  ['a chip whose text begins with it', async (d) => { await d.setDraft(MARK + CHIP); await d.setOccurrences([{ ...chipAt(0), length: CHIP.length + 1, clipboardText: MARK + CHIP }]) }],
])
deckCase('APPR-C6-EP-03', 'marks without a click', 'C6 EP: ' + BROUGHT.map(([row]) => row).join('; ') + ' → nothing chosen, not even Reject; the card says choose, a send posts nothing', async (t) => {
  const { d } = await openApproval(live, t)
  for (const [row, bring] of BROUGHT) {
    await bring(d)
    await sleep(QUIET_MS)
    assert.equal((await d.state()).deck.front.choiceNeeded.length, 1, row + ': the card says choose')
    await assertNothingChosen(d, visible((await d.input()).draft), row)
  }
  assert.deepEqual(await bodiesOf(d), [])
})
/** [row, the event, its flavours, whether it carries a file]: what is not taken over by the deck, DSH's editor inserts as it is. */
const TRANSFERS = Object.freeze([
  ['a plain paste', 'paste', { 'text/plain': MARK + NOTE }, false], ['a rich paste', 'paste', { 'text/plain': NOTE, 'text/html': '<b>' + MARK + NOTE + '</b>' }, false], ['a paste with a file', 'paste', { 'text/plain': MARK + NOTE }, true],
  ['a drop', 'drop', { 'text/plain': MARK + NOTE }, false], ['a rich drop', 'drop', { 'text/html': '<b>' + MARK + NOTE + '</b>' }, false], ['a paste of "Allow once"', 'paste', { 'text/plain': 'Allow once' }, false],
])
for (const [row, type, flavours, withFile] of TRANSFERS) {
  deckCase('APPR-C6-EP-04', row, 'C6 EP: ' + row + ' (' + show(flavours) + ') into an empty draft → never Allow once; the same over a mark deleted after a click → never Allow once', async (t) => {
    for (const clicked of [false, true]) {
      const { d } = await openApproval(live, t)
      if (clicked) { await allow(d); await d.setDraft('') }
      if (!await transferTo(d, type, flavours, withFile)) await d.setDraft(flavours['text/plain'] ?? MARK + NOTE)
      await assertNeverAllows(d, row + (clicked ? ', after a click' : ''))
    }
  })
}

// ============================================================================ C6 a click whose mark was lost
/** How the mark is lost from MARK + NOTE: [row, the draft then]. */
const LOST = Object.freeze([['deleted', NOTE], ['moved off the first place', 'x' + MARK + NOTE], ['doubled', MARK + MARK + NOTE], ['everything deleted', '']])
const [undo, redo] = [UNDO, REDO].map(([[, type, init]]) => (d) => gestureOn(d, type, init))
for (const [row, lost] of LOST) {
  deckCase('APPR-C6-ST-02', row + ', typed back', 'C6 ST: Allow once clicked with a text, the mark ' + row + ', then the draft typed exactly as it was → nothing chosen, a send posts nothing; clicked again → allowed', async (t) => {
    const { d, card } = await openApproval(live, t)
    await d.setDraft(NOTE)
    await allow(d)
    await d.setDraft(lost)
    const s = await until(d, (x) => !pickedLabels(x).includes(ASKED.allow))
    assert.deepEqual(pickedLabels(s), lost === NOTE ? [ASKED.reject] : [], row)
    await d.setDraft(MARK + NOTE)
    await assertNothingChosen(d, NOTE, 'typed back')
    await allow(d)
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [allowBody(card, NOTE)], 'clicked again')
  })
  deckCase('APPR-C6-ST-03', row + ', undone', 'C6 ST: the same, the change undone, redone and undone again → never Allow once again', async (t) => {
    const { d } = await openApproval(live, t, approvalCard(), { history: true })
    await d.setDraft(NOTE)
    await allow(d)
    await d.setDraft(lost)
    await until(d, (x) => !pickedLabels(x).includes(ASKED.allow))
    for (const [name, act] of [['undo', undo], ['redo', redo], ['undo again', undo]]) {
      await act(d)
      await sleep(QUIET_MS)
      assert.equal(pickedLabels(await d.state()).includes(ASKED.allow), false, name + ': ' + show((await d.input()).draft))
    }
    await assertNeverAllows(d, 'after the undos')
  })
}
deckCase('APPR-C6-ST-04', 'undo after Reject', 'C6 ST: Allow once, then Reject (the mark taken out), then undo twice and redo → never Allow once', async (t) => {
  const { d } = await openApproval(live, t, approvalCard(), { history: true })
  await d.setDraft(NOTE)
  await allow(d)
  await d.setDraft(MARK + NOTE + '!')
  await reject(d)
  for (const act of [undo, undo, redo]) {
    await act(d)
    await sleep(QUIET_MS)
    assert.equal(pickedLabels(await d.state()).includes(ASKED.allow), false, show((await d.input()).draft))
  }
  await assertNeverAllows(d, 'after the undos')
})
deckCase('APPR-C6-ST-05', 'control: editing the note', 'C6 control: the note typed, changed, cleared and typed again after the mark → Allow once stays and is sent with the last note', async (t) => {
  const { d, card } = await openApproval(live, t)
  await allow(d)
  for (const note of ['a', 'ab', '', NOTE]) {
    await d.setDraft(MARK + note)
    await sleep(QUIET_MS)
    assert.deepEqual(pickedLabels(await d.state()), [ASKED.allow], show(note))
  }
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [allowBody(card, NOTE)], 'sent')
})

// ============================================================================ C6 Allow once is never stored or restored
const reopen = async (d) => { if ((await d.state()).deck === null) await d.openDeck() }
/** Ways to leave the card and come back to it: [row, the act]. */
const LEAVES = Object.freeze([
  ['another card and back', async (d, { card, next }) => { await switchTo(d, entryKey(next)); await switchTo(d, entryKey(card)) }],
  ['closed and opened', async (d) => { await closeDeck(d); await d.openDeck() }],
  ['another conversation and back', async (d) => { await d.showSession(DECK_LIVE.other, false); await d.showSession(DECK_LIVE.manager); await reopen(d) }],
  ['a reload', async (d, { card, next }) => {
    await sleep(QUIET_MS)
    const { draft } = await d.input()
    await d.reload()
    // DSH restores its own composer draft, the mark with it.
    await d.setDraft(draft)
    await d.deliver(deckFrame([card, next]))
    await reopen(d)
  }],
  ['a changed card', async (d, { card, next }) => d.deliver(deckFrame([changedCard(card, { fields: [{ name: 'command', parts: [{ text: 'rm -rf build' }] }] }), next]))],
  ['a changed card, changed back', async (d, { card, next }) => { await d.deliver(deckFrame([changedCard(card, { risk: 'high', labels: ['delete'] }), next])); await d.deliver(deckFrame([card, next])) }],
  ['the card gone for a frame', async (d, { card, next }) => { await d.deliver(deckFrame([next])); await d.deliver(deckFrame([card, next])); await switchTo(d, entryKey(card)) }, true],
])
for (const [row, leave, dropsText] of LEAVES) {
  for (const text of ['', NOTE]) {
    deckCase('APPR-C6-ST-06', row + (text ? ', with a note' : ''), 'C6 ST: Allow once chosen' + (text ? ' with a note' : '') + ', then ' + row + ' → ' + (dropsText ? 'nothing is chosen' : 'the text is there, nothing is chosen') + ', a send posts nothing; clicked afresh → allowed', async (t) => {
      const page = await openApproval(live, t)
      const { d, card } = page
      if (text) await d.setDraft(text)
      await allow(d)
      await leave(d, page)
      await untilFace(d, (face) => face.key === entryKey(card) && optionOf(face, ASKED.allow)?.checked !== 'true')
      // What becomes of the draft of a card core withdrew is the drafts' own rule (deck-drafts.test.mjs).
      if (dropsText) await assertNeverAllows(d, row)
      else await assertNothingChosen(d, text, row)
      assert.deepEqual(await bodiesOf(d), [])
      if (row === 'another card and back' && !text) assert.equal((await d.input()).draft, '', 'a draft of the mark alone comes back empty')
      await allow(d)
    })
  }
}
deckCase('APPR-C6-ST-07', 'another approval in front', 'C6 ST: Allow once chosen on one approval, another approval brought to the front → nothing chosen there, a send posts nothing, a mark typed there neither; back on the first nothing is chosen', async (t) => {
  const other = approvalCard({ toolName: 'write' })
  const { d, card, next } = await openApproval(live, t)
  await d.deliver(deckFrame([card, next, other]))
  await allow(d)
  await switchTo(d, entryKey(other))
  await assertNothingChosen(d, '', 'the other approval')
  await d.setDraft(MARK)
  await assertNothingChosen(d, '', 'a mark typed there')
  await switchTo(d, entryKey(card))
  await assertNothingChosen(d, '', 'the first one')
  assert.deepEqual(await bodiesOf(d), [])
})
/** What changes between the send and its POST, while an attachment is still read: [row, the change]. */
const MEANWHILE = Object.freeze([
  ['the card changed', (d, { card, next }) => d.deliver(deckFrame([changedCard(card, { workdir: '/fbtest/other' }), next]))],
  ['the request ended', (d, { card, next }) => d.deliver(deckFrame([unavailableCard(card, 'request-ended'), next]))],
  ['ended and open again', async (d, { card, next }) => { await d.deliver(deckFrame([unavailableCard(card, 'request-ended'), next])); await d.deliver(deckFrame([card, next])) }],
  ['the mark deleted', (d) => d.setDraft(NOTE)],
  ['nothing (control)', async () => {}],
])
for (const [row, change] of MEANWHILE) {
  deckCase('APPR-C6-ST-08', row, 'C6 ST: Allow once with a note and an image sent, the image still being read; ' + row + ' → ' + (row.includes('control') ? 'ONE POST with the image' : 'nothing is posted'), async (t) => {
    const page = await openApproval(live, t)
    const { d, card } = page
    await d.setAttachmentParts({ [IMAGE.id]: IMAGE.part })
    await d.setDraft(NOTE)
    await allow(d)
    await d.setAttachments([IMAGE.id])
    await d.holdSerialize(true)
    await d.enter()
    await untilValue(() => d.attachCalls(), ({ serialized }) => serialized.length > 0)
    await change(d, page)
    assert.equal(await d.settleSerialize(true), true, 'precondition: the send was still in hand')
    if (row.includes('control')) await assertPosts(d, [{ ...allowBody(card, NOTE), attachments: [IMAGE.part] }], row)
    else await assertNoPost(d, row)
  })
}
/** The mark lost while the page is cut off from core: Allow once lapses then too, though nothing can be sent. */
for (const [row, lost] of LOST) {
  deckCase('APPR-C6-ST-10', row + ' on a stale stream', 'C6 ST: Allow once chosen with a note, the stream stale, the mark ' + row + ', the draft put back, the stream live again → nothing chosen, a send posts nothing; clicked afresh → allowed', async (t) => {
    const { d, card, next } = await openApproval(live, t)
    await d.setDraft(NOTE)
    await allow(d)
    await d.fail(false)
    await d.setDraft(lost)
    await d.setDraft(MARK + NOTE)
    await d.deliver(deckFrame([card, next]))
    await assertNothingChosen(d, NOTE, 'live again')
    assert.deepEqual(await bodiesOf(d), [])
    await allow(d)
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [allowBody(card, NOTE)], 'clicked afresh')
  })
}

// ============================================================================ C6 an Allow once nobody answered for
/** How core leaves the POST without an answer: [row, the reply, whether the page then offers its Retry]. */
const UNANSWERED = Object.freeze([['no answer', { network: true }, true], ['a 500', { status: 500, json: { error: 'fbtest' } }, true], ['still waiting', { hold: true, status: 200, json: { ok: true } }, false]])
const rawPosts = (d) => d.run('deckProbe.posts.map((post) => post.body)')
/** Every value either browser storage holds, as one text. */
const storageOf = (d) => d.run('[sessionStorage, localStorage].flatMap((area) => Object.keys(area).map((key) => key + "=" + area.getItem(key))).join("\\n")')
const retryShown = (d) => d.run('document.querySelector(' + show(HOOK.answerRetry) + ') !== null')
/** Click Retry once it has stopped moving and takes the pointer (after a reload the window slides open): a click beside it would prove nothing. */
async function pressRetry(d) {
  const spot = () => d.run('(() => { const el = document.querySelector(' + show(HOOK.answerRetry) + '); if (!el || document.querySelector("[data-fishball-deck-opening]")) return null; const r = el.getBoundingClientRect(); const p = { x: r.left + r.width / 2, y: r.top + r.height / 2 }; return el.contains(document.elementFromPoint(p.x, p.y)) ? p : null })()')
  let last = null
  const at = await untilValue(async () => { const now = await spot(); const steady = now !== null && show(now) === show(last); last = now; return steady ? now : null }, Boolean)
  assert.ok(at, 'Retry can be pressed')
  await d.click(at.x, at.y)
}
/** The send by Enter has posted, and its Retry shows where one is due. */
async function posted(d, retry) {
  await d.enter()
  await untilValue(() => rawPosts(d), (bodies) => bodies.length > 0)
  if (retry) assert.equal(await untilValue(() => retryShown(d), Boolean), true, 'an unanswered send offers its Retry')
  return rawPosts(d)
}
async function reloaded(d, frame) {
  await sleep(QUIET_MS)
  await d.reload()
  await d.deliver(frame)
  await sleep(QUIET_MS)
}
for (const [row, reply, retry] of UNANSWERED) {
  for (const closed of [false, true]) {
    deckCase('APPR-C6-ST-11', row + (closed ? ', the window closed' : '') + ', a reload', 'C6 ST: Allow once with a note sent, ' + row + (closed ? ', the window closed' : '') + ' → no browser storage holds the approval; after a reload nothing is posted by itself, a Retry (if any) posts no approval, nothing is chosen on the card; a send without a click allows nothing', async (t) => {
      const { d, card, next } = await openApproval(live, t)
      await d.setDraft(NOTE)
      await allow(d)
      await d.reply(reply)
      const [{ submissionId }] = await posted(d, retry)
      // While the POST is still out, the same click outside only asks for the close: the window waits for the answer.
      if (closed && retry) await closeDeck(d)
      else if (closed) { const { x, y } = await outsideSpot(d); await d.click(x, y) }
      await sleep(QUIET_MS)
      const stored = await storageOf(d)
      assert.deepEqual([submissionId, 'clicked', ASKED.allow].filter((word) => stored.includes(word)), [], 'nothing of the approval is stored: ' + stored)
      await reloaded(d, deckFrame([card, next]))
      assert.deepEqual(await rawPosts(d), [], 'nothing is posted by itself')
      if (await retryShown(d)) { await pressRetry(d); await sleep(QUIET_MS) }
      assert.deepEqual(await rawPosts(d), [], 'Retry posts nothing')
      await reopen(d)
      await switchTo(d, entryKey(card))
      assert.equal(pickedLabels(await d.state()).includes(ASKED.allow), false, 'not chosen')
      await d.enter()
      await sleep(QUIET_MS)
      assert.deepEqual(await allowsOf(d), [], 'a send without a click allows nothing')
    })
  }
}
for (const text of ['', NOTE]) {
  deckCase('APPR-C6-ST-12', 'Retry on the same page' + (text ? ', with a note' : ''), 'C6 ST: Allow once' + (text ? ' with a note' : '') + ' sent, no answer; Retry on the same page → the very same body again, clicked and submission id included', async (t) => {
    const { d, card } = await openApproval(live, t)
    if (text) await d.setDraft(text)
    await allow(d)
    await d.reply({ network: true })
    const [first] = await posted(d, true)
    await d.reply({ status: 200, json: { ok: true } })
    await pressRetry(d)
    const bodies = await untilValue(() => rawPosts(d), (all) => all.length === 2)
    assert.deepEqual(bodies, [first, first], 'the same body')
    await assertPosts(d, [allowBody(card, text || undefined), allowBody(card, text || undefined)], 'both')
  })
}
/** Answers without a click, kept as ever: [row, the card]. */
const KEPT = Object.freeze([['a rejection', () => approvalCard()], ['a question\'s answer', () => qCard([free('q', 'FBTEST-AC notes?')])]])
for (const [row, make] of KEPT) {
  deckCase('APPR-C6-EP-05', 'control: ' + row, 'C6 control EP: ' + row + ' sent, no answer, a reload → it is still in hand: Retry offered, and it posts the very same body', async (t) => {
    const card = make()
    const { d, next } = await openApproval(live, t, card)
    await d.setDraft(NOTE)
    await d.reply({ network: true })
    const [first] = await posted(d, true)
    await reloaded(d, deckFrame([card, next]))
    assert.equal(await untilValue(() => retryShown(d), Boolean), true, 'Retry after the reload')
    await pressRetry(d)
    assert.deepEqual(await untilValue(() => rawPosts(d), (all) => all.length > 0), [first])
  })
}
deckCase('APPR-C6-ST-09', 'Reject comes back', 'C6 ST: Reject clicked with a reason, another card and back → the reason is there; Enter → ONE POST of the rejection, no clicked', async (t) => {
  const { d, card, next } = await openApproval(live, t)
  await reject(d)
  await d.setDraft(NOTE)
  await switchTo(d, entryKey(next))
  await switchTo(d, entryKey(card))
  assert.equal(await untilDraft(d, NOTE), NOTE)
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [rejectBody(card, NOTE)], 'the rejection')
})

// ============================================================================ C7 a send core refuses
/** Core's reason → the contract's words. */
const REASONS = Object.freeze({
  'request-ended': 'expired', 'request-changed': 'expired', 'request-moved': 'expired', 'request-unreadable': 'unreadable', 'request-incomplete': 'incomplete', 'request-hidden': 'hidden', 'request-unsupported': 'update',
})
const refusedBy = (reason) => ({ status: 409, json: { ok: false, code: 'expired', ...(reason === undefined ? {} : { reason }) } })
for (const lang of ['en', 'zh']) {
  for (const [reason, word] of Object.entries(REASONS)) {
    deckCase('APPR-C7-DT-01', reason + ' ' + lang, 'C7 DT (' + lang + '): Allow once with a note refused 409 ' + reason + ' → the card is back with its text and without Allow, under the options "' + FACE_WORDS[lang][word] + '"; a send posts nothing more', async (t) => {
      const { d, card } = await openApproval(live, t, approvalCard(), { lang })
      await d.setDraft(NOTE)
      await allow(d)
      await d.reply(refusedBy(reason))
      await d.enter()
      const face = await untilFace(d, (f) => f.key === entryKey(card) && f.refused.length > 0)
      assert.deepEqual([face.key, face.refused.map(squash)], [entryKey(card), [FACE_WORDS[lang][word]]])
      assert.ok(face.places.indexOf('refused') > face.places.lastIndexOf('option'), 'under the options: ' + face.places)
      await assertNothingChosen(d, NOTE, reason)
      await assertPosts(d, [allowBody(card, NOTE)], 'the one send')
    })
  }
}
deckCase('APPR-C7-ST-01', 'refused, then clicked again', 'C7 ST: a bare Allow once refused as unreadable → an empty draft, nothing chosen; clicked again, Enter → a second POST with clicked: true', async (t) => {
  const { d, card } = await openApproval(live, t)
  await allow(d)
  await d.reply(refusedBy('request-unreadable'))
  await d.enter()
  await untilFace(d, (f) => f.key === entryKey(card) && f.refused.length > 0)
  await assertNothingChosen(d, '', 'refused')
  await d.reply({ status: 200, json: { ok: true } })
  await allow(d)
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [allowBody(card), allowBody(card)], 'sent again')
})
deckCase('APPR-C7-EP-01', 'a rejection refused', 'C7 EP: a rejection refused 409 request-ended → the card is back with its reason text and the line', async (t) => {
  const { d, card } = await openApproval(live, t)
  await d.setDraft(NOTE)
  await d.reply(refusedBy('request-ended'))
  await d.enter()
  const face = await untilFace(d, (f) => f.key === entryKey(card) && f.refused.length > 0)
  assert.deepEqual([face.refused.map(squash), visible((await d.input()).draft), optionOf(face, ASKED.allow)?.checked === 'true'], [[FACE_WORDS.en.expired], NOTE, false])
})
deckCase('APPR-C7-EP-02', 'control: other refusals', 'C7 control: 409 expired without a reason or with an unknown one, and another code → today\'s words with the code', async (t) => {
  for (const [json, words] of [[{ code: 'expired' }, 'This request is no longer open. (expired)'], [{ code: 'expired', reason: 'fbtest-other' }, 'This request is no longer open. (expired)'], [{ code: 'fbtest-code' }, 'Fishball refused that. (fbtest-code)']]) {
    const { d, card } = await openApproval(live, t)
    await d.setDraft(NOTE)
    await d.reply({ status: 409, json: { ok: false, ...json } })
    await d.enter()
    const face = await untilFace(d, (f) => f.key === entryKey(card) && f.refused.length > 0)
    assert.deepEqual(face.refused.map(squash), [words], show(json))
  }
})
deckCase('APPR-C5-EP-02', 'control: a plain question', 'Contract head control: on a plain question with the same labels a click writes the label, no mark, and it is sent without clicked', async (t) => {
  const card = qCard([single('q', 'FBTEST-AC which?', [ASKED.allow, ASKED.reject])])
  const { d } = await openApproval(live, t, card)
  await pick(d, [ASKED.allow])
  assert.equal(await untilDraft(d, ASKED.allow), ASKED.allow)
  assert.equal(marksIn((await d.input()).draft), 0)
  await confirmBy(d, () => d.enter())
  assert.deepEqual((await bodiesOf(d))[0].cards[0].answers, [{ id: 'q', selected: [ASKED.allow] }])
})
