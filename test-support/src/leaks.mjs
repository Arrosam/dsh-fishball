/**
 * Leak sweeps: which planted values (secrets, tokens) appear in given texts or in any file under given
 * folders, and a file's permission bits. A hit names the place and the value's first characters only,
 * so a report never repeats a whole secret.
 */
import fs from 'node:fs'
import path from 'node:path'

export const LEAKS = Object.freeze({ encoding: 'latin1', shownChars: 24, ellipsis: '…', modeBits: 0o777 })

const clip = (value) => value.slice(0, LEAKS.shownChars) + LEAKS.ellipsis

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
      else if (entry.isFile()) { try { files.push([f, fs.readFileSync(f, LEAKS.encoding)]) } catch { /* vanished */ } }
    }
  }
  return files
}

/**
 * Where any planted value appears (a secret-leak sweep). `places` maps a place name to
 * text; `dirs` are swept file by file except the `allowed` files (the credential store).
 */
export function leakHits(planted, { places = {}, dirs = [], allowed = [] }) {
  const hits = []
  const values = [...planted].filter((v) => typeof v === 'string' && v.length > 0)
  for (const [place, text] of Object.entries(places)) for (const v of values) if (String(text).includes(v)) hits.push(`${place}: ${clip(v)}`)
  for (const dir of dirs) {
    for (const [file, text] of filesUnder(dir)) {
      if (allowed.includes(file)) continue
      for (const v of values) if (text.includes(v)) hits.push(`file ${file}: ${clip(v)}`)
    }
  }
  return hits
}

/** The permission bits of `file` (e.g. 0o600). */
export const modeOf = (file) => fs.statSync(file).mode & LEAKS.modeBits
