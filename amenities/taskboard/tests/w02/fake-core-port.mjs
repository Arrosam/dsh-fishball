/**
 * W02 fake core row: the system rows' fake core (../system/fake-core.mjs), unchanged, whose published fishballInstance
 * additionally offers taskPort.register (core contracts index.d.ts FishballInstance.taskPort), so the board registers
 * its port as it does with the real core. The registered port is kept on the fake core's shared state (w02.port) for
 * ./ext.mjs; withdrawals are counted. Everything else (targets, bridge with its per-epoch lookup and sessions_list holds,
 * the call log) is the system fake's.
 */
import * as base from '../system/fake-core.mjs'
import { FAKE_CORE } from '../system/constants.mjs'

export const name = base.name

export function apply(ctx) {
  const held = (base.state.w02 ??= { port: null, registrations: 0, withdrawn: 0 })
  const taskPort = Object.freeze({
    register(port) {
      held.port = port
      held.registrations += 1
      return () => { held.withdrawn += 1; if (held.port === port) held.port = null }
    },
  })
  // Only the provide of fishballInstance changes; every other member of the row context is the real one.
  const view = new Proxy(ctx, {
    get(target, key) {
      if (key !== 'provide') return Reflect.get(target, key)
      return (service, value, ...rest) => target.provide(service, service === FAKE_CORE.service ? Object.freeze({ ...value, taskPort }) : value, ...rest)
    },
  })
  return base.apply(view)
}
