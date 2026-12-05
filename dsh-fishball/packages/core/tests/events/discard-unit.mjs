/**
 * EVT-ST-02 row 12a (the user's decision 2026-11-14 1) at unit level: an event handed to the Fishball
 * agent whose claiming turn ends before admitting it, by the user's Stop, an error or its parent's
 * stop, is Discarded: its ledger record moves to `discarded` and it is never handed over again,
 * while a later event still is. One system row (the Stop, cases.mjs) keeps the real DSH turn and the
 * ack; this table holds every turn end, as dsh-session writes it (constants.mjs CLAIM_END_REASON).
 *
 * Level: unit (unit-fakes.mjs: core's real ledger and delivery list, a fake agent that plays DSH's
 * claim, `turn/end` and idle). Oracles: the ledger record's state and the messages handed over.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { STATE } from '../../contracts/constants.js'
import { CLAIM_END_REASON, EVENT_TYPE, SOURCE, WAIT, WAKE_CONTRACT } from './constants.mjs'
import { makeEvent } from './world.mjs'
import { eventKey, openDelivery, settle } from './unit-fakes.mjs'

const ID = 'EVT-ST-02'
const DECISION = 'decision 2026-11-14 1'
const EVENTS = Object.freeze({ claimed: 1, later: 2 })
const ids = (message) => message.source.events.map((ref) => ref.eventId)

const DISCARDED = Object.freeze([
  ['stop', 'the user\'s Stop (S2-Q3 A, unchanged)'],
  ['error', 'the turn ends in an error'],
  ['parent', 'stopped by its parent (aborted, cause parent)'],
])

export function registerDiscardUnitCases() {
  for (const [how, title] of DISCARDED) {
    caseTest(ID, `12a (${DECISION}, ${how})`, `AcceptedBy(Fishball), handed over and claimed, not admitted → ${title} → Discarded: ledger discarded, never handed over again; a later event still is`, { timeout: WAIT.testMs }, async () => {
      const h = await openDelivery({ batching: WAKE_CONTRACT.immediate })
      const event = makeEvent(EVENT_TYPE.permission, EVENTS.claimed)
      h.delivery.add(await h.record(event, SOURCE.a))
      await settle()
      assert.equal(h.agent.followups.length, 1, 'harness: the event was not handed to the idle agent')
      h.agent.claim(h.agent.followups[0])
      h.agent.endTurnWith(CLAIM_END_REASON[how])
      h.agent.becomeIdle()
      await settle()
      assert.equal(h.ledger.get(eventKey(SOURCE.a, event.eventId)).state, STATE.discarded, 'the claimed event\'s ledger state')
      const later = makeEvent(EVENT_TYPE.message, EVENTS.later)
      h.delivery.add(await h.record(later, SOURCE.a))
      await settle()
      assert.deepEqual(h.agent.followups.slice(1).map(ids), [[later.eventId]], 'after the discard only the later event is handed over')
    })
  }
}
