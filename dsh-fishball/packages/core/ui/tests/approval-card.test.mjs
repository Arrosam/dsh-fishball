/**
 * Approval cards in the deck (the owner's report, 2026-12-11; requirements P2 and P3 relayed by the lead), black box
 * in the live deck page (./support/deck-live.mjs), from the requirements alone.
 * P2: on an APPROVAL card (a question with an option marked approve: true; tag Approval) the front shows the status
 *   line [data-fishball-deck-not-approving] ("Typed text does not approve. To approve, pick the approving option." /
 *   "输入的文字不会批准该请求。要批准，请选择批准选项。") exactly while its answer field holds FREE text: non-blank and
 *   picking no option (the trimmed text is no option's label). Absent when blank, when the text is any option's label
 *   (the approving one or another), on Question and Review cards; it follows the text as it changes (typed on the
 *   card, picked, or edited in DSH's composer).
 * P3: confirming an answer on the card (Enter or its arrow) never sends and never locks DSH's composer: DSH's phase
 *   stays 'plain', submit() is never called, the draft holds the block, DSH's composer stays editable; DSH's own send
 *   of that draft then marks the card sent, an approval card exactly like a question card. Also: an attachment in
 *   DSH's composer (attachmentIds) does not stop the block or the send; a card whose answer is empty contributes
 *   nothing and an unrelated message sent with the window closed marks nothing; a confirmed answer re-edited in DSH's
 *   composer is sent as last edited.
 * Techniques: DT (field text → line; card kind × confirm way → sent), EP (card kinds; attachments), ST (the line
 * across typing, picks, DSH edits and switches; confirm → edit → send).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { DECK_LIVE, deckLive } from './support/deck-live.mjs'
import { HOOK, WORDS, deckFrame, draftOf, entryKey, free, projectedCard, qCard, reviewCard, single } from './support/deck-cards.mjs'
import { SETTLE, assertDraft, assertNoSendPort, capture, closeDeck, deckCase, draftNow, openedWith, order, pick, show, sleep, until } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())
const opened = openedWith(live)
/** How long a row waits to show that nothing (more) happened after an edit (ms). */
const QUIET_MS = 300

/** Test data: an approval question's options (the approving one first) and a plain question's. */
const LABEL = Object.freeze({ approve: '批准', decline: '拒绝', plain: Object.freeze(['North', 'South']) })
const APPROVAL_OPTIONS = Object.freeze([{ label: LABEL.approve, approve: true }, LABEL.decline])
const approvalCard = (text = 'FBTEST-AP deploy to prod?') => qCard([single('q', text, APPROVAL_OPTIONS)])
/** The front's not-approving line now (its texts). */
const lineOf = (s) => s.deck?.front?.notApproving ?? []
/** Assert the front shows the not-approving line (in `lang`) iff `shown`. */
function assertLine(s, shown, lang, note) {
  const lines = lineOf(s)
  assert.equal(lines.length, shown ? 1 : 0, note + ': the not-approving line ' + (shown ? 'shows' : 'is absent') + ': ' + show(lines))
  if (shown) assert.ok(lines[0].includes(WORDS.notApproving[lang]), note + ': its words: ' + lines[0])
}
/** The [card, question] of a one-question card. */
const entry = (card) => [card, card.questions[0]]

// ============================================================================ P2 the not-approving line
/** DT: the approval card's field text → the line (shown only for free text). */
const FIELD_TEXTS = Object.freeze([
  ['empty', '', false],
  ['spaces only', '   ', false],
  ['the approving label', LABEL.approve, false],
  ['the approving label padded', '  ' + LABEL.approve + ' ', false],
  ['the other option\'s label', LABEL.decline, false],
  ['the approving label plus words', LABEL.approve + ' please', true],
  ['free text', 'FBTEST later, after the backup', true],
  ['two lines', 'FBTEST line one\nFBTEST line two', true],
  ['both labels', LABEL.approve + ', ' + LABEL.decline, true],
])
for (const [row, text, shown] of FIELD_TEXTS) {
  deckCase('DECK-APPROVE-DT-01', row, 'P2: an approval card whose field holds ' + row + ' (' + show(text) + ') → the not-approving line ' + (shown ? 'shows' : 'is absent'), async (t) => {
    const d = await opened(t, deckFrame([approvalCard()]))
    if (text !== '') await d.replace(text)
    const s = await d.state()
    assert.equal(s.deck.front.tag, WORDS.tag.approval, 'precondition: an Approval card')
    assert.equal(s.deck.composer.value, text, 'precondition: the field holds the text')
    assertLine(s, shown, 'en', row)
  })
}

/** EP of the card kind, each with free text in its field. */
const KINDS = Object.freeze([
  ['an own approval card', () => approvalCard(), true],
  ['a projected approval card', () => projectedCard([single('q', 'FBTEST-AP projected?', APPROVAL_OPTIONS)], 'fishball-taskboard:feedback'), true],
  ['a question card with options', () => qCard([single('q', 'FBTEST-AP which?', LABEL.plain)]), false],
  ['a free-text question card', () => qCard([free('q', 'FBTEST-AP notes?')]), false],
  ['a review card', () => reviewCard('fbtest-ap-review', 'FBTEST-AP review'), false],
])
for (const [row, make, shown] of KINDS) {
  deckCase('DECK-APPROVE-EP-01', row, 'P2: ' + row + ' with free text in its field → the not-approving line ' + (shown ? 'shows' : 'is absent (not an approval card)'), async (t) => {
    const d = await opened(t, deckFrame([make()]))
    await d.replace('FBTEST free words')
    assertLine(await d.state(), shown, 'en', row)
  })
}

for (const lang of ['en', 'zh']) {
  deckCase('DECK-APPROVE-ST-01', 'the line follows the text ' + lang, 'P2 (' + lang + '): an approval card then a question card: free text → the line; the approving label typed → gone; words added → back; a click on the approving option (the pick warning first, then picked) → gone; the other option picked → still absent; free text written after the card\'s header in DSH\'s composer → back; › to the question card → none there; ‹ → back on the approval card', async (t) => {
    const card = approvalCard()
    const other = qCard([single('q', 'FBTEST-AP other?', LABEL.plain)])
    const d = await opened(t, deckFrame([card, other]), { lang })
    const steps = [
      ['free text', () => d.replace('FBTEST not now'), true],
      ['the approving label typed', () => d.replace(LABEL.approve), false],
      ['words added', () => d.replace(LABEL.approve + ' FBTEST but later'), true],
      ['the approving option clicked twice', () => pick(d, [LABEL.approve, LABEL.approve]), false],
      ['the other option picked', () => pick(d, [LABEL.decline]), false],
      ['free text after the header in DSH\'s composer', () => d.setDraft(draftOf([], [card, card.questions[0], 'FBTEST from the composer'])), true],
    ]
    for (const [step, act, shown] of steps) {
      await act()
      const s = await until(d, (x) => lineOf(x).length === (shown ? 1 : 0))
      assertLine(s, shown, lang, 'after ' + step + ' (field ' + show(s.deck?.composer?.value) + ')')
    }
    await d.clickOn(HOOK.next)
    let s = await d.state()
    assert.equal(s.deck.front.key, entryKey(other))
    assertLine(s, false, lang, 'a question card')
    await d.clickOn(HOOK.prev)
    s = await until(d, (x) => lineOf(x).length === 1)
    assert.equal(s.deck.front.key, entryKey(card))
    assertLine(s, true, lang, 'back on the approval card')
  })
}

// ============================================================================ P3 confirming never sends
/** The card kinds of P3 and how the front is answered: [row, make, act(d, card) → the answer line]. */
const CONFIRM_KINDS = Object.freeze([
  ['a question card, typed', () => qCard([free('q', 'FBTEST-NS notes?')]), async (d) => { await d.replace('FBTEST typed answer'); return 'FBTEST typed answer' }],
  ['an approval card, the approving option', () => approvalCard(), async (d) => { await pick(d, [LABEL.approve]); return LABEL.approve }],
  ['an approval card, free text', () => approvalCard(), async (d) => { await d.replace('FBTEST not yet'); return 'FBTEST not yet' }],
  ['a review card, its option', () => reviewCard('fbtest-ns-review', 'FBTEST-NS review'), async (d, card) => { const label = card.questions[0].options[0].label; await pick(d, [label]); return label }],
])
const CONFIRMS = Object.freeze([['Enter', capture], ['the arrow', (d) => d.clickOn(HOOK.send)]])
/** P3's oracle after a confirm: plain, no submit, the inserts made while plain, DSH's composer editable, no POST. */
async function assertNotSent(d, note) {
  assert.equal((await d.input()).phase, DECK_LIVE.phase.plain, note + ': DSH\'s phase stays plain')
  assert.equal(await d.submits(), 0, note + ': DSH\'s submit() is never called')
  assert.deepEqual((await d.inserts()).filter((x) => x.phase !== DECK_LIVE.phase.plain || !x.ok), [], note + ': every write while plain, applied')
  assert.equal(await d.composerEditable(), true, note + ': DSH\'s composer stays editable')
  await assertNoSendPort(d, note)
}
/** DSH sends the draft (accepted): `card` is marked sent and leaves; `stays` is the one card left. */
async function assertSentOnSend(d, card, stays, note) {
  await d.sendDraft(true)
  const s = await until(d, (x) => x.sent.length > 0 && /\/ 1$/.test(x.deck?.count ?? ''))
  assert.ok(s.sent.some((x) => x.text.includes(WORDS.sent(1))), note + ': the sent line: ' + show(s.sent))
  assert.equal(order(s).includes(entryKey(card)), false, note + ': the sent card left')
  assert.equal(s.deck.front.key, entryKey(stays), note + ': the other card stays')
}
for (const [kind, make, act] of CONFIRM_KINDS) {
  for (const [way, confirm] of CONFIRMS) {
    deckCase('DECK-NOSEND-DT-01', kind + ', ' + way, 'P3: ' + kind + ' confirmed with ' + way + ' → no send: DSH\'s phase stays plain, submit() never called, DSH\'s composer editable, the draft holds its section then the next card\'s header; DSH\'s own send of that draft → the card is marked sent (Sent 1 answer) and leaves, the other stays', async (t) => {
      const card = make()
      const other = qCard([free('q', 'FBTEST-NS other?')])
      const d = await opened(t, deckFrame([card, other]))
      const line = await act(d, card)
      await confirm(d)
      const s = await until(d, (x) => x.deck?.front?.key === entryKey(other))
      assert.equal(s.deck.front.key, entryKey(other), 'precondition: confirmed (the next card in front)')
      await assertDraft(d, draftOf([[...entry(card), line]], entry(other)), 'the block')
      await assertNotSent(d, kind + ', ' + way)
      await assertSentOnSend(d, card, other, kind)
    })
  }
}

for (const [kind, make, act] of CONFIRM_KINDS.slice(0, 2)) {
  deckCase('DECK-NOSEND-EP-01', 'attachment, ' + kind, 'P3: an attachment in DSH\'s composer (attachmentIds) and ' + kind + ' confirmed → the block is still written, the attachment kept, no send; DSH\'s send → the card is marked sent', async (t) => {
    const card = make()
    const other = qCard([free('q', 'FBTEST-NS other?')])
    const d = await opened(t, deckFrame([card, other]))
    const ids = ['fbtest-attachment-1']
    await d.setAttachments(ids)
    const line = await act(d, card)
    await capture(d)
    await assertDraft(d, draftOf([[...entry(card), line]], entry(other)), 'the block beside the attachment')
    assert.deepEqual((await d.input()).attachmentIds, ids, 'the attachment is kept')
    await assertNotSent(d, 'attachment')
    await assertSentOnSend(d, card, other, 'attachment')
  })
}

deckCase('DECK-NOSEND-ST-01', 'empty answer, unrelated message', 'P3: text typed on a card then cleared (an empty answer), the window closed → nothing is written for it (the draft empty); an unrelated message sent from DSH\'s composer → nothing is marked sent, both cards still pending', async (t) => {
  const cards = [approvalCard(), qCard([free('q', 'FBTEST-NS other?')])]
  const d = await opened(t, deckFrame(cards))
  await d.replace('FBTEST soon gone')
  await d.replace('')
  await closeDeck(d)
  await assertDraft(d, '', 'nothing written for an empty answer')
  await d.setDraft('FBTEST unrelated message')
  await d.sendDraft(true)
  await sleep(SETTLE.outside)
  const s = await d.state()
  assert.deepEqual(s.sent, [], 'no sent line')
  assert.equal(s.pile?.count, '2', 'both cards still pending: ' + show(s.pile))
  assert.equal(await d.submits(), 0)
})

/** ST: confirmed, re-edited in DSH's composer, then sent: [row, make, act, the text the owner edits it to]. */
const REEDITS = Object.freeze([
  ['a question card', () => qCard([free('q', 'FBTEST-RE notes?')]), async (d) => { await d.replace('FBTEST first'); return 'FBTEST first' }, 'FBTEST latest'],
  ['an approval card, approved then changed to decline', () => approvalCard(), async (d) => { await pick(d, [LABEL.approve]); return LABEL.approve }, LABEL.decline],
])
for (const [row, make, act, latest] of REEDITS) {
  deckCase('DECK-NOSEND-ST-02', row, 'P3: ' + row + ' confirmed on the card, then its section re-edited in DSH\'s composer to ' + show(latest) + ' → not overwritten; the draft DSH sends (read while sending) carries ' + show(latest) + '; the card is marked sent', async (t) => {
    const card = make()
    const other = qCard([free('q', 'FBTEST-RE other?')])
    const d = await opened(t, deckFrame([card, other]))
    const first = await act(d, card)
    await capture(d)
    await assertDraft(d, draftOf([[...entry(card), first]], entry(other)), 'confirmed')
    const edited = draftOf([[...entry(card), latest]], entry(other))
    const writes = (await d.inserts()).length
    await d.setDraft(edited)
    await sleep(QUIET_MS)
    assert.equal(await draftNow(d), edited, 'the owner\'s edit is not overwritten')
    assert.equal((await d.inserts()).length, writes, 'no write over the edit')
    await d.setPhase(DECK_LIVE.phase.sending)
    assert.equal(await draftNow(d), edited, 'the draft being sent carries the latest text')
    await d.endSend(true)
    const s = await until(d, (x) => x.sent.length > 0)
    assert.ok(s.sent.some((x) => x.text.includes(WORDS.sent(1))), show(s.sent))
    assert.equal(order(s).includes(entryKey(card)), false, 'the card left')
    assert.equal(await d.submits(), 0)
  })
}
