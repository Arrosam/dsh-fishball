/**
 * WAKE-BATCH unit rows: the batching rules of core's delivery list (the design relayed 2026-11-21,
 * items 1–4: each type's class, the quiet window, the max batch, settings read live), over
 * unit-fakes.mjs (core's real ledger and delivery list, a fake agent) on the fake clock (world.mjs
 * fakeClock). Every per-value row of WAKE-EVT-EP-01, -EP-02, -DT-01, -BVA-01 (window 0) and -BVA-02
 * lives here; batch.mjs keeps one system row per rule over a real Fishball DSH.
 *
 * Oracle: the messages core hands the agent (`followup`): one hand-over is one wake; an event is in
 * it when its eventId is in the message's `source.events`; the batch-limit notice is in its content.
 *
 * WAKE-EVT-EP-03 (the wake prompt optimization, the lead 2026-12-08, decision D1(a)): each reference in
 * a batch message's `source.events` carries its event's offer id as `offerId` when the event has an
 * offer (the answerable types), and no `offerId` otherwise; the reminder uses it to leave out a request
 * whose offer the ended turn already carried.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { ANSWERABLE_TYPES } from 'fishball-test-helpers/connector-contract/mcp-schema'
import { EVENT_TYPE, SOURCE, WAIT, WAKE_CONTRACT, WAKE_REQUIRED as R, wakeMs } from './constants.mjs'
import { contributedType, fakeClock, makeEvent } from './world.mjs'
import { openDelivery, settle } from './unit-fakes.mjs'

const ID = Object.freeze({ wakeTypes: 'WAKE-EVT-EP-01', silentTypes: 'WAKE-EVT-EP-02', offerRefs: 'WAKE-EVT-EP-03', live: 'WAKE-EVT-DT-01', windowBva: 'WAKE-EVT-BVA-01', maxBatch: 'WAKE-EVT-BVA-02' })
/** D1(a): the reference member naming the event's offer. */
const OFFER_REF = 'offerId'
const WINDOW_MS = wakeMs(R.quietWindowSeconds)
/** Fixture times and settings (seconds, counts) the rows name in their titles. */
const AT = Object.freeze({ silentSeconds: 6, liveWindowSeconds: 3, liveMaxBatch: 2, quietWindows: 3 })
const json = (v) => JSON.stringify(v)
const row = (id, part, title, fn) => caseTest(id, part, title, { timeout: WAIT.testMs }, fn)
const ids = (message) => message.source.events.map((ref) => ref.eventId)
/** The batch-limit notice naming `n` is in the message (TEXT.batchLimit). */
const warns = (message, n) => json(message.content).includes(json(WAKE_CONTRACT.batchLimit(n)).slice(1, -1))
/** `count` events of `type`, for one poll. */
const many = (count, type = EVENT_TYPE.message) => Array.from({ length: count }, () => type)

/** Core's delivery list reading `config` live on a fake clock; events are added one poll at a time. */
async function batcher(config = WAKE_CONTRACT.config()) {
  const clock = fakeClock()
  const h = await openDelivery({ batching: config, timers: clock.timers })
  const followups = h.agent.followups
  let n = 0
  return {
    config, clock,
    /** One poll: an event of each type, recorded for Fishball and added in order; resolves their records. */
    async add(...types) {
      const records = []
      for (const type of types) records.push(await h.record(makeEvent(type, ++n), SOURCE.a))
      for (const record of records) h.delivery.add(record)
      await settle()
      return records
    },
    async advance(ms) { clock.advance(ms); await settle() },
    /** No hand-over beyond the first `before`. */
    none(before, why) { assert.equal(followups.length, before, why + ': ' + json(followups.slice(before).map(ids))) },
    /** Exactly one hand-over beyond `before`, carrying every record of `present` and none of `absent`. */
    one(before, present, absent = []) {
      const fresh = followups.slice(before)
      assert.equal(fresh.length, 1, 'hand-overs: ' + json(fresh.map(ids)))
      for (const r of present) assert.ok(ids(fresh[0]).includes(r.eventId), r.event.type + ' ' + r.eventId + ' is not in the hand-over')
      for (const r of absent) assert.equal(ids(fresh[0]).includes(r.eventId), false, r.event.type + ' ' + r.eventId + ' is in the hand-over')
      return fresh[0]
    },
  }
}

/** A changed live setting (DT-01): `change(config)` while running, then `check(b)`. */
const LIVE = Object.freeze([
  ['wake → silent', 'message reclassified silent while running: a message alone no longer wakes; the next wake event (notice) carries both', async (b) => {
    b.config.classes = { ...b.config.classes, [EVENT_TYPE.message]: WAKE_CONTRACT.value.class.silent }
    const [message] = await b.add(EVENT_TYPE.message)
    await b.advance(WINDOW_MS * AT.quietWindows)
    b.none(0, 'a message reclassified silent woke Fishball')
    const [notice] = await b.add(EVENT_TYPE.notice)
    await b.advance(WINDOW_MS)
    b.one(0, [notice, message])
  }],
  ['silent → wake', 'state reclassified wake while running: a state event alone is handed over after the window', async (b) => {
    b.config.classes = { ...b.config.classes, [EVENT_TYPE.state]: WAKE_CONTRACT.value.class.wake }
    const [state] = await b.add(EVENT_TYPE.state)
    await b.advance(WINDOW_MS)
    b.one(0, [state])
  }],
  ['window', `the quiet window changed ${R.quietWindowSeconds} s → ${AT.liveWindowSeconds} s while running applies to the next event: handed over at ${AT.liveWindowSeconds} s, not 1 ms before`, async (b) => {
    b.config.quietWindowSeconds = AT.liveWindowSeconds
    const [event] = await b.add(EVENT_TYPE.message)
    await b.advance(wakeMs(AT.liveWindowSeconds) - 1)
    b.none(0, 'handed over before the new window passed')
    await b.advance(1)
    b.one(0, [event])
  }],
  ['max batch', `the max batch changed ${R.maxBatch} → ${AT.liveMaxBatch} while running: the ${AT.liveMaxBatch}nd wake event flushes at once with the warning naming ${AT.liveMaxBatch}`, async (b) => {
    b.config.maxBatch = AT.liveMaxBatch
    const events = await b.add(EVENT_TYPE.message, EVENT_TYPE.notice)
    assert.ok(warns(b.one(0, events), AT.liveMaxBatch), 'no batch-limit warning naming ' + AT.liveMaxBatch)
  }],
])

/** BVA on the max batch (item 3): `count` wake events in one poll, at or around the limit. */
const MAX_BATCH = Object.freeze([
  ['19', `${R.maxBatch - 1} wake events in one poll: no flush before the window; then one hand-over with all of them and no warning`, async (b) => {
    const events = await b.add(...many(R.maxBatch - 1))
    b.none(0, 'flushed below the limit before the window')
    await b.advance(WINDOW_MS)
    assert.equal(warns(b.one(0, events), R.maxBatch), false, 'a batch-limit warning below the limit')
  }],
  ['20', `${R.maxBatch} wake events in one poll (the limit): flushed at once in one hand-over with the warning naming ${R.maxBatch}`, async (b) => {
    const events = await b.add(...many(R.maxBatch))
    assert.ok(warns(b.one(0, events), R.maxBatch), 'no batch-limit warning on the full batch')
  }],
  ['21', `${R.maxBatch + 1} wake events: the first ${R.maxBatch} flushed at once with the warning; the last starts a new buffer, handed over alone after the window, with no warning`, async (b) => {
    const events = await b.add(...many(R.maxBatch + 1))
    const [last, full] = [events.at(-1), events.slice(0, -1)]
    assert.ok(warns(b.one(0, full, [last]), R.maxBatch), 'no batch-limit warning on the full batch')
    await b.advance(WINDOW_MS)
    assert.equal(warns(b.one(1, [last], full), R.maxBatch), false, 'the last event carries the warning')
  }],
  ['silent not counted', `${R.maxBatch - 1} wake + ${R.silent.length} silent events: silent ones do not count toward the limit (no flush); one hand-over after the window with all, no warning`, async (b) => {
    const events = await b.add(...many(R.maxBatch - 1), ...R.silent)
    b.none(0, 'flushed although the wake events were below the limit')
    await b.advance(WINDOW_MS)
    assert.equal(warns(b.one(0, events), R.maxBatch), false)
  }],
])

export function registerBatchUnitCases() {
  // EP: each default WAKE type (item 1), the watchdog's drift and another contributed type (classOf: an unlisted type wakes).
  for (const type of [...R.wake, R.drift, contributedType()]) {
    row(ID.wakeTypes, type, `a ${type} event alone is handed over once the window passed (not 1 ms before)`, async () => {
      const b = await batcher()
      const [event] = await b.add(type)
      await b.advance(WINDOW_MS - 1)
      b.none(0, 'handed over before the window passed')
      await b.advance(1)
      b.one(0, [event])
    })
  }
  // EP: each default SILENT type (item 2).
  for (const type of R.silent) {
    row(ID.silentTypes, type, `a ${type} event alone starts no window and is never handed over; the next wake hand-over carries it`, async () => {
      const b = await batcher()
      const [silent] = await b.add(type)
      assert.equal(b.clock.pending(), 0, 'a silent event started the quiet window')
      await b.advance(WINDOW_MS * AT.quietWindows)
      b.none(0, 'a silent event woke Fishball')
      const [wake] = await b.add(EVENT_TYPE.message)
      await b.advance(WINDOW_MS)
      b.one(0, [wake, silent])
    })
  }
  row(ID.silentTypes, 'timer', `a silent event never starts or restarts the timer: wake at 0 s, silent at ${AT.silentSeconds} s → handed over at ${R.quietWindowSeconds} s with both`, async () => {
    const b = await batcher()
    const [wake] = await b.add(EVENT_TYPE.message)
    await b.advance(wakeMs(AT.silentSeconds))
    const [silent] = await b.add(EVENT_TYPE.state)
    await b.advance(WINDOW_MS - wakeMs(AT.silentSeconds))
    b.one(0, [wake, silent])
  })
  row(ID.offerRefs, 'offer ids', `one batch of every answerable type (${ANSWERABLE_TYPES.join(', ')}) beside a message and a silent state event: each answerable event's reference carries offerId = its offer.offerId; the others carry no offerId`, async () => {
    const b = await batcher()
    const records = await b.add(...ANSWERABLE_TYPES, EVENT_TYPE.message, EVENT_TYPE.state)
    await b.advance(WINDOW_MS)
    const message = b.one(0, records)
    const observed = records.map(({ eventId }) => message.source.events.find((ref) => ref.eventId === eventId))
    assert.deepEqual(observed.map((ref) => ref?.[OFFER_REF]), records.map(({ event }) => event.offer?.offerId))
    assert.deepEqual(observed.map((ref) => Object.hasOwn(ref ?? {}, OFFER_REF)), records.map(({ event }) => event.offer !== undefined), 'offerId only on a reference to an event with an offer')
  })
  for (const [part, title, check] of LIVE) row(ID.live, part, title, async () => check(await batcher()))
  row(ID.windowBva, 'window 0', 'window 0: handed over at the next idle without the clock moving', async () => {
    const b = await batcher(WAKE_CONTRACT.config({ quietWindowSeconds: R.minQuietWindowSeconds }))
    const [event] = await b.add(EVENT_TYPE.message)
    b.one(0, [event])
  })
  for (const [part, title, check] of MAX_BATCH) row(ID.maxBatch, part, title, async () => check(await batcher()))
  row(ID.maxBatch, 'max batch 1', 'max batch 1 (its lower bound): each wake event is flushed at once in its own hand-over, each with the warning naming 1', async () => {
    const b = await batcher(WAKE_CONTRACT.config({ maxBatch: R.minMaxBatch }))
    const [a] = await b.add(EVENT_TYPE.message)
    const first = b.one(0, [a])
    const [c] = await b.add(EVENT_TYPE.notice)
    const second = b.one(1, [c], [a])
    for (const message of [first, second]) assert.ok(warns(message, R.minMaxBatch), 'no batch-limit warning naming ' + R.minMaxBatch)
  })
}
