/**
 * dsh-test-support ./dsh-host: openHost over a stub DSH (this package has none), so only the host's own
 * contract is observed: what it imports, what it loads and in which order, its log, its close.
 * Techniques: ST for the host (loading: credentials → authorization → plugins in order → open →
 * closed once); EP for a plugin's export / config (defaults vs given) and for a log argument (string,
 * Error, JSON value); DT for which load fails (credentials / authorization / first plugin / second
 * plugin): the host closes once, nothing after it loads, the same error rejects.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { DSH_HOST, logText, openHost } from 'dsh-test-support/dsh-host'
import { cleanups } from 'dsh-test-support/scope'
import { tempRoot } from 'dsh-test-support/temp-dirs'

const T = Object.freeze({
  prefix: 'tstest-dsh-host-', credentialsFile: '.tstest-credentials.yaml', envKey: 'tstest-launch-env',
  first: 'tstest-plugin-a', second: 'tstest-plugin-b', extra: 'tstest-extra', named: 'TstestPlugin',
  config: Object.freeze({ tstest: true }), failure: 'tstest start failure',
  line: Object.freeze({ name: 'tstest-logger', type: 'info' }),
  text: 'tstest text', json: Object.freeze({ n: 1, list: [true] }),
})

/** A stub DSH: a cordis Context recording its exporter, provisions, plugin loads (in order) and disposals. */
function stubDsh({ failing } = {}) {
  const record = { imports: [], loads: [], provided: new Map(), exporters: [], disposals: 0 }
  const plugin = (label) => ({ label })
  class Context {
    logger = { exporter: (exporter) => { record.exporters.push(exporter) } }
    fiber = { dispose: async () => { record.disposals += 1 } }
    provide(key, value) { record.provided.set(key, value) }
    plugin(x, config) {
      record.loads.push({ label: x.label, config })
      return { await: async () => { if (x.label === failing) throw record.failure } }
    }
  }
  record.failure = new Error(T.failure)
  const modules = {
    [DSH_HOST.cordis]: { Context },
    [DSH_HOST.credentials]: { credentialKey: () => 'tstest-key' },
    [DSH_HOST.credentialsLocal]: { CREDENTIALS_FILENAME: T.credentialsFile, LocalCredentialProvider: plugin(DSH_HOST.credentialsLocal) },
    [DSH_HOST.authorization]: { AuthorizationService: plugin(DSH_HOST.authorization) },
    [DSH_HOST.launchEnvironment]: { DSH_LAUNCH_ENVIRONMENT_KEY: T.envKey, createLaunchEnvironmentSnapshot: (layers) => ({ layers }) },
    [T.first]: { default: plugin(T.first), [T.named]: plugin(T.first + '#' + T.named) },
    [T.second]: { default: plugin(T.second) },
    [T.extra]: { default: plugin(T.extra) },
  }
  const importPart = async (name) => { record.imports.push(name); return modules[name] }
  return { record, modules, importPart }
}

const BASE = Object.freeze([DSH_HOST.cordis, DSH_HOST.credentials, DSH_HOST.credentialsLocal, DSH_HOST.authorization, DSH_HOST.launchEnvironment])
const PLUGINS = Object.freeze([{ name: T.first, export: T.named, config: T.config }, { name: T.second }])

test('TS-HOST-ST-01 openHost imports every part, loads credentials, authorization, then the plugins in order (export and config defaults), and closes once', async (t) => {
  const root = tempRoot(cleanups(t), T.prefix)
  const { record, modules, importPart } = stubDsh()
  const host = await openHost(root, { importPart, plugins: PLUGINS, parts: [T.extra] })
  assert.deepEqual(Object.keys(host.parts).sort(), [...BASE, T.first, T.second, T.extra].sort(), 'every imported name, the extra part included')
  for (const [name, part] of Object.entries(host.parts)) assert.equal(part, modules[name], name)
  assert.equal(host.credentialKey, modules[DSH_HOST.credentials].credentialKey)
  assert.equal(host.credentialsFile, path.join(root, T.credentialsFile))
  assert.deepEqual(record.loads.map((l) => l.label), [DSH_HOST.credentialsLocal, DSH_HOST.authorization, T.first + '#' + T.named, T.second], 'the extra part is imported, never loaded')
  assert.deepEqual(record.loads[0].config, { path: host.credentialsFile, dshHome: root }, 'the credential store\'s file under root')
  assert.deepEqual(record.loads.slice(2).map((l) => l.config), [T.config, {}], 'a given config, else {}')
  assert.deepEqual(record.provided.get(T.envKey), { layers: [{ source: DSH_HOST.processLayer, values: {} }] }, 'an empty launch environment')
  assert.equal(record.exporters.length, 1)
  assert.equal(record.exporters[0].levels.default, DSH_HOST.allLevels, 'every level is exported')
  assert.equal(record.disposals, 0, 'open')
  await host.close()
  await host.close()
  assert.equal(record.disposals, 1, 'closed once')
})

test('TS-HOST-EP-01 every logger line is recorded as {name, type, text}: strings as they are, an Error by its stack, other values as JSON; logText lists them', async (t) => {
  const { record, importPart } = stubDsh()
  const host = await openHost(tempRoot(cleanups(t), T.prefix), { importPart })
  assert.equal(logText(host.logs), '', 'no line yet')
  const error = new Error(T.failure)
  const lines = [
    { ...T.line, args: [T.text], text: T.text },
    { ...T.line, args: [error], text: error.stack },
    { ...T.line, type: 'warn', args: [T.json], text: JSON.stringify(T.json) },
    { ...T.line, args: [T.text, T.json], text: T.text + ' ' + JSON.stringify(T.json) },
  ]
  for (const line of lines) record.exporters[0].export({ name: line.name, type: line.type, args: line.args })
  assert.deepEqual(host.logs, lines.map(({ name, type, text }) => ({ name, type, text })))
  // One-line entries only, so each entry is one line of the text.
  const single = host.logs.filter((l) => !l.text.includes('\n'))
  const text = logText(single).split('\n')
  assert.equal(text.length, single.length, 'one line per entry')
  single.forEach((l, i) => { for (const part of [l.type, l.name, l.text]) assert.ok(text[i].includes(part), `line ${i}: ${part}`) })
  await host.close()
})

const FAIL_ROWS = Object.freeze([
  { row: 1, failing: DSH_HOST.credentialsLocal, loaded: [DSH_HOST.credentialsLocal], why: 'the credential store' },
  { row: 2, failing: DSH_HOST.authorization, loaded: [DSH_HOST.credentialsLocal, DSH_HOST.authorization], why: 'authorization' },
  { row: 3, failing: T.first, loaded: [DSH_HOST.credentialsLocal, DSH_HOST.authorization, T.first], why: 'the first plugin' },
  { row: 4, failing: T.second, loaded: [DSH_HOST.credentialsLocal, DSH_HOST.authorization, T.first, T.second], why: 'the last plugin' },
])
test('TS-HOST-DT-01 a load that fails closes the host once and rejects with its error; nothing after it loads', async (t) => {
  const root = tempRoot(cleanups(t), T.prefix)
  for (const r of FAIL_ROWS) {
    const { record, importPart } = stubDsh({ failing: r.failing })
    await assert.rejects(openHost(root, { importPart, plugins: [{ name: T.first }, { name: T.second }] }), (error) => error === record.failure, `row ${r.row}: ${r.why}`)
    assert.deepEqual(record.loads.map((l) => l.label), r.loaded, `row ${r.row}: ${r.why}`)
    assert.equal(record.disposals, 1, `row ${r.row}: closed once`)
  }
})
