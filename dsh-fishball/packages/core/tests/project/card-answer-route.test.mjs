/**
 * The owner's gesture end to end (card-answer defect 1, R1.7): the body the ask deck's own model builds from the real page
 * frame, handed unmodified to the real answer route, for a card of main, of a Project and of a task (card-answer-world.mjs:
 * the real core main row and Task Board). From the requirements alone.
 * Requirements:
 *  R1.1 text alone never approves: a card whose only option approves holds it back; beside a rejecting option it is that
 *       rejection. R1.2 a click and a note go, needsNote on the approving option or not; needsNote holds a bare click.
 *  R1.3/R1.4 the clicked approval carries clicked: true and is taken; the same body without it is refused 400
 *       approve-not-clicked with nothing written. R1.5 the delivered answer has no clicked.
 *  R1.7 a delivered approval is proof on a main card and on a task's card, never on a Project card
 *       (user-approval-project-card); no other answer is proof anywhere.
 *  Must stay: on a plain question card a needsNote option goes alone and text goes alone, single and multi_select, for all
 *       three issuers; a Task Board review still forces the note on Send back and accepts with a bare choice.
 * Techniques: DT ROUTE-CLICK-DT-01 (issuer × approval shape × gesture), ST ROUTE-CLICK-ST-01 (refused unclicked → the same
 * card approved), DT ROUTE-CLICK-REG-01 (issuer × plain question × gesture), DT ROUTE-CLICK-REG-02 (review × gesture).
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { waitFor } from './p4-world.mjs'
import { frameCardOf, uiModel } from './ps1-world.mjs'
import { ANSWER, json, sendOf, withAnswerWorld } from './card-answer-world.mjs'

const STATUS = ANSWER.status
/** Test data and the requirements' words. */
const CLICK = Object.freeze({
  timeout: 180_000,
  id: 'fbtest-route-q',
  label: Object.freeze({ approve: 'FBTEST Approve', decline: 'FBTEST Decline', a: 'FBTEST A', b: 'FBTEST B', c: 'FBTEST C' }),
  text: 'No, do not',
  note: 'FBTEST only this once',
  worker: 'fbtest-route-worker',
  notClicked: Object.freeze({ ok: false, code: 'invalid-arguments', reason: 'approve-not-clicked' }),
  notGiven: 'user-approval-not-given',
  projectCard: 'user-approval-project-card',
})
const L = CLICK.label
/** The three issuers: [name, makes the issuer {sessionId, taskId?} in a world, whether its approval is proof]. */
const ISSUERS = Object.freeze([
  ['main', async (w) => ({ sessionId: w.mainId }), true],
  ['Project', async (w) => ({ sessionId: (await w.createProject('fbtest route project')).sessionId }), false],
  ['task', async (w) => { const project = await w.createProject('fbtest route project'); const { taskId, taskSessionId } = await w.addTask(project.id, 'fbtest route task'); return { sessionId: taskSessionId, taskId } }, true],
])
const requestOf = () => ({ sessionId: CLICK.worker, requestId: 'apr_' + randomUUID() })
const approval = ({ needsNote, rejectable }) => ({
  id: CLICK.id, question: 'FBTEST-ROUTE allow the wipe?', choiceRequired: true, request: requestOf(),
  options: [{ label: L.approve, approve: true, ...(needsNote ? { needsNote: true } : {}) }, ...(rejectable ? [{ label: L.decline }] : [])],
})
const SHAPES = Object.freeze({
  'one option approve + needsNote': { needsNote: true, rejectable: false },
  'approve + needsNote beside Decline': { needsNote: true, rejectable: true },
  'approve beside Decline': { needsNote: false, rejectable: true },
})
/** Gestures and what each shape's card makes of it: {held} or {selected, custom?}. */
const GESTURES = Object.freeze([
  ['text only', () => ({ typed: CLICK.text }), ({ rejectable }) => (rejectable ? { selected: [L.decline], custom: CLICK.text } : { held: { reason: 'choice', labels: [L.approve] } })],
  ['click + note', () => ({ clicks: [L.approve], typed: CLICK.note }), () => ({ selected: [L.approve], custom: CLICK.note })],
  ['bare click', () => ({ clicks: [L.approve] }), ({ needsNote }) => (needsNote ? { held: { reason: 'note', label: L.approve } } : { selected: [L.approve] })],
  ['reject + note', () => ({ clicks: [L.decline], typed: CLICK.note }), ({ rejectable }) => (rejectable ? { selected: [L.decline], custom: CLICK.note } : undefined)],
])
const isApproval = ({ selected }) => selected[0] === L.approve

/** One subtest on its own card, taken back afterwards so a failed row leaves the next one a clean round. */
const onCard = (t, w, issuer, name, question, run) => t.test(name, async () => {
  const cardId = await w.ask(issuer, [question])
  try { await run(cardId) } finally { await w.retire(issuer, cardId) }
})
/** The refusal a use of `cardId` as an approval answers when nobody approved: a Project card is no proof whatever it says. */
async function assertNoProof(w, issuer, cardId, question, proof, note) {
  const used = await w.approvals(issuer, cardId, question.id, question.request)
  assert.deepEqual([used.ok, used.code], [false, proof ? CLICK.notGiven : CLICK.projectCard], note + ': ' + json(used))
}
/** Posts the deck's own answer for `gesture`: 200, delivered once to the issuer as `answer` (no clicked in it). */
async function goes(w, issuer, cardId, gesture, answer) {
  const entry = await w.entry(cardId)
  const sent = sendOf(entry, gesture)
  assert.equal(sent.held, undefined, 'the deck sends it: ' + json(sent))
  const posted = await w.post(uiModel().answerBodyOf(entry, sent.wire))
  assert.deepEqual([posted.status, posted.json], [STATUS.ok, ANSWER.accepted], json(sent.wire) + ': ' + posted.text)
  assert.deepEqual((await w.arrived(issuer.sessionId, cardId)).answers, [answer], 'the delivered answer')
  return sent.wire
}

for (const [name, make, proof] of ISSUERS) {
  test('ROUTE-CLICK-DT-01 ' + name + ' card: approval shape × gesture, the deck\'s own body through the real route', { timeout: CLICK.timeout }, async (t) => {
    await withAnswerWorld(t, async (w) => {
      const issuer = await make(w)
      for (const [shape, options] of Object.entries(SHAPES)) {
        for (const [label, gestureOf, expectedOf] of GESTURES) {
          const expected = expectedOf(options)
          if (expected === undefined) continue
          const question = approval(options)
          await onCard(t, w, issuer, name + ', ' + shape + ', ' + label + ' → ' + json(expected), question, async (cardId) => {
            if (expected.held !== undefined) {
              assert.deepEqual(sendOf(await w.entry(cardId), gestureOf()), expected, 'the deck holds it back')
              assert.deepEqual(await w.pending(cardId), [CLICK.id])
              return assertNoProof(w, issuer, cardId, question, proof, label)
            }
            const answer = { id: CLICK.id, ...expected }
            const wire = await goes(w, issuer, cardId, gestureOf(), answer)
            if (isApproval(expected) && proof) assert.deepEqual(await w.approvals(issuer, cardId, CLICK.id, question.request), { ok: true }, 'the approval is proof')
            else await assertNoProof(w, issuer, cardId, question, proof, label)
            assert.deepEqual(wire, isApproval(expected) ? { ...answer, clicked: true } : answer, 'the deck\'s wire answer')
          })
        }
      }
    })
  })

  test('ROUTE-CLICK-ST-01 ' + name + ' card: the approving option posted without a click is refused 400 approve-not-clicked with nothing written; the deck\'s clicked answer then goes', { timeout: CLICK.timeout }, async (t) => {
    await withAnswerWorld(t, async (w) => {
      const issuer = await make(w)
      for (const [shape, options] of Object.entries(SHAPES)) {
        const question = approval(options)
        await onCard(t, w, issuer, name + ', ' + shape, question, async (cardId) => {
          const forged = uiModel().answerBodyOf(await w.entry(cardId), { id: CLICK.id, selected: [L.approve], custom: CLICK.text })
          const refused = await w.post(forged)
          assert.deepEqual([refused.status, refused.json], [STATUS.badRequest, CLICK.notClicked], refused.text)
          assert.deepEqual(await w.pending(cardId), [CLICK.id], 'still pending')
          assert.deepEqual((await w.delivered(issuer.sessionId, cardId)).answers, [], 'nothing delivered')
          await assertNoProof(w, issuer, cardId, question, proof, 'refused')
          await goes(w, issuer, cardId, { clicks: [L.approve], typed: CLICK.note }, { id: CLICK.id, selected: [L.approve], custom: CLICK.note })
        })
      }
    })
  })

  test('ROUTE-CLICK-REG-01 ' + name + ' card, plain questions: needsNote options alone and text alone still go, single and multi_select', { timeout: CLICK.timeout }, async (t) => {
    await withAnswerWorld(t, async (w) => {
      const issuer = await make(w)
      const options = [{ label: L.a }, { label: L.b, needsNote: true }, { label: L.c, needsNote: true }]
      const single = { id: CLICK.id, question: 'FBTEST-ROUTE which?', choiceRequired: true, options }
      const multi = { id: CLICK.id, question: 'FBTEST-ROUTE which ones?', multi_select: true, options }
      const ROWS = [
        ['single, one needsNote pick', single, { clicks: [L.b] }, { selected: [L.b] }],
        ['single, text only', single, { typed: CLICK.note }, { selected: [], custom: CLICK.note }],
        ['multi, one needsNote pick', multi, { clicks: [L.b] }, { selected: [L.b] }],
        ['multi, several needsNote picks', multi, { clicks: [L.c, L.b] }, { selected: [L.b, L.c] }],
        ['multi, one needsNote pick with text', multi, { clicks: [L.b], typed: CLICK.note }, { selected: [L.b], custom: CLICK.note }],
        ['multi, several needsNote picks with text', multi, { clicks: [L.b, L.c], typed: CLICK.note }, { selected: [L.b, L.c], custom: CLICK.note }],
        ['multi, text only', multi, { typed: CLICK.note }, { selected: [], custom: CLICK.note }],
      ]
      for (const [label, question, gesture, expected] of ROWS) {
        await onCard(t, w, issuer, name + ', ' + label, question, async (cardId) => {
          const answer = { id: CLICK.id, ...expected }
          assert.deepEqual(await goes(w, issuer, cardId, gesture, answer), answer, 'the wire answer has no clicked')
        })
      }
    })
  })
}

test('ROUTE-CLICK-REG-02 Task Board review through the deck\'s own body: Send back bare is held, text alone sends back, a bare accept accepts; none carries clicked', { timeout: CLICK.timeout }, async (t) => {
  await withAnswerWorld(t, async (w) => {
    const project = await w.createProject('fbtest route review')
    const review = async (title) => {
      const { taskId } = await w.addTask(project.id, title)
      const reviewId = await w.fileReview(project.id, taskId)
      frameCardOf(await w.frame(), reviewId, 'the review')
      const entry = await w.entry(reviewId)
      const [accept, back] = entry.question.options.map(({ label }) => label)
      return { taskId, entry, accept, back, reaches: (status) => waitFor(async () => (await w.taskOf(taskId))?.status === status, { label: title + ' → ' + status }) }
    }
    const post = async (entry, gesture, expected) => {
      const { wire } = sendOf(entry, gesture)
      assert.deepEqual(wire, { id: entry.question.id, ...expected })
      const posted = await w.post(uiModel().answerBodyOf(entry, wire))
      assert.equal(posted.status, STATUS.ok, posted.text)
    }
    const back = await review('fbtest route send back')
    assert.deepEqual(sendOf(back.entry, { clicks: [back.back] }), { held: { reason: 'note', label: back.back } })
    await post(back.entry, { typed: CLICK.note }, { selected: [back.back], custom: CLICK.note })
    await back.reaches('in_progress')
    const accepted = await review('fbtest route accept')
    await post(accepted.entry, { clicks: [accepted.accept] }, { selected: [accepted.accept] })
    await accepted.reaches('done')
  })
})
