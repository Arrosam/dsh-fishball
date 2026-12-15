/**
 * Unit-level fakes for the R3-CORE rows (r3-*.mjs): core's events modules composed directly, with
 * no DSH world, so a row can drive one boundary fast (150 000 events, a 30-day clock).
 *
 * - `memoryTable()`: a `KvTable` (`get`, `entries`, `put`, `update`, `delete`) over a Map; it counts
 *   `entries()` calls (each is a full read of the table) and can fail the next `delete`s;
 * - `fakeTimers()`: the delivery's `{setTimeout, clearTimeout}`; `fire()` ends every armed window
 *   (a row that needs time, e.g. window − 1 ms, passes world.mjs `fakeClock().timers` instead);
 * - `fakeAgent()`: the parts of a DSH `Agent` core's hand-over uses (`ctx.on`, `runMaintenance`,
 *   `whenIdle`, `followup`, `inbox`, `session`), with the turn steps a row plays itself: a turn
 *   claims a message, the turn ends, the agent becomes idle (DSH's own event names, constants.mjs DSH);
 * - `openDelivery()`: core's real ledger over a memory table and its real delivery list over the fake
 *   agent, with a `live(source)` port a row retires target epochs in.
 * Modules are imported bound to the current DSH (their `@deepseek-ai/*` imports resolve to it).
 */
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { connectorDriver } from './wake-driver.mjs'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { STATE } from '../../contracts/constants.js'
import { TARGETS } from '../support/targets-oracle.mjs'
import { DSH, SUBJECT, keyOf } from './constants.mjs'

/** Lets queued microtasks and immediates run (a harness wait, never an oracle). */
export { settle } from 'fishball-test-helpers/wait'

/** One of core's events modules (`src/events/<file>`), bound to the current DSH. */
export const eventsModule = (file) => importBound(path.join(SUBJECT.dir, file))

/** The ledger key of `eventId` from `source` (MULTI-0 `TARGETS.key`). */
export const eventKey = (source, eventId) => keyOf(TARGETS.key.kind.event, source, eventId)

/** A source's target epoch (MULTI-1: `{targetId, endpointEpoch}`). */
const epochOf = (source) => JSON.stringify([source.targetId, source.endpointEpoch])

/**
 * A Map-backed KvTable. `reads` counts `entries()` calls; `failDeletes(n)` rejects the next n deletes.
 * `update` computes the new value at once and stores it a microtask later, as DSH's write chain
 * stores it only after its asynchronous write. `holdUpdates(matches)` keeps every later update whose
 * new value `matches` from being stored until the returned `release()` (a write still in flight).
 */
export function memoryTable(records = []) {
  const rows = new Map(records.map((record) => [record.key, record]))
  let failing = 0
  let hold
  const table = {
    reads: 0,
    get: (key) => rows.get(key),
    entries() { table.reads += 1; return rows.entries() },
    async put(key, value) { rows.set(key, value) },
    async update(key, next) {
      const value = next(rows.get(key))
      if (hold?.matches(value)) await hold.released
      await Promise.resolve()
      rows.set(key, value)
    },
    async delete(key) {
      if (failing > 0) { failing -= 1; throw new Error('fbtest: injected delete failure') }
      rows.delete(key)
    },
    failDeletes(n) { failing = n },
    holdUpdates(matches) {
      const gate = Promise.withResolvers()
      hold = { matches, released: gate.promise }
      return () => { hold = undefined; gate.resolve() }
    },
    keys: () => [...rows.keys()],
  }
  return table
}

/** The delivery's quiet-window timers; `fire()` ends every armed window. */
export function fakeTimers() {
  const armed = new Set()
  let now = 0
  return {
    now: () => now,
    setTimeout(fn, ms) { const handle = { fn, due: now + ms }; armed.add(handle); return handle },
    clearTimeout(handle) { armed.delete(handle) },
    fire() { const due = [...armed]; armed.clear(); for (const handle of due) { now = Math.max(now, handle.due); handle.fn() } },
  }
}

/**
 * An agent as core's hand-over sees it. `busy` makes `runMaintenance` refuse (another owner holds
 * the agent); `followups` lists every message core handed over, in order.
 */
export function fakeAgent() {
  const listeners = new Map()
  let idleWaiters = []
  const agent = {
    busy: false,
    get status() { return agent.busy ? DSH.running : DSH.idle },
    followups: [],
    get id() { return this.session.id },
    session: { id: 'fbtest-unit-session', header: { createdAt: Date.now() } },
    inbox: { nextTurn: [], nextStep: [], remove() {} },
    ctx: {
      on(name, fn) {
        if (!listeners.has(name)) listeners.set(name, [])
        listeners.get(name).push(fn)
        return () => {}
      },
    },
    runMaintenance(job) {
      if (agent.busy) throw new Error('fbtest: the agent is not idle')
      return Promise.resolve().then(() => job(new AbortController().signal))
    },
    whenIdle: () => (agent.busy ? new Promise((resolve) => idleWaiters.push(resolve)) : Promise.resolve()),
    followup(message) { agent.followups.push(message) },
    emit(name, ...args) { for (const fn of listeners.get(name) ?? []) fn(...args) },
    /** A turn takes `message` from the inbox (DSH `agent/inbox/claimed`); the agent is busy meanwhile. */
    claim(message) {
      agent.busy = true
      agent.emit(DSH.agentStatus, { agent, status: DSH.running })
      agent.emit(DSH.inboxClaimed, { agent, message, turn: {} })
    },
    /** That turn ends with dsh-session's `turn/end` `reason` (constants.mjs CLAIM_END_REASON). */
    endTurnWith(reason) {
      agent.emit(DSH.sessionEvent, agent.session, { type: DSH.turnEnd, data: { reason } })
    },
    /** That turn ends cancelled by `cause` (`turn/end` aborted, its `reason` the cause). */
    endTurn(cause) { agent.endTurnWith({ kind: DSH.ended.aborted, reason: cause }) },
    /**
     * A model step of the running turn carrying `messages` (DSH `agent/pre-step`, a waterfall):
     * resolves the decision the listeners leave (`{kind: 'enter', messages}` when none replaces it).
     */
    step(messages) {
      const payload = { agent, messages, signal: new AbortController().signal }
      const chain = listeners.get(DSH.preStep) ?? []
      const run = (i) => (i < chain.length ? chain[i](payload, () => run(i + 1)) : Promise.resolve({ kind: DSH.enterStep, messages }))
      return run(0)
    },
    /** The agent is truly idle again (`whenIdle` resolves, `agent/status` idle). */
    becomeIdle() {
      agent.busy = false
      const waiters = idleWaiters
      idleWaiters = []
      for (const resolve of waiters) resolve()
      agent.emit(DSH.agentStatus, { agent, status: DSH.idle })
    },
  }
  return agent
}

export { eventIdsOf } from './wake-driver.mjs'

/** The model-facing content of one event: its type and id (the id is the case's marker). */
const presentEvent = (event) => [{ type: 'text', text: `${event.type} ${event.eventId}` }]

/**
 * Core's ledger and delivery list over fakes; `batching` is the wake settings the delivery reads
 * (one object, read live: a row may change its fields between events); `timers` its quiet-window timers.
 * `present(event, base)` gives the model-facing content (`base` is the default one; a row may throw
 * instead: `presented` lists only the presentations that succeeded); `table` the ledger's KvTable
 * (a restart opens a second delivery over the first one's table).
 * `record(event, source)` writes the event's ledger record in state `fishball` (accepted for
 * Fishball) and returns it, for `delivery.publish`. `retire(source)` retires that target epoch as core
 * does: `live` answers false for it from then on, and `delivery.retire` is told.
 */
export async function openDelivery({ batching, timers = fakeTimers(), present = (event, base) => base(event), table = memoryTable() }) {
  const [{ createDelivery }, { createLedger }] = await Promise.all([eventsModule('delivery.js'), eventsModule('ledger.js')])
  const ledger = createLedger(table, Date.now)
  const agent = fakeAgent()
  const retired = new Set()
  const presented = []
  const live = (source) => !retired.has(epochOf(source))
  // Reopening the same ledger reopens the same durable queue, including settled keys.
  const open = async ({ global }) => {
    table.queueState ??= global.initial
    return { global: { get: () => table.queueState, set: (state) => { table.queueState = state } }, close() {} }
  }
  const driver = await connectorDriver({ agent, ctx: { storage: { domain: { open } } }, storage: { defineDomain: (spec) => spec },
    timers, delaySeconds: () => batching.quietWindowSeconds })
  const delivery = createDelivery({ ledger, live, enqueueWake: driver.enqueueWake,
    present: (event) => { const content = present(event, presentEvent); presented.push(event.eventId); return content },
  })
  await driver.start({ origin: WAKE_ORIGIN.connector, ...delivery })
  return {
    ledger, agent, timers, delivery, presented, driver,
    async record(event, source) {
      const key = eventKey(source, event.eventId)
      const { marker, ...polled } = event
      await ledger.create(key, { eventId: event.eventId, state: STATE.fishball, attempt: '', event: { ...polled, source } })
      return ledger.get(key)
    },
    retire(source) {
      retired.add(epochOf(source))
      delivery.retire((candidate) => !live(candidate))
    },
  }
}
