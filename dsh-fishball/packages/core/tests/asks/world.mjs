/**
 * One in-process store world for the asks area (the user, 2026-11-30: only Fishball's own question
 * cards are cards; the target permission card store is removed). From the current DSH's real parts:
 * cordis, the storage hub, dsh-storage-json and dsh-storage-domain (the question cards' table). The
 * only fakes are the agent resolver (none: an answer that needs Fishball's live agent is refused,
 * which the system rows in ../manager/question-cards.mjs cover with a real agent) and the Fetch
 * registry the routes register on. Everything observed is public: the store's list / onChange /
 * toolFor / withdrawToolFor, the routes' Responses and the notices' recorded target calls.
 */
import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { importDsh } from 'fishball-test-helpers/dsh'
import { dshParts } from '../support/events-dsh.mjs'
import { DSH, FIXTURE, ROUTE, SUBJECT, WAIT } from './constants.mjs'

const json = (value) => JSON.stringify(value)

/** The current DSH's storage parts, imported once per process. */
let parts
const dshPartsOnce = () => (parts ??= dshParts([DSH.cordis, DSH.storage, DSH.storageDomain, DSH.storageJson]))

let modules
/** The asks modules bound to the current DSH (their public exports only). */
export const subject = async () => (modules ??= {
  questions: await importBound(SUBJECT.questions),
  notices: await importBound(SUBJECT.notices),
  routes: await importBound(SUBJECT.routes),
  constants: await importBound(SUBJECT.constants),
})

/** A few event-loop turns: lets a settled promise's tail run before a negative oracle reads. */
export async function turns() {
  for (let i = 0; i < WAIT.immediateTurns; i += 1) await new Promise((resolve) => setImmediate(resolve))
}

/**
 * The world of one case: the question cards over a real table, owned by `FIXTURE.managerSession`;
 * `agent` (optional) is the live manager the store resolves for answers; `watch` (optional) is the store's
 * `watchSession(fn)`, through which a case reports DSH's session events (an admitted reply).
 * `t.after` closes it and removes its root. `restart()` closes the store and opens a new one over
 * the same table.
 */
export async function worldFor(t, { agent, watch } = {}) {
  const root = await mkdtemp(path.join(await realpath(os.tmpdir()), FIXTURE.tempPrefix))
  const mod = await subject()
  let closers = []
  const closeAll = async () => { while (closers.length > 0) await closers.pop()() }
  t.after(async () => {
    await closeAll()
    assert.ok(root.startsWith(await realpath(os.tmpdir())) && path.basename(root).startsWith(FIXTURE.tempPrefix), 'refusing to remove ' + root)
    await rm(root, { recursive: true, force: true })
  })
  const world = { root, mod }
  async function open() {
    const p = await dshPartsOnce()
    const ctx = new p[DSH.cordis].Context()
    closers = [() => ctx.fiber.dispose()]
    await ctx.plugin(p[DSH.storage].default).await()
    await ctx.plugin(p[DSH.storageJson], { root: path.join(root, FIXTURE.dirs.domain) }).await()
    await ctx.plugin(p[DSH.storageDomain], { backend: DSH.jsonBackend, routes: {} }).await()
    const opened = await mod.questions.openQuestionCards(ctx, await importDsh(DSH.storageDomain))
    closers.push(() => opened.close())
    const questions = mod.questions.createQuestionCards({
      // `agent`: a live manager stand-in (NOTICE-ST-05); without it an answer that needs Fishball's agent is refused.
      table: opened.table, ownsSession: (id) => id === FIXTURE.managerSession, resolveAgent: async (id) => (id === FIXTURE.managerSession ? agent : undefined),
      // `watch`: the case's own stand-in for DSH's session events (H3: an admitted reply), else none.
      flush: async () => true, watchSession: watch ?? (() => () => {}), logger: ctx.logger(FIXTURE.loggerName),
    })
    closers.push(() => questions.close())
    Object.assign(world, { ctx, questions })
  }
  await open()
  Object.assign(world, {
    async restart() { await closeAll(); await open() },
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

/** Reads SSE frames (`data: <json>\n\n`) from a Response body; `next()` waits for one frame. */
export function frames(response) {
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  async function next(timeoutMs = WAIT.frameMs) {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const end = buffer.indexOf(ROUTE.frameEnd)
      if (end >= 0) {
        const frame = buffer.slice(0, end)
        buffer = buffer.slice(end + ROUTE.frameEnd.length)
        const data = frame.split(ROUTE.lineEnd).filter((l) => l.startsWith(ROUTE.framePrefix)).map((l) => l.slice(ROUTE.framePrefix.length)).join(ROUTE.lineEnd)
        if (data !== '') return JSON.parse(data)
        continue
      }
      const left = deadline - Date.now()
      if (left <= 0) throw new Error('timed out waiting for an SSE frame') // harness wait, not an oracle
      const chunk = await Promise.race([reader.read(), new Promise((resolve) => setTimeout(resolve, left, { timeout: true }))])
      if (chunk.timeout) continue
      if (chunk.done) throw new Error('the SSE stream ended')
      buffer += decoder.decode(chunk.value, { stream: true })
    }
  }
  return { next, cancel: () => reader.cancel().catch(() => {}) }
}
