/**
 * The SAFETY GATE of child plugin updates (requirements "SAFETY GATE"; proposal "Implementation
 * boundary" 2): the child manager is mounted in a scope where the parent's `hmr` service is
 * isolated, so DSH's updateBundle takes its no-HMR path even while the parent DSH provides hmr.
 *
 * Observed only from outside: the parent context carries recording `hmr` (runExclusive,
 * reconcileProfile, reload) and `pluginPackages` (refresh) spies. Had DSH's manager seen hmr it
 * would run its HMR path: a `pnpm remove` of the installed version first (updateBundle), configure
 * through hmr.runExclusive, and no pluginPackages.refresh would be skipped. So an end-to-end update
 * must (1) call no spy, (2) run no `pnpm remove`, (3) leave every byte of the MAIN profile alone,
 * while the CHILD profile changed; and (4) the child profile lies outside the main profile.
 *
 * | Case | Technique | Expected |
 * |---|---|---|
 * | CPU-GATE e2e | use case with spies | available; staged; no spy call; no remove; main bytes equal; child changed |
 * | CPU-GATE pluginPackages only | use case, spy without hmr | pluginPackages.refresh never called (isolated) |
 * | CPU-GATE outside | path relation | child profile not inside the main profile dir (nor the reverse) |
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { caseTest } from '@dsh-instance/test-helpers/cases'
import { show } from '@dsh-instance/test-helpers/json'
import { ITEM, SDKS, STATUS } from './constants.mjs'
import { parentSpies, pkg, published, updateWorld } from './world.mjs'

const NAME = 'fbtest-g-plugin'
const TARGET = '1.4.0'
const inside = (child, parent) => { const rel = path.relative(parent, child); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)) }

for (const sdk of SDKS.updates) {
  for (const enabled of [false, true]) {
    caseTest(sdk, 'CPU-GATE', 'e2e, instance ' + (enabled ? 'on' : 'off'), 'with parent hmr and pluginPackages provided, an update stages through the no-HMR path and the main profile is untouched', async (t) => {
      const spies = parentSpies()
      const w = await updateWorld(t, sdk, { enabled, spies, packages: { [NAME]: pkg('1.0.0') }, registry: { [NAME]: published({ [TARGET]: {} }) } })
      const mainBefore = w.mainFiles()
      const childBefore = w.childText()
      assert.equal((await w.updates()).available, true, 'updates are disabled although the gate should hold: ' + show(await w.updates()))
      const { after: checked } = await w.checked()
      assert.equal(checked.rows[NAME]?.status, STATUS.update, show(checked.rows))
      const { started, after } = await w.updated([NAME])
      assert.equal(started.ok, true, show(started))
      assert.equal(after.job.items[0].state, ITEM.staged, show(after.job))
      assert.deepEqual(spies.calls, [], 'the parent HMR / package services were called')
      assert.deepEqual(w.runs().filter((argv) => argv.includes('remove')), [], 'DSH took the HMR path (remove first)')
      assert.deepEqual(w.mainFiles(), mainBefore, 'the main profile changed')
      assert.notDeepEqual(w.childText(), childBefore, 'the child profile did not change')
      assert.equal(w.resolved(NAME), TARGET)
      assert.equal(w.restarts(), 0)
    })
  }

  caseTest(sdk, 'CPU-GATE', 'pluginPackages only', "with only the parent's pluginPackages provided (no hmr), DSH's no-HMR path never refreshes it: the service is isolated too", async (t) => {
    const spies = parentSpies({ hmr: false })
    const w = await updateWorld(t, sdk, { spies, packages: { [NAME]: pkg('1.0.0') }, registry: { [NAME]: published({ [TARGET]: {} }) } })
    const mainBefore = w.mainFiles()
    await w.checked()
    const { after } = await w.updated([NAME])
    assert.equal(after.job.items[0].state, ITEM.staged, show(after.job))
    assert.deepEqual(spies.calls, [], "the parent's pluginPackages was refreshed")
    assert.deepEqual(w.mainFiles(), mainBefore)
  })

  caseTest(sdk, 'CPU-GATE', 'outside', "the child profile lies outside the main profile directory, so the main HMR's watched files never include it", async (t) => {
    const w = await updateWorld(t, sdk, { packages: { [NAME]: pkg('1.0.0') } })
    assert.equal(inside(w.profile, w.mainDir), false, w.profile + ' is inside ' + w.mainDir)
    assert.equal(inside(w.mainDir, w.profile), false)
  })
}
