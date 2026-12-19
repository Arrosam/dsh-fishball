/** Onboarding services and routes bound to the SDK under test. */
import assert from 'node:assert/strict'
import { Duplex } from 'node:stream'
import { parseJson } from '@dsh-instance/test-helpers/json'
import { cleanups, tempRoot } from '@dsh-instance/test-helpers/scratch'
import { routeContext } from '../host/fakes.mjs'
import { importInstance } from '../support/instance.mjs'
import { CHILD_MODEL_CONTRACT, FIXTURE, HTTP } from './constants.mjs'

const TASK = 'ONBOARDING'
async function requireModule(sdk, { task, entry, exports }) {
  const mod = await importInstance(sdk, entry)
  for (const name of exports) {
    assert.ok(name in mod, `${task}: ${entry} must export ${name}`)
  }
  return mod
}

export const nativeConstantsModule = (sdk) => requireModule(sdk, {
  task: TASK,
  entry: 'src/native-runtime/constants.js',
  exports: ['CHILD_MODEL', 'ONBOARDING', 'runtimeLimits'],
})

export const childModelModule = (sdk) => requireModule(sdk, {
  task: TASK,
  entry: 'src/native-runtime/child-model.js',
  exports: ['normalizeModelSelection', 'sanitizeCatalog', 'createChildModelClient', 'createChildModelReceiver'],
})

export const wireModule = (sdk) => requireModule(sdk, {
  task: TASK,
  entry: 'src/native-runtime/wire.js',
  exports: ['Wire'],
})

export const onboardingModule = (sdk) => requireModule(sdk, {
  task: TASK,
  entry: 'src/host/onboarding.js',
  exports: ['createOnboarding'],
})

export const onboardingRoutesModule = (sdk) => requireModule(sdk, {
  task: TASK,
  entry: 'src/host/onboarding-routes.js',
  exports: ['ONBOARDING_ROUTE', 'registerOnboardingRoutes'],
})

/** Scratch temp dir cleaned up automatically on test end. */
export function tempDir(t) {
  return tempRoot(cleanups(t), FIXTURE.tempPrefix)
}

/** Linked in-memory Duplex stream pair (same stream interface as net.Socket, works in any sandbox). */
function duplexPair() {
  let a
  let b
  a = new Duplex({
    read() {},
    write(chunk, _enc, cb) { b.push(chunk); cb() },
    final(cb) { b.push(null); cb() },
  })
  b = new Duplex({
    read() {},
    write(chunk, _enc, cb) { a.push(chunk); cb() },
    final(cb) { a.push(null); cb() },
  })
  a.on('close', () => { if (!b.destroyed) b.destroy() })
  b.on('close', () => { if (!a.destroyed) a.destroy() })
  return [a, b]
}

/** Real Wire pair over linked Duplex streams (authenticated). */
export async function wirePair(t, sdk) {
  const { Wire } = await wireModule(sdk)
  const { runtimeLimits } = await nativeConstantsModule(sdk)
  const [client, socket] = duplexPair()
  t.after(() => { client.destroy(); socket.destroy() })
  const hostWire = new Wire(client, runtimeLimits())
  const childWire = new Wire(socket, runtimeLimits())
  hostWire.authenticated = true
  childWire.authenticated = true
  return { hostWire, childWire, client, socket }
}

/**
 * Fake DSH child `settings` service matching `@deepseek-ai/dsh-settings` public contract for the
 * `agent-default-model` row: `describe({redactSecrets})` -> the row with resolved value, base layer and
 * explicit user layer; `mutate` updates the user layer. `user` is the explicitly saved selection (null
 * for a fresh child still on its base default).
 */
export function fakeChildSettings({
  namespacePresent = true,
  base = { provider: 'fbtest-base-provider', model: 'fbtest-base-model' },
  user = null,
  revision = 7,
  failDescribe = false,
} = {}) {
  let currentBase = base === null ? null : { ...base }
  let currentUser = user === null ? null : { ...user }
  let currentRevision = revision
  const calls = { describe: [], mutate: [] }
  const userView = () => (currentUser === null ? {} : { ...currentUser })
  const valueView = () => ({ ...(currentBase ?? {}), ...userView() })
  const schema = { type: 'object', dict: { provider: { type: 'string' }, model: { type: 'string' }, reasoningEffort: { type: 'string' } } }
  return {
    calls,
    get base() { return currentBase === null ? null : { ...currentBase } },
    get user() { return currentUser === null ? null : { ...currentUser } },
    get revision() { return currentRevision },
    /** Marks `selection` as the explicitly saved user-layer default (null: back to the base default). */
    setUser(selection) {
      currentUser = selection === null ? null : { ...selection }
      currentRevision += 1
    },
    async describe(opts) {
      calls.describe.push(opts)
      if (failDescribe) throw new Error('fbtest describe failed')
      return namespacePresent
        ? [{
            ns: CHILD_MODEL_CONTRACT.settingsNamespace,
            autoGenerate: false,
            schema,
            value: valueView(),
            base: currentBase === null ? {} : currentBase,
            user: userView(),
            applies: 'live',
            secrets: [],
            revision: currentRevision,
          }]
        : []
    },
    async mutate(ns, ops, expectedRevision) {
      calls.mutate.push({ ns, ops, expectedRevision })
      if (!namespacePresent || ns !== CHILD_MODEL_CONTRACT.settingsNamespace) {
        throw new Error('unknown namespace: ' + ns)
      }
      if (expectedRevision !== undefined && expectedRevision !== currentRevision) {
        throw new Error('revision conflict')
      }
      for (const op of ops) {
        if (Array.isArray(op.path) && op.path.length === 1 && ['provider', 'model', 'reasoningEffort'].includes(op.path[0])) {
          const next = currentUser === null ? {} : { ...currentUser }
          if (op.op === 'set') next[op.path[0]] = op.value
          else delete next[op.path[0]]
          currentUser = next
        }
      }
      currentRevision += 1
      return { ok: true, revision: currentRevision }
    },
  }
}

/**
 * Fake DSH child `agentDefaultModel` service: `currentSelection()` answers the live default,
 * `saveSelection(next)` persists the explicit user layer (through the fake settings) and keeps it as
 * the current selection. Options inject save failures or a currentSelection verification mismatch.
 */
export function fakeDefaultModel(settings, { failSave = false, verifyMismatch = null } = {}) {
  const base = settings.base ?? { provider: 'fbtest-base-provider', model: 'fbtest-base-model' }
  let current = settings.user === null ? { ...base } : { ...settings.user }
  const calls = { saveSelection: [] }
  return {
    calls,
    currentSelection: () => ({ ...current }),
    async saveSelection(next) {
      calls.saveSelection.push({ ...next })
      if (failSave) throw new Error('fbtest saveSelection failed')
      if (verifyMismatch !== null) { current = { ...verifyMismatch }; return }
      current = { ...next }
      settings.setUser(next)
    },
  }
}

/**
 * Invoke registered onboarding HTTP routes directly via `routeContext`.
 * Implements DSH's `ctx.connection.admit({ headers })` contract by default
 * (pass `{ withAdmission: false }` to test fail-closed behavior when absent).
 */
export async function onboardingRoutesWorld(sdk, onboarding, { withAdmission = true } = {}) {
  const { registerOnboardingRoutes, ONBOARDING_ROUTE } = await onboardingRoutesModule(sdk)
  const rc = routeContext()
  if (withAdmission) {
    rc.ctx.connection.admit = ({ headers } = {}) => {
      const readHeader = (name) => (typeof headers?.get === 'function' ? headers.get(name) : headers?.[name])
      const origin = readHeader('origin')
      const host = readHeader('host')
      if (!origin) return { peer: {} }
      try {
        return new URL(origin).host === host ? { peer: {} } : { rejection: HTTP.forbidden }
      } catch {
        return { rejection: HTTP.forbidden }
      }
    }
  }
  registerOnboardingRoutes(rc.ctx, onboarding)

  async function call(method, routePath, {
    body,
    headers = {},
    host = HTTP.host,
    origin = HTTP.origin,
    secFetchSite = 'same-origin',
  } = {}) {
    const route = rc.routes.find((r) => r.path === routePath)
    assert.ok(route, `route not registered: ${routePath}; registered: ${rc.routes.map((r) => r.path).join(', ')}`)
    const reqHeaders = { host }
    if (origin !== undefined) reqHeaders.origin = origin
    if (secFetchSite !== undefined) reqHeaders['sec-fetch-site'] = secFetchSite
    if (body !== undefined) reqHeaders['content-type'] = 'application/json'
    Object.assign(reqHeaders, headers)
    const rawBody = body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body))
    const request = new Request(`http://${host}${routePath}`, {
      method,
      headers: reqHeaders,
      ...(rawBody === undefined ? {} : { body: rawBody }),
    })
    const response = await route.fetch(request)
    const text = await response.text()
    return { status: response.status, json: parseJson(text), headers: response.headers, text }
  }

  return { call, routes: rc.routes, ONBOARDING_ROUTE }
}