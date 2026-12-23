/**
 * Small leftovers of the review round on the question deck, written from the requirements R1, R2 and R8 alone (no client
 * source is read), over the live deck page (support/deck-live.mjs; two cases over the deck's store):
 *  R1 a returned answer that selected a rejecting option (needsNote, not approve) with text comes back as that text with
 *     the option shown picked, no selection mark in the draft; Enter sends exactly the same answer, no clicked flag.
 *     A returned answer that approves on the card as it is now, or whose option is gone, is never a click: its text comes back
 *     with the selection mark, nothing picked, and only a new click can send it.
 *  R2 a projected card whose options are replaced in place drops the click made on the old ones, for good: nothing shows
 *     picked because of it and Enter sends nothing selecting from it; typed text stays. Display-only changes keep it.
 *     A click dropped without a note leaves the selection mark alone in the draft: the card then asks to choose (F1).
 *  R8 the queue line, its notes and its Retry are Chinese in a Chinese interface, and follow a language switch.
 * Techniques: DT (card × place; what changed in the answer shape), ST (click → replaced → changed back → clicked again;
 * behind; reload), BVA (1 and 2 queued replies), EP (the notes). Controls are marked "control". Already covered elsewhere
 * and not repeated: a returned plain text and a returned approve + needsNote (card-answer-returned.test.mjs), the pick and
 * skip tooltips' fixed words in both languages (question-deck.test.mjs).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { asksModel } from './support/asks-model.mjs'
import { DECK_LIVE, deckLive } from './support/deck-live.mjs'
import { HOOK, MANAGER, REVIEW, REVIEW_SOURCE, STORE, WORDS, answerBody, deckFrame, entryKey, free, projectedCard, qCard, reviewCard, single } from './support/deck-cards.mjs'
import { QUIET_MS, SEND_WAYS, answer, assertDraft, assertPosts, bodiesOf, closeDeck, confirmBy, deckCase, openedWith, pick, pickedLabels, show, sleep, switchTo, until, untilValue } from './support/deck-steps.mjs'

/** Test data. */
const MARK = WORDS.mark
const NOTE = 'FBTEST-RVL not this way'
const request = (digit) => ({ sessionId: 'fbtest-s1', requestId: 'apr_' + digit.repeat(32) })
const APPROVE = Object.freeze({ label: 'Approve', approve: true })
const LATER = Object.freeze({ label: 'Later' })
const DECLINE = Object.freeze({ label: 'Decline', needsNote: true })
const live = deckLive()
after(() => live.stop())
const opened = openedWith(live)
const nextCard = (extra) => qCard([free('q', 'FBTEST-RVL next?')], extra)

// ============================================================================ R1 returned rejections
const approvalCard = () => qCard([single('q', 'FBTEST-RVL wipe the disk?', [APPROVE, DECLINE], { choiceRequired: true, request: request('4') })])
const REJECTIONS = Object.freeze([
  ['a review card\'s Send back', () => reviewCard('fbtest-rvl-review', 'FBTEST-RVL review'), REVIEW.option.sendBack],
  ['an approval card\'s Decline', approvalCard, DECLINE.label],
])
const givenBack = (card, selected, custom) => ({ ...card, returnedAnswers: [{ id: card.questions[0].id, selected, ...(custom === undefined ? {} : { custom }), returnedAt: card.askedAt + 1, reason: 'FBTEST-RVL worker busy' }] })
/** Where the card is when its answer comes back: the page with it in front at last. */
const PLACES = Object.freeze([
  ['in front', (t, card) => opened(t, deckFrame([card, nextCard()]))],
  ['behind, opened later', async (t, card) => {
    const front = nextCard({ askedAt: card.askedAt - 1 })
    const { returnedAnswers, ...before } = card
    const d = await opened(t, deckFrame([front, before]))
    await d.deliver(deckFrame([front, card]))
    await switchTo(d, entryKey(card))
    return d
  }],
])
for (const [row, make, label] of REJECTIONS) {
  for (const [place, arrive] of PLACES) {
    deckCase('RVL-1-DT-01', row + ', ' + place, 'R1 DT: ' + row + ' with text comes back to its card ' + place + ': the text alone is the draft (no mark), the option shows picked; Enter → ONE POST of the same selected and custom, no clicked', async (t) => {
      const card = make()
      const d = await arrive(t, givenBack(card, [label], NOTE))
      await assertDraft(d, NOTE, 'the returned text, no mark')
      const s = await until(d, (x) => pickedLabels(x).length > 0)
      assert.deepEqual(pickedLabels(s), [label], 'the rejecting option shows picked')
      await confirmBy(d, () => d.enter())
      await assertPosts(d, [answerBody(card, card.questions[0], [label], NOTE)], 'sent again')
    })
  }
}

// ============================================================================ R1 returned approvals (never a click)
const NOTED_APPROVE = Object.freeze({ ...APPROVE, needsNote: true })
const YES = Object.freeze({ label: 'Yes', approve: true })
/** The card as it is now, once its answer came back: [row, its options, its request's digit]. What the answer selected is the approving option's label. */
const APPROVED = Object.freeze([
  ['the same request', [APPROVE, DECLINE], '4'],
  ['now about another request', [LATER, APPROVE], '7'],
  ['options reordered', [DECLINE, APPROVE], '4'],
  ['an old plain "Yes", now the approving option\'s label', [YES, { label: 'No' }], '4'],
  ['approve + needsNote alone', [NOTED_APPROVE], '4'],
  ['approve + needsNote beside Decline', [NOTED_APPROVE, DECLINE], '4'],
])
const postedAnswers = async (d) => (await bodiesOf(d)).flatMap(({ cards }) => cards.flatMap((card) => card.answers))
/** Text and selection marks of a draft. */
const draftParts = (draft) => ({ text: draft.replaceAll(MARK, ''), marks: draft.split(MARK).length - 1 })
/** What a card shows of its returned answer `custom`, and what a mere Enter then sends. */
async function returnedShown(t, card, selected, custom) {
  const d = await opened(t, deckFrame([givenBack(card, selected, custom), nextCard()]))
  await until(d, (s) => (custom ? draftParts(s.draft).text !== '' : (s.deck?.front?.refused ?? []).length > 0))
  await sleep(QUIET_MS)
  const s = await d.state()
  await d.enter()
  await sleep(QUIET_MS)
  return { d, shown: { ...draftParts(s.draft), picked: pickedLabels(s), sent: await postedAnswers(d) } }
}
const NOTHING = Object.freeze({ picked: [], sent: [] })
deckCase('RVL-1-DT-02', 'an approval with text', 'R1 DT (the card now: ' + APPROVED.map(([row]) => row).join('; ') + '): its returned approving answer is no click: the text is the draft again with the selection mark, nothing shows picked, the card asks to choose and Enter sends nothing; the approving option clicked → ONE POST with that text and clicked: true', async (t) => {
  const seen = {}
  for (const [row, options, digit] of APPROVED) {
    const card = qCard([single('q', 'FBTEST-RVL wipe the disk?', options, { choiceRequired: true, request: request(digit) })])
    const { label } = options.find((option) => option.approve)
    const { d, shown } = await returnedShown(t, card, [label], NOTE)
    seen[row] = { ...shown, asks: (await d.state()).deck?.front?.choiceNeeded?.length ?? 0 }
    if (shown.text !== NOTE || shown.sent.length || shown.picked.length) continue // already wrong; reported below with every row
    await pick(d, [label])
    await until(d, (s) => pickedLabels(s).includes(label))
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [answerBody(card, card.questions[0], [label], NOTE)], row + ', clicked afresh')
  }
  assert.deepEqual(seen, Object.fromEntries(APPROVED.map(([row]) => [row, { text: NOTE, marks: 1, ...NOTHING, asks: 1 }])))
})
deckCase('RVL-1-DT-03', 'an approval without text', 'R1 DT: the same cards, the returned approving answer without a text: an empty draft, nothing picked, Enter sends nothing', async (t) => {
  const seen = {}
  for (const [row, options, digit] of APPROVED) {
    const card = qCard([single('q', 'FBTEST-RVL wipe the disk?', options, { choiceRequired: true, request: request(digit) })])
    seen[row] = (await returnedShown(t, card, [options.find((option) => option.approve).label])).shown
  }
  assert.deepEqual(seen, Object.fromEntries(APPROVED.map(([row]) => [row, { text: '', marks: 0, ...NOTHING }])))
})
deckCase('RVL-1-ST-01', 'an option renamed since', 'R1 ST: a review sent back with a reason in Chinese (' + REVIEW.option.sendBack + '), its card in English by the time the return is seen: the reason is the draft with the selection mark, nothing shows picked, Enter sends nothing; Send back clicked → ONE POST with that reason', async (t) => {
  const label = 'Send back'
  const card = qCard([single('fbtest-rvl-renamed', 'FBTEST-RVL Accept this task?', ['Accept', { label, needsNote: true }], { choiceRequired: true })], { cardId: 'fbtest-rvl-renamed', requiresAnswer: true, source: REVIEW_SOURCE })
  const { d, shown } = await returnedShown(t, card, [REVIEW.option.sendBack], NOTE)
  assert.deepEqual(shown, { text: NOTE, marks: 1, ...NOTHING })
  await pick(d, [label])
  await until(d, (s) => pickedLabels(s).includes(label))
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(card, card.questions[0], [label], NOTE)], 'clicked afresh')
})

// ============================================================================ R2 options replaced in place
const BASE = Object.freeze({ options: [LATER, APPROVE], choiceRequired: true, request: request('5') })
/** The projected card (one cardId, one question id) with `change` over BASE, as version `version`. */
const swapCard = (version, { options, question = 'FBTEST-RVL wipe it?', ...extra } = {}, id = 'fbtest-rvl-swap', askedAt = 5) =>
  projectedCard([single('q', question, options ?? BASE.options, { choiceRequired: BASE.choiceRequired, request: BASE.request, ...extra })], 'fbtest-other-plugin', { cardId: id, askedAt, version })
const selecting = async (d) => (await bodiesOf(d)).flatMap(({ cards }) => cards.flatMap((card) => card.answers)).filter((a) => a.selected.length > 0 || Object.hasOwn(a, 'clicked'))
/** Nothing shows picked, and Enter posts no answer that selects. */
async function assertDropped(d, label) {
  await sleep(QUIET_MS)
  assert.deepEqual(pickedLabels(await d.state()), [], label + ': nothing shows picked')
  await d.enter()
  await sleep(QUIET_MS)
  assert.deepEqual(await selecting(d), [], label + ': Enter sends no selection')
}
async function clicked(d, label) {
  await pick(d, [label])
  assert.deepEqual(pickedLabels(await until(d, (x) => pickedLabels(x).includes(label))), [label], 'precondition: ' + label + ' clicked')
}
/** The page with the card of `first` in front and `label` clicked on it. */
async function clickedPage(t, label = LATER.label, first = swapCard('v1'), others = []) {
  const d = await opened(t, deckFrame([first, ...others]))
  await clicked(d, label)
  return d
}
/** What changes in the answer shape, by where it is: [row, the card before, the option clicked, the card after]. */
const RESHAPED = Object.freeze({
  'the options': [
    ['options reordered', {}, LATER, { options: [APPROVE, LATER] }],
    ['the clicked option relabelled', {}, LATER, { options: [{ label: 'Go ahead' }, APPROVE] }],
    ['an option added at the end', {}, LATER, { options: [LATER, APPROVE, { label: 'Never' }] }],
    ['another option removed', {}, LATER, { options: [LATER] }],
  ],
  'an option\'s flags': [
    ['the clicked option now approves', { options: [LATER, { label: 'Go' }, APPROVE] }, { label: 'Go' }, { options: [LATER, { label: 'Go', approve: true }, APPROVE] }],
    ['the clicked option now needs text', {}, APPROVE, { options: [LATER, { ...APPROVE, needsNote: true }] }],
  ],
  'the question': [
    ['choiceRequired dropped', {}, APPROVE, { choiceRequired: false }],
    ['now multi_select', {}, LATER, { multi_select: true }],
    ['another request', {}, APPROVE, { request: request('6') }],
  ],
})
for (const [part, rows] of Object.entries(RESHAPED)) {
  deckCase('RVL-2-DT-01', part, 'R2 DT/ST: an option clicked, then the front card replaced in place (' + rows.map(([row]) => row).join('; ') + '): nothing shows picked and Enter sends no selection; changed back: still dropped', async (t) => {
    for (const [row, before, option, after] of rows) {
      const d = await clickedPage(t, option.label, swapCard('v1', before))
      await d.deliver(deckFrame([swapCard('v2', after)]))
      await assertDropped(d, row)
      await d.deliver(deckFrame([swapCard('v3', before)]))
      await assertDropped(d, row + ', changed back')
    }
  })
}
// A plain question's click writes the label as the draft's text, and there a text equal to a label picks it by itself
// (ask-text-pick.test.mjs), so only the approval is asserted: that text must not become a click on it.
deckCase('RVL-2-DT-02', 'control: a plain question\'s option now approves', 'R2 control: Go clicked on a question without approving options, then Go approves: nothing shows picked and Enter never approves', async (t) => {
  const d = await clickedPage(t, 'Go', swapCard('v1', { options: [LATER, { label: 'Go' }] }))
  await d.deliver(deckFrame([swapCard('v2', { options: [LATER, { label: 'Go', approve: true }] })]))
  await assertDropped(d, 'Go now approves')
})
const REORDERED = Object.freeze({ options: [APPROVE, LATER] })
const plainDraft = (s) => s.draft.replaceAll(MARK, '')
const typeNote = async (d) => { await d.setDraft(MARK + NOTE); await until(d, (s) => s.draft === MARK + NOTE && pickedLabels(s).length === 1) }
/** Ways the replaced card is met again: [row, from the page with the click and its note made on v1 to v2 in front]. */
const MET = Object.freeze([
  ['in front', (d, frame) => d.deliver(frame)],
  ['behind another card', async (d, frame, other) => { await switchTo(d, entryKey(other)); await d.deliver(frame) }],
  ['across a reload', async (d, frame) => {
    await sleep(QUIET_MS)
    const { draft } = await d.state()
    await d.reload()
    // DSH restores its own composer draft on a reload; this page's composer starts empty.
    await d.setDraft(draft)
    await d.deliver(frame)
    if ((await d.state()).deck === null) await d.openDeck()
  }],
])
for (const [row, meet] of MET) {
  deckCase('RVL-2-ST-01', 'click and text, ' + row, 'R2 ST: Later clicked and text typed, then the card ' + row + ' gets its options reordered: the text stays, nothing shows picked, Enter sends no selection; Approve clicked afresh, Enter → ONE POST with that text and clicked: true', async (t) => {
    const other = nextCard({ askedAt: 9 })
    const d = await clickedPage(t, LATER.label, swapCard('v1'), [other])
    await typeNote(d)
    const card = swapCard('v2', REORDERED)
    await meet(d, deckFrame([card, other]), other)
    await switchTo(d, entryKey(card))
    assert.equal(plainDraft(await until(d, (s) => plainDraft(s) === NOTE)), NOTE, 'the typed text stays')
    await assertDropped(d, row)
    await clicked(d, APPROVE.label)
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [answerBody(card, card.questions[0], [APPROVE.label], NOTE)], 'clicked afresh')
  })
}
const SCOPE = 'fbtest-rvl-scope'
/** The deck's store following `cards`, the first one bound to the composer with Later clicked on it. */
function clickedStore(...cards) {
  const m = asksModel()
  const listed = (...list) => m.entriesOf({ managerSessionId: MANAGER, deckId: 'fbtest-rvl-round', queuedCount: 0, cards: list }, MANAGER)
  const store = m.deckStore(SCOPE)
  store.scope(SCOPE)
  const entries = listed(...cards)
  const [entry] = entries
  store.follow(entries)
  store.rebind(entry.key, m.EMPTY_DRAFT, () => entry)
  const click = m.pickChoice(entry.question, '', 0, undefined, entry.kind)
  store.set({ chosen: Object.freeze({ key: entry.key, ...click }) })
  return { m, listed, store, entries, click }
}
caseTest('RVL-2-ST-02', 'gone for one frame, the deck\'s store', 'R2 ST: Later clicked on a card bound to the composer; one frame lists the card no more, the next lists the same card and question with its options reordered, the composer never bound anew: the click is gone, Approve neither shows picked nor is sent', () => {
  const { m, listed, store, click } = clickedStore(swapCard('v1'))
  store.follow(listed())
  const [back] = listed(swapCard('v2', REORDERED))
  store.follow([back])
  const chosen = store.get().chosen ?? undefined
  assert.deepEqual(m.pickedOf(back.question, click.mark, chosen, back.kind), [false, false], 'nothing shows picked')
  assert.deepEqual(m.wireAnswerOf(back.question, click.mark, chosen, back.kind).selected, [], 'nothing selected')
})
deckCase('RVL-2-ST-02', 'control: gone for one frame, the live deck', 'R2 control: Later clicked and text typed; the card, in front and then behind another, is missing from one live frame and comes back with its options reordered: nothing shows picked and Enter sends no selection', async (t) => {
  for (const front of [true, false]) {
    const other = nextCard({ askedAt: 9 })
    const d = await clickedPage(t, LATER.label, swapCard('v1'), [other])
    await typeNote(d)
    if (!front) await switchTo(d, entryKey(other))
    await d.deliver(deckFrame([other]))
    await until(d, (s) => s.deck?.front?.key === entryKey(other))
    const card = swapCard('v2', REORDERED)
    await d.deliver(deckFrame([card, other]))
    await switchTo(d, entryKey(card))
    await assertDropped(d, front ? 'in front' : 'behind')
  }
})
caseTest('RVL-2-ST-04', 'control: a kept card withdrawn, the deck\'s store', 'R2 control ST: a card kept behind with a pick, a note and an attachment is gone from a live frame: that frame drops its kept draft from the state and from storage and hands its attachment back once (the next frame hands back none); the card listed again later has neither note nor attachment', (t) => {
  const values = new Map()
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const area = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, String(value)) }, removeItem: (key) => { values.delete(key) } }
  Object.defineProperty(globalThis, 'localStorage', { value: area, configurable: true, writable: true })
  t.after(() => { if (saved) Object.defineProperty(globalThis, 'localStorage', saved); else delete globalThis.localStorage })
  const [card, other] = [swapCard('v1'), nextCard({ askedAt: 9 })]
  const { m, listed, store, entries: [kept, front], click } = clickedStore(card, other)
  const attachmentId = 'fbtest-rvl-attachment'
  store.rebind(front.key, { ...m.EMPTY_DRAFT, text: click.mark + NOTE, attachmentIds: [attachmentId] }, (key) => [kept, front].find((entry) => entry.key === key))
  const held = () => {
    const draft = store.get().drafts[kept.key]
    return { state: draft ? [draft.text, [...draft.attachmentIds], [...draft.picks ?? []]] : null, stored: JSON.parse(values.get(STORE.drafts(SCOPE)) ?? '{}').drafts?.[kept.key]?.text ?? null }
  }
  assert.deepEqual(held(), { state: [click.mark + NOTE, [attachmentId], [0]], stored: click.mark + NOTE }, 'precondition: kept behind with its pick, note and attachment')
  const gone = { state: null, stored: null }
  const release = () => [...store.follow(listed(other))]
  assert.deepEqual([release(), held()], [[attachmentId], gone], 'the frame without the card')
  assert.deepEqual([release(), held()], [[], gone], 'the next frame')
  const back = [...store.follow(listed(card, other))]
  assert.deepEqual([back, held()], [[], gone], 'listed again')
  const { load } = store.rebind(kept.key, m.EMPTY_DRAFT, () => kept)
  assert.deepEqual([load.text, [...load.attachmentIds]], ['', []], 'opened again: an empty draft')
})
/**
 * The draft binding as the build before R2 stored it (localStorage; a fixture written by hand, so it stays that build's):
 * Approve clicked and NOTE typed on the card, still bound to DSH's composer (`chosen`) or kept while another card was open.
 */
const EARLIER = Object.freeze([
  ['bound to the composer', (key) => ({ draftKey: key, drafts: {}, home: null, chosen: { text: null, picks: [1] } }), MARK + NOTE],
  ['kept for its card', (key) => ({ draftKey: null, drafts: { [key]: { text: MARK + NOTE, references: [], command: null, picks: [1] } }, home: null }), ''],
])
for (const [row, binding, composer] of EARLIER) {
  deckCase('RVL-2-ST-03', 'a click stored by an earlier build, ' + row, 'R2 ST: the stored binding of an earlier build (' + row + ') has Approve clicked with a text, the options unchanged since: the text comes back, nothing shows picked, Enter sends no selection; clicked afresh → ONE POST with the text and clicked: true', async (t) => {
    const card = swapCard('v1')
    const seed = [STORE.drafts(MANAGER), JSON.stringify(binding(entryKey(card)))].map((v) => JSON.stringify(v)).join(', ')
    const d = await live.open(t, { beforeLoad: '() => localStorage.setItem(' + seed + ')' })
    if (composer) await d.setDraft(composer)
    await d.deliver(deckFrame([card, nextCard({ askedAt: 9 })]))
    if ((await d.state()).deck === null) await d.openDeck()
    assert.equal(plainDraft(await until(d, (s) => plainDraft(s) === NOTE)), NOTE, 'the text comes back')
    await assertDropped(d, row)
    await clicked(d, APPROVE.label)
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [answerBody(card, card.questions[0], [APPROVE.label], NOTE)], 'clicked afresh')
  })
}
deckCase('RVL-2-ST-05', 'control: kept behind across a reload', 'R2 control: Approve clicked with a note, the card behind another one when the page reloads: the options unchanged → the click is back and is sent; reordered → nothing shows picked and Enter sends no selection', async (t) => {
  for (const [row, change, kept] of [['unchanged', {}, true], ['reordered', REORDERED, false]]) {
    const other = nextCard({ askedAt: 9 })
    const d = await clickedPage(t, APPROVE.label, swapCard('v1'), [other])
    await typeNote(d)
    await switchTo(d, entryKey(other))
    const card = swapCard('v2', change)
    await MET[2][1](d, deckFrame([card, other]))
    await switchTo(d, entryKey(card))
    assert.equal(plainDraft(await until(d, (s) => plainDraft(s) === NOTE)), NOTE, row + ': the text')
    if (!kept) { await assertDropped(d, row); continue }
    assert.deepEqual(pickedLabels(await until(d, (s) => pickedLabels(s).length > 0)), [APPROVE.label], row + ': the click')
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [answerBody(card, card.questions[0], [APPROVE.label], NOTE)], row)
  }
})
for (const [row, change, [place, meet]] of [
  ['the version alone', {}, MET[2]],
  ['question text, detail and an option\'s description', { question: 'FBTEST-RVL wipe it now?', detail: 'FBTEST-RVL more words', options: [{ ...LATER, description: 'FBTEST-RVL in an hour' }, APPROVE] }, MET[0]],
]) {
  deckCase('RVL-2-EP-01', 'control: ' + row + ', ' + place, 'R2 control: Approve clicked, then ' + row + ' changes, the card ' + place + ': the click stays; Enter → ONE POST with clicked: true and the new version', async (t) => {
    const d = await clickedPage(t, APPROVE.label)
    const card = swapCard('v2', change)
    await meet(d, deckFrame([card]))
    assert.deepEqual(pickedLabels(await until(d, (s) => pickedLabels(s).length > 0)), [APPROVE.label], 'still picked')
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [answerBody(card, card.questions[0], [APPROVE.label])], row)
  })
}
deckCase('RVL-2-EP-02', 'control: another card\'s click', 'R2 control: Approve clicked on two cards, the front one\'s options reordered: the other card\'s click stays and is sent', async (t) => {
  const other = swapCard('v1', {}, 'fbtest-rvl-other', 9)
  const d = await clickedPage(t, APPROVE.label, swapCard('v1'), [other])
  await switchTo(d, entryKey(other))
  await clicked(d, APPROVE.label)
  await switchTo(d, entryKey(swapCard('v1')))
  await d.deliver(deckFrame([swapCard('v2', REORDERED), other]))
  await switchTo(d, entryKey(other))
  assert.deepEqual(pickedLabels(await until(d, (s) => pickedLabels(s).length > 0)), [APPROVE.label], 'still picked')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(other, other.questions[0], [APPROVE.label])], 'the other card')
})

// ============================================================================ the selection mark left alone
const choiceLine = (s) => s.deck?.front?.choiceNeeded ?? []
const EN_REVIEW = Object.freeze({ options: [{ label: 'Accept' }, { label: 'Send back', needsNote: true }] })
const reviewOf = (version, options) => qCard([single('fbtest-rvl-mark', 'FBTEST-RVL accept?', options, { choiceRequired: true })], { cardId: 'fbtest-rvl-mark', requiresAnswer: true, source: REVIEW_SOURCE, askedAt: 5, version })
/** A click without a note whose options then change: [row, language, the card clicked, the option, the card after, how it is met, the option clicked next]. */
const MARK_LEFT = Object.freeze([
  ['an approval, options reordered', 'en', swapCard('v1'), LATER.label, swapCard('v2', REORDERED), MET[0][1], APPROVE.label],
  ['an approval, options reordered', 'zh', swapCard('v1'), APPROVE.label, swapCard('v2', REORDERED), MET[0][1], APPROVE.label],
  ['a review, options renamed', 'zh', reviewOf('v1', [REVIEW.option.final, { label: REVIEW.option.sendBack, needsNote: true }]), REVIEW.option.final, reviewOf('v2', EN_REVIEW.options), MET[0][1], 'Accept'],
  ['an approval, new options after a reload', 'en', swapCard('v1'), APPROVE.label, swapCard('v2', REORDERED), MET[2][1], APPROVE.label],
])
for (const [row, lang, before, label, after, meet, next] of MARK_LEFT) {
  deckCase('RVL-2-ST-06', row + ', ' + lang, 'F1 ST (' + row + ', ' + lang + '): an option clicked without a note, the click then dropped with the options: the card asks to choose with its existing line, Enter and Send post nothing and it stays; an option clicked → the line goes, Enter → ONE POST of it', async (t) => {
    const d = await opened(t, deckFrame([before]), { lang })
    await clicked(d, label)
    assert.deepEqual([(await d.state()).draft, choiceLine(await d.state())], [MARK, []], 'precondition: the mark alone; a valid click shows no line')
    await meet(d, deckFrame([after]))
    const line = [WORDS.choiceNeeded[lang](after.questions[0].options.map((option) => option.label))]
    for (const [way, send] of [['at first', async () => {}], ...SEND_WAYS]) {
      await send(d)
      await sleep(QUIET_MS)
      const s = await d.state()
      assert.deepEqual([s.draft, pickedLabels(s), choiceLine(s), await bodiesOf(d)], [MARK, [], line, []], way)
    }
    await clicked(d, next)
    assert.deepEqual(choiceLine(await d.state()), [], 'the line goes with a click')
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [answerBody(after, after.questions[0], [next])], 'the new click')
  })
}
deckCase('RVL-2-EP-07', 'control: no line', 'F1 control EP: an untouched approval, a valid click on an option that needs text (its own line only), a card without options and a notice with the mark alone in the draft show no choose line', async (t) => {
  const seen = {}
  const look = async (d) => { await sleep(QUIET_MS); const s = await d.state(); return [choiceLine(s), s.deck.front.noteNeeded] }
  seen.untouched = await look(await opened(t, deckFrame([swapCard('v1')])))
  const noted = await opened(t, deckFrame([qCard([single('q', 'FBTEST-RVL wipe it?', [NOTED_APPROVE, DECLINE], { choiceRequired: true, request: request('5') })])]))
  await clicked(noted, NOTED_APPROVE.label)
  seen.needsText = await look(noted)
  for (const [row, question] of [['noOptions', free('q', 'FBTEST-RVL notes?')], ['notice', free('q', 'FBTEST-RVL done.', { notice: true })]]) {
    const d = await opened(t, deckFrame([qCard([question])]))
    await d.setDraft(MARK)
    seen[row] = await look(d)
  }
  assert.deepEqual(seen, { untouched: [[], []], needsText: [[], [WORDS.noteNeeded.en(NOTED_APPROVE.label)]], noOptions: [[], []], notice: [[], []] })
})
deckCase('RVL-2-ST-08', 'control: Skip over the mark left alone', 'F1 control ST: an approval\'s click dropped with its options, only the mark in the draft: one Skip click skips at once, without its confirmation', async (t) => {
  const make = (version, options) => qCard([single('q', 'FBTEST-RVL wipe it?', options, { choiceRequired: true, request: request('5') })], { cardId: 'fbtest-rvl-skip', askedAt: 5, version })
  const card = make('v2', REORDERED.options)
  const d = await clickedPage(t, APPROVE.label, make('v1', BASE.options))
  await d.deliver(deckFrame([card]))
  await until(d, (s) => pickedLabels(s).length === 0)
  await confirmBy(d, () => d.clickOn(HOOK.skip))
  assert.deepEqual((await d.state()).tooltips, [])
  await assertPosts(d, [answerBody(card, card.questions[0], [])], 'skipped at once')
})

// ============================================================================ R8 the queue line's language
const LINE = Object.freeze({
  hook: 'data-fishball-deck-queued',
  en: Object.freeze({ queued: (n) => (n === 1 ? '1 reply queued' : n + ' replies queued'), retry: 'Retry', finishing: 'Finishing round…', uncertain: 'Answer not confirmed.', notClosed: 'Round not closed.', refresh: 'Refresh to answer these questions.' }),
  zh: Object.freeze({ queued: (n) => n + ' 条回复待发送', retry: '重试', finishing: '正在结束本轮…', uncertain: '回答未确认。', notClosed: '本轮未结束。', refresh: '请刷新后回答这些问题。' }),
})
/** The texts of the queue line on screen, part by part (its count, its note, its button). */
const partsOf = (d) => d.run('[...document.querySelectorAll("[' + LINE.hook + ']")].filter((el) => !el.closest("[inert]") && el.getClientRects().length > 0).flatMap((el) => [...el.children].map((part) => part.textContent.trim()))')
/** The line reads `words(copy)` in `lang`, in the other language once switched, and in `lang` again. */
async function assertLine(d, lang, words) {
  for (const now of [lang, lang === 'en' ? 'zh' : 'en', lang]) {
    await d.setLang(now)
    const want = words(LINE[now])
    assert.deepEqual(await untilValue(() => partsOf(d), (parts) => show(parts) === show(want)), want, 'the line in ' + now)
  }
}
/** Core's deck-close is answered only by window.__rvlClose(), then with a 500. */
const holdClose = (d) => d.run('(() => { const base = window.fetch; window.fetch = (input, init) => (new URL(String(input), document.baseURI).pathname.endsWith("/' + DECK_LIVE.closeRoute + '") ? new Promise((resolve) => { window.__rvlClose = () => resolve(new Response("{}", { status: 500 })) }) : base(input, init)); return true })()')
for (const lang of ['en', 'zh']) {
  deckCase('RVL-8-BVA-01', 'queued 1 and 2, from ' + lang, 'R8 BVA: one and two replies queued, the interface in ' + lang + ', then the other language, then back: each time that language\'s words', async (t) => {
    const card = nextCard()
    const frame = (queuedCount) => ({ ...deckFrame([card]), deckId: 'fbtest-rvl-round', queuedCount })
    const d = await opened(t, frame(1), { lang })
    await assertLine(d, lang, (copy) => [copy.queued(1)])
    await d.deliver(frame(2))
    await assertLine(d, lang, (copy) => [copy.queued(2)])
  })
}
deckCase('RVL-8-EP-01', 'refresh, from zh', 'R8 EP: main\'s round missing from the frame: the refresh note, from zh and following the language', async (t) => {
  const d = await live.open(t, { lang: 'zh' })
  await d.deliver({ ...deckFrame([nextCard()]), deckId: null, queuedCount: 0 })
  await assertLine(d, 'zh', (copy) => [copy.refresh])
})
deckCase('RVL-8-EP-02', 'answer not confirmed, from zh', 'R8 EP: an answer that got a 500: the note and its Retry, from zh and following the language', async (t) => {
  const d = await opened(t, deckFrame([nextCard(), nextCard()]), { lang: 'zh' })
  await d.reply({ status: 500, json: { error: 'fbtest' } })
  await d.setDraft(NOTE)
  await d.enter()
  await untilValue(() => d.run('document.querySelector(' + show(HOOK.answerRetry) + ') !== null'), Boolean)
  await assertLine(d, 'zh', (copy) => [copy.uncertain, copy.retry])
})
deckCase('RVL-8-ST-01', 'finishing, then not closed, from zh', 'R8 ST: one of two answers held, the window dismissed: "finishing" while core closes the round, then its failure with Retry, from zh and following the language', async (t) => {
  const [first, second] = [nextCard(), nextCard()]
  const d = await opened(t, deckFrame([first, second]), { lang: 'zh' })
  await holdClose(d)
  await answer(d, NOTE)
  await d.deliver(deckFrame([second]))
  await closeDeck(d)
  await assertLine(d, 'zh', (copy) => [copy.queued(1), copy.finishing])
  await d.run('(window.__rvlClose(), true)')
  await assertLine(d, 'zh', (copy) => [copy.queued(1), copy.notClosed, copy.retry])
})
