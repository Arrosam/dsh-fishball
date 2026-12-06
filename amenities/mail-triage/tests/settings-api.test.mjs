import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeConfig } from '../src/config-values.js'
import { mountSettings } from '../src/settings.js'
import { gate, OTHER_MODEL, OWNER_DEFAULTS, ownerSettings, PRIMARY, SETTINGS_KEYS, TIMEOUT, world, ZONE } from './fixtures.mjs'
import { CATALOG, DENIED, ENDPOINT, fakeLlm, fakeOwnerConnection, hostedRow, OWNER_BROWSER, RESUME_ENDPOINT } from './host.mjs'
import { fakeDeadlines, observe } from './support/deadlines.mjs'

const CASE = { timeout: 5_000 }
const POLL = Object.freeze({ defaultSeconds: 30, minSeconds: 15, maxSeconds: 600, edited: 45 })
const HTTP = Object.freeze({ ok: 200, invalid: 400, conflict: 409 })
const CODE = Object.freeze({ invalid: 'invalid-settings', route: 'route-unavailable', conflict: 'revision-conflict' })
const CONFIGURED_TIMEOUT = 300
const SAVED_TIMEOUT = 45
const DIGEST_UPDATED = '08:15'
const STATUS_VIEW = '?view=status'
const SETTINGS_DEADLINE_MS = 30_000
const SUBMITTED_PASSWORD = 'SYNTHETIC_SUBMITTED_PASSWORD'
const routeKey = ({ provider, model }) => provider + '/' + model
const without = (key) => (settings) => Object.fromEntries(Object.entries(settings).filter(([name]) => name !== key))
/** Saved before the case: ON or OFF with the primary model (no timeout key, as a migrated record). */
const SAVED = Object.freeze({ on: ownerSettings(), off: ownerSettings({ enabled: false }) })

/** The settings route mounted directly on a disk-backed account store holding `saved`, for row config `config`. */
async function settingsFixture(t, { config = {}, saved, resumeWake } = {}) {
  const w = await world(t, { owner: null })
  if (saved) await w.store.change((draft) => { draft.ownerSettings = saved })
  const sdk = fakeLlm()
  const http = fakeOwnerConnection()
  let dispose
  function mount() {
    dispose = mountSettings({ ...sdk.ctx, connection: http.connection }, { config: normalizeConfig(config), store: w.store, resumeWake })
    assert.deepEqual([http.route.path, new Set(http.route.methods)], [ENDPOINT, new Set(['GET', 'POST'])])
  }
  mount()
  t.after(() => dispose?.())
  return {
    ...sdk,
    request: http.request,
    /** Every llm metadata call so far: a route probe lists or prepares the model. */
    llmCalls: () => sdk.calls.providerLists + sdk.calls.modelLists.length + sdk.calls.prepares.length,
    unavailable(route) { sdk.controls.unavailable.add(routeKey(route)) },
    async get(query) {
      const { status, headers, body } = await http.request(undefined, { query })
      assert.deepEqual([status, body.ok, /no-store/i.test(headers.get('cache-control'))], [HTTP.ok, true, true])
      return body
    },
    async restart() { dispose(); await w.reopen(); mount() },
  }
}

// TT-06 / TT-08: saved owner value ▸ row config ▸ 120; a record saved before the timeout existed resolves like nothing saved (TT-03:
// nothing saved, the row config's value, in plugin-lifecycle TT-01).
for (const [id, label, saved, config, seconds] of [
  ['TT-06', 'saved without the key, no row config', SAVED.on, {}, TIMEOUT.defaultSeconds],
  ['TT-06', 'saved without the key, row config 300', SAVED.on, { modelTimeoutSeconds: CONFIGURED_TIMEOUT }, CONFIGURED_TIMEOUT],
  ['TT-06', 'saved 45, no row config', ownerSettings({ modelTimeoutSeconds: SAVED_TIMEOUT }), {}, SAVED_TIMEOUT],
  ['TT-06', 'saved 45, row config 300', ownerSettings({ modelTimeoutSeconds: SAVED_TIMEOUT }), { modelTimeoutSeconds: CONFIGURED_TIMEOUT }, SAVED_TIMEOUT],
]) {
  test(id + ' model timeout precedence: ' + label + ' → GET shows ' + seconds, CASE, async (t) => {
    const s = await settingsFixture(t, { config, saved })
    assert.equal((await s.get()).settings.modelTimeoutSeconds, seconds)
  })
}

// TS-03 / TT-05 / TS-12: shapes and values refused with 400 invalid-settings (changes, or a function of the served settings).
const REFUSED = [
  ['TS-03', 'with the v1 key mode', { mode: 'live' }],
  ['TS-03', 'with the v1 key excerptConsent', { excerptConsent: true }],
  ['TS-03', 'with the v1 key wakeConsent', { wakeConsent: true }],
  ['TS-03', 'the v1 shape of an old page', (settings) => ({ ...without('enabled')(without('modelTimeoutSeconds')(settings)), mode: 'live', excerptConsent: true, wakeConsent: true })],
  ['TS-03', 'without enabled', without('enabled')],
  ['TS-03', 'without modelTimeoutSeconds', without('modelTimeoutSeconds')],
  ['TS-03', 'with an unknown key', { unknownSetting: true }],
  ['TS-03', 'with a literal password', { password: SUBMITTED_PASSWORD }],
  // The never-enforced placeholders are gone from GET and POST (owner answer Q7).
  ['TS-03', 'with the retired quietHours', { quietHours: { enabled: false, from: '22:00', to: '07:00' } }],
  ['TS-03', 'with the retired alwaysWakeSenders', { alwaysWakeSenders: [] }],
  ...['true', 1, null].map((enabled) => ['TS-03', 'enabled ' + JSON.stringify(enabled), { enabled }]),
  ...[TIMEOUT.minSeconds - 1, TIMEOUT.maxSeconds + 1, 5.5, '120', -1, null].map((seconds) => ['TT-05', 'timeout ' + JSON.stringify(seconds), { modelTimeoutSeconds: seconds }]),
  ...[POLL.minSeconds - 1, POLL.maxSeconds + 1].map((seconds) => ['BVA', 'poll ' + seconds, { pollIntervalSeconds: seconds }]),
  ['TS-12', 'the digest on with no time zone', { digestEnabled: true, timeZone: null }],
].map(([id, label, changes]) => [id, label, SAVED.on, changes, null, HTTP.invalid, CODE.invalid])

// TS-02 decision table (enabled × model × new model or OFF→ON × available; owner: saving OFF never probes, a model is checked on
// enabling), TT-04 / TS-11 / BVA accepted values, and REFUSED.
// [id, label, saved before (undefined: nothing), changes over the served settings, model made unavailable, HTTP status, code, must not probe]
for (const [id, label, saved, changes, unavailable, status, code, noProbe] of [
  ['TS-02', 'OFF, no model', undefined, { pollIntervalSeconds: POLL.edited }, null, HTTP.ok, null, true],
  ['TS-02', 'OFF, a new model, available', undefined, { route: PRIMARY }, null, HTTP.ok, null, true],
  ['TS-02', 'OFF, a new model, unavailable', undefined, { route: PRIMARY }, PRIMARY, HTTP.ok, null, true],
  ['TS-02', 'OFF → OFF, the saved model now unavailable', SAVED.off, { pollIntervalSeconds: POLL.edited }, PRIMARY, HTTP.ok, null, true],
  ['TS-02', 'ON → OFF, the saved model now unavailable', SAVED.on, { enabled: false }, PRIMARY, HTTP.ok, null, true],
  ['TS-02', 'ON → OFF with a new model, unavailable', SAVED.on, { enabled: false, route: OTHER_MODEL }, OTHER_MODEL, HTTP.ok, null, true],
  ['TS-02', 'ON with no model', undefined, { enabled: true }, null, HTTP.invalid, CODE.invalid],
  ['TS-02', 'ON → ON, the same model now unavailable', SAVED.on, { pollIntervalSeconds: POLL.edited }, PRIMARY, HTTP.ok, null, true],
  ['TS-02', 'OFF → ON, the saved model, available', SAVED.off, { enabled: true }, null, HTTP.ok],
  ['TS-02', 'OFF → ON, the saved model, unavailable', SAVED.off, { enabled: true }, PRIMARY, HTTP.conflict, CODE.route],
  ['TS-02', 'OFF → ON with a new model, available', undefined, { enabled: true, route: PRIMARY }, null, HTTP.ok],
  ['TS-02', 'OFF → ON with a new model, unavailable', undefined, { enabled: true, route: PRIMARY }, PRIMARY, HTTP.conflict, CODE.route],
  ['TS-02', 'ON, a new model, available', SAVED.on, { route: OTHER_MODEL }, null, HTTP.ok],
  ['TS-02', 'ON, a new model, unavailable', SAVED.on, { route: OTHER_MODEL }, OTHER_MODEL, HTTP.conflict, CODE.route],
  ['TS-02', 'a stale revision', SAVED.on, { revision: 0, pollIntervalSeconds: POLL.edited }, null, HTTP.conflict, CODE.conflict],
  ...[TIMEOUT.minSeconds, TIMEOUT.maxSeconds].map((seconds) => ['TT-04', 'timeout ' + seconds, SAVED.on, { modelTimeoutSeconds: seconds }, null, HTTP.ok]),
  ...[POLL.minSeconds, POLL.maxSeconds].map((seconds) => ['BVA', 'poll ' + seconds, SAVED.on, { pollIntervalSeconds: seconds }, null, HTTP.ok]),
  ['TS-11', 'ON with no time zone and the digest off', SAVED.on, { timeZone: null, digestEnabled: false }, null, HTTP.ok],
  ...REFUSED,
]) {
  test(id + ' POST ' + label + ' → ' + status + (code ? ' ' + code : '') + (code ? ', store unchanged' : ', saved durably'), CASE, async (t) => {
    const s = await settingsFixture(t, { saved })
    const before = (await s.get()).settings
    if (unavailable) s.unavailable(unavailable)
    const probes = s.llmCalls()
    const payload = typeof changes === 'function' ? changes(before) : { ...before, ...changes }
    if (code !== CODE.invalid) assert.deepEqual(Object.keys(payload).sort(), [...SETTINGS_KEYS].sort(), 'the POST carries exactly the settings keys')
    const { status: answered, body } = await s.request(payload)
    assert.equal(answered, status, JSON.stringify(body))
    if (noProbe) assert.equal(s.llmCalls(), probes, 'this save does not probe the model')
    if (code) {
      assert.deepEqual([body, (await s.get()).settings], [{ ok: false, code }, before], 'a refused write leaves owner settings unchanged')
    } else {
      assert.deepEqual(body, { ok: true, settings: { ...payload, revision: payload.revision + 1 } })
      await s.restart()
      assert.deepEqual((await s.get()).settings, body.settings, 'saved durably')
    }
    assert.deepEqual(s.calls.streams, [], 'saving settings sends no mail')
  })
}

test('the status view omits the catalog yet reports whether the saved route is still available, without fallback', CASE, async (t) => {
  const s = await settingsFixture(t, { saved: SAVED.off })
  const { settings } = await s.get()
  const lists = s.calls.providerLists
  const view = await s.get(STATUS_VIEW)
  assert.deepEqual([view.catalog, s.calls.providerLists, view.settings, view.routeAvailable], [undefined, lists, settings, true], 'no provider listing')
  s.unavailable(PRIMARY)
  const vanished = await s.get(STATUS_VIEW)
  assert.deepEqual([vanished.settings, vanished.routeAvailable], [settings, false], 'a vanished route is retained, not replaced')
  assert.ok(s.calls.prepares.every((route) => routeKey(route) === routeKey(PRIMARY)))
  assert.deepEqual(s.calls.streams, [])
})

test('TT-20 a stalled catalog listing still lets GET answer at the 30 s settings deadline', CASE, async (t) => {
  const s = await settingsFixture(t)
  const clock = fakeDeadlines(t)
  s.controls.onList = () => new Promise(() => {})
  const answer = observe(s.request())
  await clock.advance(SETTINGS_DEADLINE_MS - 1)
  assert.equal(answer.status, 'pending')
  await clock.advance(1)
  assert.deepEqual([answer.status, answer.value?.status], ['fulfilled', HTTP.ok])
})

test('a cross-origin owner request or missing origin evidence cannot change settings', CASE, async (t) => {
  const s = await settingsFixture(t)
  const { settings } = await s.get()
  for (const browser of [{ origin: 'https://fixture-other.example.test', 'sec-fetch-site': 'cross-site' }, {}, { 'sec-fetch-site': OWNER_BROWSER['sec-fetch-site'] }]) {
    assert.equal((await s.request({ ...settings, enabled: true, route: PRIMARY }, { browser })).status, DENIED)
    assert.deepEqual((await s.get()).settings, settings)
  }
})

test('wake Resume is an explicit separate same-origin action and does not change settings', CASE, async (t) => {
  const completed = gate()
  let releases = 0
  const s = await settingsFixture(t, { resumeWake: async () => { releases++; await completed.hold() } })
  const { settings } = await s.get()
  const path = RESUME_ENDPOINT
  assert.equal((await s.request({}, { path, browser: {} })).status, DENIED)
  assert.ok((await s.request({ enabled: true }, { path })).status >= HTTP.invalid)
  assert.equal(releases, 0, 'unauthorized or unexpected requests cannot release the Stop latch')
  let responded = false
  const request = s.request({}, { path }).then((response) => { responded = true; return response })
  try {
    await completed.entered
    assert.equal(responded, false, 'successful response must await the Stop latch action')
  } finally { completed.release() }
  const response = await request
  assert.deepEqual([response.status, response.body, releases, (await s.get()).settings], [HTTP.ok, { ok: true }, 1, settings])
})

test('TS-01 GET with nothing saved: exactly the v2 keys, OFF, no model, timeout 120; no effective mode, allowLive or catalog disclosure. An unbound row saves edits and the switch, keeps them after reload and stays Not configured', CASE, async (t) => {
  const row = hostedRow(t, {})
  await row.start()
  const read = async () => (await row.http.request()).body
  const initial = await read()
  assert.deepEqual(Object.keys(initial).sort(), ['catalog', 'ok', 'routeAvailable', 'settings', 'status'])
  assert.deepEqual(initial.settings, { revision: 0, enabled: false, route: null, modelTimeoutSeconds: TIMEOUT.defaultSeconds,
    pollIntervalSeconds: POLL.defaultSeconds, digestTime: OWNER_DEFAULTS.digestTime, timeZone: null, digestEnabled: false })
  assert.deepEqual(initial.catalog.providers.map(({ id, models }) => [id, models.map((model) => model.id)]),
    Object.entries(CATALOG).map(([id, { models }]) => [id, models]))
  assert.ok(initial.catalog.providers.every(({ models }) => models.every((model) => !Object.hasOwn(model, 'disclosure'))), 'no disclosure')
  assert.equal(initial.status.configured, false)
  const changes = { pollIntervalSeconds: POLL.maxSeconds, digestEnabled: true, digestTime: DIGEST_UPDATED, timeZone: ZONE.newYork, enabled: true, route: PRIMARY }
  const { status, body } = await row.http.request({ ...initial.settings, ...changes })
  assert.equal(status, HTTP.ok, JSON.stringify(body))
  assert.partialDeepStrictEqual(body.settings, changes)
  await row.restart()
  const reopened = await read()
  assert.deepEqual([reopened.settings, reopened.status.configured], [body.settings, false])
})
