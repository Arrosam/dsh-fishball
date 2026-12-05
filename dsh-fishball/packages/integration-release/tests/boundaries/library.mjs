/**
 * The shared library's own rules (R-ARCH-08 rows 4–6 read strictly, REMOVE-V2b / R-SHARED): it is no
 * DSH bundle, every importer (or its carrier) depends on and bundles it, every module has at least
 * MIN_LIBRARY_USERS users and no live copy elsewhere, and core's moved modules stay in core.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { importDsh } from 'fishball-test-helpers/dsh'
import { CARRIED, CASE, FIELDS, FISHBALL, INSPECT, LIBRARIES, MIN_LIBRARY_USERS, MOVED_INTO_CORE, SHARED_READER } from '../constants.mjs'
import { withScratch } from '../support/process.mjs'
import { show } from '../support/report.mjs'
import { describeRef, edgesTo, observe } from '../support/scan.mjs'

/** DSH's own path inspection (the Plugins page's add) of the current DSH, offline, against a throwaway profile. */
const dshInspect = (dir) => withScratch(async (scratch) => {
  const { PluginManager } = await importDsh(INSPECT.manager)
  fs.writeFileSync(path.join(scratch, INSPECT.manifest), show({ name: INSPECT.profileName, dependencies: {} }))
  fs.writeFileSync(path.join(scratch, INSPECT.anchor), show({ dependencies: {} }))
  // Only the fields inspect() reads for a local path; registries are answered empty, so nothing is fetched.
  const self = { profile: { dir: scratch, installAnchor: path.join(scratch, INSPECT.anchor) }, registries: async () => ({ registry: null, fallbackRegistries: [], resolved: null }) }
  return PluginManager.prototype.inspect.call(self, dir)
})

/**
 * Which packages use each module of library `name`: a package uses a module it imports and every module
 * that one imports inside the library (a re-export makes both used).
 */
function libraryUsage(units, name) {
  const internal = new Map()
  for (const r of units.get(name).refs) if (r.libraryModule !== undefined) internal.set(r.file, [...(internal.get(r.file) ?? []), r.libraryModule])
  const closure = (start) => {
    const seen = new Set([start])
    const queue = [start]
    while (queue.length) for (const next of internal.get(queue.shift()) ?? []) if (!seen.has(next)) { seen.add(next); queue.push(next) }
    return seen
  }
  const usage = new Map()
  for (const unit of units.values()) {
    if (unit.name === name) continue
    for (const r of edgesTo(unit, name)) {
      if (r.libraryModule === undefined) continue
      for (const m of closure(r.libraryModule)) usage.set(m, new Set([...(usage.get(m) ?? []), unit.name]))
    }
  }
  return usage
}
/** Row 6: the `modules` of library `name` fewer than MIN_LIBRARY_USERS packages use, as "<module>: <users>". */
export function underusedModules(units, name, modules) {
  const usage = libraryUsage(units, name)
  return modules.map((m) => ({ m, users: [...(usage.get(m) ?? [])].sort() })).filter(({ users }) => users.length < MIN_LIBRARY_USERS)
    .map(({ m, users }) => `${m}: ${users.length ? users.join(', ') : 'no importer'}`)
}

export function registerLibraryCases() {
  for (const lib of LIBRARIES) {
    caseTest(CASE.plat, 4, `${lib} is no bundle: its manifest has no dsh field and DSH's own inspection refuses it as not-a-bundle`, async () => {
      const unit = (await observe()).get(lib)
      assert.equal(Object.hasOwn(unit.manifest, FIELDS.dsh), false, 'dsh field present: ' + show(unit.manifest[FIELDS.dsh]))
      const answer = await dshInspect(unit.dir)
      assert.deepEqual([answer.status, answer.problem], [INSPECT.refused, INSPECT.notABundle], show(answer))
    })
    caseTest(CASE.plat, 5, `every Fishball package importing ${lib} (or its carrier) lists it in dependencies and bundleDependencies`, async () => {
      const units = await observe()
      const importers = [...units.values()].filter((u) => u.name !== lib && edgesTo(u, lib).length > 0)
      assert.ok(importers.length > 0, 'no Fishball package imports ' + lib)
      const missing = importers.flatMap((u) => {
        const owner = CARRIED[u.name] ?? u.name
        const manifest = units.get(owner).manifest
        return [
          Object.hasOwn(manifest[FIELDS.runtime] ?? {}, lib) ? [] : [`${u.name} (manifest of ${owner}): not in ${FIELDS.runtime}`],
          FIELDS.bundled.some((f) => (manifest[f] ?? []).includes(lib)) ? [] : [`${u.name} (manifest of ${owner}): not in ${FIELDS.bundled.join('/')}`],
        ].flat()
      })
      assert.deepEqual(missing, [])
    })
    caseTest(CASE.plat, 6, `every ${lib} module is imported by at least ${MIN_LIBRARY_USERS} Fishball packages`, async () => {
      const units = await observe()
      assert.ok(units.get(lib).js.length > 0, lib + ' ships no module')
      assert.deepEqual(underusedModules(units, lib, units.get(lib).js), [], '(module: importers)')
    })
    caseTest(CASE.plat, 6, `no ${lib} module is also a live copy in a plugin package (one owner)`, async () => {
      const units = await observe()
      const own = new Map([...units.get(lib).digests].map(([f, digest]) => [digest, f]))
      const copies = [...units.values()].filter((u) => !LIBRARIES.includes(u.name))
        .flatMap((u) => [...u.digests].filter(([, digest]) => own.has(digest)).map(([f, digest]) => `${u.name}/${f} = ${lib}/${own.get(digest)}`))
      assert.deepEqual(copies, [])
    })
  }
  caseTest(CASE.host, 1, `${SHARED_READER} imports nothing from ${FISHBALL.library}, and ${FISHBALL.core} imports none of ${MOVED_INTO_CORE.map((m) => m.specifier).join(', ')} (moved into core)`, async () => {
    const units = await observe()
    const readers = [...units.values()].flatMap((u) => u.js.filter((f) => path.posix.basename(f) === SHARED_READER).map((f) => ({ u, f })))
    assert.ok(readers.length > 0, 'no Fishball package ships ' + SHARED_READER)
    const moved = (r) => MOVED_INTO_CORE.some((m) => r.specifier === m.specifier || r.libraryModule === m.file)
    assert.deepEqual([
      ...readers.flatMap(({ u, f }) => edgesTo(u, FISHBALL.library).filter((r) => r.file === f).map((r) => u.name + ' ' + describeRef(r))),
      ...edgesTo(units.get(FISHBALL.core), FISHBALL.library).filter(moved).map(describeRef),
    ], [])
  })
}
