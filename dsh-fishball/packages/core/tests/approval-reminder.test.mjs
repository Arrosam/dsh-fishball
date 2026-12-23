/**
 * SPEC B13, black box over the pending-request reminder (./manager/pending-world.mjs): an open approval card counts as "already asked"
 * for its request; one whose request is `unavailable` does not. Technique: DT (card x unavailable).
 */
import assert from 'node:assert/strict'
import { CARD, OPTIONS } from './asks/approval-port.mjs'
import { ASSESSED } from './support/live-requests.mjs'
import { FIX, blockOf, parse } from './manager/pending-notice.mjs'
import { A, R, onePlan, pendRow as row, request, watched } from './manager/pending-world.mjs'

const approvalCard = (live, unavailable) => ({
  kind: 'question', handle: FIX.cardId, cardId: FIX.cardId, sessionId: R.managerSession, askedAt: FIX.now, state: 'open',
  questions: [{ id: CARD.questionId, question: 'FBTEST allow?', choiceRequired: true, options: OPTIONS, request: { sessionId: FIX.sessionId, requestId: live.approvalId } }],
  approval: { targetId: A.targetId, endpointEpoch: A.endpointEpoch, target: A.name, sessionId: FIX.sessionId, title: FIX.title, requestId: live.approvalId, offerId: live.offerId, toolName: 'bash', at: live.at, reason: 'x', assessment: ASSESSED.high, ...(unavailable ? { unavailable } : {}) },
})
/** The reminders of one work turn with `card` open for the first of two live permissions. */
async function remindedOf(unavailable) {
  const [asked, other] = [request('permission'), request('permission')]
  const w = await watched([A], onePlan([asked, other], FIX.title), { cards: true })
  w.cards.push(approvalCard(asked, unavailable))
  w.turn(['user'])
  await w.settle(1)
  assert.equal(w.notified.length, 1)
  const notice = parse(w.notified[0].summary)
  assert.ok(blockOf(notice, other), 'harness: the request without a card is reminded')
  return { listed: blockOf(notice, asked) !== undefined, already: notice.already?.includes(asked.approvalId) === true }
}
row('AC-REMIND-DT', 'open', 'B13: an open approval card → its request is only named as already asked', async () => {
  assert.deepEqual(await remindedOf(undefined), { listed: false, already: true })
})
for (const reason of Object.values(CARD.gone)) row('AC-REMIND-DT', reason, 'B13: the card is ' + reason + ' → the live request is reminded again, not called already asked', async () => {
  assert.deepEqual(await remindedOf(reason), { listed: true, already: false })
})
