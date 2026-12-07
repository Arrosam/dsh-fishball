/**
 * Reads constants out of the browser files' source text. Parity tests are white-box by nature (R3): a
 * browser chunk is a classic script that cannot import its owner, so its restated constants are
 * compared with the owner's export. Only the constant definitions are read, never the logic.
 */
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import vm from 'node:vm'

/** A package file by its public specifier (`fishball-page/client`, `fishball-ui/client`), as text. */
export const sourceOf = (specifier) => fs.readFileSync(fileURLToPath(import.meta.resolve(specifier)), 'utf8')
/** A sibling file of fishball-ui's folder, as text (own package). */
export const uiFile = (name) => fs.readFileSync(fileURLToPath(new URL('../../' + name, import.meta.url)), 'utf8')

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

/** The expression text of `const NAME = <expr>` (the first one in `source`). */
export function expressionOf(source, name) {
  const at = source.search(new RegExp(`\\bconst ${name} = `))
  if (at < 0) throw new Error(`no const ${name}`)
  const start = source.indexOf('=', at) + 1
  const open = source.slice(start).search(/[({[]/) + start
  return source.slice(start, closeOf(source, open) + 1).trim()
}

/** `const NAME = Object.freeze({...})` as plain data (JSON round trip drops functions). */
export function constantOf(source, name) {
  const value = vm.runInNewContext('(' + expressionOf(source, name) + ')')
  return JSON.parse(JSON.stringify(value))
}

/** The string value of `key: '<value>'` inside the `const NAME` block (for blocks that hold functions or template text). */
export function stringKeyOf(source, name, key) {
  const match = new RegExp(`\\b${key}:\\s*'([^']*)'`).exec(expressionOf(source, name))
  if (!match) throw new Error(`no ${name}.${key}`)
  return match[1]
}

/** One labelled table: every row whose `got` differs from its `expected` is listed (deep equality), and the list must be empty. */
export function assertRows(rows) {
  const mismatches = rows.filter((r) => !isDeepStrictEqual(r.got, r.expected)).map((r) => `${r.label}: expected ${JSON.stringify(r.expected)}, got ${JSON.stringify(r.got)}`)
  assert.deepEqual(mismatches, [])
}
