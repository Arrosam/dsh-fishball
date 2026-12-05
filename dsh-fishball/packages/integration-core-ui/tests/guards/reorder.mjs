/**
 * Core's one-time self-reorder in a standalone profile (PLAT-DT-04 rules 1–6, UIM-DT-01 10b; R-FB-12,
 * design §5a.2). DT: HMR on / off × core's initial position; ST: first start, restart, owner move, late install.
 */
import assert from 'node:assert/strict'
import { show, timedCase } from '../support/cases.mjs'
import { ROW_STATE, assertRows } from '../support/rows.mjs'
import { FIXTURE, G } from './constants.mjs'
import { CORE } from './scenarios.mjs'

const neverStarted = (starts) => starts.filter((s) => s.row === FIXTURE.instance)

export function registerReorderCases({ native, nohmr, last, shaped }) {
  const t = timedCase(G.caseMs)
  t('PLAT-DT-04', 1, 'core last, HMR off: guards apply from the first start; dsh-instance never started', async () => {
    const f = await shaped()
    assert.equal(f.reorder.outcome, G.reorderRecord.unchanged)
    assertRows(f.rows, [FIXTURE.instance], ROW_STATE.off)
    assert.deepEqual(neverStarted(f.starts), [])
    assert.equal(f.bundles.at(-1), CORE)
  })
  t('PLAT-DT-04', 2, 'standalone, core already after every guarded bundle: nothing moved', async () => {
    const f = await last()
    assert.equal(f.firstReorder.outcome, G.reorderRecord.unchanged)
    assert.deepEqual(f.bundles1.filter((name) => [FIXTURE.other, CORE].includes(name)), [FIXTURE.other, CORE])
  })
  t('PLAT-DT-04', '3a', 'standalone, HMR on, core first: core moves itself last in dsh.profile.bundles at its first start; the others keep their order', async () => {
    const f = await native()
    assert.equal(f.reorder1.outcome, G.reorderRecord.moved)
    assert.equal(f.bundles1.at(-1), CORE, show(f.bundles1))
    assert.equal(f.bundles1.filter((b) => b === CORE).length, 1)
    const installed = [FIXTURE.instance, FIXTURE.other]
    assert.deepEqual(f.bundles1.filter((b) => installed.includes(b)), installed)
  })
  t('PLAT-DT-04', '3b', 'standalone, HMR off, core first: core moves itself last; the instance stays on until the next start', async () => {
    const f = await nohmr()
    assert.equal(f.reorder1.outcome, G.reorderRecord.moved)
    assert.equal(f.bundles1.at(-1), CORE, show(f.bundles1))
    assertRows(f.rows1, [FIXTURE.instance], ROW_STATE.on)
  })
  t('PLAT-DT-04', '3b next', 'from the next start the instance is off and no stand-in ever ran in that DSH; HMR off: that start writes nothing (UIM-DT-01 10b)', async () => {
    const f = await nohmr()
    assertRows(f.rows2, [FIXTURE.instance], ROW_STATE.off)
    assert.deepEqual(f.starts2, [])
    assert.equal(f.manifest2.text, f.manifest1.text)
  })
  t('PLAT-DT-04', '3c', 'a later start that finds core last writes nothing (manifest unchanged); dsh-instance never starts', async () => {
    const f = await native()
    assert.deepEqual(f.manifest2, f.manifest1)
    assert.deepEqual(neverStarted(f.starts2), [])
  })
  t('PLAT-DT-04', 4, 'the owner moves core first again: core does not move it back (live and at the next start)', async () => {
    const f = await native()
    assert.equal(f.bundles2b[0], CORE, show(f.bundles2b))
    assert.equal(f.bundles3[0], CORE, show(f.bundles3))
  })
  t('PLAT-DT-04', 5, "a guarded bundle installed after core's first start: core is not moved", async () => {
    const f = await last()
    assert.equal(f.bundles2.at(-1), FIXTURE.instance, show(f.bundles2))
  })
  t('PLAT-DT-04', 6, "core never changes another bundle's own on/off state (an installed, deselected bundle stays deselected)", async () => {
    const f = await last()
    assert.ok(f.deps1.includes(FIXTURE.deselected), 'precondition: installed')
    assert.equal(f.bundles1.includes(FIXTURE.deselected), false, show(f.bundles1))
    assert.equal(f.bundles2.includes(FIXTURE.deselected), false, show(f.bundles2))
    assert.ok(f.bundles2.includes(FIXTURE.other))
  })
}
