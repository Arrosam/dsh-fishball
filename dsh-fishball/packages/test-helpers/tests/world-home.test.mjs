/**
 * fishball-test-helpers ./world-home: throwaway DSH homes below a guarded root. EP over roots (marked
 * inside the temp parent / unmarked / outside), over labels (one [\w.-] component / empty, dot,
 * dot-dot, separators, non-strings; BVA at '...' and '.x') and over contains() (direct child / root /
 * grandchild / outside). DT for remove(): own home × hand-made adjacent-prefix sibling × another
 * helper's home × root × outside; ST for a home removed twice. The ./dsh-world wrappers get the same
 * label and sibling rows.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { HOMES, WorldHomeHelper } from '../world-home.mjs'
import { newHome, removeHome } from '../dsh-world.mjs'

const T = Object.freeze({
  prefix: 'fbtest-world-home-', runtime: '.runtime', homes: 'test-homes', label: 'fbtest-home', climb: '../x',
  validLabels: ['...', '.x', 'a_b-c.d'], badLabels: ['', '.', '..', 'a/b', '../x', 'a b', undefined, null, 7, {}],
  sibling: 'other', nested: 'nested', file: 'payload.txt', text: 'x', outsideDir: 'fbtest-outside-tmp-parent', unmarkedSuffix: 'x',
  /** Where a fresh root's mkdtemp folder goes: inside the temp folder, and beside it in the temp parent (the edge the rule admits). */
  placements: Object.freeze({ tmp: () => os.tmpdir(), tmpParent: () => path.dirname(fs.realpathSync(os.tmpdir())) }),
})

/** A fresh marked root below a mkdtemp folder (the root itself not created yet), removed after the test. */
function freshRoot(t, placement = T.placements.tmp) {
  const base = fs.mkdtempSync(path.join(placement(), T.prefix))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  return { base, root: path.join(base, T.runtime, T.homes), canonical: path.join(fs.realpathSync(base), T.runtime, T.homes) }
}
const tree = (dir) => fs.readdirSync(dir, { recursive: true }).sort()

test('HLP-HOME-EP-01 root(): the marked root inside the temp parent is answered canonically; unmarked or outside roots are refused', (t) => {
  const { base, root, canonical } = freshRoot(t)
  assert.equal(HOMES.marker, path.join(T.runtime, T.homes))
  assert.equal(new WorldHomeHelper(root).root(), canonical)
  // Just outside the temp parent, and a repository folder: both marked, both refused.
  const outsides = [path.dirname(T.placements.tmpParent()), import.meta.dirname].map((dir) => path.join(dir, T.outsideDir))
  for (const refused of [base, path.join(base, T.homes), root + T.unmarkedSuffix, ...outsides.map((dir) => path.join(dir, HOMES.marker))]) {
    assert.throws(() => new WorldHomeHelper(refused).root(), undefined, refused)
  }
  for (const dir of outsides) assert.equal(fs.existsSync(dir), false, 'a refused root is not created')
})

for (const [where, placement] of Object.entries(T.placements)) {
test(`HLP-HOME-EP-02 allocate() [${where}]: a label is one [\\w.-] component; refused labels create nothing; valid ones make distinct direct children`, (t) => {
  const { base, root, canonical } = freshRoot(t, placement)
  const helper = new WorldHomeHelper(root)
  // Back to back, and from a second helper on the same root: every allocation is a new home.
  const allocated = [helper.allocate(T.label), helper.allocate(T.label), new WorldHomeHelper(root).allocate(T.label)]
  for (const home of allocated) {
    assert.equal(path.dirname(home), canonical)
    assert.ok(path.basename(home).startsWith(T.label + HOMES.separator), home)
    assert.ok(fs.statSync(home).isDirectory())
    assert.equal(fs.realpathSync(home), home)
  }
  assert.equal(new Set(allocated).size, allocated.length)
  const before = tree(base)
  for (const label of T.badLabels) assert.throws(() => helper.allocate(label), undefined, String(label))
  assert.deepEqual(tree(base), before, 'a refused label creates nothing under the root or its parent')
  for (const label of T.validLabels) {
    const home = helper.allocate(label)
    assert.equal(path.dirname(home), canonical, label)
    assert.ok(path.basename(home).startsWith(label + HOMES.separator), label)
  }
})

test(`HLP-HOME-DT-01 remove() [${where}]: only a home this helper allocated is deleted (true); a sibling, another helper's home, the root or outside are kept (false); twice is false`, (t) => {
  const { base, root, canonical } = freshRoot(t, placement)
  const helper = new WorldHomeHelper(root)
  const own = helper.allocate(T.label)
  fs.writeFileSync(path.join(own, T.file), T.text)
  const foreign = new WorldHomeHelper(root).allocate(T.label)
  const sibling = path.join(canonical, T.label + HOMES.separator + T.sibling)
  fs.mkdirSync(sibling)
  for (const kept of [sibling, foreign, canonical, base]) {
    assert.equal(helper.remove(kept), false, kept)
    assert.ok(fs.existsSync(kept), kept)
  }
  assert.equal(helper.remove(own), true)
  assert.equal(fs.existsSync(own), false)
  assert.equal(helper.remove(own), false, 'a home is removed once')
})

test(`HLP-HOME-EP-03 contains() [${where}]: a direct child answers its canonical path; the root, a grandchild and an outside path throw`, (t) => {
  const { base, root, canonical } = freshRoot(t, placement)
  const helper = new WorldHomeHelper(root)
  const home = helper.allocate(T.label)
  assert.equal(helper.contains(path.join(root, path.basename(home))), home)
  const nested = path.join(home, T.nested)
  fs.mkdirSync(nested)
  for (const refused of [root, canonical, nested, base, os.homedir()]) assert.throws(() => helper.contains(refused), undefined, refused)
})
}

test('HLP-HOME-EP-04 dsh-world newHome/removeHome: a climbing label is refused; removeHome deletes its own home but not a hand-made sibling', (t) => {
  assert.throws(() => newHome(T.climb))
  const home = newHome(T.label)
  const sibling = path.join(path.dirname(home), T.label + HOMES.separator + T.sibling)
  fs.mkdirSync(sibling)
  t.after(() => fs.rmSync(sibling, { recursive: true, force: true }))
  assert.equal(removeHome(sibling, T.label), false)
  assert.ok(fs.existsSync(sibling))
  assert.equal(removeHome(home, T.label), true)
  assert.equal(fs.existsSync(home), false)
})
