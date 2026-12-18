/**
 * L10 test-only fake core row: the system rows' fake core plus the close members a task with its own session
 * needs (taskSessions.archive, withdrawInput, restoreInput and taskCards.withdrawTask). It preserves the base core's
 * taskRoles taskPort and registerTaskSetup so task Sessions and their own tools stay real. Records archive calls by
 * value; answers ok. Harness only; nothing of the board is restated here beyond core's published close contract.
 */
import * as base from '../system/fake-core.mjs'
import { FAKE_CORE } from '../system/constants.mjs'

export const name = base.name
const STATE_KEY = 'fbtestL10State'
/** Shared with ./ext.mjs on the fake core's global state. */
export const l10State = () => (base.state[STATE_KEY] ??= { archiveCalls: [], withdrawCalls: [] })
const clone = (value) => (value === undefined || value === null ? null : JSON.parse(JSON.stringify(value)))

function archive(request) {
  const taskId = request?.taskId
  const sessionId = request?.sessionId
  l10State().archiveCalls.push({ taskId: clone(taskId), sessionId: clone(sessionId), argCount: arguments.length })
  return { ok: true, taskId, sessionId, archived: true }
}
function withdrawTask(taskId) {
  l10State().withdrawCalls.push({ taskId: clone(taskId) })
  return { ok: true, taskId, cards: [] }
}

export function apply(ctx) {
  l10State()
  // Only the provide of fishballInstance changes: the base core's taskRoles/taskPort/taskTools stay intact.
  const view = new Proxy(ctx, {
    get(target, key) {
      if (key !== 'provide') return Reflect.get(target, key)
      return (service, value, ...rest) => {
        let provided = value
        if (service === FAKE_CORE.service && value !== undefined) {
          const taskSessions = Object.freeze({ archive, withdrawInput: () => 0, restoreInput: () => 0 })
          const taskCards = Object.freeze({ withdrawTask, isOpen: () => false })
          provided = Object.freeze({ ...value, taskSessions, taskCards })
        }
        return target.provide(service, provided, ...rest)
      }
    },
  })
  return base.apply(view)
}
