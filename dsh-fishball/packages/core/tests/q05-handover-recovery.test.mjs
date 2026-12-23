/**
 * Q05 (恢复写盘顺序不一致的交接 / recover a hand-over whose durable writes landed out of order; split task Q05).
 * Written from the task requirements and the lead's measured inputs/expected outcomes only; src/ is a black box.
 *
 * Requirements restated (the observations each case drives):
 * - Q05-1: a due wake record is claimed by the original Session (inbox claimed, turn started), then the process
 *   hard-stops before the wake is durably admitted as user/message. The queue record is still pending. On
 *   restart/bind the valid pending wake is still deliverable exactly once: one admitted wake marker, not zero
 *   and not duplicates. Restarting again adds no wake.
 * - Q05-2: the original Session durably records the wake as user/message, but the queue never settled it (still
 *   pending) before a hard-stop. On restart/bind the queue records the missing admitted settlement, replays
 *   unfinished source projections, and continues the original context without resending the wake body: the
 *   actual model request(s) contain the original wake marker exactly once. A later restart adds nothing.
 * - Q05-3: settlement was committed (admitted + awaiting continuation request), then the process hard-stops
 *   before the continuation is delivered. On restart/bind the original target continues (resume input) and an
 *   unrelated task lane B keeps working. After a successful continuation another restart adds no input or
 *   request. If model execution evidence already exists (assistant response events), a restart must not send
 *   the continuation again.
 * - Q05-3b: entering the llm/stream hook before the model actually runs is not evidence that the model executed
 *   the wake. A crash at that point must still continue the original context on restart, without resending the
 *   wake body (the original marker stays once).
 * - Q05-4: if the original Session history contains only a same-text message from another task generation (or
 *   another target Session), no admitted settlement receipt may be generated from it and no continuation may be
 *   sent to a wrong target. The real pending record/generation alignment stays correct under Q04 rules.
 * - Q05-5 (joint review of 2026-12-24, B3): a turn ends before it read its wake and the queue has stored that outcome, but the
 *   source could not take it. The restart tells the source again, and as before whether the turn ended in an error (such a wake
 *   is never sent again) or was stopped by the owner. Once the source took it, no restart tells it again.
 * - Boundaries: message id / prefix mismatch, member seq mismatch, edited content block, session header creation
 *   identity mismatch, restored pending inbox copy versus formal user/message history, and queue source
 *   projection replay.
 *
 * Level: integration over core's REAL DSH storage, wake store, queue, driver, recipients, message freeze and
 * verification, the way main/index.js composes them. Fakes: the DSH Agents (public Agent/Session/Inbox surface),
 * their Cordis scopes, the board's task port and the clock. A crash is the absence of a turn end and a fresh
 * process/life over the same storage root: session history is carried as the Session's durable log, the inbox
 * copy only when a case restores one, and the queue state lives in real storage.
 */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { WAKE_ORIGIN, WAKE_SOURCE, decodeWakeSource } from 'fishball-shared/wake-source'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { sleep, until } from 'fishball-test-helpers/wait'
import { REASON } from '../contracts/constants.js'
import { storageContext } from './identity/storage.mjs'

const load = (file) => importBound(resolve(import.meta.dirname, '../src/wake-queue', file))
const { openWakeStore, MAIN_TARGET, WAKE_STORE, taskTarget } = await load('store.js')
const { createWakeQueue, messageIdOf } = await load('queue.js')
const { createWakeDriver, WAKE_DRIVER } = await load('driver.js')
const { buildWakeMessage } = await load('message.js')
const { createWakeRecipients } = await load('recipients.js')

const ID = 'Q05'
const TASK = Object.freeze({ a: 'task-A', b: 'task-B' })
const SESSION = Object.freeze({ main: 'session-main', a: 'session-A', b: 'session-B', other: 'session-other' })
const TARGET = Object.freeze({ a: taskTarget(SESSION.a), b: taskTarget(SESSION.b) })
const GEN = Object.freeze({ first: 1, next: 2 })
const CLOCK = Object.freeze({ start: 1_000, delaySeconds: 10, windowMs: 10_000, flushLimit: 64, quietTurns: 2 })
/** Harness timing only (never an oracle): real storage writes land in real time, not on the fake clock. */
const REAL = Object.freeze({ writeBudgetMs: 4_000, writeQuietMs: 250 })
const WAKE = Object.freeze({ source: 'fbtest-q05-source', tempPrefix: 'fbtest-q05-' })
const DSH = Object.freeze({
  status: 'agent/status', inboxClaimed: 'agent/inbox/claimed', preStep: 'agent/pre-step',
  sessionEvent: 'session/event', sessionFlush: 'session/flush',
  turnStart: 'turn/start', turnEnd: 'turn/end', userMessage: 'user/message',
  stepStart: 'step/start', stepEnd: 'step/end', assistantMessage: 'assistant/message',
  assistantAttempt: 'assistant/attempt',
  idle: 'idle', running: 'running', enter: 'enter', nextTurn: 'next-turn',
  completed: Object.freeze({ kind: 'completed' }), blocked: Object.freeze({ kind: 'blocked' }),
  interrupted: Object.freeze({ kind: 'interrupted' }),
  ownerSource: Object.freeze({ kind: 'user' }),
})
const OUTCOME = WAKE_STORE.outcome
const SILENT = Object.freeze({ debug() {}, info() {}, warn() {}, error() {} })
const RESUME = (messageId) => WAKE_DRIVER.resumePrefix + messageId

const textOf = (value) => JSON.stringify(value)
const marker = (label) => 'q05:' + label + ':' + crypto.randomUUID()
/** One plugin-origin wake input: the marker appears in the rendered summary exactly once. */
const wakeInput = (markerText, overrides = {}) => ({ origin: WAKE_ORIGIN.plugin, source: WAKE.source, key: markerText, wake: true, summary: 'summary ' + markerText, payloadRef: { key: markerText }, ...overrides })
const ownerInput = (text) => ({ id: 'owner-' + crypto.randomUUID(), role: 'user', source: DSH.ownerSource, content: [{ type: 'text', text }] })
const isOwnerInput = (message) => message?.source?.kind === DSH.ownerSource.kind && message.source.principal === undefined
const contentText = (message) => Array.isArray(message?.content) ? message.content.map((block) => typeof block?.text === 'string' ? block.text : '').join('\n') : ''
const countIn = (text, needle) => needle ? text.split(needle).length - 1 : 0
const isResume = (message) => String(message?.id).startsWith(WAKE_DRIVER.resumePrefix)
const keysOf = (message) => decodeWakeSource(message).map(({ key }) => key)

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

/** An Agent's scope as Cordis offers it to a role setup. */
function agentScope() {
  const disposers = []
  return {
    effect(execute) { const dispose = execute(); disposers.push(dispose); return dispose },
    async dispose() { for (const dispose of disposers.splice(0).reverse()) await dispose?.() },
  }
}

/**
 * A DSH Agent double over the public Agent/Session/Inbox surface the driver observes. `session.snapshotEvents()`
 * is the durable session log carried across a restart; `followups` records every message handed by the driver;
 * `modelRequests` records what each actual model request saw (the admitted user/message history in its content).
 * Claim, admission, checkpoint flush and model execution are separate methods so a case can hard-stop at any
 * boundary without inventing what the recovery code does.
 */
function fakeAgent(id, clock, bus, { createdAt = clock.now(), log = [], restoredTurn = [], restoredStep = [] } = {}) {
  const listeners = new Map()
  const events = log.map((entry) => structuredClone(entry))
  let seq = events.reduce((max, entry) => Math.max(max, Number.isSafeInteger(entry?.seq) ? entry.seq : 0), 0)
  let turn = 0
  let isBusy = false
  let inMaintenance = false
  let idleWaiters = []
  const session = { id, header: { createdAt }, snapshotEvents: () => [...events] }
  const nextTurn = [...restoredTurn]
  const nextStep = [...restoredStep]
  const followups = []
  const modelRequests = []
  const local = (name) => [...(listeners.get(name) ?? [])]
  const emitLocal = (name, ...args) => Promise.all(local(name).map((fn) => fn(...args)))
  function releaseIdle() {
    if (isBusy || inMaintenance) return
    const waiters = idleWaiters
    idleWaiters = []
    for (const done of waiters) done()
  }
  function append(type, data, { emit = true } = {}) {
    const entry = { type, seq: ++seq, time: clock.now(), data }
    events.push(entry)
    return emit ? bus.emit(DSH.sessionEvent, session, entry) : undefined
  }
  const sessionEvent = (type, data) => append(type, data)
  async function openStream(next) {
    const options = { sessionId: id }
    const hooks = local('llm/stream')
    const invoke = (i) => i < hooks.length ? hooks[i](options, () => invoke(i + 1)) : next()
    return invoke(0)
  }
  async function consumeStream(next) {
    const stream = await openStream(next)
    const chunks = []
    for await (const chunk of stream) chunks.push(chunk)
    return chunks
  }
  async function* modelNext() {
    const messages = events.filter((entry) => entry.type === DSH.userMessage).map((entry) => entry.data)
    agent.modelRequests.push({ turn, messages: messages.map((message) => ({ id: message.id, text: contentText(message) })), text: messages.map(contentText).join('\n') })
    yield { type: 'text', text: 'fbtest assistant reply' }
  }
  async function* crashingNext() { throw new Error('fbtest: model did not execute') }
  async function runModel() {
    await sessionEvent(DSH.stepStart, { turn })
    const chunks = await consumeStream(() => modelNext())
    await sessionEvent(DSH.assistantMessage, { turn, interrupted: false, message: { role: 'assistant', content: [{ type: 'text', text: 'fbtest assistant reply' }] } })
    await sessionEvent(DSH.stepEnd, { turn })
    return chunks
  }
  async function claimMessages(messages) {
    await agent.setBusy()
    turn += 1
    await sessionEvent(DSH.turnStart, { turn })
    for (const message of messages) {
      agent.inbox.remove(message.id)
      await emitLocal(DSH.inboxClaimed, { agent, message, turn })
    }
    return turn
  }
  async function preStepFor(messages, turnNumber) {
    const payload = { agent, messages, turn: turnNumber, step: 1, signal: new AbortController().signal }
    const chain = local(DSH.preStep)
    const next = (i) => i < chain.length ? chain[i](payload, () => next(i + 1)) : Promise.resolve({ kind: DSH.enter, messages })
    return next(0)
  }
  async function admitMessages(admitted, { model = true } = {}) {
    for (const entry of admitted) await sessionEvent(DSH.userMessage, entry)
    await bus.emit(DSH.sessionFlush, session)
    if (model && admitted.length) await runModel()
    return admitted
  }
  const agent = {
    id, session, followups, modelRequests,
    get busy() { return isBusy },
    get status() { return isBusy ? DSH.running : DSH.idle },
    inbox: {
      nextTurn, nextStep,
      remove(messageId) {
        for (const queue of [nextTurn, nextStep]) {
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
    send(message, target) { (target === DSH.nextTurn ? nextTurn : nextStep).push(message); if (target === DSH.nextTurn) followups.push(message) },
    followup(message) { nextTurn.push(message); followups.push(message) },
    steer(message) { nextStep.push(message) },
    inject(message) { nextStep.push(message) },
    cancel() {},
    emit: emitLocal,
    setBusy() { isBusy = true; return emitLocal(DSH.status, { agent, status: DSH.running }) },
    setIdle() { isBusy = false; releaseIdle(); return emitLocal(DSH.status, { agent, status: DSH.idle }) },
    sessionEvent,
    appendDurable(type, data) {
      const entry = { type, seq: ++seq, time: clock.now(), data: structuredClone(data) }
      events.push(entry)
      return entry
    },
    /** Run the pre-step waterfall over `messages` without claiming or admitting them. */
    decisionFor(messages, turnNumber = 1) { return preStepFor(messages, turnNumber) },
    async claimOnly(message) { return claimMessages([message]) },
    async completeTurn(messages, { model = true } = {}) {
      const n = await claimMessages(messages)
      const decision = await preStepFor(messages, n)
      const admitted = decision?.kind === DSH.enter ? decision.messages : []
      if (admitted.length) await admitMessages(admitted, { model })
      await sessionEvent(DSH.turnEnd, { turn: n, reason: admitted.length ? DSH.completed : DSH.blocked })
      await agent.setIdle()
      return { decision, admitted }
    },
    /** Turn started and message claimed, then hard-stop before user/message admission. */
    async claimAndCrash(message) { await claimMessages([message]); return { turn } },
    /** The session durably writes user/message, then hard-stops before the queue can settle (or even observe it). */
    async admitDurablyAndCrash(message) {
      const n = await claimMessages([message])
      append(DSH.userMessage, structuredClone(message), { emit: false })
      return { turn: n, admitted: message }
    },
    /** Admission broadcast and checkpoint flush complete (settlement committed), then hard-stop before continuation. */
    async admitAndCrash(message) {
      const n = await claimMessages([message])
      const decision = await preStepFor([message], n)
      const admitted = decision?.kind === DSH.enter ? decision.messages : []
      if (admitted.length) await admitMessages(admitted, { model: false })
      return { decision, admitted }
    },
    /** Resume input admitted and flushed; the llm/stream hook is entered, then the process dies before the model runs. */
    async enterStreamAndCrash(message) {
      const n = await claimMessages([message])
      const decision = await preStepFor([message], n)
      const admitted = decision?.kind === DSH.enter ? decision.messages : []
      if (!admitted.length) return { decision, admitted, error: undefined }
      await admitMessages(admitted, { model: false })
      await sessionEvent(DSH.stepStart, { turn: n })
      let error
      try { await consumeStream(() => crashingNext()) } catch (caught) { error = caught }
      return { decision, admitted, error }
    },
    /** Resume input admitted and flushed, then DSH's synthetic interrupted turn/end closes the open turn; no model ran. */
    async admitResumeAndInterruptedTurnEnd(message) {
      const n = await claimMessages([message])
      const decision = await preStepFor([message], n)
      const admitted = decision?.kind === DSH.enter ? decision.messages : []
      if (admitted.length) await admitMessages(admitted, { model: false })
      await sessionEvent(DSH.turnEnd, { turn: n, reason: DSH.interrupted })
      return { decision, admitted }
    },
    /** Resume input admitted; model runs and its assistant response is durable, then hard-stop before turn end. */
    async runModelEvidenceAndCrash(message) {
      const n = await claimMessages([message])
      const decision = await preStepFor([message], n)
      const admitted = decision?.kind === DSH.enter ? decision.messages : []
      if (admitted.length) await admitMessages(admitted, { model: true })
      return { decision, admitted }
    },
  }
  return agent
}

/** The board's held task port: binding and standing read on each call (Q04's taskStanding shape). */
function boardPort(rows) {
  const tasks = new Map(Object.entries(rows).map(([taskId, row]) => [taskId, { generation: GEN.first, open: true, ...row }]))
  return {
    tasks,
    taskSessionIdFor: (taskId) => tasks.get(taskId)?.taskSessionId ?? null,
    taskIdForSession(sessionId) { for (const [taskId, row] of tasks) if (row.taskSessionId === sessionId) return taskId; return null },
    taskStanding(taskId) { const row = tasks.get(taskId); return row ? { taskSessionId: row.taskSessionId, generation: row.generation, open: row.open } : null },
    set(taskId, change) { tasks.set(taskId, { generation: GEN.first, open: true, ...tasks.get(taskId), ...change }) },
  }
}
const portAB = () => boardPort({ [TASK.a]: { taskSessionId: SESSION.a }, [TASK.b]: { taskSessionId: SESSION.b } })

/**
 * One composed world over one real DSH storage root that survives restarts: real storage, queue, driver and
 * recipients, over a board port holder. Each life binds fresh main/task Agents; a restart closes the previous
 * life without any turn end or settlement flush, which is the hard-stop. Source view attempts and successful
 * settlements are recorded; `settleBehavior` may throw in one life to leave a projection unapplied.
 */
async function openWorld(t) {
  const dirs = new TempDirsHelper()
  const root = dirs.make(WAKE.tempPrefix)
  const clock = fakeClock()
  const w = { clock, holder: { port: portAB() }, settles: [], settleAttempts: [], settleBehavior: undefined, present: undefined, isCurrent: undefined, lifeId: 0, life: undefined, activations: [] }
  async function close() {
    const life = w.life
    w.life = undefined
    if (!life) return
    try { life.driver.close() } finally { try { await life.queue.close() } finally { await life.storage.ctx.fiber.dispose() } }
  }
  t.after(async () => { try { await close() } finally { await dirs.remove(root) } })
  async function open(beforeStart) {
    const lifeId = ++w.lifeId
    const bus = eventBus()
    const storage = await storageContext(root)
    const store = await openWakeStore(storage.ctx, storage.helpers)
    const queue = createWakeQueue({ store, now: clock.now, delaySeconds: () => CLOCK.delaySeconds })
    const main = fakeAgent(SESSION.main, clock, bus)
    let recipients
    const driver = createWakeDriver({
      queue, now: clock.now, timers: clock.timers, logger: SILENT, isDirectInput: isOwnerInput,
      activate: (target) => { w.activations.push(target); return recipients.activate(target) },
      standing: (target) => recipients.standing(target),
    })
    recipients = createWakeRecipients({ driver, queue, port: () => w.holder.port, logger: SILENT, activateMain: async () => main })
    driver.registerSource({
      origin: WAKE_ORIGIN.plugin,
      isCurrent: (record) => w.isCurrent ? w.isCurrent(record) : true,
      present: (record, siblings) => w.present?.(record, siblings),
      settle: (record, outcome, reason, failed) => {
        const entry = { key: record.key, sessionId: record.target.sessionId ?? null, outcome, reason: reason ?? null, failed, life: lifeId }
        w.settleAttempts.push(entry)
        const result = w.settleBehavior?.(record, outcome, entry)
        w.settles.push(entry)
        return result
      },
    })
    const life = { lifeId, storage, store, queue, driver, recipients, bus, main }
    w.life = life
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
    task(id, opts) { const live = w.agent(id, opts); w.recipients.prepareTask(agentScope(), live); w.recipients.publishTask(live); return live },
    async restart(beforeStart) { await close(); return open(beforeStart) },
  })
  return open()
}

const dueAfter = (w) => w.clock.now() + CLOCK.windowMs
const pendingFor = (w, sessionId) => w.store.read().pending.filter((record) => record.target.sessionId === sessionId)
const terminalsFor = (w, key) => w.store.read().terminal.filter((entry) => entry.key === key)
const awaitingOf = (w, target) => w.queue.forTarget(target).awaitingRequest()
const userMessages = (agent) => agent.session.snapshotEvents().filter((entry) => entry.type === DSH.userMessage).map((entry) => entry.data)
const historyText = (agent) => userMessages(agent).map(contentText).join('\n')
const wakeMessagesWithMarker = (agent, markerText) => userMessages(agent).filter((message) => message?.source?.kind === WAKE_SOURCE.kind && contentText(message).includes(markerText))
const followupsWithMarker = (agent, markerText) => agent.followups.filter((message) => contentText(message).includes(markerText))
const resumeInputs = (agent, messageId) => agent.followups.filter((message) => message.id === RESUME(messageId))
const admittedSettles = (w, key) => w.settles.filter((entry) => entry.key === key && entry.outcome === OUTCOME.admitted)
const stateAfter = (agent) => ({ createdAt: agent.session.header.createdAt, log: agent.session.snapshotEvents() })
/** Give in-flight real storage writes and posted lane checks time to land before a negative assertion. */
async function quiet(w) { await w.clock.flush(); await sleep(REAL.writeQuietMs); await w.clock.flush() }
async function waitFor(predicate, label) {
  const ok = await until(predicate, REAL.writeBudgetMs, 20)
  assert.ok(ok, label)
}
/** Build the exact frozen composite the driver would hand for the pending records, via the queue's own take. */
function takeMessage(w, keys) {
  const targetQ = w.queue.forTarget(TARGET.a)
  const handoff = targetQ.take()
  assert.ok(handoff, 'precondition: pending records were takable')
  const message = buildWakeMessage(handoff.messageId, handoff.members)
  assert.deepEqual(keysOf(message).sort(), [...keys].sort(), 'precondition: composite carries the records')
  return { handoff, message, records: handoff.members }
}
/** A Session's durable log with a turn start and one admitted user/message (no live event is emitted). */
function seedDurableAdmission(agent, message) {
  agent.appendDurable(DSH.turnStart, { turn: 1 })
  agent.appendDurable(DSH.userMessage, message)
}
/** Assert no admitted settlement / continuation was produced from mismatched history, before delivery is due. */
async function assertNoFalseAdmission(w, agent, key, label) {
  await quiet(w)
  assert.deepEqual(pendingFor(w, SESSION.a).map((record) => record.key), [key], label + ': real record stays pending')
  assert.equal(terminalsFor(w, key).length, 0, label + ': no terminal receipt')
  assert.equal(w.store.read().settled.length, 0, label + ': no settlement awaiting projections')
  assert.equal(awaitingOf(w, TARGET.a), undefined, label + ': no continuation request')
  assert.deepEqual(agent.followups, [], label + ': no wake or continuation handed')
  assert.deepEqual(agent.modelRequests, [], label + ': no model request')
  assert.deepEqual(w.settles, [], label + ': no source outcome')
}
/** Complete the real pending delivery after the mismatch has been rejected, and check it settles once. */
async function deliverAndAdmitRealWake(w, agent, key, original, label) {
  const due = pendingFor(w, SESSION.a).find((record) => record.key === key)?.dueAtMs
  assert.ok(Number.isSafeInteger(due), label + ': pending record stored a deadline')
  await w.clock.advanceTo(due)
  await waitFor(() => agent.followups.length === 1, label + ': real pending wake handed once')
  const handed = agent.followups[0]
  assert.equal(handed.id, original.id, label + ': handed under the queue\'s own message id')
  assert.equal(contentText(handed), contentText(original), label + ': handed with the exact frozen content')
  const { admitted } = await agent.completeTurn([handed])
  assert.deepEqual(admitted.map((message) => message.id), [original.id], label + ': wake admitted once')
  await waitFor(() => terminalsFor(w, key).some((entry) => entry.outcome === OUTCOME.admitted), label + ': queue settled admitted')
  await waitFor(() => admittedSettles(w, key).length === 1, label + ': source view told admitted once')
  await waitFor(() => awaitingOf(w, TARGET.a) === undefined, label + ': continuation finished')
  assert.deepEqual(pendingFor(w, SESSION.a), [], label + ': pending drained')
  assert.equal(terminalsFor(w, key).filter((entry) => entry.outcome === OUTCOME.admitted).length, 1, label + ': one admitted receipt')
}

// ---------------------------------------------------------------------------------------------------------------
// Q05-1: claimed but not admitted -> still deliverable once, later restart adds nothing

caseTest(ID, 'Q05-1', 'claimed wake without admission: restart delivers a valid pending wake exactly once; another restart adds no wake', async (t) => {
  const w = await openWorld(t)
  const key = marker('q05-1')
  const A = w.task(SESSION.a)
  await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
  await w.clock.advanceTo(dueAfter(w))
  await waitFor(() => A.followups.length === 1, 'precondition: wake handed')
  const first = A.followups[0]
  assert.equal(keysOf(first).length, 1, 'precondition: one wake member')
  assert.ok(contentText(first).includes(key), 'precondition: wake body carries the marker')
  await A.claimAndCrash(first)
  assert.deepEqual(pendingFor(w, SESSION.a).map((record) => record.key), [key], 'queue record still pending after the claim crash')
  assert.equal(terminalsFor(w, key).length, 0, 'no settlement at the claim crash')
  assert.equal(wakeMessagesWithMarker(A, key).length, 0, 'no user/message was admitted before the crash')

  let A2
  await w.restart((next) => { A2 = next.task(SESSION.a, stateAfter(A)) })
  await waitFor(() => A2.followups.length === 1, 'restart delivers the valid pending wake once')
  assert.equal(A2.followups[0].id, first.id, 'same queue message id')
  assert.equal(contentText(A2.followups[0]), contentText(first), 'same wake body')
  const { admitted } = await A2.completeTurn([A2.followups[0]])
  assert.deepEqual(admitted.map((message) => message.id), [first.id], 'one admission')
  await waitFor(() => terminalsFor(w, key).some((entry) => entry.outcome === OUTCOME.admitted), 'queue settled admitted')
  await waitFor(() => admittedSettles(w, key).length === 1, 'source view admitted once')
  await waitFor(() => awaitingOf(w, TARGET.a) === undefined, 'continuation finished')
  await quiet(w)
  assert.equal(wakeMessagesWithMarker(A2, key).length, 1, 'one admitted wake after the restart')
  assert.equal(countIn(historyText(A2), key), 1, 'one wake marker in the original Session history')
  assert.ok(A2.modelRequests.length >= 1, 'a model request ran')
  assert.equal(countIn(A2.modelRequests.at(-1).text, key), 1, 'the model request carries the marker once')

  let A3
  await w.restart((next) => { A3 = next.task(SESSION.a, stateAfter(A2)) })
  await quiet(w)
  assert.deepEqual(A3.followups, [], 'another restart hands no wake')
  assert.deepEqual(A3.modelRequests, [], 'another restart makes no request')
  assert.equal(wakeMessagesWithMarker(A3, key).length, 1, 'the admitted wake stays single')
  assert.equal(countIn(historyText(A3), key), 1, 'the marker stays single')
  assert.deepEqual(pendingFor(w, SESSION.a), [], 'no pending record remains')
  assert.equal(awaitingOf(w, TARGET.a), undefined, 'no continuation remains')
})

// ---------------------------------------------------------------------------------------------------------------
// Q05-2: durable admission before queue settlement -> missing settlement, replay, continuation without body resend

caseTest(ID, 'Q05-2', 'session admitted the wake but the queue stayed pending: restart settles, projects and continues without resending the wake body; later restart adds nothing', async (t) => {
  const w = await openWorld(t)
  const key = marker('q05-2')
  const A = w.task(SESSION.a)
  await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
  await w.clock.advanceTo(dueAfter(w))
  await waitFor(() => A.followups.length === 1, 'precondition: wake handed')
  const first = A.followups[0]
  await A.admitDurablyAndCrash(first)
  assert.deepEqual(pendingFor(w, SESSION.a).map((record) => record.key), [key], 'precondition: queue record still pending')
  assert.equal(terminalsFor(w, key).length, 0, 'precondition: no settlement recorded')
  assert.equal(awaitingOf(w, TARGET.a), undefined, 'precondition: no continuation request')
  assert.equal(wakeMessagesWithMarker(A, key).length, 1, 'precondition: session durably admitted the wake once')

  let A2
  await w.restart((next) => { A2 = next.task(SESSION.a, stateAfter(A)) })
  await waitFor(() => admittedSettles(w, key).length === 1, 'missing admitted settlement is recorded and projected')
  await waitFor(() => A2.followups.length >= 1, 'original context continues')
  await waitFor(() => pendingFor(w, SESSION.a).length === 0, 'pending record settled')
  await waitFor(() => w.queue.forTarget(TARGET.a).unapplied().length === 0, 'projections applied')
  assert.ok(terminalsFor(w, key).some((entry) => entry.outcome === OUTCOME.admitted), 'one admitted terminal receipt')
  assert.equal(awaitingOf(w, TARGET.a)?.messageId, first.id, 'continuation is tied to the admitted wake id')
  assert.equal(resumeInputs(A2, first.id).length, 1, 'one resume input')
  assert.equal(followupsWithMarker(A2, key).length, 0, 'the wake body is not resent')
  assert.equal(contentText(resumeInputs(A2, first.id)[0]).includes(key), false, 'resume input carries no wake marker')

  const { admitted } = await A2.completeTurn(resumeInputs(A2, first.id))
  assert.deepEqual(admitted.map((message) => message.id), [RESUME(first.id)], 'resume input admitted')
  await waitFor(() => awaitingOf(w, TARGET.a) === undefined, 'continuation finished after the model turn')
  assert.equal(wakeMessagesWithMarker(A2, key).length, 1, 'still one wake admission in history')
  assert.equal(countIn(historyText(A2), key), 1, 'one wake marker in durable history')
  assert.ok(A2.modelRequests.length >= 1, 'the continued turn made a model request')
  assert.equal(countIn(A2.modelRequests.at(-1).text, key), 1, 'the actual model request carries the wake marker exactly once')
  assert.equal(admittedSettles(w, key).length, 1, 'source view admitted once')

  let A3
  await w.restart((next) => { A3 = next.task(SESSION.a, stateAfter(A2)) })
  await quiet(w)
  assert.deepEqual(A3.followups, [], 'later restart adds no input')
  assert.deepEqual(A3.modelRequests, [], 'later restart adds no request')
  assert.equal(wakeMessagesWithMarker(A3, key).length, 1, 'wake admission stays single')
  assert.equal(countIn(historyText(A3), key), 1, 'wake marker stays single')
  assert.deepEqual(pendingFor(w, SESSION.a), [], 'queue has no pending work')
  assert.equal(awaitingOf(w, TARGET.a), undefined, 'no continuation remains')
  assert.equal(admittedSettles(w, key).length, 1, 'projection not repeated')
})

caseTest(ID, 'Q05-2 delayed bind', 'the same durable admission is reconciled when the original Session is published after driver start, not only at start', async (t) => {
  const w = await openWorld(t)
  const key = marker('q05-2-bind')
  const A = w.task(SESSION.a)
  await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
  await w.clock.advanceTo(dueAfter(w))
  await waitFor(() => A.followups.length === 1, 'precondition: wake handed')
  const first = A.followups[0]
  await A.admitDurablyAndCrash(first)
  const state = stateAfter(A)
  assert.equal(wakeMessagesWithMarker(A, key).length, 1, 'precondition: durable admission')
  assert.deepEqual(pendingFor(w, SESSION.a).map((record) => record.key), [key], 'precondition: queue pending')

  let A2
  await w.restart((next) => { void next }) // driver starts with no task Session published
  await quiet(w)
  assert.deepEqual(pendingFor(w, SESSION.a).map((record) => record.key), [key], 'still pending before the bind')
  assert.equal(awaitingOf(w, TARGET.a), undefined, 'nothing resumed before the bind')

  A2 = w.task(SESSION.a, state)
  await w.clock.flush()
  await waitFor(() => admittedSettles(w, key).length === 1, 'bind records the missing admitted settlement')
  await waitFor(() => A2.followups.length >= 1, 'bind continues the original context')
  await waitFor(() => pendingFor(w, SESSION.a).length === 0, 'pending record settled on bind')
  assert.equal(resumeInputs(A2, first.id).length, 1, 'one resume input after bind')
  assert.equal(followupsWithMarker(A2, key).length, 0, 'wake body not resent after bind')
  assert.equal(awaitingOf(w, TARGET.a)?.messageId, first.id, 'continuation tied to the wake id')
  await A2.completeTurn(resumeInputs(A2, first.id))
  await waitFor(() => awaitingOf(w, TARGET.a) === undefined, 'continuation finished')
  assert.equal(wakeMessagesWithMarker(A2, key).length, 1, 'one wake admission')
  assert.equal(countIn(A2.modelRequests.at(-1).text, key), 1, 'model request marker once')

  let A3
  await w.restart((next) => { A3 = next.task(SESSION.a, stateAfter(A2)) })
  await quiet(w)
  assert.deepEqual(A3.followups, [], 'later restart adds no input')
  assert.deepEqual(A3.modelRequests, [], 'later restart adds no request')
  assert.equal(countIn(historyText(A3), key), 1, 'marker stays once')
})

caseTest(ID, 'Q05-2 projections', 'missing settlement projects the admitted outcome and restart also replays an earlier unfinished source projection', async (t) => {
  const w = await openWorld(t)
  const keyX = marker('q05-2p-x')
  const keyY = marker('q05-2p-y')
  w.settleBehavior = (record) => { if (record.key === keyX) throw new Error('fbtest: projection failed') }
  const A = w.task(SESSION.a)
  await w.recipients.enqueueForTask(TASK.a, wakeInput(keyX))
  const hx = w.queue.forTarget(TARGET.a).take()
  assert.ok(hx, 'precondition: X taken')
  const settledX = await w.queue.forTarget(TARGET.a).settle(hx.messageId, OUTCOME.admitted)
  assert.ok(settledX, 'precondition: X settled admitted without request')
  await waitFor(() => w.settleAttempts.some((entry) => entry.key === keyX), 'precondition: X projection attempted and failed')
  await quiet(w)
  assert.equal(w.settles.length, 0, 'precondition: X projection stayed unapplied')
  assert.ok(w.queue.forTarget(TARGET.a).unapplied().some((entry) => entry.members.some((member) => member.key === keyX)), 'precondition: X awaits projection replay')

  await w.recipients.enqueueForTask(TASK.a, wakeInput(keyY))
  const hy = w.queue.forTarget(TARGET.a).take()
  assert.ok(hy, 'precondition: Y taken')
  const messageY = buildWakeMessage(hy.messageId, hy.members)
  const dueY = pendingFor(w, SESSION.a).find((record) => record.key === keyY).dueAtMs
  seedDurableAdmission(A, messageY)
  assert.deepEqual(pendingFor(w, SESSION.a).map((record) => record.key), [keyY], 'precondition: only Y still pending')
  assert.equal(wakeMessagesWithMarker(A, keyY).length, 1, 'precondition: Y durably admitted in history')

  w.settleBehavior = undefined
  let A2
  await w.restart((next) => { A2 = next.task(SESSION.a, stateAfter(A)) })
  await w.clock.advanceTo(dueY)
  await waitFor(() => w.settles.some((entry) => entry.key === keyX && entry.outcome === OUTCOME.admitted), 'X unfinished projection is replayed')
  await waitFor(() => w.settles.some((entry) => entry.key === keyY && entry.outcome === OUTCOME.admitted), 'Y missing settlement projects admitted')
  await waitFor(() => A2.followups.length >= 1, 'Y context continues')
  await waitFor(() => w.queue.forTarget(TARGET.a).unapplied().length === 0, 'both projections applied')
  assert.equal(w.settles.filter((entry) => entry.key === keyX && entry.outcome === OUTCOME.admitted).length, 1, 'X replay succeeded once')
  assert.equal(w.settles.filter((entry) => entry.key === keyY && entry.outcome === OUTCOME.admitted).length, 1, 'Y projection succeeded once')
  assert.equal(w.settleAttempts.filter((entry) => entry.key === keyX).length, 2, 'X attempted once before and once after the crash')
  assert.equal(resumeInputs(A2, messageY.id).length, 1, 'one resume input for Y')
  assert.equal(followupsWithMarker(A2, keyY).length, 0, 'Y wake body not resent')
  assert.equal(awaitingOf(w, TARGET.a)?.messageId, messageY.id, 'continuation tied to Y')
  await A2.completeTurn(resumeInputs(A2, messageY.id))
  await waitFor(() => awaitingOf(w, TARGET.a) === undefined, 'Y continuation finished')
  assert.equal(countIn(A2.modelRequests.at(-1).text, keyY), 1, 'model request carries Y marker once')
  assert.equal(countIn(A2.modelRequests.at(-1).text, keyX), 0, 'X never entered this Session history or request')
})

// ---------------------------------------------------------------------------------------------------------------
// Q05-3: settled awaiting continuation, crash before delivery; B unaffected; later restart adds nothing

caseTest(ID, 'Q05-3', 'settlement committed but continuation undelivered: restart resumes the target, task B is unaffected, and a later restart adds nothing', async (t) => {
  const w = await openWorld(t)
  const keyA = marker('q05-3-a')
  const keyB = marker('q05-3-b')
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b)
  await w.recipients.enqueueForTask(TASK.a, wakeInput(keyA))
  await w.clock.advanceTo(dueAfter(w))
  await waitFor(() => A.followups.length === 1, 'precondition: A wake handed')
  const first = A.followups[0]
  const crashed = await A.admitAndCrash(first)
  assert.deepEqual(crashed.admitted.map((message) => message.id), [first.id], 'precondition: A admitted its wake')
  await waitFor(() => awaitingOf(w, TARGET.a)?.messageId === first.id, 'precondition: A awaiting continuation')
  await waitFor(() => admittedSettles(w, keyA).length === 1, 'precondition: A projection done')
  assert.deepEqual(pendingFor(w, SESSION.a), [], 'precondition: A record settled')
  assert.equal(wakeMessagesWithMarker(A, keyA).length, 1, 'precondition: A admitted once')

  await w.recipients.enqueueForTask(TASK.b, wakeInput(keyB))
  const dueB = pendingFor(w, SESSION.b).find((record) => record.key === keyB).dueAtMs
  assert.equal(dueB, w.clock.now() + CLOCK.windowMs, 'precondition: B has a later ordinary deadline')
  assert.deepEqual(B.followups, [], 'precondition: B was not handed anything yet')
  const stateA = stateAfter(A)
  const stateB = stateAfter(B)

  let A2, B2
  await w.restart((next) => { A2 = next.task(SESSION.a, stateA); B2 = next.task(SESSION.b, stateB) })
  await waitFor(() => A2.followups.length === 1, 'restart delivers A its continuation')
  assert.equal(resumeInputs(A2, first.id).length, 1, 'A gets one resume input')
  assert.equal(followupsWithMarker(A2, keyA).length, 0, 'A wake body not resent')
  assert.equal(A2.followups.some((message) => contentText(message).includes(keyB)), false, 'A gets nothing of B')
  assert.deepEqual(B2.followups, [], 'B is not disturbed before its deadline')
  assert.deepEqual(pendingFor(w, SESSION.b).map((record) => record.key), [keyB], 'B record stays pending')
  assert.equal(awaitingOf(w, TARGET.b), undefined, 'B has no continuation')

  const runA = await A2.completeTurn([A2.followups[0]])
  assert.deepEqual(runA.admitted.map((message) => message.id), [RESUME(first.id)], 'A resumed its context')
  await waitFor(() => awaitingOf(w, TARGET.a) === undefined, 'A continuation finished')
  assert.equal(countIn(A2.modelRequests.at(-1).text, keyA), 1, 'A model request carries its marker once')
  assert.equal(countIn(A2.modelRequests.at(-1).text, keyB), 0, 'A request carries nothing of B')
  assert.equal(wakeMessagesWithMarker(A2, keyA).length, 1, 'A wake body still single')
  assert.equal(admittedSettles(w, keyA).length, 1, 'A projection not repeated')

  await w.clock.advanceTo(dueB)
  await waitFor(() => B2.followups.length === 1, 'B gets its own pending wake when due')
  const wakeB = B2.followups[0]
  assert.ok(contentText(wakeB).includes(keyB), 'B wake carries B marker')
  assert.equal(contentText(wakeB).includes(keyA), false, 'B wake carries nothing of A')
  const { admitted: admittedB } = await B2.completeTurn([wakeB])
  assert.deepEqual(admittedB.map((message) => message.id), [wakeB.id], 'B admitted its own wake')
  await waitFor(() => admittedSettles(w, keyB).length === 1, 'B projection done')
  await waitFor(() => awaitingOf(w, TARGET.b) === undefined, 'B continuation finished')
  assert.equal(countIn(B2.modelRequests.at(-1).text, keyB), 1, 'B model request carries B marker once')
  assert.equal(countIn(B2.modelRequests.at(-1).text, keyA), 0, 'B request carries nothing of A')
  assert.equal(countIn(historyText(B2), keyA), 0, 'B history has nothing of A')
  assert.equal(countIn(historyText(A2), keyB), 0, 'A history has nothing of B')
  assert.equal(A2.followups.length, 1, 'A received no further input while B ran')

  let A3, B3
  await w.restart((next) => {
    A3 = next.task(SESSION.a, stateAfter(A2))
    B3 = next.task(SESSION.b, stateAfter(B2))
  })
  await quiet(w)
  assert.deepEqual(A3.followups, [], 'later restart sends A nothing')
  assert.deepEqual(B3.followups, [], 'later restart sends B nothing')
  assert.deepEqual(A3.modelRequests, [], 'later restart makes no A request')
  assert.deepEqual(B3.modelRequests, [], 'later restart makes no B request')
  assert.deepEqual(pendingFor(w, SESSION.a), [], 'A has no pending work')
  assert.deepEqual(pendingFor(w, SESSION.b), [], 'B has no pending work')
  assert.equal(awaitingOf(w, TARGET.a), undefined, 'A has no continuation')
  assert.equal(awaitingOf(w, TARGET.b), undefined, 'B has no continuation')
  assert.equal(wakeMessagesWithMarker(A3, keyA).length, 1, 'A marker stays once')
  assert.equal(wakeMessagesWithMarker(B3, keyB).length, 1, 'B marker stays once')
  assert.equal(admittedSettles(w, keyA).length, 1, 'A projection stays once')
  assert.equal(admittedSettles(w, keyB).length, 1, 'B projection stays once')
})

// ---------------------------------------------------------------------------------------------------------------
// Q05-3b: llm/stream hook entry before model execution is not proof the model ran

caseTest(ID, 'Q05-3b', 'crash after entering llm/stream but before the model runs still resumes on restart without resending the wake body', async (t) => {
  const w = await openWorld(t)
  const key = marker('q05-3b')
  const A = w.task(SESSION.a)
  await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
  await w.clock.advanceTo(dueAfter(w))
  await waitFor(() => A.followups.length === 1, 'precondition: wake handed')
  const first = A.followups[0]
  await A.admitAndCrash(first)
  await waitFor(() => awaitingOf(w, TARGET.a)?.messageId === first.id, 'precondition: awaiting continuation')
  const state1 = stateAfter(A)

  let A2
  await w.restart((next) => { A2 = next.task(SESSION.a, state1) })
  await waitFor(() => A2.followups.length === 1, 'restart hands the continuation input')
  const resume = A2.followups[0]
  assert.equal(resume.id, RESUME(first.id), 'precondition: continuation input')
  const crashed = await A2.enterStreamAndCrash(resume)
  assert.ok(crashed.error, 'precondition: the stream crashed before the model ran')
  assert.equal(A2.modelRequests.length, 0, 'precondition: no model request ran')
  assert.equal(countIn(historyText(A2), key), 1, 'precondition: wake body still single in history')
  const state2 = stateAfter(A2)

  let A3
  await w.restart((next) => { A3 = next.task(SESSION.a, state2) })
  await waitFor(() => A3.followups.length > 0, 'restart after the stream-entry crash still continues')
  assert.equal(resumeInputs(A3, first.id).length, 1, 'one continuation input is handed again')
  assert.equal(followupsWithMarker(A3, key).length, 0, 'the original wake body is not resent')
  const resumed = resumeInputs(A3, first.id)[0]
  const { admitted } = await A3.completeTurn([resumed])
  assert.deepEqual(admitted.map((message) => message.id), [RESUME(first.id)], 'continuation context admitted')
  await waitFor(() => awaitingOf(w, TARGET.a) === undefined, 'continuation finished after real model execution')
  assert.equal(wakeMessagesWithMarker(A3, key).length, 1, 'only the original wake admission exists')
  assert.equal(countIn(historyText(A3), key), 1, 'original wake marker appears once in history')
  assert.equal(countIn(A3.modelRequests.at(-1).text, key), 1, 'the actual model request contains the original marker once')
  assert.equal(admittedSettles(w, key).length, 1, 'settlement/projection not duplicated')

  let A4
  await w.restart((next) => { A4 = next.task(SESSION.a, stateAfter(A3)) })
  await quiet(w)
  assert.deepEqual(A4.followups, [], 'later restart adds no input')
  assert.deepEqual(A4.modelRequests, [], 'later restart adds no request')
  assert.equal(countIn(historyText(A4), key), 1, 'marker stays once')
})

// ---------------------------------------------------------------------------------------------------------------
// Q05-3 evidence: model execution evidence exists before the hard-stop -> no continuation resent

caseTest(ID, 'Q05-3 model evidence', 'hard-stop after model execution evidence exists: restart does not send the continuation again', async (t) => {
  const w = await openWorld(t)
  const key = marker('q05-3-ev')
  const A = w.task(SESSION.a)
  await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
  await w.clock.advanceTo(dueAfter(w))
  await waitFor(() => A.followups.length === 1, 'precondition: wake handed')
  const first = A.followups[0]
  await A.admitAndCrash(first)
  await waitFor(() => awaitingOf(w, TARGET.a)?.messageId === first.id, 'precondition: awaiting continuation')
  const state1 = stateAfter(A)

  let A2
  await w.restart((next) => { A2 = next.task(SESSION.a, state1) })
  await waitFor(() => A2.followups.length === 1, 'restart hands the continuation input')
  const resume = A2.followups[0]
  const run = await A2.runModelEvidenceAndCrash(resume)
  assert.deepEqual(run.admitted.map((message) => message.id), [RESUME(first.id)], 'precondition: resume admitted')
  assert.equal(A2.modelRequests.length, 1, 'precondition: the model actually ran')
  assert.equal(countIn(A2.modelRequests[0].text, key), 1, 'precondition: model request marker once')
  assert.ok(A2.session.snapshotEvents().some((entry) => entry.type === DSH.assistantMessage), 'precondition: durable assistant response exists')
  assert.equal(A2.session.snapshotEvents().some((entry) => entry.type === DSH.turnEnd && entry.data?.turn === A2.session.snapshotEvents().filter((e) => e.type === DSH.turnStart).length), false, 'precondition: hard-stop occurred before a completed turn end')
  const state2 = stateAfter(A2)
  const historyLength = state2.log.length

  let A3
  await w.restart((next) => { A3 = next.task(SESSION.a, state2) })
  await quiet(w)
  assert.deepEqual(A3.followups, [], 'continuation is not sent again after model evidence')
  assert.deepEqual(A3.modelRequests, [], 'no model request on the later restart')
  assert.equal(A3.session.snapshotEvents().length, historyLength, 'restart adds no session event')
  assert.equal(resumeInputs(A3, first.id).length, 0, 'no second resume input')
  await waitFor(() => awaitingOf(w, TARGET.a) === undefined, 'continuation is finished, not left awaiting')
  assert.equal(wakeMessagesWithMarker(A3, key).length, 1, 'wake body stays single')
  assert.equal(countIn(historyText(A3), key), 1, 'marker stays once')
  assert.equal(admittedSettles(w, key).length, 1, 'projection stays once')
})

// ---------------------------------------------------------------------------------------------------------------
// Q05-4: same-text message from another generation or another target Session is not admission evidence

caseTest(ID, 'Q05-4 generation', 'only a same-text message from another task generation exists: no admitted receipt or continuation is generated, and Q04 withdraws the real old-generation record', async (t) => {
  const w = await openWorld(t)
  const key = marker('q05-4-gen')
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b)
  await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
  const { handoff, message, records } = takeMessage(w, [key])
  const record = records[0]
  const otherSeq = record.seq + 100
  const otherId = messageIdOf([otherSeq], TARGET.a)
  assert.notEqual(otherId, message.id, 'precondition: another generation has another id')
  const otherGeneration = structuredClone(message)
  otherGeneration.id = otherId
  otherGeneration.source.items = [{ ...otherGeneration.source.items[0], seq: otherSeq }]
  seedDurableAdmission(A, otherGeneration)
  w.holder.port.set(TASK.a, { generation: GEN.next })
  const stateA = stateAfter(A)
  const stateB = stateAfter(B)

  let A2, B2
  await w.restart((next) => { A2 = next.task(SESSION.a, stateA); B2 = next.task(SESSION.b, stateB) })
  await waitFor(() => w.settles.some((entry) => entry.key === key && entry.outcome === OUTCOME.dismissed && entry.reason === REASON.deliveryRetired), 'Q04 withdraws the real old-generation record')
  await quiet(w)
  assert.equal(w.settles.some((entry) => entry.key === key && entry.outcome === OUTCOME.admitted), false, 'no admitted receipt from the other-generation text')
  assert.equal(terminalsFor(w, key).filter((entry) => entry.outcome === OUTCOME.admitted).length, 0, 'terminal stays not admitted')
  assert.ok(terminalsFor(w, key).some((entry) => entry.outcome === OUTCOME.dismissed), 'real record settled as dismissed by Q04')
  assert.equal(w.store.read().settled.some((entry) => entry.outcome === OUTCOME.admitted && entry.members.some((member) => member.key === key)), false, 'no admitted settlement entry')
  assert.equal(awaitingOf(w, TARGET.a), undefined, 'no continuation for A')
  assert.equal(awaitingOf(w, TARGET.b), undefined, 'no continuation for B')
  assert.deepEqual(A2.followups, [], 'A gets no continuation or wake')
  assert.deepEqual(B2.followups, [], 'wrong target B gets nothing')
  assert.deepEqual(A2.modelRequests, [], 'no A model request')
  assert.deepEqual(B2.modelRequests, [], 'no B model request')
  assert.deepEqual(pendingFor(w, SESSION.a), [], 'old-generation record withdrawn')
  assert.equal(wakeMessagesWithMarker(A2, key).length, 1, 'only the pre-existing other-generation history line exists')
  assert.equal(userMessages(A2).length, 1, 'no new admission added to A')
  assert.equal(userMessages(B2).length, 0, 'B history untouched')
})

caseTest(ID, 'Q05-4 other session', 'a same-text admission that exists only in another target Session history settles nothing and sends no continuation; the real pending record remains deliverable to its own Session', async (t) => {
  const w = await openWorld(t)
  const key = marker('q05-4-other')
  const A = w.task(SESSION.a)
  const B = w.task(SESSION.b)
  await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
  const { message } = takeMessage(w, [key])
  seedDurableAdmission(B, message)
  w.holder.port.set(TASK.a, { open: false })
  const due = pendingFor(w, SESSION.a).find((record) => record.key === key).dueAtMs
  const stateA = stateAfter(A)
  const stateB = stateAfter(B)

  let A2, B2
  await w.restart((next) => { A2 = next.task(SESSION.a, stateA); B2 = next.task(SESSION.b, stateB) })
  await quiet(w)
  assert.deepEqual(pendingFor(w, SESSION.a).map((record) => record.key), [key], 'real pending record untouched')
  assert.equal(terminalsFor(w, key).length, 0, 'no terminal receipt from B history')
  assert.equal(awaitingOf(w, TARGET.a), undefined, 'no continuation to A')
  assert.equal(awaitingOf(w, TARGET.b), undefined, 'no continuation to B')
  assert.deepEqual(A2.followups, [], 'A gets nothing while held')
  assert.deepEqual(B2.followups, [], 'B gets no continuation from its foreign history')
  assert.deepEqual(A2.modelRequests, [], 'no A request')
  assert.deepEqual(B2.modelRequests, [], 'no B request')
  assert.equal(w.settles.length, 0, 'no source outcome generated from the wrong Session')
  assert.equal(userMessages(A2).length, 0, 'A has no admission yet')
  assert.equal(userMessages(B2).length, 1, 'B history stays only its pre-existing line')

  w.holder.port.set(TASK.a, { open: true })
  w.driver.recheck(TARGET.a)
  await w.clock.advanceTo(due)
  await waitFor(() => A2.followups.length === 1, 'real pending wake is delivered to its own Session')
  const handed = A2.followups[0]
  assert.equal(handed.id, message.id, 'delivered under its own queue id')
  const { admitted } = await A2.completeTurn([handed])
  assert.deepEqual(admitted.map((entry) => entry.id), [message.id], 'A admitted its own wake once')
  await waitFor(() => admittedSettles(w, key).length === 1, 'A settlement projected once')
  await waitFor(() => awaitingOf(w, TARGET.a) === undefined, 'A continuation finished')
  assert.equal(wakeMessagesWithMarker(A2, key).length, 1, 'A has one wake admission')
  assert.equal(countIn(A2.modelRequests.at(-1).text, key), 1, 'A model request marker once')
  assert.deepEqual(B2.followups, [], 'B remained untouched')
  assert.deepEqual(B2.modelRequests, [], 'B made no request')
})

// ---------------------------------------------------------------------------------------------------------------
// Boundary rows for history alignment: id/prefix mismatch, member seq mismatch, edited content block

const ID_MISMATCH_ROWS = Object.freeze([
  ['wrong digest', (original, records) => messageIdOf([records[0].seq + 1], TARGET.a)],
  ['wrong target prefix', (original, records) => messageIdOf([records[0].seq], TARGET.b)],
  ['malformed id length', (original, records) => original.id.slice(0, -1)],
])

for (const [label, wrongId] of ID_MISMATCH_ROWS) {
  caseTest(ID, 'Q05-B-id ' + label, 'history message with the same text but a ' + label + ': no admitted settlement or continuation; the real pending wake is later delivered normally', async (t) => {
    const w = await openWorld(t)
    const key = marker('q05-b-id')
    const A = w.task(SESSION.a)
    await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
    const { message, records } = takeMessage(w, [key])
    const variant = structuredClone(message)
    variant.id = wrongId(message, records)
    assert.notEqual(variant.id, message.id, 'precondition: mismatched id')
    seedDurableAdmission(A, variant)
    const initialLength = A.session.snapshotEvents().length
    const state = stateAfter(A)

    let A2
    await w.restart((next) => { A2 = next.task(SESSION.a, state) })
    await assertNoFalseAdmission(w, A2, key, label)
    assert.equal(A2.session.snapshotEvents().length, initialLength, label + ': mismatched history line left untouched')
    assert.equal(userMessages(A2)[0].id, variant.id, label + ': mismatched line preserved')

    await deliverAndAdmitRealWake(w, A2, key, message, label)
    assert.equal(userMessages(A2).filter((entry) => entry.id === message.id).length, 1, label + ': correct wake admitted once')
    assert.equal(countIn(A2.modelRequests.at(-1).text, key), 2, label + ': model history holds the seeded same-text line and the real wake once each')
  })
}

caseTest(ID, 'Q05-B-seq', 'history message with mismatched member sequence numbers: no member settles or continues from it; the real pending batch is later delivered normally', async (t) => {
  const w = await openWorld(t)
  const keys = [marker('q05-b-seq-1'), marker('q05-b-seq-2')]
  const A = w.task(SESSION.a)
  await w.recipients.enqueueForTask(TASK.a, keys.map((key) => wakeInput(key)))
  const { message, records } = takeMessage(w, keys)
  const variant = structuredClone(message)
  variant.source.items = variant.source.items.map((item, index) => ({ ...item, seq: records[index].seq + 100 }))
  seedDurableAdmission(A, variant)
  const initialLength = A.session.snapshotEvents().length
  const state = stateAfter(A)

  let A2
  await w.restart((next) => { A2 = next.task(SESSION.a, state) })
  await quiet(w)
  assert.deepEqual(pendingFor(w, SESSION.a).map((record) => record.key).sort(), [...keys].sort(), 'both real records stay pending')
  assert.equal(w.store.read().terminal.length, 0, 'no terminal receipt for mismatched members')
  assert.equal(w.settles.length, 0, 'no source outcome for mismatched members')
  assert.equal(awaitingOf(w, TARGET.a), undefined, 'no continuation from mismatched seqs')
  assert.deepEqual(A2.followups, [], 'nothing handed before the deadline')
  assert.deepEqual(A2.modelRequests, [], 'no model request')
  assert.equal(A2.session.snapshotEvents().length, initialLength, 'mismatched history left untouched')

  const due = pendingFor(w, SESSION.a)[0].dueAtMs
  await w.clock.advanceTo(due)
  await waitFor(() => A2.followups.length === 1, 'real pending batch handed once')
  const handed = A2.followups[0]
  assert.equal(handed.id, message.id, 'composite under its real id')
  assert.deepEqual(keysOf(handed).sort(), [...keys].sort(), 'both real members handed')
  const { admitted } = await A2.completeTurn([handed])
  assert.deepEqual(admitted.map((entry) => entry.id), [message.id], 'batch admitted once')
  for (const key of keys) {
    await waitFor(() => terminalsFor(w, key).some((entry) => entry.outcome === OUTCOME.admitted), key + ': settled admitted')
    await waitFor(() => admittedSettles(w, key).length === 1, key + ': projected admitted once')
  }
  await waitFor(() => awaitingOf(w, TARGET.a) === undefined, 'continuation finished')
})

caseTest(ID, 'Q05-B-edit', 'history message with one edited content block: it does not settle the pending wake or start a continuation; the real wake is later delivered normally', async (t) => {
  const w = await openWorld(t)
  const key = marker('q05-b-edit')
  const A = w.task(SESSION.a)
  await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
  const { message } = takeMessage(w, [key])
  const variant = structuredClone(message)
  variant.content = variant.content.map((block) => block.type === 'text' ? { ...block, text: block.text + ' edited' } : block)
  assert.notEqual(contentText(variant), contentText(message), 'precondition: content block edited')
  seedDurableAdmission(A, variant)
  const initialLength = A.session.snapshotEvents().length
  const state = stateAfter(A)

  let A2
  await w.restart((next) => { A2 = next.task(SESSION.a, state) })
  await assertNoFalseAdmission(w, A2, key, 'edited content')
  assert.equal(A2.session.snapshotEvents().length, initialLength, 'edited history left untouched')
  assert.deepEqual(userMessages(A2)[0], variant, 'edited line preserved')

  await deliverAndAdmitRealWake(w, A2, key, message, 'edited content')
  const messages = userMessages(A2)
  assert.equal(messages.length, 2, 'one preserved edited line plus one real admission')
  assert.deepEqual(messages[1], structuredClone(message), 'the real wake admitted with its exact unedited content')
})

// ---------------------------------------------------------------------------------------------------------------
// Boundary rows: session header creation identity mismatch, pending inbox copy vs formal history

caseTest(ID, 'Q05-B-incarnation', 'awaiting continuation whose Session createdAt differs from the recorded creation identity is not resumed and is finished without input', async (t) => {
  const w = await openWorld(t)
  const key = marker('q05-b-inc')
  const A = w.task(SESSION.a)
  await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
  await w.clock.advanceTo(dueAfter(w))
  await waitFor(() => A.followups.length === 1, 'precondition: wake handed')
  const first = A.followups[0]
  await A.admitAndCrash(first)
  await waitFor(() => awaitingOf(w, TARGET.a)?.messageId === first.id, 'precondition: awaiting continuation')
  const before = w.store.read()
  const state = stateAfter(A)
  const logLength = state.log.length

  let A2
  await w.restart((next) => { A2 = next.task(SESSION.a, { createdAt: state.createdAt + 1, log: state.log }) })
  await waitFor(() => awaitingOf(w, TARGET.a) === undefined, 'continuation dropped for another Session incarnation')
  await quiet(w)
  assert.deepEqual(A2.followups, [], 'no resume input to the changed Session incarnation')
  assert.deepEqual(A2.modelRequests, [], 'no model request')
  assert.deepEqual(A2.inbox.nextTurn, [], 'nothing pending in the new incarnation inbox')
  assert.equal(A2.session.snapshotEvents().length, logLength, 'no session event added')
  assert.equal(wakeMessagesWithMarker(A2, key).length, 1, 'original wake admission stays single')
  assert.equal(admittedSettles(w, key).length, 1, 'settlement not repeated')
  assert.equal(w.store.read().awaitingRequests.length, 0, 'no awaiting continuation remains')
  assert.deepEqual(pendingFor(w, SESSION.a), [], 'no pending record')
  assert.deepEqual(terminalsFor(w, key), before.terminal.filter((entry) => entry.key === key), 'terminal receipts unchanged')
})

caseTest(ID, 'Q05-B-inbox', 'restored pending inbox copy without a formal user/message admission is not settlement evidence: it is cleared as housekeeping and the real pending wake is delivered once', async (t) => {
  const w = await openWorld(t)
  const key = marker('q05-b-inbox')
  const A = w.task(SESSION.a)
  await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
  await w.clock.advanceTo(dueAfter(w))
  await waitFor(() => A.followups.length === 1, 'precondition: wake handed')
  const message = A.followups[0]
  assert.equal(wakeMessagesWithMarker(A, key).length, 0, 'precondition: inbox copy was never admitted')
  const state = stateAfter(A)
  w.holder.port.set(TASK.a, { open: false })

  let A2
  await w.restart((next) => { A2 = next.task(SESSION.a, { ...state, restoredTurn: [structuredClone(message)] }) })
  await quiet(w)
  assert.equal(A2.inbox.nextTurn.some((entry) => entry.id === message.id), false, 'owned restored inbox copy removed before release')
  assert.deepEqual(pendingFor(w, SESSION.a).map((record) => record.key), [key], 'queue record still pending: the copy is not an admission')
  assert.equal(terminalsFor(w, key).length, 0, 'no settlement receipt from the inbox copy')
  assert.equal(awaitingOf(w, TARGET.a), undefined, 'no continuation from the inbox copy')
  assert.deepEqual(A2.followups, [], 'held: nothing handed yet')
  assert.deepEqual(A2.modelRequests, [], 'held: no model request')
  assert.equal(w.settles.length, 0, 'held: no source outcome')
  assert.equal(userMessages(A2).length, 0, 'no formal user/message exists yet')

  w.holder.port.set(TASK.a, { open: true })
  w.driver.recheck(TARGET.a)
  await w.clock.flush()
  await waitFor(() => A2.followups.length === 1, 'released: real pending wake handed once')
  const handed = A2.followups[0]
  assert.equal(handed.id, message.id, 'handed under its queue id')
  const { admitted } = await A2.completeTurn([handed])
  assert.deepEqual(admitted.map((entry) => entry.id), [message.id], 'admitted once')
  await waitFor(() => terminalsFor(w, key).some((entry) => entry.outcome === OUTCOME.admitted), 'settled admitted')
  await waitFor(() => admittedSettles(w, key).length === 1, 'projected admitted once')
  await waitFor(() => awaitingOf(w, TARGET.a) === undefined, 'continuation finished')
  assert.equal(wakeMessagesWithMarker(A2, key).length, 1, 'one formal wake admission')
  assert.equal(countIn(A2.modelRequests.at(-1).text, key), 1, 'model request carries the marker once')

  let A3
  await w.restart((next) => { A3 = next.task(SESSION.a, stateAfter(A2)) })
  await quiet(w)
  assert.deepEqual(A3.followups, [], 'later restart adds no wake')
  assert.deepEqual(A3.modelRequests, [], 'later restart adds no request')
  assert.equal(wakeMessagesWithMarker(A3, key).length, 1, 'wake stays single')
})

// ---------------------------------------------------------------------------------------------------------------
// Follow-up Q05 coverage: non-deterministic presentation, direct-step-extended composites, durable evidence
// without fb_resume, and synthetic interrupted turn/end after an admitted resume

caseTest(ID, 'Q05-2 fresh presenter', 'a source whose presentation changes on every call still reconciles a durably admitted wake without resending the body; later restart adds nothing', async (t) => {
  const w = await openWorld(t)
  const key = marker('q05-2-present')
  let renders = 0
  w.present = (record) => [{ type: 'text', text: `summary ${record.key} [fence ${++renders}-${crypto.randomUUID()}]` }]
  const A = w.task(SESSION.a)
  await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
  await w.clock.advanceTo(dueAfter(w))
  await waitFor(() => A.followups.length === 1, 'precondition: presented wake handed')
  const first = A.followups[0]
  const firstText = contentText(first)
  assert.ok(firstText.includes(key), 'precondition: marker in the presented text')
  assert.ok(firstText.includes('[fence '), 'precondition: rendered a fresh fence')
  await A.admitDurablyAndCrash(first)
  assert.equal(wakeMessagesWithMarker(A, key).length, 1, 'precondition: wake durably admitted once')
  assert.equal(contentText(wakeMessagesWithMarker(A, key)[0]), firstText, 'precondition: admitted content is the first presentation')
  assert.deepEqual(pendingFor(w, SESSION.a).map((record) => record.key), [key], 'precondition: queue record still pending')

  // A second life would render a different presentation: matching must use the durable admitted content, not a re-render.
  w.present = (record) => [{ type: 'text', text: `different ${record.key} [wall ${Date.now()}-${++renders}-${crypto.randomUUID()}]` }]
  let A2
  await w.restart((next) => { A2 = next.task(SESSION.a, stateAfter(A)) })
  await waitFor(() => admittedSettles(w, key).length === 1, 'missing admission settles despite the new presentation')
  await waitFor(() => A2.followups.length >= 1, 'original context continues')
  await waitFor(() => pendingFor(w, SESSION.a).length === 0, 'pending record settled')
  assert.equal(resumeInputs(A2, first.id).length, 1, 'one resume input')
  assert.equal(followupsWithMarker(A2, key).length, 0, 'wake body not resent')
  assert.equal(wakeMessagesWithMarker(A2, key).length, 1, 'one wake admission before the continuation')
  assert.equal(contentText(wakeMessagesWithMarker(A2, key)[0]), firstText, 'history keeps the original presentation')
  await A2.completeTurn(resumeInputs(A2, first.id))
  await waitFor(() => awaitingOf(w, TARGET.a) === undefined, 'continuation finished')
  assert.equal(wakeMessagesWithMarker(A2, key).length, 1, 'still one wake admission')
  assert.equal(countIn(A2.modelRequests.at(-1).text, key), 1, 'model request carries the original marker once')
  assert.equal(admittedSettles(w, key).length, 1, 'source outcome projected once')

  let A3
  await w.restart((next) => { A3 = next.task(SESSION.a, stateAfter(A2)) })
  await quiet(w)
  assert.deepEqual(A3.followups, [], 'later restart adds no input')
  assert.deepEqual(A3.modelRequests, [], 'later restart adds no request')
  assert.equal(wakeMessagesWithMarker(A3, key).length, 1, 'later restart keeps the single wake admission')
  assert.equal(countIn(historyText(A3), key), 1, 'marker stays once')
})

caseTest(ID, 'Q05-2 direct extension', 'a carried wake extended by a direct step (idSeqs subset, drained lower and extra items) reconciles all verified pending members and continues without duplicate; later restart adds nothing', async (t) => {
  const w = await openWorld(t)
  const keys = { held: marker('q05-2-ext-held'), first: marker('q05-2-ext-first'), next: marker('q05-2-ext-new') }
  let hold = true
  w.isCurrent = (record) => !hold || record.key !== keys.held
  const A = w.task(SESSION.a)
  await w.recipients.enqueueForTask(TASK.a, [wakeInput(keys.held), wakeInput(keys.first)])
  await w.clock.advanceTo(dueAfter(w))
  await waitFor(() => A.followups.length === 1, 'precondition: only the eligible wake was handed')
  const original = A.followups[0]
  assert.deepEqual(keysOf(original), [keys.first], 'precondition: only the current member was in the original handoff')
  await A.setBusy()
  hold = false
  await w.recipients.enqueueForTask(TASK.a, wakeInput(keys.next))
  const direct = ownerInput('direct owner input ' + marker('q05-2-direct'))
  const decision = await A.decisionFor([original, direct])
  assert.equal(decision?.kind, DSH.enter, 'precondition: direct step enters')
  const expanded = decision.messages.find((message) => message.id === original.id)
  assert.ok(expanded, 'precondition: carried wake expanded under its original id')
  assert.deepEqual(keysOf(expanded).sort(), [keys.held, keys.first, keys.next].sort(), 'precondition: lower held, original and new items all rendered')
  assert.ok(Array.isArray(expanded.source.idSeqs), 'precondition: source.idSeqs present')
  assert.deepEqual(expanded.source.idSeqs, [original.source.items[0].seq], 'precondition: idSeqs keeps the original member only')
  assert.ok(expanded.source.items.length > expanded.source.idSeqs.length, 'precondition: drained members exist beyond idSeqs')
  assert.ok(expanded.source.items.some((item) => !expanded.source.idSeqs.includes(item.seq)), 'precondition: at least one drained member is outside idSeqs')
  A.appendDurable(DSH.turnStart, { turn: 1 })
  A.appendDurable(DSH.userMessage, expanded)
  assert.deepEqual(pendingFor(w, SESSION.a).map((record) => record.key).sort(), [keys.held, keys.first, keys.next].sort(), 'precondition: all three records still pending')

  let A2
  await w.restart((next) => { A2 = next.task(SESSION.a, stateAfter(A)) })
  await waitFor(() => [keys.held, keys.first, keys.next].every((key) => admittedSettles(w, key).length === 1), 'all verified pending members projected admitted')
  await waitFor(() => A2.followups.length >= 1, 'the original context continues')
  await waitFor(() => pendingFor(w, SESSION.a).length === 0, 'all members settled')
  assert.equal(awaitingOf(w, TARGET.a)?.messageId, expanded.id, 'continuation tied to the extended composite id')
  assert.equal(resumeInputs(A2, expanded.id).length, 1, 'one resume input')
  for (const key of [keys.held, keys.first, keys.next]) {
    assert.ok(terminalsFor(w, key).some((entry) => entry.outcome === OUTCOME.admitted), key + ': terminal admitted')
    assert.equal(admittedSettles(w, key).length, 1, key + ': source projected admitted once')
    assert.equal(followupsWithMarker(A2, key).length, 0, key + ': wake body not resent')
    assert.equal(wakeMessagesWithMarker(A2, key).length, 1, key + ': one wake admission')
  }
  await A2.completeTurn(resumeInputs(A2, expanded.id))
  await waitFor(() => awaitingOf(w, TARGET.a) === undefined, 'continuation finished')
  for (const key of [keys.held, keys.first, keys.next]) {
    assert.equal(countIn(A2.modelRequests.at(-1).text, key), 1, key + ': model request carries marker once')
    assert.equal(wakeMessagesWithMarker(A2, key).length, 1, key + ': admission stays single')
    assert.equal(admittedSettles(w, key).length, 1, key + ': projection stays once')
  }

  let A3
  await w.restart((next) => { A3 = next.task(SESSION.a, stateAfter(A2)) })
  await quiet(w)
  assert.deepEqual(A3.followups, [], 'later restart adds no input')
  assert.deepEqual(A3.modelRequests, [], 'later restart adds no request')
  assert.deepEqual(pendingFor(w, SESSION.a), [], 'no pending member remains')
  assert.equal(awaitingOf(w, TARGET.a), undefined, 'no continuation remains')
  for (const key of [keys.held, keys.first, keys.next]) {
    assert.equal(wakeMessagesWithMarker(A3, key).length, 1, key + ': later restart keeps one wake')
    assert.equal(admittedSettles(w, key).length, 1, key + ': later restart keeps one projection')
  }
})

caseTest(ID, 'Q05-2 idSeqs edit', 'a history composite carrying source.idSeqs for all item seqs in order still rejects an edited member: no settlement or continuation from it', async (t) => {
  const w = await openWorld(t)
  const keys = [marker('q05-2-idseqs-1'), marker('q05-2-idseqs-2')]
  const A = w.task(SESSION.a)
  await w.recipients.enqueueForTask(TASK.a, keys.map((key) => wakeInput(key)))
  const { message, records } = takeMessage(w, keys)
  const variant = structuredClone(message)
  variant.source.idSeqs = variant.source.items.map((item) => item.seq)
  assert.deepEqual(variant.source.idSeqs, records.map((record) => record.seq), 'precondition: idSeqs lists all item seqs in order')
  variant.content = variant.content.map((block) => block.type === 'text' ? { ...block, text: block.text + ' edited' } : block)
  assert.notEqual(contentText(variant), contentText(message), 'precondition: one member block edited')
  seedDurableAdmission(A, variant)
  const initialLength = A.session.snapshotEvents().length
  const state = stateAfter(A)

  let A2
  await w.restart((next) => { A2 = next.task(SESSION.a, state) })
  await quiet(w)
  assert.deepEqual(pendingFor(w, SESSION.a).map((record) => record.key).sort(), [...keys].sort(), 'both real records stay pending')
  assert.equal(terminalsFor(w, keys[0]).length + terminalsFor(w, keys[1]).length, 0, 'no terminal receipt from the edited idSeqs composite')
  assert.equal(w.store.read().settled.length, 0, 'no settlement awaiting projections')
  assert.equal(awaitingOf(w, TARGET.a), undefined, 'no continuation from the edited composite')
  assert.deepEqual(A2.followups, [], 'nothing handed before the deadline')
  assert.deepEqual(A2.modelRequests, [], 'no model request')
  assert.equal(w.settles.length, 0, 'no source outcome from the edited composite')
  assert.equal(A2.session.snapshotEvents().length, initialLength, 'edited history left untouched')

  const due = pendingFor(w, SESSION.a)[0].dueAtMs
  await w.clock.advanceTo(due)
  await waitFor(() => A2.followups.length === 1, 'real pending batch handed once')
  const handed = A2.followups[0]
  assert.equal(handed.id, message.id, 'composite under its real id')
  assert.equal(contentText(handed), contentText(message), 'exact unedited content handed')
  const { admitted } = await A2.completeTurn([handed])
  assert.deepEqual(admitted.map((entry) => entry.id), [message.id], 'batch admitted once')
  for (const key of keys) {
    await waitFor(() => terminalsFor(w, key).some((entry) => entry.outcome === OUTCOME.admitted), key + ': settled admitted')
    await waitFor(() => admittedSettles(w, key).length === 1, key + ': projected admitted once')
  }
  await waitFor(() => awaitingOf(w, TARGET.a) === undefined, 'continuation finished')
})

const EVIDENCE_ROWS = Object.freeze([
  ['assistant/message', (agent) => agent.appendDurable(DSH.assistantMessage, { turn: 1, interrupted: false, message: { role: 'assistant', content: [{ type: 'text', text: 'durable model answer' }] } })],
  ['assistant/attempt', (agent) => agent.appendDurable(DSH.assistantAttempt, { turn: 1, attempt: 1 })],
  ['completed turn/end', (agent) => agent.appendDurable(DSH.turnEnd, { turn: 1, reason: DSH.completed })],
])

for (const [label, appendEvidence] of EVIDENCE_ROWS) {
  caseTest(ID, 'Q05-3 durable evidence ' + label, 'awaiting continuation with durable ' + label + ' after the original wake and no fb_resume input: restart finishes the request without any new input or resume; later restart adds nothing', async (t) => {
    const w = await openWorld(t)
    const key = marker('q05-3-evidence')
    const A = w.task(SESSION.a)
    await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
    await w.clock.advanceTo(dueAfter(w))
    await waitFor(() => A.followups.length === 1, 'precondition: wake handed')
    const first = A.followups[0]
    await A.admitAndCrash(first)
    await waitFor(() => awaitingOf(w, TARGET.a)?.messageId === first.id, 'precondition: awaiting continuation')
    assert.equal(userMessages(A).some(isResume), false, 'precondition: no resume input was ever admitted')
    appendEvidence(A)
    assert.equal(userMessages(A).some(isResume), false, 'precondition: evidence appended without fb_resume')
    const state = stateAfter(A)
    const logLength = state.log.length

    let A2
    await w.restart((next) => { A2 = next.task(SESSION.a, state) })
    await waitFor(() => awaitingOf(w, TARGET.a) === undefined, 'durable evidence finishes the request')
    await quiet(w)
    assert.deepEqual(A2.followups, [], 'no continuation input or wake sent')
    assert.deepEqual(A2.modelRequests, [], 'no model request on restart')
    assert.equal(A2.session.snapshotEvents().length, logLength, 'restart adds no session event')
    assert.equal(resumeInputs(A2, first.id).length, 0, 'no fb_resume created')
    assert.equal(wakeMessagesWithMarker(A2, key).length, 1, 'original wake admission stays single')
    assert.equal(admittedSettles(w, key).length, 1, 'settlement/projection stays once')
    assert.deepEqual(pendingFor(w, SESSION.a), [], 'no pending record')

    let A3
    await w.restart((next) => { A3 = next.task(SESSION.a, stateAfter(A2)) })
    await quiet(w)
    assert.deepEqual(A3.followups, [], 'later restart adds no input')
    assert.deepEqual(A3.modelRequests, [], 'later restart adds no request')
    assert.equal(wakeMessagesWithMarker(A3, key).length, 1, 'wake stays single on later restart')
  })
}

caseTest(ID, 'Q05-3b interrupted repair', 'resume input admitted in an open turn, then a synthetic interrupted turn/end with no assistant progress: restart still continues without resending the wake body; later restart adds nothing', async (t) => {
  const w = await openWorld(t)
  const key = marker('q05-3b-interrupted')
  const A = w.task(SESSION.a)
  await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
  await w.clock.advanceTo(dueAfter(w))
  await waitFor(() => A.followups.length === 1, 'precondition: wake handed')
  const first = A.followups[0]
  await A.admitAndCrash(first)
  await waitFor(() => awaitingOf(w, TARGET.a)?.messageId === first.id, 'precondition: awaiting continuation')
  const state1 = stateAfter(A)

  let A2
  await w.restart((next) => { A2 = next.task(SESSION.a, state1) })
  await waitFor(() => A2.followups.length === 1, 'restart hands the continuation input')
  const resume = A2.followups[0]
  assert.equal(resume.id, RESUME(first.id), 'precondition: resume input')
  const crashed = await A2.admitResumeAndInterruptedTurnEnd(resume)
  assert.deepEqual(crashed.admitted.map((message) => message.id), [RESUME(first.id)], 'precondition: resume admitted in the open turn')
  const ends = A2.session.snapshotEvents().filter((entry) => entry.type === DSH.turnEnd && entry.data?.reason?.kind === DSH.interrupted.kind)
  assert.equal(ends.length, 1, 'precondition: synthetic interrupted repair turn/end present')
  assert.equal(A2.session.snapshotEvents().some((entry) => entry.type === DSH.assistantMessage || entry.type === DSH.assistantAttempt), false, 'precondition: no assistant progress')
  assert.equal(A2.modelRequests.length, 0, 'precondition: no model request ran')
  const state2 = stateAfter(A2)

  let A3
  await w.restart((next) => { A3 = next.task(SESSION.a, state2) })
  await waitFor(() => A3.followups.length > 0, 'restart after the interrupted repair turn/end still continues')
  assert.equal(resumeInputs(A3, first.id).length, 1, 'one continuation input is handed again')
  assert.equal(followupsWithMarker(A3, key).length, 0, 'original wake body is not resent')
  const { admitted } = await A3.completeTurn(resumeInputs(A3, first.id))
  assert.deepEqual(admitted.map((message) => message.id), [RESUME(first.id)], 'continuation context admitted')
  await waitFor(() => awaitingOf(w, TARGET.a) === undefined, 'continuation finished after real model execution')
  assert.equal(wakeMessagesWithMarker(A3, key).length, 1, 'only the original wake admission exists')
  assert.equal(countIn(historyText(A3), key), 1, 'original wake marker appears once in history')
  assert.equal(countIn(A3.modelRequests.at(-1).text, key), 1, 'the actual model request contains the original marker once')
  assert.equal(admittedSettles(w, key).length, 1, 'settlement/projection not duplicated')

  let A4
  await w.restart((next) => { A4 = next.task(SESSION.a, stateAfter(A3)) })
  await quiet(w)
  assert.deepEqual(A4.followups, [], 'later restart adds no input')
  assert.deepEqual(A4.modelRequests, [], 'later restart adds no request')
  assert.equal(countIn(historyText(A4), key), 1, 'marker stays once')
})

// ---------------------------------------------------------------------------------------------------------------
// Q05-5: the outcome of a turn that ended before it read its wake, stored but not taken by the source

const CLAIM_TURN_ENDED = 'claim-turn-ended'
const UNREAD_END = Object.freeze({
  error: Object.freeze({ kind: 'error', error: Object.freeze({ code: 'UNKNOWN_MODEL' }) }),
  stop: Object.freeze({ kind: 'aborted', reason: Object.freeze({ kind: 'user' }) }),
})
/** The stored outcomes as a build before B3 wrote them: without the mark of a failed turn. */
const asEarlierBuild = (w) => w.store.commit((state) => ({ state: { ...state, settled: state.settled.map(({ failed: _failed, ...entry }) => entry) }, value: undefined }))
for (const [label, end, { taken = false, earlier = false, first, replayed }] of [
  ['error, not taken', UNREAD_END.error, { first: true, replayed: { failed: true, reason: CLAIM_TURN_ENDED } }],
  ['error, taken at once', UNREAD_END.error, { taken: true, first: true }],
  ['owner\'s Stop, not taken', UNREAD_END.stop, { first: false, replayed: { failed: false } }],
  ['error, stored by an earlier build', UNREAD_END.error, { earlier: true, first: true, replayed: { failed: false } }],
]) caseTest(ID, 'Q05-5 ' + label, 'a turn ended (' + label + ') before it read its wake: ' + (replayed ? 'the restart tells the source once more, failed ' + replayed.failed : 'no restart tells the source again') + '; a later restart adds nothing', async (t) => {
  const w = await openWorld(t)
  const key = marker('q05-5')
  if (!taken) w.settleBehavior = () => { throw new Error('fbtest: the source cannot write') }
  const A = w.task(SESSION.a)
  await w.recipients.enqueueForTask(TASK.a, wakeInput(key))
  await w.clock.advanceTo(dueAfter(w))
  await waitFor(() => A.followups.length === 1, 'precondition: wake handed')
  const { turn } = await A.claimAndCrash(A.followups[0])
  await A.sessionEvent(DSH.turnEnd, { turn, reason: end })
  await A.setIdle()
  await waitFor(() => w.settleAttempts.length === 1, 'the source is told')
  await quiet(w)
  assert.deepEqual(w.settleAttempts.map(({ outcome, failed }) => [outcome, failed]), [[OUTCOME.dismissed, first]], 'told at the turn end')
  assert.equal(w.store.read().settled.length, taken ? 0 : 1, 'precondition: ' + (taken ? 'taken' : 'stored, not taken'))
  if (earlier) await asEarlierBuild(w)

  w.settleBehavior = undefined
  await w.restart((next) => { next.task(SESSION.a, stateAfter(A)) })
  await quiet(w)
  const told = w.settleAttempts.slice(1)
  assert.equal(told.length, replayed ? 1 : 0, 'told again after the restart: ' + JSON.stringify(told))
  if (replayed) {
    assert.deepEqual([told[0].key, told[0].outcome, told[0].failed], [key, OUTCOME.dismissed, replayed.failed])
    if (replayed.reason) assert.equal(told[0].reason, replayed.reason)
  }
  assert.deepEqual(w.store.read().settled, [], 'the source has taken it')
  await w.restart((next) => { next.task(SESSION.a, stateAfter(A)) })
  await quiet(w)
  assert.equal(w.settleAttempts.length, 1 + told.length, 'a later restart tells nothing')
})
