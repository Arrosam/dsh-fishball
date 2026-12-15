/**
 * dsh-test-support ./client-graph: DSH's browser module table over a browser-sandbox page.
 * (applyPlugins needs a real Cordis Context, so its case runs in each side's helpers.)
 * Techniques: EP for the module table's specifier kinds (platform module, graph entry by id and by
 * <id>/client, asset, miss) and what `required` records for each (the module id it resolved to, so a
 * <id>/client alias is listed as <id>: the same key the platform and graph use) and lookups (registered entry, unregistered key); EP for where a chunk
 * comes from (the client's own folder, a <id>/<file> replacement) and for a chunk's owner (a scoped
 * id outside the graph, an unscoped graph entry); ST for a chunk (absent → loaded once on first use)
 * and for a key registered twice (latest registration → refreshed → still that instance).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { createBrowserSandbox } from 'dsh-test-support/browser-sandbox'
import { loadClients, moduleTable } from 'dsh-test-support/client-graph'
import { createReactShim } from 'dsh-test-support/react-shim'
import { settle } from 'dsh-test-support/wait'

const FIXTURE = Object.freeze({
  base: 'http://page.test/app/',
  clients: path.join(import.meta.dirname, 'fixtures', 'clients'),
  asset: 'img.svg',
  missing: 'nowhere',
  miss: /missed the module table/,
  twice: 'tstest-twice',
  /** One script run twice: its registrations in order. */
  runs: Object.freeze(['first run', 'second run']),
})

// ------------------------------------------------------------------------------- require

/** A page with entry 'a' (requires on demand, asks one asset) and entry 'b' (plain data), and its table. */
function twoEntries() {
  const page = createBrowserSandbox({ lang: 'en', baseURI: FIXTURE.base })
  page.run(`
    __ModuleLoader__.load({ id: 'a', factory: (require) => ({ get: (s) => require(s), asset: require.asset('${FIXTURE.asset}') }) })
    __ModuleLoader__.load({ id: 'b', factory: () => ({ value: 'b' }) })
  `, 'graph.js')
  const platform = { react: { isReact: true } }
  return { platform, table: moduleTable({ page, platform, graph: [{ id: 'a' }, { id: 'b' }], loadChunk: async () => {} }) }
}

const SPEC_ROWS = Object.freeze([
  { row: 1, kind: 'platform module', spec: 'react', recorded: 'react', expect: (m, platform) => assert.equal(m, platform.react) },
  { row: 2, kind: 'graph entry by id', spec: 'b', recorded: 'b', expect: (m) => assert.equal(m.value, 'b') },
  { row: 3, kind: 'graph entry by <id>/client', spec: 'b/client', recorded: 'b', expect: (m) => assert.equal(m.value, 'b') },
  { row: 4, kind: 'missing module', spec: FIXTURE.missing, recorded: FIXTURE.missing, expect: null },
])
test('TS-GRAPH-EP-01 require resolves platform modules and client aliases but not unknown specifiers; required lists the module id each request resolved to, a miss included', () => {
  for (const r of SPEC_ROWS) {
    const { platform, table } = twoEntries()
    const a = table.materialize('a')
    assert.equal(a.asset, FIXTURE.asset, 'require.asset answers the reference itself')
    if (r.expect) r.expect(a.get(r.spec), platform)
    else assert.throws(() => a.get(r.spec), FIXTURE.miss)
    assert.equal(table.materialize('a'), a, 'a factory runs once')
    assert.deepEqual(table.required, [r.recorded], `row ${r.row}: ${r.kind} is listed in required by its resolved id`)
  }
})

test('TS-GRAPH-EP-02 has answers registered entries only; materialize of an unregistered key throws; <id>/client names the entry', () => {
  const { table } = twoEntries()
  assert.equal(table.has('a'), true)
  assert.equal(table.has(FIXTURE.missing), false)
  assert.throws(() => table.materialize(FIXTURE.missing))
  const a = table.materialize('a')
  assert.equal(a.get('b/client'), a.get('b'), '<id>/client is the same module instance as <id>')
})

test('TS-GRAPH-ST-02 a key registered twice answers its latest registration, the same instance after a refresh', () => {
  const page = { registrations: [] }
  const table = moduleTable({ page, platform: {}, graph: [{ id: FIXTURE.twice }], loadChunk: async () => {} })
  for (const value of FIXTURE.runs) page.registrations.push({ id: FIXTURE.twice, factory: () => ({ value }) })
  const latest = table.materialize(FIXTURE.twice)
  assert.equal(latest.value, FIXTURE.runs.at(-1))
  assert.equal(table.has(FIXTURE.twice), true)
  assert.equal(table.materialize(FIXTURE.twice), latest, 'after has() refreshed the table: the same instance')
})

// ------------------------------------------------------------------------------- chunks

const chunked = Object.freeze({ id: 'fbtest-chunked', file: path.join(FIXTURE.clients, 'chunked', 'client.js'), other: path.join(FIXTURE.clients, 'chunked', 'other.part.js'), part: 'client.part.js' })
const CHUNK_ROWS = Object.freeze([
  { row: 1, why: "the client's own folder", chunkFiles: {}, word: 'own part' },
  { row: 2, why: 'a <id>/<file> replacement', chunkFiles: { [chunked.id + '/' + chunked.part]: chunked.other }, word: 'replacement part' },
])
test('TS-GRAPH-ST-01 require.async loads local or replacement chunks once on first use', async () => {
  for (const r of CHUNK_ROWS) {
    const page = createBrowserSandbox({ lang: 'en', baseURI: FIXTURE.base })
    const { React } = createReactShim()
    const { table, settleChunks } = loadClients(page, [chunked], { platform: { react: React }, chunkFiles: r.chunkFiles })
    const mod = table.materialize(chunked.id)
    assert.equal(mod.platform(), React)
    assert.equal(table.has(chunked.id + '/' + chunked.part), false, 'nothing loads before the module asks')
    const [first, second] = await Promise.all([mod.part(), mod.part()])
    await settleChunks(settle)
    assert.equal(first.word, r.word)
    assert.equal(second, first, 'one module instance')
    if (r.row === 1) assert.equal(page.window.partFactories, 1, 'the factory ran once')
    assert.ok(table.required.includes('react'))
  }
})

// A registration whose id is not a graph entry (or is scoped, so contains a slash) still owns its
// chunks: the owner is the registering entry's own id, never a prefix cut at the slash.
const OWNED = Object.freeze({ chunk: 'fbtest-owned.part.js' })
const OWNER_ROWS = Object.freeze([
  { row: 1, owner: '@fbtest/scoped', inGraph: false, why: 'scoped id, not in the graph' },
  { row: 2, owner: 'fbtest-plain', inGraph: true, why: 'unscoped id, a graph entry' },
])
test('TS-GRAPH-EP-03 require.async asks loadChunk for the registering entry\'s own id and answers the chunk registered under <id>/<file>', async () => {
  const chunkFile = OWNED.chunk
  // Registrations are pushed after the table is built: the table re-reads them.
  const page = { registrations: [] }
  const graph = OWNER_ROWS.filter((r) => r.inGraph).map((r) => ({ id: r.owner }))
  const asked = []
  const loadChunk = async (owner, file, entry) => {
    asked.push({ owner, file, entry })
    page.registrations.push({ id: owner, chunk: file, factory: () => ({ word: owner }) })
  }
  const table = moduleTable({ page, platform: {}, graph, loadChunk })
  for (const r of OWNER_ROWS) page.registrations.push({ id: r.owner, factory: (require) => ({ part: () => require.async('./' + chunkFile) }) })
  for (const r of OWNER_ROWS) {
    const part = await table.materialize(r.owner).part()
    assert.equal(part.word, r.owner, r.why)
    assert.deepEqual(asked.at(-1), { owner: r.owner, file: chunkFile, entry: graph.find((e) => e.id === r.owner) }, r.why)
    assert.ok(table.has(r.owner + '/' + chunkFile), r.why)
    assert.equal(table.materialize(r.owner + '/' + chunkFile), part, `${r.why}: the chunk is the same instance by key`)
  }
  assert.equal(asked.length, OWNER_ROWS.length, 'one load per owner')
})
