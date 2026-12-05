/**
 * dsh-test-support's package boundary: private, depending on nothing, its sources importing only
 * Node built-ins and each other, and every module loadable without DSH.
 * Techniques: EP over the manifest's dependency fields and over each source's specifier kinds
 * (node: builtin, relative, anything else).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

const PACKAGE = Object.freeze({
  dir: path.join(import.meta.dirname, '..'),
  src: 'src',
  source: '.mjs',
  dependencyFields: Object.freeze(['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'bundleDependencies', 'bundledDependencies']),
  nodeScheme: 'node:',
  relative: /^\.{1,2}\//,
  comments: /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm,
  /** Static import / export … from, bare import, and import() specifiers. */
  specifier: /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"\n]+)\1/g,
})

const manifest = JSON.parse(fs.readFileSync(path.join(PACKAGE.dir, 'package.json'), 'utf8'))
const sources = fs.readdirSync(path.join(PACKAGE.dir, PACKAGE.src)).filter((f) => f.endsWith(PACKAGE.source))

test('TS-PKG-EP-01 the manifest is private and declares no dependency of any kind', () => {
  assert.equal(manifest.private, true)
  assert.deepEqual(PACKAGE.dependencyFields.filter((field) => field in manifest), [])
})

test('TS-PKG-EP-02 every import of every source is a node: builtin or relative', () => {
  assert.ok(sources.length > 0)
  const foreign = sources.flatMap((file) => {
    const code = fs.readFileSync(path.join(PACKAGE.dir, PACKAGE.src, file), 'utf8').replace(PACKAGE.comments, '')
    return [...code.matchAll(PACKAGE.specifier)].map((m) => m[2])
      .filter((spec) => !spec.startsWith(PACKAGE.nodeScheme) && !PACKAGE.relative.test(spec))
      .map((spec) => file + ': ' + spec)
  })
  assert.deepEqual(foreign, [])
})

test('TS-PKG-EP-03 every source loads by its package name without DSH', async () => {
  for (const file of sources) await import(manifest.name + '/' + path.basename(file, PACKAGE.source))
})
