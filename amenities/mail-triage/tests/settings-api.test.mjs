import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeConfig } from '../src/config-values.js'
import { mountSettings } from '../src/settings.js'
import { gate, MAIL, OTHER_MODEL, OTHER_PROVIDER, OWNER_DEFAULTS, PRIMARY, world, ZONE } from './fixtures.mjs'
import { CATALOG, DENIED, ENDPOINT, fakeLlm, fakeOwnerConnection, hostedRow, OWNER_BROWSER, RESUME_ENDPOINT } from './host.mjs'

const CASE = { timeout: 5_000 }
const POLL = Object.freeze({ defaultSeconds: 30, minSeconds: 15, maxSeconds: 600 })
const MODE = Object.freeze({ off: 'off', shadow: 'shadow', live: 'live' })
const DIGEST_UPDATED = '08:15'
const STATUS_VIEW = '?view=status'
const BINDING = Object.freeze({ host: MAIL.binding.host, user: MAIL.sender, credentialRef: 'FIXTURE_CREDENTIAL', timeZone: ZONE.utc })
const SECRET = Object.freeze({ stored: 'SYNTHETIC_RESOLVED_CREDENTIAL', submitted: 'SYNTHETIC_SUBMITTED_PASSWORD' })
const routeKey = ({ provider, model }) => provider + '/' + model

/** The settings route mounted directly on a disk-backed account store. */
async function settingsFixture(t, resumeWake) {
  const w = await world(t)
  const sdk = fakeLlm()
  const config = normalizeConfig({ timeZone: ZONE.utc })
  const http = fakeOwnerConnection()
  let dispose
  function mount() {
    dispose = mountSettings({ ...sdk.ctx, connection: http.connection }, { config, store: w.store, effectiveMode: () => w.shadow.status().mode, resumeWake })
    assert.equal(http.route.path, ENDPOINT)
    assert.deepEqual(new Set(http.route.methods), new Set(['GET', 'POST']))
  }
  mount()
  t.after(() => dispose?.())
  const { request } = http
  const s = {
    ...sdk,
    request,
    async get(query) {
      const { status, headers, body } = await request(undefined, { query })
      assert.equal(status, 200)
      assert.match(headers.get('cache-control'), /no-store/i)
      assert.equal(body.ok, true)
      return body
    },
    async save(previous, changes) {
      const { status, body } = await request({ ...previous, ...changes })
      assert.equal(status, 200, JSON.stringify(body))
      assert.equal(body.ok, true)
      return body.settings
    },
    async restart() { dispose(); await w.reopen(); mount() },
  }
  return s
}

const consented = { route: PRIMARY, excerptConsent: true }
const live = { mode: MODE.live, wakeConsent: true }
const unpreparable = (route) => (s) => {
  s.controls.onPrepare = (config) => { if (routeKey(config) === routeKey(route)) throw new Error('Synthetic unavailable model') }
}
// [label, earlier owner saves, attempted change (or a payload built from the saved history), refusal code or null for success, setup]
const CONSENT = Object.freeze([
  ['a route without excerpt consent', [], { route: PRIMARY, excerptConsent: false }, 'excerpt-consent-required'],
  ['consent for the exact route', [], consented, null],
  ['a different model without fresh consent', [consented], { route: OTHER_MODEL, excerptConsent: false }, 'excerpt-consent-required'],
  ['a different model with fresh consent', [consented], { route: OTHER_MODEL, excerptConsent: true }, null],
  ['a different provider without fresh consent', [consented], { route: OTHER_PROVIDER, excerptConsent: false }, 'excerpt-consent-required'],
  ['a different provider with fresh consent', [consented], { route: OTHER_PROVIDER, excerptConsent: true }, null],
  ['Live without wake-header consent', [consented], { mode: MODE.live }, 'wake-consent-required'],
  ['Live with wake-header consent', [consented], live, null],
  ['revoking excerpt consent', [consented], { excerptConsent: false }, null],
  ['revoking wake-header consent', [consented, live], { wakeConsent: false }, null],
  ['a stale write restoring wake consent', [consented, live, { wakeConsent: false }], (saved) => saved.at(-2), 'revision-conflict'],
  ['a listed route that cannot be prepared, with no fallback', [], { route: OTHER_PROVIDER, excerptConsent: true }, 'route-unavailable', unpreparable(OTHER_PROVIDER)],
])

for (const [label, earlier, attempt, code, setup] of CONSENT) {
  test('consent decision: ' + label + ' → ' + (code ?? 'saved durably'), CASE, async (t) => {
    const s = await settingsFixture(t)
    setup?.(s)
    const saved = [(await s.get()).settings]
    for (const changes of earlier) saved.push(await s.save(saved.at(-1), changes))
    const payload = typeof attempt === 'function' ? attempt(saved) : { ...saved.at(-1), ...attempt }
    const { status, body } = await s.request(payload)
    if (code) {
      assert.ok(status >= 400, JSON.stringify(body))
      assert.equal(body.code, code)
      assert.deepEqual((await s.get()).settings, saved.at(-1), 'a refused write leaves owner settings unchanged')
      if (setup) assert.ok(s.calls.prepares.length > 0 && s.calls.prepares.every((route) => routeKey(route) === routeKey(payload.route)))
    } else {
      assert.equal(status, 200, JSON.stringify(body))
      assert.deepEqual(body.settings, { ...payload, revision: payload.revision + 1 })
      await s.restart()
      const reread = await s.get()
      assert.deepEqual(reread.settings, body.settings)
      assert.equal(reread.routeAvailable, body.settings.route !== null)
    }
    assert.deepEqual(s.calls.streams, [], 'saving or revoking selection is metadata-only')
  })
}

test('owner gets the full child catalog with an external disclosure before selecting any model', async (t) => {
  const s = await settingsFixture(t)
  const { settings, catalog } = await s.get()
  assert.partialDeepStrictEqual(settings, { revision: 0, mode: MODE.shadow, route: null, excerptConsent: false, wakeConsent: false, digestTime: OWNER_DEFAULTS.digestTime })
  assert.equal(catalog.status, 'ready')
  assert.deepEqual(new Set(catalog.providers.map(({ id }) => id)), new Set(Object.keys(CATALOG)))
  for (const { id, models } of catalog.providers) {
    assert.deepEqual(new Set(models.map((m) => m.id)), new Set(CATALOG[id].models))
    assert.ok(models.every(({ disclosure }) => /external/i.test(disclosure)))
  }
  assert.deepEqual(s.calls.streams, [], 'catalog metadata does not send mail')
})

test('the status view omits the catalog yet reports whether the saved route is still available, without fallback', async (t) => {
  const s = await settingsFixture(t)
  const saved = await s.save((await s.get()).settings, consented)
  const lists = s.calls.providerLists
  const view = await s.get(STATUS_VIEW)
  assert.equal(view.catalog, undefined)
  assert.equal(s.calls.providerLists, lists, 'the status view does not list providers')
  assert.deepEqual([view.settings, view.routeAvailable], [saved, true])
  s.controls.unavailable.add(routeKey(PRIMARY))
  const vanished = await s.get(STATUS_VIEW)
  assert.deepEqual([vanished.settings, vanished.routeAvailable], [saved, false], 'a vanished route is retained, not replaced')
  assert.ok(s.calls.prepares.every((route) => routeKey(route) === routeKey(PRIMARY)))
  assert.deepEqual(s.calls.streams, [])
})

test('a cross-origin owner request or missing origin evidence cannot change consent', async (t) => {
  const s = await settingsFixture(t)
  const { settings } = await s.get()
  for (const browser of [{ origin: 'https://fixture-other.example.test', 'sec-fetch-site': 'cross-site' }, {}, { 'sec-fetch-site': OWNER_BROWSER['sec-fetch-site'] }]) {
    assert.equal((await s.request({ ...settings, ...consented }, { browser })).status, DENIED)
    assert.deepEqual((await s.get()).settings, settings)
  }
})

test('wake Resume is an explicit separate same-origin action and does not change settings', CASE, async (t) => {
  const completed = gate()
  let releases = 0
  const s = await settingsFixture(t, async () => { releases++; await completed.hold() })
  const { settings } = await s.get()
  const path = RESUME_ENDPOINT
  assert.equal((await s.request({}, { path, browser: {} })).status, DENIED)
  assert.ok((await s.request({ mode: MODE.live }, { path })).status >= 400)
  assert.equal(releases, 0, 'unauthorized or unexpected requests cannot release the Stop latch')
  let responded = false
  const request = s.request({}, { path }).then((response) => { responded = true; return response })
  try {
    await completed.entered
    assert.equal(responded, false, 'successful response must await the Stop latch action')
  } finally { completed.release() }
  const response = await request
  assert.deepEqual([response.status, response.body], [200, { ok: true }])
  assert.equal(releases, 1)
  assert.deepEqual((await s.get()).settings, settings)
})

/** The settings route of a hosted row; no response may ever carry a credential. */
async function hostedSettings(t, config) {
  const row = hostedRow(t, { config, credential: SECRET.stored, ports: {
    createImap: () => ({ snapshot: async () => ({ uidNext: 1, uidValidity: MAIL.epoch }), close: async () => {} }),
  } })
  await row.start()
  async function request(payload) {
    const response = await row.http.request(payload)
    const text = JSON.stringify(response.body)
    for (const secret of Object.values(SECRET)) assert.ok(!text.includes(secret), 'settings response must not expose a literal secret')
    return response
  }
  async function read() {
    const { status, body } = await request()
    assert.equal(status, 200, JSON.stringify(body))
    return body
  }
  return {
    read, restart: row.restart,
    async write(previous, changes) {
      const { status, body } = await request({ ...previous, ...changes })
      assert.equal(status, 200, JSON.stringify(body))
      return body.settings
    },
    async reject(previous, changes) {
      const { status, body } = await request({ ...previous, ...changes })
      assert.ok(status >= 400 && status < 500 && body.ok === false, JSON.stringify({ status, body }))
      assert.deepEqual((await read()).settings, previous, 'rejected settings must not change the saved state')
    },
  }
}

test('an unbound row stays effectively Off, refuses Live, and keeps validated edits after reload', CASE, async (t) => {
  const ui = await hostedSettings(t, {})
  const initial = await ui.read()
  const defaults = initial.settings
  assert.equal(initial.effectiveMode, MODE.off)
  assert.ok(initial.status && typeof initial.status === 'object')
  assert.deepEqual(defaults, { revision: 0, mode: MODE.shadow, route: null, excerptConsent: false, wakeConsent: false,
    pollIntervalSeconds: POLL.defaultSeconds, digestTime: OWNER_DEFAULTS.digestTime, timeZone: null,
    digestEnabled: false, quietHours: OWNER_DEFAULTS.quietHours, alwaysWakeSenders: [] })
  const edits = { pollIntervalSeconds: POLL.maxSeconds, digestEnabled: true, digestTime: DIGEST_UPDATED, timeZone: ZONE.newYork }
  await ui.reject(defaults, { ...edits, pollIntervalSeconds: POLL.maxSeconds + 1 })
  const saved = await ui.write(defaults, edits)
  assert.partialDeepStrictEqual(saved, edits)
  await ui.reject(saved, { quietHours: { ...OWNER_DEFAULTS.quietHours, enabled: true } })
  await ui.reject(saved, { alwaysWakeSenders: [MAIL.sender] })
  const consentedRoute = await ui.write(saved, consented)
  await ui.reject(consentedRoute, live)
  await ui.restart()
  const reopened = await ui.read()
  assert.deepEqual(reopened.settings, consentedRoute)
  assert.equal(reopened.effectiveMode, MODE.off)
})

test('a bound row never exposes credentials and refuses literal passwords and unknown configuration', CASE, async (t) => {
  const ui = await hostedSettings(t, BINDING)
  const { settings } = await ui.read()
  const change = { pollIntervalSeconds: POLL.minSeconds }
  await ui.reject(settings, { ...change, password: SECRET.submitted })
  await ui.reject(settings, { ...change, unknownSetting: true })
  await ui.reject(settings, { pollIntervalSeconds: POLL.minSeconds - 1 })
  const saved = await ui.write(settings, change)
  assert.equal(saved.pollIntervalSeconds, POLL.minSeconds)
  assert.deepEqual((await ui.read()).settings, saved)
})
