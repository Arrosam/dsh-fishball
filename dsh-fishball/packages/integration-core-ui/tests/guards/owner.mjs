/**
 * Core's guards and defaults as the owner meets them in a standalone profile, and what the owner may change
 * (PLAT-UC-04 main / A1 / A2 / E1 / post, UIM-DT-01 9 and all rows; R-FB-02, R-FB-09, R-ARCH-02). EP: owner
 * row, policy and preset overrides; ST: core switched off live and at the next start.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { show, timedCase } from '../support/cases.mjs'
import { NAMES } from '../support/names.mjs'
import { ROW_STATE, assertRows } from '../support/rows.mjs'
import { FIXTURE, G, GUARDS, OWNER } from './constants.mjs'
import { ALL_GUARD_ROWS, CORE, FIXTURES, needGuardsHeld } from './scenarios.mjs'

/** Core switched off: the named guard rows are present and on, and the sandbox is no longer core's. */
function assertGuardsReleased(rows, ids, policy) {
  assertRows(rows, ids, ROW_STATE.on)
  assert.notEqual(policy.sandbox, GUARDS.policy.sandbox)
}

export function registerOwnerCases({ native, coreOff, preset }) {
  const t = timedCase(G.caseMs)
  t('PLAT-UC-04', 'main', 'the guarded rows (dsh-instance live in the same process: PLAT-DT-04 3a) and the shipped preset rows are present and switched off, not deleted, once core holds (UIM-DT-01 9)', async () => {
    assertRows((await native()).rows1, ALL_GUARD_ROWS, ROW_STATE.off)
  })
  t('PLAT-UC-04', 'main', 'the effective policy is the intended one (sandbox read-only, approval read directly, permission presets, defaults)', async () => {
    assert.deepEqual((await native()).policy1, { ...GUARDS.policy, permissionPresets: [...GUARDS.policy.permissionPresets] })
  })
  t('PLAT-UC-04', 'main', "agentPresets.list() offers exactly core's preset (the default) and its bundled consultant's preset", async () => {
    const { presets1 } = await native()
    assert.deepEqual([...presets1.ids].sort(), [...GUARDS.offeredPresets].sort())
    assert.equal(presets1.defaultId, GUARDS.policy.defaultAgentPreset)
  })
  t('PLAT-UC-04', 'main', "the plugin list holds fishball-core once; fishball-ui is core's component row, not a bundle; no other plugin is refused or disabled because core is present (UIM-DT-01 all rows, R-ARCH-02)", async () => {
    const f = await native()
    needGuardsHeld(f.rows1)
    const names = f.bundleList1.map((b) => b.name)
    assert.equal(names.filter((n) => n === CORE).length, 1, show(names))
    assert.equal(names.includes(NAMES.ui), false, show(names))
    assert.equal(f.bundleList1.find((b) => b.name === FIXTURE.other)?.enabled, true, show(f.bundleList1))
  })
  t('PLAT-UC-04', 'post', 'no stand-in bundle file was changed by core (only DSH and the owner write)', async () => {
    needGuardsHeld((await native()).rows1)
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(FIXTURES, FIXTURE.instance, FIXTURE.patchFile), 'utf8')), [{ insert: [{ id: FIXTURE.instance, name: FIXTURE.instance, config: {} }] }])
  })
  t('PLAT-UC-04', 'A1', "a shipped preset switched on is offered alongside core's", async () => {
    const { rows } = (await native()).override
    const id = GUARDS.shippedPresets[0]
    assert.ok(rows[id].presets.ids.includes(OWNER.presetIdOf(id)), show(rows[id].presets))
  })
  t('PLAT-UC-04', 'A1', "one more agent preset is offered beside core's; the default stays core's", async () => {
    const f = await preset()
    assert.equal(f.bundles.at(-1), CORE, show(f.bundles))
    assert.ok(f.presets.ids.includes(FIXTURE.extraPreset.id), show(f.presets))
    assert.equal(f.presets.defaultId, GUARDS.policy.defaultAgentPreset)
  })
  t('PLAT-UC-04', 'E1', 'owner row and policy overrides take effect and the page keeps responding', async () => {
    const { rows, policies } = (await native()).override
    assert.equal(policies.sandbox.policy.sandbox, OWNER.widerMode)
    assert.equal(policies.approval.policy.approval, OWNER.approval)
    for (const { alive } of [...Object.values(rows), ...Object.values(policies)]) assert.ok(alive < G.pageOk, String(alive))
  })
  t('PLAT-UC-04', 'A2', "the owner disables fishball-core: core's guards are off at once (live)", async () => {
    const f = await coreOff()
    needGuardsHeld(f.before)
    assertGuardsReleased(f.rows, [GUARDS.coreRow, GUARDS.instanceRow, ...GUARDS.shippedPresets], f.policy)
  })
  t('PLAT-UC-04', 'A2', 'the owner disables fishball-core: from the next start every guard row is on again, the UI rows included', async () => {
    const f = await coreOff()
    assertGuardsReleased(f.rowsNext, ALL_GUARD_ROWS, f.policyNext)
  })
}
