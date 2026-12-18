/**
 * B07 system-world fake core: the system rows' fake core (../system/fake-core.mjs: the bridge call log, notices,
 * task setups, taskTools with core's guard and taskPort) plus core's taskSessions.create and taskCards.isOpen.
 * The create is served by ./ext.mjs, which makes a REAL DSH session in this child, binds it through the board's port
 * and runs the task setups on its Agent (as core's taskSessions does). taskCards.isOpen answers from the card table
 * ./ext.mjs fills (b07FileCard) and records each call (b07IsOpenCalls); withdrawTask answers ok as the other
 * own-Session close fixtures do. Test harness only: no board or core logic is restated here.
 */
import * as base from '../system/fake-core.mjs'
import { FAKE_CORE } from '../system/constants.mjs'
import { archiveStandIn } from '../l03/archive-standin.mjs'

export const name = base.name

function taskSessions(archive) {
  return Object.freeze({
    ...archive.taskSessions,
    async create(request) {
      const state = globalThis[FAKE_CORE.stateKey]?.b07
      if (typeof state?.create !== 'function') throw new Error('fbtest B07 taskSessions.create is not ready')
      return state.create(JSON.parse(JSON.stringify(request ?? null)))
    },
  })
}

function taskCards() {
  return Object.freeze({
    isOpen(args) {
      const state = globalThis[FAKE_CORE.stateKey]?.b07
      if (!state) return false
      state.isOpenCalls.push(JSON.parse(JSON.stringify(args ?? null)))
      return state.cards.get(JSON.stringify([args?.sessionId, args?.taskId, args?.cardId, args?.questionId])) === true
    },
    async withdrawTask(taskId) { return { ok: true, taskId, cards: [] } },
  })
}

export function apply(ctx) {
  const archive = archiveStandIn()
  // Only the provide of fishballInstance changes; every other member of the row context stays the real one.
  const view = new Proxy(ctx, {
    get(target, key) {
      if (key !== 'provide') return Reflect.get(target, key)
      return (service, value, ...rest) => target.provide(service, service === FAKE_CORE.service ? Object.freeze({ ...value, taskSessions: taskSessions(archive), taskCards: taskCards() }) : value, ...rest)
    },
  })
  return base.apply(view)
}