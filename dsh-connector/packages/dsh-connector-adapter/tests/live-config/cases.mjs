/**
 * dsh-connector-adapter live settings (R2, R3), black-box (constants.mjs names the sources;
 * index.js was not read).
 *
 * Techniques: EP (ADP-LC-SC-*: the schema's fields; ADP-LC-EP-01: clientMetadataUrl set / unset),
 * BVA (ADP-LC-BVA-*: serverName 32 / 33 characters, the empty list), ST (ADP-LC-ST-01: [m] → [m, n2]
 * → [n2] → [], each without a remount), DT (ADP-LC-DT-01: schema-invalid change → refused, schema-valid
 * but refused at apply (duplicate name) → the row's own failure).
 *
 * Level: integration: the real adapter as a loader row of an in-process DSH host of each SDK
 * (world.mjs), DSH's own dsh-settings for the served namespace.
 */
import assert from 'node:assert/strict'
import { assertField, fieldsOf, servedNamespace } from 'dsh-connector-test-helpers/dsh/settings-schema'
import { caseTest } from '../oauth-client/cases.mjs'
import { adapterModule } from '../adapter/subject.mjs'
import { ADAPTER_ROW, FIELDS, SERVERS } from './constants.mjs'
import { adapterRowWorld, configOf } from './world.mjs'

const show = (v) => JSON.stringify(v)
const { first: M, second: N2, third: O3 } = SERVERS

/** Asserts a live change kept the row: same fiber, active, apply not run again. */
function assertNotRemounted(w, fiber, label) {
  assert.equal(w.fiber(), fiber, label + ': the row fiber is the same')
  assert.ok(w.active(), label + ': the row is active')
  assert.equal(w.applies(), 1, label + ': the row was not remounted (apply ran once)')
}

export function registerAdapterLiveConfigCases(sdk) {
  // ============================================================================================
  // R2: the schema

  caseTest(sdk, 'ADP-LC-SC-01', 'fields', 'the ordered settings schema exposes volatile clientMetadataUrl and servers with the required server fields', async () => {
    const fields = fieldsOf((await adapterModule(sdk)).Config)
    assert.deepEqual(Object.keys(fields), [...FIELDS.order])
    assertField(fields.clientMetadataUrl, { ...FIELDS.clientMetadataUrl, volatile: true }, 'clientMetadataUrl')
    const { servers } = fields
    assertField(servers, { ...FIELDS.servers, volatile: true }, 'servers')
    assert.equal(servers.inner?.type, 'object', 'servers holds objects')
    assert.deepEqual(Object.keys(servers.inner.dict), ['serverName', 'url'])
    assertField(servers.inner.dict.serverName, { ...FIELDS.serverName, pattern: ADAPTER_ROW.serverPattern, volatile: false }, 'serverName')
    assertField(servers.inner.dict.url, { ...FIELDS.url, volatile: false }, 'url')
  })
  caseTest(sdk, 'ADP-LC-BVA-01', 1, 'serverName of 32 characters is accepted, 33 and a space are refused; a missing url is refused', async () => {
    const { Config } = await adapterModule(sdk)
    const one = (serverName, url = SERVERS.url(M)) => Config({ servers: [{ serverName, url }] })
    assert.equal(one(SERVERS.name32).servers.get()[0].serverName, SERVERS.name32)
    assert.throws(() => one(SERVERS.name33), undefined, '33 characters')
    assert.throws(() => one(SERVERS.badName), undefined, 'a space and !')
    assert.throws(() => Config({ servers: [{ serverName: M }] }), undefined, 'no url')
    assert.deepEqual(Config({}).servers.get(), [], 'unset → []')
    assert.equal(Config({}).clientMetadataUrl.get(), undefined, 'clientMetadataUrl has no default')
  })
  caseTest(sdk, 'ADP-LC-SC-02', 1, "DSH's settings service serves the dsh-connector-adapter namespace with both fields", async () => {
    const { Config } = await adapterModule(sdk)
    const view = await servedNamespace(sdk, { id: ADAPTER_ROW.name, Config, raw: configOf([M]) })
    assert.ok(view, 'served')
    assert.deepEqual(view.value, configOf([M]))
    assert.deepEqual(view.base, { servers: [] }, 'the base layer: servers [] and no clientMetadataUrl')
  })

  // ============================================================================================
  // R3: a live change of servers re-runs apply

  caseTest(sdk, 'ADP-LC-ST-01', 2, '[m] → [m, n2] → [n2] → [n2, o3] → []: live updates keep the row and sign-in tool', async (t) => {
    const w = await adapterRowWorld(t, sdk, configOf([M]))
    const fiber = w.fiber()
    for (const names of [[M, N2], [N2], [N2, O3], []]) {
      await w.configure(configOf(names))
      assert.deepEqual(w.names(), names, show(names) + ': ' + show(w.status()))
    }
    assertNotRemounted(w, fiber, 'the sequence')
    assert.ok(w.signInTool(), 'the sign-in tool is registered after the updates')
  })
  caseTest(sdk, 'ADP-LC-ST-01', 3, 'a changed url of the same server is what status() reports', async (t) => {
    const w = await adapterRowWorld(t, sdk, configOf([M]))
    const moved = 'https://moved.fbtest.example/api/agent/mcp'
    await w.configure({ ...configOf([]), servers: [{ serverName: M, url: moved }] })
    assert.deepEqual(w.status().servers.map((s) => [s.serverName, s.url]), [[M, moved]])
  })
  caseTest(sdk, 'ADP-LC-EP-01', 1, 'clientMetadataUrl unset live: every server needs-configuration; set again: needs-authorization', async (t) => {
    const w = await adapterRowWorld(t, sdk, configOf([M]))
    const fiber = w.fiber()
    const { clientMetadataUrl, ...noCimd } = configOf([M])
    assert.ok(clientMetadataUrl)
    await w.configure(noCimd)
    assert.equal(w.status().servers[0].state, ADAPTER_ROW.needsConfiguration, show(w.status()))
    await w.configure(configOf([M]))
    assert.equal(w.status().servers[0].state, ADAPTER_ROW.needsAuthorization, show(w.status()))
    assertNotRemounted(w, fiber, 'clientMetadataUrl')
  })

  // ============================================================================================
  // DT: a refused change

  caseTest(sdk, 'ADP-LC-DT-01', 1, 'a schema-invalid live list (serverName of 33 characters) is refused by the Loader: the old list stays, the row stays', async (t) => {
    const w = await adapterRowWorld(t, sdk, configOf([M]))
    const fiber = w.fiber()
    await w.configure(configOf([SERVERS.name33]))
    assert.deepEqual(w.names(), [M], show(w.status()))
    assertNotRemounted(w, fiber, 'refused')
  })
  caseTest(sdk, 'ADP-LC-DT-01', 2, 'a schema-valid list the adapter refuses (a duplicate serverName) fails the row itself, as at start', async (t) => {
    const w = await adapterRowWorld(t, sdk, configOf([M]))
    await w.configure(configOf([M, M]))
    assert.equal(w.active(), false, 'the row is not active with a duplicate server')
    assert.ok(w.applies() >= 2, 'the row was restarted (apply ran again): ' + w.applies())
    assert.equal(w.status(), undefined, 'no adapter service while the row is failed')
  })
}
