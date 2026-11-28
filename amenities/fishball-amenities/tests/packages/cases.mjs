/**
 * The amenities split (the user's decision, 2026-11-21; constants.mjs quotes it), from the umbrella's
 * side: black-box rows read from manifests, bundle patches (as the current DSH's own overlay loader
 * reads them), DSH's own bundle inspection, the npm pack listing and import specifiers. The members
 * and their library are this package's dependencies, reached by name (../support/packages.mjs). No
 * implementation file is opened; the static rows read only the specifiers.
 *
 * Techniques: Equivalence Partitioning per package (AM-EP; the partitions are the three members and the
 * umbrella), a Decision Table for dsh.client (AM-DT-01: browser code yes/no x dsh.client present) and for
 * the umbrella's rows against each member's own (AM-DT-02), Boundary Values on the pinned version
 * (AM-BVA-01: exactly 1.0.0-alpha.1, not a range) and static rows (AM-SC: no import leaves a member's
 * root, no member imports another, each member takes the follower from fishball-shared).
 *
 * Not here: AM-EP-07 (the repository root's workspaces) is the repository's concern, an integration row.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { importDsh } from 'fishball-test-helpers/dsh'
import { CONSULTANT, LIBRARY, MEMBERS, PACKAGES, UMBRELLA, VERSION, dirOf, fileOf, manifestOf } from '../support/packages.mjs'
import { packedFiles } from '../support/pack.mjs'
import { removeTemps } from '../support/temp.mjs'
import { CONSULTANT_PRESET, DSH, LIBRARY_EXPORTS, MANIFEST, OLD_FOLDER, PATH_ROW, SOURCE } from './constants.mjs'
import { bareName, bundledOf, dependencyOf, describeRef, dshInspect, inside, json, memberRefs, patchRows } from './observe.mjs'

const ID = Object.freeze({
  ep01: 'AM-EP-01', ep02: 'AM-EP-02', ep03: 'AM-EP-03', ep04: 'AM-EP-04', ep05: 'AM-EP-05', ep06: 'AM-EP-06', ep08: 'AM-EP-08',
  collection: 'AM-COLLECTION',
  dt01: 'AM-DT-01', dt02: 'AM-DT-02', bva01: 'AM-BVA-01', sc01: 'AM-SC-01', sc02: 'AM-SC-02', sc03: 'AM-SC-03',
})
/**
 * The per-session taskboard rewrite (docs/plugins/fishball-taskboard.md §1, §9, 2026-11-29): it no
 * longer uses fishball-shared, and its patch and the umbrella's (repeated) disable DSH's native Goal
 * round driver and Web Goal bar. Kept beside AM-EP-05 / AM-SC-03, the only rows it changes.
 */
const LIBRARY_FREE = Object.freeze({
  member: 'fishball-taskboard',
  nativeGoalRows: Object.freeze([
    Object.freeze({ id: 'goal-round-driver', name: '@deepseek-ai/dsh-goal-round-driver' }),
    Object.freeze({ id: 'ui-goal', name: '@deepseek-ai/dsh-client-ui-goal' }),
  ]),
})
const idName = (row) => ({ id: row?.id, name: row?.name })
const byId = (rows) => [...rows].sort((a, b) => String(a.id).localeCompare(String(b.id)))
/** Every folder name a member had or has: its own name and its old folder inside the umbrella. */
const MEMBER_FOLDERS = Object.freeze(MEMBERS.flatMap((m) => [m.name, OLD_FOLDER(m.name)]))
const topFolder = (file) => String(file).replace(/^\.\//, '').split('/')[0]
const role = (pkg) => (pkg === UMBRELLA ? 'the umbrella ' : 'member ') + pkg.name

export function registerAmenityPackageCases() {
  after(removeTemps)
  for (const pkg of PACKAGES) {
    // ---- AM-EP-01 / AM-BVA-01: its own package, name and version, a DSH bundle ----
    caseTest(ID.ep01, pkg.name, `${role(pkg)} has its own package.json named ${pkg.name}`, () => {
      assert.equal(manifestOf(pkg).name, pkg.name)
    })
    caseTest(ID.bva01, pkg.name, `${role(pkg)}'s version is exactly ${VERSION}`, () => {
      assert.equal(manifestOf(pkg).version, VERSION)
    })
    caseTest(ID.ep01, pkg.name + ' bundle', `${role(pkg)} declares dsh.bundle.patch naming an existing patch file`, async () => {
      assert.ok((await patchRows(pkg)).length > 0, pkg.name + "'s patch inserts no row")
    })
    caseTest(ID.ep01, pkg.name + ' inspect', `DSH's own bundle inspection accepts ${role(pkg)} on its own as bundle ${pkg.name}@${VERSION}`, async () => {
      const answer = await dshInspect(dirOf(pkg))
      assert.notEqual(answer.status, 'refused', json(answer))
      assert.equal(answer.bundle, true, json(answer))
      assert.equal(answer.name, pkg.name, json(answer))
      assert.equal(answer.version, VERSION, json(answer))
    })

    // ---- AM-DT-01: dsh.client exactly on the packages with browser code ----
    if (pkg.browser) {
      caseTest(ID.dt01, pkg.name, `${role(pkg)} has browser code: dsh.client (platform ${MANIFEST.clientPlatform}), exports ${MANIFEST.clientExport} and ships ${MANIFEST.clientFile}`, async () => {
        const manifest = manifestOf(pkg)
        assert.equal(manifest[MANIFEST.dsh]?.[MANIFEST.client]?.platform, MANIFEST.clientPlatform, 'dsh.client: ' + json(manifest[MANIFEST.dsh]?.[MANIFEST.client]))
        const target = manifest[MANIFEST.exports]?.[MANIFEST.clientExport]
        assert.equal(typeof target, 'string', 'exports: ' + json(manifest[MANIFEST.exports]))
        assert.equal(path.posix.normalize(target), MANIFEST.clientFile)
        assert.ok(fs.existsSync(fileOf(pkg, MANIFEST.clientFile)), MANIFEST.clientFile + ' is missing')
        const packed = await packedFiles(dirOf(pkg))
        assert.ok(packed.includes(MANIFEST.clientFile), pkg.name + "'s packed files lack " + MANIFEST.clientFile + ': ' + json(packed))
      })
    } else {
      caseTest(ID.dt01, pkg.name, `${role(pkg)} has no browser code: no dsh.client`, () => {
        const dsh = manifestOf(pkg)[MANIFEST.dsh] ?? {}
        assert.equal(Object.hasOwn(dsh, MANIFEST.client), false, 'dsh.client: ' + json(dsh[MANIFEST.client]))
      })
    }
  }

  // ---- AM-EP-02: a member installed alone uses its own patch, which inserts only its own row ----
  for (const m of MEMBERS) {
    caseTest(ID.ep02, m.name, `${m.name}'s own patch inserts exactly one row, id ${m.name}, named by the package ${m.name} (no path row)`, async () => {
      assert.deepEqual((await patchRows(m)).map(idName), [{ id: m.name, name: m.name }])
    })
  }

  // ---- AM-EP-03: the umbrella's patch inserts its own row and every member's row, by package name ----
  // It also carries the consultant's preset row and, inside it, the advisor plugin row (patchRows lists
  // nested preset plugins too); neither is a package row, so neither is named after a package.
  const packageRows = [UMBRELLA, ...MEMBERS, CONSULTANT].map(({ name }) => ({ id: name, name }))
  const presetRows = [CONSULTANT_PRESET, ...CONSULTANT_PRESET.plugins].map(idName)
  const collectionRows = [...packageRows, ...presetRows]
  caseTest(ID.ep03, 'rows', `the umbrella's patch inserts exactly the rows ${packageRows.map((r) => r.name).join(', ')}, each id equal to its package name, and the consultant preset rows ${presetRows.map((r) => r.id).join(', ')}`, async () => {
    const rows = (await patchRows(UMBRELLA)).map(idName)
    assert.deepEqual(byId(rows), byId(collectionRows))
  })
  caseTest(ID.ep03, 'no path row', "the umbrella's patch names no row by a ./, ../, / or file: path", async () => {
    const rows = await patchRows(UMBRELLA)
    assert.deepEqual(rows.filter((r) => typeof r?.name !== 'string' || PATH_ROW.test(r.name)).map((r) => r?.id + ': ' + json(r?.name)), [])
  })
  caseTest(ID.ep03, 'unique ids', "no row id appears twice in the umbrella's patch", async () => {
    const ids = (await patchRows(UMBRELLA)).map((r) => r?.id)
    assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [])
  })

  // ---- AM-DT-02: through the umbrella, each member gets the same row its own patch would insert ----
  for (const m of MEMBERS) {
    caseTest(ID.dt02, m.name, `the umbrella's ${m.name} row equals the row ${m.name}'s own patch inserts`, async () => {
      const own = await patchRows(m)
      const carried = (await patchRows(UMBRELLA)).filter((r) => r?.id === m.name)
      assert.deepEqual(carried, own)
    })
  }

  // ---- AM-EP-04: the umbrella pulls every member in (and their library), pinned and bundled ----
  for (const p of [...MEMBERS, LIBRARY]) {
    caseTest(ID.ep04, p.name, `the umbrella lists ${p.name} in dependencies at exactly ${VERSION} and in bundleDependencies`, () => {
      const manifest = manifestOf(UMBRELLA)
      assert.equal(dependencyOf(manifest, p.name), VERSION, 'dependencies: ' + json(manifest[MANIFEST.dependencies]))
      assert.ok(bundledOf(manifest).includes(p.name), MANIFEST.bundled.join('/') + ': ' + json(bundledOf(manifest)))
    })
  }

  // ---- AM-EP-05: each member carries fishball-shared itself, except the taskboard (no longer uses it) ----
  for (const m of MEMBERS) {
    if (m.name === LIBRARY_FREE.member) {
      caseTest(ID.ep05, m.name, `${m.name} names ${LIBRARY.name} in no dependency field and does not bundle it`, () => {
        const manifest = manifestOf(m)
        const named = MANIFEST.depFields.filter((f) => Object.hasOwn(manifest[f] ?? {}, LIBRARY.name))
        assert.deepEqual(named, [], 'dependency fields naming ' + LIBRARY.name)
        assert.ok(!bundledOf(manifest).includes(LIBRARY.name), MANIFEST.bundled.join('/') + ': ' + json(bundledOf(manifest)))
      })
      continue
    }
    caseTest(ID.ep05, m.name, `${m.name} lists ${LIBRARY.name} in dependencies at exactly ${VERSION} and in bundleDependencies`, () => {
      const manifest = manifestOf(m)
      assert.equal(dependencyOf(manifest, LIBRARY.name), VERSION, 'dependencies: ' + json(manifest[MANIFEST.dependencies]))
      assert.ok(bundledOf(manifest).includes(LIBRARY.name), MANIFEST.bundled.join('/') + ': ' + json(bundledOf(manifest)))
    })
  }

  caseTest(ID.collection, 'version', 'collection pins and bundles the consultant at the batch version', () => {
    const collection = manifestOf(UMBRELLA)
    assert.equal(collection.dependencies?.[CONSULTANT.name], VERSION)
    assert.equal(collection.bundleDependencies?.filter((name) => name === CONSULTANT.name).length, 1)
    assert.equal(collection.version, VERSION)
    const own = manifestOf(CONSULTANT)
    assert.equal(own.name, CONSULTANT.name)
    assert.equal(own.version, VERSION)
    assert.equal(own.dependencies?.[LIBRARY.name], VERSION)
    assert.ok(own.bundleDependencies?.includes(LIBRARY.name))
  })
  caseTest(ID.collection, 'row', 'the standalone and collection patches insert the same single consultant row', async () => {
    const expected = { id: CONSULTANT.name, name: CONSULTANT.name, config: {} }
    const plainRow = async (pkg) => (await patchRows(pkg)).filter((row) => row.id === CONSULTANT.name || row.name === CONSULTANT.name)
    const carried = await plainRow(UMBRELLA)
    assert.deepEqual(carried, [expected])
    assert.deepEqual(await plainRow(CONSULTANT), carried)
  })
  caseTest(ID.collection, 'all rows', "the standalone consultant patch inserts only its row and its preset rows, and the collection carries each of them identically", async () => {
    const own = await patchRows(CONSULTANT)
    assert.deepEqual(byId(own.map(idName)), byId([{ id: CONSULTANT.name, name: CONSULTANT.name }, ...presetRows]))
    const ownIds = new Set(own.map((row) => row.id))
    assert.deepEqual(byId((await patchRows(UMBRELLA)).filter((row) => ownIds.has(row?.id))), byId(own))
  })
  caseTest(ID.collection, 'preset', 'the standalone and collection patches each insert the same single consultant preset row, whose only plugin is the advisor', async () => {
    const presetsOf = async (pkg) => (await patchRows(pkg)).filter((row) => row?.id === CONSULTANT_PRESET.id)
    const own = await presetsOf(CONSULTANT)
    const carried = await presetsOf(UMBRELLA)
    for (const [label, presets] of [[CONSULTANT.name, own], [UMBRELLA.name, carried]]) {
      assert.equal(presets.length, 1, label + ' inserts the preset row ' + presets.length + ' times')
      const [preset] = presets
      assert.equal(preset.name, CONSULTANT_PRESET.name, label)
      assert.equal(preset.config?.id, CONSULTANT_PRESET.presetId, label)
      assert.deepEqual(preset.config?.plugins, CONSULTANT_PRESET.plugins, label)
    }
    assert.deepEqual(carried, own)
  })

  // ---- AM-EP-06: the umbrella ships no member folder of its own ----
  caseTest(ID.ep06, 'files', `the umbrella's files list no member folder (${MEMBER_FOLDERS.join(', ')})`, () => {
    const files = manifestOf(UMBRELLA)[MANIFEST.files] ?? []
    assert.deepEqual(files.filter((f) => MEMBER_FOLDERS.includes(topFolder(f))), [])
  })
  caseTest(ID.ep06, 'packed', "the umbrella's own packed files hold no member module (only a bundled node_modules copy may)", async () => {
    const own = (await packedFiles(dirOf(UMBRELLA))).filter((f) => !f.split('/').some((part) => SOURCE.skip.includes(part)))
    assert.ok(own.length > 0, UMBRELLA.name + ' is not packed')
    assert.deepEqual(own.filter((f) => MEMBER_FOLDERS.includes(topFolder(f))), [])
  })

  // ---- AM-EP-08: fishball-shared carries the members' follower beside the ui seam ----
  caseTest(ID.ep08, 'exports', `${LIBRARY.name} exports ${LIBRARY_EXPORTS.follower.exportKey} (an existing file) and still ${LIBRARY_EXPORTS.seam.exportKey}`, () => {
    const exports = manifestOf(LIBRARY)[MANIFEST.exports] ?? {}
    for (const { exportKey, exportFile } of [LIBRARY_EXPORTS.follower, LIBRARY_EXPORTS.seam]) {
      assert.equal(exports[exportKey], exportFile, 'exports: ' + json(exports))
      assert.ok(fs.existsSync(fileOf(LIBRARY, exportFile)), exportFile + ' is missing')
    }
  })

  // ---- AM-SC: static rows over every member source file on disk ----
  for (const m of MEMBERS) {
    caseTest(ID.sc01, m.name, `no file of ${m.name} imports a path outside its own package root`, async () => {
      const refs = (await memberRefs()).filter((r) => r.member === m && r.at !== undefined && !inside(dirOf(m), r.at))
      assert.deepEqual(refs.map(describeRef), [])
    })
    caseTest(ID.sc02, m.name, `${m.name} imports no other member (by name or path) and its manifest names none`, async () => {
      const others = MEMBERS.filter((o) => o !== m)
      const code = (await memberRefs()).filter((r) => r.member === m && (r.at !== undefined ? others.some((o) => inside(dirOf(o), r.at)) : others.some((o) => o.name === bareName(r.specifier))))
      const manifest = manifestOf(m)
      const named = [...MANIFEST.depFields, ...MANIFEST.bundled].flatMap((f) => {
        const v = manifest[f]
        return (Array.isArray(v) ? v : Object.keys(v ?? {})).filter((n) => others.some((o) => o.name === n)).map((n) => 'package.json ' + f + ': ' + n)
      })
      assert.deepEqual([...code.map(describeRef), ...named], [])
    })
    if (m.name === LIBRARY_FREE.member) {
      caseTest(ID.sc03, m.name, `${m.name} imports nothing of ${LIBRARY.name}, and the umbrella's patch disables ${LIBRARY_FREE.nativeGoalRows.map((r) => r.id).join(' and ')} as the taskboard's own does`, async () => {
        const refs = (await memberRefs()).filter((r) => r.member === m && bareName(r.specifier) === LIBRARY.name)
        assert.deepEqual(refs.map(describeRef), [])
        const { loadOverlayPatches } = await importDsh(DSH.patchLoader)
        for (const pkg of [UMBRELLA, m]) {
          const file = fileOf(pkg, manifestOf(pkg)[MANIFEST.dsh][MANIFEST.bundle][MANIFEST.patchField])
          const entries = loadOverlayPatches(DSH.patchLabel, file)
          for (const row of LIBRARY_FREE.nativeGoalRows) {
            const found = entries.filter((e) => e?.id === row.id)
            assert.equal(found.length, 1, pkg.name + ': one patch entry for ' + row.id + ': ' + json(found))
            assert.deepEqual([found[0].name, found[0].disabled], [row.name, true], pkg.name + ': ' + row.id + ' disabled under its package name')
          }
        }
      })
      continue
    }
    caseTest(ID.sc03, m.name, `${m.name} takes the fishballInstance follower from ${LIBRARY_EXPORTS.follower.specifier}`, async () => {
      const refs = (await memberRefs()).filter((r) => r.member === m)
      assert.ok(refs.some((r) => r.specifier === LIBRARY_EXPORTS.follower.specifier), m.name + ' never imports ' + LIBRARY_EXPORTS.follower.specifier + ': ' + json(refs.map(describeRef)))
    })
  }
}
