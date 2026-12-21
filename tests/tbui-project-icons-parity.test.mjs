/**
 * TBUI HOST-PARITY: the taskboard browser chunks restate the built-in Project icon ids and SVG shapes because
 * classic browser chunks cannot import the board's constants. This white-box test reads only the constant
 * definitions and ties them to the owner constants: amenities/taskboard/src/constants/projects.js PROJECT_ICONS
 * and fishball-page's PROJECT.icons/PROJECT.shapes (docs/design/project-session §2.1, §7).
 */
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { constantOf, sourceOf } from './support/source-constants.mjs'

const REPO = path.join(import.meta.dirname, '..')
const TASKBOARD = 'amenities/taskboard'
const EXPECTED_ICONS = ['folder', 'flag', 'rocket', 'book', 'wrench', 'flask']

function browserSources() {
  const files = readdirSync(path.join(REPO, TASKBOARD)).filter((name) => /^client(\.[A-Za-z0-9_-]+)?\.js$/.test(name)).sort()
  assert.ok(files.includes('client.js'), 'taskboard client.js present')
  return files.map((name) => ({ name, source: sourceOf(TASKBOARD + '/' + name) }))
}

/**
 * The string literals of `source` in order. Comments are skipped first: an apostrophe or backtick in a comment (e.g.
 * "Main's theme colour", added with the main-session appearance, 2026-12-21) must not shift which quotes pair up.
 */
function stringLiterals(source) {
  const out = []
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    if (c === '/' && source[i + 1] === '/') { const end = source.indexOf('\n', i); i = end < 0 ? source.length : end; continue }
    if (c === '/' && source[i + 1] === '*') { const end = source.indexOf('*/', i + 2); i = end < 0 ? source.length : end + 1; continue }
    if (c !== '\'' && c !== '"' && c !== '`') continue
    let raw = ''
    for (i += 1; i < source.length && source[i] !== c; i++) { if (source[i] === '\\') raw += source[++i]; else raw += source[i] }
    out.push(raw)
  }
  return out
}
const sliceEqual = (list, at, expected) => expected.every((value, i) => list[at + i] === value)

test('TBUI-PARITY-01 taskboard PROJECT_ICONS equals fishball-page PROJECT.icons and the six built-in ids', () => {
  const core = constantOf(sourceOf('dsh-fishball/packages/core/ui/fishball-page/client.js'), 'PROJECT')
  const owner = constantOf(sourceOf(TASKBOARD + '/src/constants/projects.js'), 'PROJECT_ICONS')
  assert.deepEqual(owner, EXPECTED_ICONS, 'board PROJECT_ICONS is the six built-in ids')
  assert.deepEqual(core.icons, EXPECTED_ICONS, 'fishball-page PROJECT.icons is the six built-in ids')
  assert.deepEqual(owner, core.icons, 'taskboard and fishball-page icon ids agree')
  assert.deepEqual(Object.keys(core.shapes).sort(), [...EXPECTED_ICONS].sort(), 'fishball-page defines one shape per icon')
  for (const id of EXPECTED_ICONS) assert.ok(typeof core.shapes[id] === 'string' && core.shapes[id].trim() !== '', id + ' has an SVG shape')
  assert.equal(new Set(Object.values(core.shapes)).size, EXPECTED_ICONS.length, 'six distinct SVG shapes')
})

test('TBUI-PARITY-02 taskboard browser chunks restate the same icon ids and shapes as the owners', () => {
  const core = constantOf(sourceOf('dsh-fishball/packages/core/ui/fishball-page/client.js'), 'PROJECT')
  const owner = constantOf(sourceOf(TASKBOARD + '/src/constants/projects.js'), 'PROJECT_ICONS')
  const sources = browserSources()
  const combined = sources.map((file) => file.source).join('\n')
  const literals = stringLiterals(combined)
  // Restated icon id list: an in-order six-string sequence equal to the owner list.
  const idLists = []
  for (let i = 0; i + owner.length <= literals.length; i++) if (sliceEqual(literals, i, owner)) idLists.push(i)
  assert.ok(idLists.length >= 1, 'a taskboard browser constant restates the ordered icon id list ' + JSON.stringify(owner))
  // Restated shapes: either an id -> shape map or an ordered shape list.
  const expectedShapes = owner.map((id) => core.shapes[id])
  const shapeSequences = []
  for (let i = 0; i + expectedShapes.length <= literals.length; i++) if (sliceEqual(literals, i, expectedShapes)) shapeSequences.push(i)
  assert.ok(shapeSequences.length >= 1, 'a taskboard browser constant restates the six SVG shapes in icon order')
  // Every restated id in a map must carry its owner's exact shape (no id/shape mismatch).
  const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const mapped = {}
  for (const id of owner) {
    const re = new RegExp('(?:^|[^A-Za-z0-9_$])[\'\"]?' + escaped(id) + '[\'\"]?\\s*:\\s*([\'\"`])((?:\\\\.|(?!\\1)[\\s\\S])*?)\\1', 'g')
    let match
    while ((match = re.exec(combined))) {
      const value = match[2].replace(/\\(.)/g, '$1')
      if (Object.values(core.shapes).includes(value)) mapped[id] = value
    }
  }
  if (Object.keys(mapped).length > 0) assert.deepEqual(mapped, core.shapes, 'browser id -> shape map equals fishball-page PROJECT.shapes')
})
