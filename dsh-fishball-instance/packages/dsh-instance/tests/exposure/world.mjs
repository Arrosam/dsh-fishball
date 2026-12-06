/**
 * The exposure area's worlds. Nothing here imitates the implementation; each plays only a documented
 * surface:
 * - `childWorld`: the child-side row (child-row.js `apply`, its export ./child-row) over a fake child
 *   ctx: DSH's `settings.describe()` answering core's row, its events, the Connection fetch registry
 *   (owner-only routes), `webServer.getOrigin()` (the child's own origin) and a `nativeRuntime`
 *   whose `child-exposure` transport a case attaches. Its other parts get no-op members;
 * - `hostWorld`: the host row (support/host-row.mjs: host.js over the fake runtime, which offers a
 *   new `child-exposure` wire at every ready start and records what the host keeps in `ctl.saved`);
 * - `answering` / `ask`: either end of a `child-exposure` wire played by hand. Frames are the
 *   lifecycle channel's JSON `{id, ...payload}`, answered by `{id, ok, ...}` (channel-rpc.js JSDoc).
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { callRoute, fetchRegistry } from '@dsh-instance/test-helpers/routes'
import { cleanups, tempRoot } from '@dsh-instance/test-helpers/scratch'
import { until } from '@dsh-instance/test-helpers/wait'
import { ROW, ROW_CONFIG } from '../support/constants.mjs'
import { fakeChildCredentials, fakeTokens, memoryWire } from '../support/fakes.mjs'
import { hostRowWorld } from '../support/host-row.mjs'
import { importInstance } from '../support/instance.mjs'
import { CHANNEL, CHILD_ROUTE, CHILD_ROW, CORE, FIXTURE } from './constants.mjs'

// One LIFO cleanup stack per test, shared by every world the test opens.
const scopes = new WeakMap()
export function scopeOf(t) {
  if (!scopes.has(t)) scopes.set(t, cleanups(t))
  return scopes.get(t)
}
/** A canonical scratch main home. */
export function homeOf(t) {
  const home = path.join(fs.realpathSync(tempRoot(scopeOf(t), FIXTURE.tempPrefix)), 'home')
  fs.mkdirSync(home)
  return home
}

const noop = () => () => {}
/** A value at a settings path, as a nested object (none for undefined). */
const at = (path, value) => (value === undefined ? {} : path.reduceRight((inner, key) => ({ [key]: inner }), value))
/** Core's row as describe lists it: only the settings the case set (`staleUrl`: a stored exposure.url the row must not report). */
const coreRow = ({ url, staleUrl } = {}) => ({ ns: CORE.ns, value: { ...at(CORE.urlPath, url), ...at(CORE.stalePath, staleUrl) } })

/**
 * The child-side row on `sdk`. `core`: core's settings `{url?, staleUrl?}` (quickAccessUrl, exposure.url); `requestedPort` and
 * `trustedHost`: the launch's (row config); `origin`: the child's own web origin.
 */
export async function childWorld(t, sdk, { core = {}, requestedPort = null, trustedHost = null, origin = FIXTURE.childOrigin } = {}) {
  const row = await importInstance(sdk, CHILD_ROW.file)
  const registry = fetchRegistry()
  const listeners = new Map()
  const exposureListeners = new Set()
  const effects = []
  const settings = { core }
  const ctx = {
    logger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') effects.push(dispose); return dispose },
    on(event, fn) { const set = listeners.get(event) ?? new Set(); set.add(fn); listeners.set(event, set); return () => set.delete(fn) },
    settings: { describe: () => [coreRow(settings.core)] },
    nativeRuntime: {
      onCredentialTransport: noop, onChildModelTransport: noop, onProviderSyncTransport: noop, publishWeb: noop, redeemTicket: () => null,
      onExposureTransport(fn) { exposureListeners.add(fn); return () => exposureListeners.delete(fn) },
    },
    webServer: { register: noop, getOrigin: () => origin },
    connection: { fetch: registry.fetch },
    fiber: { await: () => Promise.resolve() },
    credentials: fakeChildCredentials(),
    get: () => undefined,
  }
  row.apply(ctx, { [CHILD_ROW.targetUrl]: '', [CHILD_ROW.entryKey]: '', [CHILD_ROW.requestedPort]: requestedPort, [CHILD_ROW.trustedHost]: trustedHost })
  scopeOf(t).defer(async () => { for (const dispose of effects.splice(0).reverse()) await dispose() })
  const world = {
    routes: registry.routes,
    /** One request to the row's routes, as core's page sends it (same-origin, at the child's origin). */
    call: (method, routePath) => callRoute(registry.routes, method, routePath, { origin, ...(method === CHILD_ROUTE.post ? { body: {} } : {}) }),
    /** The owner changes core's settings; DSH then emits `event` (none: no event yet). */
    change(next, event) { settings.core = next; for (const fn of [...(listeners.get(event) ?? [])]) fn() },
    /** The runtime offers the child end of a `child-exposure` wire. */
    attach(transport) { for (const fn of [...exposureListeners]) fn(transport) },
    /** A new wire whose host end `answer`s (answering); answers `{wire, asked}`. */
    connect(answer) {
      const wire = memoryWire()
      const asked = answering(wire.host, answer)
      world.attach(wire.child)
      return { wire, asked }
    },
  }
  return world
}

/**
 * Plays the host's end: records each request (its payload without the id) and replies
 * `answer(request)` (default ok); an `undefined` answer sends nothing.
 */
export function answering(transport, answer = () => CHANNEL.ok) {
  const asked = []
  transport.onMessage((text) => {
    const { id, ...request } = JSON.parse(text)
    asked.push(request)
    const reply = answer(request)
    if (reply !== undefined) transport.send(JSON.stringify({ id, ...reply }))
  })
  return asked
}

/** Plays the child's end: one request `payload` on `transport`; resolves the reply's payload without its id. */
export function ask(transport, payload) {
  const id = randomUUID()
  return new Promise((resolve) => {
    const off = transport.onMessage((text) => {
      const { id: replyTo, ...reply } = JSON.parse(text)
      if (replyTo === id) { off(); resolve(reply) }
    })
    transport.send(JSON.stringify({ id, ...payload }))
  })
}

/**
 * The host row on `sdk`, enabled, applied and ready. `ports`: what its runtime's launchPorts()
 * answers; `onExposureWire`: each ready start's `child-exposure` wire; `childPort`: the row's saved
 * Fishball port (undefined: unset).
 */
export async function hostWorld(t, sdk, { ports, onExposureWire, childPort } = {}) {
  const row = await hostRowWorld(scopeOf(t), sdk, {
    home: homeOf(t), ports, onExposureWire,
    fields: { [ROW_CONFIG.enabled]: true, [ROW_CONFIG.childPort]: childPort }, volatileUpdate: ROW_CONFIG.volatileUpdate,
    tokens: fakeTokens({ fixture: FIXTURE.tokens }), credentials: fakeChildCredentials(),
    hostId: FIXTURE.hostId, childOrigin: FIXTURE.childOrigin, webOrigin: FIXTURE.webOrigin, launchToken: FIXTURE.launchToken, generation: FIXTURE.generation,
  })
  await row.apply()
  row.fireReady()
  const world = Object.assign(row, {
    service: () => row.serviceOf(ROW.service),
    state: () => world.service().status().state,
    untilReady: () => until(() => world.state() === ROW.state.ready),
    call: (method, routePath) => callRoute(row.routes, method, routePath, { origin: FIXTURE.hostOrigin }),
    /** The newest ready start's exposure wire. */
    wire: () => row.ctl.exposureWires.at(-1),
  })
  await world.untilReady()
  return world
}
