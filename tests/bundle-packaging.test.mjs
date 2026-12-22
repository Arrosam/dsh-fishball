// The all-in-one bundle's packaging after the umbrellas were deleted (owner decision 2026-12-05): it
// depends on exactly the connector and the instance, its patch still inserts every parent row, and it
// ships a generated copy of the connector's Adapter settings chunk under its own loader id (Watchdog and
// its preset-watchdog / dsh-connector-watchdog rows were removed by the owner, PS1-ADVISOR).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const REPO = fileURLToPath(new URL('..', import.meta.url))
const read = (file) => readFileSync(new URL(file, new URL('..', import.meta.url)), 'utf8')
const BUNDLE = Object.freeze({
  manifest: 'package.json',
  patch: 'cordis.patch.yml',
  /**
   * The ids of the patch's inserted rows. The root package has no DSH or yaml to parse with, so this
   * reads the file's own layout: insert rows sit at four spaces, nested preset rows deeper. (The
   * connector's packaging suite reads the same file with DSH's parser.)
   */
  insertedRowId: /^ {4}- id: (\S+)$/gm,
  dependencies: Object.freeze(['dsh-agent-connector', 'dsh-instance']),
  /** Every parent row, in the order the bundle has always inserted them. */
  rows: Object.freeze(['dsh-fishball-bundle', 'dsh-connector', 'dsh-connector-ui', 'dsh-connector-adapter',
    'dsh-instance']),
  chunk: 'client.amenities.js',
  /** The connector's chunk the bundle's copy is generated from (scripts/client-stamps.mjs). */
  source: 'dsh-connector/packages/dsh-connector/client.amenities.js',
  /** The ModuleLoader identity of each copy: only the id differs. */
  loaderId: (id) => "id: '" + id + "'",
  connectorId: 'dsh-agent-connector',
  bundleId: 'dsh-fishball-bundle',
  generatedPrefix: '// Generated from ',
  eol: '\n',
})

test('the bundle depends on exactly dsh-agent-connector and dsh-instance, pinned to its own version, and ships ' + BUNDLE.chunk, () => {
  const manifest = JSON.parse(read(BUNDLE.manifest))
  assert.deepEqual(Object.keys(manifest.dependencies ?? {}).sort(), [...BUNDLE.dependencies].sort())
  for (const name of BUNDLE.dependencies) assert.equal(manifest.dependencies[name], manifest.version, name)
  assert.ok(manifest.files?.includes(BUNDLE.chunk), JSON.stringify(manifest.files))
})

test('the bundle patch still inserts every parent row, in order', () => {
  assert.deepEqual([...read(BUNDLE.patch).matchAll(BUNDLE.insertedRowId)].map((match) => match[1]), BUNDLE.rows)
})

test(BUNDLE.chunk + ' is the connector\'s chunk with only its ModuleLoader id replaced, marked as generated', () => {
  const [first, ...rest] = read(BUNDLE.chunk).split(BUNDLE.eol)
  assert.ok(first.startsWith(BUNDLE.generatedPrefix + BUNDLE.source), first)
  const source = read(BUNDLE.source)
  assert.ok(source.includes(BUNDLE.loaderId(BUNDLE.connectorId)), 'fixture: the connector\'s chunk registers under its own id (' + REPO + ')')
  assert.equal(rest.join(BUNDLE.eol), source.replace(BUNDLE.loaderId(BUNDLE.connectorId), BUNDLE.loaderId(BUNDLE.bundleId)))
})
