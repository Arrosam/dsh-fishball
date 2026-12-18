/**
 * L13 fake core row for the task board: the L06 fake core (C07/S04 taskSessions create/archive/withdrawInput/
 * restoreInput, taskCards, stopActivity and archiveTask over the system fake core) with a recording proxy around
 * the published fishballInstance so a row can observe every taskSessions/taskCards/state-changing manager/bridge
 * call made by the board. The wrapper only records calls; every call is forwarded unchanged to the L06 stand-in.
 * Test boundary and observation only; nothing of the board is restated.
 */
import * as base from '../l06/fake-core.mjs'
import { state as coreState } from '../system/fake-core.mjs'
import { FAKE_CORE } from '../system/constants.mjs'

export const name = base.name
const clone = (value) => { try { return value === undefined ? null : JSON.parse(JSON.stringify(value)) } catch { return String(value) } }
export const l13State = () => (coreState.l13 ??= { calls: [] })

function record(op, args) {
  l13State().calls.push({ op, args: clone(args), at: Date.now() })
}

function wrapAll(namespace, target) {
  if (!target || (typeof target !== 'object' && typeof target !== 'function')) return target
  const out = {}
  for (const key of Reflect.ownKeys(target)) {
    let value
    try { value = Reflect.get(target, key, target) } catch { continue }
    if (typeof value !== 'function') { out[key] = value; continue }
    out[key] = function (...args) {
      record(namespace + '.' + String(key), args)
      return value.apply(target, args)
    }
  }
  return out
}

const MANAGER_WRITES = new Set(['enqueueWake', 'notify', 'registerTaskSetup', 'registerSetup'])

function wrapManager(value) {
  if (!value || typeof value !== 'object') return value
  const out = {}
  for (const key of Reflect.ownKeys(value)) {
    let v
    try { v = Reflect.get(value, key, value) } catch { continue }
    if (typeof v !== 'function') { out[key] = v; continue }
    if (!MANAGER_WRITES.has(String(key))) { out[key] = v.bind(value); continue }
    out[key] = function (...args) {
      record('manager.' + String(key), args)
      return v.apply(value, args)
    }
  }
  return out
}

function wrapBridge(bridge) {
  if (!bridge || typeof bridge !== 'object') return bridge
  const out = {}
  for (const key of Reflect.ownKeys(bridge)) {
    let v
    try { v = Reflect.get(bridge, key, bridge) } catch { continue }
    if (typeof v !== 'function') { out[key] = v; continue }
    out[key] = function (...args) {
      if (key === 'call') record('bridge.call', args)
      else record('bridge.' + String(key), args)
      return v.apply(bridge, args)
    }
  }
  return out
}

/** A plain (non-Proxy) observation record: fishball-shared's instance follower walks proxy chains and rejects a raw Proxy. */
function wrapInstance(value) {
  if (!value || typeof value !== 'object') return value
  const out = {}
  for (const key of Reflect.ownKeys(value)) {
    let v
    try { v = Reflect.get(value, key, value) } catch { continue }
    if (key === 'taskSessions' || key === 'taskCards') out[key] = wrapAll(String(key), v)
    else if (key === 'manager') out[key] = wrapManager(v)
    else if (key === 'bridge' && typeof v === 'function') {
      out[key] = function (...args) {
        record('bridge', args)
        return wrapBridge(v.apply(value, args))
      }
    } else out[key] = typeof v === 'function' ? v.bind(value) : v
  }
  return out
}

export function apply(ctx) {
  const view = new Proxy(ctx, {
    get(target, key) {
      if (key !== 'provide') return Reflect.get(target, key)
      return (service, value, ...rest) => target.provide(service, service === FAKE_CORE.service ? wrapInstance(value) : value, ...rest)
    },
  })
  return base.apply(view)
}
