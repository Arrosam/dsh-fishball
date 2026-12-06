import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const BUNDLE = Object.freeze({
  name: 'dsh-fishball-bundle',
  settingsSection: 'settings.section',
  configure: 'plugins.bundle.config',
  shellChunk: './client.fishball-settings.js',
  amenitiesChunk: './client.amenities.js',
  /** Harness bound: event-loop turns to wait for the chunk loads to settle (never a product value). */
  settleTurns: 50,
})

/** Waits (event-loop turns, bounded) until `done()` holds: the chunks load asynchronously. */
async function settleUntil(done) {
  for (let turn = 0; turn < BUNDLE.settleTurns && !done(); turn += 1) await new Promise((resolve) => setImmediate(resolve))
}

test('the all-in-one client exposes Configure without loading or registering a native Settings shell', async () => {
  let entry
  const file = import.meta.resolve(BUNDLE.name + '/client')
  runInNewContext(readFileSync(new URL(file), 'utf8'), {
    window: { __ModuleLoader__: { load: (registration) => { entry = registration } } },
  }, { filename: file })
  assert.equal(entry?.id, BUNDLE.name)
  const chunks = []
  const parts = []
  const plugins = []
  const registrations = []
  const require = Object.assign((name) => {
    assert.equal(name, 'react')
    return {}
  }, {
    async: async (file) => {
      chunks.push(file)
      return { amenitiesPart: (bundleId) => { parts.push(bundleId); return { name: file } } }
    },
  })
  const ctx = {
    effect: (run) => run(),
    plugin: (plugin) => plugins.push(plugin.name),
    locale: { bind: () => () => '', register() {} },
    slots: {
      inject: (_name, run) => run(),
      register: ({ name, key }) => registrations.push([name, key]),
    },
  }
  entry.factory(require).apply(ctx)
  // The Adapter + Watchdog part starts once both the settings kit and the amenities chunk have loaded.
  await settleUntil(() => parts.length > 0)

  assert.ok(!chunks.includes(BUNDLE.shellChunk), 'the root client does not request the native shell chunk')
  assert.ok(plugins.includes(BUNDLE.amenitiesChunk), 'unrelated amenities still load')
  assert.deepEqual(parts, [BUNDLE.name], 'the bundle starts its Adapter + Watchdog part under its own name')
  assert.deepEqual(registrations.filter(([name]) => name === BUNDLE.settingsSection), [])
  assert.deepEqual(registrations.filter(([name]) => name === BUNDLE.configure), [[BUNDLE.configure, BUNDLE.name]])
})
