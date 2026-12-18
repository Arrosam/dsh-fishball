/**
 * C02 world (关闭卡片直接送答): core's question cards wired the way main/index.js wires them, over REAL parts. From the
 * C02 interface only: createQuestionCards with `enqueueForTask` = the recipients' stamped task enqueue and `taskOf` read
 * through the board port; the real DSH storage (one root that survives restarts), openQuestionCards' table, the wake
 * store and queue, the driver (standing through the recipients) and the recipients. Fakes: the DSH Agents (main M and
 * the task Sessions A, B, A2 over the public Agent/Session/Inbox surface the driver observes, as Q04's tests drive them),
 * the board's task port (taskSessionIdFor / taskIdForSession / taskStanding), the clock and the composer's attachment
 * admission. Nothing of lane routing, holding until close, replay or settlement is faked.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { setImmediate } from 'node:timers/promises'
import { WAKE_ORIGIN, decodeWakeSource } from 'fishball-shared/wake-source'
import { importBound } from 'fishball-test-helpers/bind'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { sleep, until } from 'fishball-test-helpers/wait'
import { storageContext } from '../identity/storage.mjs'
import { C02 } from './names.mjs'

const load = (...parts) => importBound(path.resolve(import.meta.dirname, '..', '..', 'src', ...parts))
const { openWakeStore, MAIN_TARGET, taskTarget } = await load('wake-queue', 'store.js')
const { createWakeQueue } = await load('wake-queue', 'queue.js')
const { createWakeDriver } = await load('wake-queue', 'driver.js')
const { createWakeRecipients } = await load('wake-queue', 'recipients.js')
const { createQuestionCards, openQuestionCards } = await load('asks', 'questions.js')
const { createWaitingRows } = await load('asks', 'waiting.js')
const { registerAskRoutes } = await load('asks', 'routes.js')

export { WAKE_ORIGIN, MAIN_TARGET, taskTarget }
const D = C02.dsh
const S = C02.session
const T = C02.task
const SILENT = Object.freeze({ debug() {}, info() {}, warn() {}, error() {} })
const TABLE_WRITES = new Set(['put', 'update', 'delete', 'deleteMany'])
export const json = (value) => JSON.stringify(value)
const clone = (value) => (value === undefined ? undefined : JSON.parse(json(value)))

/** Deterministic clock and timers: time moves only when a case says so; due timers fire on flush. */
function fakeClock(start = C02.clock.start) {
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
    for (let i = 0; i < C02.clock.flushLimit; i += 1) {
      const fired = fireDue()
      await setImmediate()
      if (fired === 0 && fireDue() === 0) { quiet += 1; if (quiet >= C02.clock.quietTurns) return } else quiet = 0
    }
    assert.fail('fake clock did not reach quiescence')
  }
  return { timers, flush, now: () => now, async advance(ms) { now += ms; await flush() } }
}

/** Cordis-like broadcast of session-level events, one bus shared by every Session as DSH's is. */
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
 * A DSH Agent double over the public surface the driver observes. `followups` records every message handed to start a
 * turn; `requests` what each step admitted (the Session's input). `completeTurn(messages)` claims (pre-step chain),
 * admits (user/message + flush) and ends the turn.
 */
function fakeAgent(id, clock, bus) {
  const listeners = new Map()
  const events = []
  let seq = 0
  let turn = 0
  let busy = false
  let maintenance = false
  let waiters = []
  const session = { id, header: { createdAt: clock.now() }, snapshotEvents: () => [...events] }
  const nextTurn = []
  const nextStep = []
  const local = (name) => [...(listeners.get(name) ?? [])]
  const emitLocal = (name, ...args) => Promise.all(local(name).map((fn) => fn(...args)))
  function releaseIdle() {
    if (busy || maintenance) return
    const done = waiters
    waiters = []
    for (const fn of done) fn()
  }
  const agent = {
    id, session, followups: [], requests: [],
    get busy() { return busy },
    get status() { return busy ? D.running : D.idle },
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
        if (name === D.sessionEvent || name === D.sessionFlush) return bus.on(name, fn)
        if (!listeners.has(name)) listeners.set(name, new Set())
        listeners.get(name).add(fn)
        return () => listeners.get(name)?.delete(fn)
      },
    },
    runMaintenance(job) {
      if (busy || maintenance) throw new Error('fbtest: agent ' + id + ' is not idle')
      maintenance = true
      return Promise.resolve().then(() => job(new AbortController().signal)).finally(() => { maintenance = false; releaseIdle() })
    },
    whenIdle() { return busy || maintenance ? new Promise((done) => waiters.push(done)) : Promise.resolve() },
    send(message, target) { (target === D.nextTurn ? nextTurn : nextStep).push(message); if (target === D.nextTurn) agent.followups.push(message) },
    followup(message) { nextTurn.push(message); agent.followups.push(message) },
    steer(message) { nextStep.push(message) },
    inject(message) { nextStep.push(message) },
    cancel() {},
    emit: emitLocal,
    setBusy() { busy = true; return emitLocal(D.status, { agent, status: D.running }) },
    setIdle() { busy = false; releaseIdle(); return emitLocal(D.status, { agent, status: D.idle }) },
    sessionEvent(type, data) {
      const entry = { type, seq: ++seq, time: clock.now(), data }
      events.push(entry)
      return bus.emit(D.sessionEvent, session, entry)
    },
    /** A turn that claims `messages` and is aborted (DSH turn/end aborted with cause `kind`, e.g. the owner's Stop) before admitting them. */
    async stopTurn(messages, kind) {
      await agent.setBusy()
      turn += 1
      await agent.sessionEvent(D.turnStart, { turn })
      for (const message of messages) {
        agent.inbox.remove(message.id)
        await emitLocal(D.inboxClaimed, { agent, message, turn })
      }
      await agent.sessionEvent(D.turnEnd, { turn, reason: { kind: D.aborted, reason: { kind } } })
      await agent.setIdle()
    },
    async completeTurn(messages) {
      await agent.setBusy()
      turn += 1
      await agent.sessionEvent(D.turnStart, { turn })
      for (const message of messages) {
        agent.inbox.remove(message.id)
        await emitLocal(D.inboxClaimed, { agent, message, turn })
      }
      const payload = { agent, messages, turn, step: 1, signal: new AbortController().signal }
      const chain = local(D.preStep)
      const next = (i) => (i < chain.length ? chain[i](payload, () => next(i + 1)) : Promise.resolve({ kind: D.enterStep, messages }))
      const decision = await next(0)
      const admitted = decision?.kind === D.enterStep ? decision.messages : []
      agent.requests.push(admitted)
      for (const entry of admitted) await agent.sessionEvent(D.userMessage, entry)
      await bus.emit(D.sessionFlush, session)
      await agent.sessionEvent(D.turnEnd, { turn, reason: D.completed })
      await agent.setIdle()
      return { decision, admitted }
    },
  }
  return agent
}

/** The board's task port: one row per task {taskSessionId, generation, open}, read on each call; `set` is a board commit. */
function boardPort(rows) {
  const tasks = new Map(Object.entries(rows).map(([taskId, row]) => [taskId, { generation: C02.generation.first, open: true, ...row }]))
  return {
    tasks,
    taskSessionIdFor: (taskId) => tasks.get(taskId)?.taskSessionId ?? null,
    taskIdForSession(sessionId) { for (const [taskId, row] of tasks) if (row.taskSessionId === sessionId) return taskId; return null },
    taskStanding(taskId) { const row = tasks.get(taskId); return row ? { taskSessionId: row.taskSessionId, generation: row.generation, open: row.open } : null },
    set(taskId, change) { tasks.set(taskId, { generation: C02.generation.first, open: true, ...tasks.get(taskId), ...change }) },
    drop(taskId) { tasks.delete(taskId) },
  }
}

/** A direct owner message (DSH's native owner input: a user source without principal). */
export const ownerInput = (text) => ({ id: 'owner-' + randomUUID(), role: 'user', source: D.ownerSource, content: [{ type: 'text', text }] })
const isOwnerInput = (message) => message?.source?.kind === D.ownerSource.kind && message.source.principal === undefined
/** The typed wake items a Session message carries. */
export const itemsOf = (message) => decodeWakeSource(message)
export const hasCardItems = (message) => itemsOf(message).some(({ origin }) => origin === WAKE_ORIGIN.cardAnswer || origin === WAKE_ORIGIN.deckClose)
/** A board fact for a task lane (a plugin-origin ordinary wake, no target: enqueueForTask addresses it). */
export const boardFact = (key) => ({ origin: WAKE_ORIGIN.plugin, source: C02.factSource, key, wake: true, summary: 'fbtest board fact ' + key, payloadRef: { key } })

/**
 * One case's world. `noTaskLane`: createQuestionCards without enqueueForTask. `admit(agent, parts)`: the attachment
 * admission's answer (default: accepted, the parts as the durable blocks). Every life publishes M, A and B (A2 on demand).
 */
export async function openWorld(t, { noTaskLane = false, admit } = {}) {
  const dirs = new TempDirsHelper()
  const root = dirs.make(C02.tempPrefix)
  const clock = fakeClock()
  const port = boardPort({ [T.A]: { taskSessionId: S.A }, [T.B]: { taskSessionId: S.B } })
  const w = { root, clock, port, holder: { port }, main: S.M, life: undefined, mainActivations: [], admitCalls: [], hooks: { duringAdmit: undefined, failTable: false } }
  async function close() {
    const life = w.life
    w.life = undefined
    if (!life) return
    try { life.driver.close(); await life.questions.close() } finally {
      try { await life.queue.close() } finally { try { await life.opened.close() } finally { await life.storage.ctx.fiber.dispose() } }
    }
  }
  t.after(async () => { try { await close() } finally { dirs.removeAll() } })

  async function open() {
    const bus = eventBus()
    const storage = await storageContext(root)
    const opened = await openQuestionCards(storage.ctx, storage.helpers)
    const store = await openWakeStore(storage.ctx, storage.helpers)
    const queue = createWakeQueue({ store, now: clock.now, delaySeconds: () => C02.clock.delaySeconds })
    const main = fakeAgent(w.main, clock, bus)
    const agents = new Map([[w.main, main]])
    let recipients
    const driver = createWakeDriver({
      queue, now: clock.now, timers: clock.timers, logger: SILENT, isDirectInput: isOwnerInput,
      activate: (target) => recipients.activate(target), standing: (target) => recipients.standing(target),
    })
    recipients = createWakeRecipients({
      driver, queue, port: () => w.holder.port, logger: SILENT,
      activateMain: async () => { w.mainActivations.push(clock.now()); return main },
    })
    const waiting = createWaitingRows({ watchRows: () => () => {} })
    const questions = createQuestionCards({
      table: faultable(opened.table), queue, logger: SILENT, waiting: () => waiting,
      ownsSession: (id) => id === w.main, managerSessionId: () => w.main,
      taskOf: (sessionId) => w.holder.port?.taskIdForSession(sessionId) ?? null,
      resolveAgent: async (id) => agents.get(id),
      imageDirectory: path.join(root, C02.dirs.images),
      async admitAttachments(agent, parts) {
        w.admitCalls.push({ agentId: agent?.id ?? null, parts: clone(parts) })
        await w.hooks.duringAdmit?.(agent)
        return admit ? admit(agent, parts) : { ok: true, content: clone(parts) }
      },
      ...(noTaskLane ? {} : { enqueueForTask: (taskId, events) => recipients.enqueueForTask(taskId, events) }),
    })
    for (const view of questions.wakeSources) driver.registerSource(view)
    driver.registerSource({ origin: WAKE_ORIGIN.plugin, isCurrent: () => true, settle: () => {} })
    w.life = { storage, opened, store, queue, driver, recipients, questions, main, agents, bus }
    driver.prepare(main, MAIN_TARGET)
    driver.bind(main, MAIN_TARGET)
    for (const id of [S.A, S.B]) publish(id)
    // Main's start order (main/index.js recover): replay settled outcomes, recover the cards, then start the driver.
    await queue.replayOutcomes()
    await questions.recover((id) => agents.get(id))
    await driver.start()
    await settle()
    return w
  }
  /**
   * The question table as the cards see it: while `w.hooks.failTable` is set every write rejects (a crash window: the
   * queue has settled an outcome whose projection onto the card never landed).
   */
  function faultable(table) {
    return new Proxy(table, { get(target, name) {
      const value = Reflect.get(target, name)
      if (typeof value !== 'function') return value
      return (...args) => (w.hooks.failTable && TABLE_WRITES.has(name) ? Promise.reject(new Error('fbtest: the table write failed')) : value.apply(target, args))
    } })
  }
  /** A task Session as task-session.js makes it: role setup prepares it, publication binds it to its lane. */
  function publish(id) {
    const live = fakeAgent(id, clock, w.life.bus)
    w.life.recipients.prepareTask(agentScope(), live)
    w.life.recipients.publishTask(live)
    w.life.agents.set(id, live)
    return live
  }
  /** Harness only: due timers fire and the real storage writes the driver started land. */
  async function settle() {
    await clock.flush()
    await sleep(C02.real.quietMs / 3)
    await clock.flush()
  }

  const q = () => w.life.questions
  const entries = () => [...w.life.opened.table.entries()].map(([key, value]) => [key, clone(value)])
  /** The listed card (user's pending view), or null. */
  const listed = (cardId) => clone(q().list()).find((card) => card.cardId === cardId) ?? null
  const listedIds = (cardId) => (listed(cardId)?.questions ?? []).map(({ id }) => id)
  const exec = (sessionId) => ({ agent: { id: sessionId, session: { id: sessionId } }, signal: new AbortController().signal })
  const taskDefinition = (name) => q().taskToolDefinitions().find((d) => d?.name === name)
  /** Session inputs: what each Agent was handed and admitted (JSON). */
  const inputs = () => Object.fromEntries([...w.life.agents].map(([id, a]) => [id, json({ followups: a.followups, requests: a.requests })]))

  Object.defineProperties(w, {
    questions: { get: q }, queue: { get: () => w.life.queue }, store: { get: () => w.life.store },
    recipients: { get: () => w.life.recipients }, driver: { get: () => w.life.driver },
  })
  Object.assign(w, {
    settle, publish, entries, listed, listedIds, inputs,
    agent: (id) => w.life.agents.get(id),
    /** Closes this life and opens the next over the same storage; `between()` runs while nothing is open (a crash and its aftermath). */
    async restart(between) { await close(); await between?.(); await open() },
    /** The board's port is replaced (undefined: none registered); core re-reads bindings as main/index.js does. */
    setPort(next) { w.holder.port = next; w.life.questions.bindingsChanged?.(); w.life.driver.recheck() },
    /** A card filed by `sessionId`: main's own ask_user, or a task's copy with its bound task; answers the cardId. */
    async ask(sessionId, questions) {
      const args = { questions: clone(questions) }
      const out = sessionId === w.main ? await q().toolFor(sessionId).execute(args)
        : await taskDefinition(C02.tools.ask).execute({ [C02.argument]: w.holder.port.taskIdForSession(sessionId), ...args }, exec(sessionId))
      assert.equal(typeof out?.cardId, 'string', 'harness: ' + sessionId + ' filed no card: ' + json(out))
      await settle()
      return out.cardId
    },
    /** A withdraw by the card's own issuer (main's tool or the task copy). */
    withdraw(sessionId, cardId, questionIds) {
      const args = questionIds === undefined ? { cardId } : { cardId, questionIds }
      return sessionId === w.main ? q().withdrawToolFor(sessionId).execute(args)
        : taskDefinition(C02.tools.withdraw).execute({ [C02.argument]: w.holder.port.taskIdForSession(sessionId), ...args }, exec(sessionId))
    },
    /** The deck() entry of issuer `sessionId`, or null. */
    deckOf(sessionId) { return clone(q().deck()?.decks ?? []).find((entry) => entry?.sessionId === sessionId) ?? null },
    /** A body of `sessionId`'s current round; each card gets its listed version unless it names one. */
    body(sessionId, cards, { deckId, submissionId = randomUUID(), attachments } = {}) {
      return {
        sessionId, deckId: deckId === undefined ? w.deckOf(sessionId)?.deckId : deckId, submissionId,
        cards: cards.map((card) => ({ version: listed(card.cardId)?.version ?? C02.staleVersion, ...card })),
        ...(attachments === undefined ? {} : { attachments }),
      }
    },
    async answer(body) { const out = await q().answer(clone(body)); await settle(); return out },
    async closeDeck(body) { const out = await q().closeDeck(clone(body)); await settle(); return out },
    /** The pending records of a lane (main's or a task Session's), held ones included. */
    lane(sessionId) { return clone(w.life.queue.forTarget(sessionId === w.main ? MAIN_TARGET : taskTarget(sessionId)).pending()) },
    /** Everything a refusal must leave unchanged: the queue's durable state, the table, the deck view and Session inputs. */
    snapshot: () => ({ queue: json(w.life.store.read()), table: json(entries()), deck: json(q().deck()), list: json(q().list()), inputs: inputs() }),
    /** Messages handed to `sessionId` that carry card items. */
    cardWakes: (sessionId) => w.agent(sessionId).followups.filter(hasCardItems),
    /**
     * Admits one handed message in its Session's turn and waits (harness only) until the queue has applied that
     * message's outcome projections, so a later 'nothing written' snapshot never races a background settlement.
     */
    async admit(sessionId, message) {
      const out = await w.agent(sessionId).completeTurn([message])
      await settle()
      await until(() => !w.life.store.read().settled.some((entry) => entry.messageId === message.id), C02.real.writeBudgetMs)
      await settle()
      return out
    },
    /** Polls until `predicate` holds (harness wait for a write started in the background; never an oracle). */
    eventually: (predicate) => until(predicate, C02.real.writeBudgetMs),
    /** Core's owner routes over a fake Fetch registry; `post(route, body)` answers {status, json}. */
    routes() {
      const routes = new Map()
      const ctx = { connection: { fetch: { register(route) { routes.set(route.path, route); return () => {} } } } }
      const dispose = registerAskRoutes(ctx, { service: q(), managerSessionId: () => w.main })
      t.after(async () => { await dispose?.() })
      return {
        async post(route, body) {
          const init = { method: C02.route.post, body: typeof body === 'string' ? body : json(body), headers: { 'content-type': 'application/json' } }
          const response = await routes.get(route).fetch(new Request('http://127.0.0.1:4000' + route, init))
          const text = await response.text()
          await settle()
          let parsed
          try { parsed = JSON.parse(text) } catch { parsed = text }
          return { status: response.status, json: parsed }
        },
      }
    },
  })
  return open()
}
