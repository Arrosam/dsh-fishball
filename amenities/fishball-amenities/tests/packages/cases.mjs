/**
 * The amenities split (the user's decision, 2026-11-21; constants.mjs quotes it), from the umbrella's
 * side: black-box rows read from manifests, bundle patches (as the current DSH's own overlay loader
 * reads them), DSH's own bundle inspection, the npm pack listing and the shipped files' import
 * specifiers. The expected roster is ../support/packages.mjs; every member, the consultant included,
 * passes the same rows, and only its expected patch rows differ.
 *
 * Techniques: Equivalence Partitioning per package (AM-EP; the partitions are the three members and
 * the umbrella), a Decision Table for dsh.client (AM-DT-01: browser code yes/no × dsh.client present)
 * and for the umbrella's rows against each member's own (AM-DT-02), Boundary Values on the pinned
 * version (AM-BVA-01 inside AM-EP-01 and AM-EP-04: exactly 1.1.0-alpha.1, not a range), static rows over
 * shipped code (AM-SC: no import leaves a member's root, no member imports another, each member takes
 * the follower from fishball-shared) and the patch-entry partition of DSH's native Goal rows (AM-EP-02:
 * none in any patch).
 *
 * Not here: AM-EP-07 (the repository root's workspaces) is the repository's concern, an integration row.
 * Neither is the umbrella's release tarball carrying its bundled members: the workspace pack bundles
 * nothing (the release script stages them), so only the release artifact can show it (integration).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { LIBRARY, MEMBERS, PACKAGES, UMBRELLA, VERSION, shaped } from '../support/packages.mjs'
import { packedFiles } from '../support/pack.mjs'
import { LIBRARY_EXPORTS, MANIFEST, NATIVE_GOAL_ROW_IDS, OLD_FOLDER, SOURCE } from './constants.mjs'
import { bareName, bundledOf, byId, describeRef, dshInspect, insertedOf, inside, json, memberRefs, patchOf, temps } from './observe.mjs'

const ID = Object.freeze({
  ep01: 'AM-EP-01', ep02: 'AM-EP-02', ep04: 'AM-EP-04', ep06: 'AM-EP-06', ep08: 'AM-EP-08',
  dt01: 'AM-DT-01', dt02: 'AM-DT-02', sc: 'AM-SC-01…03',
})
/** Every folder name a member had or has: its own name and its old folder inside the umbrella. */
const MEMBER_FOLDERS = Object.freeze(MEMBERS.flatMap((m) => [m.name, OLD_FOLDER(m.name)]))
const topFolder = (file) => String(file).replace(/^\.\//, '').split('/')[0]
const role = (pkg) => (pkg === UMBRELLA ? 'the umbrella ' : 'member ') + pkg.name
/** Who must depend on (exactly VERSION) and bundle (once) whom: the umbrella its members and their library, each member the library. */
const CARRIES = Object.freeze([[UMBRELLA, [...MEMBERS, LIBRARY]], ...MEMBERS.map((m) => [m, [LIBRARY]])])

/** What a manifest's dsh.client, exports and packed files say against the package's browser code (AM-DT-01). */
async function clientProblems(pkg) {
  const manifest = pkg.manifest()
  const client = manifest[MANIFEST.dsh]?.[MANIFEST.client]
  if (!pkg.browser) return client === undefined ? [] : ['dsh.client without browser code: ' + json(client)]
  const target = manifest[MANIFEST.exports]?.[MANIFEST.clientExport]
  const packed = await packedFiles(pkg.dir)
  return [
    ...(client?.platform === MANIFEST.clientPlatform ? [] : ['dsh.client: ' + json(client)]),
    ...(typeof target === 'string' && path.posix.normalize(target) === MANIFEST.clientFile ? [] : ['exports: ' + json(manifest[MANIFEST.exports])]),
    ...(fs.existsSync(pkg.file(MANIFEST.clientFile)) && packed.includes(MANIFEST.clientFile) ? [] : [MANIFEST.clientFile + ' is not shipped']),
  ]
}

/** What breaks AM-SC for one member: a path leaving its root, another member named in code or manifest, no follower import. */
async function importProblems(member) {
  const others = MEMBERS.filter((o) => o !== member)
  const refs = (await memberRefs()).filter((r) => r.member === member)
  const isOther = (r) => (r.at !== undefined ? others.some((o) => inside(o.dir, r.at)) : others.some((o) => o.name === bareName(r.specifier)))
  const manifest = member.manifest()
  return [
    ...refs.filter((r) => r.at !== undefined && !inside(member.dir, r.at)).map((r) => 'leaves the package: ' + describeRef(r)),
    ...refs.filter(isOther).map((r) => 'imports another member: ' + describeRef(r)),
    ...[...MANIFEST.depFields, ...MANIFEST.bundled].flatMap((f) => {
      const v = manifest[f]
      return (Array.isArray(v) ? v : Object.keys(v ?? {})).filter((n) => others.some((o) => o.name === n)).map((n) => 'package.json ' + f + ': ' + n)
    }),
    ...(refs.some((r) => r.specifier === LIBRARY_EXPORTS.follower.specifier) ? [] : ['never imports ' + LIBRARY_EXPORTS.follower.specifier]),
  ]
}

export function registerAmenityPackageCases() {
  after(() => temps.removeAll())
  for (const pkg of PACKAGES) {
    caseTest(ID.ep01, pkg.name + ' inspect', `DSH's own bundle inspection accepts ${role(pkg)} on its own as bundle ${pkg.name}@${VERSION}`, async () => {
      const answer = await dshInspect(pkg.dir)
      assert.notEqual(answer.status, 'refused', json(answer))
      assert.deepEqual({ bundle: answer.bundle, name: answer.name, version: answer.version }, { bundle: true, name: pkg.name, version: VERSION })
    })
    caseTest(ID.dt01, pkg.name, `${role(pkg)} ${pkg.browser ? `has browser code: dsh.client (${MANIFEST.clientPlatform}), exports ${MANIFEST.clientExport} and ships ${MANIFEST.clientFile}` : 'has no browser code: no dsh.client'}`, async () => {
      assert.deepEqual(await clientProblems(pkg), [])
    })
    const rows = pkg.expectedRows()
    caseTest(ID.ep02, pkg.name, `${role(pkg)}'s own patch inserts exactly ${rows.map((r) => r.id).join(', ')} (ids, modules, preset id and plugins as required) and no entry for ${NATIVE_GOAL_ROW_IDS.join(' or ')}`, async () => {
      const entries = await patchOf(pkg)
      const inserted = byId(insertedOf(entries))
      assert.deepEqual(shaped(inserted, byId(rows)), byId(rows))
      assert.deepEqual(entries.filter((e) => NATIVE_GOAL_ROW_IDS.includes(e?.id)), [], 'native Goal entries')
    })
  }

  // Through the umbrella, each member gets exactly the rows its own patch would insert.
  for (const m of MEMBERS) {
    caseTest(ID.dt02, m.name, `the umbrella's patch carries every row ${m.name}'s own patch inserts, unchanged`, async () => {
      const own = insertedOf(await patchOf(m))
      const ids = new Set(own.map((row) => row?.id))
      assert.deepEqual(byId(insertedOf(await patchOf(UMBRELLA)).filter((row) => ids.has(row?.id))), byId(own))
    })
  }

  caseTest(ID.ep04, 'pinned', `the umbrella depends on every member and ${LIBRARY.name}, and every member on ${LIBRARY.name}, each at exactly ${VERSION} and bundled once`, () => {
    const problems = CARRIES.flatMap(([carrier, deps]) => {
      const manifest = carrier.manifest()
      return deps.flatMap(({ name }) => {
        const range = manifest[MANIFEST.dependencies]?.[name]
        const bundled = bundledOf(manifest).filter((n) => n === name).length
        return [...(range === VERSION ? [] : [`${carrier.name} dependencies.${name} = ${json(range)}`]), ...(bundled === 1 ? [] : [`${carrier.name} bundles ${name} ${bundled} times`])]
      })
    })
    assert.deepEqual(problems, [])
  })
  caseTest(ID.ep06, 'packed', "the umbrella's own packed files hold no member module (only a bundled node_modules copy may)", async () => {
    const own = (await packedFiles(UMBRELLA.dir)).filter((f) => !f.split('/').some((part) => SOURCE.skip.includes(part)))
    assert.ok(own.length > 0, UMBRELLA.name + ' is not packed')
    assert.deepEqual(own.filter((f) => MEMBER_FOLDERS.includes(topFolder(f))), [])
  })
  caseTest(ID.ep08, 'exports', `${LIBRARY.name} exports ${LIBRARY_EXPORTS.follower.exportKey} (an existing file) and still ${LIBRARY_EXPORTS.seam.exportKey}`, () => {
    const exports = LIBRARY.manifest()[MANIFEST.exports] ?? {}
    for (const { exportKey, exportFile } of [LIBRARY_EXPORTS.follower, LIBRARY_EXPORTS.seam]) {
      assert.equal(exports[exportKey], exportFile, 'exports: ' + json(exports))
      assert.ok(fs.existsSync(LIBRARY.file(exportFile)), exportFile + ' is missing')
    }
  })

  for (const m of MEMBERS) {
    caseTest(ID.sc, m.name, `${m.name}'s shipped code imports nothing outside its root and no other member (nor does its manifest name one), and takes the follower from ${LIBRARY_EXPORTS.follower.specifier}`, async () => {
      assert.deepEqual(await importProblems(m), [])
    })
  }
}
