/**
 * An answer in a card's pre-queue outbox carries no click (card-answer guard G2). The builds before the wake queue kept a
 * send on the card itself (record.outbox) until DSH admitted its message; recover() reconciles what is left of them after an
 * upgrade. Black box over the real question cards and their real table (tests/asks/world.mjs), from the requirement alone.
 * Requirement: once the message is found admitted in the Session's log, an approving option WITH needsNote is answered and
 * approves nothing (that build could infer it from typed text); one WITHOUT needsNote approves as before, once; a rejection
 * never approves. A reply never admitted approves nothing and comes back.
 * Technique: ST / DT OUTBOX-ST-01 (option × envelope kind: queued by that build → upgraded → reconciled → used → upgraded
 * again), EP OUTBOX-EP-01 (never admitted).
 */
import assert from 'node:assert/strict'
import { AGENT } from './constants.mjs'
import { FakeManager, json, row, worldFor } from './world.mjs'
import { wire } from './composer.mjs'

/** Test data, and that build's message (its source, its readable line and its envelope). */
const OUTBOX = Object.freeze({
  id: 'fbtest-outbox-q',
  label: Object.freeze({ approve: 'FBTEST Approve', decline: 'FBTEST Decline' }),
  text: 'No, do not wipe it',
  request: Object.freeze({ sessionId: 'fbtest-s1', requestId: 'apr_' + '4'.repeat(32) }),
  messageId: 'fbtest-outbox-message',
  source: Object.freeze({ kind: 'user' }),
  envelope: 'Fishball question card answer: ',
  queuedAt: 1_700_000_000_000,
  notGiven: 'user-approval-not-given',
  used: 'user-approval-used',
})
const L = OUTBOX.label
const approval = ({ needsNote, only = false }) => ({
  id: OUTBOX.id, question: 'FBTEST-OUTBOX Allow the wipe?', choiceRequired: true, request: OUTBOX.request,
  options: [{ label: L.approve, approve: true, ...(needsNote ? { needsNote: true } : {}) }, ...(only ? [] : [{ label: L.decline }])],
})
/** The idle manager whose Session log already holds `log`: what DSH admitted before the upgrade. */
class RestoredManager extends FakeManager {
  status = AGENT.status.idle
  log = []
  admittedEvents() { return this.log }
}
/**
 * The two forms those builds left: the grouped one names its cards on the reply and in the envelope ({cards: [...]}); the
 * older one-card form names none and its envelope is the card object itself.
 */
const FORMS = Object.freeze({
  grouped: Object.freeze({ reply: (cardId) => ({ cards: [cardId], queuedAt: OUTBOX.queuedAt }), envelope: (card) => ({ cards: [card] }) }),
  'one card': Object.freeze({ reply: () => ({}), envelope: (card) => card }),
})
/** A card whose `answer` an earlier build left in its outbox, `admitted` or not, after the upgrade reconciled it. */
async function reconciled(t, question, answer, form, { admitted = true } = {}) {
  const agent = new RestoredManager()
  let table
  const w = await worldFor(t, { agent, wrapTable: (opened) => (table = opened) })
  const cardId = await w.ask(question)
  const reply = { messageId: OUTBOX.messageId, answers: [answer], ...form.reply(cardId) }
  await table.put(cardId, { ...table.get(cardId), answeredIds: [], outbox: [reply], skippedIds: [], returnedAnswers: [] })
  const text = 'Answered: ' + question.question + ' → ' + [...answer.selected, ...(answer.custom ? [answer.custom] : [])].join(', ')
    + '\n\n' + OUTBOX.envelope + json(form.envelope({ cardId, answers: [answer] }))
  if (admitted) agent.log.push({ type: AGENT.event.admitted, data: { id: OUTBOX.messageId, role: AGENT.userRole, source: OUTBOX.source, content: [{ type: 'text', text }] } })
  const upgrade = async () => { await w.restart(); await w.questions.recover() }
  await upgrade()
  return { w, cardId, upgrade, record: () => table.get(cardId), use: () => w.questions.useApproval({ cardId, questionId: question.id }, OUTBOX.request) }
}

// ============================================================================ reconciled as admitted (DT, ST)
for (const [shape, question, answer, approved] of [
  ['the one option approve + needsNote, typed text', approval({ needsNote: true, only: true }), wire(OUTBOX.id, [L.approve], OUTBOX.text), false],
  ['approve + needsNote beside Decline, typed text', approval({ needsNote: true }), wire(OUTBOX.id, [L.approve], OUTBOX.text), false],
  ['approve, no note', approval({ needsNote: false }), wire(OUTBOX.id, [L.approve]), true],
  ['approve with a note', approval({ needsNote: false }), wire(OUTBOX.id, [L.approve], 'FBTEST only this once'), true],
  ['Decline with a note', approval({ needsNote: false }), wire(OUTBOX.id, [L.decline], OUTBOX.text), false],
  ['Decline with a note beside approve + needsNote', approval({ needsNote: true }), wire(OUTBOX.id, [L.decline], OUTBOX.text), false],
]) {
  for (const [name, form] of Object.entries(FORMS)) {
    row('OUTBOX-ST-01', shape + ', ' + name + ' form', 'G2: ' + shape + ' left in the outbox (' + name + ' form) and admitted before the upgrade → reconciled: the question answered, nothing left in the outbox or given back, ' + (approved ? 'approved once (ok, then ' + OUTBOX.used + ')' : 'NOT approved (' + OUTBOX.notGiven + ', no approvedIds)') + '; the same after another restart', async (t) => {
      const x = await reconciled(t, question, answer, form)
      const after = x.record()
      assert.deepEqual(after.answeredIds, [OUTBOX.id], 'answered: ' + json(after))
      assert.deepEqual([after.outbox ?? [], after.returnedAnswers ?? [], x.w.questions.list()], [[], [], []], 'reconciled, not given back')
      assert.deepEqual(after.approvedIds ?? [], approved ? [OUTBOX.id] : [], 'approvedIds')
      const first = await x.use()
      assert.deepEqual([first.ok, first.code], approved ? [true, undefined] : [false, OUTBOX.notGiven], json(first))
      await x.upgrade()
      const again = await x.use()
      assert.deepEqual([again.ok, again.code], [false, approved ? OUTBOX.used : OUTBOX.notGiven], 'after another restart: ' + json(again))
    })
  }
}

// ============================================================================ never admitted (EP)
for (const needsNote of [true, false]) {
  row('OUTBOX-EP-01', needsNote ? 'approve + needsNote' : 'approve', 'G2: the approving option ' + (needsNote ? 'with' : 'without') + ' needsNote left in the outbox, its message in no log → given back, the question open again, nothing approved', async (t) => {
    const answer = wire(OUTBOX.id, [L.approve], OUTBOX.text)
    const x = await reconciled(t, approval({ needsNote }), answer, FORMS.grouped, { admitted: false })
    const [card] = x.w.questions.list()
    assert.deepEqual(card?.questions.map(({ id }) => id), [OUTBOX.id], 'open again')
    assert.deepEqual(card.returnedAnswers.map(({ returnedAt, ...kept }) => kept), [answer])
    const used = await x.use()
    assert.deepEqual([used.ok, used.code], [false, OUTBOX.notGiven], json(used))
  })
}
