/**
 * R3-CORE (defect #1, MULTI-1): a batch handed to the Fishball agent whose claiming turn then ends
 * by owner teardown (`turn/end` aborted, cause `disposed`) is handed over again at the next idle,
 * but a target epoch retired meanwhile is never handed to the model again: its record stays in the
 * ledger in state `fishball`, undelivered.
 *
 * Technique: state transition handed → claimed → (retire) → teardown → idle, one row per partition
 * of the batch at redelivery. The ordered sequence set names the composite, not the first event;
 * even an unchanged set must be presented from current facts on the next take.
 * Level: unit (unit-fakes.mjs: the real ledger and delivery list,
 * a fake agent). Oracles: the messages handed to the agent (`followup`), the presenter's calls and
 * the ledger record's state.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { caseTest } from 'fishball-test-helpers/cases'
import { STATE, WAKE } from '../../contracts/constants.js'
import { DSH, EVENT_TYPE, SOURCE, WAIT } from './constants.mjs'
import { makeEvent } from './world.mjs'
import { eventKey, eventIdsOf as idsOf, openDelivery, settle } from './unit-fakes.mjs'

const ID = 'R3-CORE-EVT-REDELIVER-ST-01'
// A quiet window (fired by the row) so one batch carries several events.
const BATCHING = Object.freeze({ ...WAKE.defaults, quietWindowSeconds: 1 })
/** Fixture events: A is the target epoch the row retires, B stays current. */
const EVENTS = Object.freeze({ a1: [301, SOURCE.a], a2: [302, SOURCE.a], b1: [311, SOURCE.b], b2: [312, SOURCE.b] })

const carries = (message, event) => JSON.stringify(message.content).includes(event.eventId)

/** Hands one batch of `names`, retires epoch A while its turn runs, ends that turn by owner teardown, then idles. */
async function redeliveryOf(names) {
  const h = await openDelivery({ batching: BATCHING })
  const events = Object.fromEntries(names.map((name) => [name, { event: makeEvent(EVENT_TYPE.message, EVENTS[name][0]), source: EVENTS[name][1] }]))
  const records = []
  for (const name of names) records.push(await h.record(events[name].event, events[name].source))
  for (const record of records) await h.delivery.publish(record)
  h.timers.fire()
  await settle()
  assert.equal(h.agent.followups.length, 1, 'harness: the batch was not handed to the idle agent')
  const first = h.agent.followups[0]
  const presentedBefore = h.presented.length
  h.agent.claim(first)
  h.retire(SOURCE.a)
  h.agent.endTurn(DSH.disposedCancel)
  h.agent.becomeIdle()
  await settle()
  return { h, events, first, again: h.agent.followups.slice(1), presentedAgain: h.presented.length - presentedBefore }
}

/** The retired record is history: still `fishball`, never delivered. */
function assertHistory(h, events, names) {
  for (const name of names) assert.equal(h.ledger.get(eventKey(events[name].source, events[name].event.eventId)).state, STATE.fishball, name + ' left state fishball')
}

const IDENTITY = Object.freeze({ prefix: 'fbw_', digest: 'sha256', encoding: 'hex', chars: 24, separator: ',' })
const expectedId = (...seqs) => IDENTITY.prefix + createHash(IDENTITY.digest).update(seqs.join(IDENTITY.separator)).digest(IDENTITY.encoding).slice(0, IDENTITY.chars)
const ROWS = [
  {
    part: '1 all retired', names: ['a1', 'a2'], title: 'every record of the batch was retired → nothing is handed over again; the records stay fishball',
    check: ({ h, events, again }) => {
      assert.deepEqual(again.map(idsOf), [], 'a retired epoch\'s events were handed to the model again')
      assertHistory(h, events, ['a1', 'a2'])
    },
  },
  {
    part: '2 mixed, retired first', names: ['a1', 'b1', 'b2'], title: 'only the current events are handed again, in a rebuilt message under the surviving sequences’ id',
    check: ({ h, events, again }) => {
      assert.equal(again.length, 1, 'the current events were not handed over again once')
      assert.equal(again[0].id, expectedId(2, 3))
      assert.deepEqual(idsOf(again[0]), [events.b1.event.eventId, events.b2.event.eventId])
      assert.equal(carries(again[0], events.a1.event), false, 'the retired event is in the content')
      assert.ok(carries(again[0], events.b1.event) && carries(again[0], events.b2.event), 'a current event is missing from the content')
      assertHistory(h, events, ['a1'])
    },
  },
  {
    part: '3 mixed, retired last', names: ['b1', 'a1'], title: 'the message uses the surviving sequence’s id but carries only the current event',
    check: ({ h, events, again }) => {
      assert.equal(again.length, 1, 'the current event was not handed over again once')
      assert.equal(again[0].id, expectedId(1))
      assert.deepEqual(idsOf(again[0]), [events.b1.event.eventId])
      assert.equal(carries(again[0], events.a1.event), false, 'the retired event is in the content')
      assertHistory(h, events, ['a1'])
    },
  },
  {
    part: '4 none retired', names: ['b1', 'b2'], title: 'a batch with no retired record is handed again with the same id and content, freshly presented',
    check: ({ first, again, presentedAgain }) => {
      assert.equal(again.length, 1, 'the batch was not handed over again once')
      assert.deepEqual(again[0], first)
      assert.equal(presentedAgain, idsOf(first).length, 'each survivor is presented once on the new take')
    },
  },
]

export function registerR3RedeliverCases() {
  for (const row of ROWS) caseTest(ID, row.part, row.title, { timeout: WAIT.testMs }, async () => row.check(await redeliveryOf(row.names)))
}
