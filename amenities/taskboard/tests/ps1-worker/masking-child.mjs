/**
 * Child of ../ps1-worker-masking.test.mjs: times and prints what the board's own masking and text patterns do to the texts
 * on stdin ({texts: [string]}), in a process of its own so that a pattern that never ends can be killed. Prints one JSON line
 * per result: {what, index, ms, out?}.
 */
import fs from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'

const SRC = path.join(import.meta.dirname, '..', '..', 'src')
const load = (file) => import(pathToFileURL(path.join(SRC, file)).href)
const { texts, patterns } = JSON.parse(fs.readFileSync(0, 'utf8'))
const print = (line) => fs.writeSync(1, JSON.stringify(line) + '\n')
const timed = (run) => { const at = performance.now(); const out = run(); return { ms: performance.now() - at, out } }

/** Every pattern a module exports, at any depth: {name, pattern}. */
function patternsOf(value, name, seen = new Set()) {
  if (value instanceof RegExp) return [{ name, pattern: value }]
  if (typeof value === 'string' && /PATTERN$/.test(name)) return [{ name, pattern: new RegExp(value) }]
  if (value === null || typeof value !== 'object' || seen.has(value)) return []
  seen.add(value)
  return Object.entries(value).flatMap(([key, item]) => patternsOf(item, name + '.' + key, seen))
}

if (patterns) {
  const files = ['constants', 'watch'].flatMap((dir) => fs.readdirSync(path.join(SRC, dir)).filter((file) => file.endsWith('.js')).map((file) => path.join(dir, file)))
  // A module that needs DSH's own packages exports no pattern of the board's.
  const modules = await Promise.all(files.map(async (file) => { try { return [file, { ...await load(file) }] } catch { return [file, {}] } }))
  for (const { name, pattern } of modules.flatMap(([file, module]) => patternsOf(module, file))) for (const [index, text] of texts.entries()) {
    print({ what: name, index, ...timed(() => { pattern.lastIndex = 0; text.replace(pattern, ''); return undefined }) })
  }
} else {
  const { masked } = await load('failures.js')
  masked('fbtest warm up /a/b password=x')
  for (const [index, text] of texts.entries()) print({ what: 'masked', index, ...timed(() => masked(text)) })
}
