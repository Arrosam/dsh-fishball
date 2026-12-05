/**
 * dsh-test-support ./leaks: leak sweeps over texts and folders, and permission bits.
 * Techniques: EP for what a folder holds (a regular file, a nested file, a symlink to a file, a
 * symlink to a folder) and for the folder argument (present, missing, undefined); BVA for the clip
 * length of a reported value (shownChars - 1, shownChars, shownChars + 1); EP for planted values
 * (a string, empty, not a string) and for where a value lies (a place, a file, an allowed file);
 * EP for permission bits.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { after } from 'node:test'
import { LEAKS, filesUnder, leakHits, modeOf } from 'dsh-test-support/leaks'
import { TempDirsHelper } from 'dsh-test-support/temp-dirs'

const T = Object.freeze({
  prefix: 'tstest-leaks-',
  secret: 'tstest-secret-value',
  /** Bytes that read differently as latin1 than as UTF-8. */
  accented: 'tstest café',
  place: 'tstest-log',
  files: Object.freeze({ top: 'top.txt', nested: path.join('sub', 'nested.txt'), allowed: 'credentials.json', outside: 'outside.txt' }),
  links: Object.freeze({ file: 'file-link', dir: 'dir-link' }),
  modes: Object.freeze([0o600, 0o644, 0o755]),
  filler: 'x',
})

const dirs = new TempDirsHelper()
after(() => dirs.removeAll())
const base = dirs.make(T.prefix)
const swept = path.join(base, 'swept')
const outside = path.join(base, 'outside')
const at = (...parts) => path.join(swept, ...parts)
for (const dir of [path.join(swept, 'sub'), outside]) fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(at(T.files.top), T.accented)
fs.writeFileSync(at(T.files.nested), T.secret)
fs.writeFileSync(at(T.files.allowed), T.secret)
fs.writeFileSync(path.join(outside, T.files.outside), T.secret)
fs.symlinkSync(path.join(outside, T.files.outside), at(T.links.file))
fs.symlinkSync(outside, at(T.links.dir))

const latin1 = (file) => fs.readFileSync(file).toString(LEAKS.encoding)
const sorted = (pairs) => [...pairs].sort(([a], [b]) => a.localeCompare(b))

test('TS-LEAK-EP-01 filesUnder lists regular files at any depth as latin1 text; symlinks are neither followed nor read', () => {
  const expected = [T.files.top, T.files.nested, T.files.allowed].map((f) => [at(f), latin1(at(f))])
  assert.deepEqual(sorted(filesUnder(swept)), sorted(expected))
})

const DIR_ROWS = Object.freeze([
  { row: 1, dir: path.join(base, 'missing'), why: 'a missing folder' },
  { row: 2, dir: undefined, why: 'no folder' },
])
test('TS-LEAK-EP-02 filesUnder of a missing or undefined folder is empty', () => {
  for (const r of DIR_ROWS) assert.deepEqual(filesUnder(r.dir), [], `row ${r.row}: ${r.why}`)
})

const CLIP_ROWS = Object.freeze([
  { row: 1, length: LEAKS.shownChars - 1, why: 'shorter than shownChars' },
  { row: 2, length: LEAKS.shownChars, why: 'exactly shownChars' },
  { row: 3, length: LEAKS.shownChars + 1, why: 'longer than shownChars' },
])
test('TS-LEAK-BVA-01 a hit names its place and shows only the value\'s first shownChars characters and the ellipsis', () => {
  for (const r of CLIP_ROWS) {
    const value = T.secret.padEnd(r.length, T.filler).slice(0, r.length)
    const hits = leakHits([value], { places: { [T.place]: 'before ' + value + ' after' } })
    assert.equal(hits.length, 1, `row ${r.row}: ${r.why}`)
    assert.ok(hits[0].includes(T.place), `row ${r.row}: names the place`)
    assert.ok(hits[0].endsWith(value.slice(0, LEAKS.shownChars) + LEAKS.ellipsis), `row ${r.row}: ${r.why}`)
    if (r.length > LEAKS.shownChars) assert.ok(!hits[0].includes(value), `row ${r.row}: never the whole value`)
  }
})

test('TS-LEAK-EP-03 leakHits ignores empty and non-string values, sweeps folders file by file and skips allowed files', () => {
  assert.deepEqual(leakHits(['', 42, null], { places: { [T.place]: T.secret } }), [], 'nothing planted to find')
  const hits = leakHits([T.secret], { places: { [T.place]: T.accented }, dirs: [swept], allowed: [at(T.files.allowed)] })
  assert.equal(hits.length, 1, 'one file holds it; the place, the allowed file and the links do not count')
  assert.ok(hits[0].includes(at(T.files.nested)), 'names the file')
  assert.equal(leakHits([T.secret], { dirs: [swept] }).length, 2, 'without allowed, the credential file is a hit too')
})

test('TS-LEAK-EP-04 modeOf answers a file\'s permission bits', () => {
  const file = at(T.files.top)
  for (const mode of T.modes) {
    fs.chmodSync(file, mode)
    assert.equal(modeOf(file), mode)
  }
})
