/**
 * C07 fake core row: the S04 fake core (../s04/fake-core-sessions.mjs: the system rows' fake core plus taskSessions and
 * taskPort, binding each created card through the board's port), whose published fishballInstance additionally offers
 * `taskCards` (core contracts FishballInstance.taskCards.withdrawTask(taskId)). The member is read on each access, so a
 * case switches it at run time (./ext.mjs c07Set): present, absent, without withdrawTask, or not a function.
 *
 * The stand-in withdrawTask records each call by value at the moment it is called: the arguments, the fake bridge's
 * call count (so a case orders it against session_stop), and what the board's port says of the task then
 * (taskSessionIdFor, taskStanding). It answers by the case's switch: ok (a one-card report), a refusal {ok: false,
 * code}, a rejection, a synchronous throw or an undefined value, optionally held until ./ext.mjs releases it; when it
 * answers it records the answer and the bridge count again. Test data and harness switches only; nothing of the board.
 */
import * as s04 from '../s04/fake-core-sessions.mjs'
import { state as coreState } from '../system/fake-core.mjs'
import { FAKE_CORE } from '../system/constants.mjs'
import { C07_BOARD as C } from './names.mjs'

export const name = s04.name
const clone = (value) => (value === undefined || value === null ? null : JSON.parse(JSON.stringify(value)))

/** The shared C07 state on the fake core's global state (./ext.mjs reads the same object). */
export const c07State = () => (coreState[C.stateKey] ??= { member: C.memberKind.present, answer: { kind: C.answer.ok }, calls: [], holds: [] })
const failure = (code) => Object.assign(new Error(C.thrown), code === undefined ? {} : { code })

function answerOf(spec, taskId, call) {
  if (spec.kind === C.answer.reject) throw failure(spec.code)
  const answer = spec.kind === C.answer.ok
    ? { ok: true, taskId, cards: [{ ok: true, cardId: C.cardId(taskId), withdrawn: [C.questionId], answered: [], skipped: [], unknown: [] }] }
    : spec.kind === C.answer.refuse ? { ok: false, ...(spec.code === undefined ? {} : { code: spec.code }) } : undefined
  call.answer = clone(answer)
  call.bridgeAtAnswer = coreState.bridgeCalls.length
  return answer
}

function withdrawTask(taskId) {
  const s = c07State()
  const port = s04.s04State().port
  const call = {
    taskId, argCount: arguments.length, at: Date.now(), bridgeAtCall: coreState.bridgeCalls.length,
    bound: port?.taskSessionIdFor?.(taskId) ?? null, standing: clone(port?.taskStanding?.(taskId)), settled: false, answer: null, bridgeAtAnswer: null,
  }
  s.calls.push(call)
  const spec = s.answer
  if (spec.kind === C.answer.throw) { call.settled = true; throw failure(spec.code) }
  const held = spec.hold ? new Promise((resolve) => s.holds.push(resolve)) : Promise.resolve()
  return held.then(() => answerOf(spec, taskId, call)).finally(() => { call.settled = true })
}

const MEMBERS = Object.freeze({
  [C.memberKind.present]: Object.freeze({ [C.method]: withdrawTask }),
  [C.memberKind.absent]: undefined,
  [C.memberKind.noMethod]: Object.freeze({}),
  [C.memberKind.notFunction]: Object.freeze({ [C.method]: C.notFunction }),
})
/** The published instance with `taskCards` read from the case's switch on every access. */
const withCards = (value) => Object.freeze(Object.defineProperty({ ...value }, C.member, { enumerable: true, get: () => MEMBERS[c07State().member] }))

export function apply(ctx) {
  c07State()
  // Only the provide of fishballInstance changes; every other member of the row context is the real one.
  const view = new Proxy(ctx, {
    get(target, key) {
      if (key !== 'provide') return Reflect.get(target, key)
      return (service, value, ...rest) => target.provide(service, service === FAKE_CORE.service ? withCards(value) : value, ...rest)
    },
  })
  return s04.apply(view)
}
