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
 * d) Answering that stored card: selected [the NON-approving label] admitted → no approval in the saved record
 *    (approvedIds / approvedRequests) and useApproval refuses; selected [the approving label] → approved.
 *
 * Techniques: EP LABEL-EP-01 (label pairs: colliding after trim × distinct after trim; BVA of the outer whitespace:
 * one leading space / trailing spaces / a tab / a newline), EP LABEL-EP-02 (the stored record's schema), DT LABEL-DT-01
 * (which colliding label approves × its place × which label is selected → approved?), with the ST filed earlier →
 * restart → listed → answered → saved record → restart → useApproval.
 *
 * "Filed earlier" is built through the store's own table: the case files a card whose other label is a marker, and a
 * stand-in table (world.mjs wrapTable) writes it with the colliding label instead, as an older build would have stored
 * it; a restart then loads it from the table's files.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { FIXTURE, SUBJECT } from './constants.mjs'
import { json, row, turns } from './world.mjs'
import { answerWorld, cardOf, wire } from './composer.mjs'

/** The requirements' words. */
const LABELS = Object.freeze({
  lead: 'ask_user: invalid arguments.',
  distinct: 'must be distinct',
  pathOf: (i, j) => 'questions[' + i + '].options[' + j + '].label',
  notGiven: 'user-approval-not-given',
  shape: path.join(SUBJECT.packageDir, 'src', 'asks', 'question-shape.js'),
})
/** Test data: the label the user reads, its spaced twin, and the marker an older build's write replaces. */
const TEXT = Object.freeze({ plain: 'Proceed', spaced: ' Proceed ', marker: 'FBTEST-COLLIDE-MARKER' })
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
    ['approving plain, spaced twin', [{ label: TEXT.plain, approve: true }, TEXT.spaced]],
    ['spaced twin first, approving plain', [TEXT.spaced, { label: TEXT.plain, approve: true }]],
  ])
  for (const [label, labels] of COLLIDING) {
    const approving = labels.some((item) => item.approve === true)
    row('LABEL-EP-01', 'refused: ' + label, 'Issue 1a: ask_user with options ' + json(labels) + ' (equal after trimming) on the second question, at options[1] and options[2] → refused naming questions[1].options[1|2].label (not the distinct options[0], not questions[0]); nothing filed', async (t) => {
      const w = await answerWorld(t)
      // The colliding pair sits at options[1] and options[2] of questions[1], after a distinct first option.
      const q = question('fbtest-lbl-q', ['FBTEST first', ...labels], approving ? { request: REQUEST, choiceRequired: true } : {})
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

  // ============================================================== d) what a stored ambiguous card's answer approves (DT, ST)
  // [row, which colliding label approves, its place, the label the answer selects, approved?]
  const DECISIONS = Object.freeze([
    ['"Proceed" approves (first), " Proceed " selected', 'plain', 'first', TEXT.spaced, false],
    ['"Proceed" approves (first), "Proceed" selected', 'plain', 'first', TEXT.plain, true],
    ['"Proceed" approves (second), " Proceed " selected', 'plain', 'second', TEXT.spaced, false],
    ['"Proceed" approves (second), "Proceed" selected', 'plain', 'second', TEXT.plain, true],
    ['" Proceed " approves, "Proceed" selected', 'spaced', 'first', TEXT.plain, false],
    ['" Proceed " approves, " Proceed " selected', 'spaced', 'first', TEXT.spaced, true],
  ])
  for (const [label, approver, place, selected, approved] of DECISIONS) {
    row('LABEL-DT-01', label, 'Issue 1b/1d: a card stored by an earlier build with options "Proceed" and " Proceed " (' + label + ') loads after a restart and is listed with both labels as given; answered with selected ' + json([selected]) + ' and admitted → ' + (approved ? 'the saved record lists the question in approvedIds (its request in approvedRequests) and useApproval is ok' : 'the saved record has NO approval for the question (approvedIds, approvedRequests) and useApproval refuses ' + LABELS.notGiven) + '; the same after another restart', async (t) => {
      const w = await storedAmbiguous(t, approver, place)
      const qid = w.q.id
      const listed = w.questions.list().find((c) => c.cardId === w.cardId)
      assert.ok(listed, 'the stored card is listed after a restart: ' + json(w.questions.list()))
      assert.deepEqual(listed.questions[0].options.map((o) => o.label), w.labels, 'listed with the labels as stored')
      // The non-approving option carries text: a rejection needs it (the owner's second ruling, 2026-12-15).
      await w.send([cardOf(w.cardId, approved ? { ...wire(qid, [selected]), clicked: true } : wire(qid, [selected], 'FBTEST not this one'))])
      assert.deepEqual(w.pending(w.cardId), [], 'the answered question left the pile')
      const assertApproval = (note) => {
        const record = w.table().get(w.cardId)
        assert.ok(record, note + ': the saved record exists')
        assert.equal((record.approvedIds ?? []).includes(qid), approved, note + ': approvedIds ' + json(record.approvedIds))
        if (approved) assert.deepEqual(record.approvedRequests?.[qid] ?? record.questions?.find((x) => x.id === qid)?.request, REQUEST, note + ': the approved request')
        else assert.equal(record.approvedRequests?.[qid], undefined, note + ': approvedRequests ' + json(record.approvedRequests))
      }
      assertApproval('saved')
      await w.restart()
      await turns()
      assertApproval('after a restart')
      const result = await w.questions.useApproval({ cardId: w.cardId, questionId: qid }, REQUEST)
      if (approved) assert.equal(result.ok, true, json(result))
      else assert.deepEqual({ ok: result.ok, code: result.code }, { ok: false, code: LABELS.notGiven })
    })
  }
  row('LABEL-DT-01', 'custom "Proceed"', 'Issue 1c/1d: the stored ambiguous card answered with custom text "Proceed" (selected [], as the deck sends hand-typed ambiguous text) → refused invalid-arguments (a stored approval reads as choiceRequired, upgrade defect 1), the question still pending; no approval saved; useApproval refuses ' + LABELS.notGiven, async (t) => {
    const w = await storedAmbiguous(t, 'plain', 'first')
    assert.deepEqual(await w.submit([cardOf(w.cardId, wire(w.q.id, [], TEXT.plain))]), { ok: false, code: 'invalid-arguments' })
    assert.deepEqual(w.pending(w.cardId), [w.q.id], 'the question stays pending')
    assert.equal((w.table().get(w.cardId)?.approvedIds ?? []).includes(w.q.id), false)
    const result = await w.questions.useApproval({ cardId: w.cardId, questionId: w.q.id }, REQUEST)
    assert.deepEqual({ ok: result.ok, code: result.code }, { ok: false, code: LABELS.notGiven })
  })
}

/**
 * An answerWorld holding one approve question filed "earlier" with colliding labels: 'approver' ('plain' | 'spaced') is
 * the label that approves, 'place' ('first' | 'second') where it sits. Answers the world with cardId, q (as stored),
 * labels (as stored) and table() (the store's current table), after a restart that loaded it from the table's files.
 */
async function storedAmbiguous(t, approver, place) {
  let current
  // The older build's write: the marker label is stored as the twin of the approving label.
  const twin = approver === 'plain' ? TEXT.spaced : TEXT.plain
  // An older build also kept no choiceRequired (the flag is new, 2026-12-15); this build reads such a stored approval as
  // choiceRequired (question-shape.js storedQuestions), so custom text alone is refused as on a new approval card.
  const rewrite = (record) => JSON.parse(JSON.stringify(record).replaceAll(JSON.stringify(TEXT.marker), JSON.stringify(twin)).replaceAll(',"choiceRequired":true', ''))
  const wrapTable = (table) => {
    current = table
    return new Proxy(table, { get(target, name) {
      const value = Reflect.get(target, name)
      if (name === 'put') return (key, record) => value.call(target, key, rewrite(record))
      return typeof value === 'function' ? value.bind(target) : value
    } })
  }
  const w = await answerWorld(t, { wrapTable })
  const approving = { label: approver === 'plain' ? TEXT.plain : TEXT.spaced, approve: true }
  const filed = place === 'first' ? [approving, { label: TEXT.marker }] : [{ label: TEXT.marker }, approving]
  const q = question('fbtest-lbl-stored', filed, { request: REQUEST, choiceRequired: true })
  const cardId = await w.ask(q)
  await w.restart()
  await turns()
  const asStored = (o) => (o.label === TEXT.marker ? { label: twin } : o)
  return Object.assign(w, { cardId, q: { ...q, options: q.options.map(asStored) }, labels: filed.map((o) => asStored(o).label), table: () => current })
}
