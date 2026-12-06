/**
 * HT-ROW: the history-trim preset row (src/history/row.js; ARCHITECTURE.md §1.3), loaded by DSH's own cordis inside a
 * wrapper plugin standing in for a preset mount. Ownership is read as DSH's preset registry reads it (mount.ts): an
 * impl named fishballHistoryTrim whose fiber lies within the mounting fiber, and nothing leaked into the root realm
 * (leakedServices, whose non-empty answer makes mountPreset refuse the preset). Stored config → enabled per value is
 * HT-CON-DT-02 (Config, which the row re-exports). Techniques: EP (Config, scope), DT (absent config), ST (mounts).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { importDsh } from 'fishball-test-helpers/dsh'
import { CORE } from './b2-fixtures.mjs'

/** The row's contract as the requirements state it; never read from the implementation. */
const REQ = Object.freeze({
  file: Object.freeze({ row: path.join(CORE, 'src', 'history', 'row.js'), config: path.join(CORE, 'src', 'history', 'config.js') }),
  service: 'fishballHistoryTrim',
  /** The service value's only key. */
  enabled: 'enabled',
  defaultEnabled: true,
  /** DSH's own root-realm check (mount.ts leakedServices). */
  presetRegistry: 'dsh-agent-preset-registry',
  wrapperName: 'fbtest-history-preset-mount',
})
const ABSENT = Symbol('absent row config')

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
  /** One case on a world of mounts, disposed afterwards. */
  const withRows = (id, row, title, configs, fn) => caseTest(id, row, title, async (tc) => {
    const world = await mountRows(configs)
    tc.after(world.dispose)
    await fn(world)
  })

  caseTest('HT-ROW-EP-02', 'Config', 'row.js exports the very Config object config.js exports', async () => {
    const [row, config] = await Promise.all([rowModule(), importBound(REQ.file.config)])
    assert.ok(config.Config, 'config.js exports no Config')
    assert.equal(row.Config, config.Config)
  })

  withRows('HT-ROW-DT-01', 'absent', 'no row config: the mount owns one frozen service {enabled: true}', [ABSENT], (world) => assertService(world, world.mounts[0], REQ.defaultEnabled))
  withRows('HT-ROW-ST-01', 'two mounts', 'two mounts in one runtime each own their own service (default and opt-out) only in their scope: DSH leakedServices names nothing and the root realm does not resolve it', [{}, { enabled: false }], async (world) => {
    const [first, second] = world.mounts
    assertService(world, first, REQ.defaultEnabled)
    assertService(world, second, false)
    const { Context } = await importDsh('cordis')
    for (const mount of world.mounts) {
      assert.deepEqual(await world.leaked(mount), [], 'published into the root realm')
      assert.notEqual(world.root[Context.isolate][REQ.service], world.owned(mount)[0].isolate, 'the root realm resolves the row service')
    }
  })
  withRows('HT-ROW-ST-02', 'disposed', 'disposing one mount removes its service and keeps the other mount\'s', [{}, { enabled: false }], async (world) => {
    const [first, second] = world.mounts
    await first.fiber.dispose()
    assert.deepEqual(world.owned(first), [], 'the disposed mount still owns a service')
    assertService(world, second, false)
    assert.equal(world.impls().length, 1, 'service impls left in the runtime')
  })
}
