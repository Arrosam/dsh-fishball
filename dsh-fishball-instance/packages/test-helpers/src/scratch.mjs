/**
 * Scratch space and leak sweeps. `cleanups`, `tempRoot` and `canonicalTmp` are dsh-test-support's
 * (./scope, ./temp-dirs): its one guarded recursive delete removes only a folder it made under the
 * canonical OS temp dir.
 */
import fs from 'node:fs'
import path from 'node:path'
import { tempRoot as tempRootWith } from 'dsh-test-support/temp-dirs'
import { SCRATCH } from './constants.mjs'

export { canonicalTmp } from 'dsh-test-support/temp-dirs'
export { cleanups } from 'dsh-test-support/scope'

/** A fresh temp root removed by `scope`'s cleanup, named with the helpers' prefix by default. */
export const tempRoot = (scope, prefix = SCRATCH.prefix) => tempRootWith(scope, prefix)

/**
 * Every regular file under `dir` (not following links), as `[path, latin1 text]`. A file that
 * vanishes during the walk is skipped: other suites running at the same time may share a temp HOME
 * and create and delete their own scratch trees under it.
 *
 * The walk is explicit because `fs.readdirSync(dir, { recursive: true })` descends into symlinked
 * directories: a temp HOME holding a pnpm store has link cycles, so that walk never ends. A dirent
 * describes the entry itself (lstat semantics), so a symlink is neither descended into nor read;
 * anything reached only through a link lies outside the swept tree.
 */
export function filesUnder(dir) {
  if (!dir || !fs.existsSync(dir)) return []
  const files = []
  const pending = [dir]
  while (pending.length > 0) {
    const current = pending.pop()
    let entries
    try { entries = fs.readdirSync(current, { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      const f = path.join(current, entry.name)
      if (entry.isDirectory()) pending.push(f)
      else if (entry.isFile()) { try { files.push([f, fs.readFileSync(f, 'latin1')]) } catch { /* vanished */ } }
    }
  }
  return files
}

/**
 * R-TOK-04 / R-SEC-02 / AUTH-EP-13: where any planted value appears. `places` maps a place name to
 * text; `dirs` are swept file by file except the `allowed` files (the credential store).
 */
export function leakHits(planted, { places = {}, dirs = [], allowed = [] }) {
  const hits = []
  const values = [...planted].filter((v) => typeof v === 'string' && v.length > 0)
  for (const [place, text] of Object.entries(places)) for (const v of values) if (String(text).includes(v)) hits.push(`${place}: ${v.slice(0, 24)}…`)
  for (const dir of dirs) {
    for (const [file, text] of filesUnder(dir)) {
      if (allowed.includes(file)) continue
      for (const v of values) if (text.includes(v)) hits.push(`file ${file}: ${v.slice(0, 24)}…`)
    }
  }
  return hits
}

/** The file mode bits of `file` (R-OA-21 rule 9: 0600). */
export const modeOf = (file) => fs.statSync(file).mode & 0o777
