/**
 * The release folder `node scripts/pack-v3.mjs` writes, read as found: rows that need it skip with the
 * reason when it is absent (FBTEST_RELEASE_REQUIRED=1 makes that a failure, the old release-check
 * gate); each tarball is parsed once per process. Black box: no product module and no pack-script
 * code is loaded. Ported from the old test/v3/release/pack/release.mjs.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { caseName } from 'fishball-test-helpers/cases'
import { DSH_RUNTIME } from 'fishball-test-helpers/dsh'
import { ISOLATION, JUNK, PACK, RELEASE, tarballName } from '../constants.mjs'
import { json, parseTarball } from './archive.mjs'

const missing = (what) => what + ' is missing: ' + RELEASE.skipReason
export function releaseDir() {
  assert.ok(fs.existsSync(RELEASE.dir) && fs.statSync(RELEASE.dir).isDirectory(), missing('the release folder ' + RELEASE.dir))
  return RELEASE.dir
}
/** A row that needs an existing release folder: skipped with that reason when it is absent (unless required). */
export function releaseCase(id, row, title, fn, timeout) {
  test(caseName(id, row, title), timeout === undefined ? {} : { timeout }, (t) => {
    if (process.env[RELEASE.requiredEnv] !== RELEASE.requiredOn) {
      try { fs.lstatSync(RELEASE.dir) } catch (error) {
        if (error.code !== 'ENOENT') throw error
        t.skip(RELEASE.skipReason)
        return
      }
    }
    releaseDir()
    return fn(t)
  })
}
export function tarballPath(name, dir = releaseDir()) {
  const file = path.join(dir, tarballName(name))
  assert.ok(fs.existsSync(file), missing(tarballName(name)))
  return file
}
const tarballs = new Map()
/** One package's release tarball, parsed once: { file, entries, files: Map<rel, entry>, manifest }. */
export function tarball(name) {
  const file = tarballPath(name)
  if (!tarballs.has(file)) {
    const entries = parseTarball(file)
    const files = new Map(entries.map((e) => [e.path.startsWith(PACK.prefix) ? e.path.slice(PACK.prefix.length) : e.path, e]))
    const manifest = files.get(PACK.manifest)
    tarballs.set(file, { file, entries, files, manifest: manifest === undefined ? null : json(manifest) })
  }
  return tarballs.get(file)
}
export function docLines(doc, dir = releaseDir()) {
  const file = path.join(dir, doc)
  assert.ok(fs.existsSync(file), missing(doc))
  return fs.readFileSync(file, 'utf8').split(RELEASE.lineBreak)
}
export const releaseStore = (dir = releaseDir()) => ({ store: path.join(dir, RELEASE.store), cache: path.join(dir, RELEASE.cache) })
export function copyRelease(scratch) {
  const copy = path.join(scratch, ISOLATION.copyDir)
  fs.cpSync(releaseDir(), copy, { recursive: true, verbatimSymlinks: true })
  return copy
}

/** Requirement 6: a path is junk when a directory segment or its file name is a banned one. */
export function isJunk(rel) {
  const parts = rel.split('/')
  const name = parts.pop()
  return parts.some((s) => JUNK.dirSegments.includes(s)) || JUNK.fileNames.some((re) => re.test(name))
}
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const readJson = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null)
/** A module the current DSH ships in its own node_modules (semver, yaml). */
export const dshModule = (name) => createRequire(path.join(DSH_RUNTIME, PACK.manifest))(name)
/** Node's package lookup inside a tree: `<dir>/node_modules/<name>/package.json` from `fromDir` up, never leaving `stopAt`. */
export function resolveIn(has, fromDir, name, stopAt) {
  for (let dir = path.posix.normalize(fromDir || '.'); ; dir = path.posix.dirname(dir)) {
    if (path.posix.basename(dir) !== PACK.nodeModules) {
      const candidate = path.posix.join(dir, PACK.nodeModules, name, PACK.manifest)
      if (has(candidate)) return candidate
    }
    if (dir === stopAt || path.posix.dirname(dir) === dir) return null
  }
}
