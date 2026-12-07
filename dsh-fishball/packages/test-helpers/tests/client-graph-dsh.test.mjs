/**
 * dsh-test-support's ./client-graph applyPlugins over the current DSH's Cordis (needs a real DSH,
 * so it stays here; the module table is tested in dsh-test-support).
 * Techniques: EP for a graph entry's exports (a plugin, plain data, a throwing factory).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { createBrowserSandbox } from '../browser-sandbox.mjs'
import { applyPlugins, moduleTable } from 'dsh-test-support/client-graph'
import { importDsh } from '../dsh.mjs'
import { settle } from '../wait.mjs'

const FIXTURE = Object.freeze({
  base: 'http://page.test/app/',
  clients: path.join(import.meta.dirname, 'fixtures', 'clients'),
})

test('HLP-GRAPH-EP-03 applyPlugins applies each plugin entry to the Cordis root; a throwing factory is recorded and skipped', async () => {
  const page = createBrowserSandbox({ lang: 'en', baseURI: FIXTURE.base })
  page.runFile(path.join(FIXTURE.clients, 'broken', 'client.js'))
  page.run(`__ModuleLoader__.load({ id: 'fbtest-ok', factory: () => ({ name: 'fbtest-ok', inject: ['x'], apply(ctx) { window.applied = true } }) })
    __ModuleLoader__.load({ id: 'fbtest-data', factory: () => ({ value: 1 }) })`, 'ok.js')
  const graph = [{ id: 'fbtest-broken' }, { id: 'fbtest-ok' }, { id: 'fbtest-data' }]
  const table = moduleTable({ page, platform: {}, graph, loadChunk: async () => {} })
  const { Context } = await importDsh('cordis')
  const root = new Context()
  root.provide('x', {})
  const errors = []
  const plugins = applyPlugins(root, graph, table, errors)
  await settle()
  assert.deepEqual(plugins.map((p) => [p.id, [...p.inject]]), [['fbtest-ok', ['x']]])
  assert.equal(page.window.applied, true)
  assert.deepEqual(errors, ['fbtest-broken: fbtest broken factory'])
  for (const p of plugins) await p.fiber.dispose()
})
