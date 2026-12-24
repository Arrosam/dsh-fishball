/**
 * DSH's Preview Notice beside core and fishball-ui (E-FIX-3 B7; old test/v3/fishball-ui/package
 * EFIX3-UI-* and NOCORE-NOTICE): core's patch carries one notice op that resolves the notice version only
 * when one of the launch's patch files is the instance's own launch file, and the owner's layer still wins.
 *
 * Techniques: DT, EP and BVA over launches (fishball-test-helpers/instance-launch) × startedBundles, a drift
 * check against DSH's own welcome step. Level: integration (DSH's patch loader, composer and evaluator).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { dshPackageDir } from 'fishball-test-helpers/dsh'
import { launchContext, launchFileOf, overLaunches } from 'fishball-test-helpers/instance-launch'
import { composedWithCore, corePatch, patches, rowOps } from '../support/core-patch.mjs'
import { show } from '../support/cases.mjs'
import { CORE_STARTED, NOTICE } from './constants.mjs'

const noticeOp = async () => {
  const ops = rowOps(await corePatch()).filter((op) => op.id === NOTICE.row)
  assert.equal(ops.length, 1, `core's patch has ${ops.length} ${NOTICE.row} ops`)
  return ops[0]
}
const versionIn = async (config, profileContext) => (await patches.resolve(config, profileContext))?.[NOTICE.field]

export function registerNoticeCases() {
  caseTest('EFIX3-UI-SHAPE-01', 'row', `core's patch has one op {id: ${NOTICE.row}, config: {${NOTICE.field}: …}}: only that config key, no disabled, no name`, async () => {
    const op = await noticeOp()
    assert.deepEqual(Object.keys(op).sort(), ['config', 'id'])
    assert.deepEqual(Object.keys(op.config ?? {}), [NOTICE.field])
  })
  caseTest('EFIX3-UI-SHAPE-01', 'version drift', `DSH's copy version is ${NOTICE.version} in the current DSH's welcome step (${NOTICE.source.pkg})`, () => {
    const text = fs.readFileSync(path.join(dshPackageDir(NOTICE.source.pkg), NOTICE.source.file), 'utf8')
    assert.equal(text.match(NOTICE.source.pattern)?.[1], NOTICE.version)
  })
  caseTest('EFIX3-UI-SHAPE-01', 'composed', `composed with DSH's own layers and core's patch: the ${NOTICE.row} row exists and carries the notice config`, async () => {
    const rows = patches.findRows(await composedWithCore(), NOTICE.row)
    assert.equal(rows.length, 1)
    assert.ok(Object.hasOwn(rows[0].config ?? {}, NOTICE.field), show(rows[0]))
  })
  for (const [part, startedBundles] of [['core started', CORE_STARTED], ['EP-02 none started', []]]) {
    caseTest('EFIX3-UI-DT-01', 'EP-01 NOCORE-NOTICE ' + part, `${NOTICE.field} resolves to ${NOTICE.version} exactly when a patch file of the launch is the instance's own launch file`, async () => {
      const { config } = await noticeOp()
      const { actual, expected } = await overLaunches((context) => versionIn(config, context), { hosted: NOTICE.version, standalone: undefined, startedBundles })
      assert.deepEqual(actual, expected)
    })
  }
  caseTest('EFIX3-UI-OWNER-01', 'owner layer', `the owner's profile layer setting ${NOTICE.row}.config.${NOTICE.field} still wins over core's (composed by DSH after the bundle patches)`, async () => {
    const [row] = patches.findRows(await composedWithCore([{ id: NOTICE.row, config: { [NOTICE.field]: NOTICE.ownerValue } }]), NOTICE.row)
    assert.equal(await versionIn(row.config, launchContext({ overlayPaths: [launchFileOf('/fbtest-home')] }, CORE_STARTED)), NOTICE.ownerValue)
  })
}
