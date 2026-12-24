/**
 * HOST-EP-03 row 7 (which rows a hosted child holds from core) and the placed set, with the REAL
 * fishball-core of the sibling dsh-fishball checkout: its bundle patch as each SDK's own
 * dsh-app-boot parses it, and what the instance's `composedProfile` places in the child profile.
 *
 * Re-baselined for the unified bundle (this repo 8fdd0ef "place unified fishball-core bundle",
 * PLACEMENT.retiredBundle fishball-ui; dsh-fishball 117cb2a2 "Combine fishball-core + fishball-ui
 * components"): the Fishball page and Recommended tab rows are core's own rows now,
 * each a path row into its own ui/ sub-package. The hosted set places amenities before core.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { cleanups } from '@dsh-instance/test-helpers/scratch'
import { cordisOf, importSdk } from '@dsh-instance/test-helpers/sdk'
import { missingSibling } from '@dsh-instance/test-helpers/siblings'
import { composeChild, coreDir, corePatch, findRows, insertedBy, nearestManifestDir, rowFile } from './support/compose.mjs'
import { CORE_ROWS, MODE, SET } from './support/constants.mjs'

const skip = missingSibling('fishball')
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

eachSdk((sdk) => {
  caseTest(sdk, 'HOST-UC-08', 'mode', "the instance's own launch file makes the real core hosted: the Preview Notice version is set, and not without it; the Recommended tab runs in both, and no fishball-child-plugins row exists (DESIGN §28)", async (t) => {
    const c = await composeChild(sdk, cleanups(t))
    const [Context, { interpolate }] = [await cordisOf(sdk), await importSdk(sdk, '@deepseek-ai/cordis-plugin-loader')]
    const rowOf = (id) => findRows(c.entries, id)[0]
    const modeOf = async (overlayPaths) => {
      const ctx = new Context()
      ctx.provide('profileContext', Object.freeze({ startedBundles: [], overlayPaths }))
      const valueOf = (value) => interpolate(ctx, { value }).value
      try {
        return [!valueOf(rowOf(MODE.recommend).disabled), valueOf(rowOf(MODE.settings).config)[MODE.notice]]
      } finally { await ctx.fiber.dispose() }
    }
    assert.deepEqual(await modeOf([path.join(c.paths.launches, c.record.instanceId, MODE.launchFile)]), [true, MODE.noticeVersion])
    assert.deepEqual(await modeOf([]), [true, undefined])
    assert.deepEqual(findRows(c.entries, MODE.removed), [])
  }, { skip })

  caseTest(sdk, 'HOST-EP-03', 7, "core's patch has no path row whose nearest package.json is fishball-core's, except its guards row fishball-core-guards", async () => {
    const own = fs.realpathSync(coreDir())
    const into = insertedBy(await corePatch(sdk)).filter((r) => rowFile(r.name) !== null && nearestManifestDir(rowFile(r.name)) === own).map((r) => r.id)
    assert.deepEqual(into, [CORE_ROWS.guardsRow])
  }, { skip })

  // OUTDATED (8fdd0ef / dsh-fishball 117cb2a2): was "core's patch inserts neither fishball-page nor
  // fishball-recommend-plugins (they are fishball-ui's since F-UI)". fishball-ui merged into core.
  caseTest(sdk, 'HOST-EP-03', 7, "core's patch inserts the Fishball UI rows (fishball-page, fishball-recommend-plugins) as path rows into their own ui/ packages (unified bundle, 8fdd0ef)", async () => {
    const rows = insertedBy(await corePatch(sdk))
    const own = fs.realpathSync(coreDir())
    for (const id of CORE_ROWS.uiPackageRows) {
      const row = rows.find((r) => r.id === id)
      assert.ok(row, "core's patch has no " + id + ' row')
      const file = rowFile(row.name)
      assert.ok(file, id + ' is not a path row: ' + row.name)
      const dir = nearestManifestDir(file)
      assert.notEqual(dir, own, id + " resolves to core's own manifest")
      assert.ok(dir.startsWith(own + path.sep), id + ' points outside core: ' + dir)
    }
  }, { skip })

  caseTest(sdk, 'HOST-EP-03', 7, `core's patch inserts no slim child row (${CORE_ROWS.slim.join(', ')}) and its main row ${CORE_ROWS.main.id} is the ${CORE_ROWS.main.name} subpath`, async () => {
    const rows = insertedBy(await corePatch(sdk))
    assert.deepEqual(rows.filter((r) => CORE_ROWS.slim.includes(r.id)).map((r) => r.id), [])
    assert.deepEqual(rows.filter((r) => r.id === CORE_ROWS.main.id).map((r) => r.name), [CORE_ROWS.main.name])
  }, { skip })

  caseTest(sdk, 'HOST-EP-03', 7, 'a hosted child places core as its only Fishball bundle (last), with an amenity member core bundles copied as a dependency, not selected or recorded, and no standalone fishball-ui', async (t) => {
    const c = await composeChild(sdk, cleanups(t))
    const manifest = readJson(path.join(c.profile, 'package.json'))
    const bundles = manifest.dsh.profile.bundles
    assert.deepEqual(bundles.filter((b) => b.startsWith('fishball-')), [...SET.placed])
    assert.equal(bundles.at(-1), SET.placed.at(-1), 'core is not last: ' + JSON.stringify(bundles))
    const record = readJson(path.join(c.profile, 'fishball-placement.json'))
    assert.deepEqual(record.placed, [...SET.placed])
    for (const dir of ['vendor', 'node_modules']) {
      assert.equal(fs.existsSync(path.join(c.profile, dir, SET.retired)), false, SET.retired + ' in ' + dir)
      assert.ok(fs.existsSync(path.join(c.profile, dir, SET.member, 'package.json')), SET.member + ' missing in ' + dir)
    }
    assert.equal(Object.hasOwn(manifest.dependencies ?? {}, SET.retired), false, SET.retired + ' is a dependency')
    assert.ok(Object.hasOwn(manifest.dependencies ?? {}, SET.member), SET.member + ' is not a dependency')
  }, { skip })
})
