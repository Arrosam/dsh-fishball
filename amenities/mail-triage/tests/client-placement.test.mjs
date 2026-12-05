// The browser half's Plugins placement (owner decision 2026-12-05): fishball-mail-triage stays private
// and is no member of fishball-core or of any umbrella, so its client registers its row's Configure
// entry under its own bundle key only. Black box: client.js runs unread in fishball-test-helpers'
// scripted DSH page, with the row's namespace served; only the registered slot entries are read.
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { createWorld, loadPage } from 'fishball-test-helpers/scripted-page'

const ROW = 'fishball-mail-triage'
const PLACEMENT = Object.freeze({
  client: path.join(import.meta.dirname, '..', 'client.js'),
  slot: 'plugins.row.config',
  /** "<bundle>#<row id>": the package installed on its own is the only bundle that lists the row. */
  keys: Object.freeze([ROW + '#' + ROW]),
})

test('EP: with its namespace served, the client registers the Configure entry under exactly its own bundle key', async (t) => {
  const world = createWorld({ clients: [{ id: ROW, file: PLACEMENT.client }], namespaces: { [ROW]: {} } })
  await loadPage(t, world)
  assert.deepEqual(world.errors, [], 'no module error')
  assert.deepEqual(world.entries(PLACEMENT.slot).map((e) => e.options.key), PLACEMENT.keys)
})
