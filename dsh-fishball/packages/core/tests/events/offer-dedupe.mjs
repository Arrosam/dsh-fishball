/**
 * DUP-OFFER rows: one request, one wake (the user, 2026-12-08: with a slow model one managed-session
 * permission request reached the Fishball agent two or three times, as events with different
 * eventIds and one `payload.approvalId`, and the agent got redundant wakes). Written from the
 * requirements relayed by the lead (R1–R4, the delivery list's `add(record)`) and the exported
 * signatures only.
 *
 * - R1: an answerable event has an `offer` and a string `payload.approvalId`; its request is
 *   `(source.targetId, source.endpointEpoch, payload.approvalId)`. Others are never affected.
 * - R2: a new answerable record whose request Fishball already holds (admitted, or in state
 *   `fishball` and still held by the delivery: buffered, sealed/due, backing off, handed over and not
 *   settled) at a revision >= the new one is never delivered; its ledger record is `discarded` with
 *   `REASON.duplicateOffer`.
 * - R3: a strictly newer revision is delivered; an older record of its request still WAITING (not
 *   handed over) is removed, never presented, `discarded` with `REASON.supersededOffer`. One already
 *   handed over is left alone; an admitted one stays admitted.
 * - R4: another target, epoch or approvalId is another request; a discarded record (the user's Stop)
 *   is not held; recovery is unchanged.
 * - R2a: a record the session admitted (its `user/message`) is held-admitted at once, while its
 *   `admitted` ledger write is still in flight (the memory table holds that write).
 * - R2b: after a restart (a new delivery over the same ledger, `recover()`) an admitted record, and a
 *   recovered `fishball` record handed over again, are held.
 * - R2c: a record whose claiming turn ended by an owner teardown (`disposed`) stays held: waiting in
 *   the due list (a newer revision supersedes it) or handed over again (left alone).
 * - R2d: the user's step (`agent/pre-step` with the user's message) takes waiting events, never a
 *   superseded or duplicate one; a record that step took is held (handed in that step).
 *
 * Techniques: Decision Table (how the earlier record is held × the new revision older / equal / newer,
 * BVA around the held revision with its lower neighbour at OFFER_ID.firstRevision), EP (answerable or
 * not: no offer, approvalId missing / not a string / the empty string; each answerable type; scope:
 * target, epoch, approvalId), State Transition (r1 → r2 → r3 handed → late r2, r3 copies → r4; buffered →
 * superseded → the user's step), and one
 * system row through createEvents' intake while Fishball is busy.
 *
 * Level: unit (unit-fakes.mjs: core's real ledger and delivery list, a fake agent, world.mjs's fake
 * clock), plus the system row over a real Fishball DSH (world.mjs). Oracles: the messages handed to the
 * agent (`followup`), the presenter's successful calls, the ledger records' state and reason words,
 * and for the system row the durable deliveries, the acks at the mailbox and the turns.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { ANSWERABLE_TYPES, OFFER_ID, formatOfferId } from 'fishball-test-helpers/connector-contract/mcp-schema'
import { REASON, STATE } from '../../contracts/constants.js'
import { CLAIM_END_REASON, DSH, EVENT_TYPE, SOURCE, WAIT, WAKE_CONTRACT, WAKE_REQUIRED as R, wakeMs } from './constants.mjs'
import { busyGate, deliveries, eventually, fakeClock, ledgerRecord, makeEvent, startBusy, turns, worldFor } from './world.mjs'
import { eventIdsOf, eventKey, memoryTable, openDelivery, settle } from './unit-fakes.mjs'

const ID = Object.freeze({
  held: 'DUP-OFFER-DT-01', answerable: 'DUP-OFFER-EP-01', scope: 'DUP-OFFER-EP-02',
  chain: 'DUP-OFFER-ST-01', recovery: 'DUP-OFFER-ST-02', step: 'DUP-OFFER-ST-03', system: 'DUP-OFFER-UC-01',
})
const row = (id, part, title, fn) => caseTest(id, part, title, { timeout: WAIT.testMs }, fn)
const json = (v) => JSON.stringify(v)
const WINDOW_MS = wakeMs(R.quietWindowSeconds)

/** Fixture data, not product values. */
const FIXTURE = Object.freeze({
  /** Request ids (`payload.approvalId`), in the offer id's request alphabet. */
  request: Object.freeze({ a: 'fbtest-request-a', b: 'fbtest-request-b' }),
  /** A `payload.approvalId` that is not a string. */
  numericApprovalId: 7,
  /** The empty string: still a string (R1's boundary). */
  emptyApprovalId: '',
  fault: 'fbtest: injected presentation failure',
  /** drain(): rounds of (release backoffs, idle, one quiet window), so a batch one round frees is handed by the next. */
  drainRounds: 2,
  /** The first event serial of this file (makeEvent markers stay apart from the other rows'). */
  firstSerial: 9100,
  /** The chain row's revisions, from the first one. */
  chainLength: 3,
  /** The user's own message in a step (R2d). */
  userMessageId: 'fbtest-user-step',
  role: 'user',
})
/** The revision the held record carries; one below it is the first revision (its lower bound). */
const HELD_REVISION = OFFER_ID.firstRevision + 1
/** The new record's revision against the held one: older, equal (the reported bug), newer. */
const RELATION = Object.freeze([
  Object.freeze({ name: 'older', revision: HELD_REVISION - 1, newer: false }),
  Object.freeze({ name: 'equal', revision: HELD_REVISION, newer: false }),
  Object.freeze({ name: 'newer', revision: HELD_REVISION + 1, newer: true }),
])

let serial = FIXTURE.firstSerial
/**
 * A K1 event of `type` with a fresh eventId. An answerable type gets the offer of `request` at
 * `revision`; `payload` overrides payload fields (by default its approvalId is `request`).
 */
function requestEvent({ type = EVENT_TYPE.permission, request = FIXTURE.request.a, revision = HELD_REVISION, payload = { approvalId: request } } = {}) {
  const n = ++serial
  const event = makeEvent(type, n, { payload: { ...makeEvent(type, n).payload, ...payload } })
  if (event.offer === undefined) return event
  const offerId = formatOfferId(request, revision)
  assert.ok(offerId, 'harness: no offer id for ' + request + ' revision ' + revision)
  return { ...event, correlationId: offerId, offer: { ...event.offer, offerId, revision } }
}
/** The same event without its offer (R1: not answerable, whatever its payload says). */
const withoutOffer = ({ offer, ...event }) => ({ ...event, correlationId: null })

const times = (list, id) => list.filter((x) => x === id).length

/** The record ended `discarded` with the REASON word `reason` among its fields. */
function assertDiscarded(record, reason, what) {
  assert.equal(record?.state, STATE.discarded, what + ' ledger: ' + json(record))
  assert.ok(Object.values(record).includes(reason), what + ' ledger reason is not ' + reason + ': ' + json(record))
}

/**
 * Core's delivery list on a fake clock with the required wake defaults (a quiet window), a
 * presenter that fails the first attempt of an event a row names, and a backoff that waits for
 * `drain()`. `table` is its ledger's KvTable (a restart passes the earlier run's).
 */
async function dedupeWorld({ table = memoryTable() } = {}) {
  const clock = fakeClock()
  const failing = new Set()
  const backoffs = []
  /** Ledger writes a row holds in flight; `drain()` lets them land. */
  const heldWrites = []
  const h = await openDelivery({
    batching: WAKE_CONTRACT.config(),
    timers: clock.timers,
    present: (event, base) => {
      if (failing.delete(event.eventId)) throw new Error(FIXTURE.fault)
      return base(event)
    },
    delay: () => new Promise((resolve) => backoffs.push(resolve)),
    table,
  })
  const w = {
    h, table,
    failFirstPresentation: (event) => failing.add(event.eventId),
    /** From now on the ledger's `admitted` writes stay in flight until `drain()`. */
    holdAdmittedWrites: () => heldWrites.push(table.holdUpdates((value) => value?.state === STATE.admitted)),
    /** Records `event` for Fishball from `source` and adds it to the delivery list. */
    async add(event, source = SOURCE.a) {
      const record = await h.record(event, source)
      h.delivery.add(record)
      await settle()
      return record
    },
    async advance(ms = WINDOW_MS) { clock.advance(ms); await settle() },
    record: (event, source = SOURCE.a) => h.ledger.get(eventKey(source, event.eventId)),
    /** The eventIds of every message handed over so far, one list per message, in order. */
    handed: () => h.agent.followups.map(eventIdsOf),
    lastHanded: () => h.agent.followups.at(-1),
    /** Ends every wait: held ledger writes landed, presentation backoffs released, the agent idle, the quiet window passed. */
    async drain() {
      for (const release of heldWrites.splice(0)) release()
      for (let round = 0; round < FIXTURE.drainRounds; round += 1) {
        for (const resolve of backoffs.splice(0)) resolve()
        await settle()
        h.agent.becomeIdle()
        await w.advance()
      }
    },
  }
  return w
}

/** `event` is added and handed over alone to the idle agent once its window passed. */
async function handOver(w, event) {
  await w.add(event)
  await w.advance()
  assert.deepEqual(w.handed().at(-1), [event.eventId], 'harness: the event was not handed over alone')
}

/** A turn claims the last message handed over and the session admits it (`user/message` with its id). */
function admitLast(w) {
  const message = w.lastHanded()
  w.h.agent.claim(message)
  w.h.agent.emit(DSH.sessionEvent, w.h.agent.session, { type: DSH.userMessage, data: message })
}

/** `old` handed over and admitted, its `admitted` ledger write landed; the agent idle again. */
async function admitted(w, old) {
  await handOver(w, old)
  admitLast(w)
  w.h.agent.becomeIdle()
  await settle()
  assert.equal(w.record(old)?.state, STATE.admitted, 'harness: the admission was not recorded')
}

/** The handed-over `old` is claimed and its turn ends by `reason` (a dsh-session `turn/end` reason). */
async function claimEndedBy(w, old, reason) {
  await handOver(w, old)
  w.h.agent.claim(w.lastHanded())
  w.h.agent.endTurnWith(reason)
  await settle()
}

/** The user's own message, as a step of a running turn carries it (its source is the user's). */
const userMessage = () => ({ id: FIXTURE.userMessageId, role: FIXTURE.role, content: [], source: { kind: DSH.userSource } })
/** A turn claims the user's message and its step runs (`agent/pre-step`); resolves the eventIds of core's messages that entered the step. */
async function userStep(w) {
  const message = userMessage()
  w.h.agent.claim(message)
  const decision = await w.h.agent.step([message])
  await settle()
  return decision.messages.filter((m) => m.source?.kind === DSH.eventSource).flatMap(eventIdsOf)
}

/**
 * A restart: this run's delivery closes, a new delivery opens over the same ledger table with a new
 * agent and runs `recover()`. Resolves the new run's world.
 */
async function restart(w) {
  w.h.delivery.close()
  const next = await dedupeWorld({ table: w.table })
  await next.h.delivery.recover()
  await settle()
  return next
}

/**
 * How the earlier record of the request is held when the new one arrives (R2 a/b, R2a–R2d; R4
 * discarded).
 * - `held`: R2 counts it; `waiting`: not handed over yet (R3 may supersede it);
 * - `handedBefore`: how many messages carrying it were handed over (`followup`) in the world
 *   the new event arrives in, while it was brought into that state;
 * - `state`: its ledger state at the end when nothing supersedes it;
 * - `hold(w, old)` brings it there; it may resolve another world (a restart), where the row goes on.
 */
const HELD = Object.freeze([
  {
    name: 'buffered', title: 'waiting in the open buffer (quiet window running)', held: true, waiting: true, handedBefore: 0, state: STATE.fishball,
    async hold(w, old) {
      await w.add(old)
      assert.deepEqual(w.handed(), [], 'harness: handed over before its window passed')
    },
  },
  {
    name: 'due', title: 'sealed and due, the agent busy (hand-over refused)', held: true, waiting: true, handedBefore: 0, state: STATE.fishball,
    async hold(w, old) {
      w.h.agent.busy = true
      await w.add(old)
      await w.advance()
      assert.deepEqual(w.handed(), [], 'harness: handed over to a busy agent')
    },
  },
  {
    name: 'backing off', title: 'backing off after a failed presentation', held: true, waiting: true, handedBefore: 0, state: STATE.fishball,
    async hold(w, old) {
      w.failFirstPresentation(old)
      await w.add(old)
      await w.advance()
      assert.deepEqual(w.handed(), [], 'harness: handed over although its presentation failed')
      assert.equal(times(w.h.presented, old.eventId), 0, 'harness: presented although its presentation failed')
    },
  },
  {
    name: 'handed', title: 'handed over (followup), not claimed yet', held: true, waiting: false, handedBefore: 1, state: STATE.fishball,
    hold: handOver,
  },
  {
    name: 'claimed', title: 'handed over and claimed by a running turn, not admitted', held: true, waiting: false, handedBefore: 1, state: STATE.fishball,
    async hold(w, old) {
      await handOver(w, old)
      w.h.agent.claim(w.lastHanded())
      await settle()
    },
  },
  {
    name: 'admitted', title: 'admitted by Fishball\'s session through this delivery', held: true, waiting: false, handedBefore: 1, state: STATE.admitted,
    hold: admitted,
  },
  {
    name: 'admission window', title: 'admitted by the session (user/message seen) while its admitted ledger write is still in flight (R2a)', held: true, waiting: false, handedBefore: 1, state: STATE.admitted,
    async hold(w, old) {
      await handOver(w, old)
      w.holdAdmittedWrites()
      admitLast(w)
      await settle()
      assert.equal(w.record(old)?.state, STATE.fishball, 'harness: the admitted write landed although held')
    },
  },
  {
    name: 'admitted before a restart', title: 'admitted by the earlier run; then a restart (new delivery over the same ledger, recover()) (R2b)', held: true, waiting: false, handedBefore: 0, state: STATE.admitted,
    async hold(w, old) {
      await admitted(w, old)
      const next = await restart(w)
      assert.deepEqual(next.handed(), [], 'harness: recovery handed an admitted event over')
      return next
    },
  },
  {
    name: 'recovered after a restart', title: 'handed over, not admitted, by the earlier run; then a restart whose recover() hands it over again (R2b)', held: true, waiting: false, handedBefore: 1, state: STATE.fishball,
    async hold(w, old) {
      await handOver(w, old)
      const next = await restart(w)
      assert.deepEqual(next.handed(), [[old.eventId]], 'harness: recovery did not hand the event over again')
      return next
    },
  },
  {
    name: 'redelivered, waiting', title: 'claimed, then its turn ended by an owner teardown (disposed): back in the due list, the agent still busy (R2c)', held: true, waiting: true, handedBefore: 1, state: STATE.fishball,
    async hold(w, old) {
      await claimEndedBy(w, old, CLAIM_END_REASON.disposed)
      assert.deepEqual(w.handed(), [[old.eventId]], 'harness: handed over again while busy')
      assert.equal(w.record(old)?.state, STATE.fishball, 'harness: the redelivered event left state fishball')
    },
  },
  {
    name: 'redelivered, handed again', title: 'claimed, its turn ended by an owner teardown (disposed), then handed over again at the next idle (R2c)', held: true, waiting: false, handedBefore: 2, state: STATE.fishball,
    async hold(w, old) {
      await claimEndedBy(w, old, CLAIM_END_REASON.disposed)
      w.h.agent.becomeIdle()
      await settle()
      assert.deepEqual(w.handed(), [[old.eventId], [old.eventId]], 'harness: not handed over again after the teardown')
    },
  },
  {
    name: 'taken by the user\'s step', title: 'buffered, then taken into the step of the user\'s own message (agent/pre-step) (R2d)', held: true, waiting: false, handedBefore: 0, state: STATE.fishball,
    async hold(w, old) {
      await w.add(old)
      assert.deepEqual(await userStep(w), [old.eventId], 'harness: the user\'s step did not take the waiting event')
    },
  },
  {
    name: 'discarded', title: 'handed over, then its turn stopped by the user: discarded (not held, R4)', held: false, waiting: false, handedBefore: 1, state: STATE.discarded,
    async hold(w, old) {
      await claimEndedBy(w, old, CLAIM_END_REASON.stop)
      w.h.agent.becomeIdle()
      await settle()
      assert.equal(w.record(old)?.state, STATE.discarded, 'harness: the stopped event was not discarded')
    },
  },
])

/** R2 / R3 / R4: what becomes of the new record and of the held one, after every wait ended. */
function registerHeldTable() {
  for (const kind of HELD) {
    for (const relation of RELATION) {
      const delivered = !kind.held || relation.newer
      const superseded = delivered && kind.waiting
      const outcome = delivered
        ? 'the new one is delivered once' + (superseded ? '; the earlier one is superseded, never handed over or presented again' : '; the earlier one is left alone')
        : 'the new one is a duplicate: never presented, never handed over, discarded'
      const title = 'the earlier event of the request is ' + kind.title + '; a new event of it (another eventId) at revision ' + relation.revision + ' (' + relation.name + ' than ' + HELD_REVISION + ') → ' + outcome
      row(ID.held, kind.name + ' × ' + relation.name, title, async () => {
        const old = requestEvent()
        const first = await dedupeWorld()
        const w = (await kind.hold(first, old)) ?? first
        // A due batch's message is built at the refused hand-over, before the new event exists; R3's
        // "never presented" is about what happens from the supersession on, so count from here.
        const presentedBefore = times(w.h.presented, old.eventId)
        const fresh = requestEvent({ revision: relation.revision })
        await w.add(fresh)
        await w.drain()
        const expected = [
          ...Array.from({ length: kind.handedBefore }, () => [old.eventId]),
          ...(kind.waiting && !superseded ? [[old.eventId]] : []),
          ...(delivered ? [[fresh.eventId]] : []),
        ]
        assert.deepEqual(w.handed(), expected, 'the messages handed over (each a wake)')
        assert.equal(times(w.h.presented, fresh.eventId), delivered ? 1 : 0, 'presentations of the new event')
        if (delivered) assert.equal(w.record(fresh)?.state, STATE.fishball, 'the new event\'s ledger: ' + json(w.record(fresh)))
        else assertDiscarded(w.record(fresh), REASON.duplicateOffer, 'the new event\'s')
        if (superseded) {
          assertDiscarded(w.record(old), REASON.supersededOffer, 'the earlier event\'s')
          assert.equal(times(w.h.presented, old.eventId), presentedBefore, 'the superseded event was presented after it was superseded')
        } else {
          assert.equal(w.record(old)?.state, kind.state, 'the earlier event\'s ledger: ' + json(w.record(old)))
        }
      })
    }
  }
}

/** Two events of `payload` (both the same), as `requestEvent` makes them. */
const twoWith = (payload) => [requestEvent({ payload }), requestEvent({ payload })]

/**
 * Two events with one approvalId at the same revision, both buffered in one window. `answerable`:
 * whether R1 makes the pair one request (then the second is a duplicate) or leaves it alone.
 */
const PAIRS = Object.freeze([
  ...ANSWERABLE_TYPES.map((type) => [type, true, () => [requestEvent({ type }), requestEvent({ type })]]),
  ['permission, then a question of the same approvalId (the type is not part of the request)', true, () => [requestEvent(), requestEvent({ type: EVENT_TYPE.question })]],
  ['approvalId the empty string (still a string)', true, () => twoWith({ approvalId: FIXTURE.emptyApprovalId })],
  ['settlement (no offer) with the same approvalId', false, () => [requestEvent({ type: EVENT_TYPE.settlement }), requestEvent({ type: EVENT_TYPE.settlement })]],
  ['permission without an offer', false, () => [withoutOffer(requestEvent()), withoutOffer(requestEvent())]],
  ['approvalId missing', false, () => twoWith({ approvalId: undefined })],
  ['approvalId a number', false, () => twoWith({ approvalId: FIXTURE.numericApprovalId })],
])

/** Other requests (R4): the second event differs from the first in one part of the request. */
const SCOPE = Object.freeze([
  ['another target', SOURCE.b, {}],
  ['the same target after an endpoint change (another epoch)', SOURCE.aNext, {}],
  ['another approvalId', SOURCE.a, { request: FIXTURE.request.b }],
])

/** Both events are added in one window, then a message joins and the waits end; returns the world. */
async function pairWorld(first, second, secondSource = SOURCE.a) {
  const w = await dedupeWorld()
  await w.add(first)
  await w.add(second, secondSource)
  await w.add(requestEvent({ type: EVENT_TYPE.message }))
  await w.drain()
  return w
}

/** Each `[event, source]` handed over once and still in state fishball (not discarded). */
function assertEachDelivered(w, pairs) {
  const all = w.handed().flat()
  for (const [event, source] of pairs) {
    assert.equal(times(all, event.eventId), 1, event.eventId + ' handed over: ' + json(w.handed()))
    assert.equal(w.record(event, source)?.state, STATE.fishball, event.eventId + ' ledger: ' + json(w.record(event, source)))
  }
}

export function registerOfferDedupeCases() {
  registerHeldTable()

  for (const [part, answerable, make] of PAIRS) {
    const title = answerable
      ? 'two answerable events of one request (' + part + '), equal revision, one window → the second is discarded as a duplicate; only the first is handed over'
      : 'two events with the same approvalId that are not answerable (' + part + ') → both delivered once, neither discarded'
    row(ID.answerable, part, title, async () => {
      const [first, second] = make()
      const w = await pairWorld(first, second)
      if (!answerable) return assertEachDelivered(w, [[first, SOURCE.a], [second, SOURCE.a]])
      const all = w.handed().flat()
      assert.equal(times(all, first.eventId), 1, 'the first event handed over: ' + json(w.handed()))
      assert.equal(times(all, second.eventId), 0, 'the duplicate handed over: ' + json(w.handed()))
      assert.equal(times(w.h.presented, second.eventId), 0, 'the duplicate was presented')
      assertDiscarded(w.record(second), REASON.duplicateOffer, 'the duplicate\'s')
    })
  }

  for (const [part, source, differs] of SCOPE) {
    row(ID.scope, part, 'two events with equal revision in one window, the second from ' + part + ' → another request: both delivered once, neither discarded', async () => {
      const first = requestEvent()
      const second = requestEvent(differs)
      assertEachDelivered(await pairWorld(first, second, source), [[first, SOURCE.a], [second, source]])
    })
  }

  row(ID.chain, 'r1 → r2 → r3 → r2, r3 copies → r4', 'revisions 1, 2, 3 in one window → only r3 is handed over (r1, r2 superseded); late copies of r2 and r3 (new eventIds) → duplicates; r4 → delivered, the handed r3 left alone', async () => {
    const w = await dedupeWorld()
    const chain = Array.from({ length: FIXTURE.chainLength }, (_, i) => requestEvent({ revision: OFFER_ID.firstRevision + i }))
    const [r1, r2, r3] = chain
    for (const event of chain) await w.add(event)
    await w.advance()
    assert.deepEqual(w.handed(), [[r3.eventId]], 'only the newest revision is handed over')
    for (const event of [r1, r2]) assertDiscarded(w.record(event), REASON.supersededOffer, event.eventId + '\'s')
    const copies = [r2, r3].map((event) => requestEvent({ revision: event.offer.revision }))
    for (const event of copies) await w.add(event)
    const r4 = requestEvent({ revision: r3.offer.revision + 1 })
    await w.add(r4)
    await w.drain()
    assert.deepEqual(w.handed(), [[r3.eventId], [r4.eventId]], 'the messages handed over')
    for (const event of copies) assertDiscarded(w.record(event), REASON.duplicateOffer, event.eventId + '\'s')
    for (const event of [r3, r4]) assert.equal(w.record(event)?.state, STATE.fishball, event.eventId + ' ledger: ' + json(w.record(event)))
    for (const event of [r1, r2, ...copies]) assert.equal(times(w.h.presented, event.eventId), 0, event.eventId + ' was presented')
  })

  row(ID.step, 'user step after supersession', 'r2 buffered; a copy of r2, an r1 and an r3 arrive (r2 superseded, the copies duplicates); the user\'s step (agent/pre-step) takes only r3; nothing is handed over afterwards (R2d)', async () => {
    const w = await dedupeWorld()
    const old = requestEvent()
    await w.add(old)
    const [older, copy, newer] = RELATION.map(({ revision }) => requestEvent({ revision }))
    for (const event of [copy, older, newer]) await w.add(event)
    assert.deepEqual(await userStep(w), [newer.eventId], 'the events the user\'s step carries')
    await w.drain()
    assert.deepEqual(w.handed(), [], 'messages handed over after the step')
    assertDiscarded(w.record(old), REASON.supersededOffer, 'r2\'s')
    for (const event of [copy, older]) assertDiscarded(w.record(event), REASON.duplicateOffer, event.eventId + '\'s')
    for (const event of [old, copy, older]) assert.equal(times(w.h.presented, event.eventId), 0, event.eventId + ' was presented')
  })

  row(ID.recovery, 'unchanged', 'two records of one request at equal revision left in state fishball by an earlier run → recover() delivers each once; neither is discarded', async () => {
    const w = await dedupeWorld()
    const events = [requestEvent(), requestEvent()]
    for (const event of events) await w.h.record(event, SOURCE.a)
    await w.h.delivery.recover()
    await settle()
    await w.drain()
    assertEachDelivered(w, events.map((event) => [event, SOURCE.a]))
  })

  row(ID.system, 'busy', 'two events of one request (distinct eventIds, same approvalId and revision) polled while Fishball is busy → after the busy turn ONE turn and one message presenting only the first; both acked once; the second discarded as a duplicate', async (t) => {
    const gate = busyGate()
    const presented = []
    const present = (event, base) => { presented.push(event.eventId); return base(event) }
    const world = await worldFor(t, { onRequest: gate.onRequest, seam: { present } })
    await startBusy(world, gate)
    const events = [requestEvent(), requestEvent()]
    const [first, second] = events
    world.link.publishAll(events)
    await eventually(() => events.every((e) => world.link.acked(e.eventId)), 'core took both events')
    const turnsBefore = await turns(world)
    gate.release()
    await world.settle()
    assert.equal(await turns(world) - turnsBefore, 1, 'turns after the busy one (wakes)')
    const got = await deliveries(world)
    assert.equal(got.length, 1, 'core\'s messages: ' + json(got.map((d) => d.data?.source)))
    assert.deepEqual(eventIdsOf(got[0].data), [first.eventId], 'the events the message carries')
    assert.deepEqual(presented, [first.eventId], 'presented events')
    for (const e of events) assert.equal(world.link.state().acked[e.eventId], 1, 'acks of ' + e.eventId)
    assertDiscarded(ledgerRecord(world, SOURCE.a, second), REASON.duplicateOffer, 'the second event\'s')
  })
}
