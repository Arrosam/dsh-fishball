/**
 * Q03 (按绑定投递, deliver each wake to the selected session): wake-queue/recipients.js createWakeRecipients and
 * store.js taskTarget, composed with core's REAL storage, queue (queue.js) and driver (driver.js), the way
 * main/index.js composes them. Written from the split task's requirements only (src/ is a black box).
 *
 * Requirement facts restated (never read from the implementation):
 * - taskTarget(sessionId) answers a frozen {kind:'task', sessionId}; a non-string or blank id is refused
 *   WakeRefusal 'wake-invalid'.
 * - recipients.activate(target): main -> activateMain()'s answer; a task target resolves to the sentinel
 *   WAKE_DRIVER.awaitBinding and never calls activateMain (a task never falls back to main; cold task resume is
 *   S05's). The driver treats that sentinel as "wait for this Session's publication": no retry timer, no warning,
 *   no main activation; the lane is checked again when its Agent is bound (or on the next queue change for it).
 * - createWakeRecipients takes an optional logger ({warn}); publishTask never throws: a failed binding is logged as a
 *   warning and the lane stays unbound (its wakes stay pending, never main).
 * - prepareTask(agentCtx, live): in a task Agent's role setup, the driver's restored-input housekeeping for that
 *   task's lane, plus an agentCtx effect so disposing the Agent unbinds (and forgets) it.
 * - publishTask(live): binds a prepared, live task Agent to its own lane; an unprepared or disposed one is not bound.
 * - targetOfTask(taskId): the task target of port().taskSessionIdFor(taskId). 'wake-invalid' for a blank or
 *   non-string taskId, a null (unknown/unbound) or malformed answer; 'wake-unavailable' with no port, a port
 *   without taskSessionIdFor, or a read that throws. Never main.
 * - enqueueForTask(taskId, events): one input or an array, recorded all or none with the binding's target. Refusals
 *   as above; 'wake-invalid' when any input carries its own target; the queue's own refusal otherwise. Content
 *   (a task number or session id in a summary) never selects a destination.
 * - The driver keeps one lane per destination; owner direct input (DSH 'user' source with no principal) is native
 *   input, never enqueued, and drains only the lane of the Session it is typed into, ahead of the input.
 *
 * Techniques: EP/BVA over session ids and task ids; decision tables over port state x binding answer x input
 * shape; state transitions of a task Agent (unprepared -> prepared -> published -> disposed; old/new Agent of one
 * lane) and of a lane (busy -> idle, bound -> unbound); concurrency of publication and unbinding.
 * Level: integration. Real: DSH storage, queue, driver, recipients, message building and settlement. Fakes: the
 * DSH Agents (the public Agent/Session/Inbox surface the driver observes, as tests/wake-driver-targets.test.mjs
 * models it), their Cordis scopes (effect/dispose), the board's task port and the clock.
 */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { WAKE_ORIGIN, WAKE_REFUSAL, decodeWakeSource } from 'fishball-shared/wake-source'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { storageContext } from './identity/storage.mjs'

const load = (file) => importBound(resolve(import.meta.dirname, '../src/wake-queue', file))
const { openWakeStore, MAIN_TARGET, WAKE_STORE, taskTarget } = await load('store.js')
const { createWakeQueue } = await load('queue.js')
const { buildWakeMessage } = await load('message.js')
const { createWakeDriver, WAKE_DRIVER } = await load('driver.js')
const { createWakeRecipients } = await load('recipients.js')

const ID = 'Q03'

/** Board tasks and their original Sessions (the board's committed binding). */
const TASK = Object.freeze({ a: 'task-A', b: 'task-B', unbound: 'task-unbound' })
const SESSION = Object.freeze({ main: 'session-main', a: 'session-A', b: 'session-B', a2: 'session-A-rebound' })

const CLOCK = Object.freeze({ start: 1_000, delaySeconds: 10, windowMs: 10_000, edgeMs: 1, stepMs: 2_000, flushLimit: 64, quietTurns: 2 })

const WAKE = Object.freeze({
  source: 'fbtest-q03-source',
  tempPrefix: 'fbtest-q03-',
  errorName: WAKE_STORE.errorName,
  invalid: WAKE_REFUSAL.invalid,
  unavailable: WAKE_REFUSAL.unavailable,
  scopeLabel: 'fbtest-q03 scope',
})

/** DSH's event and status names the fake Agents emit (the host's public vocabulary). */
const DSH = Object.freeze({
  status: 'agent/status', inboxClaimed: 'agent/inbox/claimed', preStep: 'agent/pre-step',
  sessionEvent: 'session/event', sessionFlush: 'session/flush',
  turnStart: 'turn/start', turnEnd: 'turn/end', userMessage: 'user/message',
  idle: 'idle', running: 'running', enterStep: 'enter', nextTurn: 'next-turn',
  completed: Object.freeze({ kind: 'completed' }), outcomeCompleted: 'completed',
  ownerSource: Object.freeze({ kind: 'user' }),
})

const SILENT = Object.freeze({ debug() {}, info() {}, warn() {}, error() {} })
/** A logger that keeps every warn/error call (the driver's and the recipients' own). */
function recordingLogger() {
  const warnings = []
  const keep = (level) => (...args) => { warnings.push({ level, text: args.map((a) => a instanceof Error ? a.message : typeof a === 'string' ? a : textOf(a)).join(' ') }) }
  return { warnings, logger: Object.freeze({ debug() {}, info() {}, warn: keep('warn'), error: keep('error') }) }
}

/** A unique marker per case and role, so a leak between destinations is visible in any text. */
const marker = (label) => 'q03:' + label + ':' + crypto.randomUUID()
/** One CoreWakeInput (no target: the destination comes from the binding). */
const wakeInput = (key, overrides = {}) => ({ origin: WAKE_ORIGIN.plugin, source: WAKE.source, key, wake: true, summary: 'summary ' + key, payloadRef: { key }, ...overrides })
/** A native owner input: DSH 'user' source, no principal. */
const ownerInput = (text) => ({ id: 'owner-' + crypto.randomUUID(), role: 'user', source: DSH.ownerSource, content: [{ type: 'text', text }] })
/** Native owner input as the composition classifies it (wake-queue/channels.js: 'user' source with no principal). */
const isOwnerInput = (message) => message?.source?.kind === DSH.ownerSource.kind && message.source.principal === undefined

const keysOf = (message) => decodeWakeSource(message).map(({ key }) => key)
const textOf = (value) => JSON.stringify(value)
/** Every key the durable queue state mentions anywhere (pending, terminal, settled...). */
const stateText = (w) => textOf(w.store.read())
/** Keys of `target`'s durably pending records, handed ones included (queue `pending()` hides handed records; settlement removes them). */
const pendingKeys = (w, target) => w.store.read().pending.filter((record) => record.target.kind === target.kind && record.target.sessionId === target.sessionId).map(({ key }) => key)
const allPending = (w) => w.store.read().pending

function isRefusal(code, label) {
  return (error) => {
    assert.equal(error?.name, WAKE.errorName, label + ': a WakeRefusal (' + error + ')')
    if (code !== undefined) assert.equal(error.code, code, label + ': code')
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
    /** How many timers are scheduled and not yet fired or cleared. */
    scheduled: () => pending.size,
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

/**
 * An Agent's scope as Cordis offers it to a role setup: effect(execute, label) runs execute and keeps its disposer;
 * dispose() runs the disposers (newest first); a disposed scope refuses new effects.
 */
function agentScope() {
  const disposers = []
  let disposed = false
  return {
    effect(execute, label) {
      if (disposed) throw new Error('fbtest: effect on a disposed scope (' + label + ')')
      const dispose = execute()
      disposers.push(dispose)
      return () => { const i = disposers.indexOf(dispose); if (i !== -1) { disposers.splice(i, 1); return dispose?.() } }
    },
    async dispose() { disposed = true; for (const dispose of disposers.splice(0).reverse()) await dispose?.() },
    get disposed() { return disposed },
  }
}

/**
 * A DSH Agent double over the public Agent/Session/Inbox surface the driver observes. `followups` records each
 * composite handed with followup; `requests` records the messages each step it ran admitted (what the model saw).
 */
function fakeAgent(id, clock, bus, { busy = false, nextStep = [] } = {}) {
  const listeners = new Map()
  const log = []
  let seq = 0
  let turn = 0
  let isBusy = busy
  let inMaintenance = false
  let idleWaiters = []
  const session = { id, header: { createdAt: clock.now() }, snapshotEvents: () => [...log] }
  const nextTurn = []
  const stepQueue = [...nextStep]
  const followups = []
  const requests = []
  const local = (name) => [...(listeners.get(name) ?? [])]
  const emitLocal = (name, ...args) => Promise.all(local(name).map((fn) => fn(...args)))
  function releaseIdle() {
    if (isBusy || inMaintenance) return
    const waiters = idleWaiters
    idleWaiters = []
    for (const done of waiters) done()
  }
  const agent = {
    id, session, followups, requests,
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
      return Promise.resolve().then(() => job(new AbortController().signal)).finally(() => { inMaintenance = false; releaseIdle() })
    },
    whenIdle() { return isBusy || inMaintenance ? new Promise((done) => idleWaiters.push(done)) : Promise.resolve() },
    send(message, target) { (target === DSH.nextTurn ? nextTurn : stepQueue).push(message); if (target === DSH.nextTurn) followups.push(message) },
    followup(message) { nextTurn.push(message); followups.push(message) },
    steer(message) { stepQueue.push(message) },
    inject(message) { stepQueue.push(message) },
    cancel() {},
    emit: emitLocal,
    setBusy() { isBusy = true; return emitLocal(DSH.status, { agent, status: DSH.running }) },
    setIdle() { isBusy = false; releaseIdle(); return emitLocal(DSH.status, { agent, status: DSH.idle }) },
    sessionEvent(type, data) {
      const entry = { type, seq: ++seq, time: clock.now(), data }
      log.push(entry)
      return bus.emit(DSH.sessionEvent, session, entry)
    },
    preStep(messages) {
      const payload = { agent, messages, turn: turn || 1, step: 1, signal: new AbortController().signal }
      const chain = local(DSH.preStep)
      const next = (i) => i < chain.length ? chain[i](payload, () => next(i + 1)) : Promise.resolve({ kind: DSH.enterStep, messages })
      return next(0)
    },
    /** One whole turn claiming `message`: pre-step, admission of what it decided, flush, turn end, idle. */
    async completeTurn(message) {
      await agent.setBusy()
      turn += 1
      await agent.sessionEvent(DSH.turnStart, { turn })
      const i = nextTurn.indexOf(message)
      if (i !== -1) nextTurn.splice(i, 1)
      await emitLocal(DSH.inboxClaimed, { agent, message, turn })
      const decision = await agent.preStep([message])
      const admitted = decision?.messages ?? [message]
      requests.push(admitted)
      for (const entry of admitted) await agent.sessionEvent(DSH.userMessage, entry)
      await bus.emit(DSH.sessionFlush, session)
      await agent.sessionEvent(DSH.turnEnd, { turn, reason: DSH.completed })
      await agent.setIdle()
      return admitted
    },
  }
  return agent
}

/**
 * The board's held task port: a binding table read on each call (fishball-taskboard's taskSessionIdFor). Q04: the
 * board also answers whose Session an id is (taskIdForSession) and each task's standing (taskStanding: every task
 * here is open, in its first generation), which enqueueForTask stamps and the driver re-checks at hand-over.
 */
function boardPort(bindings) {
  const table = new Map(Object.entries(bindings))
  return {
    table,
    reads: [],
    taskSessionIdFor(taskId) { this.reads.push(taskId); return table.has(taskId) ? table.get(taskId) : null },
    taskIdForSession(sessionId) { for (const [taskId, bound] of table) if (bound === sessionId) return taskId; return null },
    taskStanding: (taskId) => (table.has(taskId) ? { taskSessionId: table.get(taskId), generation: 1, open: true } : null),
  }
}

/**
 * One composed world: real storage, queue, driver (activate through the recipients, isDirectInput = native owner
 * input) and recipients over a port holder. `main` is prepared and bound with MAIN_TARGET as the composition does.
 */
async function openWorld(t, { withMain = true, holder = { port: undefined } } = {}) {
  const dirs = new TempDirsHelper()
  const root = dirs.make(WAKE.tempPrefix)
  const clock = fakeClock()
  const bus = eventBus()
  const storage = await storageContext(root)
  const store = await openWakeStore(storage.ctx, storage.helpers)
  const queue = createWakeQueue({ store, now: clock.now, delaySeconds: () => CLOCK.delaySeconds })
  const mainActivations = []
  const { warnings, logger } = recordingLogger()
  const main = withMain ? fakeAgent(SESSION.main, clock, bus) : undefined
  const answer = { activated: main }
  const activateMain = async () => { mainActivations.push(clock.now()); return answer.activated }
  let recipients
  // Q04: wired as main/index.js wires it, so each lane's standing is re-checked at hand-over.
  const driver = createWakeDriver({ queue, now: clock.now, timers: clock.timers, logger, isDirectInput: isOwnerInput, activate: (target) => recipients.activate(target), standing: (target) => recipients.standing(target) })
  recipients = createWakeRecipients({ driver, queue, port: () => holder.port, activateMain, logger })
  t.after(async () => {
    try { driver.close() } finally {
      try { await queue.close() } finally { try { await storage.ctx.fiber.dispose() } finally { await dirs.remove(root) } }
    }
  })
  if (main) { driver.prepare(main, MAIN_TARGET); driver.bind(main, MAIN_TARGET) }
  await driver.start()
  await clock.flush()
  const w = {
    clock, bus, store, queue, driver, recipients, holder, main, mainActivations, answer, warnings,
    agent: (id, opts) => fakeAgent(id, clock, bus, opts),
    /** A task Agent as task-session.js makes it: role setup prepares it, publication binds it. */
    task(id, { publish = true, prepare = true, ...opts } = {}) {
      const live = w.agent(id, opts)
      const scope = agentScope()
      if (prepare) recipients.prepareTask(scope, live)
      if (publish) recipients.publishTask(live)
      return { live, scope }
    },
  }
  return w
}

const dueAfter = (w) => w.clock.now() + CLOCK.windowMs

// ---------------------------------------------------------------------------------------------------------------
// taskTarget (store.js): EP/BVA over the session id

caseTest(ID, 'TT1', 'taskTarget EP/BVA: a non-blank string answers a frozen task target; non-strings and blank ids are wake-invalid', () => {
  for (const sessionId of ['s', SESSION.a, ' padded ', 'x'.repeat(512)]) {
    const target = taskTarget(sessionId)
    assert.deepEqual(target, { kind: 'task', sessionId }, 'taskTarget(' + textOf(sessionId) + ')')
    assert.ok(Object.isFrozen(target), 'frozen for ' + textOf(sessionId))
    assert.notEqual(target, MAIN_TARGET)
  }
  const invalid = [undefined, null, '', ' ', '\t\n', 0, 1, true, false, {}, [], [SESSION.a], { sessionId: SESSION.a }, Symbol('s'), () => SESSION.a]
  for (const sessionId of invalid) {
    assert.throws(() => taskTarget(sessionId), isRefusal(WAKE.invalid, 'taskTarget(' + String(typeof sessionId === 'symbol' ? 'symbol' : textOf(sessionId)) + ')'))
  }
})

// ---------------------------------------------------------------------------------------------------------------
// targetOfTask / enqueueForTask: decision table over the port, the binding answer and the task id

/** Rows: what port() holds now, the taskId asked, and the refusal both entries must give. */
const ADDRESS_ROWS = Object.freeze([
  { row: 'no port', port: () => undefined, taskId: TASK.a, code: WAKE.unavailable },
  { row: 'port null', port: () => null, taskId: TASK.a, code: WAKE.unavailable },
  { row: 'port without taskSessionIdFor', port: () => ({ check() {}, attach() {} }), taskId: TASK.a, code: WAKE.unavailable },
  { row: 'taskSessionIdFor not a function', port: () => ({ taskSessionIdFor: SESSION.a }), taskId: TASK.a, code: WAKE.unavailable },
  { row: 'read throws', port: () => ({ taskSessionIdFor() { throw new Error('fbtest: board store unreadable') } }), taskId: TASK.a, code: WAKE.unavailable },
  { row: 'unknown/unbound task (null)', port: () => boardPort({ [TASK.a]: SESSION.a }), taskId: TASK.unbound, code: WAKE.invalid },
  { row: 'answer undefined', port: () => ({ taskSessionIdFor: () => undefined }), taskId: TASK.a, code: WAKE.invalid },
  { row: 'answer empty string', port: () => boardPort({ [TASK.a]: '' }), taskId: TASK.a, code: WAKE.invalid },
  { row: 'answer blank string', port: () => boardPort({ [TASK.a]: '   ' }), taskId: TASK.a, code: WAKE.invalid },
  { row: 'answer number', port: () => boardPort({ [TASK.a]: 7 }), taskId: TASK.a, code: WAKE.invalid },
  { row: 'answer object', port: () => boardPort({ [TASK.a]: { sessionId: SESSION.a } }), taskId: TASK.a, code: WAKE.invalid },
  { row: 'answer main target', port: () => boardPort({ [TASK.a]: MAIN_TARGET }), taskId: TASK.a, code: WAKE.invalid },
  { row: 'answer a promise', port: () => ({ taskSessionIdFor: async () => SESSION.a }), taskId: TASK.a, code: WAKE.invalid },
  ...[undefined, null, '', '  ', 0, 42, true, {}, [TASK.a]].map((taskId) => ({ row: 'taskId ' + textOf(taskId), port: () => boardPort({ [TASK.a]: SESSION.a }), taskId, code: WAKE.invalid })),
])

caseTest(ID, 'DT1', 'targetOfTask/enqueueForTask decision table: every unaddressable row is refused with its code and records nothing, never main', async (t) => {
  const w = await openWorld(t)
  const mainKey = marker('main-preexisting')
  await w.queue.enqueue(wakeInput(mainKey))
  const before = stateText(w)
  for (const { row, port, taskId, code } of ADDRESS_ROWS) {
    w.holder.port = port()
    assert.throws(() => w.recipients.targetOfTask(taskId), isRefusal(code, row + ' targetOfTask'))
    const key = marker('refused')
    await assert.rejects(w.recipients.enqueueForTask(taskId, wakeInput(key)), isRefusal(code, row + ' enqueueForTask'))
    await assert.rejects(w.recipients.enqueueForTask(taskId, [wakeInput(key + ':1'), wakeInput(key + ':2')]), isRefusal(code, row + ' enqueueForTask array'))
    assert.equal(stateText(w), before, row + ': the queue is unchanged (no task record, no main record)')
    assert.deepEqual(pendingKeys(w, MAIN_TARGET), [mainKey], row + ': main pending unchanged')
  }
  await w.clock.flush()
  assert.deepEqual(w.mainActivations, [], 'no refused enqueue activated main')
})

caseTest(ID, 'DT2', 'targetOfTask with a valid binding: the task target of the committed session id, read from the port held at each call', async (t) => {
  const w = await openWorld(t)
  const port = boardPort({ [TASK.a]: SESSION.a, [TASK.b]: SESSION.b })
  w.holder.port = port
  const a = w.recipients.targetOfTask(TASK.a)
  assert.deepEqual(a, { kind: 'task', sessionId: SESSION.a })
  assert.ok(Object.isFrozen(a))
  assert.deepEqual(w.recipients.targetOfTask(TASK.b), { kind: 'task', sessionId: SESSION.b })
  assert.ok(port.reads.includes(TASK.a) && port.reads.includes(TASK.b), 'the board binding was read for each task')
  // State transitions of the binding: the board rebinds A, then the port is withdrawn, then another port is held.
  port.table.set(TASK.a, SESSION.a2)
  assert.deepEqual(w.recipients.targetOfTask(TASK.a), { kind: 'task', sessionId: SESSION.a2 }, 'a rebinding is followed at the next call')
  w.holder.port = undefined
  assert.throws(() => w.recipients.targetOfTask(TASK.a), isRefusal(WAKE.unavailable, 'withdrawn port'))
  w.holder.port = boardPort({ [TASK.a]: SESSION.b })
  assert.deepEqual(w.recipients.targetOfTask(TASK.a), { kind: 'task', sessionId: SESSION.b }, 'the newly held port answers')
})

caseTest(ID, 'DT3', 'enqueueForTask inputs: own target refused all-or-none; a single input or an array is recorded on the binding target only; content never selects', async (t) => {
  const w = await openWorld(t)
  w.holder.port = boardPort({ [TASK.a]: SESSION.a, [TASK.b]: SESSION.b })
  const empty = stateText(w)
  const ownTargets = [MAIN_TARGET, { kind: 'main' }, { kind: 'task', sessionId: SESSION.a }, { kind: 'task', sessionId: SESSION.b }, null, SESSION.b]
  for (const target of ownTargets) {
    const key = marker('own-target')
    await assert.rejects(w.recipients.enqueueForTask(TASK.a, wakeInput(key, { target })), isRefusal(WAKE.invalid, 'single input with target ' + textOf(target)))
    await assert.rejects(w.recipients.enqueueForTask(TASK.a, [wakeInput(key + ':ok'), wakeInput(key, { target })]), isRefusal(WAKE.invalid, 'array with one target ' + textOf(target)))
    assert.equal(stateText(w), empty, 'own target ' + textOf(target) + ': nothing recorded')
  }
  // The queue's own refusal (an invalid occurrence) also leaves nothing: all or none.
  const bad = marker('bad')
  await assert.rejects(w.recipients.enqueueForTask(TASK.a, [wakeInput(bad + ':ok'), wakeInput(bad, { wake: 'yes' })]), isRefusal(undefined, 'queue refusal'))
  assert.equal(stateText(w), empty, 'queue refusal: nothing recorded')

  // Content names B (its task id and Session id) and main: the destination is still A's binding.
  const single = marker('a-single')
  await w.recipients.enqueueForTask(TASK.a, wakeInput(single, { summary: 'for ' + TASK.b + ' in ' + SESSION.b + ' or main', payloadRef: { taskId: TASK.b, sessionId: SESSION.b } }))
  const many = [marker('a-1'), marker('a-2'), marker('a-3')]
  await w.recipients.enqueueForTask(TASK.a, many.map((key) => wakeInput(key)))
  const bKey = marker('b-1')
  await w.recipients.enqueueForTask(TASK.b, [wakeInput(bKey, { summary: 'about ' + TASK.a })])
  assert.deepEqual(pendingKeys(w, { kind: 'task', sessionId: SESSION.a }), [single, ...many])
  assert.deepEqual(pendingKeys(w, { kind: 'task', sessionId: SESSION.b }), [bKey])
  assert.deepEqual(pendingKeys(w, MAIN_TARGET), [], 'no main record')
  for (const record of allPending(w)) assert.equal(record.target.kind, 'task', record.key + ' is a task record')
})

// ---------------------------------------------------------------------------------------------------------------
// activate: per destination, never main for a task

caseTest(ID, 'ACT1', 'activate EP: main answers activateMain()\'s Agent; a task target resolves WAKE_DRIVER.awaitBinding and never activates main', async (t) => {
  const w = await openWorld(t)
  assert.ok(Object.isFrozen(w.recipients), 'createWakeRecipients answers a frozen object')
  const fresh = w.agent('session-main-fresh')
  w.answer.activated = fresh
  assert.equal(await w.recipients.activate(MAIN_TARGET), fresh, 'main: the manager activation\'s answer')
  assert.equal(w.mainActivations.length, 1)
  for (const target of [taskTarget(SESSION.a), taskTarget(SESSION.main), Object.freeze({ kind: 'task', sessionId: SESSION.b })]) {
    assert.equal(await w.recipients.activate(target), WAKE_DRIVER.awaitBinding, 'activate ' + textOf(target) + ': wait for its binding')
  }
  assert.equal(w.mainActivations.length, 1, 'no task activation fell back to main')
})

caseTest(ID, 'ACT2', 'a due cold task lane (no Agent bound) waits for its binding: never main, no retry timer, no warning; a later record and then the publication deliver both to A once', async (t) => {
  const w = await openWorld(t, { withMain: false })
  w.holder.port = boardPort({ [TASK.a]: SESSION.a })
  const key = marker('cold-a')
  await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
  const due = dueAfter(w)
  await w.clock.advanceTo(due)
  assert.equal(w.clock.scheduled(), 0, 'awaiting its binding, the lane keeps no retry timer')
  await w.clock.advance(WAKE_DRIVER.retryMs * 3)
  assert.deepEqual(w.mainActivations, [], 'main was never activated for A')
  assert.deepEqual(w.warnings, [], 'waiting for a binding is not a warning')
  assert.deepEqual(pendingKeys(w, taskTarget(SESSION.a)), [key])
  assert.equal(w.queue.forTarget(taskTarget(SESSION.a)).pending()[0].dueAtMs, due, 'its stored deadline is kept')
  assert.deepEqual(pendingKeys(w, MAIN_TARGET), [])
  // A queue change for the cold lane is checked again and still waits (never main).
  const later = marker('cold-a-later')
  await w.recipients.enqueueForTask(TASK.a, wakeInput(later))
  await w.clock.advanceTo(dueAfter(w))
  assert.deepEqual(w.mainActivations, [], 'still never main')
  assert.deepEqual(pendingKeys(w, taskTarget(SESSION.a)), [key, later])
  assert.deepEqual(w.warnings, [])
  // Once A's Session is published, A alone receives both, once.
  const { live } = w.task(SESSION.a)
  await w.clock.flush()
  assert.equal(live.followups.length, 1)
  assert.deepEqual(keysOf(live.followups[0]).sort(), [key, later].sort())
  await live.completeTurn(live.followups[0])
  await w.clock.advance(CLOCK.windowMs * 2)
  assert.equal(live.followups.length, 1, 'exactly once')
  assert.deepEqual(pendingKeys(w, taskTarget(SESSION.a)), [])
})

// ---------------------------------------------------------------------------------------------------------------
// prepareTask / publishTask: state transitions of a task Agent

caseTest(ID, 'ST1', 'task Agent lifecycle: unprepared publish binds nothing; prepared but unpublished is not bound; published receives; disposed is unbound and cannot be republished', async (t) => {
  const w = await openWorld(t)
  w.holder.port = boardPort({ [TASK.a]: SESSION.a })
  const A = taskTarget(SESSION.a)

  // 1. Never prepared: publication binds nothing.
  const stray = w.task(SESSION.a, { prepare: false })
  const k1 = marker('stray')
  await w.recipients.enqueueForTask(TASK.a, wakeInput(k1))
  await w.clock.advanceTo(dueAfter(w))
  assert.equal(stray.live.followups.length, 0, 'an unprepared Agent is not bound')
  assert.deepEqual(pendingKeys(w, A), [k1])

  // 2. Prepared, not yet published: still nothing delivered.
  const first = w.task(SESSION.a, { publish: false })
  await w.clock.advance(WAKE_DRIVER.retryMs * 2)
  assert.equal(first.live.followups.length, 0, 'prepared but unpublished is not bound')

  // 3. Published: the overdue record is handed to it, once.
  w.recipients.publishTask(first.live)
  await w.clock.flush()
  assert.equal(first.live.followups.length, 1)
  assert.deepEqual(keysOf(first.live.followups[0]), [k1])
  await first.live.completeTurn(first.live.followups[0])
  await w.clock.flush()
  assert.deepEqual(pendingKeys(w, A), [], 'admitted by A: settled')

  // 4. Disposed: unbound; a later record waits; publishing the disposed Agent again binds nothing.
  await first.scope.dispose()
  const k2 = marker('after-dispose')
  await w.recipients.enqueueForTask(TASK.a, wakeInput(k2))
  await w.clock.advanceTo(dueAfter(w))
  w.recipients.publishTask(first.live)
  await w.clock.advance(WAKE_DRIVER.retryMs * 2)
  assert.equal(first.live.followups.length, 1, 'a disposed Agent receives nothing more')
  assert.equal(stray.live.followups.length, 0)
  assert.deepEqual(pendingKeys(w, A), [k2])
  assert.equal(w.main.followups.length, 0, 'main never receives A\'s work')
  assert.deepEqual(w.mainActivations, [])

  // 5. A new Agent of the same Session (prepared + published) takes the lane.
  const second = w.task(SESSION.a)
  await w.clock.flush()
  assert.equal(second.live.followups.length, 1)
  assert.deepEqual(keysOf(second.live.followups[0]), [k2])
})

caseTest(ID, 'ST2', 'prepareTask runs the restored-input housekeeping of its own lane only', async (t) => {
  // A first life hands A and B a wake each; the process stops before admission (copies stay in restored inboxes).
  const dirs = new TempDirsHelper()
  const root = dirs.make(WAKE.tempPrefix)
  t.after(() => dirs.remove(root))
  const clock = fakeClock()
  const copies = {}
  {
    const storage = await storageContext(root)
    const queue = createWakeQueue({ store: await openWakeStore(storage.ctx, storage.helpers), now: clock.now, delaySeconds: () => CLOCK.delaySeconds })
    await queue.enqueue([wakeInput('prep-a', { target: taskTarget(SESSION.a) }), wakeInput('prep-b', { target: taskTarget(SESSION.b) })])
    for (const [name, sessionId] of [['a', SESSION.a], ['b', SESSION.b]]) {
      const lane = queue.forTarget(taskTarget(sessionId))
      const taken = lane.take()
      copies[name] = structuredClone(buildWakeMessage(taken.messageId, lane.members(taken.messageId)))
    }
    await queue.close()
    await storage.ctx.fiber.dispose()
  }
  const storage = await storageContext(root)
  const store = await openWakeStore(storage.ctx, storage.helpers)
  const queue = createWakeQueue({ store, now: clock.now, delaySeconds: () => CLOCK.delaySeconds })
  const driver = createWakeDriver({ queue, now: clock.now, timers: clock.timers, logger: SILENT, isDirectInput: isOwnerInput, activate: async () => { throw new Error('fbtest: no activation') } })
  const recipients = createWakeRecipients({ driver, queue, port: () => undefined, activateMain: async () => assert.fail('main activated') })
  t.after(async () => { driver.close(); await queue.close(); await storage.ctx.fiber.dispose() })
  const bus = eventBus()
  const restored = () => [structuredClone(copies.a), structuredClone(copies.b)]
  const liveA = fakeAgent(SESSION.a, clock, bus, { nextStep: restored() })
  const liveB = fakeAgent(SESSION.b, clock, bus, { nextStep: restored() })
  recipients.prepareTask(agentScope(), liveA)
  assert.deepEqual(liveA.inbox.nextStep.map(({ id }) => id), [copies.b.id], 'A\'s own restored copy is removed, B\'s is left')
  assert.deepEqual(liveB.inbox.nextStep.map(({ id }) => id), [copies.a.id, copies.b.id], 'B is untouched by A\'s preparation')
  recipients.prepareTask(agentScope(), liveB)
  assert.deepEqual(liveB.inbox.nextStep.map(({ id }) => id), [copies.a.id], 'B removes only its own copy')
})

caseTest(ID, 'ST3', 'old and new Agent of one lane: disposing the older Agent never unbinds the newer one', async (t) => {
  const w = await openWorld(t)
  w.holder.port = boardPort({ [TASK.a]: SESSION.a })
  const older = w.task(SESSION.a)
  const newer = w.task(SESSION.a)
  await older.scope.dispose()
  const key = marker('newer')
  await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
  await w.clock.advanceTo(dueAfter(w))
  assert.equal(older.live.followups.length, 0, 'the disposed older Agent receives nothing')
  assert.equal(newer.live.followups.length, 1, 'the newer Agent kept the lane')
  assert.deepEqual(keysOf(newer.live.followups[0]), [key])
})

caseTest(ID, 'CC1', 'concurrency: unbinding A while B is published and main is rebound leaves B\'s and main\'s bindings intact', async (t) => {
  const w = await openWorld(t)
  w.holder.port = boardPort({ [TASK.a]: SESSION.a, [TASK.b]: SESSION.b })
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b, { publish: false })
  const main2 = w.agent(SESSION.main)
  // In one tick: A's Agent is disposed, B's is published and main's next Agent is bound (as a re-publication does).
  w.driver.unbind(w.main, MAIN_TARGET)
  w.driver.prepare(main2, MAIN_TARGET)
  await Promise.all([A.scope.dispose(), Promise.resolve().then(() => w.recipients.publishTask(B.live)), Promise.resolve().then(() => w.driver.bind(main2, MAIN_TARGET))])
  const keys = { a: marker('cc-a'), b: marker('cc-b'), main: marker('cc-main') }
  await w.recipients.enqueueForTask(TASK.a, wakeInput(keys.a))
  await w.recipients.enqueueForTask(TASK.b, wakeInput(keys.b))
  await w.queue.enqueue(wakeInput(keys.main))
  await w.clock.advanceTo(dueAfter(w))
  assert.equal(B.live.followups.length, 1)
  assert.deepEqual(keysOf(B.live.followups[0]), [keys.b])
  assert.equal(main2.followups.length, 1)
  assert.deepEqual(keysOf(main2.followups[0]), [keys.main])
  assert.equal(A.live.followups.length, 0)
  assert.equal(w.main.followups.length, 0, 'the unbound earlier main Agent receives nothing')
  assert.deepEqual(pendingKeys(w, taskTarget(SESSION.a)), [keys.a])
  assert.deepEqual(w.mainActivations, [])
})

caseTest(ID, 'CC2', 'concurrency: publishing A and B together binds each to its own lane only', async (t) => {
  const w = await openWorld(t)
  w.holder.port = boardPort({ [TASK.a]: SESSION.a, [TASK.b]: SESSION.b })
  const A = w.task(SESSION.a, { publish: false })
  const B = w.task(SESSION.b, { publish: false })
  const keys = { a: marker('pub-a'), b: marker('pub-b') }
  await Promise.all([w.recipients.enqueueForTask(TASK.a, wakeInput(keys.a)), w.recipients.enqueueForTask(TASK.b, wakeInput(keys.b))])
  await w.clock.advanceTo(dueAfter(w))
  await Promise.all([Promise.resolve().then(() => w.recipients.publishTask(B.live)), Promise.resolve().then(() => w.recipients.publishTask(A.live))])
  await w.clock.flush()
  assert.deepEqual(A.live.followups.map(keysOf), [[keys.a]])
  assert.deepEqual(B.live.followups.map(keysOf), [[keys.b]])
  assert.equal(w.main.followups.length, 0)
})

caseTest(ID, 'PF1', 'publishTask never throws: a binding that fails is logged as a warning and the lane stays unbound (pending, never main); a later good Agent takes it', async (t) => {
  const w = await openWorld(t)
  w.holder.port = boardPort({ [TASK.a]: SESSION.a })
  const broken = w.task(SESSION.a, { publish: false })
  // The Agent's own event surface fails (a DSH Agent torn down under the driver): subscribing to it throws.
  broken.live.ctx.on = () => { throw new Error('fbtest: agent events unavailable') }
  assert.doesNotThrow(() => w.recipients.publishTask(broken.live), 'publishTask never throws')
  await w.clock.flush()
  assert.ok(w.warnings.some(({ level }) => level === 'warn'), 'the failed binding is logged as a warning: ' + textOf(w.warnings))
  const key = marker('broken-a')
  await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
  await w.clock.advanceTo(dueAfter(w))
  await w.clock.advance(WAKE_DRIVER.retryMs * 2)
  assert.equal(broken.live.followups.length, 0, 'the lane stayed unbound; warnings: ' + textOf(w.warnings))
  assert.deepEqual(pendingKeys(w, taskTarget(SESSION.a)), [key])
  assert.equal(w.main.followups.length, 0)
  assert.deepEqual(w.mainActivations, [])
  const good = w.task(SESSION.a)
  await w.clock.flush()
  assert.deepEqual(good.live.followups.map(keysOf), [[key]])
})

// ---------------------------------------------------------------------------------------------------------------
// Turn ends, claims, admissions and settlement stay per Agent

caseTest(ID, 'PA1', 'onTurnEnd(listener, target) hears only its own Session; an admission on B or main never settles A\'s handoff', async (t) => {
  const w = await openWorld(t)
  w.holder.port = boardPort({ [TASK.a]: SESSION.a, [TASK.b]: SESSION.b })
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b)
  const facts = { main: [], a: [], b: [] }
  w.driver.onTurnEnd((fact) => facts.main.push(fact), MAIN_TARGET)
  w.driver.onTurnEnd((fact) => facts.a.push(fact), taskTarget(SESSION.a))
  w.driver.onTurnEnd((fact) => facts.b.push(fact), taskTarget(SESSION.b))
  const keys = { a: marker('pa-a'), b: marker('pa-b'), main: marker('pa-main') }
  await w.recipients.enqueueForTask(TASK.a, wakeInput(keys.a))
  await w.recipients.enqueueForTask(TASK.b, wakeInput(keys.b))
  await w.queue.enqueue(wakeInput(keys.main))
  await w.clock.advanceTo(dueAfter(w))
  const [handA] = A.live.followups
  assert.ok(handA, 'A was handed its wake')
  assert.deepEqual(keysOf(handA), [keys.a])

  // B and main run their turns; each forges an admission of A's composite on its own Session.
  for (const agent of [B.live, w.main]) {
    await agent.sessionEvent(DSH.userMessage, handA)
    await agent.completeTurn(agent.followups[0])
  }
  await w.clock.flush()
  assert.deepEqual(pendingKeys(w, taskTarget(SESSION.b)), [], 'B settled its own')
  assert.deepEqual(pendingKeys(w, MAIN_TARGET), [], 'main settled its own')
  assert.deepEqual(pendingKeys(w, taskTarget(SESSION.a)), [keys.a], 'A\'s record is not settled by B\'s or main\'s admission')
  assert.equal(facts.a.length, 0, 'A heard no turn end of B or main')
  assert.equal(facts.b.length, 1)
  assert.equal(facts.b[0].sessionId, SESSION.b)
  assert.equal(facts.main.length, 1)
  assert.equal(facts.main[0].sessionId, SESSION.main)

  // A admits it itself: settled, and only A's listener hears that turn end.
  await A.live.completeTurn(handA)
  await w.clock.flush()
  assert.deepEqual(pendingKeys(w, taskTarget(SESSION.a)), [])
  assert.equal(facts.a.length, 1)
  assert.equal(facts.a[0].sessionId, SESSION.a)
  assert.equal(facts.a[0].outcome, DSH.outcomeCompleted)
  assert.deepEqual(facts.a[0].admitted.map(({ key }) => key), [keys.a])
  assert.equal(facts.b.length, 1)
  assert.equal(facts.main.length, 1)
})

caseTest(ID, 'PS1', 'owner input typed into task A drains only A\'s pending records into that step, ahead of the input; B\'s and main\'s stay pending', async (t) => {
  const w = await openWorld(t)
  w.holder.port = boardPort({ [TASK.a]: SESSION.a, [TASK.b]: SESSION.b })
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b)
  const keys = { a1: marker('ps-a1'), a2: marker('ps-a2'), b: marker('ps-b'), main: marker('ps-main'), owner: marker('ps-owner') }
  await w.recipients.enqueueForTask(TASK.a, [wakeInput(keys.a1), wakeInput(keys.a2)])
  await w.recipients.enqueueForTask(TASK.b, wakeInput(keys.b))
  await w.queue.enqueue(wakeInput(keys.main))
  // Before any delay ends: nothing has been handed yet.
  await w.clock.advance(CLOCK.stepMs)
  assert.deepEqual([A.live.followups.length, B.live.followups.length, w.main.followups.length], [0, 0, 0])
  const input = ownerInput('owner says ' + keys.owner)
  const admitted = await A.live.completeTurn(input)
  assert.equal(admitted.at(-1), input, 'the owner input closes A\'s step')
  assert.deepEqual(admitted.slice(0, -1).flatMap(keysOf).sort(), [keys.a1, keys.a2].sort(), 'A\'s own records ride ahead of the input')
  for (const foreign of [keys.b, keys.main]) assert.ok(!textOf(admitted).includes(foreign), 'A\'s step carries no foreign record ' + foreign)
  await w.clock.flush()
  assert.deepEqual(pendingKeys(w, taskTarget(SESSION.a)), [], 'A\'s drained records settled')
  assert.deepEqual(pendingKeys(w, taskTarget(SESSION.b)), [keys.b])
  assert.deepEqual(pendingKeys(w, MAIN_TARGET), [keys.main])
  assert.ok(!stateText(w).includes(keys.owner), 'the owner input is never recorded')
  // The others are still delivered on their own lanes when due.
  await w.clock.advanceTo(dueAfter(w))
  assert.deepEqual(B.live.followups.map(keysOf), [[keys.b]])
  assert.deepEqual(w.main.followups.map(keysOf), [[keys.main]])
  assert.equal(A.live.followups.length, 0, 'A is handed nothing more')
})

// ---------------------------------------------------------------------------------------------------------------
// Acceptance Q03-1..3

caseTest(ID, 'Q03-1', 'A\'s and B\'s wakes and main\'s direct owner input: no record for the owner input, each request carries only its own marker', async (t) => {
  const w = await openWorld(t)
  w.holder.port = boardPort({ [TASK.a]: SESSION.a, [TASK.b]: SESSION.b })
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b)
  const m = { a: marker('A'), b: marker('B'), owner: marker('M') }
  const input = ownerInput('owner says ' + m.owner)
  // At the same time: both task wakes are queued and main admits the owner's typed input.
  const [, , mainAdmitted] = await Promise.all([
    w.recipients.enqueueForTask(TASK.a, wakeInput(m.a, { summary: 'work for A ' + m.a })),
    w.recipients.enqueueForTask(TASK.b, wakeInput(m.b, { summary: 'work for B ' + m.b })),
    w.main.completeTurn(input),
  ])
  assert.ok(!stateText(w).includes(m.owner), 'no queue record exists for the owner input')
  assert.ok(!stateText(w).includes(input.id), 'the owner input id is not recorded either')
  assert.deepEqual(mainAdmitted, [input], 'main\'s step carries the owner input alone')

  await w.clock.advanceTo(dueAfter(w))
  assert.equal(A.live.followups.length, 1)
  assert.equal(B.live.followups.length, 1)
  const aAdmitted = await A.live.completeTurn(A.live.followups[0])
  const bAdmitted = await B.live.completeTurn(B.live.followups[0])
  await w.clock.flush()

  const requests = { a: textOf(A.live.requests), b: textOf(B.live.requests), main: textOf(w.main.requests) }
  const own = { a: m.a, b: m.b, main: m.owner }
  for (const [who, text] of Object.entries(requests)) {
    for (const [other, mark] of Object.entries(own)) {
      assert.equal(text.includes(mark), who === other, who + '\'s requests ' + (who === other ? 'carry its own marker' : 'never carry ' + other + '\'s marker'))
    }
  }
  assert.deepEqual(aAdmitted.flatMap(keysOf), [m.a])
  assert.deepEqual(bAdmitted.flatMap(keysOf), [m.b])
  assert.equal(w.main.followups.length, 0, 'main was handed no task wake')
  assert.equal(allPending(w).length, 0, 'everything settled on its own lane')
  assert.deepEqual(w.mainActivations, [])
})

caseTest(ID, 'Q03-2', 'main admits an owner input while busy A has a due record: main\'s request has none of A\'s content; idle A alone receives it once', async (t) => {
  const w = await openWorld(t)
  w.holder.port = boardPort({ [TASK.a]: SESSION.a })
  const A = w.task(SESSION.a, { busy: true })
  const m = { a: marker('A-busy'), main: marker('main-own'), owner: marker('M') }
  await w.recipients.enqueueForTask(TASK.a, wakeInput(m.a, { summary: 'A content ' + m.a }))
  await w.clock.advance(CLOCK.stepMs)
  await w.queue.enqueue(wakeInput(m.main))
  const dueA = CLOCK.start + CLOCK.windowMs
  await w.clock.advanceTo(dueA + CLOCK.edgeMs)
  assert.equal(A.live.followups.length, 0, 'busy A takes nothing')
  assert.deepEqual(pendingKeys(w, taskTarget(SESSION.a)), [m.a], 'A\'s record is due and pending')

  const input = ownerInput('owner says ' + m.owner)
  const admitted = await w.main.completeTurn(input)
  assert.equal(admitted.at(-1), input, 'the owner input closes main\'s step')
  assert.ok(!textOf(admitted).includes(m.a), 'main\'s request contains none of A\'s content')
  assert.deepEqual(admitted.slice(0, -1).flatMap(keysOf), [m.main], 'main\'s pre-step drained only main\'s own lane')
  await w.clock.flush()
  assert.deepEqual(pendingKeys(w, taskTarget(SESSION.a)), [m.a], 'A\'s record is untouched by main\'s admission')
  assert.deepEqual(pendingKeys(w, MAIN_TARGET), [], 'main\'s own drained record settled')

  await A.live.setIdle()
  await w.clock.flush()
  assert.equal(A.live.followups.length, 1, 'A receives it once idle')
  assert.deepEqual(keysOf(A.live.followups[0]), [m.a])
  await A.live.completeTurn(A.live.followups[0])
  await w.clock.advance(CLOCK.windowMs * 2)
  assert.equal(A.live.followups.length, 1, 'exactly once')
  assert.deepEqual(pendingKeys(w, taskTarget(SESSION.a)), [])
  assert.equal(w.main.followups.length, 0, 'main is never handed A\'s record')
})

caseTest(ID, 'Q03-3', 'A unbound first, then B due: B is delivered and admitted; A\'s record stays pending, main never takes it or is activated; a new A Agent receives it once', async (t) => {
  const w = await openWorld(t)
  w.holder.port = boardPort({ [TASK.a]: SESSION.a, [TASK.b]: SESSION.b })
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b)
  await A.scope.dispose()
  const m = { a: marker('A-orphan'), b: marker('B-due'), owner: marker('M') }
  await w.recipients.enqueueForTask(TASK.a, wakeInput(m.a))
  await w.recipients.enqueueForTask(TASK.b, wakeInput(m.b))
  const due = dueAfter(w)
  await w.clock.advanceTo(due)
  assert.equal(B.live.followups.length, 1)
  assert.deepEqual(keysOf(B.live.followups[0]), [m.b])
  const bAdmitted = await B.live.completeTurn(B.live.followups[0])
  assert.ok(!textOf(bAdmitted).includes(m.a), 'B\'s request carries nothing of A')
  const mainAdmitted = await w.main.completeTurn(ownerInput('owner says ' + m.owner))
  assert.ok(!textOf(mainAdmitted).includes(m.a), 'main\'s request carries nothing of A')
  await w.clock.advance(WAKE_DRIVER.retryMs * 3)

  assert.deepEqual(pendingKeys(w, taskTarget(SESSION.b)), [], 'B admitted and settled')
  assert.deepEqual(pendingKeys(w, taskTarget(SESSION.a)), [m.a], 'A\'s record stays pending')
  assert.equal(w.queue.forTarget(taskTarget(SESSION.a)).pending()[0].dueAtMs, due, 'with its stored deadline')
  assert.equal(A.live.followups.length, 0)
  assert.equal(w.main.followups.length, 0)
  assert.deepEqual(w.mainActivations, [], 'main was never activated to take it')
  assert.equal(await w.recipients.activate(taskTarget(SESSION.a)), WAKE_DRIVER.awaitBinding, 'A\'s lane waits for its binding')
  assert.deepEqual(w.mainActivations, [])
  // A's Session is published again (a new prepared Agent): A alone receives its record, exactly once.
  const again = w.task(SESSION.a)
  await w.clock.flush()
  assert.deepEqual(again.live.followups.map(keysOf), [[m.a]])
  const aAdmitted = await again.live.completeTurn(again.live.followups[0])
  assert.ok(!textOf(aAdmitted).includes(m.b) && !textOf(aAdmitted).includes(m.owner), 'A\'s request carries only A\'s marker')
  await w.clock.advance(CLOCK.windowMs * 2)
  assert.equal(again.live.followups.length, 1, 'exactly once')
  assert.deepEqual(pendingKeys(w, taskTarget(SESSION.a)), [])
  assert.equal(A.live.followups.length, 0, 'the disposed Agent never receives it')
  assert.equal(w.main.followups.length, 0)
  assert.deepEqual(w.mainActivations, [])
})