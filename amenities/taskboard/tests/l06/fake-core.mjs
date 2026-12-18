/**
 * L06 fake core row for the task board: the C07 fake core (S04 taskSessions create/withdrawInput/restoreInput
 * and taskCards withdrawTask) extended with the stand-in taskSessions.stopActivity / archiveTask members.
 * Each call records the bridge call count, the board port's binding/standing and the stored board's doc.closing
 * and task row at call time, so ordering and the durable closing journal are observable without reading product
 * internals. Members are read through getters, so a case switches them at run time: present, absent, not a
 * function, with an ok / refused / rejected / thrown / held answer.
 */
import * as c07 from '../c07/fake-core-cards.mjs'
import { state as coreState } from '../system/fake-core.mjs'
import { s04State } from '../s04/fake-core-sessions.mjs'
import { FAKE_CORE } from '../system/constants.mjs'
import { L06_BOARD as B } from './names.mjs'

export const name = c07.name
const clone = (value) => (value === undefined || value === null ? null : JSON.parse(JSON.stringify(value)))
export const l06State = () => (coreState[B.stateKey] ??= {
  stop: { member: B.memberKind.present, answer: { kind: B.answer.ok } },
  archive: { member: B.memberKind.present, answer: { kind: B.answer.ok } },
  events: [], holds: [], seq: 0,
})

function boardSnapshot(_ctx, taskId) {
  try {
    const doc = globalThis.__l06BoardDoc?.() ?? null
    const task = doc?.tasks?.find((x) => x.id === taskId) ?? null
    const bindings = (doc?.bindings ?? []).filter((b) => b.taskId === taskId && b.endedAt === null).map((b) => b.bindingId)
    return {
      closing: clone(doc?.closing ?? null),
      task: task === null ? null : { status: task.status, bindings },
    }
  } catch { return { closing: null, task: null } }
}
function record(ctx, op, taskId, argCount) {
  const s = l06State()
  const port = s04State().port
  const snap = boardSnapshot(ctx, taskId)
  const call = {
    seq: ++s.seq, op, taskId, argCount, at: Date.now(),
    bridgeAtCall: coreState.bridgeCalls.length,
    bound: port?.taskSessionIdFor?.(taskId) ?? null,
    standing: clone(port?.taskStanding?.(taskId) ?? null),
    closing: snap.closing, taskDoc: snap.task,
    settled: false, answer: null, bridgeAtAnswer: null,
  }
  s.events.push(call)
  return call
}
const failure = (spec) => Object.assign(new Error(B.thrown), spec.code === undefined ? {} : { code: spec.code })

function stopAnswer(spec, taskId, port) {
  if (spec.kind === B.answer.refuse) return { ok: false, ...(spec.code === undefined ? {} : { code: spec.code }) }
  const bound = port?.taskSessionIdFor?.(taskId) ?? null
  const result = { ok: true, taskId, sessionId: bound, stopped: false }
  if (Object.hasOwn(spec, 'sessionId')) result.sessionId = spec.sessionId
  if (Object.hasOwn(spec, 'stopped')) result.stopped = spec.stopped
  return result
}
function archiveAnswer(spec, taskId, port) {
  if (spec.kind === B.answer.refuse) return { ok: false, ...(spec.code === undefined ? {} : { code: spec.code }) }
  const bound = port?.taskSessionIdFor?.(taskId) ?? null
  const standing = port?.taskStanding?.(taskId) ?? null
  const result = {
    ok: true, taskId, sessionId: bound, generation: standing?.generation ?? 1,
    cleared: { pending: 0, continuation: false },
    archive: bound === null ? { attempted: false, archived: false, code: 'archive-unavailable' } : { attempted: true, archived: true },
  }
  for (const key of ['sessionId', 'generation', 'cleared', 'archive']) if (Object.hasOwn(spec, key)) result[key] = clone(spec[key])
  return result
}

function memberFor(ctx, base, which) {
  if (!base) return undefined
  const s = l06State()
  const member = { ...base }
  for (const name of ['withdrawInput', 'restoreInput']) {
    if (typeof base[name] === 'function') {
      member[name] = function (taskId, ...rest) {
        const call = record(ctx, name, taskId, arguments.length)
        const out = base[name].call(this, taskId, ...rest)
        call.answer = out ?? null
        return out
      }
    }
  }
  const spec = which === 'stop' ? s.stop : s.archive
  if (spec.member === B.memberKind.absent) return member
  if (spec.member === B.memberKind.notFunction) { member[which === 'stop' ? 'stopActivity' : 'archiveTask'] = B.notFunction; return member }
  const method = which === 'stop' ? 'stopActivity' : 'archiveTask'
  member[method] = function (taskId) {
    const port = s04State().port
    const call = record(ctx, method, taskId, arguments.length)
    const answerSpec = (which === 'stop' ? l06State().stop : l06State().archive).answer
    if (answerSpec.kind === B.answer.throw) { call.settled = true; throw failure(answerSpec) }
    const later = answerSpec.hold
      ? new Promise((resolve) => { l06State().holds.push(resolve) })
      : Promise.resolve()
    return later.then(() => {
      if (answerSpec.kind === B.answer.reject) throw failure(answerSpec)
      const answer = which === 'stop' ? stopAnswer(answerSpec, taskId, port) : archiveAnswer(answerSpec, taskId, port)
      call.answer = clone(answer)
      call.bridgeAtAnswer = coreState.bridgeCalls.length
      call.closingAtAnswer = boardSnapshot(ctx, taskId).closing
      return answer
    }).finally(() => { call.settled = true })
  }
  return member
}

export function apply(ctx) {
  l06State()
  const view = new Proxy(ctx, {
    get(target, key) {
      if (key !== 'provide') return Reflect.get(target, key)
      return (service, value, ...rest) => {
        if (service !== FAKE_CORE.service) return target.provide(service, value, ...rest)
        const descriptors = Object.getOwnPropertyDescriptors(value)
        const baseSessions = value.taskSessions
        delete descriptors.taskSessions
        descriptors.taskSessions = { enumerable: true, get: () => Object.freeze(memberFor(ctx, baseSessions, 'stop')) }
        // stop and archive are separate switches on the same taskSessions member.
        const originalSessions = descriptors.taskSessions
        descriptors.taskSessions = {
          enumerable: true,
          get: () => {
            const s = l06State()
            const stopMember = s.stop.member
            const archiveMember = s.archive.member
            const m = memberFor(ctx, baseSessions, 'stop')
            const a = memberFor(ctx, baseSessions, 'archive')
            const out = { ...m }
            if (stopMember === B.memberKind.absent) delete out.stopActivity
            if (archiveMember === B.memberKind.absent) delete out.archiveTask
            if (archiveMember === B.memberKind.notFunction) out.archiveTask = B.notFunction
            if (archiveMember === B.memberKind.present && a) out.archiveTask = a.archiveTask
            return Object.freeze(out)
          },
        }
        void originalSessions
        const cardsDesc = descriptors.taskCards
        if (cardsDesc?.get) {
          delete descriptors.taskCards
          descriptors.taskCards = {
            enumerable: true,
            get: () => {
              const cards = cardsDesc.get.call(value)
              if (cards && typeof cards.withdrawTask === 'function') {
                return Object.freeze({
                  ...cards,
                  withdrawTask(taskId) {
                    const call = record(ctx, 'withdrawTask', taskId, arguments.length)
                    const out = cards.withdrawTask.apply(this, arguments)
                    Promise.resolve(out).then((answer) => { call.answer = clone(answer); call.bridgeAtAnswer = coreState.bridgeCalls.length }, (error) => { call.error = String(error?.message ?? error) })
                    return out
                  },
                })
              }
              return cards
            },
          }
        }
        return target.provide(service, Object.freeze(Object.defineProperties({}, descriptors)), ...rest)
      }
    },
  })
  return c07.apply(view)
}