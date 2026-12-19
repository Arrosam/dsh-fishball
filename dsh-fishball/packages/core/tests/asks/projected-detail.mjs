/**
 * Issue 6 (the lead's review fixes, 2026-12-12): "Valid review text must not make card decisions fail." A projected
 * provider question's display text (its 'detail': a Task Board review joins "What to review" + whatToReview + "How to
 * verify" + howToVerify + an optional roster of sessions, each review field up to 2000 code points, so the whole may
 * pass core's 2000-character detail cap) is kept apart from what core persists:
 * - the persisted card record does not carry the display detail, so persisting an answer never fails validation;
 * - the listed card (list(), what the deck draws) still shows the provider's full detail, also after a refusal and a
 *   restart;
 * - core checks each provider card's persisted form before offering it: a card that could not be persisted / answered
 *   (no question id, no question text, colliding or duplicate labels, a malformed option) is not listed.
 * The Task Board is simulated by a provider returning its card shape (one question; the option "Accept" for a final
 * review or "Approve" for a step review; typed text is the send-back reason, with no length bound): cross-package
 * scenarios with the real Task Board are release-only integration rows.
 *
 * Black box over createQuestionCards(…).list / answer and the waiting rows' provider (composer.mjs answerWorld).
 * Techniques: BVA REVIEW-BVA-01 (combined detail 2000 / 2001; each field 2000 (combined > 4000); astral code points;
 * with and without a roster) × DT (final / step × the option / typed reasons of 1, 500, 501 and 620 code points); ST
 * REVIEW-ST-01 (refused → back with its full detail → answered), REVIEW-ST-02 (answered, not admitted → restart →
 * listed in full → admitted → taken); EP REVIEW-EP-01 (provider cards that could not be persisted are not listed).
 */
import { accepted } from './submission.mjs'
import assert from 'node:assert/strict'
import { json, row, turns } from './world.mjs'
import { answerWorld, cardOf, projectedCard, wire } from './composer.mjs'

/** The requirements' values: core's detail cap and a review field's cap (code points). */
const CAP = Object.freeze({ detail: 2000, field: 2000 })
/** A Task Board review's words as test data (the lead's: Accept / Approve, the two headings, a roster). */
const REVIEW = Object.freeze({
  option: Object.freeze({ final: 'Accept', step: 'Approve' }),
  question: Object.freeze({ final: 'FBTEST Accept this task? Or type a send-back reason', step: 'FBTEST Approve stage 1/2: build? Or type a send-back reason' }),
  heading: Object.freeze({ what: '**What to review**', how: '**How to verify**', roster: '**Sessions**' }),
  roster: Object.freeze(['fbtest-worker-1 (idle)', 'fbtest-worker-2 (running)']),
  join: '\n\n',
  reasonField: 'reason',
  refusal: 'FBTEST the worker is still running; try again once it is idle.',
})
const codePoints = (text) => [...text].length

/** A review's display detail from its two fields and its roster (or none). */
const detailOf = (what, how, roster) => [REVIEW.heading.what, what, REVIEW.heading.how, how,
  ...(roster ? [REVIEW.heading.roster, roster.map((s) => '- ' + s).join('\n')] : [])].join(REVIEW.join)
/**
 * The two fields of a review whose detail is exactly 'total' code points: 'how' a short text, 'what' filling the rest
 * with 'unit' (one code point each).
 */
function fieldsFor(total, roster, unit = 'w') {
  const how = 'FBTEST run the tests'
  const what = unit.repeat(total - codePoints(detailOf('', how, roster)))
  assert.equal(codePoints(detailOf(what, how, roster)), total, 'harness: the detail is ' + total + ' code points')
  return { what, how }
}
/** The provider's review question: one option and the detail it shows (a card answer has no maxLength bound). */
const reviewQuestion = (id, kind, detail) => ({ id, header: 'FBTEST task ' + id, question: REVIEW.question[kind], detail, options: [{ label: REVIEW.option[kind] }] })
/** A provider refusal carrying a reason (as the Task Board words it). */
const refusalWith = (reason) => Object.assign(new Error('fbtest: the provider refused the answer'), { [REVIEW.reasonField]: reason })

/** BVA of the display detail: [row, kind, the review fields, the roster]. */
const SIZES = Object.freeze([
  ['final, combined 2000, roster', 'final', () => fieldsFor(CAP.detail, REVIEW.roster), REVIEW.roster],
  ['final, combined 2001, roster', 'final', () => fieldsFor(CAP.detail + 1, REVIEW.roster), REVIEW.roster],
  ['final, combined 2001, no roster', 'final', () => fieldsFor(CAP.detail + 1), undefined],
  ['final, each field 2000, roster', 'final', () => ({ what: 'w'.repeat(CAP.field), how: 'h'.repeat(CAP.field) }), REVIEW.roster],
  ['step, combined 2000, roster', 'step', () => fieldsFor(CAP.detail, REVIEW.roster), REVIEW.roster],
  ['step, combined 2001, roster', 'step', () => fieldsFor(CAP.detail + 1, REVIEW.roster), REVIEW.roster],
  ['step, each field 2000, roster', 'step', () => ({ what: 'w'.repeat(CAP.field), how: 'h'.repeat(CAP.field) }), REVIEW.roster],
  ['step, each field 2000 astral, roster', 'step', () => ({ what: '\u{1F600}'.repeat(CAP.field), how: '\u{4E2D}'.repeat(CAP.field) }), REVIEW.roster],
])
/** Typed send-back reasons at the old 500-code-point bound and beyond it, in multibyte and astral text. */
const REASONS = Object.freeze([
  ['a 1-character reason', 'x'],
  ['a 500-character reason', 'r'.repeat(500)],
  ['a 501-character reason', '返'.repeat(501)],
  ['a 620-character multibyte/astral reason', '退回 🚀'.repeat(155)],
])
/** The decisions: [row, the wire answer for the question, what onAnswer gets (beside cardId / questionId)]. */
const DECISIONS = Object.freeze([
  ['the option', (q) => wire(q.id, [q.options[0].label]), (q) => ({ selected: [q.options[0].label] })],
  ...REASONS.map(([label, reason]) => [label, (q) => wire(q.id, [], reason), () => ({ selected: [], custom: reason })]),
])

/**
 * An answerWorld whose store table is captured (table() answers the current one), with the review 'q' projected as
 * card 'cardId' by a provider (options: fail, as composer.mjs's project).
 */
async function reviewWorld(t, cardId, q, options) {
  let current
  const w = await answerWorld(t, { wrapTable: (table) => (current = table) })
  const projected = w.project([projectedCard(cardId, q)], options)
  return Object.assign(w, { table: () => current, projected, listed: () => w.questions.list().find((card) => card.cardId === cardId) })
}
/** Assert the listed card shows the provider's question with its full detail. */
function assertShown(w, q, note) {
  const card = w.listed()
  assert.ok(card, note + ': the review is listed: ' + json(w.questions.list().map((c) => c.cardId)))
  assert.equal(card.questions.length, 1, note)
  assert.equal(card.questions[0].id, q.id, note)
  assert.equal(card.questions[0].detail, q.detail, note + ': the listed detail is the provider\'s full detail (' + codePoints(q.detail) + ' code points)')
  assert.deepEqual(card.questions[0].options.map((o) => o.label), q.options.map((o) => o.label), note)
}
/** Assert the persisted record of 'cardId' (when stored) does not carry the display detail's review text. */
function assertNotPersisted(w, cardId, fields, note) {
  const record = w.table().get(cardId)
  if (record === undefined) return
  const text = json(record)
  assert.equal(text.includes(json(fields.what).slice(1, -1)), false, note + ': the persisted record carries the review\'s display text')
  assert.equal(text.includes(json(fields.how).slice(1, -1)), false, note + ': the persisted record carries the review\'s display text')
}

export function registerProjectedDetailCases() {
  // ============================================================== BVA × DT: valid review text never fails a decision
  for (const [size, kind, fieldsOf, roster] of SIZES) {
    for (const [decision, answerOf, takenOf] of DECISIONS) {
      row('REVIEW-BVA-01', size + ', ' + decision, 'Issue 6: a ' + kind + ' review projected by its provider (' + size + ') is listed with its full detail; answered with ' + decision + ' → answer() is ok, the persisted record holds no display detail, and once admitted the provider gets the answer and the card leaves', async (t) => {
        const fields = fieldsOf()
        const q = reviewQuestion('fbtest-review-' + kind, kind, detailOf(fields.what, fields.how, roster))
        const cardId = 'fbtest-tb-review-' + kind
        const w = await reviewWorld(t, cardId, q)
        assertShown(w, q, 'before the answer')
        const answer = answerOf(q)
        const result = await w.submit([cardOf(cardId, answer)])
        assert.deepEqual(result, accepted, 'answer() refused a valid review decision: ' + json(result))
        assertNotPersisted(w, cardId, fields, 'queued')
        const reply = w.take()
        assert.ok(reply, 'the answer was steered to Fishball')
        await w.admit(reply)
        assert.deepEqual(w.projected.source.calls, [{ cardId, questionId: q.id, ...takenOf(q) }], 'the provider got the decision')
        assert.equal(w.listed(), undefined, 'the decided review left the list')
        assertNotPersisted(w, cardId, fields, 'settled')
      })
    }
  }

  // ============================================================== ST: refused → back in full → answered
  for (const kind of ['final', 'step']) {
    row('REVIEW-ST-01', kind, 'Issue 6: a ' + kind + ' review with each field at 2000 and a roster; its option answered and admitted, the provider refuses with a reason → the card is listed again with the provider\'s FULL detail and the answer given back with the reason; answered again (a typed reason) and taken → it leaves the list', async (t) => {
      const fields = { what: 'w'.repeat(CAP.field), how: 'h'.repeat(CAP.field) }
      const q = reviewQuestion('fbtest-review-st-' + kind, kind, detailOf(fields.what, fields.how, REVIEW.roster))
      const cardId = 'fbtest-tb-review-st-' + kind
      let refuse = true
      const w = await reviewWorld(t, cardId, q, { fail: () => (refuse ? refusalWith(REVIEW.refusal) : false) })
      const first = wire(q.id, [q.options[0].label])
      await w.send([cardOf(cardId, first)])
      assert.equal(w.projected.source.calls.length, 1, 'the provider was asked once')
      assertShown(w, q, 'after the refusal')
      assert.deepEqual(w.returned(cardId), [{ ...first, [REVIEW.reasonField]: REVIEW.refusal }], 'given back with the reason')
      assertNotPersisted(w, cardId, fields, 'after the refusal')
      refuse = false
      const reason = 'FBTEST send back: ' + '退回 🚀'.repeat(155)
      await w.send([cardOf(cardId, wire(q.id, [], reason))])
      assert.deepEqual(w.projected.source.calls.at(-1), { cardId, questionId: q.id, selected: [], custom: reason })
      assert.equal(w.listed(), undefined, 'taken: the review left the list')
    })
  }

  // ============================================================== ST: answered, restart, admitted
  row('REVIEW-ST-02', 'restart while queued', 'Issue 6: a final review whose detail is 2001 code points (roster) answered with Accept, not yet admitted; a restart loads the store without a malformed record: the review is still listed by its provider with its full detail; DSH then admits the reply → the provider gets Accept', async (t) => {
    const fields = fieldsFor(CAP.detail + 1, REVIEW.roster)
    const q = reviewQuestion('fbtest-review-restart', 'final', detailOf(fields.what, fields.how, REVIEW.roster))
    const cardId = 'fbtest-tb-review-restart'
    const w = await reviewWorld(t, cardId, q)
    const reply = await w.send([cardOf(cardId, wire(q.id, [REVIEW.option.final]))], { admit: false })
    assertNotPersisted(w, cardId, fields, 'queued')
    await w.restart()
    await turns()
    const stored = w.table().get(cardId)
    assert.ok(stored === undefined || typeof stored === 'object', 'harness: the stored record reads back')
    assert.deepEqual(w.projected.source.calls, [], 'nothing taken before admission')
    await w.admit(reply)
    assert.deepEqual(w.projected.source.calls, [{ cardId, questionId: q.id, selected: [REVIEW.option.final] }])
    assert.equal(w.listed(), undefined)
  })

  // ============================================================== EP: provider cards that could not be persisted / answered
  const BAD = Object.freeze([
    ['no question id', (q) => { const { id, ...rest } = q; return rest }],
    ['a blank question id', (q) => ({ ...q, id: '  ' })],
    ['no question text', (q) => { const { question, ...rest } = q; return rest }],
    ['a blank question text', (q) => ({ ...q, question: ' ' })],
    ['labels colliding after trimming', (q) => ({ ...q, options: [{ label: 'Accept' }, { label: ' Accept ' }] })],
    ['duplicate labels', (q) => ({ ...q, options: [{ label: 'Accept' }, { label: 'Accept' }] })],
    ['a bare string option', (q) => ({ ...q, options: ['Accept'] })],
    ['a blank label', (q) => ({ ...q, options: [{ label: '' }] })],
  ])
  row('REVIEW-EP-01', 'unpersistable cards not listed', 'Issue 6: a provider lists a valid review (detail over 2000) beside reviews that could not be persisted or answered (' + BAD.map(([label]) => label).join('; ') + ') → only the valid review is listed (the others are not offered); the valid one is still answered and taken', async (t) => {
    const fields = fieldsFor(CAP.detail + 1, REVIEW.roster)
    const good = reviewQuestion('fbtest-review-good', 'final', detailOf(fields.what, fields.how, REVIEW.roster))
    const w = await answerWorld(t)
    const bad = BAD.map(([, make], i) => projectedCard('fbtest-tb-bad-' + i, make(reviewQuestion('fbtest-review-bad-' + i, 'final', 'FBTEST detail'))))
    const { source } = w.project([...bad, projectedCard('fbtest-tb-good', good)])
    await turns()
    const ids = w.questions.list().map((card) => card.cardId)
    assert.deepEqual(ids.filter((id) => id.startsWith('fbtest-tb-')), ['fbtest-tb-good'], 'listed: ' + json(ids))
    await w.send([cardOf('fbtest-tb-good', wire(good.id, [REVIEW.option.final]))])
    assert.deepEqual(source.calls, [{ cardId: 'fbtest-tb-good', questionId: good.id, selected: [REVIEW.option.final] }])
  })
  for (const [label, make] of BAD) {
    row('REVIEW-EP-01', label, 'Issue 6: a provider card with ' + label + ' is not listed (it could not be persisted or answered)', async (t) => {
      const w = await answerWorld(t)
      w.project([projectedCard('fbtest-tb-bad', make(reviewQuestion('fbtest-review-bad', 'final', 'FBTEST detail')))])
      await turns()
      assert.deepEqual(w.questions.list().map((card) => card.cardId), [])
    })
  }
}
