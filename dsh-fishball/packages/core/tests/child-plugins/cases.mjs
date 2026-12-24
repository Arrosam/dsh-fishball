/**
 * CHILD-PLUGINS, fishball-core's part that core's own patch decides (DESIGN.md §28): a hosted child
 * offers the same Plugins page as a standalone Fishball, so fishball-recommend-plugins runs in both modes
 * and no fishball-child-plugins row (the 2026-11-20 workaround) exists. A child is instance-run when one of
 * the launch's --patch files is the instance's own launch file (fishball-test-helpers/instance-launch).
 * Level: integration, offline: the current DSH's dsh-app-boot composes its shipped bundles, core's
 * cordis.patch.yml and the launch overlay files (loadOverlayPatches, composeEntries); each row's `disabled`
 * is resolved by DSH's own loader (cordis-plugin-loader interpolate) against a real cordis Context providing
 * `profileContext` with those files' paths. Nothing of fishball-ui is loaded: only core's patch names the row.
 *
 * | Case | Technique | Input | Expected |
 * |---|---|---|---|
 * | CP-R1-01 | DT rule 1, EP | no launch overlay | recommend composed once and on; no fishball-child-plugins |
 * | CP-R1-02 | DT rule 2, EP | the instance's launch file | the same |
 * | CP-R1-07 | EP, BVA (near misses) | every launch of the shared table: homes, ids, near misses of each path segment | recommend on for all |
 * | CP-R1-08 | BVA (no context, no field) | two rows of that table | recommend on |
 * | F05-1 | EP | the instance's launch file | the scheduler's backend rows on, its global UI and a nested instance off |
 *
 * CP-R1-03, -05, -06 and -09 (which files make the mode, exactly one of the two rows on) went with the mode
 * itself. DSH's Preview Notice row still follows the mode: NOTICE rows, fishball-integration-core-ui.
 */
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { launchContext, launchFileOf, overLaunches } from 'fishball-test-helpers/instance-launch'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { composedWith, corePatchRows, findRows, insertedRows, patchOf, resolvedWith } from '../support/core-static.mjs'
import { ROWS, SCHEDULER, SCRATCH } from './constants.mjs'

/** One launch overlay file's text: a patch inserting the given row ids. */
const overlayYaml = (ids) => SCRATCH.insertHead + ids.map((id) => '    - { id: ' + id + ', name: ' + ROWS.moduleName + ' }\n').join('')

const temp = new TempDirsHelper()
/** A scratch folder removed when the case ends. */
function scratch(t) {
  const dir = temp.make(SCRATCH.prefix)
  t.after(() => temp.remove(dir))
  return dir
}

const launchFile = (...ids) => Object.freeze({ launch: true, ids })
/** Decision table of the mode: [id, title, overlay files]; the expected rows are the same. */
const MODES = Object.freeze([
  ['CP-R1-01', 'standalone: no launch overlay', []],
  ['CP-R1-02', 'instance-run: the instance\'s launch file', [launchFile(ROWS.instanceChild)]],
])
const RUNS = Object.freeze({ count: 1, on: true })
const ABSENT = Object.freeze({ count: 0, on: [] })

/**
 * The profile DSH composes for a launch with these overlay files ({launch: the instance's own launch
 * file, ids: the row ids it inserts}), with an effective state query ('on' = the row runs).
 */
async function launch(t, overlayFiles, { beforeCore = [] } = {}) {
  const home = scratch(t)
  const overlayPaths = []
  const overlays = []
  for (const [i, { launch, ids }] of overlayFiles.entries()) {
    const file = launch ? launchFileOf(home) : path.join(home, i + '-' + SCRATCH.overlayFile)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, ids.length === 0 ? SCRATCH.empty : overlayYaml(ids))
    overlayPaths.push(file)
    overlays.push(await patchOf(path.dirname(file), path.basename(file)))
  }
  const core = await corePatchRows()
  const rows = await composedWith(beforeCore, core, ...overlays)
  const effective = async (id, context = launchContext({ overlayPaths })) => {
    const found = findRows(rows, id)
    const on = await Promise.all(found.map(async (row) => !(await resolvedWith(row.disabled, context))))
    return { count: found.length, on: on.length === 1 ? on[0] : on }
  }
  return { core, effective }
}

export function registerChildPluginCases() {
  for (const [id, title, overlays] of MODES) {
    caseTest(id, 'mode', title + ': the Recommended tab runs, nothing hides DSH\'s installs', async (t) => {
      const { effective } = await launch(t, overlays)
      assert.deepEqual(await effective(ROWS.recommend), RUNS, ROWS.recommend)
      assert.deepEqual(await effective(ROWS.removed), ABSENT, ROWS.removed)
    })
  }

  caseTest('CP-R1-07 CP-R1-08', 'paths', 'the Recommended tab runs whatever the patch files\' paths, for every launch of the shared table', async (t) => {
    const { effective } = await launch(t, [])
    const { actual, expected } = await overLaunches((context) => effective(ROWS.recommend, context), { hosted: RUNS, standalone: RUNS })
    assert.deepEqual(actual, expected)
  })

  caseTest('F05-1', 'hosted', 'native scheduler and session services without global UI, nested instance or unrestricted tools', async (t) => {
    // Supply the optional parent row enabled before core so a missing guard can't pass by absence.
    const beforeCore = [{ insert: [{ id: SCHEDULER.instance, name: SCHEDULER.instance }] }]
    const { core, effective } = await launch(t, [launchFile(ROWS.instanceChild)], { beforeCore })
    for (const id of SCHEDULER.enabled) assert.deepEqual(await effective(id), { count: 1, on: true }, id)
    for (const id of [SCHEDULER.ui, SCHEDULER.instance]) assert.deepEqual(await effective(id), { count: 1, on: false }, id)
    // Stock tools can be inherited from the host or mounted inside a preset. Legacy local reminders share names.
    assert.deepEqual(insertedRows(core).filter((row) => row.name === SCHEDULER.tools), [])
  })
}
