/**
 * S04a taskboard world, service level: the board's REAL store (src/store.js openStore: strict reader and one atomic
 * write per commit) and REAL service (src/service.js createService) over an in-memory storage domain that survives a
 * cold start. Only core's fishballInstance.taskSessions is a scripted test double at the package boundary: it answers
 * reserve deterministically and runs a case's plan for ensure (bind through the board's own taskPort, or reject,
 * wait), simulating core's calls into the board port without restating core's evidence rules. No production source is
 * read beyond the package's public store/service exports the existing v4 service rows use.
 */
import { until } from 'fishball-test-helpers/wait'
import { openStore, emptyDoc } from '../../src/store.js'
import { createService } from '../../src/service.js'
import { TASK_OWNER_LINE } from '../work-brief.mjs'
import { archiveStandIn } from '../l03/archive-standin.mjs'

export const S04A = Object.freeze({
  briefPrefix: 'fb_brief_',
  state: Object.freeze({ reserved: 'reserved', bound: 'bound', queued: 'queued', admitted: 'admitted' }),
  project: 'p_default',
})
const CAPS = Object.freeze({ openTasks: 500, closedTasks: 500, watchHooks: 500 })
const clone = (value) => JSON.parse(JSON.stringify(value))
export const json = (value) => JSON.stringify(value)

/** One in-memory storage domain shared by a board and its cold starts. */
export function memoryDomain(initial = emptyDoc()) {
  let value = initial
  const domain = { global: { get: () => value, set: async (next) => { value = next } }, close: () => {} }
  return { domain, doc: () => value }
}

/** The deterministic Session id a core reserve(requestId, position) answers (test data; deterministic across processes). */
export function reservedSessionId(requestId, position) {
  const hex = Array.from(String(requestId)).map((c) => c.codePointAt(0).toString(16)).join('')
  return 'session-fbtest-s04a-' + hex + '-' + position
}

/**
 * Core's taskSessions boundary double. `plan(request)` returns what this ensure attempt does:
 *   wait?: Promise            awaited before anything (a held / interrupted attempt)
 *   reject?: {code, afterBind?} reject (optionally after binding the card through the board port)
 *   cutAfterBind?: boolean    bind the card, then never answer (the host stopped there)
 *   bind?: boolean            call the board port's bindTaskSession first (default true)
 *   admitted?: boolean        answer {admitted:true, state:'admitted'} instead of queued
 *   briefAdmitted?: boolean   call the board port's briefAdmitted once bound (as core does when it observes the brief)
 * Every call is recorded with its request by value, its bound answer and briefAdmitted answer.
 */
export function fakeCore() {
  const state = { port: undefined, plan: () => ({}), reserveCalls: [], ensureCalls: [], binds: [] }
  const archive = archiveStandIn()
  state.archive = archive
  const taskSessions = Object.freeze({
    ...archive.taskSessions,
    reserve(request) {
      const call = { request: clone(request), argCount: arguments.length }
      state.reserveCalls.push(call)
      return { sessionId: reservedSessionId(request.requestId, request.position) }
    },
    async ensure(request) {
      const call = { request: clone(request), argCount: arguments.length, at: Date.now(), bound: null, briefAdmitted: null, outcome: null }
      state.ensureCalls.push(call)
      const spec = state.plan(request) ?? {}
      try {
        if (spec.wait) await spec.wait
        if (spec.reject && !spec.reject.afterBind) throw Object.assign(new Error('fbtest s04a ensure rejected'), { code: spec.reject.code })
        if (spec.bind !== false) {
          if (!state.port) throw Object.assign(new Error('fbtest s04a: no board port'), { code: 'task-session-unavailable' })
          const bound = await state.port.bindTaskSession({ taskId: request.taskId, taskSessionId: request.sessionId })
          call.bound = clone(bound)
          state.binds.push({ taskId: request.taskId, taskSessionId: request.sessionId, answer: clone(bound) })
          if (bound?.ok !== true) throw Object.assign(new Error('fbtest s04a bind refused'), { code: bound?.code })
          if (spec.cutAfterBind) await new Promise(() => {})
          if (spec.reject?.afterBind) throw Object.assign(new Error('fbtest s04a ensure rejected'), { code: spec.reject.code })
          if (spec.briefAdmitted) {
            call.briefAdmitted = clone(await state.port.briefAdmitted({
              taskId: request.taskId, sessionId: request.sessionId, messageId: S04A.briefPrefix + request.taskId,
            }))
          }
        }
        const admitted = spec.admitted === true
        const value = { sessionId: request.sessionId, admitted, state: admitted ? 'admitted' : 'queued' }
        call.outcome = { status: 'fulfilled', value }
        return value
      } catch (error) {
        call.outcome = { status: 'rejected', code: error?.code ?? null, message: String(error?.message ?? error) }
        throw error
      }
    },
  })
  const instance = Object.freeze({ taskSessions })
  return {
    state, instance,
    setPlan(fn) { state.plan = fn; return true },
    get reserveCalls() { return state.reserveCalls },
    get ensureCalls() { return state.ensureCalls },
    get binds() { return state.binds },
    ensureCallsFor(taskId) { return state.ensureCalls.filter((call) => call.request.taskId === taskId) },
  }
}

const idleSessions = Object.freeze({
  targets: () => [], listed: () => [], refresh: async () => true,
  stateOf: () => 'idle', memberTitle: () => 'fbtest worker', complete: () => true,
})
const scheduler = Object.freeze({ evaluate: async () => {}, dispose: () => {} })

/** Open the real board service over `domain` with `core` as the current core instance; `clock.at` is the injected time. */
export async function openBoard(t, domain, core, clock = { at: 1_000 }, { taskSessions = false } = {}) {
  const ctx = { storage: { domain: { open: async () => domain.domain } } }
  const store = await openStore(ctx, { defineDomain: (spec) => spec, limits: () => CAPS })
  const service = createService({
    store, sessions: idleSessions, stateOf: () => 'idle', scheduler,
    instance: () => core.instance, model: { has: async () => false }, now: () => clock.at, limits: () => CAPS,
    cards: () => undefined, taskSessions: () => taskSessions,
  })
  core.state.port = service.taskPort
  t.after(() => { try { store.close() } catch { /* memory store */ } })
  return { store, service, core, clock, doc: () => store.read() }
}

/** One batch item with its own markers in title, goal, criteria and background. */
export function item(label, extra = {}) {
  const mark = 'fbtest-s04a ' + label
  return { mark, task: { title: mark + ' title', status: 'in_progress', goal: 'goal ' + mark, criteria: 'criteria ' + mark, background: 'background ' + mark, ...extra } }
}

/** The brief the board builds from a stored card (`card` read from the board document). */
export function expectedBrief(card) {
  const text = (value) => ({ type: 'text', text: value })
  const head = 'Fishball task ' + card.id + ': ' + card.title + '\n\nGoal:\n' + card.goal + '\n\nAcceptance criteria:\n' + card.criteria + '\n\nBackground:\n' + card.background
  return card.ownerWords?.length ? [text(head), text(TASK_OWNER_LINE), ...card.ownerWords] : [text(head)]
}

/**
 * A batch add (started by `add`) cut by a stop: waits until its journal items reach `states`, never for its answer.
 * Answers the cards as the call would have named them once every item is handed off.
 */
export async function cutBatch(doc, requestId, add, states) {
  add().catch(() => {})
  const reached = () => json(handoffOf(doc(), requestId)?.items.map((entry) => entry.state)) === json(states)
  if (!await until(reached, 5_000, 10)) throw new Error('fbtest s04a: the batch never reached ' + json(states) + ': ' + json(handoffOf(doc(), requestId)))
  const record = handoffOf(doc(), requestId)
  return { ok: true, created: record.created.map((card, i) => ({ ...clone(card), handoff: { ok: true, taskSessionId: record.items[i].sessionId } })) }
}

/** The handoff record of `requestId` in a stored board document. */
export const handoffOf = (doc, requestId) => (doc.handoffs ?? []).find((record) => record.requestId === requestId)
