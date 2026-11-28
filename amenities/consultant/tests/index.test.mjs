// index.js wiring with a fake Cordis ctx: the plugin identity, no storage/connection injects, and
// apply following a fishballInstance (apiVersion 2) whose manager setup registers consultant_ask.
import assert from 'node:assert/strict'
import test from 'node:test'
import './support/sdk.mjs'
import { fakeAgentCtx } from './support/fakes.mjs'

const entry = await import('../index.js')

const NAME = 'fishball-consultant'
const SERVICE = 'fishballInstance'
const API_VERSION = 2
const OTHER_API_VERSION = 1
const TOOL_NAME = 'consultant_ask'
const RETIRED_INJECTS = Object.freeze(['storage', 'storageDomain', 'connection'])
const MODEL = Object.freeze({ provider: 'review-provider', model: 'review-model' })

/** A fake row ctx offering services by name, recording listeners, effects and setups. */
function fakeRowCtx(services) {
  const setups = []
  const listeners = []
  // Cordis loggers are callable (ctx.logger(name)) and carry level methods; the fake is both.
  const logger = Object.assign(() => logger, { warn() {}, info() {}, debug() {}, error() {} })
  const ctx = {
    get: (name) => services[name],
    on(event, fn) { listeners.push({ event, fn }); return () => {} },
    effect(fn) { fn(); return () => {} },
    logger,
  }
  return { ctx, setups, listeners }
}

const instanceOf = (setups, apiVersion = API_VERSION) => ({
  apiVersion,
  manager: { registerSetup(id, fn) { setups.push({ id, fn }); return () => {} } },
})

const asArray = (inject) => (Array.isArray(inject) ? inject : Object.keys(inject ?? {}))

test('EP: the entry exports name fishball-consultant, Config and apply', () => {
  assert.equal(entry.name, NAME)
  assert.ok(entry.Config)
  assert.equal(typeof entry.apply, 'function')
})

test('EP: inject is absent or names none of storage, storageDomain, connection', () => {
  const injected = asArray(entry.inject)
  for (const name of RETIRED_INJECTS) assert.ok(!injected.includes(name), name)
})

test('ST: with an apiVersion 2 instance, apply registers one setup that mounts consultant_ask', async () => {
  const setups = []
  const { ctx } = fakeRowCtx({ [SERVICE]: instanceOf(setups) })
  await entry.apply(ctx, { model: MODEL })
  assert.deepEqual(setups.map((s) => s.id), [NAME])
  const host = fakeAgentCtx({ order: undefined })
  await setups[0].fn(host.agentCtx)
  assert.deepEqual(host.tools.map((t) => t.name), [TOOL_NAME])
})

test('DT: an instance of another apiVersion, or none, gets no setup', async () => {
  for (const make of [() => ({}), (setups) => ({ [SERVICE]: instanceOf(setups, OTHER_API_VERSION) })]) {
    const setups = []
    const { ctx } = fakeRowCtx(make(setups))
    await entry.apply(ctx, { model: MODEL })
    assert.deepEqual(setups, [])
  }
})
