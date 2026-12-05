/**
 * The members fishball-core bundles (owner decision 2026-12-05, quoted in constants.mjs): black-box
 * rows read from manifests, bundle patches (as the current DSH's own overlay loader reads them), DSH's
 * own bundle inspection, the npm pack listing and the shipped files' import specifiers. The expected
 * roster is ../support/members.mjs; every member, the consultant included, passes the same rows, and
 * only its expected patch rows differ.
 *
 * Techniques: Equivalence Partitioning per member (AM-EP; the partitions are the three members),
 * Decision Tables for dsh.client (AM-DT-01: browser code yes/no × dsh.client present; the library is
 * the "no" column), for core's rows against each member's own (AM-DT-02) and for who carries whom
 * (AM-EP-04: carrier × dependency, exact pin and bundled once), Boundary Values on the pinned version
 * (AM-BVA-01 inside AM-EP-01 and AM-EP-04: exactly the version, not a range), static rows over shipped
 * code (AM-SC) and the patch-entry partition of DSH's native Goal rows (AM-EP-02: none in any patch).
 * Ported from the deleted fishball-amenities' tests/packages (the umbrella's side is now core's).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { DshPatchHelper } from 'fishball-test-helpers/dsh-patch'
import { INSPECT, dshInspect, specifiersIn } from '../support/core-static.mjs'
import { CORE, LIBRARY, MCP_CLIENT, MEMBERS, NOT_CARRIED, VERSION, shaped } from '../support/members.mjs'
import { packedFiles } from '../support/pack.mjs'
import { CORE_OWN, LIBRARY_EXPORTS, MANIFEST, MEMBER_FOLDERS, NATIVE_GOAL_ROW_IDS, SOURCE } from './constants.mjs'

const ID = Object.freeze({
  ep01: 'AM-EP-01', ep02: 'AM-EP-02', ep03: 'AM-EP-03', ep04: 'AM-EP-04', ep06: 'AM-EP-06', ep08: 'AM-EP-08',
  dt01: 'AM-DT-01', dt02: 'AM-DT-02', sc: 'AM-SC-01…03',
})
const json = (value) => JSON.stringify(value)
const patches = new DshPatchHelper()
const byId = (rows) => [...rows].sort((a, b) => String(a?.id).localeCompare(String(b?.id)))
/** The top-level rows a patch's entries insert (a preset's plugins stay nested in its row). */
const insertedOf = (entries) => entries.flatMap((entry) => (Array.isArray(entry?.insert) ? entry.insert : []))
const bundledOf = (manifest) => MANIFEST.bundled.flatMap((f) => manifest[f] ?? [])
const namesIn = (manifest, fields) => fields.flatMap((f) => (Array.isArray(manifest[f]) ? manifest[f] : Object.keys(manifest[f] ?? {})))
const bareName = (specifier) => { const parts = specifier.split('/'); return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0] }
const isPath = (specifier) => specifier.startsWith('./') || specifier.startsWith('../') || specifier.startsWith('/')
const inside = (dir, file) => { const rel = path.relative(dir, file); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)) }
const topFolder = (file) => String(file).replace(/^\.\//, '').split('/')[0]
const MEMBER_ROW_IDS = Object.freeze(MEMBERS.flatMap((m) => m.expectedRows().map((row) => row.id)))
/** Who must depend on (exactly VERSION) and bundle (once) whom: core its members and their library, each member the library. */
const CARRIES = Object.freeze([[CORE, [...MEMBERS, LIBRARY]], ...MEMBERS.map((m) => [m, [LIBRARY]])])
/** Core's whole runtime dependency map: its MCP client, its library and its members, nothing else. */
const CORE_DEPENDENCIES = Object.freeze({ [MCP_CLIENT.name]: MCP_CLIENT.version, [LIBRARY.name]: VERSION, ...Object.fromEntries(MEMBERS.map((m) => [m.name, VERSION])) })

/** The entries of the bundle patch a package's manifest names (dsh.bundle.patch), as the current DSH parses it. */
async function patchOf(pkg) {
  const relative = pkg.manifest()[MANIFEST.dsh]?.bundle?.patch
  assert.equal(typeof relative, 'string', pkg.name + ' names no dsh.bundle.patch')
  assert.ok(fs.existsSync(pkg.file(relative)), pkg.name + ': ' + relative + ' does not exist')
  return patches.load(pkg.file(relative))
}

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

/** A member's references from its SHIPPED JS (npm's listing, bundled copies left out): { file, specifier, at? }. */
async function shippedRefs(member) {
  const files = (await packedFiles(member.dir)).filter((rel) => SOURCE.js.test(rel) && !rel.split('/').includes(SOURCE.skip))
  return files.flatMap((rel) => specifiersIn(fs.readFileSync(member.file(rel), 'utf8')).map((specifier) => ({
    file: member.name + '/' + rel, specifier, ...(isPath(specifier) ? { at: path.resolve(path.dirname(member.file(rel)), specifier) } : {}),
  })))
}

/** What breaks AM-SC for one member: a path leaving its root, another member named in code or manifest, no follower import. */
async function importProblems(member) {
  const others = MEMBERS.filter((o) => o !== member)
  const refs = await shippedRefs(member)
  const isOther = (r) => (r.at !== undefined ? others.some((o) => inside(o.dir, r.at)) : others.some((o) => o.name === bareName(r.specifier)))
  const describe = (r) => r.file + ': ' + json(r.specifier)
  return [
    ...refs.filter((r) => r.at !== undefined && !inside(member.dir, r.at)).map((r) => 'leaves the package: ' + describe(r)),
    ...refs.filter(isOther).map((r) => 'imports another member: ' + describe(r)),
    ...namesIn(member.manifest(), [...MANIFEST.depFields, ...MANIFEST.bundled]).filter((n) => others.some((o) => o.name === n)).map((n) => 'package.json names ' + n),
    ...(refs.some((r) => r.specifier === LIBRARY_EXPORTS.follower.specifier) ? [] : ['never imports ' + LIBRARY_EXPORTS.follower.specifier]),
  ]
}

export function registerMemberCases() {
  for (const m of MEMBERS) {
    caseTest(ID.ep01, m.name + ' inspect', `DSH's own bundle inspection accepts member ${m.name} on its own as bundle ${m.name}@${VERSION}`, async () => {
      const answer = await dshInspect(m.dir)
      assert.notEqual(answer.status, INSPECT.refused, json(answer))
      assert.deepEqual({ bundle: answer.bundle, name: answer.name, version: answer.version }, { bundle: true, name: m.name, version: VERSION })
    })
    const rows = m.expectedRows()
    caseTest(ID.ep02, m.name, `member ${m.name}'s own patch inserts exactly ${rows.map((r) => r.id).join(', ')} (ids, modules, preset id and plugins as required) and no entry for ${NATIVE_GOAL_ROW_IDS.join(' or ')}`, async () => {
      const entries = await patchOf(m)
      assert.deepEqual(shaped(byId(insertedOf(entries)), byId(rows)), byId(rows))
      assert.deepEqual(entries.filter((e) => NATIVE_GOAL_ROW_IDS.includes(e?.id)), [], 'native Goal entries')
    })
    // Through core, each member gets exactly the rows its own patch would insert (same ids, same values).
    caseTest(ID.dt02, m.name, `core's patch carries every row ${m.name}'s own patch inserts, unchanged`, async () => {
      const own = insertedOf(await patchOf(m))
      const ids = new Set(own.map((row) => row?.id))
      assert.deepEqual(byId(insertedOf(await patchOf(CORE)).filter((row) => ids.has(row?.id))), byId(own))
    })
    caseTest(ID.sc, m.name, `${m.name}'s shipped code imports nothing outside its root and no other member (nor does its manifest name one), and takes the follower from ${LIBRARY_EXPORTS.follower.specifier}`, async () => {
      assert.deepEqual(await importProblems(m), [])
    })
  }
  for (const pkg of [...MEMBERS, LIBRARY]) {
    caseTest(ID.dt01, pkg.name, `${pkg.name} ${pkg.browser ? `has browser code: dsh.client (${MANIFEST.clientPlatform}), exports ${MANIFEST.clientExport} and ships ${MANIFEST.clientFile}` : 'has no browser code: no dsh.client'}`, async () => {
      assert.deepEqual(await clientProblems(pkg), [])
    })
  }

  caseTest(ID.ep03, 'rows', `core's patch inserts its own rows (${CORE_OWN.inserted.join(', ')}) and its members' (${MEMBER_ROW_IDS.join(', ')}), each once and nothing else, keeps its other entries (${CORE_OWN.entries.length}, in order) and has no entry for ${NATIVE_GOAL_ROW_IDS.join(' or ')}`, async () => {
    const entries = await patchOf(CORE)
    assert.deepEqual(insertedOf(entries).map((row) => row?.id).sort(), [...CORE_OWN.inserted, ...MEMBER_ROW_IDS].sort())
    assert.deepEqual(entries.filter((e) => !Array.isArray(e?.insert)).map((e) => e?.id), CORE_OWN.entries)
    assert.deepEqual(entries.filter((e) => NATIVE_GOAL_ROW_IDS.includes(e?.id)), [], 'native Goal entries')
  })

  caseTest(ID.ep04, 'pinned', `core depends on every member and ${LIBRARY.name}, and every member on ${LIBRARY.name}, each at exactly ${VERSION} (core's own version) and bundled once`, () => {
    assert.equal(CORE.manifest()[MANIFEST.version], VERSION, "core's version")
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
  caseTest(ID.ep04, 'core set', `core's dependencies are exactly ${Object.keys(CORE_DEPENDENCIES).join(', ')} and all of them are bundled; ${NOT_CARRIED.join(' and ')} appear in no field`, () => {
    const manifest = CORE.manifest()
    assert.deepEqual(manifest[MANIFEST.dependencies], CORE_DEPENDENCIES)
    assert.deepEqual([...bundledOf(manifest)].sort(), Object.keys(CORE_DEPENDENCIES).sort())
    assert.deepEqual(namesIn(manifest, [...MANIFEST.depFields, ...MANIFEST.bundled]).filter((n) => NOT_CARRIED.includes(n)), [])
  })
  caseTest(ID.ep06, 'packed', "core's own packed files hold no member module (only a bundled node_modules copy may)", async () => {
    const folders = MEMBERS.flatMap((m) => MEMBER_FOLDERS(m.name))
    const own = (await packedFiles(CORE.dir)).filter((f) => !f.split('/').includes(SOURCE.skip))
    assert.ok(own.length > 0, CORE.name + ' is not packed')
    assert.deepEqual(own.filter((f) => folders.includes(topFolder(f))), [])
  })
  caseTest(ID.ep08, 'exports', `${LIBRARY.name} exports ${LIBRARY_EXPORTS.follower.exportKey} (an existing file) and still ${LIBRARY_EXPORTS.seam.exportKey}`, () => {
    const exports = LIBRARY.manifest()[MANIFEST.exports] ?? {}
    for (const { exportKey, exportFile } of [LIBRARY_EXPORTS.follower, LIBRARY_EXPORTS.seam]) {
      assert.equal(exports[exportKey], exportFile, 'exports: ' + json(exports))
      assert.ok(fs.existsSync(LIBRARY.file(exportFile)), exportFile + ' is missing')
    }
  })
}
