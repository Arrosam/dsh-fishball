/**
 * fishball-test-helpers ./frozen and ./temp-dirs.
 * Techniques: EP over reachable values for the deep-freeze walk (frozen / unfrozen object, array
 * item, function, primitive) × variant (objects: functions allowed; data: functions reported), and
 * ST for a TempDirsHelper's folders (made → removed by remove / removeAll / within, after return and
 * after a throw) with EP over who made a folder (this helper, another helper, by hand).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { FrozenDataHelper, FrozenObjectHelper, frozenData, frozenObjects } from '../frozen.mjs'
import { TempDirsHelper, canonicalTmp } from '../temp-dirs.mjs'

const T = Object.freeze({
  name: 'V',
  functionMark: ' (a function)',
  prefix: 'fbtest-temp-dirs-',
  handPrefix: 'fbtest-temp-dirs-hand-',
  failure: 'fbtest within failure',
})

// ------------------------------------------------------------------------------- frozen

const fn = () => {}
/** Frozen at the root, with an unfrozen nested object, an unfrozen array item and functions. */
const mixed = () => Object.freeze({
  a: Object.freeze({ b: {}, list: Object.freeze([Object.freeze({}), {}]), ok: Object.freeze({ n: 1 }) }),
  f: fn,
  fs: Object.freeze([fn]),
  s: 'text',
  n: null,
})
const deep = Object.freeze({ a: Object.freeze({ list: Object.freeze([1, Object.freeze({ x: 'y' })]) }), s: 'text' })
const sorted = (paths) => [...paths].sort()

const FROZEN_ROWS = Object.freeze([
  { row: 1, Helper: FrozenObjectHelper, value: mixed, paths: ['V.a.b', 'V.a.list[1]'], why: 'functions are not judged' },
  { row: 2, Helper: FrozenDataHelper, value: mixed, paths: ['V.a.b', 'V.a.list[1]', 'V.f' + T.functionMark, 'V.fs[0]' + T.functionMark], why: 'each function reported' },
  { row: 3, Helper: FrozenObjectHelper, value: () => ({ a: Object.freeze({}) }), paths: ['V'], why: 'the root itself' },
  { row: 4, Helper: FrozenDataHelper, value: () => deep, paths: [], why: 'deep-frozen data' },
  { row: 5, Helper: FrozenDataHelper, value: () => 3, paths: [], why: 'a primitive' },
])
test('HLP-FRZ-EP-01 unfrozen lists the path of every reachable unfrozen object; the data variant also lists functions', () => {
  for (const r of FROZEN_ROWS) assert.deepEqual(sorted(new r.Helper().unfrozen(r.value(), T.name)), sorted(r.paths), `row ${r.row}: ${r.why}`)
  assert.ok(frozenObjects instanceof FrozenObjectHelper)
  assert.ok(frozenData instanceof FrozenDataHelper)
})

test('HLP-FRZ-EP-02 assertDeepFrozen throws an AssertionError for a reachable unfrozen object, or for a function in data', () => {
  frozenObjects.assertDeepFrozen(deep, T.name)
  frozenData.assertDeepFrozen(deep, T.name)
  frozenObjects.assertDeepFrozen(Object.freeze({ f: fn }), T.name)
  assert.throws(() => frozenObjects.assertDeepFrozen(mixed(), T.name), assert.AssertionError)
  assert.throws(() => frozenData.assertDeepFrozen(Object.freeze({ f: fn }), T.name), assert.AssertionError)
})

// ------------------------------------------------------------------------------- temp dirs

const exists = (dir) => fs.existsSync(dir)

test('HLP-TMPD-ST-01 make creates folders under canonicalTmp; remove and removeAll delete only this helper\'s folders', (t) => {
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

test('HLP-TMPD-ST-02 within removes its folder after fn returns and after fn throws, rethrowing', async () => {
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
