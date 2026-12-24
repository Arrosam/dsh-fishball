/**
 * The identity of a pick (the lead's review fixes, 2026-12-12), black box from the requirements alone:
 * Issue 1c "A non-approving choice must never count as approval" and Issue 9 "Multi-select must not substitute two
 * choices for one". A click on an option writes its label (trimmed) into DSH's composer draft (multi-select: the picked
 * labels joined by ", "); two different picks can write the same text: single-select options "Proceed" and " Proceed ",
 * multi-select options A, "A, B", B. So:
 * - the clicked option's identity is kept while the draft text is unchanged: it alone is highlighted and the posted
 *   wire answer selects exactly its raw label(s) ({id, selected: [labels exactly as core gave them]});
 * - text that matches several picks and was not written by a pick (hand-typed, or edited away and back) is ambiguous:
 *   nothing is highlighted and it is sent as custom text with selected [] (which never approves);
 * - unambiguous typed text still maps to options as before (options "Yes, ship it", "No": "Yes, ship it" selects it).
 * v2 (the owner, 2026-12-15, review-card-reply): on an approval or a review card a single-choice click writes no label;
 * it only selects, putting an invisible mark (U+2060) in DSH's draft, and the selection holds while the mark is there;
 * typed text is the note. The "Proceed" rows below assert that on a review card: since the approval cards of 2026-12-23 an
 * approval's two labels are core's own and never alike, so only a review can still offer two such options (the approval's
 * own rules: approval-card-choice.test.mjs). A plain single-choice question (no
 * approve option, no review source) still writes its label and is read from its text (the owner's ruling of the same
 * day, correcting the reading that marked every question): PICKID-MODEL-DT-03 and ask-text-pick.test.mjs. The
 * multi-select rows (Issue 9) are unchanged.
 *
 * Two levels:
 * - the model's pure functions (client.asks-model.js, part({ASKS_UI}) over client.asks-resources.js's ASKS_UI), loaded
 *   in this realm through the chunk loader: pickedOf(question, text, chosen?), pickText(question, text, index,
 *   chosen?), pickChoice(question, text, index, chosen?) → {text, picks (option indexes in option order)},
 *   clearsTyping(question, text, chosen?), wireAnswerOf(question, text, chosen?); 'chosen' ({text, picks}, what
 *   pickChoice answered) applies only while the trimmed draft equals chosen.text;
 * - the live deck page (./support/deck-live.mjs): trusted clicks on the front card's options by their place, DSH's
 *   draft, the highlighted options (aria-checked) and the answer route's posted bodies.
 *
 * Techniques: DT PICKID-MODEL-DT-01…03 (question kind × draft × chosen → picked / wire answer), ST PICKID-MODEL-ST-01
 * (pick → pick → toggle off), DT DECK-PICKID-DT-01 (option order × the clicked option × the send way), DT
 * DECK-PICKID-DT-02 (typed text), ST DECK-PICKID-ST-01…05 (re-render, switches, edits, another card, switch and back,
 * edited before a switch), DT / ST DECK-MULTIID-* (Issue 9).
 * H3 (the audit fixes, 2026-12-12): the picks an option click wrote travel with their card's draft: switched away while
 * the draft still shows the last pick and back → the draft and its picks return (a send answers the options clicked);
 * another card never inherits them (its own draft, '' when none; text typed there is read on its own); a kept draft
 * edited after the pick keeps no picks.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after } from 'node:test'
import vm from 'node:vm'
import { caseTest } from 'fishball-test-helpers/cases'
import { deckLive } from './support/deck-live.mjs'
import { REVIEW_SOURCE, answerBody, deckFrame, entryKey, free, multi, projectedCard, qCard, single } from './support/deck-cards.mjs'
import { QUIET_MS, SEND_WAYS, assertPosts, bodiesOf, clickBackTab, confirmBy, deckCase, show, sleep, until, untilValue } from './support/deck-steps.mjs'
import { UI } from './support/ui-page.mjs'

// ============================================================================ the model, in this realm
/** The asks chunks the model needs: ASKS_UI's part, then the model's part over it. */
const CHUNK = Object.freeze({ resources: 'client.asks-resources.js', model: 'client.asks-model.js' })
/** One chunk's part(kit): the chunk registers through window.__ModuleLoader__.load({factory}); factory() answers {part}. */
function partOf(file, kit) {
  let registered
  const window = { __ModuleLoader__: { load(entry) { registered = entry } } }
  vm.runInThisContext('(function (window) {' + readFileSync(UI.file(file), 'utf8') + '\n})', { filename: file })(window)
  return registered.factory(() => { throw new Error('fbtest: the chunk required a module') }).part(kit)
}
let modelOnce
const model = () => (modelOnce ??= partOf(CHUNK.model, { ASKS_UI: partOf(CHUNK.resources).ASKS_UI }))
const modelCase = (id, row, title, fn) => caseTest(id, row, title, fn)

/** Test data. */
const P = Object.freeze({ plain: 'Proceed', spaced: ' Proceed ' })
/**
 * The owner's ruling (2026-12-15, review-card-reply v2): a single-choice click only selects; it puts this invisible mark
 * (U+2060 WORD JOINER) in DSH's draft instead of the label, and the option stays selected while the mark is there.
 */
const MARK = '\u2060'
const REVIEW_KIND = 'review'
/** A review's question with "Proceed" and " Proceed ", the plain one first or second. */
const proceedQuestion = (plainFirst, id = 'q') => single(id, 'FBTEST-PICKID deploy?', plainFirst ? [P.plain, P.spaced] : [P.spaced, P.plain])
const proceedCard = (question) => projectedCard([question], REVIEW_SOURCE)
const indexes = (q) => ({ plain: q.options.findIndex((o) => o.label === P.plain), other: q.options.findIndex((o) => o.label === P.spaced) })
const flags = (n, on) => Array.from({ length: n }, (_x, i) => on.includes(i))
const L = Object.freeze({ a: 'Alpha', ab: 'Alpha, Beta', b: 'Beta' })
/** Issue 9's options: A, "A, B", B (multi-select). */
const listQuestion = (id = 'q') => multi(id, 'FBTEST-MULTIID which?', [L.a, L.ab, L.b])
const SHIP = Object.freeze(['Yes, ship it', 'No'])

// ---------------------------------------------------------------------------- the model's rows (Node)
for (const plainFirst of [true, false]) {
  const order = plainFirst ? 'plain first' : 'plain second'
  modelCase('PICKID-MODEL-DT-01', order, 'Issue 1c (' + order + ') under v2 (2026-12-15): a review\'s options "Proceed" and " Proceed ": pickChoice of each from a blank draft → {text: null (the text is left as it is), picks: [its index], mark: U+2060 to insert}; over a draft already holding the mark the mark is not inserted again; with that chosen and the mark in the draft pickedOf marks only the clicked option and wireAnswerOf selects its raw label (typed text beside it is the note, the mark never in it); the mark deleted → nothing picked; without chosen, hand-typed "Proceed" is custom with selected []; clearsTyping is false over a pick', () => {
    const m = model()
    const q = proceedQuestion(plainFirst)
    /** The model's functions as a review card's entry calls them. */
    const [pickedOf, wireAnswerOf, clearsTyping] = ['pickedOf', 'wireAnswerOf', 'clearsTyping'].map((name) => (question, text, chosen) => m[name](question, text, chosen, REVIEW_KIND))
    const pickChoice = (question, text, index, chosen) => m.pickChoice(question, text, index, chosen, REVIEW_KIND)
    const at = indexes(q)
    for (const which of ['plain', 'other']) {
      const i = at[which]
      const chosen = pickChoice(q, '', i)
      assert.deepEqual(chosen, { text: null, picks: [i], mark: MARK }, which + ': pickChoice')
      assert.deepEqual(pickedOf(q, MARK, chosen), flags(2, [i]), which + ': pickedOf with chosen')
      assert.deepEqual(pickedOf(q, '  ' + MARK + '\n', chosen), flags(2, [i]), which + ': a padded draft still holds the pick')
      assert.deepEqual(wireAnswerOf(q, MARK, chosen), { id: q.id, selected: [q.options[i].label] }, which + ': wireAnswerOf with chosen')
      assert.equal(clearsTyping(q, P.plain + MARK, chosen), false, which + ': clearsTyping over a pick')
      // Switching to the other option from this pick: the one mark stays.
      const j = which === 'plain' ? at.other : at.plain
      assert.deepEqual(pickChoice(q, MARK, j, chosen), { text: null, picks: [j], mark: '' }, which + ': switched to the other option')
      // Typing keeps the selection while the mark is there: the text is the note.
      assert.deepEqual(pickedOf(q, MARK + P.plain + '!', chosen), flags(2, [i]), which + ': typed beside the mark')
      assert.deepEqual(wireAnswerOf(q, MARK + P.plain + '!', chosen), { id: q.id, selected: [q.options[i].label], custom: P.plain + '!' }, which + ': the option plus the note')
      // The mark deleted: the selection is gone.
      assert.deepEqual(pickedOf(q, P.plain + '!', chosen), [false, false], which + ': the mark deleted')
      assert.deepEqual(wireAnswerOf(q, P.plain + '!', chosen), { id: q.id, selected: [], custom: P.plain + '!' }, which + ': the mark deleted is custom')
    }
    assert.deepEqual(pickedOf(q, P.plain), [false, false], 'hand-typed "Proceed" is ambiguous: nothing picked')
    assert.deepEqual(wireAnswerOf(q, P.plain), { id: q.id, selected: [], custom: P.plain }, 'hand-typed "Proceed" is custom')
    assert.deepEqual(wireAnswerOf(q, '  ' + P.plain + ' '), { id: q.id, selected: [], custom: P.plain }, 'hand-typed padded "Proceed" is custom (trimmed)')
  })
}
modelCase('PICKID-MODEL-DT-02', 'multi A, "A, B", B', 'Issue 9: multi options A, "A, B", B: pickChoice(middle) → {text: "A, B", picks: [1]}; A then B → {text: "A, B", picks: [0, 2]}; pickedOf / wireAnswerOf follow chosen (["A, B"] vs ["A", "B"]); hand-typed "A, B" (no chosen) → nothing picked, custom "A, B", selected []; typed "A" / "B" alone → that option', () => {
  const m = model()
  const q = listQuestion()
  const middle = m.pickChoice(q, '', 1)
  assert.deepEqual(middle, { text: L.ab, picks: [1] })
  const first = m.pickChoice(q, '', 0)
  assert.deepEqual(first, { text: L.a, picks: [0] })
  const both = m.pickChoice(q, first.text, 2, first)
  assert.deepEqual(both, { text: L.ab, picks: [0, 2] })
  assert.equal(m.pickChoice(q, '', 1).text, L.ab)
  assert.deepEqual(m.pickedOf(q, L.ab, middle), [false, true, false])
  assert.deepEqual(m.pickedOf(q, L.ab, both), [true, false, true])
  assert.deepEqual(m.wireAnswerOf(q, L.ab, middle), { id: q.id, selected: [L.ab] })
  assert.deepEqual(m.wireAnswerOf(q, L.ab, both), { id: q.id, selected: [L.a, L.b] })
  assert.deepEqual(m.wireAnswerOf(q, ' ' + L.ab + ' ', middle), { id: q.id, selected: [L.ab] }, 'a padded draft still matches chosen')
  assert.equal(m.clearsTyping(q, L.ab, middle), false)
  assert.equal(m.clearsTyping(q, L.ab, both), false)
  assert.deepEqual(m.pickedOf(q, L.ab), [false, false, false], 'hand-typed "A, B" is ambiguous')
  assert.deepEqual(m.wireAnswerOf(q, L.ab), { id: q.id, selected: [], custom: L.ab })
  assert.deepEqual(m.pickedOf(q, L.ab + ', x', middle), m.pickedOf(q, L.ab + ', x'), 'an edited draft is read on its own (chosen ignored)')
  assert.deepEqual(m.wireAnswerOf(q, L.ab + ', x', middle), m.wireAnswerOf(q, L.ab + ', x'), 'an edited draft is read on its own (chosen ignored)')
  assert.deepEqual(m.pickedOf(q, L.a), [true, false, false])
  assert.deepEqual(m.wireAnswerOf(q, L.a), { id: q.id, selected: [L.a] })
  assert.deepEqual(m.pickedOf(q, L.b), [false, false, true])
  assert.deepEqual(m.wireAnswerOf(q, L.b), { id: q.id, selected: [L.b] })
})
modelCase('PICKID-MODEL-ST-01', 'toggles keep identity', 'Issue 9 (ST): from {A, B} (picks [0, 2]) toggling A off → {text: "B", picks: [2]}; from "A, B" (picks [1]) toggling it off → {text: "", picks: []}; from "A, B" (picks [1]) adding B → picks [1, 2] (option order) whose wire answer selects "A, B" and B; a chosen whose text no longer matches is ignored: from "A" with a stale chosen {"A, B", [1]} adding B → {text: "A, B", picks: [0, 2]}', () => {
  const m = model()
  const q = listQuestion()
  const both = { text: L.ab, picks: [0, 2] }
  assert.deepEqual(m.pickChoice(q, L.ab, 0, both), { text: L.b, picks: [2] })
  const middle = { text: L.ab, picks: [1] }
  assert.deepEqual(m.pickChoice(q, L.ab, 1, middle), { text: '', picks: [] })
  const plusB = m.pickChoice(q, L.ab, 2, middle)
  assert.deepEqual(plusB.picks, [1, 2])
  assert.deepEqual(m.wireAnswerOf(q, plusB.text, plusB), { id: q.id, selected: [L.ab, L.b] })
  assert.deepEqual(m.pickedOf(q, plusB.text, plusB), [false, true, true])
  assert.deepEqual(m.pickChoice(q, L.a, 2, middle), { text: L.ab, picks: [0, 2] })
})
modelCase('PICKID-MODEL-DT-03', 'unambiguous lists as before', 'Issue 9: unambiguous typed text still maps to options: multi "Yes, ship it" / "No": "Yes, ship it" → that option only, "Yes, ship it, No" → both, "Yes, ship it, my note" → it + custom; single (a plain question, read from its text): "Yes, ship it" → it; multi Lint / Docs: "Lint, Docs" → both', () => {
  const m = model()
  const mq = multi('q', 'FBTEST ship?', SHIP)
  assert.deepEqual(m.pickedOf(mq, SHIP[0]), [true, false])
  assert.deepEqual(m.wireAnswerOf(mq, SHIP[0]), { id: 'q', selected: [SHIP[0]] })
  assert.deepEqual(m.wireAnswerOf(mq, SHIP.join(', ')), { id: 'q', selected: [...SHIP] })
  assert.deepEqual(m.wireAnswerOf(mq, SHIP[0] + ', my note'), { id: 'q', selected: [SHIP[0]], custom: 'my note' })
  // A plain single-choice question (no approve option, no review source; the owner's ruling, 2026-12-15) is read from its
  // text: text that IS one label selects it.
  const sq = single('q', 'FBTEST ship?', SHIP)
  assert.deepEqual(m.pickedOf(sq, SHIP[0]), [true, false])
  assert.deepEqual(m.wireAnswerOf(sq, SHIP[0]), { id: 'q', selected: [SHIP[0]] })
  const lq = multi('q', 'FBTEST checks?', ['Lint', 'Smoke tests', 'Docs'])
  assert.deepEqual(m.wireAnswerOf(lq, 'Lint, Docs'), { id: 'q', selected: ['Lint', 'Docs'] })
  assert.deepEqual(m.pickedOf(lq, 'Lint, Docs'), [true, false, true])
})

// ============================================================================ the live deck (Chromium)
const live = deckLive()
after(() => live.stop())
/** A fresh page showing 'cards' (and a plain card after them, so the window stays open), the deck opened. */
async function deckOf(t, cards) {
  const d = await live.open(t)
  await d.deliver(deckFrame([...cards, qCard([free('q', 'FBTEST-PICKID other?')])]))
  await d.openDeck()
  return d
}
/** A trusted click on the front card's option number 'i' (its place: labels may collide). */
async function clickOption(d, i) {
  const at = await d.run('(() => { const el = document.querySelectorAll("[data-fishball-deck-front] [data-fishball-deck-option]")[' + i + ']; if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()')
  assert.ok(at, 'precondition: the front card has option ' + i + ': ' + show((await d.state()).deck?.front?.options))
  await d.click(at.x, at.y)
}
/** The front's highlighted options (aria-checked "true") by place. */
const checkedOf = (s) => (s.deck?.front?.options ?? []).map((o) => o.checked === 'true')
/** Wait until the draft is 'draft' and the highlight 'checked'; assert both. */
async function assertPicked(d, draft, checked, note) {
  const s = await until(d, (x) => x.draft === draft && show(checkedOf(x)) === show(checked))
  assert.equal(s.draft, draft, note + ': DSH\'s draft')
  assert.deepEqual(checkedOf(s), checked, note + ': the highlighted options')
  return s
}
/** Send by 'way' (SEND_WAYS) and assert the one posted body. */
async function sendAndPost(d, way, card, q, selected, custom, note) {
  await confirmBy(d, () => way(d))
  await assertPosts(d, [answerBody(card, q, selected, custom)], note)
}
const [ENTER, BUTTON] = SEND_WAYS
/** Bring 'card' to the front by its back tab. */
const tabTo = (d, card) => clickBackTab(d, entryKey(card))
/** Two cards of the same question shape ('make(id)'), each made by `cardOf`, the deck opened on the first. */
async function twinCards(t, make, cardOf = (question) => qCard([question])) {
  const [first, second] = [cardOf(make('q')), cardOf(make('q'))]
  return { d: await deckOf(t, [first, second]), first, second }
}

// ---------------------------------------------------------------------------- Issue 1c
for (const plainFirst of [true, false]) {
  const order = plainFirst ? 'plain first' : 'plain second'
  for (const which of ['other', 'plain']) {
    for (const [way, send] of SEND_WAYS) {
      deckCase('DECK-PICKID-DT-01', order + ', ' + which + ', ' + way, 'Issue 1c (' + order + '): a click on the ' + (which === 'other' ? '" Proceed "' : '"Proceed"') + ' → DSH\'s draft holds only the selection mark (v2: no label written), only that option highlighted; sent with ' + way + ' → the posted answer selects ' + (which === 'other' ? '[" Proceed "]' : '["Proceed"]') + ' (the clicked option\'s raw label)', async (t) => {
        const q = proceedQuestion(plainFirst)
        const card = proceedCard(q)
        const d = await deckOf(t, [card])
        const i = indexes(q)[which]
        await clickOption(d, i)
        await assertPicked(d, MARK, flags(2, [i]), 'after the click')
        await sendAndPost(d, send, card, q, [q.options[i].label], undefined, order + ', ' + which)
      })
    }
  }
  deckCase('DECK-PICKID-ST-01', order, 'Issue 1c (ST, ' + order + '): click " Proceed " → only it highlighted; the same frame delivered again (a re-render) → still only it; click "Proceed" → only that one; click " Proceed " again → only it; the draft stayed the one mark throughout; sent with the send button → selected [" Proceed "]', async (t) => {
    const q = proceedQuestion(plainFirst)
    const card = proceedCard(q)
    const d = await deckOf(t, [card])
    const at = indexes(q)
    await clickOption(d, at.other)
    await assertPicked(d, MARK, flags(2, [at.other]), 'the first click')
    await d.deliver(deckFrame([card, qCard([free('q', 'FBTEST-PICKID other?')])]))
    await sleep(QUIET_MS)
    await assertPicked(d, MARK, flags(2, [at.other]), 'after a re-render')
    await clickOption(d, at.plain)
    await assertPicked(d, MARK, flags(2, [at.plain]), 'switched to the plain option')
    await clickOption(d, at.other)
    await assertPicked(d, MARK, flags(2, [at.other]), 'switched back')
    await sendAndPost(d, BUTTON[1], card, q, [P.spaced], undefined, 'after the switches')
  })
}
for (const [row, typed] of [['typed "Proceed"', P.plain], ['typed padded', '  ' + P.plain + ' ']]) {
  deckCase('DECK-PICKID-DT-02', row, 'Issue 1c: DSH\'s draft hand-typed ' + show(typed) + ' (no click) on the "Proceed" / " Proceed " card → ambiguous: no option highlighted; sent → custom "Proceed" with selected []', async (t) => {
    const q = proceedQuestion(true)
    const card = proceedCard(q)
    const d = await deckOf(t, [card])
    await d.setDraft(typed)
    await assertPicked(d, typed, [false, false], 'typed')
    await sendAndPost(d, ENTER[1], card, q, [], P.plain, row)
  })
}
deckCase('DECK-PICKID-ST-02', 'edited away and back', 'Issue 1c (ST): click " Proceed " (only it highlighted, the draft the mark); DSH\'s draft replaced by "Proceed please" (the mark gone) → nothing highlighted; edited back to "Proceed" → still nothing highlighted (the identity was dropped once the draft differed); sent → custom "Proceed", selected []', async (t) => {
  const q = proceedQuestion(true)
  const card = proceedCard(q)
  const d = await deckOf(t, [card])
  const at = indexes(q)
  await clickOption(d, at.other)
  await assertPicked(d, MARK, flags(2, [at.other]), 'clicked')
  await d.setDraft(P.plain + ' please')
  await assertPicked(d, P.plain + ' please', [false, false], 'edited')
  await d.setDraft(P.plain)
  await sleep(QUIET_MS)
  await assertPicked(d, P.plain, [false, false], 'edited back')
  await sendAndPost(d, ENTER[1], card, q, [], P.plain, 'edited back')
})
deckCase('DECK-PICKID-ST-03', 'another card', 'Issue 1c / H3 (ST): two cards with the "Proceed" / " Proceed " options; " Proceed " clicked on the first (draft: the mark); the second brought to the front by its back tab → its own draft (\'\': none kept) and nothing highlighted; "Proceed" typed there by hand → still nothing highlighted; sent → the second card\'s answer is custom "Proceed", selected []', async (t) => {
  const { d, first, second } = await twinCards(t, (id) => proceedQuestion(false, id), proceedCard)
  const q1 = first.questions[0]
  await clickOption(d, indexes(q1).other)
  await assertPicked(d, MARK, flags(2, [indexes(q1).other]), 'clicked on the first card')
  await tabTo(d, second)
  await assertPicked(d, '', [false, false], 'the second card\'s own (empty) draft')
  await d.setDraft(P.plain)
  await sleep(QUIET_MS)
  await assertPicked(d, P.plain, [false, false], 'typed by hand on the second card')
  await sendAndPost(d, ENTER[1], second, second.questions[0], [], P.plain, 'the second card')
})
for (const plainFirst of [true, false]) {
  const order = plainFirst ? 'plain first' : 'plain second'
  deckCase('DECK-PICKID-ST-04', 'switch and back, ' + order, 'H3 (ST, ' + order + '): " Proceed " clicked on the first card; the second\'s tab → \'\', nothing highlighted; the first\'s tab → its draft (the mark) back with only " Proceed " highlighted; Enter → selected [" Proceed "] exactly', async (t) => {
    const { d, first, second } = await twinCards(t, (id) => proceedQuestion(plainFirst, id), proceedCard)
    const q1 = first.questions[0]
    const other = indexes(q1).other
    await clickOption(d, other)
    await assertPicked(d, MARK, flags(2, [other]), 'clicked')
    await tabTo(d, second)
    await assertPicked(d, '', [false, false], 'the second card')
    await tabTo(d, first)
    await assertPicked(d, MARK, flags(2, [other]), 'back on the first card')
    await sendAndPost(d, ENTER[1], first, q1, [P.spaced], undefined, 'the pick travelled with its draft')
  })
}
deckCase('DECK-PICKID-ST-05', 'edited before a switch', 'H3 (ST): " Proceed " clicked on the first card; its draft edited to "Proceed please" and back to "Proceed" (nothing highlighted); the second\'s tab and back → "Proceed" returns with nothing highlighted (the kept draft keeps no picks); sent → custom "Proceed", selected []', async (t) => {
  const { d, first, second } = await twinCards(t, (id) => proceedQuestion(true, id), proceedCard)
  const q1 = first.questions[0]
  await clickOption(d, indexes(q1).other)
  await assertPicked(d, MARK, flags(2, [indexes(q1).other]), 'clicked')
  await d.setDraft(P.plain + ' please')
  await sleep(QUIET_MS)
  await d.setDraft(P.plain)
  await assertPicked(d, P.plain, [false, false], 'edited back')
  await tabTo(d, second)
  await assertPicked(d, '', [false, false], 'the second card')
  await tabTo(d, first)
  await assertPicked(d, P.plain, [false, false], 'back on the first card: no picks kept')
  await sendAndPost(d, ENTER[1], first, q1, [], P.plain, 'edited before the switch')
})

// ---------------------------------------------------------------------------- Issue 9
const MULTI_CLICKS = Object.freeze([
  ['only the middle option', [1], [1], [L.ab]],
  ['A then B', [0, 2], [0, 2], [L.a, L.b]],
  ['B then A', [2, 0], [0, 2], [L.a, L.b]],
])
for (const [row, clicks, on, selected] of MULTI_CLICKS) {
  for (const [way, send] of SEND_WAYS) {
    deckCase('DECK-MULTIID-DT-01', row + ', ' + way, 'Issue 9: multi options A, "A, B", B; clicks on ' + row + ' → DSH\'s draft lists "A, B" and exactly ' + show(on.map((i) => [L.a, L.ab, L.b][i])) + ' are highlighted; sent with ' + way + ' → selected ' + show(selected) + ' (one choice stays one, two stay two), no custom', async (t) => {
      const q = listQuestion()
      const card = qCard([q])
      const d = await deckOf(t, [card])
      for (const i of clicks) await clickOption(d, i)
      const s = await until(d, (x) => show(checkedOf(x)) === show(flags(3, on)))
      assert.deepEqual(checkedOf(s), flags(3, on), 'highlighted')
      assert.ok([L.ab, L.b + ', ' + L.a].includes(s.draft), 'DSH\'s draft: ' + show(s.draft))
      await confirmBy(d, () => send(d))
      const [body] = await untilValue(() => bodiesOf(d), (b) => b.length > 0)
      assert.equal((await bodiesOf(d)).length, 1, 'one POST')
      const got = body?.cards?.[0]?.answers?.[0]
      assert.ok(got, 'one answer posted: ' + show(body))
      assert.deepEqual([...got.selected].sort(), [...selected].sort(), 'the selected labels')
      assert.deepEqual({ ...body, cards: [{ ...body.cards[0], answers: [{ ...got, selected }] }] }, answerBody(card, q, selected), 'the body')
    })
  }
}
for (const [row, typed, on, selected, custom] of [
  ['typed "A, B"', L.ab, [], [], L.ab],
  ['typed "A"', L.a, [0], [L.a], undefined],
  ['typed "B"', L.b, [2], [L.b], undefined],
]) {
  deckCase('DECK-MULTIID-DT-02', row, 'Issue 9: multi options A, "A, B", B; DSH\'s draft hand-typed ' + show(typed) + ' → highlighted ' + show(on) + '; sent → selected ' + show(selected) + (custom === undefined ? '' : ', custom ' + show(custom)), async (t) => {
    const q = listQuestion()
    const card = qCard([q])
    const d = await deckOf(t, [card])
    await d.setDraft(typed)
    await assertPicked(d, typed, flags(3, on), 'typed')
    await sendAndPost(d, ENTER[1], card, q, selected, custom, row)
  })
}
deckCase('DECK-MULTIID-DT-02', 'unambiguous comma label', 'Issue 9: multi options "Yes, ship it", "No"; DSH\'s draft hand-typed "Yes, ship it" → that option highlighted; sent → selected ["Yes, ship it"] only', async (t) => {
  const q = multi('q', 'FBTEST-MULTIID ship?', SHIP)
  const card = qCard([q])
  const d = await deckOf(t, [card])
  await d.setDraft(SHIP[0])
  await assertPicked(d, SHIP[0], [true, false], 'typed')
  await sendAndPost(d, ENTER[1], card, q, [SHIP[0]], undefined, 'unambiguous')
})
deckCase('DECK-MULTIID-ST-01', 'edited away and back', 'Issue 9 (ST): the middle option "A, B" clicked (only it highlighted); the draft edited to "A, B, x" then back to "A, B" → nothing highlighted; sent with the send button → custom "A, B", selected []', async (t) => {
  const q = listQuestion()
  const card = qCard([q])
  const d = await deckOf(t, [card])
  await clickOption(d, 1)
  await assertPicked(d, L.ab, [false, true, false], 'clicked')
  await d.setDraft(L.ab + ', x')
  await sleep(QUIET_MS)
  await d.setDraft(L.ab)
  await sleep(QUIET_MS)
  await assertPicked(d, L.ab, [false, false, false], 'edited back')
  await sendAndPost(d, BUTTON[1], card, q, [], L.ab, 'edited back')
})
deckCase('DECK-MULTIID-ST-03', 'switch and back', 'Issue 9 / H3 (ST): two cards with the multi options A, "A, B", B; A then B clicked on the first (draft "A, B", A and B highlighted); the second\'s tab → its own empty draft, nothing highlighted; the first\'s tab → "A, B" with A and B highlighted (not the middle); sent with the send button → selected A and B', async (t) => {
  const { d, first, second } = await twinCards(t, listQuestion)
  await clickOption(d, 0)
  await clickOption(d, 2)
  await assertPicked(d, L.ab, [true, false, true], 'clicked')
  await tabTo(d, second)
  await assertPicked(d, '', [false, false, false], 'the second card')
  await tabTo(d, first)
  await assertPicked(d, L.ab, [true, false, true], 'back on the first card')
  await sendAndPost(d, BUTTON[1], first, first.questions[0], [L.a, L.b], undefined, 'the picks travelled with the draft')
})
deckCase('DECK-MULTIID-ST-02', 'identity across a re-render', 'Issue 9 (ST): A then B clicked (A and B highlighted, draft "A, B"); the same frame delivered again → still A and B, not the middle; sent → selected A and B', async (t) => {
  const q = listQuestion()
  const card = qCard([q])
  const d = await deckOf(t, [card])
  await clickOption(d, 0)
  await clickOption(d, 2)
  await assertPicked(d, L.ab, [true, false, true], 'clicked')
  await d.deliver(deckFrame([card, qCard([free('q', 'FBTEST-PICKID other?')])]))
  await sleep(QUIET_MS)
  await assertPicked(d, L.ab, [true, false, true], 'after a re-render')
  await sendAndPost(d, ENTER[1], card, q, [L.a, L.b], undefined, 're-render')
})
