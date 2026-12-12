/**
 * R3-M2 (fix round 3, the lead, 2026-12-12): DSH's composer (setDraft) strips U+FFFC and every U+E100..U+E11D character
 * from external text, so an option label holding one could never be typed back or written into the composer as it is.
 * Black box over the public exports only:
 *   createQuestionCards(…).toolFor(session).execute(input) (ask_user) and list() (a provider's projected cards),
 *   offerProblems(questions) and questionSchema.parse (src/asks/question-shape.js).
 * Requirements:
 * a) ask_user and a provider's offered card (offerProblems) refuse an option label holding U+FFFC or any character of
 *    U+E100..U+E11D, the problem naming questions[i].options[j].label; neighbours of the range are accepted.
 * b) Stored cards filed by older builds with such labels still load: questionSchema.parse does not throw for them.
 * Techniques: BVA RSV-BVA-01 / -02 (U+E0FF accepted, U+E100 refused, U+E11D refused, U+E11E accepted, U+FFFC refused),
 * EP RSV-EP-01 (inside the range; the character's place in the label: first, inside, last), RSV-EP-02 (a provider card
 * offered or not), RSV-EP-03 (stored records).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { FIXTURE, SUBJECT } from './constants.mjs'
import { json, row, turns } from './world.mjs'
import { answerWorld, projectedCard } from './composer.mjs'

/** The requirements' words and the module whose exports the rows bind. */
const RSV = Object.freeze({
  lead: 'ask_user: invalid arguments.',
  pathOf: (i, j) => 'questions[' + i + '].options[' + j + '].label',
  shape: path.join(SUBJECT.packageDir, 'src', 'asks', 'question-shape.js'),
})
/** BVA of the characters: [row, code point, refused]. */
const CHARS = Object.freeze([
  ['U+E0FF (just below the range)', 0xE0FF, false],
  ['U+E100 (the range\'s first)', 0xE100, true],
  ['U+E11D (the range\'s last)', 0xE11D, true],
  ['U+E11E (just above the range)', 0xE11E, false],
  ['U+FFFC (object replacement)', 0xFFFC, true],
])
/** EP: a character inside the range, and the character's place in the label: [row, label]. */
const PLACES = Object.freeze([
  ['U+E110 inside the label', 'FBTEST ' + String.fromCodePoint(0xE110) + ' go'],
  ['U+FFFC first', String.fromCodePoint(0xFFFC) + 'FBTEST go'],
  ['U+E100 last', 'FBTEST go' + String.fromCodePoint(0xE100)],
])
const labelWith = (cp) => 'FBTEST ' + String.fromCodePoint(cp) + ' go'
const OTHER_Q = Object.freeze({ id: 'fbtest-rsv-other', question: 'FBTEST Anything else?' })
/** A question whose options[1] is 'label' (options[0] a plain distinct label). */
const question = (id, label) => ({ id, question: 'FBTEST-RSV ' + id + '?', options: [{ label: 'FBTEST first' }, { label }] })

/** ask_user refuses 'input': answers the message after checking that nothing was filed. */
async function refusedWith(w, input) {
  let message
  await assert.rejects(w.file(input), (error) => { message = String(error?.message); return true })
  assert.deepEqual(w.questions.list(), [], 'a refused ask filed a card')
  return message
}
/** Whether any of offerProblems' 'problems' names 'where'. */
const names = (problems, where) => problems.some((p) => json(p).includes(where))

export function registerReservedLabelCases() {
  const ROWS = [...CHARS.map(([name, cp, refused]) => ['RSV-BVA-01', name, labelWith(cp), refused]), ...PLACES.map(([name, label]) => ['RSV-EP-01', name, label, true])]
  // ============================================================== a) ask_user
  for (const [id, name, label, refused] of ROWS) {
    row(id, 'ask_user: ' + name, 'R3-M2a: ask_user whose second question\'s options[1] label holds ' + name + ' → ' + (refused ? 'refused naming questions[1].options[1].label (not options[0], not questions[0]); nothing filed' : 'filed; listed with the label exactly as given'), async (t) => {
      const w = await answerWorld(t)
      const q = question('fbtest-rsv-q', label)
      if (!refused) {
        const cardId = await w.ask(OTHER_Q, q)
        const card = w.questions.list().find((c) => c.cardId === cardId)
        assert.deepEqual(card?.questions[1]?.options.map((o) => o.label), ['FBTEST first', label])
        return
      }
      const message = await refusedWith(w, { questions: [OTHER_Q, q] })
      assert.ok(message.startsWith(RSV.lead), 'message: ' + message)
      assert.ok(message.includes(RSV.pathOf(1, 1)), 'the problem names questions[1].options[1].label: ' + message)
      assert.equal(message.includes(RSV.pathOf(1, 0)), false, 'the plain first option was named: ' + message)
      assert.equal(message.includes('questions[0]'), false, 'the valid first question was named: ' + message)
    })
  }
  // ============================================================== a) offerProblems (a provider's offered card)
  for (const [id, name, label, refused] of ROWS) {
    const bva = id === 'RSV-BVA-01' ? 'RSV-BVA-02' : id
    row(bva, 'offerProblems: ' + name, 'R3-M2a: offerProblems([a question whose options[1] label holds ' + name + ']) → ' + (refused ? 'a problem naming questions[0].options[1].label (none naming options[0])' : 'no problem'), async () => {
      const { offerProblems } = await importBound(RSV.shape)
      const problems = offerProblems([question('fbtest-rsv-offer', label)])
      assert.ok(Array.isArray(problems), 'offerProblems answers a list: ' + json(problems))
      if (!refused) { assert.deepEqual(problems, [], 'no problem'); return }
      assert.ok(names(problems, RSV.pathOf(0, 1)), 'names questions[0].options[1].label: ' + json(problems))
      assert.equal(names(problems, RSV.pathOf(0, 0)), false, 'named the plain first option: ' + json(problems))
    })
  }
  for (const [name, cp, refused] of [CHARS[0], CHARS[1], CHARS[4]]) {
    row('RSV-EP-02', 'provider card: ' + name, 'R3-M2a: a provider projects a card whose option label holds ' + name + ' → ' + (refused ? 'not offered (not listed)' : 'listed with the label as given'), async (t) => {
      const w = await answerWorld(t)
      const label = labelWith(cp)
      w.project([projectedCard('fbtest-rsv-tb', question('fbtest-rsv-projected', label))])
      await turns()
      const listed = w.questions.list().find((card) => card.cardId === 'fbtest-rsv-tb')
      if (refused) { assert.equal(listed, undefined, 'offered: ' + json(listed)); return }
      assert.deepEqual(listed?.questions[0]?.options.map((o) => o.label), ['FBTEST first', label], json(w.questions.list()))
    })
  }
  // ============================================================== b) stored records still load
  row('RSV-EP-03', 'stored records', 'R3-M2b: questionSchema.parse accepts stored card records whose option labels hold U+E100, U+E11D, U+E110 or U+FFFC (filed by an older build): it does not throw', async () => {
    const { questionSchema } = await importBound(RSV.shape)
    const record = (label) => ({ cardId: 'fbtest-rsv-old', sessionId: FIXTURE.managerSession, askedAt: 1, questions: [question('fbtest-rsv-old-q', label)] })
    for (const cp of [0xE100, 0xE11D, 0xE110, 0xFFFC]) assert.doesNotThrow(() => questionSchema.parse(record(labelWith(cp))), 'U+' + cp.toString(16).toUpperCase())
  })
}
