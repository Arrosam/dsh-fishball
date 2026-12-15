/**
 * Only accepting carries the mark (the owner's second ruling on the review and approval cards, 2026-12-15), black box in
 * the live deck page (./support/deck-live.mjs), from the requirements alone, for BOTH card kinds through one table:
 * A1 the accepting option (a review's 接受, an approval's 批准) puts the invisible mark (U+2060) in DSH's draft, which is
 *    what makes DSH's Send take a bare choice; the rejecting option (退回, 拒绝: needsNote, as core reads an approval)
 *    puts NOTHING there: it shows selected, the draft stays as typed (empty: DSH's Send stays off) and a send posts nothing.
 * A2 any send whose draft lacks the mark is the rejection: typed text with nothing selected shows the rejecting option
 *    selected and posts {selected: [rejection], custom: the text}.
 * A3 a send holding the mark is the acceptance; typed text rides along as its note; the mark alone is a bare acceptance.
 * A4 the mark never reaches an answer; deleting it reverts the selection (to nothing, or to the rejection over text).
 * A5 a pasted text holding the mark arrives without it (no acceptance by paste); whitespace alone is no rejection.
 * A6 Skip over the mark alone still skips at once (no confirmation).
 * A7 a pick of an option that needs a note keeps its identity across a card switch, on a question WITHOUT
 *    choiceRequired too (it carries no mark, so the mark cannot be what keeps it). Only an approval or a review carries
 *    the mark (the owner's ruling, 2026-12-15, correcting the reading that marked every question), so A7's card is an
 *    approval without choiceRequired; a plain question writes the label instead (ask-text-pick.test.mjs).
 * A8 a paste whose HTML flavour alone holds the mark is taken over too: the text arrives without it (no acceptance by
 *    paste).
 * Techniques: EP (card kind), ST (type/pick/delete/send sequences), BVA (empty, whitespace, the mark alone), DT (draft ×
 * mark × pick → posted answer).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { deckLive } from './support/deck-live.mjs'
import { HOOK, REVIEW, WORDS, answerBody, deckFrame, entryKey, free, qCard, reviewCard, single } from './support/deck-cards.mjs'
import { QUIET_MS, SEND_WAYS, UNDO, assertNoPost, gestureOn, switchTo, assertPosts, bodiesOf, confirmBy, deckCase, openedWith, pick, pickedLabels, show, sleep, until } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())
const opened = openedWith(live)

/** Test data. */
const MARK = WORDS.mark
const NOTE = 'FBTEST 版本号用 3.2.0'
const visible = (draft) => draft.split(MARK).join('')
const marks = (draft) => draft.split(MARK).length - 1
/** An approval question as core serves it (question-shape.js reads its rejecting option as needsNote). */
const approvalCard = () => qCard([single('q', 'FBTEST-AM deploy?', [{ label: '批准', approve: true }, { label: '拒绝', needsNote: true }], { choiceRequired: true })])
/** [row, the card, its accepting label, its rejecting label]. */
const KINDS = Object.freeze([
  ['review', () => reviewCard('fbtest-am-review', 'FBTEST-AM review'), REVIEW.option.final, REVIEW.option.sendBack],
  ['approval', approvalCard, '批准', '拒绝'],
])
const nextCard = () => qCard([free('q', 'FBTEST-AM next?')])
async function openCard(t, make) {
  const card = make()
  const d = await opened(t, deckFrame([card, nextCard()]), { lang: 'zh' })
  return { card, d, q: card.questions[0] }
}
async function select(d, label) {
  await pick(d, [label])
  return until(d, (s) => show(pickedLabels(s)) === show([label]))
}
async function assertNoMarkPosted(d, note) {
  const text = JSON.stringify(await bodiesOf(d))
  assert.equal(text.includes(MARK) || text.includes('\\u2060'), false, note + ': the mark reached a posted answer: ' + text)
}

for (const [kind, make, ACCEPT, REJECT] of KINDS) {
  deckCase('AM-ST-01', kind + ': rejection alone', 'A1: a ' + kind + ' card; ' + REJECT + ' clicked on an empty draft → selected, NO mark (the draft stays empty, so DSH\'s Send has nothing to take), the "needs text" line; Enter → nothing posted', async (t) => {
    const { d } = await openCard(t, make)
    const s = await select(d, REJECT)
    assert.deepEqual([s.draft, pickedLabels(s), s.deck.front.noteNeeded], ['', [REJECT], [WORDS.noteNeeded.zh(REJECT)]])
    await d.enter()
    await assertNoPost(d, REJECT + ' alone')
  })

  for (const [way, send] of SEND_WAYS) {
    deckCase('AM-ST-02', kind + ': text alone is a rejection, ' + way, 'A2: a ' + kind + ' card; text typed, nothing clicked → ' + REJECT + ' shows selected, no choice line; sent by ' + way + ' → ONE POST {selected: [' + REJECT + '], custom: the text}', async (t) => {
      const { card, d, q } = await openCard(t, make)
      await d.setDraft(NOTE)
      const s = await until(d, (x) => pickedLabels(x).length === 1)
      assert.deepEqual([pickedLabels(s), s.deck.front.choiceNeeded], [[REJECT], []])
      await confirmBy(d, () => send(d))
      await assertPosts(d, [answerBody(card, q, [REJECT], NOTE)], way)
    })
  }

  deckCase('AM-ST-03', kind + ': text first, then accept', 'A1/A3: a ' + kind + ' card; text typed, then ' + ACCEPT + ' clicked → the mark joins the text (one mark, the visible text unchanged), ' + ACCEPT + ' selected; Enter → ONE POST {selected: [' + ACCEPT + '], custom: the text} without the mark', async (t) => {
    const { card, d, q } = await openCard(t, make)
    await d.setDraft(NOTE)
    await until(d, (x) => pickedLabels(x).length === 1)
    const s = await select(d, ACCEPT)
    assert.deepEqual([visible(s.draft), marks(s.draft)], [NOTE, 1])
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [answerBody(card, q, [ACCEPT], NOTE)], 'accept with a note')
    await assertNoMarkPosted(d, kind)
  })

  deckCase('AM-ST-04', kind + ': accept, then the text deleted', 'A3: a ' + kind + ' card; ' + ACCEPT + ' clicked and a note typed, then the note deleted (the mark remains) → ' + ACCEPT + ' still selected; Enter → ONE POST {selected: [' + ACCEPT + ']} (a bare acceptance)', async (t) => {
    const { card, d, q } = await openCard(t, make)
    const s0 = await select(d, ACCEPT)
    await d.setDraft(s0.draft + NOTE)
    await until(d, (x) => x.draft.endsWith(NOTE))
    await d.setDraft(MARK)
    const s = await until(d, (x) => x.draft === MARK)
    assert.deepEqual(pickedLabels(s), [ACCEPT])
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [answerBody(card, q, [ACCEPT])], 'bare acceptance')
  })

  deckCase('AM-ST-05', kind + ': the mark deleted', 'A4: a ' + kind + ' card; ' + ACCEPT + ' clicked (the draft only the mark), the mark deleted → nothing selected, the draft empty, Enter posts nothing; ' + ACCEPT + ' clicked again and a note typed, the mark deleted → the selection reverts to ' + REJECT + ' (the send is now a rejection)', async (t) => {
    const { card, d, q } = await openCard(t, make)
    await select(d, ACCEPT)
    await d.setDraft('')
    let s = await until(d, (x) => x.draft === '' && pickedLabels(x).length === 0)
    assert.deepEqual(pickedLabels(s), [])
    await d.enter()
    await assertNoPost(d, 'the mark deleted')
    const s0 = await select(d, ACCEPT)
    await d.setDraft(s0.draft + NOTE)
    await until(d, (x) => x.draft.endsWith(NOTE))
    await d.setDraft(NOTE)
    s = await until(d, (x) => x.draft === NOTE && show(pickedLabels(x)) === show([REJECT]))
    assert.deepEqual(pickedLabels(s), [REJECT], 'the selection visibly reverted')
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [answerBody(card, q, [REJECT], NOTE)], 'now a rejection')
  })

  deckCase('AM-ST-07', kind + ': the mark undone', 'A4: a ' + kind + ' card (history kept); ' + ACCEPT + ' clicked (one mark), then undo → the mark gone, nothing selected, Enter posts nothing', async (t) => {
    const card = make()
    const d = await opened(t, deckFrame([card, nextCard()]), { lang: 'zh', history: true })
    const s0 = await select(d, ACCEPT)
    assert.equal(marks(s0.draft), 1)
    const [, undoType, undoInit] = UNDO[0]
    await gestureOn(d, undoType, undoInit)
    const s = await until(d, (x) => x.draft === '' && pickedLabels(x).length === 0)
    assert.deepEqual([s.draft, pickedLabels(s)], ['', []], 'the undo took the mark and the selection')
    await d.enter()
    await assertNoPost(d, 'after the undo')
  })

  deckCase('AM-ST-06', kind + ': accept, then reject', 'A1: a ' + kind + ' card; ' + ACCEPT + ' clicked and a note typed, then ' + REJECT + ' clicked → the mark is taken out (the visible text unchanged), ' + REJECT + ' selected; Enter → ONE POST {selected: [' + REJECT + '], custom: the note}', async (t) => {
    const { card, d, q } = await openCard(t, make)
    const s0 = await select(d, ACCEPT)
    await d.setDraft(s0.draft + NOTE)
    await until(d, (x) => x.draft.endsWith(NOTE))
    const s = await select(d, REJECT)
    await until(d, (x) => marks(x.draft) === 0)
    assert.deepEqual([visible((await d.state()).draft), marks((await d.state()).draft), pickedLabels(s)], [NOTE, 0, [REJECT]])
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [answerBody(card, q, [REJECT], NOTE)], 'switched to the rejection')
  })

  deckCase('AM-EP-01', kind + ': paste holding the mark', 'A5: a ' + kind + ' card, nothing selected, the draft empty; a text holding the mark pasted → it arrives without the mark, ' + REJECT + ' shows selected (no acceptance by paste); Enter → {selected: [' + REJECT + '], custom: the pasted text}', async (t) => {
    const { card, d, q } = await openCard(t, make)
    const taken = await d.run('(' + PASTE + ')(' + JSON.stringify(MARK + 'FBTEST pasted' + MARK) + ')')
    assert.equal(taken, true, 'the marked paste was taken over')
    const s = await until(d, (x) => x.draft === 'FBTEST pasted' && pickedLabels(x).length === 1)
    assert.deepEqual([marks(s.draft), pickedLabels(s)], [0, [REJECT]])
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [answerBody(card, q, [REJECT], 'FBTEST pasted')], 'pasted rejection')
    await assertNoMarkPosted(d, kind)
  })

  for (const [row, clicked] of [['nothing selected', null], [REJECT + ' selected', REJECT]]) {
    deckCase('AM-BVA-01', kind + ': whitespace only, ' + row, 'A5: a ' + kind + ' card, ' + row + ', the draft spaces and a line break only → never an acceptance and no rejection: Enter posts nothing, the card stays', async (t) => {
      const { d } = await openCard(t, make)
      if (clicked) await select(d, clicked)
      await d.setDraft('  \n ')
      await sleep(QUIET_MS)
      const s = await d.state()
      assert.deepEqual(pickedLabels(s), clicked ? [clicked] : [], 'no implied pick from blank text')
      await d.enter()
      await assertNoPost(d, row)
    })
  }

  // A projected review has no Skip (requiresAnswer): the row is the cards that show one.
  if (!make().requiresAnswer) deckCase('AM-EP-02', kind + ': Skip over the mark alone', 'A6: a ' + kind + ' card; ' + ACCEPT + ' clicked (the draft only the mark) → one Skip click skips at once, no confirmation tooltip', async (t) => {
    const { card, d, q } = await openCard(t, make)
    await select(d, ACCEPT)
    await confirmBy(d, () => d.clickOn(HOOK.skip))
    assert.deepEqual((await d.state()).tooltips, [])
    await assertPosts(d, [answerBody(card, q, [])], 'skipped at once')
  })
}

deckCase('AM-ST-08', 'a needs-note pick survives a card switch', 'A7: an approval single-choice card without choiceRequired, options FBTEST Yes (approve) and FBTEST No (needsNote); FBTEST No clicked and "VFY why" typed; another card brought to the front and this one back → FBTEST No still selected, the text back; Enter → ONE POST {selected: [FBTEST No], custom: "VFY why"}, never the note alone', async (t) => {
  const card = qCard([single('q', 'FBTEST-AM ship it?', [{ label: 'FBTEST Yes', approve: true }, { label: 'FBTEST No', needsNote: true }])])
  const other = nextCard()
  const d = await opened(t, deckFrame([card, other]))
  const s0 = await select(d, 'FBTEST No')
  assert.equal(marks(s0.draft), 0, 'a needs-note pick carries no mark')
  await d.setDraft('VFY why')
  await until(d, (x) => x.draft === 'VFY why')
  await switchTo(d, entryKey(other))
  await switchTo(d, entryKey(card))
  const s = await until(d, (x) => x.draft === 'VFY why' && pickedLabels(x).length === 1)
  assert.deepEqual([s.draft, pickedLabels(s)], ['VFY why', ['FBTEST No']], 'the pick and the text came back together')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(card, card.questions[0], ['FBTEST No'], 'VFY why')], 'after the switch')
})

for (const [kind, make, , REJECT] of KINDS) {
  for (const [row, flavours] of [['HTML only', { 'text/html': '<p>' + MARK + 'FBTEST html</p>' }], ['plain clean, HTML marked', { 'text/plain': 'FBTEST html', 'text/html': '<b>FBTEST' + MARK + ' html</b>' }]]) {
    deckCase('AM-EP-03', kind + ': paste, ' + row, 'A8: a ' + kind + ' card, nothing selected, the draft empty; a paste whose ' + row + ' flavour holds the mark → taken over: "FBTEST html" arrives without the mark, ' + REJECT + ' shows selected; Enter → {selected: [' + REJECT + '], custom: "FBTEST html"}', async (t) => {
      const { card, d, q } = await openCard(t, make)
      assert.equal(await d.run('(' + PASTE_FLAVOURS + ')(' + JSON.stringify(flavours) + ')'), true, 'the marked paste was taken over')
      const s = await until(d, (x) => x.draft === 'FBTEST html' && pickedLabels(x).length === 1)
      assert.deepEqual([s.draft, marks(s.draft), pickedLabels(s)], ['FBTEST html', 0, [REJECT]])
      await confirmBy(d, () => d.enter())
      await assertPosts(d, [answerBody(card, q, [REJECT], 'FBTEST html')], row)
      await assertNoMarkPosted(d, row)
    })
  }
}

/** Page-side: dispatch a paste carrying 'flavours' ({type: data}) on DSH's editor; answers whether it was default-prevented. */
const PASTE_FLAVOURS = String(function pasteFlavours(flavours) {
  const editor = document.querySelector('[data-composer-input]')
  const data = new DataTransfer()
  for (const [type, value] of Object.entries(flavours)) data.setData(type, value)
  const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
  editor.dispatchEvent(event)
  return event.defaultPrevented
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