/**
 * A `// #region <name>` … `// #endregion <name>` block of a source file, as `node scripts/client-stamps.mjs` copies it into
 * classic browser modules (REGION_COPIES): the block's lines, both markers included, with the start marker's
 * indentation removed, and its character offsets in the file. Shared by the region parity rows.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

export function regionOf(file, name) {
  const start = '// #region ' + name
  const end = '// #endregion ' + name
  const text = readFileSync(file, 'utf8')
  const lines = text.split('\n')
  const from = lines.findIndex((l) => l.trim() === start)
  const to = lines.findIndex((l) => l.trim() === end)
  assert.ok(from >= 0 && to > from, 'no ' + name + ' region in ' + file)
  assert.equal(lines.filter((l) => l.trim() === start).length, 1, 'more than one start marker in ' + file)
  const indent = lines[from].slice(0, lines[from].indexOf(start))
  const body = lines.slice(from, to + 1).map((l, at) => {
    if (l === '') return l
    assert.ok(l.startsWith(indent), file + ': region line ' + (from + at + 1) + ' is not indented as its marker')
    return l.slice(indent.length)
  })
  const offset = (line) => lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0)
  return { text, body, begin: offset(from), finish: offset(to + 1) }
}
