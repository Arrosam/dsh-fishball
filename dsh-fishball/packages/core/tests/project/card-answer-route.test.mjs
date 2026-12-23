/**
 * The owner's gesture end to end (card-answer defect 1, R1.7): the body the ask deck's own model builds from the real page
 * frame, handed unmodified to the real answer route, for a card of main, of a Project and of a task (card-answer-world.mjs:
 * the real core main row and Task Board). From the requirements alone.
 * The approval rows of this file (approval shape × gesture × issuer, posted unclicked, proof or not) went with the approval cards
 * (SPEC B1–B5, 2026-12-23): no session or plugin writes an approval question any more, core makes the one card itself from a
 * request a connector lists. Its answers through this route are ../approval-card-system.test.mjs and
 * ../asks/card-answer-approval.test.mjs; the deck's own body for it is fishball-ui's.
 * Requirements that stay here: on a plain question card a needsNote option goes alone and text goes alone, single and
 * multi_select, for all three issuers; a Task Board review still forces the note on Send back and accepts with a bare choice; no
 * wire answer carries clicked.
 * Techniques: DT ROUTE-CLICK-REG-01 (issuer × plain question × gesture), DT ROUTE-CLICK-REG-02 (review × gesture).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { waitFor } from './p4-world.mjs'
import { frameCardOf, uiModel } from './ps1-world.mjs'
import { ANSWER, json, sendOf, withAnswerWorld } from './card-answer-world.mjs'

const STATUS = ANSWER.status
/** Test data and the requirements' words. */
const CLICK = Object.freeze({
  timeout: 180_000,
  id: 'fbtest-route-q',
  label: Object.freeze({ a: 'FBTEST A', b: 'FBTEST B', c: 'FBTEST C' }),
  note: 'FBTEST only this once',
})
const L = CLICK.label
/** The three issuers: [name, makes the issuer {sessionId, taskId?} in a world]. */
const ISSUERS = Object.freeze([
  ['main', async (w) => ({ sessionId: w.mainId })],
  ['Project', async (w) => ({ sessionId: (await w.createProject('fbtest route project')).sessionId })],
  ['task', async (w) => { const project = await w.createProject('fbtest route project'); const { taskId, taskSessionId } = await w.addTask(project.id, 'fbtest route task'); return { sessionId: taskSessionId, taskId } }],
])

/** One subtest on its own card, taken back afterwards so a failed row leaves the next one a clean round. */
const onCard = (t, w, issuer, name, question, run) => t.test(name, async () => {
  const cardId = await w.ask(issuer, [question])
  try { await run(cardId) } finally { await w.retire(issuer, cardId) }
})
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

for (const [name, make] of ISSUERS) {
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
