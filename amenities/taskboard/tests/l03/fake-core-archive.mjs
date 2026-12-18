/**
 * L03 fake core row: the C07 fake core (../c07/fake-core-cards.mjs: the system rows' fake core plus the S04
 * stand-in taskSessions.create, taskPort and taskCards) whose fishballInstance.taskSessions additionally offers
 * `archive({taskId, sessionId})` per the lead's planned core contract. The stand-in records each call by value with
 * the fake bridge's call count and what the board's port says of the task then, and answers by the case's switch:
 * {ok:true, taskId, sessionId, archived:true}, a refusal {ok:false, code, taskId, sessionId}, a rejection or a
 * synchronous throw, optionally held until ./ext.mjs releases it. Boundary double and harness only; nothing of the
 * board is restated.
 */
import * as c07 from '../c07/fake-core-cards.mjs'
import * as s04 from '../s04/fake-core-sessions.mjs'
import { state as coreState } from '../system/fake-core.mjs'
import { FAKE_CORE } from '../system/constants.mjs'
import { L03_BOARD as L } from './names.mjs'

export const name = c07.name
const clone = (value) => (value === undefined || value === null ? null : JSON.parse(JSON.stringify(value)))
const failure = (code) => Object.assign(new Error(L.thrown), code === undefined ? {} : { code })

/** The shared L03 state on the fake core's global state (./ext.mjs reads the same object). */
export const l03State = () => (coreState[L.stateKey] ??= { answer: { kind: L.answer.ok }, calls: [], holds: [] })

function answerOf(spec, request, call) {
  if (spec.kind === L.answer.reject) throw failure(spec.code)
  if (spec.kind === L.answer.throw) throw failure(spec.code)
  const answer = spec.kind === L.answer.refuse
    ? { ok: false, code: spec.code, taskId: request.taskId, sessionId: request.sessionId }
    : { ok: true, taskId: request.taskId, sessionId: request.sessionId, archived: true }
  call.answer = clone(answer)
  call.bridgeAtAnswer = coreState.bridgeCalls.length
  return answer
}

function archive(request) {
  const s = l03State()
  const port = s04.s04State().port
  const call = {
    request: clone(request), argCount: arguments.length, at: Date.now(), bridgeAtCall: coreState.bridgeCalls.length,
    bound: port?.taskSessionIdFor?.(request?.taskId) ?? null, standing: clone(port?.taskStanding?.(request?.taskId)),
    settled: false, answer: null, bridgeAtAnswer: null,
  }
  s.calls.push(call)
  const spec = { ...s.answer }
  if (spec.kind === L.answer.throw) { call.settled = true; throw failure(spec.code) }
  const held = spec.hold ? new Promise((resolve) => s.holds.push(resolve)) : Promise.resolve()
  return held.then(() => answerOf(spec, request, call)).finally(() => { call.settled = true })
}

export function apply(ctx) {
  l03State()
  // Only the provide of fishballInstance changes: the outermost proxy sees the value already wrapped by C07/S04
  // (taskCards, taskSessions, taskPort) and adds archive to that taskSessions object.
  const view = new Proxy(ctx, {
    get(target, key) {
      if (key !== 'provide') return Reflect.get(target, key)
      return (service, value, ...rest) => {
        let provided = value
        if (service === FAKE_CORE.service && value?.taskSessions !== undefined) {
          const taskSessions = Object.freeze({ ...value.taskSessions, archive })
          provided = Object.freeze({ ...value, taskSessions })
        }
        return target.provide(service, provided, ...rest)
      }
    },
  })
  return c07.apply(view)
}
