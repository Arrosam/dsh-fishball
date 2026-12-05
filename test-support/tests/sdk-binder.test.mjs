/**
 * dsh-test-support ./sdk-binder: a module graph bound to one installed DSH version.
 * The DSH versions are a synthetic versions folder (no DSH is installed for this package's run):
 * each version holds a DSH package (@deepseek-ai/probe) and a runtime package (zod-like) answering
 * their version; the root holds modules importing them, a relative module and a bare package under
 * the root's own node_modules (with its own zod-like copy).
 * Techniques: EP for versionOf (in a root and tagged, in a root untagged, outside every root, no
 * URL) and for the specifier kinds of a bound graph (DSH, relative, bare in-root, node: builtin,
 * runtime package taken from DSH by a subclass); ST for a sibling folder (not a root → addRoot →
 * a root, addRoot again unchanged); EP for two versions side by side.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { after } from 'node:test'
import { pathToFileURL } from 'node:url'
import { BINDER, SdkBinder } from 'dsh-test-support/sdk-binder'
import { TempDirsHelper } from 'dsh-test-support/temp-dirs'

// Distinct tags per binder (and per test file): every binder's resolve hook is process wide.
const T = Object.freeze({
  prefix: 'tstest-sdk-binder-',
  tag: 'tsbind', subTag: 'tsbindsub',
  v1: '9.0.1', v2: '9.0.2',
  dshPackage: BINDER.dshScope + 'probe',
  runtimePackage: 'zod-like', bareModule: 'bare-like',
  rootCopy: 'root copy',
  index: 'index.js', main: 'main.js', rel: 'rel.js', side: 'side.js',
  folders: Object.freeze({ versions: 'versions', root: 'root', sibling: 'sibling', modules: 'node_modules' }),
})

// ------------------------------------------------------------------------------- fixture

const dirs = new TempDirsHelper()
after(() => dirs.removeAll())
const base = dirs.make(T.prefix)
const at = (...parts) => path.join(base, ...parts)
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text) }
const json = (value) => JSON.stringify(value)

/** An ESM package folder whose index answers `version` and one instance object per load. */
function esmPackage(dir, name, version) {
  write(path.join(dir, BINDER.manifest), json({ name, version: '0.0.0', type: 'module', exports: './' + T.index, main: './' + T.index }))
  write(path.join(dir, T.index), `export const version = ${json(version)}; export const instance = {}`)
}
/** A module answering the DSH package's version it imports and its own URL. */
const dshUser = () => `import { version } from ${json(T.dshPackage)}; export const probe = version; export const url = import.meta.url`

for (const v of [T.v1, T.v2]) {
  write(at(T.folders.versions, v, BINDER.manifest), json({ name: 'tstest-dsh-' + v, private: true }))
  esmPackage(at(T.folders.versions, v, T.folders.modules, T.dshPackage), T.dshPackage, v)
  esmPackage(at(T.folders.versions, v, T.folders.modules, T.runtimePackage), T.runtimePackage, v)
}
esmPackage(at(T.folders.root, T.folders.modules, T.runtimePackage), T.runtimePackage, T.rootCopy)
write(at(T.folders.root, T.folders.modules, T.bareModule, BINDER.manifest), json({ name: T.bareModule, type: 'module', exports: './' + T.index }))
write(at(T.folders.root, T.folders.modules, T.bareModule, T.index), dshUser())
write(at(T.folders.root, T.rel), dshUser())
write(at(T.folders.sibling, T.side), dshUser())
write(at(T.folders.root, T.main), [
  `import * as dsh from ${json(T.dshPackage)}`,
  `import * as rel from ${json('./' + T.rel)}`,
  `import * as bare from ${json(T.bareModule)}`,
  `import * as runtime from ${json(T.runtimePackage)}`,
  `import { sep } from ${json(BINDER.nodeScheme + 'path')}`,
  'export { dsh, rel, bare, runtime }',
  'export const separator = sep',
].join('\n'))

const MAIN = at(T.folders.root, T.main)
const SIDE = at(T.folders.sibling, T.side)
const binderOf = (Binder, tag) => new Binder({ tag, versionsDir: at(T.folders.versions), roots: [at(T.folders.root)] })

// ------------------------------------------------------------------------------- cases

test('TS-BIND-EP-01 url tags a file with ?<tag>=<version>; versionOf answers it only for a tagged URL inside a root', () => {
  const binder = binderOf(SdkBinder, T.tag)
  const bound = new URL(binder.url(MAIN, T.v1))
  assert.equal(bound.searchParams.get(T.tag), T.v1)
  assert.equal(bound.pathname, pathToFileURL(MAIN).pathname)
  const ROWS = [
    { row: 1, url: bound.href, version: T.v1, why: 'in a root, tagged' },
    { row: 2, url: pathToFileURL(MAIN).href, version: undefined, why: 'in a root, untagged' },
    { row: 3, url: binder.url(SIDE, T.v1), version: undefined, why: 'outside every root, tagged' },
    { row: 4, url: undefined, version: undefined, why: 'no URL (an entry module has no parent)' },
  ]
  for (const r of ROWS) assert.equal(binder.versionOf(r.url), r.version, `row ${r.row}: ${r.why}`)
})

test('TS-BIND-EP-02 a bound graph takes DSH from its version; relative and in-root bare imports keep the tag; node: builtins resolve', async () => {
  const binder = binderOf(SdkBinder, T.tag)
  const main = await binder.import(MAIN, T.v1)
  assert.equal(main.dsh.version, T.v1, 'DSH import from the bound version')
  assert.equal(main.rel.probe, T.v1, 'a relative module binds to the same version')
  assert.equal(binder.versionOf(main.rel.url), T.v1)
  assert.equal(main.bare.probe, T.v1, 'a bare package inside the root binds to the same version')
  assert.equal(binder.versionOf(main.bare.url), T.v1)
  assert.equal(main.runtime.version, T.rootCopy, 'a non-DSH package resolves normally from the importer')
  assert.equal(main.separator, path.sep, 'a node: builtin')
})

test('TS-BIND-EP-03 one file bound to two versions side by side gives distinct instances', async () => {
  const binder = binderOf(SdkBinder, T.tag)
  const [one, two] = await Promise.all([binder.import(MAIN, T.v1), binder.import(MAIN, T.v2)])
  assert.deepEqual([one.dsh.version, two.dsh.version], [T.v1, T.v2])
  assert.notEqual(one, two)
  assert.notEqual(one.dsh.instance, two.dsh.instance)
  assert.notEqual(one.rel, two.rel)
  assert.equal(await binder.import(MAIN, T.v1), one, 'the same version is one instance')
})

test('TS-BIND-ST-01 addRoot makes a sibling folder bindable; adding it again changes nothing', async () => {
  const binder = binderOf(SdkBinder, T.tag)
  const url = binder.url(SIDE, T.v2)
  assert.equal(binder.versionOf(url), undefined, 'not a root yet')
  binder.addRoot(at(T.folders.sibling))
  binder.addRoot(at(T.folders.sibling))
  assert.equal(binder.versionOf(url), T.v2)
  assert.equal((await binder.import(SIDE, T.v2)).probe, T.v2)
})

test('TS-BIND-EP-04 a subclass whose fromSdk (calling super) also names a runtime package takes it from DSH too', async () => {
  class RuntimeBinder extends SdkBinder {
    fromSdk(specifier) { return super.fromSdk(specifier) || specifier === T.runtimePackage }
  }
  const main = await binderOf(RuntimeBinder, T.subTag).import(MAIN, T.v2)
  assert.equal(main.runtime.version, T.v2, 'the runtime package from the bound version')
  assert.equal(main.dsh.version, T.v2, 'DSH packages still from it (super)')
})
