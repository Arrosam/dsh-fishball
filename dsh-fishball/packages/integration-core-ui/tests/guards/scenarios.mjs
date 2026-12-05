/**
 * The booted standalone worlds of the guard rows (PLAT-DT-04, PLAT-UC-04, UIM-DT-01), each a scenario run once
 * per test file and read by every area: core's install position (first / last), HMR on / off, core switched
 * off, a late install and one more preset bundle. Stand-in bundles are in ../fixtures/.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { WORLD, scenario } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { factsOf } from '../support/cases.mjs'
import { NAMES } from '../support/names.mjs'
import { ROW_STATE, assertRows, waitRows } from '../support/rows.mjs'
import { CORE_PACKAGE, EXTENSION, SHARED_PACKAGE } from '../support/world.mjs'
import { FIXTURE, G, GUARDS, OWNER } from './constants.mjs'

export const CORE = NAMES.core
export const ALL_GUARD_ROWS = Object.freeze([...GUARDS.rows, ...GUARDS.shippedPresets])
export const FIXTURES = path.join(import.meta.dirname, '..', 'fixtures')
const HMR_OFF = Object.freeze([Object.freeze({ id: FIXTURE.hmrRow, disabled: true })])
const fixture = (name, selected = true) => ({ dir: path.join(FIXTURES, name), name, selected })
/** The packages of one first boot: the stand-ins and core, in install order (`order` names them). */
const install = (order, deselected = []) => [
  { ...SHARED_PACKAGE },
  ...order.map((name) => (name === CORE ? { ...CORE_PACKAGE } : fixture(name))),
  ...deselected.map((name) => fixture(name, false)),
]

async function waitForChange(read, matches, description) {
  const value = await until(async () => { const actual = await read(); return matches(actual) && actual }, G.recomposeMs, G.pollMs)
  assert.ok(value, description)
  return value
}
// Reorder starts asynchronously. Its durable record follows the manifest decision, even if no move is needed.
function waitReorder(h) {
  const file = path.join(h.home, ...G.reorderRecord.directory, WORLD.profile + G.reorderRecord.suffix)
  return waitForChange(() => fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')), Boolean, 'no reorder record: ' + file)
}
const waitRow = async (h, id, disabled) => (await waitRows(h, [id], disabled ? ROW_STATE.off : ROW_STATE.on, { budgetMs: G.recomposeMs, pollMs: G.pollMs }))[0]
const startsIn = async (h) => (await h.call('standinStarts')).filter((s) => s.pid === h.pid)

/** Precondition: core's guards hold (dsh-instance present and off). */
export const needGuardsHeld = (rows) => assertRows(rows, [FIXTURE.instance], ROW_STATE.off)

export function guardScenarios() {
  const facts = (home, steps) => factsOf(scenario(home, steps, { extension: EXTENSION }))
  return {
    // Core installed FIRST (DSH's native order), HMR on: reorder, owner overrides, a controller session, restarts.
    native: facts(G.home.native, [
      async (boot, f) => {
        const h = await boot({ packages: install([CORE, FIXTURE.instance, FIXTURE.other]) })
        f.reorder1 = await waitReorder(h)
        await waitRow(h, FIXTURE.instance, true)
        f.bundles1 = await h.call('bundles')
        f.manifest1 = await h.call('manifestStat')
        f.rows1 = await h.call('rows', { ids: [...ALL_GUARD_ROWS] })
        f.presets1 = await h.call('presets')
        f.policy1 = await h.call('policy')
        f.bundleList1 = await h.call('bundleList')
        f.manager = await h.call('newSession')
        f.override = { rows: {}, policies: {} }
        for (const id of [GUARDS.uiRow, GUARDS.coreRow, GUARDS.shippedPresets[0]]) {
          await h.call('setRowEnabled', { id, enabled: true })
          const row = await waitRow(h, id, false)
          f.override.rows[id] = { row, presets: await h.call('presets'), alive: (await h.request('/')).status }
          await h.call('setRowEnabled', { id, enabled: false })
          await waitRow(h, id, true)
        }
        for (const [key, value, text] of [['sandbox', OWNER.widerMode, OWNER.sandboxOverride], ['approval', OWNER.approval, OWNER.approvalOverride]]) {
          await h.call('writeProfilePatch', { text })
          const read = () => h.call('policy')
          const policy = await waitForChange(read, (p) => p[key] === value, 'owner policy did not take effect: ' + key)
          f.override.policies[key] = { policy, alive: (await h.request('/')).status }
          await h.call('writeProfilePatch', { text: OWNER.emptyPatch })
          await waitForChange(read, (p) => p[key] === GUARDS.policy[key], 'default policy was not restored: ' + key)
        }
      },
      async (boot, f) => {
        const h = await boot()
        f.manifest2 = await h.call('manifestStat')
        f.starts2 = await startsIn(h)
        f.resumed = await h.call('resumeSession', { sessionId: f.manager.sessionId })
        await h.call('moveBundle', { name: CORE, index: 0 })
        f.bundles2b = await h.call('bundles')
      },
      async (boot, f) => {
        const h = await boot()
        await waitReorder(h)
        f.bundles3 = await h.call('bundles')
      },
    ]),
    // PLAT-UC-04 A2: the owner switches core off live, then restarts.
    coreOff: facts(G.home.coreOff, [async (boot, f) => {
      const h = await boot({ packages: install([FIXTURE.instance, CORE]) })
      f.before = await h.call('rows', { ids: [FIXTURE.instance] })
      await h.call('setBundleEnabled', { name: CORE, enabled: false })
      await waitRow(h, GUARDS.coreRow, false)
      f.rows = await h.call('rows', { ids: [GUARDS.coreRow, GUARDS.instanceRow, ...GUARDS.shippedPresets] })
      f.policy = await h.call('policy')
    }, async (boot, f) => {
      const h = await boot({ env: { [NAMES.coreOffEnv]: '1' } })
      f.rowsNext = await h.call('rows', { ids: [...ALL_GUARD_ROWS] })
      f.policyNext = await h.call('policy')
    }]),
    // PLAT-DT-04 3b; UIM-DT-01 10b: core first, HMR off, then one restart.
    nohmr: facts(G.home.nohmr, [
      async (boot, f) => {
        const h = await boot({ packages: install([CORE, FIXTURE.instance]), overlay: HMR_OFF })
        f.reorder1 = await waitReorder(h)
        f.bundles1 = await h.call('bundles')
        f.rows1 = await h.call('rows', { ids: [FIXTURE.instance] })
        f.manifest1 = await h.call('manifestStat')
      },
      async (boot, f) => {
        const h = await boot({ overlay: HMR_OFF })
        f.rows2 = await h.call('rows', { ids: [FIXTURE.instance] })
        f.starts2 = await startsIn(h)
        f.manifest2 = await h.call('manifestStat')
      },
    ]),
    // PLAT-DT-04 rules 2, 5, 6; R-FB-13: core already last, a late install, the owner's offline preset edit.
    last: facts(G.home.last, [
      async (boot, f) => {
        const h = await boot({ packages: install([FIXTURE.other, CORE], [FIXTURE.deselected]) })
        f.firstReorder = await waitReorder(h)
        f.bundles1 = await h.call('bundles')
        f.deps1 = await h.call('dependencies')
        f.manager = await h.call('newSession')
      },
      async (boot, f) => {
        // Rule 5: a guarded bundle installed after core's first start (appended after core).
        const h = await boot({ packages: [fixture(FIXTURE.instance)] })
        await waitReorder(h)
        f.bundles2 = await h.call('bundles')
      },
      async (boot, f) => {
        // R-FB-13: while DSH is down the owner gives the Fishball preset writing file tools.
        fs.writeFileSync(path.join(f.home, G.profilesDir, WORLD.profile, G.profilePatch), JSON.stringify([{ id: OWNER.presetRowOf(GUARDS.policy.defaultAgentPreset), config: { id: GUARDS.policy.defaultAgentPreset, plugins: [OWNER.fileTools(OWNER.writableFiles)] } }]))
        const h = await boot()
        f.resumed3 = await h.call('resumeSession', { sessionId: f.manager.sessionId })
      },
    ]),
    // PLAT-DT-04 rule 1: the hosted child's profile shape (core last), HMR off.
    shaped: facts(G.home.shaped, [async (boot, f) => {
      const h = await boot({ packages: install([FIXTURE.instance, FIXTURE.other, CORE]), overlay: HMR_OFF })
      f.reorder = await waitReorder(h)
      f.rows = await h.call('rows', { ids: [FIXTURE.instance] })
      f.starts = await startsIn(h)
      f.bundles = await h.call('bundles')
    }]),
    // PLAT-UC-04 A1: one more agent preset bundle beside core.
    preset: facts(G.home.preset, [async (boot, f) => {
      const h = await boot({ packages: install([FIXTURE.extraPreset.name, CORE]) })
      await waitReorder(h)
      f.presets = await h.call('presets')
      f.bundles = await h.call('bundles')
    }]),
  }
}
