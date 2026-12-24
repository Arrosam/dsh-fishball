/**
 * Long approval cards (contract C3), from the contract alone, on the live deck page (./support/deck-live.mjs): what a
 * collapsed field shows and says it shows, Show all, and the checkbox without which Allow once stays shut.
 * Line feeds count as characters in the 180, and a line feed at a text's end starts a line of its own (the lead, 2026-12-24).
 * Techniques: BVA (3 / 4 lines, 180 / 181 code points of one text and of the three lines shown with the two line feeds between
 * them, a line feed at the end, astral letters, masked parts, hidden characters), EP (danger parts across the cut, several fields), ST (collapsed → expanded → reviewed → each
 * event that takes the tick back).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { deckLive } from './support/deck-live.mjs'
import { answerBody, deckFrame, entryKey } from './support/deck-cards.mjs'
import { assertPosts, closeDeck, confirmBy, deckCase, pickedLabels, show, switchTo, until } from './support/deck-steps.mjs'
import { ASKED, FACE_WORDS, MASKED, NOTE, PRESS, allow, allowBody, approvalCard, assertNothingChosen, astral, commandCard, danger, faceOf, field, fieldOf, glyphs, openApproval, optionOf, pressOn, rejectBody, reviewAll, showCard, shownOf, squash, untilFace, visible } from './support/approval-card.mjs'

const live = deckLive()
after(() => live.stop())
const SHOWN = Object.freeze({ head: 120, tail: 60, most: 180 })
const cut = (text) => { const all = [...text]; return all.slice(0, SHOWN.head).concat(all.slice(-SHOWN.tail)).join('') }
const linesOf = (...sizes) => { let from = 0; return sizes.map((n) => { const line = glyphs(n, from); from += n; return line }) }
const letters = (text) => text.replaceAll('\n', '')

// ============================================================================ what a collapsed field shows (BVA)
const FOUR = linesOf(5, 5, 5, 5)
const SEVEN = linesOf(4, 4, 4, 4, 4, 4, 4)
// The first two lines and the last, with the two line feeds between them: 180 and 181 characters.
const FITS = linesOf(59, 59, 40, 60)
const OVER = linesOf(60, 59, 40, 60)
const ENDED = linesOf(5, 5, 5)
const three = (last) => linesOf(60, 60, last).join('\n')
/** [row, the command's text, the letters shown (null: all of it, no button), the heading's words]. */
const CUTS = Object.freeze([
  ['1 line', glyphs(20), null], ['3 lines', linesOf(5, 5, 5).join('\n'), null],
  ['4 lines', FOUR.join('\n'), FOUR[0] + FOUR[1] + FOUR[3], (w) => w.lines(3, 4)],
  ['2 lines and a line feed at the end', ENDED.slice(0, 2).join('\n') + '\n', null], ['3 lines and a line feed at the end', ENDED.join('\n') + '\n', ENDED[0] + ENDED[1], (w) => w.lines(3, 4)],
  ['7 lines', SEVEN.join('\n'), SEVEN[0] + SEVEN[1] + SEVEN[6], (w) => w.lines(3, 7)],
  ['180 code points', glyphs(180), null], ['181 code points', glyphs(181), cut(glyphs(181)), (w) => w.characters(180, 181)],
  ['900 code points', glyphs(900), cut(glyphs(900)), (w) => w.characters(180, 900)],
  ['3 lines of 180 code points', three(58), null], ['3 lines of 181 code points', three(59), letters(cut(three(59))), (w) => w.characters(180, 181)],
  ['180 astral letters (360 UTF-16 units)', astral(180), null], ['181 astral letters', astral(181), cut(astral(181)), (w) => w.characters(180, 181)],
  ['4 lines, the three shown 180 with their line feeds', FITS.join('\n'), FITS[0] + FITS[1] + FITS[3], (w) => w.lines(3, 4)],
  ['4 lines, the three shown 181 with their line feeds', OVER.join('\n'), letters(cut(OVER.join('\n'))), (w) => w.characters(180, [...OVER.join('\n')].length)],
  ['a hidden character makes 180', glyphs(100) + '\u202E' + glyphs(79, 100), null], ['a hidden character makes 181', glyphs(100) + '\u202E' + glyphs(80, 100), cut(glyphs(100) + '\u202E' + glyphs(80, 100)).replace('\u202E', ''), (w) => w.characters(180, 181)],
])
for (const lang of ['en', 'zh']) {
  deckCase('APPR-C3-BVA-01', 'cuts ' + lang, 'C3 BVA (' + lang + '): ' + CUTS.map(([row]) => row).join('; ') + ' → exactly the letters the rule keeps, … between them, the heading\'s count; Show all and no checkbox yet, or neither when nothing is hidden', async (t) => {
    const { d } = await openApproval(live, t, approvalCard(), { lang })
    const words = FACE_WORDS[lang]
    const seen = {}
    const want = {}
    for (const [row, text, kept, heading] of CUTS) {
      const face = await showCard(d, commandCard(text))
      const shown = fieldOf(face)?.text ?? ''
      const all = squash(face.approval)
      seen[row] = { shown: shownOf(shown, text), broken: shown.includes('\uFFFD'), gap: shown.includes('…'), heading: heading ? all.includes(heading(words)) : /\d \/ \d/.test(all), expand: face.expand && [squash(face.expand.text), face.expand.expanded], reviewed: face.reviewed, shut: optionOf(face, ASKED.allow)?.disabled }
      const hides = kept !== null
      want[row] = { shown: hides ? kept : letters(text).replace('\u202E', ''), broken: false, gap: hides, heading: hides, expand: hides ? [words.expand, 'false'] : null, reviewed: null, shut: hides }
    }
    assert.deepEqual(seen, want)
  })
}
/** [row, the command's parts, its letters shown, its masked blocks, its danger letters, the heading's total (null: whole)]. */
const PARTS = Object.freeze([
  ['a masked part makes 180', [glyphs(100), MASKED, glyphs(79, 100)], glyphs(179), 1, [], null],
  ['a masked part makes 181', [glyphs(100), MASKED, glyphs(80, 100)], glyphs(119) + glyphs(60, 120), 1, [], 181],
  ['a masked part hidden by the cut', [glyphs(130), MASKED, glyphs(80, 130)], glyphs(120) + glyphs(60, 150), 0, [], 211],
  ['a danger part across both cuts', [glyphs(100), danger(glyphs(100, 100)), glyphs(40, 200)], glyphs(120) + glyphs(60, 180), 0, glyphs(20, 100) + glyphs(20, 180), 240],
])
deckCase('APPR-C3-BVA-02', 'masked and danger parts', 'C3 BVA: ' + PARTS.map(([row]) => row).join('; ') + ' → a masked part counts as one, a danger part cut in two stays marked in both pieces', async (t) => {
  const { d } = await openApproval(live, t)
  for (const [row, parts, kept, masked, dangerous, total] of PARTS) {
    const face = await showCard(d, commandCard(...parts))
    const command = fieldOf(face)
    const source = parts.map((part) => part.text ?? (typeof part === 'string' ? part : '')).join('')
    assert.deepEqual([shownOf(command?.text, source), command?.masked.length, shownOf(command?.danger.join(''), source), face.expand !== null], [kept, masked, [...dangerous].join(''), total !== null], row)
    if (total !== null) assert.ok(squash(face.approval).includes(FACE_WORDS.en.characters(180, total)), row + ': ' + squash(face.approval))
  }
})
deckCase('APPR-C3-EP-01', 'several fields', 'C3 EP: three fields, two of them too long → each cut by itself with its own count, the short one whole; one Show all shows every field whole, in place, in both languages\' words', async (t) => {
  for (const lang of ['en', 'zh']) {
    const words = FACE_WORDS[lang]
    const [path, old, now] = ['/fbtest/a.txt', glyphs(300), linesOf(...Array(9).fill(5)).join('\n').replace(/^/, astral(3))]
    const { d } = await openApproval(live, t, approvalCard({ toolName: 'edit', assessment: { fields: [field('file_path', path), field('old_string', old), field('new_string', now)] } }), { lang })
    const whole = (face) => [fieldOf(face, 'file_path').text.includes(path), shownOf(fieldOf(face, 'old_string').text, old) === old, shownOf(fieldOf(face, 'new_string').text, now) === letters(now)]
    const face = await faceOf(d)
    assert.deepEqual([face.fields.length, face.fields.length === 3 && whole(face), squash(face.approval).includes(words.characters(180, 300)), squash(face.approval).includes(words.lines(3, 9)), squash(face.expand?.text)], [3, [true, false, false], true, true, words.expand], lang + ', collapsed')
    await pressOn(d, PRESS.expand)
    const open = await untilFace(d, (f) => f.expand?.expanded === 'true')
    assert.deepEqual([whole(open), squash(open.expand.text), open.reviewed?.checked, squash(open.reviewed?.text)], [[true, true, true], words.collapse, false, words.reviewed], lang + ', expanded')
  }
})

// ============================================================================ the way to Allow once (ST)
const LONG = glyphs(300)
const longCard = () => commandCard(LONG)
const gate = (face) => ({ shut: optionOf(face, ASKED.allow)?.disabled, says: squash(optionOf(face, ASKED.allow)?.text).includes(FACE_WORDS.en.review), box: face.reviewed && face.reviewed.checked, whole: shownOf(fieldOf(face)?.text, LONG) === LONG })
deckCase('APPR-C3-ST-01', 'to Allow once', 'C3 ST: collapsed → Allow once shut ("Review required"), a click on it chooses nothing; expanded → still shut; ticked → open; clicked, Enter → ONE POST', async (t) => {
  const { d, card } = await openApproval(live, t, longCard())
  assert.deepEqual(gate(await faceOf(d)), { shut: true, says: true, box: null, whole: false }, 'collapsed')
  await pressOn(d, PRESS.allow)
  await assertNothingChosen(d, '', 'a click while collapsed')
  await pressOn(d, PRESS.expand)
  assert.deepEqual(gate(await untilFace(d, (f) => f.reviewed !== null)), { shut: true, says: true, box: false, whole: true }, 'expanded')
  await pressOn(d, PRESS.allow)
  await assertNothingChosen(d, '', 'a click while not reviewed')
  await reviewAll(d)
  assert.deepEqual(gate(await faceOf(d)), { shut: false, says: false, box: true, whole: true }, 'reviewed')
  await allow(d)
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [allowBody(card)], 'allowed')
})
deckCase('APPR-C3-ST-02', 'Reject and Skip never wait', 'C3: on an unread long card a typed reason rejects, Reject can be clicked, and Skip skips', async (t) => {
  for (const [clicked, body] of [[false, rejectBody], [true, rejectBody], [null, null]]) {
    const { d, card } = await openApproval(live, t, longCard())
    assert.equal(gate(await faceOf(d)).shut, true, 'precondition: not read')
    if (body === null) await confirmBy(d, () => pressOn(d, PRESS.skip))
    else {
      if (clicked) await pressOn(d, PRESS.reject)
      await d.setDraft(NOTE)
      await until(d, (s) => show(pickedLabels(s)) === show([ASKED.reject]))
      await confirmBy(d, () => d.enter())
    }
    await assertPosts(d, [body === null ? answerBody(card, card.questions[0], []) : body(card, NOTE)], String(clicked))
  }
})
/** What takes the tick back: [row, the act from the reviewed card with Allow once chosen]. Each ends with that card in front. */
const CLEARS = Object.freeze([
  ['collapsed', (d) => pressOn(d, PRESS.expand)],
  ['unticked', (d) => pressOn(d, PRESS.reviewed)],
  ['another card and back', async (d, { card, next }) => { await switchTo(d, entryKey(next)); await switchTo(d, entryKey(card)) }],
  ['closed and opened', async (d) => { await closeDeck(d); await d.openDeck() }],
  ['a refused send', async (d) => {
    await d.reply({ status: 409, json: { ok: false, code: 'expired', reason: 'request-unreadable' } })
    await d.enter()
    await untilFace(d, (face) => face.refused.length > 0)
  }],
])
for (const [row, act] of CLEARS) {
  for (const text of ['', NOTE]) {
    deckCase('APPR-C3-ST-03', row + (text ? ', with a note' : ''), 'C3 ST: a long card read, ticked and Allow once chosen' + (text ? ' with a note' : '') + '; ' + row + ' → the tick and the choice are gone, Allow once is shut again, the text stays, a send posts nothing; read and clicked afresh → chosen', async (t) => {
      const page = await openApproval(live, t, longCard())
      const { d } = page
      if (text) await d.setDraft(text)
      await reviewAll(d)
      await allow(d)
      await act(d, page)
      const face = await untilFace(d, (f) => f.key === entryKey(page.card) && f.reviewed?.checked !== true)
      assert.deepEqual([face.key, face.reviewed?.checked ?? false, optionOf(face, ASKED.allow)?.disabled], [entryKey(page.card), false, true])
      await assertNothingChosen(d, text, row)
      await reviewAll(d)
      await assertNothingChosen(d, text, row + ', ticked again without a click')
      await allow(d)
      assert.equal(visible((await d.state()).draft), text, 'the text')
    })
  }
}
deckCase('APPR-C3-ST-04', 'control: the same frame again', 'C3 control: core repeats the frame and adds another card → the tick and the choice stay and are sent', async (t) => {
  const { d, card, next } = await openApproval(live, t, longCard())
  await reviewAll(d)
  await allow(d)
  await d.deliver(deckFrame([card, next]))
  await d.deliver(deckFrame([card, next, approvalCard()]))
  assert.deepEqual([(await faceOf(d)).reviewed?.checked, pickedLabels(await d.state())], [true, [ASKED.allow]])
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [allowBody(card)], 'sent')
})
