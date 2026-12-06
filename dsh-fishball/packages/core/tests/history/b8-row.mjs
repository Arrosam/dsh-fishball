/**
 * HT-ROW: the history-trim preset row (docs/design/history-trim/ARCHITECTURE.md §1.2, §1.3, §5.1; block B8).
 * Black box: src/history/row.js is imported with fishball-test-helpers/bind and loaded as a plugin by the
 * current DSH's own cordis, inside a wrapper plugin standing in for a preset mount. Only its exports and the
 * services it publishes are observed; no implementation source is read.
 *
 * Ownership is read the way DSH's preset registry reads it (dsh-agent-preset-registry mount.ts): an impl of
 * ctx.reflect.store named HISTORY.row.service whose impl.ctx.fiber lies within the mounting fiber
 * (serviceForMount), and no service of the mount published into the root realm (leakedServices, DSH's own
 * function, whose non-empty answer makes mountPreset refuse the preset: "Preset services require isolate realms").
 *
 * Not testable here: "a non-manager agent is ignored". The row has no manager logic (every agent of the preset
 * gets the same service); only the coordinator (another block) filters for the manager.
 *
 * Techniques: EP (exports, scope), DT (stored config → enabled), ST (two mounts side by side; a mount disposed).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { importDsh } from 'fishball-test-helpers/dsh'

/** fishball-core's folder (tests/history/ is two levels below it). */
const CORE = path.join(import.meta.dirname, '..', '..')

/** The row's contract as the requirements state it; never read from the implementation. */
const REQ = Object.freeze({
  file: Object.freeze({ row: path.join(CORE, 'src', 'history', 'row.js'), config: path.join(CORE, 'src', 'history', 'config.js') }),
  service: 'fishballHistoryTrim',
  /** The service value's only key; absent, {} and malformed stored values read as the default. */
  enabled: 'enabled',
  defaultEnabled: true,
  /** DSH's own root-realm check (mount.ts leakedServices). */
  presetRegistry: 'dsh-agent-preset-registry',
  wrapperName: 'fbtest-history-preset-mount',
})
const ABSENT = Symbol('absent row config')
/** DT: stored row config → the service's enabled (config.js Config: loose boolean, default true). */
const CONFIGS = Object.freeze([
  ['absent', ABSENT, REQ.defaultEnabled],
  ['{}', {}, REQ.defaultEnabled],
  ['enabled true', { enabled: true }, true],
  ['enabled false (opt-out)', { enabled: false }, false],
  ['malformed "no"', { enabled: 'no' }, REQ.defaultEnabled],
  ['malformed "false"', { enabled: 'false' }, REQ.defaultEnabled],
  ['malformed 0', { enabled: 0 }, REQ.defaultEnabled],
  ['malformed 1', { enabled: 1 }, REQ.defaultEnabled],
  ['malformed null', { enabled: null }, REQ.defaultEnabled],
  ['malformed object', { enabled: {} }, REQ.defaultEnabled],
])

const rowModule = () => importBound(REQ.file.row)

/** Whether fiber is root or inside its subtree (mount.ts withinFiber: identity up .parent.fiber). */
function withinFiber(fiber, root) {
  for (let current = fiber; ; current = current.parent.fiber) {
    if (current === root) return true
    if (current.parent.fiber === current) return false
  }
}

/**
 * A cordis root with one wrapper plugin per stored config; each wrapper records its own ctx.fiber (the
 * mounting fiber: root.plugin's return value is not that object) and loads the row in its scope.
 */
async function mountRows(configs) {
  const [{ Context }, row] = await Promise.all([importDsh('cordis'), rowModule()])
  const root = new Context()
  const mounts = []
  for (const config of configs) {
    const mount = {}
    await root.plugin({
      name: REQ.wrapperName,
      apply(ctx) {
        mount.fiber = ctx.fiber
        mount.row = config === ABSENT ? ctx.plugin(row) : ctx.plugin(row, config)
      },
    })
    await mount.row
    mounts.push(mount)
  }
  const store = root.reflect.store
  const impls = () => Object.getOwnPropertySymbols(store).map((key) => store[key]).filter((impl) => impl?.name === REQ.service)
  return {
    root, mounts, impls,
    /** The service impls a mount owns, as serviceForMount finds them. */
    owned: (mount) => impls().filter((impl) => withinFiber(impl.ctx.fiber, mount.fiber)),
    leaked: async (mount) => (await importDsh(REQ.presetRegistry)).leakedServices(root, mount.fiber),
    dispose: () => root.fiber.dispose(),
  }
}

/** The one service value a mount owns: frozen and exactly {enabled}. */
function assertService(world, mount, enabled) {
  const owned = world.owned(mount)
  assert.equal(owned.length, 1, 'service impls owned by the mount: ' + owned.length)
  assert.ok(Object.isFrozen(owned[0].value), 'the service value is not frozen')
  assert.deepEqual(owned[0].value, { [REQ.enabled]: enabled })
}

export function registerRowCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, fn)
  /** One case on a world of mounts, disposed afterwards. */
  const withRows = (id, row, title, configs, fn) => t(id, row, title, async (tc) => {
    const world = await mountRows(configs)
    tc.after(world.dispose)
    await fn(world)
  })

  // ============================================================== the module (EP)
  t('HT-ROW-EP-01', 'exports', 'row.js is a cordis plugin module: a non-empty name and an apply function', async () => {
    const row = await rowModule()
    assert.equal(typeof row.name, 'string')
    assert.ok(row.name.length > 0, 'empty name')
    assert.equal(typeof row.apply, 'function')
  })
  t('HT-ROW-EP-02', 'Config', 'row.js exports the very Config object config.js exports', async () => {
    const [row, config] = await Promise.all([rowModule(), importBound(REQ.file.config)])
    assert.ok(config.Config, 'config.js exports no Config')
    assert.equal(row.Config, config.Config)
  })

  // ============================================================== stored config → service (DT)
  for (const [row, config, enabled] of CONFIGS) {
    withRows('HT-ROW-DT-01', row, 'row config ' + row + ': the mount owns one frozen service {enabled: ' + enabled + '}', [config], (world) => assertService(world, world.mounts[0], enabled))
  }

  // ============================================================== scope (EP)
  withRows('HT-ROW-EP-03', 'scope', 'the service lives only in the row scope: DSH leakedServices names nothing and the root realm has no key for it', [{}], async (world) => {
    const [mount] = world.mounts
    assert.deepEqual(await world.leaked(mount), [], 'published into the root realm')
    const { Context } = await importDsh('cordis')
    assertService(world, mount, REQ.defaultEnabled)
    assert.notEqual(world.root[Context.isolate][REQ.service], world.owned(mount)[0].isolate, 'the root realm resolves the row service')
  })

  // ============================================================== mounts side by side and disposed (ST)
  withRows('HT-ROW-ST-01', 'two mounts', 'two mounts in one runtime each own their own service (default and opt-out); neither leaks', [{}, { enabled: false }], async (world) => {
    const [first, second] = world.mounts
    assertService(world, first, REQ.defaultEnabled)
    assertService(world, second, false)
    for (const mount of world.mounts) assert.deepEqual(await world.leaked(mount), [])
  })
  withRows('HT-ROW-ST-02', 'disposed', 'disposing one mount removes its service and keeps the other mount\'s', [{}, { enabled: false }], async (world) => {
    const [first, second] = world.mounts
    await first.fiber.dispose()
    assert.deepEqual(world.owned(first), [], 'the disposed mount still owns a service')
    assertService(world, second, false)
    assert.equal(world.impls().length, 1, 'service impls left in the runtime')
  })
}
