/**
 * The observation layer of the boundary rows: what each Fishball package ships (its own `npm pack
 * --dry-run` listing, from its folder found by name), the specifiers and tokens of its shipped JS
 * files (./parse-worker.mjs), and the package each specifier lands in. Black box: manifests, listings
 * and specifiers only; no product module is loaded and nothing in the checkout is written (npm runs
 * with --ignore-scripts, offline, under the runner's isolated HOME and cache).
 *
 * A package folder holding another package (fishball-core holds fishball-ui) is split as npm and
 * Node see it: fishball-ui's files belong to fishball-ui even though core's tarball carries them.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { Worker } from 'node:worker_threads'
import { packageByName } from 'fishball-test-helpers/packages'
import { FISHBALL, NAMES, PACK, SCAN } from '../constants.mjs'

const run = promisify(execFile)
const posix = (p) => p.split(path.sep).join('/')
export const inside = (parent, child) => child === parent || child.startsWith(parent + path.sep)
export const bareName = (specifier) => (specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0])
export const isPath = (specifier) => specifier.startsWith('./') || specifier.startsWith('../') || specifier.startsWith('/')
export const readManifest = (dir) => { const f = path.join(dir, PACK.manifest); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null }

/** A package's folder (realpath), from the workspace catalogue by name. */
export const dirOf = (name) => fs.realpathSync(packageByName(name).abs)

const packs = new Map()
/** Every package-relative POSIX path `npm pack --dry-run` lists for the folder `dir` (cached per folder). */
export function packedFilesAt(dir) {
  if (!packs.has(dir)) packs.set(dir, run(PACK.command, [...PACK.dryRunArgs], { cwd: dir, env: { ...process.env, ...PACK.env }, maxBuffer: PACK.maxStdoutBytes })
    .then(({ stdout }) => JSON.parse(stdout.slice(stdout.search(PACK.jsonStart)))[0].files.map((f) => posix(f.path)).sort()))
  return packs.get(dir)
}
/** The listing of the package `name` (its folder by name). */
export const packedFiles = (name) => packedFilesAt(dirOf(name))

/**
 * Digest, specifiers and tokens of many files, each read once in one worker. Rejects, naming each file
 * (by `label`) and its parser error, when any does not parse: an unread file has no references, so a
 * boundary row would otherwise pass on missing evidence.
 */
export async function parseFiles(files, label = (file) => file) {
  const results = await new Promise((resolve, reject) => {
    const worker = new Worker(SCAN.worker, { workerData: { files, digest: SCAN.digest }, execArgv: [...SCAN.execArgv] })
    worker.once('message', (m) => { resolve(m.results); worker.terminate() })
    worker.once('error', reject)
    // A worker that ends without its message must not leave the scan pending (a no-op after resolve).
    worker.once('exit', (code) => reject(new Error(SCAN.workerExit + code)))
  })
  const failed = files.filter((f) => results[f].error !== undefined).map((f) => `${label(f)}: ${results[f].error}`)
  if (failed.length > 0) throw new Error(SCAN.unparsed + failed.join('; '))
  return results
}

/** The package of `dirs` a file lies in (the innermost folder). */
const ownerOf = (file, dirs) => dirs.find((d) => inside(d.dir, file))?.name

let cache
/**
 * Every Fishball package as shipped, once per process: Map<name, Unit>, Unit = { name, dir, manifest,
 * files (shipped, own: a nested package's files are not its owner's), js, digests: Map<file, sha256>,
 * tokens: Map<file, {names, strings}>, refs: Ref[] }, Ref = { file, kind, specifier,
 * target? (another Fishball package it lands in, by name or by path), outside? (a path leaving the
 * package into none), libraryModule? (the fishball-shared file it lands on) }.
 */
export function observe() {
  cache ??= observePackages(NAMES.map((name) => ({ name, dir: dirOf(name) })))
  return cache
}
/** The units of `packages` ([{name, dir}]); rejects when a shipped JS file of any does not parse. */
export async function observePackages(packages) {
  const dirs = [...packages].sort((a, b) => b.dir.length - a.dir.length)
  const units = new Map()
  for (const { name, dir } of dirs) {
    // A file of a nested package (fishball-ui inside fishball-core) is the nested package's.
    const files = (await packedFilesAt(dir)).filter((f) => ownerOf(path.join(dir, f), dirs) === name)
    const js = files.filter((f) => SCAN.js.test(f) && !f.split('/').includes(PACK.nodeModules))
    units.set(name, { name, dir, manifest: readManifest(dir), files, js, digests: new Map(), tokens: new Map(), refs: [] })
  }
  const shipped = [...units.values()].flatMap((unit) => unit.js.map((file) => ({ unit, file, abs: path.join(unit.dir, file) })))
  const labels = new Map(shipped.map((s) => [s.abs, s.unit.name + '/' + s.file]))
  const parsed = await parseFiles(shipped.map((s) => s.abs), (abs) => labels.get(abs))
  const library = units.get(FISHBALL.library)
  for (const { unit, file, abs } of shipped) {
    const { digest, refs, names, strings } = parsed[abs]
    unit.digests.set(file, digest)
    unit.tokens.set(file, { names, strings })
    for (const ref of refs) unit.refs.push(referenceOf(unit, file, abs, ref, dirs, library))
  }
  return units
}

/** One reference of `unit`'s `file`, classified by where it lands (see observe's Ref). */
function referenceOf(unit, file, abs, { kind, specifier }, dirs, library) {
  const ref = { file, kind, specifier }
  if (specifier === null) return ref
  const at = isPath(specifier) ? path.resolve(path.dirname(abs), specifier) : undefined
  const resolved = at !== undefined && fs.existsSync(at) ? fs.realpathSync(at) : at
  const landed = resolved === undefined ? undefined : ownerOf(resolved, dirs)
  const target = isPath(specifier) ? landed : NAMES.find((n) => n === bareName(specifier))
  if (target !== undefined && target !== unit.name) ref.target = target
  if (resolved !== undefined && landed === undefined && !inside(unit.dir, resolved)) ref.outside = true
  if (target === FISHBALL.library) ref.libraryModule = libraryModuleOf(specifier, resolved, library)
  return ref
}

/** The fishball-shared file a reference lands on: by its path, or by the library's published export. */
function libraryModuleOf(specifier, resolved, library) {
  if (library === undefined) return undefined
  if (resolved !== undefined) return posix(path.relative(library.dir, resolved))
  const sub = specifier === FISHBALL.library ? '.' : '.' + specifier.slice(FISHBALL.library.length)
  const target = library.manifest?.exports?.[sub]
  return typeof target === 'string' ? posix(path.normalize(target)) : undefined
}

export const edgesTo = (unit, name) => (unit?.refs ?? []).filter((r) => r.target === name)
export const describeRef = (r) => `${r.file}: ${r.kind} ${JSON.stringify(r.specifier)}`
/** Every package name a manifest names in the given fields, with the field. */
export function manifestNames(manifest, fields) {
  return fields.flatMap((field) => {
    const value = manifest?.[field]
    if (Array.isArray(value)) return value.map((name) => ({ field, name }))
    if (value && typeof value === 'object') return Object.keys(value).map((name) => ({ field, name }))
    return []
  })
}
