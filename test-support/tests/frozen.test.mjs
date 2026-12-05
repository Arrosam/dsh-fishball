/**
 * dsh-test-support ./frozen.
 * Techniques: EP over reachable values for the deep-freeze walk (frozen / unfrozen object, array
 * item, function, primitive) × variant (objects: functions allowed; data: functions reported).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { FrozenDataHelper, FrozenObjectHelper, frozenData, frozenObjects } from 'dsh-test-support/frozen'

const T = Object.freeze({ name: 'V', functionMark: ' (a function)' })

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
test('TS-FRZ-EP-01 unfrozen lists the path of every reachable unfrozen object; the data variant also lists functions', () => {
  for (const r of FROZEN_ROWS) assert.deepEqual(sorted(new r.Helper().unfrozen(r.value(), T.name)), sorted(r.paths), `row ${r.row}: ${r.why}`)
  assert.ok(frozenObjects instanceof FrozenObjectHelper)
  assert.ok(frozenData instanceof FrozenDataHelper)
})

test('TS-FRZ-EP-02 assertDeepFrozen throws an AssertionError for a reachable unfrozen object, or for a function in data', () => {
  frozenObjects.assertDeepFrozen(deep, T.name)
  frozenData.assertDeepFrozen(deep, T.name)
  frozenObjects.assertDeepFrozen(Object.freeze({ f: fn }), T.name)
  assert.throws(() => frozenObjects.assertDeepFrozen(mixed(), T.name), assert.AssertionError)
  assert.throws(() => frozenData.assertDeepFrozen(Object.freeze({ f: fn }), T.name), assert.AssertionError)
})
