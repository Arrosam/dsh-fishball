/**
 * L08 task board fake core row: the C07 fake core (S04 taskSessions create/withdrawInput/restoreInput/archive,
 * taskPort and taskCards) extended with stand-in taskSessions.reopen(request). Each call records the request
 * (by value, argument count), the held port's standing, the stored board task at call time and the bridge count;
 * members are read through getters so a case switches them at run time (present, absent, not a function, with
 * ok / refused / rejected / thrown / undefined answers and a hold switch). It never creates or delivers.
 */
import * as c07 from '../c07/fake-core-cards.mjs'
import { state as coreState } from '../system/fake-core.mjs'
import { s04State } from '../s04/fake-core-sessions.mjs'
import { FAKE_CORE } from '../system/constants.mjs'
import { L08_BOARD as B } from './names.mjs'

export const name = c07.name
const clone = (value) => (value === undefined || value === null ? null : JSON.parse(JSON.stringify(value)))
const failure = (spec) => Object.assign(new Error(B.thrown), spec.code === undefined ? {} : { code: spec.code })

export const l08State = () => (coreState[B.stateKey] ??= {
  reopen: { member: B.member.present, answer: { kind: B.answer.ok } },
  calls: [], holds: [], seq: 0, taskTurnEnds: new Set(), taskTurnSeq: 0,
})

function boardSnapshot(taskId) {
  try {
    const doc = globalThis.__l08BoardDoc?.() ?? null
    const task = doc?.tasks?.find((item) => item.id === taskId) ?? null
    return {
      revision: doc?.revision ?? null,
      closing: clone(doc?.closing ?? null),
      task: task === null ? null : {
        id: task.id, status: task.status, version: task.version,
        taskSessionId: task.taskSessionId ?? null, generation: task.generation ?? null,
        ownerWords: clone(task.ownerWords ?? null),
      },
    }
  } catch { return { revision: null, closing: null, task: null } }
}

function reopenAnswer(spec, request) {
  const taskId = request?.taskId ?? null
  const sessionId = request?.sessionId ?? null
  if (spec.kind === B.answer.undefinedValue) return undefined
  if (spec.kind === B.answer.refuse) {
    return { ok: false, taskId, sessionId, ...(spec.code === undefined ? {} : { code: spec.code }) }
  }
  const generation = Number.isSafeInteger(request?.generation) ? request.generation + 1 : null
  return { ok: true, taskId, sessionId, generation }
}

function reopenMember(base) {
  if (!base) return undefined
  const spec = l08State().reopen
  if (spec.member === B.member.absent) return undefined
  if (spec.member === B.member.notFunction) return B.notFunction
  return function reopen(request) {
    const s = l08State()
    const port = s04State().port
    const call = {
      seq: ++s.seq, argCount: arguments.length, request: clone(request),
      taskId: request?.taskId ?? null, sessionId: request?.sessionId ?? null,
      generation: request?.generation ?? null,
      at: Date.now(), bridgeAtCall: coreState.bridgeCalls.length,
      bound: port?.taskSessionIdFor?.(request?.taskId) ?? null,
      standing: clone(port?.taskStanding?.(request?.taskId) ?? null),
      board: boardSnapshot(request?.taskId),
      settled: false, answer: null, bridgeAtAnswer: null,
    }
    s.calls.push(call)
    const answerSpec = s.reopen.answer
    if (answerSpec.kind === B.answer.throw) { call.settled = true; throw failure(answerSpec) }
    const held = answerSpec.hold ? new Promise((resolve) => { s.holds.push(resolve) }) : Promise.resolve()
    return held.then(() => {
      if (answerSpec.kind === B.answer.reject) throw failure(answerSpec)
      const answer = reopenAnswer(answerSpec, request)
      call.answer = clone(answer ?? null)
      call.bridgeAtAnswer = coreState.bridgeCalls.length
      call.boardAtAnswer = boardSnapshot(request?.taskId)
      return answer
    }).finally(() => { call.settled = true })
  }
}

export function apply(ctx) {
  l08State()
  const view = new Proxy(ctx, {
    get(target, key) {
      if (key !== 'provide') return Reflect.get(target, key)
      return (service, value, ...rest) => {
        if (service !== FAKE_CORE.service) return target.provide(service, value, ...rest)
        const descriptors = Object.getOwnPropertyDescriptors(value)
        delete descriptors.taskSessions
        descriptors.taskSessions = {
          enumerable: true,
          get: () => {
            const base = value.taskSessions
            const reopen = reopenMember(base)
            const out = { ...base }
            if (reopen !== undefined) out.reopen = reopen
            return Object.freeze(out)
          },
        }
        delete descriptors.boardQueue
        descriptors.boardQueue = {
          enumerable: true,
          get: () => Object.freeze({
            ...value.boardQueue,
            onTaskTurnEnd(fn) {
              const s = l08State()
              s.taskTurnEnds.add(fn)
              return () => s.taskTurnEnds.delete(fn)
            },
          }),
        }
        return target.provide(service, Object.freeze(Object.defineProperties({}, descriptors)), ...rest)
      }
    },
  })
  return c07.apply(view)
}
