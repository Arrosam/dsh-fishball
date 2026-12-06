import assert from 'node:assert/strict'
import { applyWith } from '../index.js'
import { OTHER_MODEL, OTHER_PROVIDER, PRIMARY, temps, VERDICT } from './fixtures.mjs'

export const ENDPOINT = '/api/fishball/mail-triage/settings'
export const RESUME_ENDPOINT = '/api/fishball/mail-triage/resume'
export const MANAGER_ID = 'fixture-manager'
const HOST = '127.0.0.1:1234'
const ORIGIN = 'http://' + HOST
export const OWNER_BROWSER = Object.freeze({ origin: ORIGIN, 'sec-fetch-site': 'same-origin' })
export const DENIED = 403
export const CATALOG = Object.freeze({
  [PRIMARY.provider]: { name: 'Fixture custom provider', models: [PRIMARY.model, OTHER_MODEL.model] },
  [OTHER_PROVIDER.provider]: { name: 'Fixture stock provider', models: [OTHER_PROVIDER.model, 'stock-second'] },
})

/** DSH's owner Fetch registry; DSH authenticates the principal before dispatch, so this seam exercises origin checks. */
export function fakeOwnerConnection({ log = [] } = {}) {
  const routes = new Map()
  const counts = { registered: 0, withdrawn: 0 }
  let mounted = Promise.withResolvers()
  let pending
  return {
    counts,
    /** Route withdrawals stay pending until the returned function is called. */
    holdWithdrawals() { pending = Promise.withResolvers(); return pending.resolve },
    get route() { return routes.get(ENDPOINT) },
    /** Resolves when the settings route is next registered. */
    nextMount() { mounted = Promise.withResolvers(); return mounted.promise },
    connection: {
      requestRejection: ({ headers }) => headers.get('host') !== HOST || (headers.has('origin') && headers.get('origin') !== ORIGIN) ? DENIED : undefined,
      fetch: { register(value) {
        counts.registered++
        routes.set(value.path, value)
        if (value.path === ENDPOINT) mounted.resolve()
        return () => {
          counts.withdrawn++
          routes.delete(value.path)
          log.push('route withdrawn')
          return pending?.promise
        }
      } },
    },
    async request(payload, { browser = OWNER_BROWSER, path = ENDPOINT, query = '' } = {}) {
      const headers = { host: HOST, ...browser }
      const response = await routes.get(path).fetch(new Request('http://dsh.internal' + path + query, payload === undefined
        ? { headers }
        : { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(payload) }))
      return { headers: response.headers, status: response.status, body: await response.json() }
    },
  }
}

/**
 * DSH's llm service with a scripted catalog; every stream answers important, then finishes with `finish`.
 * Hooks: `onList(provider)` and `onPrepare(config)` run (and are awaited) before the listing and the preparation
 * answer; `onStream(options)` before the answer streams (a slow or stalled model).
 */
export function fakeLlm({ catalog = CATALOG, finish = { kind: 'stop' } } = {}) {
  const calls = { providerLists: 0, modelLists: [], prepares: [], dispatched: [], streams: [] }
  const controls = { onList: null, onPrepare: null, onStream: null, unavailable: new Set() }
  const llm = {
    async listProviders() {
      calls.providerLists++
      return Object.entries(catalog).map(([id, { name }]) => ({ id, name }))
    },
    async listModels(provider) {
      calls.modelLists.push(provider)
      await controls.onList?.(provider)
      return (catalog[provider]?.models ?? []).filter((id) => !controls.unavailable.has(provider + '/' + id))
        .map((id) => ({ id, name: 'Fixture ' + id, inputModalities: ['text'] }))
    },
    async prepareCall(config) {
      calls.prepares.push(config)
      const prepared = await controls.onPrepare?.(config) ?? config
      const handle = {
        config: prepared,
        context: { contextWindow: 8_192 },
        inputModalities: ['text'],
        async *stream(options) {
          calls.dispatched.push(handle)
          calls.streams.push(options)
          await controls.onStream?.(options)
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: VERDICT.important }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: VERDICT.important } }
          yield { type: 'finish', reason: finish }
        },
      }
      return handle
    },
  }
  return { llm, calls, controls, ctx: { get: (key) => key === 'llm' ? llm : undefined } }
}

/**
 * One hosted plugin row on a Fishball child: the services index.js needs, with code-only port overrides.
 * `apply()` loads the row; `readyAll()` signals child readiness; `start()` does both and awaits the settings route.
 */
export function hostedRow(t, { config, manager, ports, log, credential = 'SYNTHETIC_RESOLVED_CREDENTIAL' } = {}) {
  const home = temps.make('mail-triage-row-')
  const http = fakeOwnerConnection({ log })
  const sdk = fakeLlm()
  const ready = new Set()
  const logs = []
  const disposers = []
  const services = {
    llm: sdk.llm,
    fishballInstance: { apiVersion: 2, manager: {
      apiVersion: 2,
      registerSetup: () => () => {},
      sessionId: () => MANAGER_ID,
      registerMailWakePolicy: () => () => {},
      notify: () => assert.fail('this row must not wake Fishball'),
      ...manager,
    } },
    nativeRuntime: { hostId: 'fixture-host', instanceId: 'fixture-child' },
    profileContext: { home },
    credentials: { resolve: async () => ({ value: credential }) },
    appReady: { onReady(callback) { ready.add(callback); return () => ready.delete(callback) } },
  }
  const ctx = {
    connection: http.connection,
    get: (name) => services[name],
    on: () => () => {},
    effect(factory) { disposers.push(factory()) },
    logger: () => ({ info() {}, warn: (...args) => logs.push(args), error: (...args) => logs.push(args) }),
  }
  async function stop() { for (const dispose of disposers.splice(0).reverse()) await dispose() }
  t.after(async () => { try { await stop() } finally { temps.remove(home) } })
  const row = {
    home, http, sdk, ready, logs, stop,
    apply: () => applyWith(ctx, config, ports),
    async readyAll() { for (const callback of [...ready]) await callback() },
    async start() {
      const mounted = http.nextMount()
      await row.apply()
      await row.readyAll()
      await mounted
    },
    async restart() { await stop(); await row.start() },
  }
  return row
}
