/**
 * sameInstance's identity normalization (audit M2): both operands are followed through every
 * Cordis-traced proxy to a verified raw identity; an untracked proxy, a missing, self-referential or
 * non-object original and a cyclic chain are refused, so no proxy reaches the comparison.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { sameInstance } from 'fishball-shared/instance-follower'

const TRACKER = Symbol.for('cordis.tracker')
const ORIGINAL = Symbol.for('cordis.original')

/** A traced view the way Cordis builds one: its original names only the immediate target. */
function traced(target, original = target) {
  return new Proxy(target, {
    get(object, key, receiver) {
      if (key === ORIGINAL) return typeof original === 'function' ? original() : original
      return Reflect.get(object, key, receiver)
    },
  })
}
const raw = () => Object.freeze({ [TRACKER]: { property: 'ctx' }, apiVersion: 2 })

test('IDENT-EP-01 a raw instance equals itself and differs from another raw instance', () => {
  const a = raw()
  assert.equal(sameInstance(a, a), true)
  assert.equal(sameInstance(a, raw()), false)
})

test('IDENT-EP-02 one traced level resolves to its raw instance on either side', () => {
  const a = raw()
  assert.equal(sameInstance(traced(a), a), true)
  assert.equal(sameInstance(a, traced(a)), true)
  assert.equal(sameInstance(traced(a), traced(a)), true)
  assert.equal(sameInstance(traced(a), traced(raw())), false)
})

test('IDENT-BVA-01 a traced proxy over a traced proxy (two and three levels) resolves to the raw instance', () => {
  const a = raw()
  const two = traced(traced(a))
  const three = traced(traced(traced(a)))
  assert.equal(sameInstance(two, a), true)
  assert.equal(sameInstance(three, traced(a)), true)
  assert.equal(sameInstance(two, traced(traced(raw()))), false)
})

test('IDENT-DT-01 a proxy Cordis did not create is refused, also at the end of a traced chain', () => {
  const a = raw()
  const untracked = new Proxy({ apiVersion: 2 }, {})
  assert.throws(() => sameInstance(untracked, a), TypeError)
  assert.throws(() => sameInstance(a, untracked), TypeError)
  // A traced proxy whose original is an untracked proxy over the real instance.
  const hidden = new Proxy(a, { get: (object, key) => (key === TRACKER ? undefined : Reflect.get(object, key)) })
  assert.throws(() => sameInstance(traced(raw(), hidden), a), TypeError)
})

test('IDENT-DT-02 a traced proxy without a usable original is refused', () => {
  const a = raw()
  assert.throws(() => sameInstance(traced(raw(), () => undefined), a), TypeError)
  assert.throws(() => sameInstance(traced(raw(), null), a), TypeError)
  assert.throws(() => sameInstance(traced(raw(), 'instance'), a), TypeError)
  let self
  self = traced(raw(), () => self)
  assert.throws(() => sameInstance(self, a), TypeError)
})

test('IDENT-DT-03 a cyclic chain of traced proxies is refused', () => {
  let first
  const second = traced(raw(), () => first)
  first = traced(raw(), second)
  assert.throws(() => sameInstance(first, raw()), TypeError)
})

test('IDENT-EP-03 absent operands compare as values, never as proxies', () => {
  assert.equal(sameInstance(undefined, undefined), true)
  assert.equal(sameInstance(undefined, raw()), false)
})

test('M5 distinct originals are bounded without relying on a cycle', () => {
  // A runaway implementation must fail the assertion, not exhaust the test process.
  const fuse = 256
  let reads = 0
  const next = () => traced(raw(), () => {
    if (++reads >= fuse) throw new Error('test fuse')
    return next()
  })
  assert.throws(() => sameInstance(next(), raw()), TypeError)
  assert.ok(reads > 1 && reads < fuse)
})

test('M5 caller-controlled metadata errors never escape as the caller’s exception', () => {
  const error = new Error('caller trap')
  for (const symbol of [TRACKER, ORIGINAL]) {
    const proxy = new Proxy(raw(), { get(target, key) {
      if (key === symbol) throw error
      return Reflect.get(target, key)
    } })
    assert.throws(() => sameInstance(raw(), proxy), (caught) => caught instanceof TypeError && caught !== error)
  }
})
