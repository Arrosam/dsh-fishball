/**
 * fishball-test-helpers ./react-shim: the Fishball-only additions over dsh-test-support's shim,
 * idempotent and effectDisposer (the shim itself is tested in dsh-test-support).
 * Techniques: BVA for the call count (one call, a second call), EP for what effectDisposer receives
 * (an iterable of disposers, nothing).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { effectDisposer, idempotent } from '../react-shim.mjs'

test('HLP-SHIM-EP-05 idempotent runs once; an iterable effect is disposed in reverse, once; no effect disposes to a no-op', () => {
  let runs = 0
  const once = idempotent(() => { runs += 1 })
  once(); once()
  assert.equal(runs, 1)
  const order = []
  const all = effectDisposer([() => order.push(1), () => order.push(2)])
  all(); all()
  assert.deepEqual(order, [2, 1], 'an iterable is disposed in reverse, once')
  assert.doesNotThrow(() => effectDisposer(undefined)())
})
