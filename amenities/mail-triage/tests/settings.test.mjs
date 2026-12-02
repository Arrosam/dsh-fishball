import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeConfig } from '../src/config-values.js'
import { mountSettings } from '../src/settings.js'
import { gate, world, ZONE } from './fixtures.mjs'
import { CATALOG, fakeLlm, OTHER_MODEL, OTHER_PROVIDER, PRIMARY } from './phase2-llm.mjs'
import { DENIED, ENDPOINT, fakeOwnerConnection, OWNER_BROWSER } from './phase2-http.mjs'

const DEFAULTS = { revision: 0, digestTime: '09:00' }
const RESUME_ENDPOINT = '/api/fishball/mail-triage/resume'

async function settingsFixture(t, resumeWake) {
  const w = await world(t)
  const sdk = fakeLlm()
  const config = normalizeConfig({ timeZone: ZONE.utc })
  const http = fakeOwnerConnection()
  let dispose
  function mount() {
    const ctx = { ...sdk.ctx, connection: http.connection }
    dispose = mountSettings(ctx, { config, store: w.store, effectiveMode: () => w.shadow.status().mode, resumeWake })
    assert.equal(http.route.path, ENDPOINT)
    assert.deepEqual(new Set(http.route.methods), new Set(['GET', 'POST']))
  }
  mount()
  t.after(() => dispose?.())
  const { request } = http
  return {
    ...sdk,
    request,
    async get() {
      const { status, headers, body } = await request()
      assert.equal(status, 200)
      assert.match(headers.get('cache-control'), /no-store/i)
      assert.equal(body.ok, true)
      return body
    },
    async restart() { dispose(); await w.reopen(); mount() },
  }
}

async function save(s, previous, changes) {
  const { status, body } = await s.request({ ...previous, ...changes })
  assert.equal(status, 200, JSON.stringify(body))
  assert.equal(body.ok, true)
  return body.settings
}

async function reject(s, previous, changes, code) {
  const { status, body } = await s.request({ ...previous, ...changes })
  assert.ok(status >= 400, JSON.stringify(body))
  assert.equal(body.code, code)
  assert.deepEqual((await s.get()).settings, previous, 'a refused write leaves owner settings unchanged')
}

test('owner gets the full child catalog with an external disclosure before selecting any model', async (t) => {
  const s = await settingsFixture(t)
  const { settings, catalog } = await s.get()
  assert.equal(settings.revision, DEFAULTS.revision)
  assert.equal(settings.mode, 'shadow')
  assert.equal(settings.route, null)
  assert.equal(settings.excerptConsent, false)
  assert.equal(settings.wakeConsent, false)
  assert.equal(settings.digestTime, DEFAULTS.digestTime)
  assert.equal(catalog.status, 'ready')
  assert.deepEqual(new Set(catalog.providers.map(({ id }) => id)), new Set(Object.keys(CATALOG)))
  for (const { id, models } of catalog.providers) {
    assert.deepEqual(new Set(models.map((m) => m.id)), new Set(CATALOG[id].models))
    assert.ok(models.every(({ disclosure }) => /external/i.test(disclosure)))
  }
  assert.deepEqual(s.calls.streams, [], 'catalog metadata does not send mail')
})

test('owner must check consent for the exact provider and model; consent can be revoked durably', async (t) => {
  const s = await settingsFixture(t)
  let { settings } = await s.get()
  for (const route of [PRIMARY, OTHER_MODEL, OTHER_PROVIDER]) {
    await reject(s, settings, { route, excerptConsent: false }, 'excerpt-consent-required')
    settings = await save(s, settings, { route, excerptConsent: true })
    assert.deepEqual(settings.route, route)
    assert.equal(settings.excerptConsent, true)
    assert.equal((await s.get()).routeAvailable, true)
  }
  settings = await save(s, settings, { excerptConsent: false })
  await s.restart()
  assert.deepEqual((await s.get()).settings, settings)
  assert.equal(settings.excerptConsent, false)
  assert.deepEqual(s.calls.streams, [], 'saving or revoking selection is metadata-only')
})

test('excerpt consent and wake-header consent are separate; a stale write cannot restore either', async (t) => {
  const s = await settingsFixture(t)
  const { settings: defaults } = await s.get()
  const shadow = await save(s, defaults, { route: PRIMARY, excerptConsent: true })
  await reject(s, shadow, { mode: 'live' }, 'wake-consent-required')
  const live = await save(s, shadow, { mode: 'live', wakeConsent: true })
  assert.equal(live.mode, 'live')
  assert.equal(live.wakeConsent, true)
  const revoked = await save(s, live, { wakeConsent: false })
  assert.equal(revoked.wakeConsent, false)
  const stale = await s.request(live)
  assert.ok(stale.status >= 400)
  assert.equal(stale.body.code, 'revision-conflict')
  await s.restart()
  assert.deepEqual((await s.get()).settings, revoked)
  assert.deepEqual(s.calls.streams, [])
})

test('a cross-origin owner request or missing origin evidence cannot change consent', async (t) => {
  const s = await settingsFixture(t)
  const { settings } = await s.get()
  const selection = { ...settings, route: PRIMARY, excerptConsent: true }
  for (const browser of [{ origin: 'https://fixture-other.example.test', 'sec-fetch-site': 'cross-site' }, {}, { 'sec-fetch-site': OWNER_BROWSER['sec-fetch-site'] }]) {
    assert.equal((await s.request(selection, { browser })).status, DENIED)
    assert.deepEqual((await s.get()).settings, settings)
  }
})

test('an unavailable catalog entry remains visible but cannot authorize a fallback route', async (t) => {
  const s = await settingsFixture(t)
  s.controls.onPrepare = ({ provider, model }) => {
    if (provider === OTHER_PROVIDER.provider && model === OTHER_PROVIDER.model) throw new Error('Synthetic unavailable model')
  }
  const { settings, catalog } = await s.get()
  assert.ok(catalog.providers.some(({ id, models }) => id === OTHER_PROVIDER.provider && models.some(({ id }) => id === OTHER_PROVIDER.model)))
  await reject(s, settings, { route: OTHER_PROVIDER, excerptConsent: true }, 'route-unavailable')
  assert.deepEqual(s.calls.prepares.map(({ provider, model }) => ({ provider, model })), [OTHER_PROVIDER])
  assert.deepEqual(s.calls.streams, [])
})

test('wake Resume is an explicit separate same-origin action and does not change settings', { timeout: 5_000 }, async (t) => {
  const completed = gate()
  let releases = 0
  const s = await settingsFixture(t, async () => { releases++; await completed.hold() })
  const { settings } = await s.get()
  const path = RESUME_ENDPOINT
  assert.equal((await s.request({}, { path, browser: {} })).status, DENIED)
  assert.ok((await s.request({ mode: 'live' }, { path })).status >= 400)
  assert.equal(releases, 0, 'unauthorized or unexpected requests cannot release the Stop latch')
  let responded = false
  const request = s.request({}, { path }).then((response) => { responded = true; return response })
  try {
    await Promise.race([completed.entered, request.then(() => assert.fail('Resume responded before invoking the callback'))])
    assert.equal(responded, false, 'successful response must await the Stop latch action')
  } finally { completed.release() }
  const response = await request
  assert.equal(response.status, 200)
  assert.deepEqual(response.body, { ok: true })
  assert.equal(releases, 1)
  assert.deepEqual((await s.get()).settings, settings)
})
