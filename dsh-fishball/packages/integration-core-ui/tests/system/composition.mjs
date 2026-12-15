/**
 * Core + its UI component in a real standalone DSH (old fishball-ui/package UI-UC-01 + EFIX3-UI-SYS-01,
 * fishball-ui/model-dialog MODEL-SYS-01, fishball-core/wire WIRE-SYS for the ui+core composition,
 * fishball-core/status PLAT-DT-02's integration row): rows, boot graph, the Recommended route, the
 * services' shape, the status snapshot and the manager's tools.
 *
 * Techniques: UC (UI-UC-01 composition and E1), EP (the ui+core composition). Level: system.
 */
import assert from 'node:assert/strict'
import { SEAM_PAGE_STREAM, SEAM_TARGETS } from 'fishball-shared/ui-seam'
import { NOTICE } from '../notice/constants.mjs'
import { ROWS } from '../patch/constants.mjs'
import { show, timedCase } from '../support/cases.mjs'
import { DIRECTORY_CONTEXT, NAMES } from '../support/names.mjs'
import { ROW_STATE, assertRows } from '../support/rows.mjs'
import { SYS } from './constants.mjs'

export function registerCompositionCases(facts) {
  const t = timedCase(SYS.caseMs)
  t('UI-UC-01', 'main 1', 'core is the started bundle; fishball-ui is its ./ui/ component row, not a bundle', async () => {
    const f = await facts('started')
    assert.ok(f.started.includes(NAMES.core), show(f.started))
    assert.equal(f.started.includes(NAMES.ui), false, show(f.started))
  })
  t('UI-UC-01', 'main 2', `core + fishball-ui: the ${ROWS.guards.length} UI guard rows (DSH's composer model picker ${SYS.modelRow} included: MODEL-SYS-01) are present and off; fishball-ui, fishball-page and fishball-recommend-plugins run; there is no core-missing row`, async () => {
    const { rows } = await facts('rows')
    assertRows(rows, ROWS.guards, ROW_STATE.off)
    assertRows(rows, ROWS.componentIds, ROW_STATE.running)
    assertRows(rows, [ROWS.coreMissing], ROW_STATE.absent)
  })
  t('UI-UC-01', 'main 5', "core + fishball-ui: the page serves fishball-ui's client entry, the page and the tab; the tab's route answers", async () => {
    const f = await facts('graph', 'tab')
    for (const id of [NAMES.ui, ...Object.values(ROWS.subPackages)]) assert.ok(f.graph.includes(id), id + ' not in ' + show(f.graph))
    assert.equal(f.tab, SYS.ok)
  })
  t('UI-UC-01', 'E1', 'core + fishball-ui: no fishball-core-missing line', async () => {
    assert.deepEqual((await facts('logs')).logs.filter((l) => l.text.includes(SYS.coreMissingLine)), [])
  })
  t('EFIX3-UI-SYS-01', 'standalone', `core + fishball-ui in a real standalone DSH (no child row): ${NOTICE.row} is described with no ${NOTICE.field} (the notice behaves as before)`, async () => {
    const { notice } = await facts('notice')
    assert.deepEqual(notice, { described: true, has: false })
  })
  t('PLAT-DT-02', 'integration', "core's status read through the fishballStatus service in a real standalone DSH, as fishball-ui's strip reads it: on, the set ok and nothing missing (WIRE-SYS SHELVE), no target", async () => {
    const f = await facts('snapshot', 'set')
    assert.equal(f.snapshot.fishball, SYS.on, show(f.snapshot))
    assert.deepEqual(f.snapshot.targets, { version: SEAM_TARGETS.snapshotVersion, targets: [] })
    assert.deepEqual(f.set, SYS.setOk)
  })
  t('WIRE-SYS', 'ui+core', `apiVersion ${SEAM_PAGE_STREAM.apiVersion} and the public service shape (${SYS.members.join(', ')}; ui ${SYS.uiMembers.join(', ')})`, async () => {
    const { shape } = await facts('shape')
    assert.equal(shape.apiVersion, SEAM_PAGE_STREAM.apiVersion)
    for (const key of SYS.members) assert.ok(shape.shape[key], key)
    for (const key of SYS.uiMembers) assert.ok(shape.shape.ui[key], 'ui.' + key)
  })
  t('WIRE-SYS', 'ui+core tools', `the manager's model tools are exactly the preset's (${SYS.managerTools.join(', ')}) plus core's own and its bundled members' (${SYS.memberTools.join(', ')})`, async () => {
    const { tools, prompt } = (await facts('manager')).manager
    assert.match(prompt, DIRECTORY_CONTEXT.manager, 'the manager states its directory as DSH runtime context')
    const own = (n) => SYS.coreTools.includes(n) || SYS.privateSkill.test(n)
    for (const name of SYS.coreTools) assert.ok(tools.includes(name), name)
    assert.deepEqual(tools.filter((n) => !own(n)).sort(), [...SYS.managerTools, ...SYS.memberTools].sort())
  })
}