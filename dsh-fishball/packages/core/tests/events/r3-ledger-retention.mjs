/**
 * R3-CORE (defect #3): ledger retention. `prune(live)` deletes a finished record (`finishedAt` set)
 * that is acked, or whose target epoch `live` says is retired, once `finishedAt` is older than
 * now − LEDGER.finishedRetentionMs; a prune before the earliest finished record could have expired
 * reads nothing (intake prunes at every event).
 *
 * Technique: state transition, one row per path through the retention clock, each a list of steps
 * on a fake clock; boundary values at the cutoff (finishedAt === cutoff is kept, 1 ms older goes).
 * Level: unit: core's real ledger over a Map-backed KvTable (unit-fakes.mjs), and for the retire
 * row core's real interception and delivery list composed over it. Oracles: the table's keys and
 * whether a prune read the table (its `entries()` calls).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { LEDGER, STATE } from '../../contracts/constants.js'
import { EVENT_TYPE, SOURCE, WAIT } from './constants.mjs'
import { eventKey, eventsModule, memoryTable } from './unit-fakes.mjs'

const ID = 'R3-CORE-LEDGER-RETENTION-ST-01'
const R = LEDGER.finishedRetentionMs
/** The rows' start time (any epoch milliseconds well past the retention period). */
const T0 = Date.UTC(2026, 0, 1)
const epochOf = (source) => JSON.stringify([source.targetId, source.endpointEpoch])

/** A stored record `name` of `source` (fields as the ledger stores them). */
function stored(name, { source = SOURCE.a, state = STATE.admitted, acked = true, finishedAt } = {}) {
  return {
    key: eventKey(source, name), eventId: name, state, acked, attempt: '', sequence: 1,
    event: { eventId: name, type: EVENT_TYPE.message, source, payloadDigest: 'fbtest-digest' },
    ...(finishedAt === undefined ? {} : { finishedAt }),
  }
}

/**
 * Plays `steps` over core's ledger on `records`. Each prune step names its time, and expects
 * whether it read the table (`read`, when given) and the record names left (`left`, when given).
 */
async function play(records, steps) {
  const [{ createLedger }, { createDelivery }, { createInterception }, { createRegistry }] = await Promise.all(
    ['ledger.js', 'delivery.js', 'interception.js', 'registry.js'].map(eventsModule))
  const table = memoryTable(records)
  const clock = { at: T0 }
  const ledger = createLedger(table, () => clock.at)
  const retired = new Set()
  const live = (source) => !retired.has(epochOf(source))
  const unreachable = async () => { throw new Error('fbtest: no Fishball in this row') }
  const delivery = createDelivery({ ledger, fishball: { activate: unreachable, present: () => [] }, live })
  const interception = createInterception({ ledger, registry: createRegistry({}), delivery, link: { live, ack: unreachable }, logger: undefined })
  const names = () => table.keys().map((key) => table.get(key).eventId).sort()
  for (const [index, step] of steps.entries()) {
    const at = `step ${index + 1} (${step.do})`
    if (step.at !== undefined) clock.at = step.at
    if (step.do === 'prune' || step.do === 'prune fails') {
      const before = table.reads
      if (step.do === 'prune fails') {
        table.failDeletes(1)
        await assert.rejects(ledger.prune(live), `${at}: the failed delete was not reported`)
      } else await ledger.prune(live)
      if (step.read !== undefined) assert.equal(table.reads > before, step.read, `${at}: the prune ${step.read ? 'did not read' : 'read'} the table`)
    } else if (step.do === 'ack') {
      assert.equal(await ledger.move(eventKey(step.source ?? SOURCE.a, step.name), () => true, () => ({ acked: true })), true, `${at}: harness: the ack move lost`)
    } else if (step.do === 'ack while pruning') {
      // The prune runs while the ack's write is in flight: it cannot see the ack yet.
      const acking = ledger.move(eventKey(SOURCE.a, step.name), () => true, () => ({ acked: true }))
      await ledger.prune(live)
      assert.equal(await acking, true, `${at}: harness: the ack move lost`)
    } else if (step.do === 'finish') {
      assert.equal(await ledger.move(eventKey(SOURCE.a, step.name), (current) => current.state === STATE.fishball, () => ({ state: STATE.admitted })), true, `${at}: harness: the finish move lost`)
    } else if (step.do === 'retire') {
      retired.add(epochOf(step.source))
      interception.retire((source) => !live(source))
    } else throw new Error('fbtest: unknown step ' + step.do)
    if (step.left !== undefined) assert.deepEqual(names(), [...step.left].sort(), `${at}: records left`)
  }
}

const ROWS = [
  {
    part: '1 start sweeps, then waits', title: 'the first prune after start sweeps; a prune before the next expiry reads nothing; the expiry sweeps',
    records: [stored('expired', { finishedAt: T0 - R - 1 }), stored('fresh', { finishedAt: T0 })],
    steps: [
      { do: 'prune', at: T0, read: true, left: ['fresh'] },
      { do: 'prune', at: T0 + 1, read: false, left: ['fresh'] },
      { do: 'prune', at: T0 + R - 1, read: false, left: ['fresh'] },
      { do: 'prune', at: T0 + R + 1, read: true, left: [] },
    ],
  },
  {
    part: '2 cutoff boundary', title: 'finishedAt === now − retention is kept; 1 ms older is deleted',
    records: [stored('at-cutoff', { finishedAt: T0 - R }), stored('older', { finishedAt: T0 - R - 1 })],
    steps: [
      { do: 'prune', at: T0, left: ['at-cutoff'] },
      { do: 'prune', at: T0 + 1, left: [] },
    ],
  },
  {
    part: '3 finished later', title: 'a record finished after start: no read until its expiry; at the cutoff it is kept, 1 ms later deleted',
    records: [stored('later', { state: STATE.fishball })],
    steps: [
      { do: 'prune', at: T0, read: true, left: ['later'] },
      { do: 'finish', name: 'later', at: T0 + 1 },
      { do: 'prune', at: T0 + 1 + R - 1, read: false, left: ['later'] },
      { do: 'prune', at: T0 + 1 + R, left: ['later'] },
      { do: 'prune', at: T0 + 1 + R + 1, left: [] },
    ],
  },
  {
    part: '4 acked after expiry', title: 'an unacked expired record is kept and not read again; acked later (ledger.move), the next prune deletes it',
    records: [stored('unacked', { acked: false, finishedAt: T0 - R - 1 })],
    steps: [
      { do: 'prune', at: T0, read: true, left: ['unacked'] },
      { do: 'prune', at: T0 + 1, read: false, left: ['unacked'] },
      { do: 'ack', name: 'unacked', at: T0 + 2 },
      { do: 'prune', at: T0 + 2, read: true, left: [] },
    ],
  },
  {
    part: '5 retired epoch', title: 'after the interception retires an epoch, its expired unacked record is deleted by the next prune; the live one stays',
    records: [stored('retired', { acked: false, finishedAt: T0 - R - 1 }), stored('current', { source: SOURCE.b, acked: false, finishedAt: T0 - R - 1 })],
    steps: [
      { do: 'prune', at: T0, read: true, left: ['retired', 'current'] },
      { do: 'prune', at: T0 + 1, read: false, left: ['retired', 'current'] },
      { do: 'retire', source: SOURCE.a, at: T0 + 2 },
      { do: 'prune', at: T0 + 2, read: true, left: ['current'] },
    ],
  },
  {
    part: '7 ack in flight', title: 'a prune during an expired record\'s ack write keeps it; the next prune deletes it',
    records: [stored('unacked', { acked: false, finishedAt: T0 - R - 1 })],
    steps: [
      { do: 'prune', at: T0, read: true, left: ['unacked'] },
      { do: 'ack while pruning', name: 'unacked', at: T0 + 1, left: ['unacked'] },
      { do: 'prune', at: T0 + 1, read: true, left: [] },
    ],
  },
  {
    part: '6 failed delete', title: 'a prune whose delete fails makes the next prune sweep again; then it waits',
    records: [stored('expired', { finishedAt: T0 - R - 1 })],
    steps: [
      { do: 'prune fails', at: T0, read: true, left: ['expired'] },
      { do: 'prune', at: T0, read: true, left: [] },
      { do: 'prune', at: T0 + 1, read: false, left: [] },
    ],
  },
]

export function registerR3LedgerRetentionCases() {
  for (const row of ROWS) caseTest(ID, row.part, row.title, { timeout: WAIT.testMs }, () => play(row.records, row.steps))
}
