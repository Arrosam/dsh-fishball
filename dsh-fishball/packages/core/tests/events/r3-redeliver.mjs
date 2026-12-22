/**
 * R3-CORE (defect #1, MULTI-1): a batch handed to the Fishball agent whose claiming turn then ends
 * by owner teardown (`turn/end` aborted, cause `disposed`) is handed over again at the next idle,
 * also the events of a target epoch retired meanwhile (updated by RV-C2, the formal review of 2026-12-22: they used to
 * stay in the ledger undelivered): those now say that the DSH's address changed and are information only, while a
 * current one is presented as ever.
 *
 * Technique: state transition handed → claimed → (retire) → teardown → idle, one row per partition
 * of the batch at redelivery. The ordered sequence set names the composite, not the first event;
 * even an unchanged set must be presented from current facts on the next take.
 * Level: unit (unit-fakes.mjs: the real ledger and delivery list,
 * a fake agent). Oracles: the messages handed to the agent (`followup`), the presenter's calls and
 * the ledger record's state.
 */
import assert from 'node:assert/strict'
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
  // The retirement's durable marks land before the turn ends.
  await settle()
  h.agent.endTurn(DSH.disposedCancel)
  h.agent.becomeIdle()
  await settle()
  return { h, events, first, again: h.agent.followups.slice(1), presentedAgain: h.presented.length - presentedBefore }
}

const NOTE = /address[^.]*changed[^.]*\.[^.]*information only/i
/** The batch is handed again whole, once, under the same id; exactly `retired` of its records carry the changed-address note. */
function assertInformed({ h, events, first, again }, retired) {
  assert.equal(again.length, 1, 'the batch was not handed over again once')
  assert.equal(again[0].id, first.id)
  assert.deepEqual(idsOf(again[0]), idsOf(first))
  assert.deepEqual(JSON.stringify(again[0].content).match(new RegExp(NOTE.source, 'gi'))?.length ?? 0, retired.length, 'one note per retired record')
  assert.doesNotMatch(JSON.stringify(first.content), NOTE, 'the first hand-over, before the change, has none')
  for (const name of Object.keys(events)) assert.equal(h.ledger.get(eventKey(events[name].source, events[name].event.eventId)).state, STATE.fishball, name + ' is not taken in yet')
}

const ROWS = [
  {
    part: '1 all retired', names: ['a1', 'a2'], title: 'every record of the batch was retired → the batch is handed again once, each record marked as information only',
    check: (out) => assertInformed(out, ['a1', 'a2']),
  },
  {
    part: '2 mixed, retired first', names: ['a1', 'b1', 'b2'], title: 'the whole batch is handed again; only the retired record is marked',
    check: (out) => assertInformed(out, ['a1']),
  },
  {
    part: '3 mixed, retired last', names: ['b1', 'a1'], title: 'the whole batch is handed again; only the retired record is marked',
    check: (out) => assertInformed(out, ['a1']),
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
