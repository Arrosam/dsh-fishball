/**
 * LEGACY-IMPORT rows (wake-queue card D gate, defect O-02: legacy connector recovery bypassed the
 * shared upgrade window). `delivery.importLegacy(migration)` imports the acceptance ledger's live,
 * eligible work through the queue's import coordinator before `recover` runs.
 *
 * Requirements:
 * - R1: live, eligible = state `fishball` and a live target epoch, as the ledger stands when the
 *   coordinator collects; admitted, discarded, closed, offered, open, committing records and retired
 *   epochs' records are not imported. Order: ledger arrival order, whatever the keys.
 * - R2: imported work shares the coordinator's persisted upgrade window; nothing goes through
 *   `enqueueWake`, and a later `recover` or `publish` never enqueues an imported record (never both).
 * - R3: a failure of the coordinator rejects `importLegacy` with that failure, before `recover`;
 *   nothing stays claimed, so `recover` still reaches the records.
 * - R4: offer dedup is preserved: admitted history and imported offers are held, so an equal or older
 *   revision is a duplicate and a newer one supersedes an imported unhanded one.
 * - R5: a genuinely new record goes the ordinary path (`enqueueWake`, once).
 * - R6: never implicit: without `importLegacy`, `recover` behaves as before; after `close` it imports nothing.
 * - R7: on a later start the recorded import is not collected again, and its records are not re-enqueued.
 *
 * Techniques: EP (each ledger state × live/retired epoch), State Transition (import → recover →
 * publish; failed import → recover; recorded import → restart), Decision Table (held offer × revision
 * older / equal / newer). Level: unit, core's real ledger, delivery and import coordinator
 * (wake-queue/migration.js) over a memory table and an in-memory queue state.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { EVENT_TYPE } from 'fishball-test-helpers/connector-contract/mcp-schema'
import { REASON, STATE } from '../contracts/constants.js'
import { createMigration } from '../src/wake-queue/migration.js'
import { emptyQueueState } from '../src/wake-queue/store.js'
import { SOURCE } from './events/constants.mjs'
import { eventKey, eventsModule, memoryTable, settle } from './events/unit-fakes.mjs'

const ID = Object.freeze({
  eligible: 'LEGACY-IMPORT-EP-01', order: 'LEGACY-IMPORT-ST-01', failure: 'LEGACY-IMPORT-ST-02',
  offers: 'LEGACY-IMPORT-DT-01', ordinary: 'LEGACY-IMPORT-EP-02', implicit: 'LEGACY-IMPORT-ST-03', restart: 'LEGACY-IMPORT-ST-04',
})

/** Fixture data, not product values. */
const FIXTURE = Object.freeze({
  nowMs: 1_000_000, delayMs: 30_000, laterMs: 5_000_000,
  digest: 'fbtest-digest', fault: 'fbtest: injected import failure', request: 'fbtest-request',
  revision: 2,
})

const { createDelivery } = await eventsModule('delivery.js')
const { createLedger } = await eventsModule('ledger.js')

let serial = 0
/** A polled event from `source`; `revision` makes it answerable (an offer of FIXTURE.request). */
function eventOf({ id, source = SOURCE.a, revision } = {}) {
  const eventId = id ?? 'fbtest-legacy-' + ++serial
  const offer = revision === undefined ? {} : { offer: { offerId: FIXTURE.request + '.r' + revision, revision }, payload: { approvalId: FIXTURE.request } }
  return { eventId, type: revision === undefined ? EVENT_TYPE.turnFinished : EVENT_TYPE.permission, payloadDigest: FIXTURE.digest, source, ...offer }
}

/** An in-memory queue for the real coordinator: `update(fn)` over one state, on a fixed clock. */
function memoryQueue({ failWrite = false } = {}) {
  const q = {
    state: emptyQueueState(), nowMs: FIXTURE.nowMs, writes: 0,
    async update(fn) {
      const result = fn(q.state, { nowMs: q.nowMs, delayMs: FIXTURE.delayMs })
      if (result.state !== q.state) {
        if (failWrite) throw new Error(FIXTURE.fault)
        q.writes += 1
        q.state = result.state
      }
      return result.value
    },
  }
  return q
}

/** The real coordinator over `queue`, recording each `collect` result and cleanup call. */
function spyMigration(queue) {
  const real = createMigration({ queue })
  const spy = {
    collected: [], cleanups: 0, calls: 0,
    importSource({ name, collect, cleanup }) {
      spy.calls += 1
      return real.importSource({
        name,
        collect: async () => { const value = await collect(); spy.collected.push(value); return value },
        cleanup: (entry) => { spy.cleanups += 1; return cleanup(entry) },
      })
    },
  }
  return spy
}

/** Core's ledger and delivery over `table`; `retired` epochs answer false to `live`. */
function openSubject({ table = memoryTable(), retired = [] } = {}) {
  const ledger = createLedger(table, Date.now)
  const enqueued = []
  const s = {
    table, ledger, enqueued, failEnqueue: false,
    delivery: createDelivery({
      ledger, logger: undefined, present: () => [],
      live: (source) => !retired.some((epoch) => epoch.endpointEpoch === source.endpointEpoch && epoch.targetId === source.targetId),
      enqueueWake: async (input) => { if (s.failEnqueue) throw new Error(FIXTURE.fault); enqueued.push(input) },
    }),
    /** Writes the record of `event` in `state` and returns its key. */
    async record(event, state = STATE.fishball) {
      const key = eventKey(event.source, event.eventId)
      assert.ok(await ledger.create(key, { eventId: event.eventId, state, attempt: '', event }), 'harness: record ' + key)
      return key
    },
    stateOf: (key) => ledger.get(key)?.state,
    enqueuedKeys: () => enqueued.map((input) => input.key),
  }
  return s
}

const importedKeys = (queue) => queue.state.pending.map((record) => record.key)

caseTest(ID.eligible, 'states', 'only live fishball records are imported; every other state and a retired epoch is left alone', async () => {
  const s = openSubject({ retired: [SOURCE.b] })
  const live = await s.record(eventOf())
  const others = {}
  for (const state of [STATE.admitted, STATE.discarded, STATE.closed, STATE.offered, STATE.open, STATE.committing]) others[state] = await s.record(eventOf(), state)
  const retired = await s.record(eventOf({ source: SOURCE.b }))
  const queue = memoryQueue()
  const migration = spyMigration(queue)
  const entry = await s.delivery.importLegacy(migration)
  assert.deepEqual(importedKeys(queue), [live])
  assert.deepEqual(entry.mapping.map(({ legacyId }) => legacyId), [live])
  assert.deepEqual(entry.quarantined, [])
  for (const [state, key] of Object.entries(others)) assert.equal(s.stateOf(key), state, state + ' record untouched')
  assert.equal(s.stateOf(retired), STATE.fishball, 'a retired epoch\'s record stays as history')
  assert.equal(s.stateOf(live), STATE.fishball, 'the import changes no ledger state')
  assert.deepEqual(s.enqueued, [], 'nothing went through enqueueWake')
})

caseTest(ID.order, 'order', 'arrival order (not key order) under one upgrade window; recover() never re-enqueues an imported record', async () => {
  const s = openSubject()
  // Ids whose keys sort opposite to their arrival, across two targets.
  const keys = [await s.record(eventOf({ id: 'fbtest-z' })), await s.record(eventOf({ id: 'fbtest-m', source: SOURCE.b })), await s.record(eventOf({ id: 'fbtest-a' }))]
  assert.notDeepEqual([...keys].sort(), keys, 'harness: keys must not already be sorted')
  const queue = memoryQueue()
  const entry = await s.delivery.importLegacy(spyMigration(queue))
  assert.deepEqual(importedKeys(queue), keys)
  assert.deepEqual(entry.mapping.map(({ legacyId }) => legacyId), keys)
  const window = queue.state.migration.window
  assert.deepEqual(window, { atMs: FIXTURE.nowMs, dueAtMs: FIXTURE.nowMs + FIXTURE.delayMs })
  for (const record of queue.state.pending) {
    assert.equal(record.timeMs, window.atMs)
    assert.equal(record.dueAtMs, window.dueAtMs)
  }
  await s.delivery.recover()
  assert.deepEqual(s.enqueued, [], 'recover() skipped every imported record')
  for (const key of keys) assert.equal(s.delivery.eligible({ key }), true, 'an imported record is an eligible queue item')
})

caseTest(ID.failure, 'coordinator', 'a coordinator failure rejects importLegacy before recover(); recover() then still queues the records', async () => {
  const s = openSubject()
  const keys = [await s.record(eventOf()), await s.record(eventOf())]
  const queue = memoryQueue({ failWrite: true })
  await assert.rejects(s.delivery.importLegacy(spyMigration(queue)), { message: FIXTURE.fault })
  assert.deepEqual(s.enqueued, [], 'nothing enqueued by a failed import')
  assert.equal(queue.writes, 0)
  await s.delivery.recover()
  assert.deepEqual(s.enqueuedKeys(), keys, 'the failed import left no claim behind')
})

caseTest(ID.failure, 'rejecting port', 'an importSource that rejects is rethrown as is; a retry imports', async () => {
  const s = openSubject()
  const key = await s.record(eventOf())
  const failure = new Error(FIXTURE.fault)
  await assert.rejects(s.delivery.importLegacy({ importSource: async ({ collect }) => { await collect(); throw failure } }), (error) => error === failure)
  const queue = memoryQueue()
  await s.delivery.importLegacy(spyMigration(queue))
  assert.deepEqual(importedKeys(queue), [key])
})

caseTest(ID.offers, 'equal or older', 'admitted history and imported offers stay held: equal and older revisions are duplicates', async () => {
  const s = openSubject()
  const admitted = await s.record(eventOf({ revision: FIXTURE.revision, source: SOURCE.b }), STATE.admitted)
  const imported = await s.record(eventOf({ revision: FIXTURE.revision }))
  await s.delivery.importLegacy(spyMigration(memoryQueue()))
  for (const [source, revision] of [[SOURCE.b, FIXTURE.revision], [SOURCE.a, FIXTURE.revision], [SOURCE.a, FIXTURE.revision - 1]]) {
    const late = await s.record(eventOf({ revision, source }))
    await s.delivery.publish(s.ledger.get(late))
    await settle()
    assert.equal(s.stateOf(late), STATE.discarded)
    assert.equal(s.ledger.get(late).reason, REASON.duplicateOffer)
  }
  assert.deepEqual(s.enqueued, [])
  assert.equal(s.stateOf(admitted), STATE.admitted)
  assert.equal(s.stateOf(imported), STATE.fishball)
})

caseTest(ID.offers, 'newer', 'a newer revision is enqueued and supersedes the imported unhanded one', async () => {
  const s = openSubject()
  const imported = await s.record(eventOf({ revision: FIXTURE.revision }))
  await s.delivery.importLegacy(spyMigration(memoryQueue()))
  const newer = await s.record(eventOf({ revision: FIXTURE.revision + 1 }))
  await s.delivery.publish(s.ledger.get(newer))
  await settle()
  assert.deepEqual(s.enqueuedKeys(), [newer])
  assert.equal(s.delivery.eligible({ key: imported }), false)
  assert.equal(s.stateOf(imported), STATE.discarded)
  assert.equal(s.ledger.get(imported).reason, REASON.supersededOffer)
})

caseTest(ID.ordinary, 'new record', 'a record accepted after the import goes the ordinary enqueue path once', async () => {
  const s = openSubject()
  await s.record(eventOf())
  const queue = memoryQueue()
  await s.delivery.importLegacy(spyMigration(queue))
  const fresh = await s.record(eventOf())
  await s.delivery.publish(s.ledger.get(fresh))
  await s.delivery.publish(s.ledger.get(fresh))
  await s.delivery.recover()
  assert.deepEqual(s.enqueuedKeys(), [fresh])
  assert.equal(s.enqueued[0].key, fresh)
  assert.equal(s.enqueued[0].wake, true)
  assert.equal(s.enqueued[0].payloadRef.key, fresh)
  assert.ok(!importedKeys(queue).includes(fresh), 'the new record is not in the import')
})

caseTest(ID.implicit, 'default', 'without importLegacy, recover() enqueues every live fishball record in arrival order as before', async () => {
  const s = openSubject({ retired: [SOURCE.b] })
  const keys = [await s.record(eventOf({ id: 'fbtest-z' })), await s.record(eventOf({ id: 'fbtest-a' }))]
  await s.record(eventOf({ source: SOURCE.b }))
  await s.delivery.recover()
  assert.deepEqual(s.enqueuedKeys(), keys)
})

caseTest(ID.implicit, 'closed', 'after close() importLegacy imports nothing and never calls the coordinator', async () => {
  const s = openSubject()
  await s.record(eventOf())
  const migration = spyMigration(memoryQueue())
  s.delivery.close()
  assert.equal(await s.delivery.importLegacy(migration), undefined)
  assert.equal(migration.calls, 0)
})

caseTest(ID.restart, 'recorded', 'a later start reuses the recorded import: no second collect, imported records not re-enqueued, later ones recovered', async () => {
  const first = openSubject()
  const legacy = await first.record(eventOf())
  const queue = memoryQueue()
  await first.delivery.importLegacy(spyMigration(queue))
  // Accepted after the import; its enqueue fails, so it stays fishball for the next start.
  first.failEnqueue = true
  const later = await first.record(eventOf())
  await first.delivery.publish(first.ledger.get(later))
  first.delivery.close()

  const second = openSubject({ table: first.table })
  queue.nowMs = FIXTURE.laterMs
  const migration = spyMigration(queue)
  const entry = await second.delivery.importLegacy(migration)
  assert.equal(migration.collected.length, 0, 'a recorded source is not collected again')
  assert.equal(migration.cleanups, 1, 'its cleanup runs again')
  assert.deepEqual(entry.mapping.map(({ legacyId }) => legacyId), [legacy])
  assert.equal(entry.atMs, FIXTURE.nowMs, 'the first import\'s record')
  await second.delivery.recover()
  assert.deepEqual(second.enqueuedKeys(), [later])
})
