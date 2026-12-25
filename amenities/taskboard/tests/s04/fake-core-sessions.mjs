/**
 * S04 fake core row: the system rows' fake core (../system/fake-core.mjs), unchanged, whose published fishballInstance
 * additionally offers `taskSessions` (core contracts FishballInstance.taskSessions.create({taskId, brief})), so the board
 * hands each created card off as it does with the real core. Which member is offered is a boot switch
 * (S04_CORE.env: create, a member without create, create not a function, or also reserve/ensure, which the board journals).
 * The stand-in create records each request by value and answers by the case's script, keyed by a marker found in the request's brief: resolve {sessionId, handle},
 * reject (with or without a code), throw synchronously, reject with a non-Error value, and optionally hold first until
 * ./ext.mjs releases it. It never starts a model turn. Test data and harness switches only.
 *
 * Like the real core, it also offers taskPort.register (the board registers its port there) and, for an answer that
 * resolves, binds the card first through that port: bindTaskSession({taskId, taskSessionId}); a refusal {ok: false, code}
 * rejects the create with that code, as core does. Each bind's answer is recorded on the call.
 * L00: taskSessions also exposes withdrawInput(taskId) and restoreInput(taskId, restore), recording each call (taskId,
 * restore flag, argument count, bridge call count, the bound Session and standing at the call) for close-ordering
 * rows; both answer a number (0) and change no other state.
 */
import { createHash } from 'node:crypto'
import * as base from '../system/fake-core.mjs'
import { FAKE_CORE } from '../system/constants.mjs'

export const S04_CORE = Object.freeze({
  env: 'FBTEST_S04_TASK_SESSIONS',
  member: Object.freeze({ create: 'create', noCreate: 'no-create', notFunction: 'not-function', journal: 'journal' }),
  answer: Object.freeze({ ok: 'ok', reject: 'reject', throw: 'throw', rejectValue: 'reject-value' }),
  sessionPrefix: 'session-fbtest-s04-', rejected: 'fbtest s04 create refused', rejectedValue: 'fbtest s04 plain rejection',
})

export const name = base.name

/** The shared S04 state (on the fake core's global state, so ./ext.mjs reads the same object). */
export const s04State = () => (base.state.s04 ??= { calls: [], script: [], holds: [], sessions: 0, port: null, inputCalls: [], archivedSessions: new Set() })

async function answer(spec, call, request) {
  const s = s04State()
  if (spec.kind === S04_CORE.answer.reject) throw Object.assign(new Error(S04_CORE.rejected), Object.hasOwn(spec, 'code') ? { code: spec.code } : {})
  if (spec.kind === S04_CORE.answer.rejectValue) throw S04_CORE.rejectedValue
  call.sessionId = S04_CORE.sessionPrefix + ++s.sessions
  if (s.port?.bindTaskSession) {
    const bound = await s.port.bindTaskSession({ taskId: request.taskId, taskSessionId: call.sessionId })
    call.bind = bound === undefined ? null : JSON.parse(JSON.stringify(bound))
    if (bound?.ok !== true) throw Object.assign(new Error(S04_CORE.rejected), { code: bound?.code })
  }
  return { sessionId: call.sessionId, handle: Object.freeze({ dispose() {} }) }
}

/** The stand-in create: records, then answers by the first script entry whose marker the brief carries (default ok). */
function create(request) {
  const s = s04State()
  const call = { request: request === undefined ? null : JSON.parse(JSON.stringify(request)), argCount: arguments.length, at: Date.now(), settled: false, sessionId: null }
  s.calls.push(call)
  const text = JSON.stringify(request?.brief ?? null)
  const spec = s.script.find(([marker]) => text.includes(marker))?.[1] ?? { kind: S04_CORE.answer.ok }
  call.marker = s.script.find(([marker]) => text.includes(marker))?.[0] ?? null
  if (spec.kind === S04_CORE.answer.throw) { call.settled = true; throw Object.assign(new Error(S04_CORE.rejected), Object.hasOwn(spec, 'code') ? { code: spec.code } : {}) }
  const held = spec.hold ? new Promise((resolve) => s.holds.push({ marker: call.marker, resolve })) : Promise.resolve()
  return held.then(() => answer(spec, call, request)).finally(() => { call.settled = true })
}

/** The journaled handoff (S04a): the Session id follows from the request identity alone; ensure binds the card and admits. */
const reserve = ({ requestId, position }) => ({ sessionId: S04_CORE.sessionPrefix + createHash('sha256').update(requestId + ':' + position).digest('hex').slice(0, 32) })
async function ensure({ taskId, sessionId }) {
  await s04State().port.bindTaskSession({ taskId, taskSessionId: sessionId })
  return { sessionId, admitted: true, state: 'admitted' }
}

const clone = (value) => (value === undefined || value === null ? null : JSON.parse(JSON.stringify(value)))
function recordInput(op, taskId, argCount, extra) {
  const s = s04State()
  const port = s.port
  const call = {
    op, taskId, argCount, ...extra, at: Date.now(), bridgeAtCall: base.state.bridgeCalls.length,
    bound: port?.taskSessionIdFor?.(taskId) ?? null, standing: clone(port?.taskStanding?.(taskId)),
  }
  s.inputCalls.push(call)
  return call
}
function withdrawInput(taskId) { recordInput('withdrawInput', taskId, arguments.length, {}); return 0 }
function restoreInput(taskId, restore) { recordInput('restoreInput', taskId, arguments.length, { restore }); return 0 }
/** L03: the board's whole-task approval archives the committed task Session; the stand-in records it and answers ok. */
function archive(request) {
  const sessionId = request?.sessionId
  const taskId = request?.taskId
  if (typeof sessionId === 'string') s04State().archivedSessions.add(sessionId)
  return { ok: true, taskId, sessionId, archived: true }
}

export function apply(ctx) {
  const s = s04State()
  const taskPort = Object.freeze({
    register(port) {
      s.port = port
      return () => { if (s.port === port) s.port = null }
    },
  })
  const kind = process.env[S04_CORE.env] ?? S04_CORE.member.create
  const taskSessions = Object.freeze({
    ...(kind === S04_CORE.member.noCreate ? {} : { create: kind === S04_CORE.member.notFunction ? S04_CORE.member.create : create }),
    ...(kind === S04_CORE.member.journal ? { reserve, ensure } : {}),
    withdrawInput, restoreInput, archive,
  })
  // Only the provide of fishballInstance changes; every other member of the row context is the real one.
  const view = new Proxy(ctx, {
    get(target, key) {
      if (key !== 'provide') return Reflect.get(target, key)
      return (service, value, ...rest) => target.provide(service, service === FAKE_CORE.service ? Object.freeze({ ...value, taskSessions, taskPort }) : value, ...rest)
    },
  })
  return base.apply(view)
}