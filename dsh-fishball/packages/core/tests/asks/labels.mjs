/**
 * Issue 1 (the lead's review fixes, 2026-12-12): "A non-approving choice must never count as approval." The deck writes
 * a picked option into DSH's composer trimmed, so two options whose labels differ only in outer whitespace read as one
 * text there. Black box over the public exports only (from the requirements, not the implementation):
 *   createQuestionCards(…).toolFor(session).execute(input) (ask_user), list(), answer(cards), useApproval(ref, request),
 *   questionSchema.parse (src/asks/questions.js, src/asks/question-shape.js).
 * Requirements:
 * a) ask_user refuses options whose labels collide after trimming outer whitespace ("Proceed" / " Proceed "), naming
 *    questions[i].options[j].label; labels distinct after trimming stay valid; exact duplicates keep the existing
 *    "must be distinct" refusal.
 * b) A record filed earlier (before the rule) with such colliding labels still loads and is listed: no malformed error.
 * d) Such a stored card that asks for an approval is one of an earlier build: since the approval cards (SPEC B12,
 *    2026-12-23) it is not listed, takes no answer and approves nothing, whichever label approves or is selected.
 *
 * Techniques: EP LABEL-EP-01 (label pairs: colliding after trim × distinct after trim; BVA of the outer whitespace:
 * one leading space / trailing spaces / a tab / a newline), EP LABEL-EP-02 (the stored record's schema), DT LABEL-DT-01
 * (which colliding label approves × its place → nothing listed, taken or approved), with the ST filed earlier → restart →
 * refused → restart → refused.
 *
 * "Filed earlier" is built through the store's own table: the case writes the record as an older build
 * stored it; a restart then loads it from the table's files.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { FIXTURE, SUBJECT } from './constants.mjs'
import { json, row, turns } from './world.mjs'
import { besidesUpgrade } from './approval-port.mjs'
import { answerWorld, cardOf, wire } from './composer.mjs'

/** The requirements' words. */
const LABELS = Object.freeze({
  lead: 'ask_user: invalid arguments.',
  distinct: 'must be distinct',
  pathOf: (i, j) => 'questions[' + i + '].options[' + j + '].label',
  shape: path.join(SUBJECT.packageDir, 'src', 'asks', 'question-shape.js'),
})
/** Test data: the label the user reads and its spaced twin. */
const TEXT = Object.freeze({ plain: 'Proceed', spaced: ' Proceed ' })
const REQUEST = Object.freeze({ sessionId: 'fbtest-s1', requestId: 'apr_' + '9'.repeat(32) })
const OTHER_Q = Object.freeze({ id: 'fbtest-lbl-other', question: 'FBTEST Anything else?' })
const optionsOf = (labels) => labels.map((label) => (typeof label === 'string' ? { label } : label))
const question = (id, labels, extra = {}) => ({ id, question: 'FBTEST-LBL ' + id + '?', options: optionsOf(labels), ...extra })

/** ask_user 'input' is refused; answers the message after checking that nothing was filed. */
async function refusedWith(w, input) {
  let message
  await assert.rejects(w.file(input), (error) => { message = String(error?.message); return true })
  assert.deepEqual(w.questions.list(), [], 'a refused ask filed a card')
  return message
}

export function registerLabelCases() {
  // ============================================================== a) collisions after trimming are refused (EP, BVA)
  const COLLIDING = Object.freeze([
    ['plain then spaced', [TEXT.plain, TEXT.spaced]],
    ['spaced then plain', [TEXT.spaced, TEXT.plain]],
    ['one leading space', [TEXT.plain, ' ' + TEXT.plain]],
    ['trailing spaces only', [TEXT.plain, TEXT.plain + '  ']],
    ['a tab', [TEXT.plain, '\t' + TEXT.plain]],
    ['a newline', [TEXT.plain, TEXT.plain + '\n']],
    ['both spaced differently', [' ' + TEXT.plain, TEXT.plain + ' ']],
  ])
  for (const [label, labels] of COLLIDING) {
    row('LABEL-EP-01', 'refused: ' + label, 'Issue 1a: ask_user with options ' + json(labels) + ' (equal after trimming) on the second question, at options[1] and options[2] → refused naming questions[1].options[1|2].label (not the distinct options[0], not questions[0]); nothing filed', async (t) => {
      const w = await answerWorld(t)
      // The colliding pair sits at options[1] and options[2] of questions[1], after a distinct first option.
      const q = question('fbtest-lbl-q', ['FBTEST first', ...labels])
      const message = await refusedWith(w, { questions: [OTHER_Q, q] })
      assert.ok(message.startsWith(LABELS.lead), 'message: ' + message)
      assert.ok(message.includes(LABELS.pathOf(1, 1)) || message.includes(LABELS.pathOf(1, 2)), 'the problem names questions[1].options[1|2].label: ' + message)
      assert.equal(message.includes(LABELS.pathOf(1, 0)), false, 'the distinct first option was named: ' + message)
      assert.equal(message.includes('questions[0]'), false, 'the valid first question was named: ' + message)
    })
  }
  row('LABEL-EP-01', 'exact duplicate', 'Issue 1a: exact duplicate labels keep their existing refusal "must be distinct", naming questions[0].options[1].label', async (t) => {
    const w = await answerWorld(t)
    const message = await refusedWith(w, { questions: [question('fbtest-lbl-dup', [TEXT.plain, TEXT.plain])] })
    assert.ok(message.includes(LABELS.pathOf(0, 1) + ': ' + LABELS.distinct), 'message: ' + message)
  })
  row('LABEL-EP-01', 'multi_select too', 'Issue 1a: the rule holds on a multi_select question as well ("Proceed" / " Proceed " → refused naming questions[0].options[1].label)', async (t) => {
    const w = await answerWorld(t)
    const message = await refusedWith(w, { questions: [question('fbtest-lbl-multi', [TEXT.plain, TEXT.spaced], { multi_select: true })] })
    assert.ok(message.includes(LABELS.pathOf(0, 1)), 'message: ' + message)
  })
  const DISTINCT = Object.freeze([
    ['another word', [TEXT.plain, TEXT.plain + ' now']],
    ['another case', [TEXT.plain, TEXT.plain.toLowerCase()]],
    ['inner space', [TEXT.plain, 'Pro ceed']],
    ['spaced, different words', [' Red', 'Blue ']],
    ['a comma list beside its parts', ['Alpha', 'Alpha, Beta', 'Beta']],
  ])
  for (const [label, labels] of DISTINCT) {
    row('LABEL-EP-01', 'kept: ' + label, 'Issue 1a: ask_user with options ' + json(labels) + ' (distinct after trimming) files the card; it is listed with those labels exactly as given', async (t) => {
      const w = await answerWorld(t)
      const cardId = await w.ask(question('fbtest-lbl-ok', labels))
      const card = w.questions.list().find((c) => c.cardId === cardId)
      assert.deepEqual(card?.questions[0].options.map((o) => o.label), labels)
    })
  }

  // ============================================================== b) records filed earlier still load (EP)
  row('LABEL-EP-02', 'schema', 'Issue 1b: questionSchema.parse accepts stored card records whose options collide after trimming (approving "Proceed" + " Proceed "; " Proceed " + "Proceed"): not malformed', async () => {
    const { questionSchema } = await importBound(LABELS.shape)
    const record = (labels, extra) => ({ cardId: 'fbtest-lbl-old', sessionId: FIXTURE.managerSession, askedAt: 1, questions: [question('fbtest-lbl-old-q', labels, extra)] })
    assert.doesNotThrow(() => questionSchema.parse(record([{ label: TEXT.plain, approve: true }, TEXT.spaced], { request: REQUEST })))
    assert.doesNotThrow(() => questionSchema.parse(record([TEXT.spaced, TEXT.plain])))
  })

  // ============================================================== d) what a stored ambiguous approval still does (DT, ST)
  // [row, which colliding label approves, its place]
  for (const [label, approver, place] of [['"Proceed" approves (first)', 'plain', 'first'], ['"Proceed" approves (second)', 'plain', 'second'], ['" Proceed " approves', 'spaced', 'first']]) {
    row('LABEL-DT-01', label, 'Issue 1b/1d, SPEC B12: an approval card stored by an earlier build with options "Proceed" and " Proceed " (' + label + ') loads after a restart but is not listed; either label (clicked) and custom "Proceed" are refused; no approval is saved and useApproval refuses, also after another restart', async (t) => {
      const w = await storedAmbiguous(t, approver, place)
      const nothing = async (note) => {
        assert.deepEqual(besidesUpgrade(w.questions.list()), [], note)
        for (const answer of [...w.labels.map((selected) => ({ ...wire(w.q.id, [selected], 'FBTEST a note'), clicked: true })), wire(w.q.id, [], TEXT.plain)]) {
          const out = await w.submit([cardOf(w.cardId, answer)])
          assert.equal(out.ok, false, note + ' ' + json(answer) + ': ' + json(out))
        }
        assert.deepEqual(w.table().get(w.cardId)?.approvedIds ?? [], [], note)
        assert.equal((await w.questions.useApproval({ cardId: w.cardId, questionId: w.q.id }, REQUEST)).ok, false, note)
      }
      await nothing('after the upgrade')
      await w.restart()
      await turns()
      await nothing('after another restart')
    })
  }
}

/**
 * An answerWorld over the record of one approve question an earlier build stored with colliding labels: 'approver'
 * ('plain' | 'spaced') is the label that approves, 'place' ('first' | 'second') where it sits. Answers the world with
 * cardId, q and labels (as stored) and table() (the store's current table), after a restart that loaded the record.
 */
async function storedAmbiguous(t, approver, place) {
  let current
  const w = await answerWorld(t, { wrapTable: (table) => (current = table) })
  const approving = { label: approver === 'plain' ? TEXT.plain : TEXT.spaced, approve: true }
  const twin = { label: approver === 'plain' ? TEXT.spaced : TEXT.plain }
  const options = place === 'first' ? [approving, twin] : [twin, approving]
  // An older build also kept no choiceRequired (the flag is new, 2026-12-15).
  const q = question('fbtest-lbl-stored', options, { request: REQUEST })
  const cardId = 'fbtest-lbl-old-card'
  await current.put(cardId, { cardId, sessionId: FIXTURE.managerSession, askedAt: 1, questions: [q] })
  await w.restart()
  await turns()
  return Object.assign(w, { cardId, q, labels: options.map(({ label }) => label), table: () => current })
}
