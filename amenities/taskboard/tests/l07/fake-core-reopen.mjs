/**
 * L07 fake core row: the C07 fake core (../c07/fake-core-cards.mjs: the system rows' fake core plus the S04
 * stand-in taskSessions, taskPort and taskCards) whose published fishballInstance additionally offers
 * `taskSessions.reopen({taskId, sessionId, generation})` per the merged core contract, and lets a case remove that capability
 * at run time. The stand-in records each call by value with the board's port binding/standing at the call and
 * answers by the case's switch: {ok:true, taskId, sessionId, generation: generation + 1}, a refusal {ok:false, code, taskId, sessionId}, a
 * rejection or a synchronous throw, optionally held until ./ext.mjs releases it. Boundary double and harness only;
 * nothing of the board is restated.
 */
import * as c07 from '../c07/fake-core-cards.mjs'
import { s04State } from '../s04/fake-core-sessions.mjs'
import { state as coreState } from '../system/fake-core.mjs'
import { FAKE_CORE } from '../system/constants.mjs'
import { L07 } from './names.mjs'

export const name = c07.name
const clone = (value) => (value === undefined || value === null ? null : JSON.parse(JSON.stringify(value)))
const failure = (code) => Object.assign(new Error(L07.thrown), code === undefined ? {} : { code })

/** The shared L07 state on the fake core's global state (./ext.mjs reads the same object). */
export const l07State = () => (coreState[L07.stateKey] ??= {
  member: L07.memberKind.present, answer: { kind: L07.answer.ok }, calls: [], holds: [],
})

function answerOf(spec, request, call) {
  if (spec.kind === L07.answer.reject) throw failure(spec.code)
  if (spec.kind === L07.answer.throw) throw failure(spec.code)
  const code = spec.code ?? L07.coreCode.failed
  const answer = spec.kind === L07.answer.refuse
    ? { ok: false, code, taskId: request?.taskId, sessionId: request?.sessionId }
    : { ok: true, taskId: request?.taskId, sessionId: request?.sessionId, generation: Number.isSafeInteger(request?.generation) ? request.generation + 1 : null }
  call.answer = clone(answer)
  call.bridgeAtAnswer = coreState.bridgeCalls.length
  return answer
}

function reopen(request) {
  const s = l07State()
  const port = s04State().port
  const call = {
    request: clone(request), argCount: arguments.length, at: Date.now(), bridgeAtCall: coreState.bridgeCalls.length,
    bound: port?.taskSessionIdFor?.(request?.taskId) ?? null, standing: clone(port?.taskStanding?.(request?.taskId)),
    settled: false, answer: null, bridgeAtAnswer: null,
  }
  s.calls.push(call)
  const spec = { ...s.answer }
  if (spec.kind === L07.answer.throw) { call.settled = true; throw failure(spec.code) }
  const held = spec.hold ? new Promise((resolve) => s.holds.push(resolve)) : Promise.resolve()
  return held.then(() => answerOf(spec, request, call)).finally(() => { call.settled = true })
}

export function apply(ctx) {
  l07State()
  // Only the provide of fishballInstance changes: the outermost proxy sees the value already wrapped by C07/S04
  // (dynamic taskCards, static taskSessions). Keep every descriptor (the taskCards getter stays live) and replace
  // only the taskSessions property with a dynamic view so a case can remove the reopen capability at run time.
  const view = new Proxy(ctx, {
    get(target, key) {
      if (key !== 'provide') return Reflect.get(target, key)
      return (service, value, ...rest) => {
        let provided = value
        if (service === FAKE_CORE.service && value?.taskSessions !== undefined) {
          const baseSessions = value.taskSessions
          const present = Object.freeze({ ...baseSessions, reopen })
          const shaped = () => {
            switch (l07State().member) {
              case L07.memberKind.absent: return undefined
              case L07.memberKind.noMethod: return Object.freeze({ ...baseSessions })
              case L07.memberKind.notFunction: return Object.freeze({ ...baseSessions, reopen: L07.method })
              default: return present
            }
          }
          const next = { ...value }
          Object.defineProperty(next, L07.member, { enumerable: true, configurable: true, get: shaped })
          if (value.taskPort?.register) {
            // S04's own taskPort register records the port for its stand-in create; the base fake core's task lane
            // reads coreState.taskPort, so keep both views of the one registered port in step.
            const register = value.taskPort.register.bind(value.taskPort)
            Object.defineProperty(next, 'taskPort', {
              enumerable: true, configurable: true,
              value: Object.freeze({
                ...value.taskPort,
                register(port) {
                  const release = register(port)
                  const previous = coreState.taskPort
                  coreState.taskPort = port
                  return () => {
                    try { release?.() } finally { if (coreState.taskPort === port) coreState.taskPort = previous ?? null }
                  }
                },
              }),
            })
          }
          provided = Object.freeze(next)
        }
        return target.provide(service, provided, ...rest)
      }
    },
  })
  return c07.apply(view)
}