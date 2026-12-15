/**
 * One in-process store world for the asks area (the user, 2026-11-30: only Fishball's own question
 * cards are cards; the target permission card store is removed). From the current DSH's real parts:
 * cordis, the storage hub, dsh-storage-json and dsh-storage-domain (the question cards' table). The
 * only fakes are the live manager (FakeManager: an answer that needs Fishball's live agent is refused
 * without one, which the system rows in ../manager/question-cards.mjs cover with a real agent) and the
 * Fetch registry the routes register on. Everything observed is public: the store's list / onChange /
 * toolFor / withdrawToolFor, the routes' Responses and the notices' recorded target calls.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { caseName } from 'fishball-test-helpers/cases'
import { importDsh } from 'fishball-test-helpers/dsh'
import { sseEvents } from 'fishball-test-helpers/sse-wire'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { settle } from 'fishball-test-helpers/wait'
import { queuePorts } from '../support/queue-ports.mjs'
import { accepted, submission } from './submission.mjs'
import { dshParts } from '../support/events-dsh.mjs'
import { AGENT, DSH, FIXTURE, ROUTE, SUBJECT, WAIT } from './constants.mjs'

export const json = (value) => JSON.stringify(value)
/** One test per case row, named by fishball-test-helpers/cases. */
export const row = (id, part, title, fn) => test(caseName(id, part, title), { timeout: WAIT.testMs }, fn)

/** The current DSH's storage parts, imported once per process. */
let parts
const dshPartsOnce = () => (parts ??= dshParts([DSH.cordis, DSH.storage, DSH.storageDomain, DSH.storageJson]))

let modules
/** The asks modules bound to the current DSH (their public exports only). */
export const subject = async () => (modules ??= {
  message: await importBound(SUBJECT.wakeMessage),
  store: await importBound(SUBJECT.wakeStore),
  questions: await importBound(SUBJECT.questions),
  notices: await importBound(SUBJECT.notices),
  routes: await importBound(SUBJECT.routes),
})

/** Lets a settled promise's tail run before a negative oracle reads (fishball-test-helpers/wait). */
export const turns = () => settle()

/**
 * A live manager agent with only the surface the cards use (the lead, 2026-11-30): id, steer(message)
 * parks the message in inbox.nextStep (a busy turn), session.snapshotEvents() (`admittedEvents()`:
 * none here), inbox.remove, status, whenIdle, and ctx.on(name, fn), whose listeners a case fires with
 * `emit` (DSH's own events, here driven by the case). Subclasses override what DSH admits.
 */
export class FakeManager {
  id = FIXTURE.managerSession
  status = AGENT.status.running
  #listeners = new Map()
  inbox = { nextStep: [], nextTurn: [], remove: (id) => { this.inbox.nextStep = this.inbox.nextStep.filter((m) => m.id !== id) } }
  session = { id: FIXTURE.managerSession, snapshotEvents: () => this.admittedEvents() }
  ctx = { on: (name, fn) => { if (!this.#listeners.has(name)) this.#listeners.set(name, new Set()); this.#listeners.get(name).add(fn); return () => this.#listeners.get(name)?.delete(fn) } }
  admittedEvents() { return [] }
  steer(message) { this.inbox.nextStep.push(message) }
  async whenIdle() {}
  emit(name, ...args) { for (const fn of [...(this.#listeners.get(name) ?? [])]) fn(...args) }
  /** DSH discards `message` from the queue (never admitted): the cards give its answers back. */
  async discard(message) {
    this.inbox.nextStep = this.inbox.nextStep.filter((m) => m.id !== message.id)
    await this.dismiss(message)
    this.emit(AGENT.event.discarded, { agent: this, message: { id: message.id } })
  }
}

/**
 * The idle manager stand-in whose replies DSH can admit: `admit(message)` appends a user/message event with
 * its id and fires it to the store's session watchers (`watch`).
 */
export class AdmittingManager extends FakeManager {
  status = AGENT.status.idle
  #events = []
  #watchers = new Set()
  admittedEvents() { return this.#events }
  watch(fn) { this.#watchers.add(fn); return () => this.#watchers.delete(fn) }
  async admit(message) {
    const event = { type: AGENT.event.admitted, data: { ...message, role: AGENT.userRole } }
    this.#events.push(event)
    this.inbox.nextStep = this.inbox.nextStep.filter((m) => m.id !== message.id)
    for (const fn of this.#watchers) fn(this.session, event)
    await this.deliver(message, event.data)
    await turns()
  }
}

/** Finish a partial deck explicitly when a case needs to inspect its delivery. */
export async function sendAnswers(w, agent, cards, { admit = true, attachments } = {}) {
  const body = w.submission(cards, attachments)
  const result = await w.questions.answer(body)
  assert.equal(typeof result.closed, 'boolean', 'harness: the send was refused: ' + json(result))
  assert.deepEqual(result, { ...accepted, closed: result.closed })
  if (!result.closed) {
    const { sessionId, deckId } = body
    assert.deepEqual(await w.questions.closeDeck({ sessionId, deckId }), { ok: true, closed: true })
  }
  const message = w.take()
  if (admit) await agent.admit(message)
  return message
}

/**
 * The world of one case: the question cards over a real table, owned by `FIXTURE.managerSession`;
 * `agent` (optional) is the live manager the store resolves for answers, and its `watch` (when it has
 * one) the store's `watchSession(fn)`, through which DSH's session events (an admitted reply) reach it.
 * `t.after` closes it and removes its root. `restart()` closes the store and opens a new one over
 * the same table. `cards` (optional) adds or replaces createQuestionCards options (e.g. `waiting`,
 * `managerSessionId`, `ownsSession` for the composer rows' projected cards and a replaced manager).
 * `wrapTable(table)` (optional) answers the table the store is given (a case's fault-injecting stand-in over the real one).
 */
export async function worldFor(t, { agent, cards = {}, wrapTable = (table) => table } = {}) {
  const dirs = new TempDirsHelper()
  const root = dirs.make(FIXTURE.tempPrefix)
  const mod = await subject()
  let closers = []
  const closeAll = async () => { while (closers.length > 0) await closers.pop()() }
  t.after(async () => { await closeAll(); dirs.removeAll() })
  const world = { root, mod, imageDir: path.join(root, FIXTURE.dirs.images) }
  async function open() {
    const p = await dshPartsOnce()
    const ctx = new p[DSH.cordis].Context()
    closers = [() => ctx.fiber.dispose()]
    await ctx.plugin(p[DSH.storage].default).await()
    await ctx.plugin(p[DSH.storageJson], { root: path.join(root, FIXTURE.dirs.domain) }).await()
    await ctx.plugin(p[DSH.storageDomain], { backend: DSH.jsonBackend, routes: {} }).await()
    const opened = await mod.questions.openQuestionCards(ctx, await importDsh(DSH.storageDomain))
    closers.push(() => opened.close())
    const ports = await queuePorts({ ctx, storage: await importDsh(DSH.storageDomain), delaySeconds: () => 0 })
    closers.push(ports.close)
    const { queue } = ports
    const managerSessionId = cards.managerSessionId ?? (() => FIXTURE.managerSession)
    const questions = mod.questions.createQuestionCards({
      queue, managerSessionId,
      // Core's copies of card images; not created beforehand (production's <home>/fishball/question-images may not exist yet).
      imageDirectory: world.imageDir,
      table: wrapTable(opened.table), ownsSession: (id) => id === FIXTURE.managerSession, resolveAgent: async (id) => (id === FIXTURE.managerSession ? agent : undefined),
      flush: async () => true, watchSession: (fn) => agent?.watch?.(fn) ?? (() => {}), logger: ctx.logger(FIXTURE.loggerName),
      ...cards,
    })
    closers.push(() => questions.close())
    // Drive only the host boundary manually. Use the durable queue, renderer and admission proof.
    const views = new Map(questions.wakeSources.map((view) => [view.origin, view]))
    for (const view of views.values()) queue.registerSource(view)
    const { outcome } = mod.store.WAKE_STORE
    if (agent) {
      agent.dismiss = (message) => queue.settle(message.id, outcome.dismissed)
      agent.deliver = (message, recorded) => {
        const { verified, unverified } = mod.message.verifyAdmission(message, recorded)
        return queue.settle(message.id, outcome.admitted, [...verified, ...unverified], unverified)
      }
    }
    const frame = () => ({ managerSessionId: managerSessionId(), ...questions.deck(), cards: questions.list() })
    const make = (cards, attachments) => submission(frame(), cards, attachments)
    Object.assign(world, {
      ctx, questions, queue, frame, submission: make,
      submit: (cards, attachments) => questions.answer(make(cards, attachments)),
      take() {
        const handoff = queue.take()
        assert.ok(handoff, 'harness: no released wake')
        const message = mod.message.buildWakeMessage(handoff.messageId, handoff.members, (record) => views.get(record.origin).present?.(record))
        agent.steer(message)
        return message
      },
    })
  }
  await open()
  Object.assign(world, {
    async restart(nextAgent = agent) { await closeAll(); agent = nextAgent; await open() },
    /** Fishball's own ask_user call with the whole input (context, images…); resolves its result or rejects. */
    file: (input) => world.questions.toolFor(FIXTURE.managerSession).execute(structuredClone(input)),
    /** Fishball's own ask_user call; answers its cardId. */
    async ask(...qs) {
      const result = await world.questions.toolFor(FIXTURE.managerSession).execute({ questions: structuredClone(qs) })
      assert.equal(typeof result?.cardId, 'string', 'ask_user filed no card: ' + json(result))
      return result.cardId
    },
    withdraw: (cardId, questionIds) => world.questions.withdrawToolFor(FIXTURE.managerSession)
      .execute(questionIds === undefined ? { cardId } : { cardId, questionIds }),
  })
  return world
}

// ------------------------------------------------------------------------------------ the routes

/**
 * `registerAskRoutes` over a fake Fetch registry: `routes` by path, and how many of their
 * disposers ran. `service` is the question cards or a recording stand-in.
 */
export async function routesFor(service, managerSessionId = () => FIXTURE.managerSession) {
  const { routes: mod } = await subject()
  const routes = new Map()
  let disposed = 0
  const ctx = { connection: { fetch: { register(route) { routes.set(route.path, route); return () => { disposed += 1 } } } } }
  const dispose = mod.registerAskRoutes(ctx, { service, managerSessionId })
  return { routes, dispose, disposed: () => disposed }
}

/** A `Request` for one route. */
export function request(route, method, body) {
  const init = { method }
  if (body !== undefined) Object.assign(init, { body: typeof body === 'string' ? body : json(body), headers: { [ROUTE.contentType]: FIXTURE.jsonType } })
  return new Request(FIXTURE.origin + route, init)
}

/**
 * The JSON frames of an in-process SSE Response (parsed as fishball-test-helpers/sse-wire does;
 * its JsonSseProbe needs a URL, these routes are fetched in process). `next()` waits for one frame.
 */
export function frames(response) {
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const queue = []
  async function next(timeoutMs = WAIT.frameMs) {
    const deadline = Date.now() + timeoutMs
    while (queue.length === 0) {
      const left = deadline - Date.now()
      if (left <= 0) throw new Error('timed out waiting for an SSE frame') // harness wait, not an oracle
      const chunk = await Promise.race([reader.read(), new Promise((resolve) => setTimeout(resolve, left, { timeout: true }))])
      if (chunk.timeout) continue
      if (chunk.done) throw new Error('the SSE stream ended')
      const { data, rest } = sseEvents(buffer + decoder.decode(chunk.value, { stream: true }))
      buffer = rest
      queue.push(...data.filter((text) => text !== '').map((text) => JSON.parse(text)))
    }
    return queue.shift()
  }
  return { next, cancel: () => reader.cancel().catch(() => {}) }
}
