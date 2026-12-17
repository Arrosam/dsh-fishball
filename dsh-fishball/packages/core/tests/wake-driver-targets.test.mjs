import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { WAKE_ORIGIN, WAKE_REFUSAL as SHARED_REFUSAL, decodeWakeSource } from 'fishball-shared/wake-source'
import { importBound } from 'fishball-test-helpers/bind'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { storageContext } from './identity/storage.mjs'

const load = (file) => importBound(resolve(import.meta.dirname, '../src/wake-queue', file))
const storeModule = await load('store.js')
const { openWakeStore, MAIN_TARGET, WAKE_STORE } = storeModule
const WAKE_REFUSAL = storeModule.WAKE_REFUSAL ?? SHARED_REFUSAL
const { createWakeQueue } = await load('queue.js')
const { buildWakeMessage } = await load('message.js')
const driverModule = await load('driver.js')
const { createWakeDriver } = driverModule

const TARGET = Object.freeze({
  main: MAIN_TARGET,
  a: Object.freeze({ kind: 'task', sessionId: 'session-A' }),
  b: Object.freeze({ kind: 'task', sessionId: 'session-B' }),
  c: Object.freeze({ kind: 'task', sessionId: 'session-C' }),
})

const SESSION_ID = Object.freeze({
  main: 'session-main',
  a: TARGET.a.sessionId,
  b: TARGET.b.sessionId,
  c: TARGET.c.sessionId,
})

const CLOCK = Object.freeze({
  start: 1_000,
  delaySeconds: 10,
  windowMs: 10_000,
  edgeMs: 1,
  offsetB: 2_000,
  deferA: 5_000,
  immediateB: 6_000,
  postReleaseOffset: 4_000,
  retryMs: driverModule.WAKE_DRIVER?.retryMs ?? 5_000,
  idleDrainTurns: 2,
  flushLimit: 64,
})

const WAKE = Object.freeze({
  source: 'q02-test-source',
  summary: 'q02-wake-summary',
  admitted: 'admitted',
  deckId: 'deck-shared',
  directId: 'direct-owner-1',
  directSource: Object.freeze({ kind: 'user' }),
  invalidCode: WAKE_REFUSAL.invalid,
  tempPrefix: 'fbtest-q02-',
})

const DSH = Object.freeze({
  status: 'agent/status',
  inboxClaimed: 'agent/inbox/claimed',
  inboxDiscarded: 'agent/inbox/discarded',
  preStep: 'agent/pre-step',
  request: 'agent/request',
  sessionEvent: 'session/event',
  sessionFlush: 'session/flush',
  turnStart: 'turn/start',
  turnEnd: 'turn/end',
  stepStart: 'step/start',
  userMessage: 'user/message',
  idle: 'idle',
  running: 'running',
  enterStep: 'enter',
  nextTurn: 'next-turn',
  nextStep: 'next-step',
  completed: Object.freeze({ kind: 'completed' }),
  outcomeCompleted: 'completed',
})

const SILENT_LOGGER = Object.freeze({
  debug() {},
  info() {},
  warn() {},
  error() {},
})

const INVALID_TARGETS = Object.freeze([
  null,
  SESSION_ID.a,
  {},
  { kind: 'worker' },
  { kind: 'task' },
  { kind: 'task', sessionId: '' },
  { kind: 'task', sessionId: '   ' },
  { kind: 'task', sessionId: false },
])

const wakeEvent = (target, key, overrides = {}) => ({
  origin: WAKE_ORIGIN.plugin,
  source: WAKE.source,
  key,
  wake: true,
  summary: WAKE.summary + ':' + key,
  payloadRef: { key },
  ...(target === undefined ? {} : { target }),
  ...overrides,
})

const contextEvent = (target, key) => wakeEvent(target, key, { wake: false })
const immediateEvent = (target, key) => wakeEvent(target, key, { origin: WAKE_ORIGIN.heartbeat, wake: true })
const cardAnswerEvent = (target, key, sessionId, deckId = WAKE.deckId) =>
  wakeEvent(target, key, { origin: WAKE_ORIGIN.cardAnswer, wake: false, payloadRef: { sessionId, deckId } })
const deckCloseEvent = (target, key, sessionId, deckId = WAKE.deckId) =>
  wakeEvent(target, key, { origin: WAKE_ORIGIN.deckClose, wake: true, payloadRef: { sessionId, deckId } })

const seqsOf = (records) => records.map(({ seq }) => seq)
const keysOf = (message) => decodeWakeSource(message).map(({ key }) => key)

function assertInvalidRefusal(fn, label) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof Error, label + ': expected Error')
    assert.equal(error.name, WAKE_STORE.errorName, label + ': expected WakeRefusal')
    assert.equal(error.code, WAKE.invalidCode, label + ': expected wake-invalid')
    return true
  })
}

/**
 * Deterministic fake clock and timer host.
 * Time only moves via setNow/advance/advanceTo; due timers fire via fireDue/flush so tests
 * can deterministically inspect pre-deadline states and stage timer/idle collisions.
 */
function createFakeClock(start = CLOCK.start) {
  let now = start
  let seq = 0
  const pending = new Map()

  const timers = Object.freeze({
    setTimeout(fn, ms = 0) {
      const id = ++seq
      const delay = Math.max(0, Number(ms) || 0)
      pending.set(id, { id, fn, delay, due: now + delay })
      const handle = { id, unref: () => handle, ref: () => handle, hasRef: () => false }
      return handle
    },
    clearTimeout(handle) {
      pending.delete(handle?.id ?? handle)
    },
  })

  function fireDue() {
    const due = [...pending.values()]
      .filter((entry) => entry.due <= now)
      .sort((a, b) => a.due - b.due || a.id - b.id)
    let fired = 0
    for (const entry of due) {
      if (!pending.delete(entry.id)) continue
      fired += 1
      entry.fn()
    }
    return fired
  }

  function fireTimer(id) {
    const entry = pending.get(id)
    if (!entry) return false
    pending.delete(id)
    entry.fn()
    return true
  }

  async function flush() {
    let quietTurns = 0
    for (let i = 0; i < CLOCK.flushLimit; i += 1) {
      const fired = fireDue()
      await setImmediate()
      if (fired === 0 && fireDue() === 0) {
        quietTurns += 1
        if (quietTurns >= CLOCK.idleDrainTurns) return
      } else {
        quietTurns = 0
      }
    }
    assert.fail('fake clock flush did not reach quiescence within ' + CLOCK.flushLimit + ' turns')
  }

  return {
    timers,
    now: () => now,
    setNow(ms) {
      assert.ok(ms >= now, 'fake clock cannot move backwards')
      now = ms
    },
    fireDue,
    fireTimer,
    pendingTimers: () =>
      [...pending.values()]
        .map(({ id, due, delay }) => ({ id, due, delay }))
        .sort((a, b) => a.due - b.due || a.id - b.id),
    flush,
    async advance(ms) {
      assert.ok(ms >= 0, 'advance delta must be non-negative')
      now += ms
      await flush()
    },
    async advanceTo(ms) {
      assert.ok(ms >= now, 'advanceTo target must be >= current time')
      now = ms
      await flush()
    },
  }
}

/**
 * Minimal DSH Agent double implementing the public Agent/Session/Inbox/Context contract.
 * Session-level events (session/event, session/flush) are broadcast across the world's shared
 * session bus to match Cordis delivery and verify per-target session filtering.
 */
function createMockAgent(id, clock, sharedSessionBus, { busy = false, maintenanceBusy = false, nextStep = [], sessionEvents = [], createdAt = clock.now() } = {}) {
  const listeners = new Map()
  const sessionLog = [...sessionEvents]
  let seq = sessionLog.length
  let turnNumber = 0
  let inMaintenance = false
  let idleWaiters = []
  let isBusy = busy
  let isMaintenanceBusy = maintenanceBusy

  const session = {
    id,
    header: { createdAt },
    snapshotEvents: () => [...sessionLog],
  }

  const nextTurn = []
  const stepQueue = [...nextStep]
  const followups = []
  const wakes = []

  function resolveIdleWaiters() {
    if (isBusy || isMaintenanceBusy || inMaintenance) return
    const waiters = idleWaiters
    idleWaiters = []
    for (const resolve of waiters) resolve()
  }

  function addListener(name, fn) {
    if (!listeners.has(name)) listeners.set(name, new Set())
    listeners.get(name).add(fn)
    return () => { listeners.get(name)?.delete(fn) }
  }

  function emitLocal(name, ...args) {
    const handlers = [...(listeners.get(name) ?? [])]
    return Promise.all(handlers.map((fn) => fn(...args)))
  }

  function recordWake(method, message, target, wakeup) {
    const at = clock.now()
    const items = decodeWakeSource(message)
    const entry = { method, message, target, wakeup, at, items, keys: items.map(({ key }) => key) }
    if (wakeup) wakes.push(entry)
    if (method === 'followup' || (method === 'send' && target === DSH.nextTurn && wakeup)) {
      followups.push(entry)
    }
    return entry
  }

  const agent = {
    id,
    session,
    followups,
    wakes,
    whenIdleCalls: 0,
    maintenanceCalls: 0,
    get busy() { return isBusy },
    get status() { return isBusy ? DSH.running : DSH.idle },
    inbox: {
      nextTurn,
      nextStep: stepQueue,
      remove(messageId) {
        for (const queue of [nextTurn, stepQueue]) {
          const index = queue.findIndex((message) => message.id === messageId)
          if (index !== -1) {
            queue.splice(index, 1)
            return true
          }
        }
        return false
      },
    },
    ctx: {
      on(name, fn) {
        if (name === DSH.sessionEvent || name === DSH.sessionFlush) {
          return sharedSessionBus.on(name, fn)
        }
        return addListener(name, fn)
      },
    },
    runMaintenance(job) {
      agent.maintenanceCalls += 1
      if (isBusy || isMaintenanceBusy || inMaintenance) {
        throw new Error('fbtest: agent ' + id + ' is not idle')
      }
      inMaintenance = true
      const controller = new AbortController()
      return Promise.resolve()
        .then(() => job(controller.signal))
        .finally(() => {
          inMaintenance = false
          resolveIdleWaiters()
        })
    },
    whenIdle() {
      agent.whenIdleCalls += 1
      if (isBusy || isMaintenanceBusy || inMaintenance) {
        return new Promise((resolve) => { idleWaiters.push(resolve) })
      }
      return Promise.resolve()
    },
    send(message, target, wakeup) {
      if (target === DSH.nextTurn) nextTurn.push(message)
      else stepQueue.push(message)
      recordWake('send', message, target, wakeup)
    },
    followup(message) {
      nextTurn.push(message)
      recordWake('followup', message, DSH.nextTurn, true)
    },
    steer(message) {
      stepQueue.push(message)
      recordWake('steer', message, DSH.nextStep, true)
    },
    inject(message) {
      stepQueue.push(message)
    },
    cancel() {},
    emit: emitLocal,
    emitStatus(status) {
      return emitLocal(DSH.status, { agent, status })
    },
    setBusy({ emit = true } = {}) {
      isBusy = true
      if (emit) return emitLocal(DSH.status, { agent, status: DSH.running })
    },
    setIdle({ emit = true } = {}) {
      isBusy = false
      resolveIdleWaiters()
      if (emit) return emitLocal(DSH.status, { agent, status: DSH.idle })
    },
    setMaintenanceBusy(flag) {
      isMaintenanceBusy = flag
      if (!flag) resolveIdleWaiters()
    },
    emitTurnStart() {
      turnNumber += 1
      return agent.emitSessionEvent(DSH.turnStart, { turn: turnNumber })
    },
    emitTurnEnd(reason = DSH.completed) {
      return agent.emitSessionEvent(DSH.turnEnd, { turn: turnNumber, reason })
    },
    emitUserMessage(message) {
      return agent.emitSessionEvent(DSH.userMessage, message)
    },
    emitInboxClaimed(message) {
      return emitLocal(DSH.inboxClaimed, { agent, message, turn: turnNumber })
    },
    emitSessionEvent(type, data) {
      const entry = { type, seq: ++seq, time: clock.now(), data }
      sessionLog.push(entry)
      return sharedSessionBus.emit(DSH.sessionEvent, session, entry)
    },
    emitSessionFlush() {
      return sharedSessionBus.emit(DSH.sessionFlush, session)
    },
    runPreStep(messages, { turn = turnNumber || 1, step = 1 } = {}) {
      const payload = { agent, messages, turn, step, signal: new AbortController().signal }
      const chain = [...(listeners.get(DSH.preStep) ?? [])]
      const next = (index) =>
        index < chain.length
          ? chain[index](payload, () => next(index + 1))
          : Promise.resolve({ kind: DSH.enterStep, messages })
      return next(0)
    },
    async completeTurn(message, { reason = DSH.completed } = {}) {
      agent.setBusy()
      agent.emitTurnStart()
      agent.emitInboxClaimed(message)
      const decision = await agent.runPreStep([message])
      const admitted = decision?.messages ?? [message]
      for (const entry of admitted) agent.emitUserMessage(entry)
      await agent.emitSessionFlush()
      agent.emitTurnEnd(reason)
      agent.setIdle()
      return { decision, admitted }
    },
  }

  return agent
}

function createSessionBus() {
  const listeners = new Map()
  return {
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set())
      listeners.get(name).add(fn)
      return () => { listeners.get(name)?.delete(fn) }
    },
    emit(name, ...args) {
      const handlers = [...(listeners.get(name) ?? [])]
      return Promise.all(handlers.map((fn) => fn(...args)))
    },
  }
}

/**
 * Real DSH storage + openWakeStore + createWakeQueue + createWakeDriver fixture.
 * Supports cold reopen over the exact same on-disk storage directory.
 */
async function createWorld(t, { delaySeconds = CLOCK.delaySeconds, activate, isDirectInput, start = CLOCK.start } = {}) {
  const dirs = new TempDirsHelper()
  const root = dirs.make(WAKE.tempPrefix)
  const clock = createFakeClock(start)
  let currentDelay = delaySeconds
  let ctx, queue, driver

  async function closeInstance() {
    try { driver?.close() } finally {
      try { await queue?.close() } finally { await ctx?.fiber.dispose() }
    }
    ctx = queue = driver = undefined
  }

  t.after(async () => {
    try { await closeInstance() } finally { await dirs.remove(root) }
  })

  async function open(overrides = {}) {
    await closeInstance()
    const storage = await storageContext(root)
    ctx = storage.ctx
    const store = await openWakeStore(ctx, storage.helpers)
    queue = createWakeQueue({ store, now: clock.now, delaySeconds: () => currentDelay })
    driver = createWakeDriver({
      queue,
      activate: overrides.activate ?? activate,
      now: clock.now,
      timers: clock.timers,
      logger: SILENT_LOGGER,
      isDirectInput: overrides.isDirectInput ?? isDirectInput,
    })
    const sessionBus = createSessionBus()
    return {
      clock,
      store,
      queue,
      driver,
      a: queue.forTarget(TARGET.a),
      b: queue.forTarget(TARGET.b),
      c: queue.forTarget(TARGET.c),
      main: queue.forTarget(TARGET.main),
      makeAgent: (id, opts) => createMockAgent(id, clock, sessionBus, opts),
      setDelaySeconds(seconds) { currentDelay = seconds },
      reopen: open,
    }
  }

  return open()
}

test('Q02-1: busy target A past its deadline does not block idle target B from claiming at B deadline', async (t) => {
  const w = await createWorld(t)
  const agentA = w.makeAgent(SESSION_ID.a, { busy: true })
  const agentB = w.makeAgent(SESSION_ID.b, { busy: false })
  w.driver.bind(agentA, TARGET.a)
  w.driver.bind(agentB, TARGET.b)
  await w.driver.start()
  await w.clock.flush()

  const dueA = CLOCK.start + CLOCK.windowMs
  const dueB = CLOCK.start + CLOCK.offsetB + CLOCK.windowMs

  await w.queue.enqueue(wakeEvent(TARGET.a, 'a-1'))
  assert.equal(w.a.dueAt(), dueA)
  assert.equal(w.a.pending()[0].dueAtMs, dueA)

  await w.clock.advanceTo(CLOCK.start + CLOCK.offsetB)
  await w.queue.enqueue(wakeEvent(TARGET.b, 'b-1'))
  assert.equal(w.b.dueAt(), dueB)
  assert.equal(w.b.pending()[0].dueAtMs, dueB)
  assert.equal(w.a.dueAt(), dueA)

  // Boundary checks before B's deadline: A-1ms, A's deadline, B-1ms.
  for (const checkpoint of [dueA - CLOCK.edgeMs, dueA, dueB - CLOCK.edgeMs]) {
    await w.clock.advanceTo(checkpoint)
    assert.equal(agentB.followups.length, 0, 'B must not claim before its deadline at ' + checkpoint)
    assert.equal(agentA.followups.length, 0, 'busy A must not claim at ' + checkpoint)
    assert.equal(w.a.pending().length, 1, 'A record remains pending at ' + checkpoint)
    assert.equal(w.a.pending()[0].dueAtMs, dueA, 'A dueAtMs stays unchanged at ' + checkpoint)
    assert.equal(w.a.dueAt(), dueA, 'A dueAt() stays at its original deadline at ' + checkpoint)
    assert.equal(w.b.dueAt(), dueB, 'B dueAt() stays unchanged at ' + checkpoint)
  }

  // At B's exact deadline: B claims its batch while A remains pending and untouched.
  await w.clock.advanceTo(dueB)
  assert.equal(agentB.followups.length, 1, 'B claims exactly once at its deadline')
  assert.equal(agentB.followups[0].at, dueB)
  assert.deepEqual(agentB.followups[0].keys, ['b-1'])
  assert.deepEqual(w.b.members(agentB.followups[0].message.id).map(({ key }) => key), ['b-1'])
  assert.equal(w.b.dueAt(), null)

  assert.equal(agentA.followups.length, 0, 'busy A still has zero followups after B claims')
  assert.equal(w.a.pending().length, 1)
  assert.equal(w.a.pending()[0].dueAtMs, dueA)
  assert.equal(w.a.dueAt(), dueA)

  t.diagnostic('Q02-1 ' + JSON.stringify({
    enqueuedAt: { a: CLOCK.start, b: CLOCK.start + CLOCK.offsetB },
    dueAt: { a: dueA, b: dueB },
    bClaim: { at: agentB.followups[0].at, keys: agentB.followups[0].keys },
    aPendingDueAtMs: w.a.pending()[0].dueAtMs,
  }))
})

test('Q02-2: releasing overdue A with duplicate idle notifications hands over immediately once without resending B', async (t) => {
  const w = await createWorld(t)
  const agentA = w.makeAgent(SESSION_ID.a, { busy: true })
  const agentB = w.makeAgent(SESSION_ID.b, { busy: false })
  w.driver.bind(agentA, TARGET.a)
  w.driver.bind(agentB, TARGET.b)
  await w.driver.start()
  await w.clock.flush()

  const dueA = CLOCK.start + CLOCK.windowMs
  const dueB = CLOCK.start + CLOCK.offsetB + CLOCK.windowMs
  const releaseAt = dueB + CLOCK.postReleaseOffset

  await w.queue.enqueue(wakeEvent(TARGET.a, 'a-overdue'))
  await w.clock.advanceTo(CLOCK.start + CLOCK.offsetB)
  await w.queue.enqueue(wakeEvent(TARGET.b, 'b-normal'))

  await w.clock.advanceTo(dueB)
  assert.equal(agentB.followups.length, 1)
  assert.deepEqual(agentB.followups[0].keys, ['b-normal'])
  await agentB.completeTurn(agentB.followups[0].message)
  await w.clock.flush()
  assert.deepEqual(w.b.pending(), [])

  // Advance well past both deadlines while A is still busy.
  await w.clock.advanceTo(releaseAt)
  assert.equal(agentA.followups.length, 0)
  assert.equal(w.a.dueAt(), dueA)

  // Release A and simultaneously deliver duplicate idle signals, turn/end, rechecks, and due timer ticks.
  agentA.setIdle()
  agentA.emitStatus(DSH.idle)
  agentA.emitStatus(DSH.idle)
  agentA.emitTurnEnd(DSH.completed)
  w.driver.recheck(TARGET.a)
  w.driver.recheck()
  w.clock.fireDue()
  await w.clock.flush()

  assert.equal(agentA.followups.length, 1, 'A hands over exactly once')
  assert.equal(agentA.followups[0].at, releaseAt, 'A hands over immediately at release without another quiet window')
  assert.deepEqual(agentA.followups[0].keys, ['a-overdue'])
  assert.equal(agentB.followups.length, 1, 'B is not resent')

  // Advancing past further quiet windows never produces a duplicate handoff.
  await w.clock.advance(CLOCK.windowMs * 2)
  assert.equal(agentA.followups.length, 1)
  assert.equal(agentB.followups.length, 1)

  t.diagnostic('Q02-2 ' + JSON.stringify({
    dueAt: { a: dueA, b: dueB },
    releaseAt,
    aClaim: { at: agentA.followups[0].at, keys: agentA.followups[0].keys },
    bFollowups: agentB.followups.length,
  }))
})

test('Q02-3: ordinary deferral on A, immediate wake on B, and standalone context-only isolation', async (t) => {
  const w = await createWorld(t)
  const agentA = w.makeAgent(SESSION_ID.a)
  const agentB = w.makeAgent(SESSION_ID.b)
  const agentC = w.makeAgent(SESSION_ID.c)
  w.driver.bind(agentA, TARGET.a)
  w.driver.bind(agentB, TARGET.b)
  w.driver.bind(agentC, TARGET.c)
  await w.driver.start()
  await w.clock.flush()

  const initialDue = CLOCK.start + CLOCK.windowMs
  const deferAt = CLOCK.start + CLOCK.deferA
  const deferredDueA = deferAt + CLOCK.windowMs
  const immediateAt = CLOCK.start + CLOCK.immediateB

  await w.queue.enqueue([
    wakeEvent(TARGET.a, 'a-1'),
    wakeEvent(TARGET.b, 'b-1'),
    contextEvent(TARGET.c, 'c-context-only'),
  ])
  assert.equal(w.a.dueAt(), initialDue)
  assert.equal(w.b.dueAt(), initialDue)
  assert.equal(w.c.dueAt(), null)

  // Ordinary arrival on A defers A's deadline without affecting B or C.
  await w.clock.advanceTo(deferAt)
  await w.queue.enqueue(wakeEvent(TARGET.a, 'a-2'))
  assert.equal(w.a.dueAt(), deferredDueA)
  assert.equal(w.b.dueAt(), initialDue)
  assert.equal(w.c.dueAt(), null)

  // Immediate event on B fires B right away without pulling A early.
  await w.clock.advanceTo(immediateAt)
  await w.queue.enqueue(immediateEvent(TARGET.b, 'b-imm'))
  await w.clock.flush()

  assert.equal(agentB.followups.length, 1, 'B fires immediately on immediate event')
  assert.equal(agentB.followups[0].at, immediateAt)
  assert.deepEqual(agentB.followups[0].keys, ['b-1', 'b-imm'])
  assert.equal(agentA.followups.length, 0, 'A is not pulled early by B immediate wake')
  assert.equal(w.a.dueAt(), deferredDueA)
  assert.equal(agentC.followups.length, 0)
  assert.equal(w.c.dueAt(), null)

  // Finish B's turn, then leave a standalone context-only record on B as well.
  await agentB.completeTurn(agentB.followups[0].message)
  await w.clock.flush()
  await w.queue.enqueue(contextEvent(TARGET.b, 'b-context-alone'))
  assert.equal(w.b.dueAt(), null)

  // Old deadline and 1ms before A's deferred deadline: still no turn on A, B, or C.
  for (const checkpoint of [initialDue, deferredDueA - CLOCK.edgeMs]) {
    await w.clock.advanceTo(checkpoint)
    assert.equal(agentA.followups.length, 0, 'A must wait until deferred deadline at ' + checkpoint)
    assert.equal(agentB.followups.length, 1, 'standalone context on B must not fire at ' + checkpoint)
    assert.equal(agentC.followups.length, 0, 'standalone context on C must not fire at ' + checkpoint)
  }

  // A fires at its deferred deadline with both coalesced members.
  await w.clock.advanceTo(deferredDueA)
  assert.equal(agentA.followups.length, 1)
  assert.equal(agentA.followups[0].at, deferredDueA)
  assert.deepEqual(agentA.followups[0].keys, ['a-1', 'a-2'])

  // Well past another quiet window: standalone context-only records on B and C never start turns.
  await w.clock.advance(CLOCK.windowMs * 2)
  assert.equal(w.b.dueAt(), null)
  assert.equal(w.c.dueAt(), null)
  assert.equal(agentB.followups.length, 1)
  assert.equal(agentC.followups.length, 0)
  assert.deepEqual(w.b.pending().map(({ key }) => key), ['b-context-alone'])
  assert.deepEqual(w.c.pending().map(({ key }) => key), ['c-context-only'])
})

test('Q02 race: idle notification colliding with timer callback re-reads state and never double-takes or takes early', async (t) => {
  const w = await createWorld(t)
  const agentA = w.makeAgent(SESSION_ID.a, { busy: true })
  const agentB = w.makeAgent(SESSION_ID.b, { busy: false })
  const agentC = w.makeAgent(SESSION_ID.c, { maintenanceBusy: true })
  w.driver.bind(agentA, TARGET.a)
  w.driver.bind(agentB, TARGET.b)
  w.driver.bind(agentC, TARGET.c)
  await w.driver.start()
  await w.clock.flush()

  const dueInitial = CLOCK.start + CLOCK.windowMs
  const extendAt = CLOCK.start + CLOCK.deferA
  const extendedDueB = extendAt + CLOCK.windowMs

  await w.queue.enqueue([
    wakeEvent(TARGET.a, 'a-collide'),
    wakeEvent(TARGET.b, 'b-1'),
    wakeEvent(TARGET.c, 'c-maint'),
  ])

  // Extend B's deadline before the original timer fires.
  await w.clock.advanceTo(extendAt)
  await w.queue.enqueue(wakeEvent(TARGET.b, 'b-2'))
  assert.equal(w.b.dueAt(), extendedDueB)

  // Move clock to the initial deadline without auto-firing timers, then collide A's idle edge with due timers
  // and send spurious idle/recheck signals to B before B's extended deadline.
  w.clock.setNow(dueInitial)
  agentA.setIdle()
  agentB.emitStatus(DSH.idle)
  w.driver.recheck(TARGET.b)
  w.clock.fireDue()
  await w.clock.flush()

  assert.equal(agentA.followups.length, 1, 'colliding idle + timer claims A exactly once')
  assert.equal(agentA.followups[0].at, dueInitial)
  assert.deepEqual(agentA.followups[0].keys, ['a-collide'])

  assert.equal(agentB.followups.length, 0, 'B must not take early after deadline extension')
  assert.equal(w.b.dueAt(), extendedDueB)

  // C has status === 'idle' yet runMaintenance is held: must not deliver until maintenance releases.
  assert.equal(agentC.status, DSH.idle)
  assert.equal(agentC.followups.length, 0)
  assert.equal(w.c.dueAt(), dueInitial)

  // Release C's maintenance lock without any status edge: coalesced whenIdle continuation delivers immediately.
  const releaseCAt = dueInitial + CLOCK.offsetB
  await w.clock.advanceTo(releaseCAt)
  agentC.setMaintenanceBusy(false)
  await w.clock.flush()
  assert.equal(agentC.followups.length, 1)
  assert.equal(agentC.followups[0].at, releaseCAt)
  assert.deepEqual(agentC.followups[0].keys, ['c-maint'])

  // B finally delivers at its extended deadline with both members.
  await w.clock.advanceTo(extendedDueB - CLOCK.edgeMs)
  assert.equal(agentB.followups.length, 0)
  await w.clock.advanceTo(extendedDueB)
  assert.equal(agentB.followups.length, 1)
  assert.equal(agentB.followups[0].at, extendedDueB)
  assert.deepEqual(agentB.followups[0].keys, ['b-1', 'b-2'])
})

test('Q02 busy isolation: pending whenIdle() on A never blocks main or B and does not spam whenIdle() on unrelated queue changes', async (t) => {
  const w = await createWorld(t)
  const agentMain = w.makeAgent(SESSION_ID.main)
  const agentA = w.makeAgent(SESSION_ID.a, { busy: true })
  const agentB = w.makeAgent(SESSION_ID.b)
  w.driver.bind(agentMain)
  w.driver.bind(agentA, TARGET.a)
  w.driver.bind(agentB, TARGET.b)
  await w.driver.start()
  await w.clock.flush()

  const dueA = CLOCK.start + CLOCK.windowMs
  await w.queue.enqueue(wakeEvent(TARGET.a, 'a-busy'))
  await w.clock.advanceTo(dueA)
  assert.equal(agentA.followups.length, 0)
  assert.equal(w.a.dueAt(), dueA)

  const idleCallsAfterOverdue = agentA.whenIdleCalls
  assert.ok(idleCallsAfterOverdue <= 1, 'at most one whenIdle() subscription while A stays busy')

  // Unrelated queue traffic on main (omitted target) and B plus repeated rechecks.
  const secondBatchAt = dueA + CLOCK.edgeMs
  const dueSecond = secondBatchAt + CLOCK.windowMs
  await w.clock.advanceTo(secondBatchAt)
  await w.queue.enqueue(wakeEvent(undefined, 'main-1'))
  await w.queue.enqueue(wakeEvent(TARGET.b, 'b-1'))
  await w.queue.enqueue(wakeEvent(TARGET.b, 'b-2'))
  w.driver.recheck(TARGET.b)
  w.driver.recheck(TARGET.main)
  w.driver.recheck()
  await w.clock.flush()

  assert.equal(agentA.whenIdleCalls, idleCallsAfterOverdue, 'unrelated traffic and rechecks must not spam whenIdle() on busy A')

  await w.clock.advanceTo(dueSecond)
  assert.equal(agentMain.followups.length, 1)
  assert.equal(agentMain.followups[0].at, dueSecond)
  assert.deepEqual(agentMain.followups[0].keys, ['main-1'])
  assert.equal(agentB.followups.length, 1)
  assert.equal(agentB.followups[0].at, dueSecond)
  assert.deepEqual(agentB.followups[0].keys, ['b-1', 'b-2'])

  assert.equal(agentA.followups.length, 0)
  assert.equal(agentA.whenIdleCalls, idleCallsAfterOverdue)

  // Releasing A afterwards still hands over immediately.
  const releaseAt = dueSecond + CLOCK.offsetB
  await w.clock.advanceTo(releaseAt)
  agentA.setIdle()
  await w.clock.flush()
  assert.equal(agentA.followups.length, 1)
  assert.equal(agentA.followups[0].at, releaseAt)
  assert.deepEqual(agentA.followups[0].keys, ['a-busy'])
})

test('Q02 cold activation & backoff: failing or slow activate(A) backs off only A without rewriting dueAtMs while B activates and delivers normally', async (t) => {
  const activations = []
  const slowGateA = Promise.withResolvers()
  let attemptsA = 0
  let agentA, agentB
  let world

  const activate = async (target) => {
    activations.push({ target: structuredClone(target), at: world.clock.now() })
    if (target.kind === 'task' && target.sessionId === SESSION_ID.a) {
      attemptsA += 1
      if (attemptsA === 1) throw new Error('fbtest: activate A failed')
      await slowGateA.promise
      agentA = world.makeAgent(SESSION_ID.a)
      world.driver.bind(agentA, TARGET.a)
      return agentA
    }
    if (target.kind === 'task' && target.sessionId === SESSION_ID.b) {
      agentB = world.makeAgent(SESSION_ID.b)
      world.driver.bind(agentB, TARGET.b)
      return agentB
    }
    assert.fail('unexpected activate target: ' + JSON.stringify(target))
  }

  world = await createWorld(t, { activate })
  await world.driver.start()
  await world.clock.flush()

  const dueA = CLOCK.start + CLOCK.windowMs
  const dueB = CLOCK.start + CLOCK.offsetB + CLOCK.windowMs
  const retryAt = dueA + CLOCK.retryMs

  await world.queue.enqueue(wakeEvent(TARGET.a, 'a-cold'))
  await world.clock.advanceTo(CLOCK.start + CLOCK.offsetB)
  await world.queue.enqueue(wakeEvent(TARGET.b, 'b-cold'))

  // A's first activation fails at dueA; its stored dueAtMs must remain untouched.
  await world.clock.advanceTo(dueA)
  assert.equal(attemptsA, 1)
  assert.equal(world.a.pending().length, 1)
  assert.equal(world.a.pending()[0].dueAtMs, dueA, 'activation failure backoff must not rewrite stored dueAtMs')
  assert.equal(world.a.dueAt(), dueA)

  // While A is in backoff, B activates and delivers on time at dueB.
  await world.clock.advanceTo(dueB)
  assert.ok(agentB, 'B activated normally while A is in backoff')
  assert.equal(agentB.followups.length, 1)
  assert.equal(agentB.followups[0].at, dueB)
  assert.deepEqual(agentB.followups[0].keys, ['b-cold'])
  assert.equal(attemptsA, 1, 'A must not retry before retryMs elapses')

  // Boundary: 1ms before retryMs A still has not retried.
  await world.clock.advanceTo(retryAt - CLOCK.edgeMs)
  assert.equal(attemptsA, 1)

  // At retryAt: A starts its 2nd activation and stays in-flight (activating).
  await world.clock.advanceTo(retryAt)
  assert.equal(attemptsA, 2)

  // Concurrent rechecks / arrivals on A do not spawn duplicate activate(A) calls,
  // while B continues delivering immediately.
  world.driver.recheck(TARGET.a)
  await world.queue.enqueue(immediateEvent(TARGET.b, 'b-during-slow-a'))
  await world.clock.flush()
  assert.equal(attemptsA, 2, 'in-flight activation deduplicates concurrent checks on A')
  assert.equal(agentB.followups.length, 2)
  assert.equal(agentB.followups[1].at, retryAt)
  assert.deepEqual(agentB.followups[1].keys, ['b-during-slow-a'])

  // Once A's slow activation completes, A delivers immediately.
  slowGateA.resolve()
  await world.clock.flush()
  assert.ok(agentA)
  assert.equal(agentA.followups.length, 1)
  assert.equal(agentA.followups[0].at, retryAt)
  assert.deepEqual(agentA.followups[0].keys, ['a-cold'])
  assert.deepEqual(
    activations.map(({ target, at }) => [target, at]),
    [[TARGET.a, dueA], [TARGET.b, dueB], [TARGET.a, retryAt]],
  )
})

test('Q02 per-target controls: pauseDispatch, unbind, and turn/start affect only their own target', async (t) => {
  const w = await createWorld(t)
  const agentMain = w.makeAgent(SESSION_ID.main)
  const agentA = w.makeAgent(SESSION_ID.a)
  const agentB = w.makeAgent(SESSION_ID.b)
  w.driver.bind(agentMain)
  w.driver.bind(agentA, TARGET.a)
  w.driver.bind(agentB, TARGET.b)
  await w.driver.start()
  await w.clock.flush()

  // 1. pauseDispatch(true, A) pauses only A; main and B still dispatch on time.
  w.driver.pauseDispatch(true, TARGET.a)
  const firstDue = CLOCK.start + CLOCK.windowMs
  await w.queue.enqueue([
    wakeEvent(TARGET.main, 'm-1'),
    wakeEvent(TARGET.a, 'a-paused'),
    wakeEvent(TARGET.b, 'b-1'),
  ])
  await w.clock.advanceTo(firstDue)
  assert.equal(agentMain.followups.length, 1)
  assert.deepEqual(agentMain.followups[0].keys, ['m-1'])
  assert.equal(agentB.followups.length, 1)
  assert.deepEqual(agentB.followups[0].keys, ['b-1'])
  assert.equal(agentA.followups.length, 0, 'paused A does not dispatch')
  assert.equal(w.a.dueAt(), firstDue)

  // Resuming A hands over overdue work immediately.
  const resumeAt = firstDue + CLOCK.offsetB
  await w.clock.advanceTo(resumeAt)
  assert.equal(agentA.followups.length, 0)
  w.driver.pauseDispatch(false, TARGET.a)
  await w.clock.flush()
  assert.equal(agentA.followups.length, 1)
  assert.equal(agentA.followups[0].at, resumeAt)
  assert.deepEqual(agentA.followups[0].keys, ['a-paused'])

  // 2. unbind(agentA, A) disarms only A's timer and detaches A's listeners; B still fires.
  const secondDue = resumeAt + CLOCK.windowMs
  await w.queue.enqueue([
    wakeEvent(TARGET.a, 'a-unbound'),
    wakeEvent(TARGET.b, 'b-2'),
  ])
  w.driver.unbind(agentA, TARGET.a)
  await w.clock.advanceTo(secondDue)
  assert.equal(agentB.followups.length, 2)
  assert.deepEqual(agentB.followups[1].keys, ['b-2'])
  assert.equal(agentA.followups.length, 1, 'unbound A does not receive new followups')
  agentA.emitStatus(DSH.idle)
  await w.clock.flush()
  assert.equal(agentA.followups.length, 1, 'detached A idle events are ignored')

  // 3. unbind(agentB) without explicit target unbinds whichever target holds agentB, leaving main intact.
  const thirdDue = secondDue + CLOCK.windowMs
  await w.queue.enqueue([
    wakeEvent(TARGET.main, 'm-2'),
    wakeEvent(TARGET.b, 'b-unbound'),
  ])
  w.driver.unbind(agentB)
  await w.clock.advanceTo(thirdDue)
  assert.equal(agentMain.followups.length, 2)
  assert.deepEqual(agentMain.followups[1].keys, ['m-2'])
  assert.equal(agentB.followups.length, 2)

  // 4. turn/start on A does not disarm or block B.
  w.driver.bind(agentA, TARGET.a)
  w.driver.bind(agentB, TARGET.b)
  await w.clock.flush()
  // Drain the previously unbound records that became deliverable on rebind.
  assert.equal(agentA.followups.length, 2)
  assert.equal(agentB.followups.length, 3)

  const fourthDue = thirdDue + CLOCK.windowMs
  await w.queue.enqueue([
    wakeEvent(TARGET.a, 'a-turn-busy'),
    wakeEvent(TARGET.b, 'b-unaffected'),
  ])
  await w.clock.advanceTo(thirdDue + CLOCK.offsetB)
  agentA.setBusy()
  agentA.emitTurnStart()
  await w.clock.advanceTo(fourthDue)
  assert.equal(agentB.followups.length, 4)
  assert.deepEqual(agentB.followups[3].keys, ['b-unaffected'])
  assert.equal(agentA.followups.length, 2, 'A in an active turn does not take its own pending wake')
})

test('Q02 cross-target isolation: cardAnswer/deckClose, direct preStep drain, onTurnEnd, prepare, and bind validation', async (t) => {
  const directInput = { id: WAKE.directId, role: 'user', source: WAKE.directSource, content: [{ type: 'text', text: 'hi' }] }
  const w = await createWorld(t, { isDirectInput: (msg) => msg === directInput })
  const agentMain = w.makeAgent(SESSION_ID.main)
  const agentA = w.makeAgent(SESSION_ID.a)
  const agentB = w.makeAgent(SESSION_ID.b)

  // 1. bind() validation: mismatched agent.id, double-binding one agent across targets, and invalid targets.
  assertInvalidRefusal(() => w.driver.bind(agentA, TARGET.b), 'mismatched task sessionId')
  for (const invalid of INVALID_TARGETS) {
    assertInvalidRefusal(() => w.driver.bind(agentA, invalid), 'bind invalid target')
    assertInvalidRefusal(() => w.driver.unbind(agentA, invalid), 'unbind invalid target')
    assertInvalidRefusal(() => w.driver.prepare(agentA, invalid), 'prepare invalid target')
    assertInvalidRefusal(() => w.driver.recheck(invalid), 'recheck invalid target')
    assertInvalidRefusal(() => w.driver.pauseDispatch(true, invalid), 'pauseDispatch invalid target')
    assertInvalidRefusal(() => w.driver.onTurnEnd(() => {}, invalid), 'onTurnEnd invalid target')
  }

  w.driver.bind(agentMain)
  w.driver.bind(agentA, TARGET.a)
  w.driver.bind(agentB, TARGET.b)
  assertInvalidRefusal(() => w.driver.bind(agentA, TARGET.main), 'simultaneous bind to main and task A')
  assertInvalidRefusal(
    () => w.driver.bind(agentMain, { kind: 'task', sessionId: SESSION_ID.main }),
    'simultaneous bind of main agent to task target',
  )
  await w.driver.start()
  await w.clock.flush()

  // 2. cardAnswer on A is not released by deckClose on B (even with matching deckId/sessionId).
  await w.queue.enqueue(cardAnswerEvent(TARGET.a, 'a-answer', SESSION_ID.a, WAKE.deckId))
  assert.equal(w.a.dueAt(), null)

  await w.clock.advance(CLOCK.offsetB)
  await w.queue.enqueue(deckCloseEvent(TARGET.b, 'b-close-own', SESSION_ID.b, WAKE.deckId))
  await w.queue.enqueue(deckCloseEvent(TARGET.b, 'b-close-spoof', SESSION_ID.a, WAKE.deckId))
  await w.clock.advance(CLOCK.windowMs * 2)

  assert.equal(w.a.dueAt(), null, 'B deckClose cannot make A cardAnswer due')
  assert.equal(agentA.followups.length, 0)
  assert.deepEqual(w.a.pending().map(({ key }) => key), ['a-answer'])

  // Matching deckClose on A itself releases A's cardAnswer immediately.
  const closeAt = w.clock.now()
  await w.queue.enqueue(deckCloseEvent(TARGET.a, 'a-close', SESSION_ID.a, WAKE.deckId))
  await w.clock.flush()
  assert.equal(agentA.followups.length, 1)
  assert.equal(agentA.followups[0].at, closeAt)
  assert.ok(agentA.followups[0].keys.includes('a-answer'))
  await agentA.completeTurn(agentA.followups[0].message)
  await w.clock.flush()
  assert.deepEqual(w.a.pending(), [])

  // Standalone deckClose markers on B released no answer on B and triggered no empty turn; discard them before step 3.
  assert.equal(agentB.followups.length, 0, 'standalone deckClose without matching cardAnswer on B triggers nothing')
  await w.queue.discard([
    { target: TARGET.b, source: WAKE.source, key: 'b-close-own' },
    { target: TARGET.b, source: WAKE.source, key: 'b-close-spoof' },
  ])
  await w.clock.flush()
  const bFollowupsBefore = agentB.followups.length

  // 3. Direct input preStep on A drains ONLY A, leaving B's pending work intact until B's deadline.
  const preStepStart = w.clock.now()
  const dueBoth = preStepStart + CLOCK.windowMs
  await w.queue.enqueue([
    wakeEvent(TARGET.a, 'a-direct-drain'),
    wakeEvent(TARGET.b, 'b-untouched'),
  ])
  await w.clock.advanceTo(preStepStart + CLOCK.offsetB)
  const decision = await agentA.runPreStep([directInput])
  assert.equal(decision.messages.length, 2, 'preStep prepends composite wake before direct input')
  assert.deepEqual(keysOf(decision.messages[0]), ['a-direct-drain'])
  assert.equal(decision.messages[1], directInput)
  assert.deepEqual(w.b.pending().map(({ key }) => key), ['b-untouched'])
  assert.equal(w.b.dueAt(), dueBoth)

  // Admit the drained turn on A, then verify B claims at dueBoth without touching A.
  for (const msg of decision.messages) agentA.emitUserMessage(msg)
  await agentA.emitSessionFlush()
  const aFollowupsBeforeDue = agentA.followups.length
  await w.clock.advanceTo(dueBoth)
  assert.equal(agentB.followups.length, bFollowupsBefore + 1)
  assert.equal(agentB.followups.at(-1).at, dueBoth)
  assert.deepEqual(agentB.followups.at(-1).keys, ['b-untouched'])
  assert.equal(agentA.followups.length, aFollowupsBeforeDue)
  await agentB.completeTurn(agentB.followups.at(-1).message)
  await w.clock.flush()

  // 4. onTurnEnd listeners are isolated per target (even over a shared session event bus).
  const factsMain = []
  const factsA = []
  const factsB = []
  const offMain = w.driver.onTurnEnd((fact) => factsMain.push(fact))
  const offA = w.driver.onTurnEnd((fact) => factsA.push(fact), TARGET.a)
  const offB = w.driver.onTurnEnd((fact) => factsB.push(fact), TARGET.b)

  await w.queue.enqueue([
    wakeEvent(TARGET.a, 'a-turn-fact', { origin: WAKE_ORIGIN.board }),
    wakeEvent(TARGET.b, 'b-turn-fact', { origin: WAKE_ORIGIN.board }),
    wakeEvent(TARGET.main, 'm-turn-fact', { origin: WAKE_ORIGIN.board }),
  ])
  await w.clock.advance(CLOCK.windowMs)

  await agentA.completeTurn(agentA.followups.at(-1).message)
  await w.clock.flush()
  assert.equal(factsA.length, 1)
  assert.equal(factsA[0].outcome, DSH.outcomeCompleted)
  assert.equal(factsA[0].sessionId, SESSION_ID.a)
  assert.deepEqual(factsA[0].admitted.map(({ key }) => key), ['a-turn-fact'])
  assert.equal(factsB.length, 0)
  assert.equal(factsMain.length, 0)

  await agentB.completeTurn(agentB.followups.at(-1).message)
  await w.clock.flush()
  assert.equal(factsB.length, 1)
  assert.equal(factsB[0].sessionId, SESSION_ID.b)
  assert.deepEqual(factsB[0].admitted.map(({ key }) => key), ['b-turn-fact'])
  assert.equal(factsA.length, 1)
  assert.equal(factsMain.length, 0)

  await agentMain.completeTurn(agentMain.followups.at(-1).message)
  await w.clock.flush()
  assert.equal(factsMain.length, 1)
  assert.equal(factsMain[0].sessionId, SESSION_ID.main)
  assert.deepEqual(factsMain[0].admitted.map(({ key }) => key), ['m-turn-fact'])

  offA()
  await agentA.completeTurn(directInput)
  await w.clock.flush()
  assert.equal(factsA.length, 1, 'unsubscribed A listener stops receiving facts')
  offMain()
  offB()

  // 5. prepare(agent, target) removes only provably owned copies for that target.
  const prepWorld = await createWorld(t)
  await prepWorld.queue.enqueue([
    wakeEvent(TARGET.a, 'prep-a'),
    wakeEvent(TARGET.b, 'prep-b'),
  ])
  const takeA = prepWorld.a.take()
  const takeB = prepWorld.b.take()
  const copyA = structuredClone(buildWakeMessage(takeA.messageId, prepWorld.a.members(takeA.messageId)))
  const copyB = structuredClone(buildWakeMessage(takeB.messageId, prepWorld.b.members(takeB.messageId)))

  const reopened = await prepWorld.reopen()
  const restoredA = reopened.makeAgent(SESSION_ID.a, { nextStep: [structuredClone(copyA), structuredClone(copyB)] })
  const restoredB = reopened.makeAgent(SESSION_ID.b, { nextStep: [structuredClone(copyA), structuredClone(copyB)] })

  reopened.driver.prepare(restoredA, TARGET.a)
  assert.deepEqual(restoredA.inbox.nextStep.map(({ id }) => id), [copyB.id], 'prepare(A) removes only A-owned copy')
  assert.deepEqual(restoredB.inbox.nextStep.map(({ id }) => id), [copyA.id, copyB.id], 'prepare(A) does not touch B')

  reopened.driver.prepare(restoredB, TARGET.b)
  assert.deepEqual(restoredB.inbox.nextStep.map(({ id }) => id), [copyA.id], 'prepare(B) removes only B-owned copy')
})

test('Q02 multi-target startup recovery: driver.start() resumes awaitingRequest on A, replays unapplied outcomes across targets, and dispatches pending due B independently', async (t) => {
  const w = await createWorld(t)
  assert.deepEqual(w.queue.targets(), [])

  // Register a failing source so settled outcomes stay durable and unapplied across restart.
  w.queue.registerSource({
    origin: WAKE_ORIGIN.plugin,
    isCurrent: () => true,
    async settle() { throw new Error('fbtest: source unavailable before crash') },
  })

  await w.queue.enqueue([
    wakeEvent(TARGET.a, 'a-admitted-before-crash'),
    wakeEvent(TARGET.b, 'b-settled-before-crash'),
  ])
  const claimA = w.a.take()
  const claimB = w.b.take()
  const membersA = w.a.members(claimA.messageId)
  const membersB = w.b.members(claimB.messageId)
  const admittedMsgA = buildWakeMessage(claimA.messageId, membersA)

  // A crashed after durable admission, before model request; B settled cleanly without awaitingRequest.
  await w.a.settle(claimA.messageId, WAKE.admitted, seqsOf(membersA), [], {
    messageId: claimA.messageId,
    sessionId: SESSION_ID.a,
    createdAt: CLOCK.start,
  })
  await w.b.settle(claimB.messageId, WAKE.admitted, seqsOf(membersB))

  // Also leave pending work on B that will be due upon restart.
  await w.queue.enqueue(wakeEvent(TARGET.b, 'b-pending-after-crash'))

  const targetsBeforeRestart = w.queue.targets()
  assert.ok(Object.isFrozen(targetsBeforeRestart), 'queue.targets() returns a frozen array')
  assert.equal(targetsBeforeRestart.length, 2)
  assert.ok(targetsBeforeRestart.some((x) => x.kind === 'task' && x.sessionId === SESSION_ID.a))
  assert.ok(targetsBeforeRestart.some((x) => x.kind === 'task' && x.sessionId === SESSION_ID.b))

  // Advance clock past B's deadline, then cold reopen.
  const restartAt = CLOCK.start + CLOCK.windowMs + CLOCK.offsetB
  await w.clock.advanceTo(restartAt)

  const activated = []
  let attemptsA = 0
  let agentA, agentB
  let next

  // Fail A's first startup activation to prove B still recovers and dispatches independently.
  next = await w.reopen({
    activate: async (target) => {
      activated.push({ target: structuredClone(target), at: next.clock.now() })
      if (target.kind === 'task' && target.sessionId === SESSION_ID.a) {
        attemptsA += 1
        if (attemptsA === 1) throw new Error('fbtest: startup activate A failed once')
        agentA = next.makeAgent(SESSION_ID.a, {
          createdAt: CLOCK.start,
          sessionEvents: [{ type: DSH.userMessage, seq: 1, time: CLOCK.start, data: admittedMsgA }],
        })
        next.driver.bind(agentA, TARGET.a)
        return agentA
      }
      if (target.kind === 'task' && target.sessionId === SESSION_ID.b) {
        agentB = next.makeAgent(SESSION_ID.b)
        next.driver.bind(agentB, TARGET.b)
        return agentB
      }
      assert.fail('unexpected startup activation: ' + JSON.stringify(target))
    },
  })

  const replayed = []
  next.driver.registerSource({
    origin: WAKE_ORIGIN.plugin,
    isCurrent: () => true,
    async settle(record) { replayed.push({ target: record.target, key: record.key }) },
  })

  await next.driver.start()
  await next.clock.flush()

  // Unapplied outcomes across BOTH targets were replayed at startup.
  assert.deepEqual(next.a.unapplied(), [])
  assert.deepEqual(next.b.unapplied(), [])
  assert.deepEqual(
    replayed.map(({ target, key }) => [target.sessionId, key]).sort(),
    [[SESSION_ID.a, 'a-admitted-before-crash'], [SESSION_ID.b, 'b-settled-before-crash']],
  )

  // B dispatched its pending due work immediately at startup despite A's activation failing.
  assert.ok(agentB, 'B activated at startup')
  assert.equal(agentB.followups.length, 1)
  assert.equal(agentB.followups[0].at, restartAt)
  assert.deepEqual(agentB.followups[0].keys, ['b-pending-after-crash'])
  assert.equal(attemptsA, 1, 'A was attempted at startup solely for its awaitingRequest')

  // After retryMs, A retries startup recovery for its awaitingRequest without pulling any B work.
  const retryAt = restartAt + CLOCK.retryMs
  await next.clock.advanceTo(retryAt)
  assert.equal(attemptsA, 2)
  assert.ok(agentA, 'A activated on retry to resume awaitingRequest')
  assert.ok(agentA.wakes.length >= 1, 'A received a startup continuation wake')
  assert.ok(
    agentA.wakes.every((wake) => !wake.keys.includes('b-pending-after-crash')),
    'A continuation wake must never carry B pending records',
  )
  assert.equal(agentB.followups.length, 1, 'B is not re-sent when A recovers')

  await next.queue.close()
  assert.deepEqual(next.queue.targets(), [], 'queue.targets() is empty once closed')
})

test('Q02 multi-target startup recovery (bound): driver.start() resumes bound awaitingRequest on A independently of due pending work on B', async (t) => {
  const w = await createWorld(t)
  await w.queue.enqueue([
    wakeEvent(TARGET.a, 'a-bound-admitted'),
    wakeEvent(TARGET.b, 'b-bound-pending'),
  ])
  const claimA = w.a.take()
  const membersA = w.a.members(claimA.messageId)
  const admittedMsgA = buildWakeMessage(claimA.messageId, membersA)
  await w.a.settle(claimA.messageId, WAKE.admitted, seqsOf(membersA), [], {
    messageId: claimA.messageId,
    sessionId: SESSION_ID.a,
    createdAt: CLOCK.start,
  })

  const restartAt = CLOCK.start + CLOCK.windowMs + CLOCK.offsetB
  await w.clock.advanceTo(restartAt)

  const next = await w.reopen()
  const agentA = next.makeAgent(SESSION_ID.a, {
    createdAt: CLOCK.start,
    sessionEvents: [{ type: DSH.userMessage, seq: 1, time: CLOCK.start, data: admittedMsgA }],
  })
  const agentB = next.makeAgent(SESSION_ID.b)
  next.driver.bind(agentA, TARGET.a)
  next.driver.bind(agentB, TARGET.b)

  await next.driver.start()
  await next.clock.flush()

  assert.ok(agentA.wakes.length >= 1, 'bound A resumes its startup awaitingRequest')
  assert.ok(
    agentA.wakes.every((wake) => !wake.keys.includes('b-bound-pending')),
    'bound A recovery must not carry B pending work',
  )
  assert.equal(agentB.followups.length, 1, 'bound B dispatches its due pending work independently')
  assert.equal(agentB.followups[0].at, restartAt)
  assert.deepEqual(agentB.followups[0].keys, ['b-bound-pending'])
})

test('Q02 close: driver.close() disarms all per-target timers and stops observing all bound targets', async (t) => {
  const w = await createWorld(t)
  const agentMain = w.makeAgent(SESSION_ID.main)
  const agentA = w.makeAgent(SESSION_ID.a)
  const agentB = w.makeAgent(SESSION_ID.b)
  w.driver.bind(agentMain)
  w.driver.bind(agentA, TARGET.a)
  w.driver.bind(agentB, TARGET.b)

  const endedFacts = []
  w.driver.onTurnEnd((fact) => endedFacts.push(fact))
  w.driver.onTurnEnd((fact) => endedFacts.push(fact), TARGET.a)
  w.driver.onTurnEnd((fact) => endedFacts.push(fact), TARGET.b)

  await w.driver.start()
  await w.clock.flush()

  await w.queue.enqueue([
    wakeEvent(TARGET.main, 'm-close'),
    wakeEvent(TARGET.a, 'a-close'),
    wakeEvent(TARGET.b, 'b-close'),
  ])
  await w.clock.flush()
  assert.ok(w.clock.pendingTimers().length >= 3, 'each target with pending ordinary work arms a timer')

  w.driver.close()
  assert.deepEqual(w.clock.pendingTimers(), [], 'close() disarms all per-target timers')

  await w.clock.advance(CLOCK.windowMs * 2)
  agentMain.emitStatus(DSH.idle)
  agentA.emitStatus(DSH.idle)
  agentB.emitStatus(DSH.idle)
  agentA.emitTurnStart()
  agentA.emitTurnEnd(DSH.completed)
  agentB.emitTurnStart()
  agentB.emitTurnEnd(DSH.completed)
  await w.clock.flush()

  assert.equal(agentMain.followups.length, 0)
  assert.equal(agentA.followups.length, 0)
  assert.equal(agentB.followups.length, 0)
  assert.deepEqual(endedFacts, [])
})
