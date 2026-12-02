import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { applyWith } from '../index.js'
import { MAIL, ZONE } from './fixtures.mjs'
import { fakeOwnerConnection } from './phase2-http.mjs'
import { fakeLlm, OTHER_PROVIDER, PRIMARY } from './phase2-llm.mjs'

const CASE = { timeout: 5_000 }
const POLL = { defaultSeconds: 30, minSeconds: 15, maxSeconds: 600 }
const MODE = { off: 'off', shadow: 'shadow', live: 'live' }
const DIGEST = { defaultTime: '09:00', updatedTime: '08:15' }
const QUIET = { enabled: true, from: '22:00', to: '07:00' }
const BINDING = { host: 'fixture.example.test', user: MAIL.sender, credentialRef: 'FIXTURE_CREDENTIAL', timeZone: ZONE.utc }
const SECRET = { stored: 'SYNTHETIC_RESOLVED_CREDENTIAL', submitted: 'SYNTHETIC_SUBMITTED_PASSWORD' }

async function settingsUi(t, config = {}) {
  const home = await mkdtemp('/tmp/mail-triage-settings-ui-')
  const http = fakeOwnerConnection()
  const sdk = fakeLlm()
  const disposers = []
  async function stop() {
    for (const dispose of disposers.splice(0).reverse()) await dispose()
  }
  t.after(async () => {
    try { await stop() } finally { await rm(home, { recursive: true, force: true }) }
  })
  async function start() {
    const ready = new Set()
    const { promise: mounted, resolve: onMounted } = Promise.withResolvers()
    const connection = { ...http.connection, fetch: {
      register(route) {
        const dispose = http.connection.fetch.register(route)
        if (http.route) onMounted()
        return dispose
      },
    } }
    const services = {
      llm: sdk.llm,
      fishballInstance: { apiVersion: 2, manager: {
        apiVersion: 2,
        registerSetup: () => () => {},
        sessionId: () => 'fixture-manager',
        registerMailWakePolicy: () => () => {},
        notify: () => assert.fail('settings requests must not wake Fishball'),
      } },
      nativeRuntime: { hostId: 'fixture-host', instanceId: 'fixture-child' },
      profileContext: { home },
      credentials: { resolve: async () => ({ value: SECRET.stored }) },
      appReady: { onReady(callback) { ready.add(callback); return () => ready.delete(callback) } },
    }
    const ctx = {
      connection,
      get: (name) => services[name],
      on: () => () => {},
      effect(factory) { disposers.push(factory()) },
      logger: () => ({ info() {}, warn() {}, error() {} }),
    }
    await applyWith(ctx, config, {
      createImap: () => ({
        snapshot: async () => ({ uidNext: 1, uidValidity: MAIL.epoch }),
        close: async () => {},
      }),
    })
    for (const callback of [...ready]) await callback()
    // Hosted readiness starts asynchronous setup; wait for the public route, not a sleep.
    await mounted
  }
  await start()
  async function request(payload) {
    const response = await http.request(payload)
    const text = JSON.stringify(response.body)
    for (const secret of Object.values(SECRET)) {
      assert.ok(!text.includes(secret), 'settings response must not expose a literal secret')
    }
    return response
  }
  async function read() {
    const { status, body } = await request()
    assert.equal(status, 200, JSON.stringify(body))
    assert.equal(body.ok, true)
    return body
  }
  return {
    calls: sdk.calls, controls: sdk.controls, read,
    async write(previous, changes) {
      const { status, body } = await request({ ...previous, ...changes })
      assert.equal(status, 200, JSON.stringify(body))
      assert.equal(body.ok, true)
      return body.settings
    },
    async reject(previous, changes, code) {
      const { status, body } = await request({ ...previous, ...changes })
      assert.ok(status >= 400 && status < 500, JSON.stringify({ status, body }))
      assert.equal(body.ok, false)
      if (code) assert.equal(body.code, code)
      assert.deepEqual((await read()).settings, previous, 'rejected settings must not change the saved state')
    },
    async restart() { await stop(); await start() },
  }
}

test('unconfigured settings stay effectively Off and retain validated edits after reload', CASE, async (t) => {
  const ui = await settingsUi(t)
  const initial = await ui.read()
  const defaults = initial.settings
  assert.equal(initial.effectiveMode, MODE.off)
  assert.ok(initial.status && typeof initial.status === 'object')
  assert.partialDeepStrictEqual(defaults, {
    mode: MODE.shadow, route: null, excerptConsent: false, wakeConsent: false,
    pollIntervalSeconds: POLL.defaultSeconds, digestEnabled: false, digestTime: DIGEST.defaultTime,
    quietHours: { enabled: false },
  })
  assert.deepEqual(defaults.alwaysWakeSenders, [])

  const edits = {
    pollIntervalSeconds: POLL.maxSeconds, digestEnabled: true, digestTime: DIGEST.updatedTime,
    timeZone: ZONE.newYork, quietHours: QUIET,
  }
  await ui.reject(defaults, { ...edits, pollIntervalSeconds: POLL.maxSeconds + 1 })
  const saved = await ui.write(defaults, { ...edits, alwaysWakeSenders: [MAIL.sender, MAIL.sender] })
  assert.partialDeepStrictEqual(saved, edits)
  assert.deepEqual(saved.alwaysWakeSenders, [MAIL.sender])
  await ui.restart()
  const reopened = await ui.read()
  assert.deepEqual(reopened.settings, saved)
  assert.equal(reopened.effectiveMode, MODE.off)
})

test('changing external routes requires confirmation; a vanished route is retained without fallback', CASE, async (t) => {
  const ui = await settingsUi(t)
  const { settings: defaults } = await ui.read()
  const first = await ui.write(defaults, { route: PRIMARY, excerptConsent: true, timeZone: ZONE.utc })
  await ui.reject(first, { route: OTHER_PROVIDER, excerptConsent: false }, 'excerpt-consent-required')
  const saved = await ui.write(first, { route: OTHER_PROVIDER, excerptConsent: true })
  assert.deepEqual(saved.route, OTHER_PROVIDER)
  assert.equal(saved.excerptConsent, true)
  assert.equal(saved.wakeConsent, false)
  assert.equal((await ui.read()).routeAvailable, true)
  await ui.reject(saved, { mode: MODE.live, wakeConsent: true })

  ui.controls.unavailable.add(OTHER_PROVIDER.provider + '/' + OTHER_PROVIDER.model)
  ui.controls.onPrepare = ({ provider, model }) => {
    if (provider === OTHER_PROVIDER.provider && model === OTHER_PROVIDER.model) throw new Error('Synthetic unavailable route')
  }
  const unavailable = await ui.read()
  assert.equal(unavailable.routeAvailable, false)
  assert.deepEqual(unavailable.settings, saved)
  assert.deepEqual(ui.calls.streams, [], 'settings never send mail to either route')
})

test('settings do not expose credentials or accept literal passwords and unknown configuration', CASE, async (t) => {
  const ui = await settingsUi(t, BINDING)
  const { settings } = await ui.read()
  const change = { pollIntervalSeconds: POLL.minSeconds }
  await ui.reject(settings, { ...change, password: SECRET.submitted })
  await ui.reject(settings, { ...change, unknownSetting: true })
  const saved = await ui.write(settings, change)
  assert.equal(saved.pollIntervalSeconds, POLL.minSeconds)
  assert.deepEqual((await ui.read()).settings, saved)
})
