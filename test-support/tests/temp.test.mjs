/**
 * dsh-test-support ./temp-path, ./temp-dirs and ./scope: temp folders and their cleanup.
 * Techniques: EP for temp-path containment (inside, the root itself, outside, an escaping symlink, a
 * dangling one); ST for a TempDirsHelper's folders (made → removed by remove / removeAll / within,
 * after return and after a throw) with EP over who made a folder (this helper, another helper, by
 * hand); BVA / EP for a folder prefix (one character, one component, a leading dot, empty, climbing,
 * descending, not a string); ST for a cleanup scope (deferred → run LIFO once from one after hook) and DT for its
 * outcome (no cleanup throws / one throws / two throw).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { cleanups } from 'dsh-test-support/scope'
import { TempDirsHelper, canonicalTmp, tempRoot } from 'dsh-test-support/temp-dirs'
import { tempPath } from 'dsh-test-support/temp-path'

const T = Object.freeze({
  pathPrefix: 'tstest-temp-path-', missing: 'missing-leaf', escape: 'escape', dangling: 'dangling',
  prefix: 'tstest-temp-dirs-',
  handPrefix: 'tstest-temp-dirs-hand-',
  failure: 'tstest within failure',
  /** The shortest valid prefix: one character. */
  shortest: 'a',
  first: 'tstest first failure', second: 'tstest second failure',
})

const exists = (dir) => fs.existsSync(dir)

/** A node:test context stand-in that records the after hooks a scope registers. */
function fakeContext() {
  const hooks = []
  return { hooks, after: (fn) => { hooks.push(fn) }, run: async () => { for (const fn of hooks) await fn() } }
}

// ------------------------------------------------------------------------------- temp path

test('TS-TMP-EP-01 inside the root is answered as a real path; the root needs allowRoot; outside, escaping and dangling links are refused', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), T.pathPrefix)))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  assert.equal(tempPath(path.join(root, T.missing), { root }), path.join(root, T.missing))
  assert.throws(() => tempPath(root, { root }))
  assert.equal(tempPath(root, { root, allowRoot: true }), root)
  assert.throws(() => tempPath(path.dirname(root), { root }))
  fs.symlinkSync(os.homedir(), path.join(root, T.escape))
  assert.throws(() => tempPath(path.join(root, T.escape, T.missing), { root }))
  fs.symlinkSync(path.join(root, T.missing), path.join(root, T.dangling))
  assert.throws(() => tempPath(path.join(root, T.dangling), { root }), /dangling/)
})

// ------------------------------------------------------------------------------- temp dirs

test('TS-TMPD-ST-01 make creates folders under canonicalTmp; remove and removeAll delete only this helper\'s folders', (t) => {
  const mine = new TempDirsHelper()
  const other = new TempDirsHelper()
  const hand = fs.mkdtempSync(path.join(canonicalTmp(), T.handPrefix))
  t.after(() => { mine.removeAll(); other.removeAll(); fs.rmSync(hand, { recursive: true, force: true }) })
  assert.equal(canonicalTmp(), fs.realpathSync(canonicalTmp()), 'canonical, no trailing separator')
  const [a, b, c] = [mine.make(T.prefix), mine.make(T.prefix), mine.make(T.prefix)]
  for (const dir of [a, b, c]) {
    assert.ok(fs.statSync(dir).isDirectory())
    assert.equal(path.dirname(dir), canonicalTmp())
    assert.ok(path.basename(dir).startsWith(T.prefix))
  }
  assert.equal(new Set([a, b, c]).size, 3, 'each make is a fresh folder')
  const foreign = other.make(T.prefix)
  mine.remove(a)
  assert.equal(exists(a), false)
  assert.throws(() => mine.remove(foreign), 'another helper\'s folder')
  assert.throws(() => mine.remove(hand), 'a folder made by hand')
  assert.ok(exists(foreign) && exists(hand), 'refused folders stay')
  mine.removeAll()
  assert.deepEqual([b, c].map(exists), [false, false])
  assert.ok(exists(foreign), 'removeAll leaves another helper\'s folder')
})

test('TS-TMPD-ST-02 within removes its folder after fn returns and after fn throws, rethrowing', async () => {
  const helper = new TempDirsHelper()
  let seen = null
  await helper.within(T.prefix, async (dir) => {
    seen = dir
    assert.ok(fs.statSync(dir).isDirectory())
    assert.equal(path.dirname(dir), canonicalTmp())
  })
  assert.equal(exists(seen), false, 'removed after return')
  const failure = new Error(T.failure)
  await assert.rejects(helper.within(T.prefix, async (dir) => { seen = dir; throw failure }), (error) => error === failure)
  assert.equal(exists(seen), false, 'removed after a throw')
})

test('TS-TMPD-ST-03 tempRoot makes a folder under canonicalTmp that its scope\'s cleanup removes', async () => {
  const t = fakeContext()
  const root = tempRoot(cleanups(t), T.prefix)
  assert.ok(fs.statSync(root).isDirectory())
  assert.equal(path.dirname(root), canonicalTmp())
  assert.ok(path.basename(root).startsWith(T.prefix))
  await t.run()
  assert.equal(exists(root), false, 'gone after the cleanup')
})

const PREFIX_ROWS = Object.freeze([
  { row: 1, prefix: T.shortest, valid: true, why: 'one character' },
  { row: 2, prefix: T.prefix, valid: true, why: 'one path component' },
  { row: 3, prefix: '', valid: false, why: 'empty' },
  { row: 4, prefix: 'a/b', valid: false, why: 'descends' },
  { row: 5, prefix: '..', valid: false, why: 'climbs' },
  { row: 6, prefix: '.', valid: false, why: 'the temp folder itself' },
  { row: 7, prefix: '.hidden', valid: true, why: 'a leading dot in a longer name' },
  { row: 8, prefix: 1, valid: false, why: 'not a string' },
  { row: 9, prefix: undefined, valid: false, why: 'missing' },
])
/**
 * The folder `make` answers, or null when it throws. A folder made is removed at once (a wrongly
 * accepted prefix may put it anywhere), with rmdir: it is fresh and empty, so nothing recursive runs.
 */
function attempt(make) {
  let made = null
  try { made = make() } catch { return null }
  fs.rmdirSync(made)
  return made
}
test('TS-TMPD-BVA-01 a prefix must be one folder-name component: make and tempRoot refuse anything else', () => {
  const helper = new TempDirsHelper()
  // Each made folder must sit directly under canonicalTmp; a refused prefix makes none (all rows compared at once).
  const placed = (made) => (made === null ? null : path.dirname(made) === canonicalTmp())
  const actual = PREFIX_ROWS.map((r) => ({ row: r.row, why: r.why,
    make: placed(attempt(() => helper.make(r.prefix))),
    tempRoot: placed(attempt(() => tempRoot(cleanups(fakeContext()), r.prefix))) }))
  const expected = PREFIX_ROWS.map((r) => ({ row: r.row, why: r.why, make: r.valid || null, tempRoot: r.valid || null }))
  assert.deepEqual(actual, expected)
})

// ------------------------------------------------------------------------------- cleanup scope

test('TS-SCOPE-ST-01 one after hook runs every deferred cleanup last in first out, each awaited before the next', async () => {
  const t = fakeContext()
  const scope = cleanups(t)
  const order = []
  scope.defer(() => order.push(1))
  scope.defer(async () => { await new Promise((resolve) => setImmediate(resolve)); order.push(2) })
  scope.defer(() => order.push(3))
  assert.equal(t.hooks.length, 1, 'one after hook per scope')
  assert.deepEqual(order, [], 'nothing runs before the hook')
  await t.run()
  assert.deepEqual(order, [3, 2, 1])
})

const FAIL_ROWS = Object.freeze([
  { row: 1, throws: [], error: null, why: 'nothing throws: the hook resolves' },
  { row: 2, throws: [1], error: T.first, why: 'one throws: the rest still run, its error is rethrown' },
  { row: 3, throws: [0, 2], error: T.first, why: 'two throw: the first raised (LIFO) is rethrown' },
])
test('TS-SCOPE-DT-01 every cleanup runs even when one throws; the first error raised is rethrown', async () => {
  for (const r of FAIL_ROWS) {
    const t = fakeContext()
    const scope = cleanups(t)
    const ran = []
    const raised = [T.second, T.first]
    for (const i of [0, 1, 2]) scope.defer(() => { ran.push(i); if (r.throws.includes(i)) throw new Error(raised.pop()) })
    if (r.error) await assert.rejects(t.run(), { message: r.error }, `row ${r.row}: ${r.why}`)
    else await t.run()
    assert.deepEqual(ran, [2, 1, 0], `row ${r.row}: every cleanup ran`)
  }
})
