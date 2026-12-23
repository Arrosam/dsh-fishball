/**
 * The board row applied over a fake Cordis context and a fake core, with no DSH and no profile home (an in-memory board
 * already reset and migrated). Shared by the rows that only need the row's bind and its registrations with core
 * (required-task-register, role-authority). The core members are restated from core's contracts/index.d.ts.
 */
import path from 'node:path'
import { FISHBALL_HOST } from 'fishball-shared/instance-follower'
import { rowModule } from 'fishball-test-helpers/bind'
import { emptyDoc } from '../src/store.js'

export const row = await rowModule(path.join(import.meta.dirname, '..', 'index.js'))

/** Test data: the stamp of the in-memory board's reset and migration. */
const STAMP = Object.freeze({ at: 1 })
/** The members of core's instance this row reads (core contracts index.d.ts), restated as the oracle. */
export const CORE = Object.freeze({ boardQueue: 'boardQueue', taskPort: 'taskPort', taskTools: 'taskTools', registerTaskSetup: 'registerTaskSetup' })

/** A Cordis context of one row: one service slot, service events, effects, its registered routes, board writes and a log of warnings. */
export function fakeHost() {
  let doc = { ...emptyDoc(), reset: STAMP, migration: { from: null, ...STAMP } }
  const writes = []
  const domain = { global: { get: () => doc, set: async (next) => { doc = next; writes.push(next) } }, close: () => {} }
  const routes = new Map()
  const listeners = []
  const effects = []
  const warnings = []
  let instance
  const ctx = {
    logger: () => ({ warn: (...line) => warnings.push(line), error: (...line) => warnings.push(line), info: () => {}, debug: () => {} }),
    storage: { domain: { open: async () => domain } },
    connection: { fetch: { register: (route) => { routes.set(route.path, route); return () => {} } } },
    get: (name) => (name === FISHBALL_HOST.service ? instance : undefined),
    on: (name, fn) => { listeners.push({ name, fn }); return () => {} },
    effect: (fn) => { const dispose = fn(); if (typeof dispose === 'function') effects.push(dispose); return dispose },
  }
  return {
    ctx, warnings, writes, routes,
    /** Core publishes `next` (undefined: core is gone), as Cordis tells it: one service event. */
    provide(next) {
      instance = next
      for (const { name, fn } of [...listeners]) if (name === FISHBALL_HOST.serviceEvent) fn(FISHBALL_HOST.service)
    },
    disposeRow() { for (const dispose of effects.splice(0).reverse()) dispose() },
  }
}

/** The board queue's ports over an empty board: nothing to import. */
export const QUEUE_PORTS = Object.freeze({
  migration: { async importSource({ collect, cleanup }) { const { quarantined } = await collect(); await cleanup({ mapping: [], quarantined }) } },
  journal: () => false, pendingOwned: () => false,
})

/**
 * A core of the current apiVersion. `member` is spread into the instance and `manager` into its manager as given
 * (omitted: absent). Each registerSetup is counted (`setups`, the case's signal that the binding finished) and kept
 * with its callback (`mainSetups`).
 */
export function fakeCore(member = {}, { open = async () => QUEUE_PORTS, manager = {} } = {}) {
  const core = { setups: 0, mainSetups: [] }
  core.instance = {
    apiVersion: FISHBALL_HOST.apiVersion,
    manager: {
      enqueueWake: async () => {}, onTurnEnd: () => () => {}, sessionId: () => undefined,
      // Registered after the port in attach: the case's signal that the binding finished.
      registerSetup: (pluginId, fn) => { core.setups += 1; core.mainSetups.push({ pluginId, fn }); return () => {} },
      ...manager,
    },
    events: { intercept: () => () => {}, observeTurnFinished: () => () => {} },
    [CORE.boardQueue]: { open, setSource: () => {} },
    ...member,
  }
  return core
}

/** The row applied over `host`, disposed when the case ends. */
export async function applyRow(t, host) {
  t.after(() => host.disposeRow())
  await row.apply(host.ctx, {})
}
