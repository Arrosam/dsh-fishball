/**
 * S03 (按角色初始化) service world: core's manager service (src/manager/service.js, black box, bound to the
 * installed DSH) composed over a real Cordis root with DSH's plugin loader, as wake-ingress-auth's world
 * composes it. Its callers are real loader rows (traced-receiver.mjs loadCaller), so the traced package
 * identity is Cordis's own. Each "Agent instance" is a real Cordis fiber (its ctx is the agentCtx a
 * setup receives, its dispose() is the Agent's disposal); `live` is the instance's plain identity record
 * ({id, session: {id}}), the only part of a live Agent the role contract reads (live.id).
 *
 * Fakes, and only these (unrelated collaborators of the behaviour under test): the wake queue and turn
 * driver the service is constructed with, and the bound manager session (its id and ownsSession), which
 * only names which session is main.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { FISHBALL_HOST } from 'fishball-shared/instance-follower'
import { coreModule } from './inproc.mjs'
import { callerHost } from './traced-receiver.mjs'

export const ROLE_SERVICE = Object.freeze({
  module: path.join(import.meta.dirname, '..', '..', 'src', 'manager', 'service.js'),
  roles: path.join(import.meta.dirname, '..', '..', 'src', 'manager', 'roles.js'),
  mainId: 'fbtest-s03-main-session',
  tempPrefix: 'fbtest-s03-role-',
  profileContext: 'profileContext',
  refusal: Object.freeze({ invalid: 'wake-invalid', closed: 'wake-closed' }),
  /** The event each fixture scope listens to: one emit reaches every live listener in the root. */
  probeEvent: 'fbtest-s03/probe',
})
const R = ROLE_SERVICE

/**
 * The bound manager session port (src/manager/session.js's members the service reads): `sessionId()` names main,
 * `set(next)` changes it and then tells every onChange listener once, as the real session does.
 */
export function sessionPort(id) {
  const listeners = new Set()
  return {
    sessionId: () => id, ownsSession: (sessionId) => sessionId === id,
    activate: async () => ({ id }), activateAttached: async () => ({ id }), clear: async () => {},
    onChange(fn) { listeners.add(fn); return () => { listeners.delete(fn) } },
    set(next) { id = next; for (const fn of [...listeners]) fn(next) },
  }
}

/** What a case reads of one call: a synchronous throw, a rejection or a value, never rethrown. */
export async function outcome(fn) {
  let pending
  try { pending = fn() } catch (error) { return { sync: true, ok: false, ...failure(error) } }
  try { return { sync: false, ok: true, value: await pending } } catch (error) { return { sync: false, ok: false, ...failure(error) } }
}
export const failure = (error) => ({ code: error?.code ?? null, name: error?.name ?? null, message: String(error?.message ?? error), isTypeError: error instanceof TypeError })

/**
 * One service world. `world.instance(id)` makes an Agent instance (a fiber) for session `id`;
 * `world.fixture(label)` a recording setup callback (calls, listeners reached, cleanups run).
 * `port`: the bound session port (default: main is ROLE_SERVICE.mainId throughout).
 */
export async function roleServiceWorld(t, { port = sessionPort(R.mainId) } = {}) {
  const home = await mkdtemp(path.join(os.tmpdir(), R.tempPrefix))
  t.after(() => rm(home, { recursive: true, force: true }))
  const host = await callerHost(t)
  host.ctx.provide(R.profileContext, { home })
  const queue = { enqueue: async () => {} }
  const turns = { recheck() {}, onTurnEnd() { return () => {} } }
  const { createManagerService } = await coreModule(R.module)
  const service = createManagerService(host.ctx, { queue, turns })
  host.publish({ apiVersion: FISHBALL_HOST.apiVersion, manager: service.manager })
  service.bind(port)
  await service.start()
  service.markReady()
  t.after(() => service.close())

  /** Calls, cleanups and listener hits of every fixture, in order. */
  const record = { calls: [], cleanups: [], hits: [] }
  const instances = []
  async function instance(id) {
    const fiber = await host.ctx.plugin({ name: 'fbtest-s03-agent', apply() {} })
    const live = { id, session: { id, snapshotEvents: () => [] } }
    const made = { id, ctx: fiber.ctx, live, dispose: () => fiber.dispose() }
    instances.push(made)
    return made
  }
  /**
   * A setup callback labelled `label`: records (label, live.id, the identity copy, frozen, arg count,
   * the live), listens on its scope, registers an effect and returns a cleanup. `gate` (a promise)
   * holds it; `throws` makes it throw after the effect; `rejectCleanupFor` makes the returned cleanup
   * of that live id reject.
   */
  function fixture(label, { gate, throws, rejectCleanupFor } = {}) {
    return async function setup(scope, live, identity) {
      const liveId = live?.id ?? null
      record.calls.push({
        label, liveId, argCount: arguments.length, identity: identity === undefined ? undefined : { ...identity },
        keys: identity && typeof identity === 'object' ? Object.keys(identity).sort() : null, frozen: Object.isFrozen(identity),
        live,
      })
      scope.on(R.probeEvent, () => { record.hits.push({ label, liveId }) })
      scope.effect(() => () => { record.cleanups.push({ label, liveId, kind: 'effect' }) })
      if (gate) await gate
      if (throws) throw new Error(throws)
      return async () => {
        record.cleanups.push({ label, liveId, kind: 'returned' })
        if (liveId === rejectCleanupFor) throw new Error('fbtest-s03 rejected cleanup ' + label)
      }
    }
  }
  /** Emits the probe once; answers which (label, liveId) listeners it reached. */
  function probe() {
    const from = record.hits.length
    host.ctx.emit(R.probeEvent)
    return record.hits.slice(from)
  }
  const callsOf = (label, liveId) => record.calls.filter((c) => c.label === label && (liveId === undefined || c.liveId === liveId))
  const cleanupsOf = (label, liveId) => record.cleanups.filter((c) => c.label === label && (liveId === undefined || c.liveId === liveId))
  const producer = async (name) => (await host.load(name)).instance.manager
  return { host, service, manager: service.manager, record, instance, fixture, probe, callsOf, cleanupsOf, producer }
}
