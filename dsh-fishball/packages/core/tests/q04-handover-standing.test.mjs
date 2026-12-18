/**
 * Q04 (交接时复核身份和资格 / re-check identity and eligibility at wake hand-over; DESIGN §41): wake-queue/recipients.js
 * `standing` and its stamped `enqueueForTask`, and the driver's `standing` option, composed with core's REAL storage,
 * queue (queue.js) and driver (driver.js) the way main/index.js composes them. Written from the split task's
 * requirements and the lead's contract only (src/ is a black box).
 *
 * Requirement facts restated (never read from the implementation):
 * - board port taskStanding(taskId): null for an unknown task, else {taskSessionId: string|null, generation, open}.
 * - recipients.standing(target): main -> {state: current} with no identity. A task target is held `unavailable` with no
 *   port, a port without taskIdForSession or taskStanding, a read that throws, a malformed answer (non-id task id;
 *   standing not an object, generation not a safe integer, open not boolean) or an `archived` that throws; retired
 *   `unbound` when taskIdForSession answers null, or that task's standing is null or names another taskSessionId;
 *   held `closed` when open is false; held `archived` when archived(sessionId) is true; otherwise current with
 *   identity {taskId, generation}. Reasons: WAKE_RECIPIENTS.reason; states: WAKE_DRIVER.standing.
 * - enqueueForTask(taskId, events): as before (binding via taskSessionIdFor; an input's own target is refused), plus
 *   `wake-invalid` for an input with its own `delivery`, `wake-unavailable` when taskStanding is missing, throws, answers
 *   malformed/null or names another Session than the binding; every stored record carries delivery {taskId, generation}.
 * - driver option standing(target), re-read at every lane check, inside the maintenance job right before followup, at
 *   pre-step and in the recovery branch. held: nothing activated, handed, resumed or settled; records keep their stored
 *   deadlines; an awaiting continuation stays; a handed message reaching pre-step is stripped (reject when alone) and its
 *   members go back to pending. retired: pending eligible records dismissed REASON.deliveryRetired; an awaiting
 *   continuation is finished without a resume input; a handed message reaching pre-step is stripped and dismissed.
 *   current with identity I: a record (or continuation, or handed claim) stamped with another identity is dismissed
 *   (dropped) and never handed or resumed; matching ones deliver as before, and an admitted handoff's continuation
 *   request carries delivery I. L00 (2026-12-19) supersedes the old direct-input rule for task lanes: on a held
 *   (closing/closed/archived) or retired/stale task lane, every input including an ordinary owner message is refused
 *   at pre-step (rejected, nothing admitted); only a current open generation admits the owner's direct input, where it
 *   drains matching members of that lane. Main's lane is unaffected.
 *   Other lanes are unaffected.
 *
 * Techniques: decision tables over the port's answers (standing, enqueue stamping), BVA/EP over generation, open and
 * task ids, state transitions of a task's standing (current -> held -> current, current -> retired, generation n -> n+1)
 * across each check point, and restarts with an awaiting continuation. Every driver scenario has a task-B control.
 * Level: integration. Real: DSH storage, queue, driver, recipients, message building, settlement. Fakes: the DSH Agents
 * (the public Agent/Session/Inbox surface), their Cordis scopes, the board's task port, the archive registry and the clock.
 */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { WAKE_ORIGIN, WAKE_REFUSAL, decodeWakeSource } from 'fishball-shared/wake-source'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { sleep, until } from 'fishball-test-helpers/wait'
import { REASON } from '../contracts/constants.js'
import { storageContext } from './identity/storage.mjs'

const load = (file) => importBound(resolve(import.meta.dirname, '../src/wake-queue', file))
const { openWakeStore, MAIN_TARGET, WAKE_STORE, taskTarget } = await load('store.js')
const { createWakeQueue } = await load('queue.js')
const { createWakeDriver, WAKE_DRIVER } = await load('driver.js')
const { createWakeRecipients, WAKE_RECIPIENTS } = await load('recipients.js')

const ID = 'Q04'

/** Board tasks, their original Sessions and generations (test data). */
const TASK = Object.freeze({ a: 'task-A', b: 'task-B', c: 'task-C' })
const SESSION = Object.freeze({ main: 'session-main', a: 'session-A', a2: 'session-A-replacement', b: 'session-B', other: 'session-other' })
const TARGET = Object.freeze({ a: taskTarget(SESSION.a), a2: taskTarget(SESSION.a2), b: taskTarget(SESSION.b) })
const GEN = Object.freeze({ first: 1, next: 2, preset: 7 })

const CLOCK = Object.freeze({ start: 1_000, delaySeconds: 10, windowMs: 10_000, stepMs: 2_000, flushLimit: 64, quietTurns: 2, idleRounds: 3 })
/**
 * Harness timing only (never an oracle): the queue writes through DSH's real JSON storage, so a write the driver starts
 * on its own (a dismissal at a lane check, a finished continuation) lands in real time, not on the fake clock. A positive
 * observation of such a write polls up to `writeBudgetMs`; a negative one waits `writeQuietMs` of real time first.
 */
const REAL = Object.freeze({ writeBudgetMs: 5_000, writeQuietMs: 300 })
const WAKE = Object.freeze({ source: 'fbtest-q04-source', tempPrefix: 'fbtest-q04-', errorName: WAKE_STORE.errorName })
const OUTCOME = WAKE_STORE.outcome
const STANDING = WAKE_DRIVER.standing
const WHY = WAKE_RECIPIENTS.reason

/** DSH's event and status names the fake Agents emit (the host's public vocabulary). */
const DSH = Object.freeze({
  status: 'agent/status', inboxClaimed: 'agent/inbox/claimed', preStep: 'agent/pre-step',
  sessionEvent: 'session/event', sessionFlush: 'session/flush',
  turnStart: 'turn/start', turnEnd: 'turn/end', userMessage: 'user/message',
  idle: 'idle', running: 'running', enterStep: 'enter', nextTurn: 'next-turn',
  completed: Object.freeze({ kind: 'completed' }),
  /** A turn whose only step its pre-step rejected ends blocked. */
  blocked: Object.freeze({ kind: 'blocked' }),
  ownerSource: Object.freeze({ kind: 'user' }),
})

const SILENT = Object.freeze({ debug() {}, info() {}, warn() {}, error() {} })
const textOf = (value) => JSON.stringify(value)
/** A unique marker per case and role, so a leak between destinations is visible in any text. */
const marker = (label) => 'q04:' + label + ':' + crypto.randomUUID()
/** One CoreWakeInput (no target and no delivery: both come from the board). */
const wakeInput = (key, overrides = {}) => ({ origin: WAKE_ORIGIN.plugin, source: WAKE.source, key, wake: true, summary: 'summary ' + key, payloadRef: { key }, ...overrides })
const ownerInput = (text) => ({ id: 'owner-' + crypto.randomUUID(), role: 'user', source: DSH.ownerSource, content: [{ type: 'text', text }] })
const isOwnerInput = (message) => message?.source?.kind === DSH.ownerSource.kind && message.source.principal === undefined
const keysOf = (message) => decodeWakeSource(message).map(({ key }) => key)
const isResume = (message) => String(message?.id).startsWith(WAKE_DRIVER.resumePrefix)

function isRefusal(code, label) {
  return (error) => {
    assert.equal(error?.name, WAKE.errorName, label + ': a WakeRefusal (' + error + ')')
    assert.equal(error.code, code, label + ': code')
    return true
  }
}

/** Deterministic clock and timers (time moves only when a case says so; due timers fire on flush). */
function fakeClock(start = CLOCK.start) {
  let now = start
  let seq = 0
  const pending = new Map()
  const timers = Object.freeze({
    setTimeout(fn, ms = 0) {
      const id = ++seq
      pending.set(id, { id, fn, due: now + Math.max(0, Number(ms) || 0) })
      const handle = { id, unref: () => handle, ref: () => handle, hasRef: () => false }
      return handle
    },
    clearTimeout(handle) { pending.delete(handle?.id ?? handle) },
  })
  function fireDue() {
    const due = [...pending.values()].filter((entry) => entry.due <= now).sort((x, y) => x.due - y.due || x.id - y.id)
    let fired = 0
    for (const entry of due) if (pending.delete(entry.id)) { fired += 1; entry.fn() }
    return fired
  }
  async function flush() {
    let quiet = 0
    for (let i = 0; i < CLOCK.flushLimit; i += 1) {
      const fired = fireDue()
      await setImmediate()
      if (fired === 0 && fireDue() === 0) { quiet += 1; if (quiet >= CLOCK.quietTurns) return } else quiet = 0
    }
    assert.fail('fake clock did not reach quiescence')
  }
  return {
    timers, flush, now: () => now,
    async advanceTo(ms) { assert.ok(ms >= now, 'the clock never moves back'); now = ms; await flush() },
    async advance(ms) { now += ms; await flush() },
  }
}

/** Cordis-like broadcast of session-level events (one bus shared by every Session, as DSH's is). */
function eventBus() {
  const listeners = new Map()
  return {
    on(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); return () => listeners.get(name)?.delete(fn) },
    emit(name, ...args) { return Promise.all([...(listeners.get(name) ?? [])].map((fn) => fn(...args))) },
  }
}

/** An Agent's scope as Cordis offers it to a role setup: effect(execute) keeps its disposer; dispose() runs them. */
function agentScope() {
  const disposers = []
  return {
    effect(execute) { const dispose = execute(); disposers.push(dispose); return dispose },
    async dispose() { for (const dispose of disposers.splice(0).reverse()) await dispose?.() },
  }
}

/**
 * A DSH Agent double over the public Agent/Session/Inbox surface the driver observes. A turn is split into its
 * observable phases so a case can pause between them: `claim` (turn start, inbox claim, pre-step: answers the
 * pre-step decision), `admit` (the `user/message` of what the decision entered, then the checkpoint flush) and
 * `endTurn`. `crashAfterAdmission` stops after `admit` (a process that died before its model request).
 * `followups` records each message handed with followup; `requests` what each step admitted. `onMaintenance`, when
 * set, runs once synchronously when the driver takes the Agent for maintenance, before its job runs.
 */
function fakeAgent(id, clock, bus, { createdAt = clock.now(), log = [] } = {}) {
  const listeners = new Map()
  const events = [...log]
  let seq = events.length
  let turn = 0
  let isBusy = false
  let inMaintenance = false
  let idleWaiters = []
  const session = { id, header: { createdAt }, snapshotEvents: () => [...events] }
  const nextTurn = []
  const stepQueue = []
  const local = (name) => [...(listeners.get(name) ?? [])]
  const emitLocal = (name, ...args) => Promise.all(local(name).map((fn) => fn(...args)))
  function releaseIdle() {
    if (isBusy || inMaintenance) return
    const waiters = idleWaiters
    idleWaiters = []
    for (const done of waiters) done()
  }
  const agent = {
    id, session, followups: [], requests: [], onMaintenance: undefined,
    get busy() { return isBusy },
    get status() { return isBusy ? DSH.running : DSH.idle },
    inbox: {
      nextTurn, nextStep: stepQueue,
      remove(messageId) {
        for (const queue of [nextTurn, stepQueue]) {
          const i = queue.findIndex((message) => message.id === messageId)
          if (i !== -1) { queue.splice(i, 1); return true }
        }
        return false
      },
    },
    ctx: {
      on(name, fn) {
        if (name === DSH.sessionEvent || name === DSH.sessionFlush) return bus.on(name, fn)
        if (!listeners.has(name)) listeners.set(name, new Set())
        listeners.get(name).add(fn)
        return () => listeners.get(name)?.delete(fn)
      },
    },
    runMaintenance(job) {
      if (isBusy || inMaintenance) throw new Error('fbtest: agent ' + id + ' is not idle')
      inMaintenance = true
      const hook = agent.onMaintenance
      agent.onMaintenance = undefined
      hook?.()
      return Promise.resolve().then(() => job(new AbortController().signal)).finally(() => { inMaintenance = false; releaseIdle() })
    },
    whenIdle() { return isBusy || inMaintenance ? new Promise((done) => idleWaiters.push(done)) : Promise.resolve() },
    send(message, target) { (target === DSH.nextTurn ? nextTurn : stepQueue).push(message); if (target === DSH.nextTurn) agent.followups.push(message) },
    followup(message) { nextTurn.push(message); agent.followups.push(message) },
    steer(message) { stepQueue.push(message) },
    inject(message) { stepQueue.push(message) },
    cancel() {},
    emit: emitLocal,
    setBusy() { isBusy = true; return emitLocal(DSH.status, { agent, status: DSH.running }) },
    setIdle() { isBusy = false; releaseIdle(); return emitLocal(DSH.status, { agent, status: DSH.idle }) },
    sessionEvent(type, data) {
      const entry = { type, seq: ++seq, time: clock.now(), data }
      events.push(entry)
      return bus.emit(DSH.sessionEvent, session, entry)
    },
    async claim(messages) {
      await agent.setBusy()
      turn += 1
      await agent.sessionEvent(DSH.turnStart, { turn })
      for (const message of messages) {
        agent.inbox.remove(message.id)
        await emitLocal(DSH.inboxClaimed, { agent, message, turn })
      }
      const payload = { agent, messages, turn, step: 1, signal: new AbortController().signal }
      const chain = local(DSH.preStep)
      const next = (i) => i < chain.length ? chain[i](payload, () => next(i + 1)) : Promise.resolve({ kind: DSH.enterStep, messages })
      return next(0)
    },
    async admit(decision) {
      const admitted = decision?.kind === DSH.enterStep ? decision.messages : []
      agent.requests.push(admitted)
      for (const entry of admitted) await agent.sessionEvent(DSH.userMessage, entry)
      await bus.emit(DSH.sessionFlush, session)
      return admitted
    },
    async endTurn(reason = DSH.completed) { await agent.sessionEvent(DSH.turnEnd, { turn, reason }); await agent.setIdle() },
    async completeTurn(messages) { const decision = await agent.claim(messages); const admitted = await agent.admit(decision); await agent.endTurn(); return { decision, admitted } },
    async crashAfterAdmission(messages) { const decision = await agent.claim(messages); return { decision, admitted: await agent.admit(decision) } },
  }
  return agent
}

/**
 * The board's held task port as Q04/L00 restates it: one row per task {taskSessionId, generation, open, closing?} (defaults: the
 * first generation, open), read on each call. `set` changes a row as a board commit would.
 */
function boardPort(rows) {
  const tasks = new Map(Object.entries(rows).map(([taskId, row]) => [taskId, { generation: GEN.first, open: true, ...row }]))
  return {
    tasks,
    taskSessionIdFor: (taskId) => tasks.get(taskId)?.taskSessionId ?? null,
    taskIdForSession(sessionId) { for (const [taskId, row] of tasks) if (row.taskSessionId === sessionId) return taskId; return null },
    taskStanding(taskId) { const row = tasks.get(taskId); return row ? { taskSessionId: row.taskSessionId, generation: row.generation, open: row.open, closing: row.closing === true } : null },
    set(taskId, change) { tasks.set(taskId, { generation: GEN.first, open: true, ...tasks.get(taskId), ...change }) },
  }
}
const portAB = () => boardPort({ [TASK.a]: { taskSessionId: SESSION.a }, [TASK.b]: { taskSessionId: SESSION.b } })

/**
 * One composed world over one storage root that survives restarts: real storage, queue, driver (activate through the
 * recipients, isDirectInput = native owner input, standing = recipients.standing as production wires it) and
 * recipients over a port holder and an archive registry. Each life binds a fresh main Agent. A plugin-origin source
 * view records every settlement with its REASON (`settles`). `standing`/`activate` override the driver's options.
 */
async function openWorld(t, { port, standing, activate } = {}) {
  const dirs = new TempDirsHelper()
  const root = dirs.make(WAKE.tempPrefix)
  const clock = fakeClock()
  const w = { clock, holder: { port, archived: new Set(), archivedFn: undefined }, settles: [], activations: [], mainActivations: [], life: undefined }
  const archived = (sessionId) => (w.holder.archivedFn ?? ((id) => w.holder.archived.has(id)))(sessionId)
  async function close() {
    const life = w.life
    w.life = undefined
    if (!life) return
    try { life.driver.close() } finally { try { await life.queue.close() } finally { await life.storage.ctx.fiber.dispose() } }
  }
  t.after(async () => { try { await close() } finally { await dirs.remove(root) } })
  async function open(beforeStart) {
    const bus = eventBus()
    const storage = await storageContext(root)
    const store = await openWakeStore(storage.ctx, storage.helpers)
    const queue = createWakeQueue({ store, now: clock.now, delaySeconds: () => CLOCK.delaySeconds })
    const main = fakeAgent(SESSION.main, clock, bus)
    let recipients
    const driver = createWakeDriver({
      queue, now: clock.now, timers: clock.timers, logger: SILENT, isDirectInput: isOwnerInput,
      activate: (target) => { w.activations.push(target); return activate ? activate(target, w) : recipients.activate(target) },
      standing: standing ?? ((target) => recipients.standing(target)),
    })
    recipients = createWakeRecipients({
      driver, queue, port: () => w.holder.port, logger: SILENT, archived,
      activateMain: async () => { w.mainActivations.push(clock.now()); return main },
    })
    driver.registerSource({
      origin: WAKE_ORIGIN.plugin, isCurrent: () => true,
      settle: (record, outcome, reason) => { w.settles.push({ key: record.key, sessionId: record.target.sessionId ?? null, outcome, reason: reason ?? null }) },
    })
    w.life = { storage, store, queue, driver, recipients, bus, main }
    driver.prepare(main, MAIN_TARGET)
    driver.bind(main, MAIN_TARGET)
    await beforeStart?.(w)
    await driver.start()
    await clock.flush()
    return w
  }
  Object.defineProperties(w, {
    queue: { get: () => w.life.queue }, driver: { get: () => w.life.driver }, recipients: { get: () => w.life.recipients },
    store: { get: () => w.life.store }, main: { get: () => w.life.main },
  })
  Object.assign(w, {
    agent: (id, opts) => fakeAgent(id, clock, w.life.bus, opts),
    /** A task Agent as task-session.js makes it: role setup prepares it, publication binds it. */
    task(id, opts) {
      const live = w.agent(id, opts)
      w.recipients.prepareTask(agentScope(), live)
      w.recipients.publishTask(live)
      return live
    },
    /** Stops this life (no turn end is seen: a crash) and opens the next over the same storage. */
    async restart(beforeStart) { await close(); return open(beforeStart) },
  })
  return open()
}

const dueAfter = (w) => w.clock.now() + CLOCK.windowMs
/** Keys of the durably pending records of a Session's lane (handed ones included). */
const storedKeys = (w, sessionId) => w.store.read().pending.filter((record) => record.target.sessionId === sessionId).map(({ key }) => key)
/** Keys the lane could hand now (pending and not handed). */
const eligibleKeys = (w, target) => w.queue.forTarget(target).pending().map(({ key }) => key)
const settlesOf = (w, key) => w.settles.filter((entry) => entry.key === key).map(({ outcome, reason }) => ({ outcome, reason }))
const RETIRED = Object.freeze([{ outcome: OUTCOME.dismissed, reason: REASON.deliveryRetired }])
const ADMITTED = Object.freeze([{ outcome: OUTCOME.admitted, reason: null }])
/** Where `key` is now, for a failure message: still pending (handed or not) and its terminal receipt, if any. */
const whereIs = (w, key) => textOf({ pending: w.store.read().pending.some((record) => record.key === key), terminal: w.store.read().terminal.filter((entry) => entry.key === key).map(({ outcome }) => outcome) })
async function assertRetired(w, keys, label) {
  await until(() => keys.every((key) => textOf(settlesOf(w, key)) === textOf(RETIRED)), REAL.writeBudgetMs)
  for (const key of keys) assert.deepEqual(settlesOf(w, key), RETIRED, label + ': ' + key + ' dismissed delivery-retired once; now ' + whereIs(w, key))
}
function assertAdmitted(w, keys, label) {
  for (const key of keys) assert.deepEqual(settlesOf(w, key), ADMITTED, label + ': ' + key + ' admitted once')
}
/** Every check point the driver re-reads a lane at, short of a turn: timer, recheck of all and of one, an idle edge. */
async function pokeLane(w, target, agent) {
  for (let i = 0; i < CLOCK.idleRounds; i += 1) {
    w.driver.recheck(target)
    w.driver.recheck()
    if (agent) await agent.setIdle()
    await w.clock.advance(WAKE_DRIVER.retryMs)
  }
  await sleep(REAL.writeQuietMs)
  await w.clock.flush()
}
/** A's awaiting continuation is gone (finished or dropped), observed once the driver's own write had time to land. */
async function assertNoContinuation(w, target, label) {
  await until(() => w.queue.forTarget(target).awaitingRequest() === undefined, REAL.writeBudgetMs)
  assert.equal(w.queue.forTarget(target).awaitingRequest(), undefined, label)
}
/** Task B's positive control: its wake, enqueued now, is handed once when due and admitted. */
async function controlB(w, B, label) {
  const key = marker('control-b-' + label)
  await w.recipients.enqueueForTask(TASK.b, wakeInput(key))
  await w.clock.advanceTo(dueAfter(w))
  const handed = B.followups.filter((message) => keysOf(message).includes(key))
  assert.equal(handed.length, 1, label + ': B is handed its own wake once')
  const { admitted } = await B.completeTurn([handed[0]])
  assert.deepEqual(admitted.flatMap(keysOf), [key], label + ': B admits it')
  await w.clock.flush()
  assertAdmitted(w, [key], label + ' B')
  return key
}
/** Nothing of `keys` reached main: no followup, no request text, no main activation. */
function assertMainUntouched(w, keys, label) {
  for (const key of keys) {
    assert.ok(!textOf(w.main.followups).includes(key), label + ': main was never handed ' + key)
    assert.ok(!textOf(w.main.requests).includes(key), label + ': main never admitted ' + key)
  }
  assert.deepEqual(storedKeys(w, undefined), [], label + ': no main record')
  assert.deepEqual(w.mainActivations, [], label + ': main was never activated')
}
/** A due handoff of `taskId`'s wake(s) to `agent`: enqueue, reach the deadline, answer the composite handed. */
async function handed(w, agent, taskId, keys) {
  await w.recipients.enqueueForTask(taskId, keys.map((key) => wakeInput(key)))
  await w.clock.advanceTo(dueAfter(w))
  const message = agent.followups.at(-1)
  assert.ok(message, 'precondition: ' + agent.id + ' was handed its wake')
  assert.deepEqual(keysOf(message).sort(), [...keys].sort(), 'precondition: the composite carries exactly ' + keys)
  return message
}

// ---------------------------------------------------------------------------------------------------------------
// Exported vocabulary

caseTest(ID, 'EX1', 'WAKE_DRIVER.standing names current/held/retired; WAKE_RECIPIENTS.reason names unavailable/unbound/closed/archived; REASON.deliveryRetired is delivery-retired', () => {
  assert.deepEqual({ ...STANDING }, { current: 'current', held: 'held', retired: 'retired' })
  assert.ok(Object.isFrozen(STANDING), 'the standing states are frozen')
  assert.deepEqual(Object.keys(WHY).sort(), ['archived', 'closed', 'unavailable', 'unbound'])
  const values = Object.values(WHY)
  assert.ok(values.every((value) => typeof value === 'string' && value.trim() !== ''), 'every reason is a non-blank string: ' + textOf(WHY))
  assert.equal(new Set(values).size, values.length, 'the four reasons are distinct')
  assert.equal(REASON.deliveryRetired, 'delivery-retired')
})

// ---------------------------------------------------------------------------------------------------------------
// recipients.standing: decision table over the port, its answers and the archive registry

const CURRENT = (generation, taskId = TASK.a) => ({ state: STANDING.current, reason: undefined, identity: { taskId, generation } })
const HELD = (reason) => ({ state: STANDING.held, reason, identity: undefined })
const RETIRED_UNBOUND = Object.freeze({ state: STANDING.retired, reason: WHY.unbound, identity: undefined })
/** The answer's observable fields (a missing field reads undefined), so extra bookkeeping never fails a row. */
const viewOf = (answer) => ({ state: answer?.state, reason: answer?.reason, identity: answer?.identity === undefined ? undefined : { taskId: answer.identity.taskId, generation: answer.identity.generation } })

/** A port whose session lookup answers `lookup` and whose taskStanding answers `standing` (functions), minus `omit`. */
function rowPort({ lookup = () => TASK.a, standing = () => ({ taskSessionId: SESSION.a, generation: GEN.first, open: true }), omit = [], extra = {} } = {}) {
  const port = { taskSessionIdFor: () => SESSION.a, taskIdForSession: lookup, taskStanding: standing, ...extra }
  for (const name of omit) delete port[name]
  return port
}
const standingOf = (change) => () => ({ taskSessionId: SESSION.a, generation: GEN.first, open: true, ...change })
const withoutField = (field) => () => { const answer = { taskSessionId: SESSION.a, generation: GEN.first, open: true }; delete answer[field]; return answer }
const throwing = (what) => () => { throw new Error('fbtest: ' + what + ' unreadable') }

const STANDING_ROWS = Object.freeze([
  // unavailable: no port that can answer
  { row: 'no port', port: () => undefined, expect: HELD(WHY.unavailable) },
  { row: 'port null', port: () => null, expect: HELD(WHY.unavailable) },
  { row: 'port without taskIdForSession', port: () => rowPort({ omit: ['taskIdForSession'] }), expect: HELD(WHY.unavailable) },
  { row: 'port without taskStanding (pre-Q04 board)', port: () => rowPort({ omit: ['taskStanding'] }), expect: HELD(WHY.unavailable) },
  { row: 'taskIdForSession not a function', port: () => rowPort({ lookup: TASK.a }), expect: HELD(WHY.unavailable) },
  { row: 'taskStanding not a function', port: () => rowPort({ standing: { taskSessionId: SESSION.a, generation: 1, open: true } }), expect: HELD(WHY.unavailable) },
  { row: 'taskIdForSession throws', port: () => rowPort({ lookup: throwing('lookup') }), expect: HELD(WHY.unavailable) },
  { row: 'taskStanding throws', port: () => rowPort({ standing: throwing('standing') }), expect: HELD(WHY.unavailable) },
  // unavailable: a task id that is not an id (EP: blank, non-strings, a promise)
  ...['', '   ', 42, true, {}, [TASK.a], undefined].map((taskId) => ({ row: 'taskIdForSession answers ' + textOf(taskId), port: () => rowPort({ lookup: () => taskId }), expect: HELD(WHY.unavailable) })),
  { row: 'taskIdForSession answers a promise', port: () => rowPort({ lookup: async () => TASK.a }), expect: HELD(WHY.unavailable) },
  // unavailable: a standing that is not an object (null is the unknown task: retired below)
  ...[undefined, 'standing', 7, true].map((answer) => ({ row: 'taskStanding answers ' + textOf(answer), port: () => rowPort({ standing: () => answer }), expect: HELD(WHY.unavailable) })),
  // generation: BVA around the safe integers; anything else malformed
  ...[null, '1', 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, -Number.MAX_SAFE_INTEGER - 1, 1n, {}].map((generation) => ({
    row: 'generation ' + String(generation) + ' (' + typeof generation + ')', port: () => rowPort({ standing: standingOf({ generation }) }), expect: HELD(WHY.unavailable),
  })),
  { row: 'generation absent', port: () => rowPort({ standing: withoutField('generation') }), expect: HELD(WHY.unavailable) },
  ...[0, -1, Number.MAX_SAFE_INTEGER, GEN.first, GEN.next, GEN.preset].map((generation) => ({ row: 'generation ' + generation + ' (safe integer)', port: () => rowPort({ standing: standingOf({ generation }) }), expect: CURRENT(generation) })),
  // open: only a boolean
  ...['true', 'false', 1, 0, null].map((open) => ({ row: 'open ' + textOf(open), port: () => rowPort({ standing: standingOf({ open }) }), expect: HELD(WHY.unavailable) })),
  { row: 'open absent', port: () => rowPort({ standing: withoutField('open') }), expect: HELD(WHY.unavailable) },
  // retired: the Session is not (or no longer) the task's
  { row: 'taskIdForSession null (unbound Session)', port: () => rowPort({ lookup: () => null }), expect: RETIRED_UNBOUND },
  { row: 'taskStanding null (unknown task)', port: () => rowPort({ standing: () => null }), expect: RETIRED_UNBOUND },
  { row: 'standing names another Session', port: () => rowPort({ standing: standingOf({ taskSessionId: SESSION.other }) }), expect: RETIRED_UNBOUND },
  { row: 'standing names no Session (unbound card)', port: () => rowPort({ standing: standingOf({ taskSessionId: null }) }), expect: RETIRED_UNBOUND },
  // held: closed or archived
  { row: 'open false (done, dropped or closing)', port: () => rowPort({ standing: standingOf({ open: false }) }), expect: HELD(WHY.closed) },
  { row: 'archived Session', port: () => rowPort(), archived: () => true, expect: HELD(WHY.archived) },
  { row: 'archive registry throws', port: () => rowPort(), archived: throwing('archive registry'), expect: HELD(WHY.unavailable) },
  // precedence (the listed order: unavailable, unbound, closed, archived)
  { row: 'open false and archived', port: () => rowPort({ standing: standingOf({ open: false }) }), archived: () => true, expect: HELD(WHY.closed) },
  { row: 'unbound Session and archived', port: () => rowPort({ lookup: () => null }), archived: () => true, expect: RETIRED_UNBOUND },
  { row: 'another Session and closed', port: () => rowPort({ standing: standingOf({ taskSessionId: SESSION.other, open: false }) }), expect: RETIRED_UNBOUND },
  { row: 'malformed generation and closed', port: () => rowPort({ standing: standingOf({ generation: '2', open: false }) }), expect: HELD(WHY.unavailable) },
  // current
  { row: 'bound, open, not archived', port: () => rowPort(), archived: () => false, expect: CURRENT(GEN.first) },
])

caseTest(ID, 'ST1', 'standing(task target) decision table: unavailable / unbound / closed / archived / current rows, with the identity of a current one', async (t) => {
  const w = await openWorld(t)
  for (const { row, port, archived, expect } of STANDING_ROWS) {
    w.holder.port = port()
    w.holder.archivedFn = archived
    let answer
    assert.doesNotThrow(() => { answer = w.recipients.standing(TARGET.a) }, row + ': standing never throws')
    assert.deepEqual(viewOf(answer), expect, row)
  }
})

caseTest(ID, 'ST2', 'standing(main) is current with no identity, whatever the port and the archive registry say', async (t) => {
  const w = await openWorld(t)
  for (const [label, port] of [['no port', undefined], ['throwing port', rowPort({ lookup: throwing('lookup'), standing: throwing('standing') })], ['bound port', portAB()]]) {
    w.holder.port = port
    w.holder.archivedFn = throwing('archive registry')
    assert.deepEqual(viewOf(w.recipients.standing(MAIN_TARGET)), { state: STANDING.current, reason: undefined, identity: undefined }, label)
  }
})

caseTest(ID, 'ST3', 'standing asks the board by the target\'s Session and that Session\'s task, the archive registry by the Session id; the default registry never archives', async (t) => {
  const w = await openWorld(t)
  const asked = { lookup: [], standing: [], archived: [] }
  w.holder.port = rowPort({
    lookup: (sessionId) => { asked.lookup.push(sessionId); return TASK.a },
    standing: (taskId) => { asked.standing.push(taskId); return { taskSessionId: SESSION.a, generation: GEN.preset, open: true } },
  })
  w.holder.archivedFn = (sessionId) => { asked.archived.push(sessionId); return false }
  assert.deepEqual(viewOf(w.recipients.standing(TARGET.a)), CURRENT(GEN.preset))
  assert.ok(asked.lookup.length > 0 && asked.lookup.every((id) => id === SESSION.a), 'taskIdForSession(target Session): ' + textOf(asked.lookup))
  assert.ok(asked.standing.length > 0 && asked.standing.every((id) => id === TASK.a), 'taskStanding(its task): ' + textOf(asked.standing))
  assert.ok(asked.archived.every((id) => id === SESSION.a), 'archived(target Session): ' + textOf(asked.archived))

  // createWakeRecipients without an archived option: never archived.
  const recipients = createWakeRecipients({ driver: w.driver, queue: w.queue, port: () => portAB(), activateMain: async () => w.main, logger: SILENT })
  assert.deepEqual(viewOf(recipients.standing(TARGET.a)), CURRENT(GEN.first), 'default registry: current')
  assert.deepEqual(viewOf(recipients.standing(TARGET.b)), CURRENT(GEN.first, TASK.b))
})

caseTest(ID, 'ST4', 'standing follows the board at each call: current -> next generation -> closed -> rebound (retired) -> port withdrawn (unavailable) -> archived', async (t) => {
  const w = await openWorld(t)
  const port = portAB()
  w.holder.port = port
  assert.deepEqual(viewOf(w.recipients.standing(TARGET.a)), CURRENT(GEN.first))
  port.set(TASK.a, { generation: GEN.next })
  assert.deepEqual(viewOf(w.recipients.standing(TARGET.a)), CURRENT(GEN.next), 'a reopen\'s generation is read at the next call')
  port.set(TASK.a, { open: false })
  assert.deepEqual(viewOf(w.recipients.standing(TARGET.a)), HELD(WHY.closed))
  port.set(TASK.a, { open: true, taskSessionId: SESSION.a2 })
  assert.deepEqual(viewOf(w.recipients.standing(TARGET.a)), RETIRED_UNBOUND, 'the old Session after a rebinding')
  assert.deepEqual(viewOf(w.recipients.standing(TARGET.a2)), CURRENT(GEN.next), 'the replacement Session is the task\'s now')
  assert.deepEqual(viewOf(w.recipients.standing(TARGET.b)), CURRENT(GEN.first, TASK.b), 'B is unaffected by A')
  w.holder.port = undefined
  assert.deepEqual(viewOf(w.recipients.standing(TARGET.a2)), HELD(WHY.unavailable))
  w.holder.port = port
  w.holder.archived.add(SESSION.a2)
  assert.deepEqual(viewOf(w.recipients.standing(TARGET.a2)), HELD(WHY.archived))
  assert.deepEqual(viewOf(w.recipients.standing(TARGET.b)), CURRENT(GEN.first, TASK.b))
})

// ---------------------------------------------------------------------------------------------------------------
// enqueueForTask: the delivery stamp and its refusals

caseTest(ID, 'EQ1', 'enqueueForTask stamps each stored record with delivery {taskId, generation} read from taskStanding (single input and array; preset generation)', async (t) => {
  const w = await openWorld(t)
  const port = portAB()
  port.set(TASK.a, { generation: GEN.preset })
  w.holder.port = port
  const keys = { one: marker('stamp-one'), many: [marker('stamp-1'), marker('stamp-2')], b: marker('stamp-b') }
  await w.recipients.enqueueForTask(TASK.a, wakeInput(keys.one))
  await w.recipients.enqueueForTask(TASK.a, keys.many.map((key) => wakeInput(key)))
  await w.recipients.enqueueForTask(TASK.b, [wakeInput(keys.b)])
  const a = w.queue.forTarget(TARGET.a).pending()
  assert.deepEqual(a.map(({ key }) => key), [keys.one, ...keys.many])
  for (const record of a) assert.deepEqual({ ...record.delivery }, { taskId: TASK.a, generation: GEN.preset }, record.key + ' stamped with A\'s identity')
  const b = w.queue.forTarget(TARGET.b).pending()
  assert.deepEqual(b.map(({ key }) => key), [keys.b])
  assert.deepEqual({ ...b[0].delivery }, { taskId: TASK.b, generation: GEN.first })
  // The stamp is durable: it is in the stored state too.
  for (const record of w.store.read().pending) assert.equal(typeof record.delivery?.generation, 'number', record.key + ' durable stamp')
})

caseTest(ID, 'EQ2', 'enqueueForTask accepts a closed (open false) task: recorded and stamped; only its delivery is held', async (t) => {
  const w = await openWorld(t)
  const port = portAB()
  port.set(TASK.a, { open: false })
  w.holder.port = port
  const key = marker('closed-enqueue')
  await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
  const [record] = w.queue.forTarget(TARGET.a).pending()
  assert.equal(record?.key, key)
  assert.deepEqual({ ...record.delivery }, { taskId: TASK.a, generation: GEN.first })
})

/** Rows of enqueueForTask's new refusals, over a task whose binding is valid (taskSessionIdFor answers SESSION.a). */
const STAMP_ROWS = Object.freeze([
  { row: 'port without taskStanding', port: () => rowPort({ omit: ['taskStanding'] }), code: WAKE_REFUSAL.unavailable },
  { row: 'taskStanding not a function', port: () => rowPort({ standing: 'standing' }), code: WAKE_REFUSAL.unavailable },
  { row: 'taskStanding throws', port: () => rowPort({ standing: throwing('standing') }), code: WAKE_REFUSAL.unavailable },
  { row: 'taskStanding null', port: () => rowPort({ standing: () => null }), code: WAKE_REFUSAL.unavailable },
  ...[undefined, 'standing', 7].map((answer) => ({ row: 'taskStanding answers ' + textOf(answer), port: () => rowPort({ standing: () => answer }), code: WAKE_REFUSAL.unavailable })),
  ...['1', 1.5, Number.NaN, null].map((generation) => ({ row: 'generation ' + String(generation), port: () => rowPort({ standing: standingOf({ generation }) }), code: WAKE_REFUSAL.unavailable })),
  { row: 'generation absent', port: () => rowPort({ standing: withoutField('generation') }), code: WAKE_REFUSAL.unavailable },
  { row: 'open not boolean', port: () => rowPort({ standing: standingOf({ open: 'true' }) }), code: WAKE_REFUSAL.unavailable },
  { row: 'standing names another Session than the binding', port: () => rowPort({ standing: standingOf({ taskSessionId: SESSION.other }) }), code: WAKE_REFUSAL.unavailable },
  { row: 'standing names no Session while the binding names one', port: () => rowPort({ standing: standingOf({ taskSessionId: null }) }), code: WAKE_REFUSAL.unavailable },
])

caseTest(ID, 'EQ3', 'enqueueForTask refusal table: a standing the board cannot give is wake-unavailable; an input with its own delivery is wake-invalid; all or none, never main', async (t) => {
  const w = await openWorld(t)
  const before = textOf(w.store.read())
  for (const { row, port, code } of STAMP_ROWS) {
    w.holder.port = port()
    const key = marker('refused')
    await assert.rejects(w.recipients.enqueueForTask(TASK.a, wakeInput(key)), isRefusal(code, row + ' single'))
    await assert.rejects(w.recipients.enqueueForTask(TASK.a, [wakeInput(key + ':1'), wakeInput(key + ':2')]), isRefusal(code, row + ' array'))
    assert.equal(textOf(w.store.read()), before, row + ': nothing recorded anywhere')
  }
  w.holder.port = portAB()
  const own = [{ taskId: TASK.a, generation: GEN.first }, { taskId: TASK.b, generation: GEN.next }, null, 'delivery', {}]
  for (const delivery of own) {
    const key = marker('own-delivery')
    await assert.rejects(w.recipients.enqueueForTask(TASK.a, wakeInput(key, { delivery })), isRefusal(WAKE_REFUSAL.invalid, 'own delivery ' + textOf(delivery)))
    await assert.rejects(w.recipients.enqueueForTask(TASK.a, [wakeInput(key + ':ok'), wakeInput(key, { delivery })]), isRefusal(WAKE_REFUSAL.invalid, 'array with own delivery ' + textOf(delivery)))
    assert.equal(textOf(w.store.read()), before, 'own delivery ' + textOf(delivery) + ': nothing recorded')
  }
  await w.clock.flush()
  assertMainUntouched(w, [], 'refusals')
})

// ---------------------------------------------------------------------------------------------------------------
// Acceptance Q04-1..3

caseTest(ID, 'Q04-1', 'A\'s batch is handed, then A\'s task is rebound to another Session before pre-step: the old Session, the replacement and main get nothing (stripped, dismissed delivery-retired); B is admitted', async (t) => {
  const w = await openWorld(t, { port: portAB() })
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b)
  const m = { a: marker('A'), b: marker('B') }
  await w.recipients.enqueueForTask(TASK.a, wakeInput(m.a))
  await w.recipients.enqueueForTask(TASK.b, wakeInput(m.b))
  await w.clock.advanceTo(dueAfter(w))
  assert.deepEqual(A.followups.map(keysOf), [[m.a]], 'A\'s batch was taken and handed')
  assert.deepEqual(B.followups.map(keysOf), [[m.b]])

  // Paused here (handed, not yet admitted): the board moves task A to a new Session, which is published.
  w.holder.port.set(TASK.a, { taskSessionId: SESSION.a2 })
  const A2 = w.task(SESSION.a2)
  await w.clock.flush()

  // Released: A's turn claims the handed message; pre-step re-checks and strips it.
  const outA = await A.completeTurn([A.followups[0]])
  assert.equal(outA.decision?.kind, WAKE_DRIVER.reject.kind, 'A\'s step carried nothing else: rejected')
  assert.deepEqual(outA.admitted, [], 'A admitted nothing')
  const outB = await B.completeTurn([B.followups[0]])
  assert.deepEqual(outB.admitted.flatMap(keysOf), [m.b], 'B\'s valid batch is admitted normally')
  await pokeLane(w, TARGET.a, A)
  await pokeLane(w, TARGET.a2, A2)

  await assertRetired(w, [m.a], 'Q04-1 A')
  assertAdmitted(w, [m.b], 'Q04-1 B')
  assert.deepEqual(storedKeys(w, SESSION.a), [], 'nothing of A is left pending')
  assert.deepEqual(storedKeys(w, SESSION.a2), [], 'nothing moved to the replacement lane')
  assert.equal(A.followups.length, 1, 'the old Session is never handed it again')
  assert.equal(A2.followups.length, 0, 'the replacement Session gets nothing of the old event')
  assert.ok(!textOf(A2.requests).includes(m.a) && !textOf(A.requests).includes(m.a), 'no Session admitted the event')
  assertMainUntouched(w, [m.a], 'Q04-1')
  await controlB(w, B, 'Q04-1 after')
})

caseTest(ID, 'Q04-2a', 'same Session, next generation: an old-generation batch handed before the bump is stripped and dismissed at pre-step; a new event of the current generation is delivered', async (t) => {
  const w = await openWorld(t, { port: portAB() })
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b)
  const old = marker('A-gen1')
  const message = await handed(w, A, TASK.a, [old])
  w.holder.port.set(TASK.a, { generation: GEN.next })
  const out = await A.completeTurn([message])
  assert.equal(out.decision?.kind, WAKE_DRIVER.reject.kind, 'the old-generation claim is stripped: rejected')
  assert.deepEqual(out.admitted, [])
  await pokeLane(w, TARGET.a, A)
  await assertRetired(w, [old], 'Q04-2a old')
  assert.equal(A.followups.length, 1, 'the old member is never handed again')

  const fresh = marker('A-gen2')
  const next = await handed(w, A, TASK.a, [fresh])
  const admitted = await A.completeTurn([next])
  assert.deepEqual(admitted.admitted.flatMap(keysOf), [fresh], 'the current generation\'s event is delivered')
  await w.clock.flush()
  assertAdmitted(w, [fresh], 'Q04-2a new')
  assertMainUntouched(w, [old, fresh], 'Q04-2a')
  await controlB(w, B, 'Q04-2a')
})

caseTest(ID, 'Q04-2a\'', 'old-generation members given back to pending (held at pre-step, then reopened under the next generation) start nothing: dismissed, never re-handed; a new event is delivered', async (t) => {
  const w = await openWorld(t, { port: portAB() })
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b)
  const old = [marker('A-old-1'), marker('A-old-2')]
  const message = await handed(w, A, TASK.a, old)
  const due = w.clock.now()
  w.holder.port.set(TASK.a, { open: false })
  const out = await A.completeTurn([message])
  assert.equal(out.decision?.kind, WAKE_DRIVER.reject.kind, 'held at pre-step: the lone handed message is stripped')
  await w.clock.flush()
  assert.deepEqual(eligibleKeys(w, TARGET.a).sort(), [...old].sort(), 'held: the members went back to pending')
  for (const record of w.queue.forTarget(TARGET.a).pending()) assert.equal(record.dueAtMs, due, record.key + ' keeps its stored deadline')
  assert.deepEqual(old.flatMap((key) => settlesOf(w, key)), [], 'held: nothing settled')

  w.holder.port.set(TASK.a, { open: true, generation: GEN.next })
  await pokeLane(w, TARGET.a, A)
  await assertRetired(w, old, 'Q04-2a\' given back')
  assert.equal(A.followups.length, 1, 'no old member was handed again')
  assert.deepEqual(storedKeys(w, SESSION.a), [])

  const fresh = marker('A-gen2')
  const next = await handed(w, A, TASK.a, [fresh])
  assert.deepEqual((await A.completeTurn([next])).admitted.flatMap(keysOf), [fresh])
  await w.clock.flush()
  assertAdmitted(w, [fresh], 'Q04-2a\' new')
  assertMainUntouched(w, [...old, fresh], 'Q04-2a\'')
  await controlB(w, B, 'Q04-2a\'')
})

/**
 * First life: A and B each admit a handed wake and the process dies before the model request, so each lane keeps an
 * awaiting continuation. Answers the handed messages, the continuation requests and the Agents' identities.
 */
async function crashWithContinuations(w) {
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b)
  const keys = { a: marker('cont-A'), b: marker('cont-B') }
  await w.recipients.enqueueForTask(TASK.a, wakeInput(keys.a))
  await w.recipients.enqueueForTask(TASK.b, wakeInput(keys.b))
  await w.clock.advanceTo(dueAfter(w))
  const [fa] = A.followups
  const [fb] = B.followups
  assert.deepEqual([keysOf(fa), keysOf(fb)], [[keys.a], [keys.b]], 'precondition: both handed')
  assert.deepEqual((await A.crashAfterAdmission([fa])).admitted.flatMap(keysOf), [keys.a])
  assert.deepEqual((await B.crashAfterAdmission([fb])).admitted.flatMap(keysOf), [keys.b])
  await w.clock.flush()
  const requests = { a: w.queue.forTarget(TARGET.a).awaitingRequest(), b: w.queue.forTarget(TARGET.b).awaitingRequest() }
  assert.equal(requests.a?.messageId, fa.id, 'A awaits its model request')
  assert.equal(requests.b?.messageId, fb.id, 'B awaits its model request')
  assert.deepEqual({ ...requests.a.delivery }, { taskId: TASK.a, generation: GEN.first }, 'A\'s continuation carries the identity it was claimed under')
  assert.deepEqual({ ...requests.b.delivery }, { taskId: TASK.b, generation: GEN.first })
  assertAdmitted(w, [keys.a, keys.b], 'first life')
  const again = (agent) => ({ createdAt: agent.session.header.createdAt, log: agent.session.snapshotEvents() })
  return { keys, fa, fb, requests: structuredClone(requests), life: { a: again(A), b: again(B) } }
}

/** The next life over the same storage with A's and B's Sessions published again (same ids and creation times). */
async function restartWith(w, first) {
  const agents = {}
  await w.restart((next) => {
    agents.A = next.task(SESSION.a, first.life.a)
    agents.B = next.task(SESSION.b, first.life.b)
  })
  await pokeLane(w, TARGET.a, undefined)
  return agents
}

function assertResumedOnce(agent, message, label) {
  const resumes = agent.followups.filter(isResume)
  assert.equal(resumes.length, 1, label + ': one resume input')
  assert.equal(resumes[0].id, WAKE_DRIVER.resumePrefix + message.id, label + ': it resumes its own continuation')
}

caseTest(ID, 'Q04-2b', 'same Session, next generation, restart: the old continuation is dropped (no resume input, no turn); B resumes its own; a new event of the current generation is delivered', async (t) => {
  const w = await openWorld(t, { port: portAB() })
  const first = await crashWithContinuations(w)
  w.holder.port.set(TASK.a, { generation: GEN.next })
  const { A, B } = await restartWith(w, first)

  assert.equal(A.followups.length, 0, 'no resume input and no wake for the old generation')
  assert.deepEqual(A.inbox.nextTurn, [], 'A\'s inbox holds nothing that would start a turn')
  await assertNoContinuation(w, TARGET.a, 'the old continuation is dropped')
  assertResumedOnce(B, first.fb, 'B (control)')
  assertMainUntouched(w, [first.keys.a], 'Q04-2b')

  const fresh = marker('A-gen2-after-restart')
  const message = await handed(w, A, TASK.a, [fresh])
  const { admitted } = await A.crashAfterAdmission([message])
  assert.deepEqual(admitted.flatMap(keysOf), [fresh], 'the current generation\'s event is delivered')
  await w.clock.flush()
  assertAdmitted(w, [fresh], 'Q04-2b new')
  assert.deepEqual({ ...w.queue.forTarget(TARGET.a).awaitingRequest()?.delivery }, { taskId: TASK.a, generation: GEN.next }, 'the new continuation carries the current identity')
  assert.equal(A.followups.filter(isResume).length, 0, 'still no resume of the old continuation')
})

for (const [variant, hold, release, reason] of [
  ['closing', (w) => w.holder.port.set(TASK.a, { open: false }), (w) => w.holder.port.set(TASK.a, { open: true }), WHY.closed],
  ['archived', (w) => w.holder.archived.add(SESSION.a), (w) => w.holder.archived.delete(SESSION.a), WHY.archived],
]) {
  caseTest(ID, 'Q04-3 ' + variant, 'a taken task becomes ' + variant + ', then a pending continuation is recovered at restart: no wake input, no turn, no request, never main; the continuation stays until the task is current again', async (t) => {
    const w = await openWorld(t, { port: portAB() })
    const first = await crashWithContinuations(w)
    hold(w)
    const { A, B } = await restartWith(w, first)
    assert.deepEqual(viewOf(w.recipients.standing(TARGET.a)), HELD(reason), 'precondition: A is held ' + reason)

    assert.equal(A.followups.length, 0, 'held: no resume input, no wake')
    assert.deepEqual(A.inbox.nextTurn, [], 'held: nothing in A\'s inbox')
    assert.deepEqual(A.requests, [], 'held: no turn, no request')
    assert.deepEqual(w.queue.forTarget(TARGET.a).awaitingRequest(), first.requests.a, 'held: the continuation is kept as it was')
    assert.ok(!w.activations.some((target) => target.sessionId === SESSION.a), 'held: A was never activated')
    assertMainUntouched(w, [first.keys.a], 'Q04-3 ' + variant)
    assertResumedOnce(B, first.fb, 'B (control)')

    // State transition: held -> current (same identity): the kept continuation resumes, once.
    release(w)
    await pokeLane(w, TARGET.a, A)
    assertResumedOnce(A, first.fa, 'A once current again')
    assert.equal(A.followups.length, 1, 'nothing but the resume')
    assert.equal(w.main.followups.length, 0)
  })
}

for (const [variant, change, release] of [
  ['held (closed)', (w) => w.holder.port.set(TASK.a, { open: false }), (w) => w.holder.port.set(TASK.a, { open: true })],
  ['retired (rebound)', (w) => w.holder.port.set(TASK.a, { taskSessionId: SESSION.a2 }), undefined],
  ['stale (next generation)', (w) => w.holder.port.set(TASK.a, { generation: GEN.next }), undefined],
]) {
  caseTest(ID, 'RS ' + variant, 'a resume input handed at restart reaches pre-step while A is ' + variant + ': stripped (rejected, the turn ends blocked); the continuation is ' + (release ? 'kept and, once current again, resumed exactly once' : 'dropped and never resumed'), async (t) => {
    const w = await openWorld(t, { port: portAB() })
    const first = await crashWithContinuations(w)
    const { A, B } = await restartWith(w, first)
    assertResumedOnce(A, first.fa, 'precondition: A was handed its resume input')
    assertResumedOnce(B, first.fb, 'B (control)')
    const [resume] = A.followups
    change(w)
    const decision = await A.claim([resume])
    assert.equal(decision?.kind, WAKE_DRIVER.reject.kind, 'the lone resume input is stripped: rejected')
    assert.deepEqual(await A.admit(decision), [], 'nothing entered')
    await A.endTurn(DSH.blocked)
    await pokeLane(w, TARGET.a, A)
    assert.equal(A.followups.length, 1, 'no further resume or wake while ' + variant)
    assertMainUntouched(w, [first.keys.a], 'RS ' + variant)
    if (!release) {
      await assertNoContinuation(w, TARGET.a, variant + ': the continuation is dropped')
      return
    }
    assert.deepEqual(w.queue.forTarget(TARGET.a).awaitingRequest(), first.requests.a, 'held: the continuation is kept after the blocked turn')
    release(w)
    await pokeLane(w, TARGET.a, A)
    const resumes = A.followups.filter(isResume)
    assert.equal(resumes.length, 2, 'current again: resumed exactly once more')
    assert.equal(resumes[1].id, WAKE_DRIVER.resumePrefix + first.fa.id, 'the same continuation')
    const { admitted } = await A.completeTurn([resumes[1]])
    assert.deepEqual(admitted.map(({ id }) => id), [resumes[1].id], 'the resume input enters')
    await assertNoContinuation(w, TARGET.a, 'finished by the resumed turn')
    await pokeLane(w, TARGET.a, A)
    assert.equal(A.followups.filter(isResume).length, 2, 'never resumed again')
    assert.equal(w.main.followups.length, 0)
  })
}

// ---------------------------------------------------------------------------------------------------------------
// Lane checks: held, retired and identity mismatch at the timer, queue change, bind, idle edge and recheck

for (const [variant, hold, release] of [
  ['closed', (w) => w.holder.port.set(TASK.a, { open: false }), (w) => w.holder.port.set(TASK.a, { open: true })],
  ['archived', (w) => w.holder.archived.add(SESSION.a), (w) => w.holder.archived.delete(SESSION.a)],
  // The board cannot say whose Session A is (its lookup throws for A alone); enqueueing for the task still works.
  ['unavailable', (w) => {
    const saved = w.holder.saved = w.holder.port
    w.holder.port = { ...saved, taskIdForSession: (sessionId) => (sessionId === SESSION.a ? throwing('lookup')() : saved.taskIdForSession(sessionId)) }
  }, (w) => { w.holder.port = w.holder.saved }],
]) {
  caseTest(ID, 'LC-held ' + variant, 'held (' + variant + ') at every lane check: no activation, no hand-over, no settlement, stored deadlines kept, main and B unaffected; released, A gets all of it once', async (t) => {
    const w = await openWorld(t, { port: portAB() })
    const B = w.task(SESSION.b)
    const keys = [marker('held-1'), marker('held-2')]
    await w.recipients.enqueueForTask(TASK.a, wakeInput(keys[0]))
    const due = w.queue.forTarget(TARGET.a).pending()[0].dueAtMs
    hold(w)
    // Cold lane, past due: a timer check, recheck() and recheck(A).
    await w.clock.advanceTo(due)
    await pokeLane(w, TARGET.a, undefined)
    assert.ok(!w.activations.some((target) => target.sessionId === SESSION.a), 'held: A is never activated')
    // A queue change for A while held.
    await w.recipients.enqueueForTask(TASK.a, wakeInput(keys[1]))
    // A's Session is published (bind) and goes idle (idle edge).
    const A = w.task(SESSION.a)
    await pokeLane(w, TARGET.a, A)
    await w.clock.advance(CLOCK.windowMs * 2)

    assert.equal(A.followups.length, 0, 'held: nothing handed to A')
    assert.deepEqual(eligibleKeys(w, TARGET.a), keys, 'held: both records pending and not handed')
    assert.equal(w.queue.forTarget(TARGET.a).pending()[0].dueAtMs, due, 'held: the stored deadline is kept')
    assert.deepEqual(keys.flatMap((key) => settlesOf(w, key)), [], 'held: nothing settled')
    assert.ok(!w.activations.some((target) => target.sessionId === SESSION.a), 'held: A is never activated')
    assertMainUntouched(w, keys, 'held ' + variant)
    await controlB(w, B, 'held ' + variant)

    release(w)
    w.driver.recheck(TARGET.a)
    await w.clock.flush()
    assert.equal(A.followups.length, 1, 'released: A is handed once')
    assert.deepEqual(keysOf(A.followups[0]).sort(), [...keys].sort())
    assert.deepEqual((await A.completeTurn([A.followups[0]])).admitted.flatMap(keysOf).sort(), [...keys].sort())
    await w.clock.flush()
    assertAdmitted(w, keys, 'released ' + variant)
  })
}

caseTest(ID, 'LC-retired', 'retired at a lane check (A\'s task rebound before its records are due): they are dismissed delivery-retired, never handed to A, the replacement or main; B unaffected', async (t) => {
  const w = await openWorld(t, { port: portAB() })
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b)
  const keys = [marker('retired-1'), marker('retired-2')]
  await w.recipients.enqueueForTask(TASK.a, keys.map((key) => wakeInput(key)))
  const due = dueAfter(w)
  w.holder.port.set(TASK.a, { taskSessionId: SESSION.a2 })
  const A2 = w.task(SESSION.a2)
  await w.clock.advanceTo(due)
  await pokeLane(w, TARGET.a, A)
  await assertRetired(w, keys, 'LC-retired')
  assert.deepEqual(storedKeys(w, SESSION.a), [])
  assert.deepEqual(storedKeys(w, SESSION.a2), [])
  assert.equal(A.followups.length, 0, 'never handed to the old Session')
  assert.equal(A2.followups.length, 0, 'never handed to the replacement')
  assertMainUntouched(w, keys, 'LC-retired')
  await controlB(w, B, 'LC-retired')
  // The replacement Session is the task's now: a new event for the task goes there.
  const fresh = marker('replacement')
  const message = await handed(w, A2, TASK.a, [fresh])
  assert.deepEqual((await A2.completeTurn([message])).admitted.flatMap(keysOf), [fresh])
  assert.equal(A.followups.length, 0)
})

caseTest(ID, 'LC-stamp', 'current lane with records of two identities: only the current generation\'s are handed; the older ones, and ones stamped for another task, are dismissed delivery-retired', async (t) => {
  const w = await openWorld(t, { port: portAB() })
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b)
  const old = marker('gen1')
  await w.recipients.enqueueForTask(TASK.a, wakeInput(old))
  w.holder.port.set(TASK.a, { generation: GEN.next })
  const current = marker('gen2')
  const message = await handed(w, A, TASK.a, [current])
  assert.ok(!keysOf(message).includes(old), 'the older generation is never handed')
  assert.deepEqual((await A.completeTurn([message])).admitted.flatMap(keysOf), [current])
  await w.clock.flush()
  assertAdmitted(w, [current], 'LC-stamp current')
  await assertRetired(w, [old], 'LC-stamp old generation')

  // Session A now belongs to task C (A moved elsewhere): A's stamped records are retired, C's are delivered on the lane.
  const forA = marker('for-task-A')
  await w.recipients.enqueueForTask(TASK.a, wakeInput(forA))
  w.holder.port.set(TASK.a, { taskSessionId: SESSION.a2 })
  w.holder.port.set(TASK.c, { taskSessionId: SESSION.a, generation: GEN.first })
  const forC = marker('for-task-C')
  const next = await handed(w, A, TASK.c, [forC])
  assert.ok(!keysOf(next).includes(forA), 'a record stamped for another task is never handed')
  assert.deepEqual((await A.completeTurn([next])).admitted.flatMap(keysOf), [forC])
  await w.clock.flush()
  await assertRetired(w, [forA], 'LC-stamp other task')
  assertAdmitted(w, [forC], 'LC-stamp task C')
  assertMainUntouched(w, [old, forA], 'LC-stamp')
  await controlB(w, B, 'LC-stamp')
})

// ---------------------------------------------------------------------------------------------------------------
// The maintenance job re-checks right before followup

for (const [variant, change, expectRetired] of [
  ['closed', (w) => w.holder.port.set(TASK.a, { open: false }), false],
  ['archived', (w) => w.holder.archived.add(SESSION.a), false],
  ['rebound', (w) => w.holder.port.set(TASK.a, { taskSessionId: SESSION.a2 }), true],
  ['next generation', (w) => w.holder.port.set(TASK.a, { generation: GEN.next }), true],
]) {
  caseTest(ID, 'MJ ' + variant, 'the standing changes (' + variant + ') between the lane check and the maintenance job: nothing is handed; the records ' + (expectRetired ? 'are dismissed delivery-retired' : 'stay pending'), async (t) => {
    const w = await openWorld(t, { port: portAB() })
    const A = w.task(SESSION.a)
    const B = w.task(SESSION.b)
    const key = marker('mj-' + variant)
    await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
    const due = dueAfter(w)
    let taken = 0
    A.onMaintenance = () => { taken += 1; change(w) }
    await w.clock.advanceTo(due)
    assert.equal(taken, 1, 'precondition: the lane check judged A current and took A for maintenance')
    await w.clock.flush()
    assert.equal(A.followups.length, 0, 'the job re-checked: nothing handed')
    assert.deepEqual(A.inbox.nextTurn, [])
    if (expectRetired) {
      await pokeLane(w, TARGET.a, A)
      await assertRetired(w, [key], 'MJ ' + variant)
      assert.deepEqual(storedKeys(w, SESSION.a), [])
    } else {
      assert.deepEqual(eligibleKeys(w, TARGET.a), [key], 'held: pending and not handed')
      assert.equal(w.queue.forTarget(TARGET.a).pending()[0].dueAtMs, due, 'held: the stored deadline is kept')
      assert.deepEqual(settlesOf(w, key), [])
    }
    assert.equal(A.followups.length, 0)
    assertMainUntouched(w, [key], 'MJ ' + variant)
    await controlB(w, B, 'MJ ' + variant)
  })
}

// ---------------------------------------------------------------------------------------------------------------
// Pre-step: a handed message with other input; direct owner input

caseTest(ID, 'PS-held', 'L00: held at pre-step with the owner\'s input in the same step: the handed message is stripped (members back to pending) and the owner input is refused too; the step is rejected and nothing enters; B continues', async (t) => {
  const w = await openWorld(t, { port: portAB() })
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b)
  const key = marker('ps-held')
  const message = await handed(w, A, TASK.a, [key])
  w.holder.port.set(TASK.a, { open: false })
  const input = ownerInput('owner says ' + marker('owner'))
  const { decision, admitted } = await A.completeTurn([message, input])
  assert.equal(decision?.kind, WAKE_DRIVER.reject.kind, 'held task lane: the owner input is refused too; pre-step rejects')
  assert.deepEqual(admitted, [], 'nothing entered')
  await w.clock.flush()
  assert.deepEqual(eligibleKeys(w, TARGET.a), [key], 'the stripped member is pending again')
  assert.deepEqual(settlesOf(w, key), [], 'held: nothing settled')
  assertMainUntouched(w, [key], 'PS-held')
  await controlB(w, B, 'PS-held')
})

caseTest(ID, 'PS-retired', 'L00: retired at pre-step with the owner\'s input in the same step: the handed message is stripped and its members dismissed delivery-retired, and the owner input is refused too (step rejected, nothing enters)', async (t) => {
  const w = await openWorld(t, { port: portAB() })
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b)
  const key = marker('ps-retired')
  const message = await handed(w, A, TASK.a, [key])
  w.holder.port.set(TASK.a, { taskSessionId: SESSION.a2 })
  const input = ownerInput('owner says ' + marker('owner'))
  const { decision, admitted } = await A.completeTurn([message, input])
  assert.equal(decision?.kind, WAKE_DRIVER.reject.kind, 'retired task lane: the owner input is refused too; pre-step rejects')
  assert.deepEqual(admitted, [], 'nothing entered')
  await w.clock.flush()
  await assertRetired(w, [key], 'PS-retired')
  assert.deepEqual(storedKeys(w, SESSION.a), [])
  assertMainUntouched(w, [key], 'PS-retired')
  await controlB(w, B, 'PS-retired')
})

caseTest(ID, 'PS-held-alone', 'held at pre-step, the handed message alone: rejected, members back to pending with their deadline; once current, handed again and admitted once', async (t) => {
  const w = await openWorld(t, { port: portAB() })
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b)
  const key = marker('ps-alone')
  const message = await handed(w, A, TASK.a, [key])
  const due = w.clock.now()
  w.holder.archived.add(SESSION.a)
  const { decision, admitted } = await A.completeTurn([message])
  assert.equal(decision?.kind, WAKE_DRIVER.reject.kind)
  assert.deepEqual(admitted, [])
  await pokeLane(w, TARGET.a, A)
  assert.deepEqual(eligibleKeys(w, TARGET.a), [key])
  assert.equal(w.queue.forTarget(TARGET.a).pending()[0].dueAtMs, due, 'its stored deadline')
  assert.equal(A.followups.length, 1, 'held: not handed again')
  assert.deepEqual(settlesOf(w, key), [])
  w.holder.archived.delete(SESSION.a)
  await pokeLane(w, TARGET.a, A)
  assert.equal(A.followups.length, 2, 'current again: handed again')
  assert.deepEqual(keysOf(A.followups[1]), [key])
  assert.deepEqual((await A.completeTurn([A.followups[1]])).admitted.flatMap(keysOf), [key])
  await w.clock.flush()
  assertAdmitted(w, [key], 'PS-held-alone')
  assertMainUntouched(w, [key], 'PS-held-alone')
  await controlB(w, B, 'PS-held-alone')
})

// ---------------------------------------------------------------------------------------------------------------
// L00: a whole-task close in progress (closing flag) and a driver-handed wake in flight/claimed

caseTest(ID, 'L00-REL-inflight', 'L00: a driver-handed wake in flight when a whole-task close starts and is refused/overtaken (closing true -> open same generation) is delivered once after the refusal, never dismissed', async (t) => {
  const w = await openWorld(t, { port: portAB() })
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b)
  const key = marker('l00-inflight')
  const message = await handed(w, A, TASK.a, [key])
  w.holder.port.set(TASK.a, { open: false, closing: true })
  assert.equal(w.recipients.standing(TARGET.a).state, STANDING.held, 'precondition: A is held while closing')
  w.holder.port.set(TASK.a, { open: true, closing: false })
  assert.equal(w.recipients.standing(TARGET.a).state, STANDING.current, 'the close was refused/overtaken: A is current and open again')
  const { decision, admitted } = await A.completeTurn([message])
  assert.equal(decision?.kind, DSH.enterStep, 'the handed wake in flight is admitted once the close is refused')
  assert.deepEqual(admitted.flatMap(keysOf), [key], 'the in-flight wake is delivered once')
  await w.clock.flush()
  assertAdmitted(w, [key], 'L00-REL-inflight')
  assert.deepEqual(storedKeys(w, SESSION.a), [])
  assertMainUntouched(w, [key], 'L00-REL-inflight')
  await controlB(w, B, 'L00-REL-inflight')
})

for (const [variant, reopen, retired] of [
  ['refused', (w) => w.holder.port.set(TASK.a, { open: true, closing: false }), false],
  ['reopened-next-generation', (w) => w.holder.port.set(TASK.a, { open: true, closing: false, generation: GEN.next }), true],
]) {
  caseTest(ID, 'L00-CLAIM-' + variant, 'L00: a claimed driver wake reaches pre-step while the task is closing (closing true): held, members go back to the driver pending set with their deadline, never dismissed as claim-turn-ended/user-stopped; after the close is ' + (retired ? 'followed by a reopen to the next generation the old record is retired delivery-retired (a new-generation event is delivered)' : 'refused/overtaken (open, same generation) the wake is delivered once'), async (t) => {
    const w = await openWorld(t, { port: portAB() })
    const A = w.task(SESSION.a)
    const B = w.task(SESSION.b)
    const key = marker('l00-claim-' + variant)
    const message = await handed(w, A, TASK.a, [key])
    const due = w.clock.now()
    w.holder.port.set(TASK.a, { open: false, closing: true })
    assert.equal(w.recipients.standing(TARGET.a).state, STANDING.held, 'precondition: A is held while closing')
    const decision = await A.claim([message])
    assert.equal(decision?.kind, WAKE_DRIVER.reject.kind, 'closing at pre-step strips the handed wake: rejected')
    assert.deepEqual(await A.admit(decision), [], 'nothing entered')
    await A.endTurn(DSH.blocked)
    await w.clock.flush()
    assert.deepEqual(eligibleKeys(w, TARGET.a), [key], 'held: the member is back in the driver pending set')
    assert.equal(w.queue.forTarget(TARGET.a).pending()[0].dueAtMs, due, 'held: its stored deadline is kept')
    assert.deepEqual(settlesOf(w, key), [], 'held contract: not dismissed (not claim-turn-ended/user-stopped)')
    assert.ok(!w.settles.some((s) => s.key === key && [REASON.claimTurnEnded, REASON.userStopped, REASON.deliveryRetired].includes(s.reason)), 'no dismissal reason recorded while held')
    assert.equal(A.followups.length, 1, 'held: not handed again')
    assertMainUntouched(w, [key], 'L00-CLAIM-' + variant + ' held')

    reopen(w)
    await pokeLane(w, TARGET.a, A)
    if (!retired) {
      assert.equal(A.followups.length, 2, 'current again: the held wake is handed again once')
      const out = await A.completeTurn([A.followups[1]])
      assert.deepEqual(out.admitted.flatMap(keysOf), [key], 'the held wake is admitted once after the refused/overtaken close')
      await w.clock.flush()
      assertAdmitted(w, [key], 'L00-CLAIM-' + variant)
      assert.deepEqual(storedKeys(w, SESSION.a), [])
    } else {
      await assertRetired(w, [key], 'L00-CLAIM-' + variant)
      assert.equal(A.followups.length, 1, 'old generation: the held wake is never handed again')
      assert.deepEqual(storedKeys(w, SESSION.a), [])
      const fresh = marker('l00-reopen-fresh-' + variant)
      const next = await handed(w, A, TASK.a, [fresh])
      assert.deepEqual((await A.completeTurn([next])).admitted.flatMap(keysOf), [fresh], 'the new generation event is delivered')
      await w.clock.flush()
      assertAdmitted(w, [fresh], 'L00-CLAIM-' + variant + ' new')
    }
    assertMainUntouched(w, [key], 'L00-CLAIM-' + variant)
    await controlB(w, B, 'L00-CLAIM-' + variant)
  })
}

caseTest(ID, 'DI-current', 'owner input on a current lane drains only the members stamped with its identity, ahead of the input; an older generation\'s member is not drained and is dismissed', async (t) => {
  const w = await openWorld(t, { port: portAB() })
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b)
  const old = marker('di-gen1')
  await w.recipients.enqueueForTask(TASK.a, wakeInput(old))
  w.holder.port.set(TASK.a, { generation: GEN.next })
  const current = marker('di-gen2')
  await w.recipients.enqueueForTask(TASK.a, wakeInput(current))
  const bKey = marker('di-b')
  await w.recipients.enqueueForTask(TASK.b, wakeInput(bKey))
  await w.clock.advance(CLOCK.stepMs)
  assert.equal(A.followups.length, 0, 'precondition: nothing due yet')
  const input = ownerInput('owner says ' + marker('owner'))
  const { decision, admitted } = await A.completeTurn([input])
  assert.equal(decision?.kind, DSH.enterStep)
  assert.equal(admitted.at(-1), input, 'the owner input closes the step')
  assert.deepEqual(admitted.slice(0, -1).flatMap(keysOf), [current], 'only the current identity\'s member rides ahead')
  assert.ok(!textOf(admitted).includes(bKey), 'B\'s record is not drained by A\'s input')
  assert.deepEqual(storedKeys(w, SESSION.b), [bKey], 'B\'s record is still B\'s')
  await pokeLane(w, TARGET.a, A)
  assertAdmitted(w, [current], 'DI-current')
  await assertRetired(w, [old], 'DI-current old')
  assertMainUntouched(w, [old, current], 'DI-current')
})

for (const [variant, change, retired] of [
  ['held', (w) => w.holder.port.set(TASK.a, { open: false }), false],
  ['retired', (w) => w.holder.port.set(TASK.a, { taskSessionId: SESSION.a2 }), true],
]) {
  caseTest(ID, 'DI-' + variant, 'L00: owner input on a ' + variant + ' task lane is refused (pre-step rejects, nothing enters, nothing drained); the queued member ' + (retired ? 'is dismissed delivery-retired' : 'stays pending'), async (t) => {
    const w = await openWorld(t, { port: portAB() })
    const A = w.task(SESSION.a)
    const B = w.task(SESSION.b)
    const key = marker('di-' + variant)
    await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
    change(w)
    const input = ownerInput('owner says ' + marker('owner'))
    const { decision, admitted } = await A.completeTurn([input])
    assert.equal(decision?.kind, WAKE_DRIVER.reject.kind, 'the ' + variant + ' task lane refuses the owner input; pre-step rejects')
    assert.deepEqual(admitted, [], 'nothing entered: nothing drained')
    await pokeLane(w, TARGET.a, A)
    if (retired) await assertRetired(w, [key], 'DI-retired')
    else {
      assert.deepEqual(eligibleKeys(w, TARGET.a), [key])
      assert.deepEqual(settlesOf(w, key), [])
    }
    assert.equal(A.followups.length, 0)
    assertMainUntouched(w, [key], 'DI-' + variant)
    await controlB(w, B, 'DI-' + variant)
  })
}

caseTest(ID, 'DI-current-open', 'L00 positive: an ordinary owner input on a current open-generation task lane is still admitted (the owner\'s step enters alone; nothing is drained)', async (t) => {
  const w = await openWorld(t, { port: portAB() })
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b)
  const input = ownerInput('owner says ' + marker('owner'))
  const { decision, admitted } = await A.completeTurn([input])
  assert.equal(decision?.kind, DSH.enterStep, 'the current open task lane admits the owner input')
  assert.deepEqual(admitted, [input], 'the owner input enters alone: nothing drained')
  assert.equal(A.followups.length, 0, 'the direct input is not a task wake')
  assertMainUntouched(w, [], 'DI-current-open')
  await controlB(w, B, 'DI-current-open')
})

// ---------------------------------------------------------------------------------------------------------------
// Recovery: a retired lane's continuation; a continuation claimed under another task

caseTest(ID, 'RC-retired', 'restart after A\'s task was rebound: A\'s continuation is finished without a resume input; neither the old Session, the replacement nor main gets a turn; B resumes', async (t) => {
  const w = await openWorld(t, { port: portAB() })
  const first = await crashWithContinuations(w)
  w.holder.port.set(TASK.a, { taskSessionId: SESSION.a2 })
  const { A, B } = await restartWith(w, first)
  const A2 = w.task(SESSION.a2)
  await pokeLane(w, TARGET.a, A)
  assert.equal(A.followups.length, 0, 'no resume input')
  assert.equal(A2.followups.length, 0, 'the replacement gets nothing')
  await assertNoContinuation(w, TARGET.a, 'the continuation is finished')
  assertResumedOnce(B, first.fb, 'B (control)')
  assertMainUntouched(w, [first.keys.a], 'RC-retired')
})

caseTest(ID, 'RC-other-task', 'restart after the Session moved to another task (same generation number): the continuation claimed for A is dropped', async (t) => {
  const w = await openWorld(t, { port: portAB() })
  const first = await crashWithContinuations(w)
  w.holder.port.set(TASK.a, { taskSessionId: SESSION.a2 })
  w.holder.port.set(TASK.c, { taskSessionId: SESSION.a, generation: GEN.first })
  const { A, B } = await restartWith(w, first)
  await pokeLane(w, TARGET.a, A)
  assert.equal(A.followups.length, 0, 'no resume input for a continuation of another identity')
  await assertNoContinuation(w, TARGET.a, 'dropped')
  assertResumedOnce(B, first.fb, 'B (control)')
  assertMainUntouched(w, [first.keys.a], 'RC-other-task')
})

// ---------------------------------------------------------------------------------------------------------------
// The driver's standing option on its own

caseTest(ID, 'DS1', 'driver with an injected standing: a held cold lane is never activated; current with no identity delivers unstamped records; retired dismisses them delivery-retired; main unaffected', async (t) => {
  const answers = new Map()
  const cold = {}
  const w = await openWorld(t, {
    standing: (target) => answers.get(target.sessionId) ?? { state: STANDING.current },
    activate: (target, world) => {
      if (target.sessionId === undefined) return world.main
      const live = world.agent(target.sessionId)
      cold[target.sessionId] = live
      world.driver.bind(live, target)
      return live
    },
  })
  const keys = { a: marker('ds-a'), b: marker('ds-b'), main: marker('ds-main'), c: marker('ds-c') }
  answers.set(SESSION.a, { state: STANDING.held, reason: WHY.closed })
  answers.set(SESSION.a2, { state: STANDING.retired, reason: WHY.unbound })
  await w.queue.enqueue([wakeInput(keys.a, { target: TARGET.a }), wakeInput(keys.b, { target: TARGET.b }), wakeInput(keys.main), wakeInput(keys.c, { target: TARGET.a2 })])
  await w.clock.advanceTo(dueAfter(w))
  await pokeLane(w, TARGET.a, undefined)
  assert.ok(!w.activations.some((target) => target.sessionId === SESSION.a), 'held: A never activated')
  assert.ok(!w.activations.some((target) => target.sessionId === SESSION.a2), 'retired: never activated')
  assert.equal(cold[SESSION.a], undefined)
  assert.deepEqual(eligibleKeys(w, TARGET.a), [keys.a], 'held: pending')
  await assertRetired(w, [keys.c], 'DS1 retired lane')
  assert.deepEqual(cold[SESSION.b]?.followups.map(keysOf), [[keys.b]], 'current with no identity: an unstamped record is delivered')
  assert.deepEqual(w.main.followups.map(keysOf), [[keys.main]], 'main is current')
  answers.delete(SESSION.a)
  w.driver.recheck(TARGET.a)
  await w.clock.flush()
  assert.deepEqual(cold[SESSION.a]?.followups.map(keysOf), [[keys.a]], 'current again: activated and handed')
})
