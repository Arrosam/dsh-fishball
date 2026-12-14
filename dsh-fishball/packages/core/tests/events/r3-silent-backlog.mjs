/**
 * R3-CORE (defect #2, WAKE): silent events are uncapped and never wake Fishball by themselves; they
 * ride along, as lines of the silent summary, with the next wake batch. A backlog far past the
 * engine's call-argument limit (150 000 silent events) must still ride along whole.
 *
 * Technique: boundary value (a backlog of 150 000, past the ~120 000 arguments a spread call takes)
 * over the state transition sealed (agent busy) → silent events arrive → idle. Level: unit
 * (unit-fakes.mjs: the real ledger and delivery list, a fake agent). Oracles: the one message handed
 * at idle (its `source.events` in arrival order, its content) and `unhandledRejection`.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { WAKE } from '../../contracts/constants.js'
import { EVENT_TYPE, SOURCE } from './constants.mjs'
import { makeEvent } from './world.mjs'
import { eventIdsOf, openDelivery, settle } from './unit-fakes.mjs'

const ID = 'R3-CORE-EVT-SILENT-BVA-01'
const BACKLOG = 150_000
const FIRST_SILENT = 1_000_000
// 0 s window: a wake event is sealed as its own batch at once. `state` events are silent.
const BATCHING = Object.freeze({ ...WAKE.defaults, quietWindowSeconds: 0, classes: { ...WAKE.defaults.classes, [EVENT_TYPE.message]: WAKE.class.wake, [EVENT_TYPE.state]: WAKE.class.silent } })
// The old run builds 150 000 records too; a generous bound, far below the suite's own.
const TIMEOUT_MS = 60_000

export function registerR3SilentBacklogCases() {
  caseTest(ID, '1 backlog 150000', `a wake batch sealed while the agent is busy, then ${BACKLOG} silent events → at idle one message carries the wake event and every silent event in arrival order; no unhandled rejection`, { timeout: TIMEOUT_MS }, async (t) => {
    const rejections = []
    const onRejection = (error) => rejections.push(error)
    process.on('unhandledRejection', onRejection)
    t.after(() => process.off('unhandledRejection', onRejection))
    const h = await openDelivery({ batching: BATCHING })
    h.agent.busy = true
    const wake = await h.record(makeEvent(EVENT_TYPE.message, 1), SOURCE.a)
    const silent = []
    for (let i = 0; i < BACKLOG; i += 1) silent.push(await h.record(makeEvent(EVENT_TYPE.state, FIRST_SILENT + i), SOURCE.a))
    // The wake event's batch is sealed on arrival (0 s window); the silent events arrive right
    // after it, in the same tick, while the agent is still busy.
    await h.delivery.publish(wake)
    // Import the existing backlog together, not as 150,000 full store rewrites.
    await h.delivery.importLegacy(h.driver.migration)
    await settle()
    assert.equal(h.agent.followups.length, 0, 'harness: handed over while the agent was busy')
    h.agent.becomeIdle()
    await settle()
    assert.deepEqual(rejections.map(String), [], 'an unhandled rejection')
    assert.equal(h.agent.followups.length, 1, 'not exactly one message was handed over at idle')
    const [message] = h.agent.followups
    const expected = [wake.eventId, ...silent.map((record) => record.eventId)]
    const carried = eventIdsOf(message)
    assert.equal(carried.length, expected.length, 'not every event rode along')
    assert.deepEqual(carried, expected, 'the events are not in arrival order')
    const text = JSON.stringify(message.content)
    assert.ok(text.includes(silent[0].eventId) && text.includes(silent.at(-1).eventId), 'the silent summary does not list the backlog')
  })
}
