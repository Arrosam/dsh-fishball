/**
 * Observation layer of the AM rows: manifests, the bundle patch as the current DSH's own overlay
 * loader parses it (fishball-test-helpers/dsh-patch), DSH's own path inspection (the Plugins page's
 * "add" check), and the specifiers each member's SHIPPED JS files name (specifiers-worker.mjs). Only
 * what `npm pack` ships is scanned: a test or a bundled copy is not production code, so it can neither
 * break nor satisfy a production boundary. No product module is loaded.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { importDsh } from 'fishball-test-helpers/dsh'
import { DshPatchHelper } from 'fishball-test-helpers/dsh-patch'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { MEMBERS } from '../support/packages.mjs'
import { packedFiles } from '../support/pack.mjs'
import { DSH, MANIFEST, SOURCE, WORKER } from './constants.mjs'

export const temps = new TempDirsHelper()
const patches = new DshPatchHelper({ label: DSH.patchLabel })

export const json = (value) => JSON.stringify(value)
export const inside = (dir, file) => { const rel = path.relative(dir, file); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)) }
const isPath = (specifier) => specifier.startsWith('./') || specifier.startsWith('../') || specifier.startsWith('/')
export const bareName = (specifier) => { const parts = specifier.split('/'); return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0] }
export const bundledOf = (manifest) => MANIFEST.bundled.flatMap((f) => manifest[f] ?? [])
export const byId = (rows) => [...rows].sort((a, b) => String(a?.id).localeCompare(String(b?.id)))

/** The bundle patch the manifest names (dsh.bundle.patch), as the current DSH parses it: its entries. */
export async function patchOf(pkg) {
  const relative = pkg.manifest()[MANIFEST.dsh]?.[MANIFEST.bundle]?.[MANIFEST.patchField]
  assert.equal(typeof relative, 'string', pkg.name + ' names no dsh.bundle.patch')
  assert.ok(fs.existsSync(pkg.file(relative)), pkg.name + ': ' + relative + ' does not exist')
  return patches.load(pkg.file(relative))
}
/** The top-level rows a patch's entries insert (a preset's plugins stay nested in its row). */
export const insertedOf = (entries) => entries.flatMap((entry) => (Array.isArray(entry?.insert) ? entry.insert : []))

/** DSH's own path inspection (the Plugins page's "add" check) of a package folder, offline, against a throwaway profile. */
export async function dshInspect(dir) {
  const { PluginManager } = await importDsh(DSH.manager)
  const scratch = temps.make(DSH.inspectPrefix)
  fs.writeFileSync(path.join(scratch, DSH.profile.manifest), json({ name: DSH.profile.name, dependencies: {} }))
  fs.writeFileSync(path.join(scratch, DSH.profile.anchor), json({ dependencies: {} }))
  // Only the fields inspect() reads for a local path; registries are answered empty, so nothing is fetched.
  const self = { profile: { dir: scratch, installAnchor: path.join(scratch, DSH.profile.anchor) }, registries: async () => ({ registry: null, fallbackRegistries: [], resolved: null }) }
  return PluginManager.prototype.inspect.call(self, dir)
}

/** The shipped JS files of a package folder, absolute (npm's own listing, bundled copies left out). */
async function shippedSources(dir) {
  return (await packedFiles(dir)).filter((rel) => SOURCE.js.test(rel) && !rel.split('/').some((part) => SOURCE.skip.includes(part))).map((rel) => path.join(dir, rel))
}
/** One worker parses every file (Node's acorn needs --expose-internals): `{[file]: {error?, specifiers}}`. */
function specifiersOf(files) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER.file, { workerData: { files }, execArgv: [...WORKER.execArgv] })
    worker.once('message', (m) => { resolve(m.results); worker.terminate() })
    worker.once('error', reject)
  })
}

let scanned
/** Each member's references: { member, file (member-relative), specifier, at? (absolute target of a path) }. */
export function memberRefs() {
  scanned ??= (async () => {
    const files = await Promise.all(MEMBERS.map(async (member) => ({ member, files: await shippedSources(member.dir) })))
    const results = await specifiersOf(files.flatMap((f) => f.files))
    return files.flatMap(({ member, files: own }) => own.flatMap((file) => {
      const { error, specifiers } = results[file]
      assert.equal(error, undefined, member.name + ': ' + path.relative(member.dir, file) + ' does not parse: ' + error)
      return specifiers.filter((s) => s !== null).map((specifier) => ({
        member, file: member.name + '/' + path.relative(member.dir, file), specifier, ...(isPath(specifier) ? { at: path.resolve(path.dirname(file), specifier) } : {}),
      }))
    }))
  })()
  return scanned
}
export const describeRef = (r) => r.file + ': ' + json(r.specifier)
