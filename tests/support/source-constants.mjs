/**
 * Reads constants out of the browser files' source text. Parity tests are white-box by nature (R3): a
 * browser chunk is a classic script that cannot import its owner, so its restated constants are
 * compared with the owner's export. Only the constant definitions are read, never the logic.
 */
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import vm from 'node:vm'

/** A checkout file (repo-relative) as text. Owners are read as text: most export nothing public and the browser files are classic scripts. */
export const sourceOf = (relative) => fs.readFileSync(path.join(import.meta.dirname, '..', '..', relative), 'utf8')

/** The matching close of the bracket at `open`, skipping string literals. */
function closeOf(text, open) {
  let depth = 0
  let quote = null
  for (let i = open; i < text.length; i++) {
    const c = text[i]
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; continue }
    if (c === '/' && text[i + 1] === '/') { i = text.indexOf('\n', i); if (i < 0) break; continue }
    if (c === '/' && text[i + 1] === '*') { i = text.indexOf('*/', i) + 1; continue }
    if (c === '\'' || c === '"' || c === '`') { quote = c; continue }
    if (c === '(' || c === '{' || c === '[') depth++
    else if (c === ')' || c === '}' || c === ']') { depth--; if (depth === 0) return i }
  }
  throw new Error('unbalanced constant')
}

/** The expression text of `[export ]const NAME = <expr>` (the first one in `source`). */
export function expressionOf(source, name) {
  const at = source.search(new RegExp(`\\bconst ${name} = `))
  if (at < 0) throw new Error(`no const ${name}`)
  const start = source.indexOf('=', at) + 1
  const open = source.slice(start).search(/[({[]/) + start
  return source.slice(start, closeOf(source, open) + 1).trim()
}

/**
 * `const NAME = Object.freeze({...})` as plain data (JSON round trip drops functions). `scope` gives the
 * values of other constants the expression names (an alias such as `O.board`), read the same way.
 */
export function constantOf(source, name, scope = {}) {
  const value = vm.runInNewContext('(' + expressionOf(source, name) + ')', { ...scope })
  return JSON.parse(JSON.stringify(value))
}

/** The string value of `key: '<value>'` inside the `const NAME` block (for blocks that hold functions or template text). */
export function stringKeyOf(source, name, key) {
  const match = new RegExp(`\\b${key}:\\s*'((?:[^'\\\\]|\\\\.)*)'`).exec(expressionOf(source, name))
  if (!match) throw new Error(`no ${name}.${key}`)
  return vm.runInNewContext(`'${match[1]}'`)
}

/** One labelled table: every row whose `got` differs from its `expected` is listed (deep equality), and the list must be empty. */
export function assertRows(rows) {
  const mismatches = rows.filter((r) => !isDeepStrictEqual(r.got, r.expected)).map((r) => `${r.label}: expected ${JSON.stringify(r.expected)}, got ${JSON.stringify(r.got)}`)
  assert.deepEqual(mismatches, [])
}
