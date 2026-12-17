/**
 * CHILD-PLUGINS, fishball-core's part that core's own patch decides (DESIGN.md §28 R1): in an
 * instance-run child (the instance's child-side row `dsh-instance-child` is in a launch overlay)
 * fishball-child-plugins runs and fishball-recommend-plugins does not; standalone (no such overlay
 * row) the reverse. Level: integration, offline: the current DSH's dsh-app-boot composes its shipped
 * bundles, core's cordis.patch.yml and the launch overlay files (loadOverlayPatches, composeEntries);
 * each row's `disabled` is resolved by DSH's own loader (cordis-plugin-loader interpolate) against a
 * real cordis Context providing `profileContext` whose `overlays` are those parsed overlays.
 * Nothing of fishball-ui is loaded: only core's patch names the two rows.
 *
 * | Case | Technique | Input | Expected |
 * |---|---|---|---|
 * | CP-R1-01 | DT rule 1, EP | no launch overlay | child off, recommend on |
 * | CP-R1-02 | DT rule 2, EP | one overlay inserting dsh-instance-child | child on, recommend off |
 * | CP-R1-03 | EP | overlay inserting only an unrelated row | standalone |
 * | CP-R1-04 | EP | the child row among others (last) | instance-run |
 * | CP-R1-05 | EP | two overlay files, only the second inserts the child row | instance-run |
 * | CP-R1-06 | BVA (empty) | an overlay file with no patch | standalone |
 * | CP-R1-07 | BVA (near miss), 4 rows | dsh-instance, dsh-instance-child-extra, xdsh-instance-child, upper case | standalone |
 * | CP-R1-08 | BVA (no context) | no profileContext (not a dsh-launched profile) | standalone |
 * | CP-R1-09 | EP (exclusive) | both modes (the CP-R1-01 and -02 rows) | each row composed once; exactly one of the two on |
 *
 * Every row asserts CP-R1-09's "composed once" as well as its mode, so CP-R1-09 is named on the two
 * rows whose inputs are its two modes.
 */
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { composedWith, corePatchRows, findRows, insertedRows, patchOf, resolvedWith } from '../support/core-static.mjs'
import { ROWS, SCHEDULER, SCRATCH } from './constants.mjs'

const json = (value) => JSON.stringify(value)
/** One launch overlay file's text: a patch inserting the given row ids. */
const overlayYaml = (ids) => SCRATCH.insertHead + ids.map((id) => '    - { id: ' + id + ', name: ' + ROWS.moduleName + ' }\n').join('')

const temp = new TempDirsHelper()
/** A scratch folder removed when the case ends. */
function scratch(t) {
  const dir = temp.make(SCRATCH.prefix)
  t.after(() => temp.remove(dir))
  return dir
}

const mode = (on) => Object.freeze({ child: on, recommend: !on })
const INSTANCE_RUN = mode(true)
const STANDALONE = mode(false)
/** [ids, row, title, overlay files (each a list of inserted row ids), expected mode]. */
const R1 = Object.freeze([
  ['CP-R1-01 CP-R1-09', 'mode', 'no launch overlay', [], STANDALONE],
  ['CP-R1-02 CP-R1-09', 'mode', 'one overlay inserting dsh-instance-child', [[ROWS.instanceChild]], INSTANCE_RUN],
  ['CP-R1-05', 'mode', 'two overlay files, the second inserts the child row', [[ROWS.other], [ROWS.instanceChild]], INSTANCE_RUN],
  ...ROWS.nearMisses.map((id) => ['CP-R1-07', id, 'an overlay row id next to dsh-instance-child is standalone', [[id]], STANDALONE]),
])

/**
 * The profile DSH composes for a launch with these overlay files (each a list of inserted row ids;
 * [] is an overlay file inserting nothing), with an effective state query ('on' = the row runs).
 */
async function launch(t, overlayFiles, { noProfileContext = false, beforeCore = [] } = {}) {
  const dir = scratch(t)
  const overlays = []
  for (const [i, ids] of overlayFiles.entries()) {
    const file = i + '-' + SCRATCH.overlayFile
    await writeFile(path.join(dir, file), ids.length === 0 ? SCRATCH.empty : overlayYaml(ids))
    overlays.push(await patchOf(dir, file))
  }
  const core = await corePatchRows()
  const rows = await composedWith(beforeCore, core, ...overlays)
  const context = noProfileContext ? null : { startedBundles: Object.freeze([]), overlays: Object.freeze(overlays.flat()) }
  const effective = async (id) => {
    const found = findRows(rows, id)
    const on = await Promise.all(found.map(async (row) => !(await resolvedWith(row.disabled, context))))
    return { count: found.length, on: on.length === 1 ? on[0] : on }
  }
  return { core, effective }
}

export function registerChildPluginCases() {
  for (const [ids, row, title, overlays, expected] of R1) {
    caseTest(ids, row, title, async (t) => {
      const { effective } = await launch(t, overlays)
      const [child, recommend] = await Promise.all([effective(ROWS.child), effective(ROWS.recommend)])
      const count = { child: child.count, recommend: recommend.count }
      const on = { child: child.on, recommend: recommend.on }
      assert.deepEqual(count, { child: 1, recommend: 1 }, 'composed rows ' + json(count))
      assert.deepEqual(on, expected, title + ': ' + json(on))
    })
  }

  caseTest('F05-1', 'hosted', 'native scheduler and session services without global UI, nested instance or unrestricted tools', async (t) => {
    // Supply the optional parent row enabled before core so a missing guard can't pass by absence.
    const beforeCore = [{ insert: [{ id: SCHEDULER.instance, name: SCHEDULER.instance }] }]
    const { core, effective } = await launch(t, [[ROWS.instanceChild]], { beforeCore })
    for (const id of SCHEDULER.enabled) assert.deepEqual(await effective(id), { count: 1, on: true }, id)
    for (const id of [SCHEDULER.ui, SCHEDULER.instance]) assert.deepEqual(await effective(id), { count: 1, on: false }, id)
    // Stock tools can be inherited from the host or mounted inside a preset. Legacy local reminders share names.
    assert.deepEqual(insertedRows(core).filter((row) => row.name === SCHEDULER.tools), [])
  })
}
