/**
 * Who may reach whom (PLAT-EP-07 rows 1, 2, 3/7b, 7c from BOUNDARY_POLICY), published exports only,
 * dsh.client exactly where a client entry ships, and SHELVE-BOARD's code half: core and fishball-ui
 * name the deleted board nowhere (2e1dbfd4; the user, 2026-11-30).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { BOUNDARY_POLICY, CASE, CLIENT, FIELDS, NAMES, PACK, SCAN, SHELVED_BOARD } from '../constants.mjs'
import { show } from '../support/report.mjs'
import { bareName, describeRef, isPath, manifestNames, observe } from '../support/scan.mjs'

const DEPENDENCY_FIELDS = Object.freeze([...FIELDS.deps, ...FIELDS.bundled])
const unique = (values) => [...new Set(values)]

/** Every policy rule binding `name`, merged: { rows, forbidden (never itself), outside }. */
function policyOf(name) {
  const rules = BOUNDARY_POLICY.filter((r) => r.from.includes(name))
  return { rows: unique(rules.map((r) => r.row)).join(', '), forbidden: unique(rules.flatMap((r) => r.to)).filter((n) => n !== name), outside: rules.some((r) => r.outside) }
}

export function registerDependencyCases() {
  for (const name of NAMES) {
    const { rows, forbidden, outside } = policyOf(name)
    if (rows === '') continue
    caseTest(CASE.plat, rows, `${name} imports or depends on none of ${forbidden.join(', ')}${outside ? ' and leaves its own folder by no path' : ''}`, async () => {
      const unit = (await observe()).get(name)
      assert.ok(unit, name + ' is not packed')
      assert.deepEqual([
        ...unit.refs.filter((r) => forbidden.includes(r.target) || (outside && r.outside)).map(describeRef),
        ...manifestNames(unit.manifest, DEPENDENCY_FIELDS).filter((e) => forbidden.includes(e.name)).map((e) => `package.json ${e.field}: ${e.name}`),
      ], [])
    })
  }
  caseTest(CASE.plat, '7c', 'every cross-package import names a published export of its target (no deep path into another package)', async () => {
    const units = await observe()
    const deep = [...units.values()].flatMap((u) => u.refs.filter((r) => r.target !== undefined && r.specifier !== null).flatMap((r) => {
      if (isPath(r.specifier)) return [`${u.name} ${describeRef(r)} (a path into ${r.target})`]
      // 'fishball-shared' is export '.', 'fishball-shared/x' is './x'.
      const sub = '.' + r.specifier.slice(bareName(r.specifier).length)
      const exported = units.get(r.target)?.manifest?.[FIELDS.exports] ?? {}
      return Object.hasOwn(exported, sub) ? [] : [`${u.name} ${describeRef(r)} (${r.target} exports no ${sub})`]
    }))
    assert.deepEqual(deep, [])
  })
  caseTest(CASE.plat, '7c', 'a package declares dsh.client only when it ships browser code (a client entry), and the reverse', async () => {
    const wrong = [...(await observe()).values()].flatMap((u) => {
      const declares = u.manifest?.[FIELDS.dsh]?.[FIELDS.client] !== undefined
      const ships = u.files.some((f) => CLIENT.file.test(f))
      return declares === ships ? [] : [`${u.name}: dsh.client ${declares ? 'declared' : 'absent'}, client entry ${ships ? 'shipped' : 'not shipped'}`]
    })
    assert.deepEqual(wrong, [])
  })
  const { pkg, holders, mention, prose, liveTaskBoardRefs } = SHELVED_BOARD
  const namesBoard = (value) => mention.test(value) && !liveTaskBoardRefs.includes(value)
  for (const holder of holders) {
    caseTest(CASE.shelve, holder, `no identifier or string of ${holder}'s shipped JS, no shipped data file (READMEs aside) and no dependency, peer or bundle field names ${pkg} or the board`, async () => {
      const unit = (await observe()).get(holder)
      const data = unit.files.filter((f) => !SCAN.js.test(f) && !prose.test(f) && !f.split('/').includes(PACK.nodeModules))
      assert.ok(unit.js.length > 0 && data.length > 0, holder + ' ships no JS or no data file (precondition)')
      assert.deepEqual([
        ...unit.js.flatMap((f) => { const t = unit.tokens.get(f); return [...t.names, ...t.strings].filter(namesBoard).map((v) => `${f}: ${show(v)}`) }),
        ...data.filter((f) => mention.test(fs.readFileSync(path.join(unit.dir, f), 'utf8'))).map((f) => 'data file ' + f),
        ...manifestNames(unit.manifest, [...DEPENDENCY_FIELDS, FIELDS.peersMeta]).filter((e) => e.name === pkg).map((e) => 'package.json ' + e.field),
      ], [])
    })
  }
}
