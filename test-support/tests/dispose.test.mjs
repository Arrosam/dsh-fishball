/**
 * dsh-test-support ./dispose: disposers as Cordis takes them from an effect.
 * Techniques: BVA for the call count (one call, a second call); EP for what effectDisposer receives
 * (a function, an iterable of disposers, nothing).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { effectDisposer, idempotent } from 'dsh-test-support/dispose'

test('TS-DISP-EP-01 idempotent runs once; an iterable effect is disposed in reverse, once; no effect disposes to a no-op', () => {
  let runs = 0
  const once = idempotent(() => { runs += 1 })
  once(); once()
  assert.equal(runs, 1)
  const order = []
  const all = effectDisposer([() => order.push(1), () => order.push(2)])
  all(); all()
  assert.deepEqual(order, [2, 1], 'an iterable is disposed in reverse, once')
  let single = 0
  const one = effectDisposer(() => { single += 1 })
  one(); one()
  assert.equal(single, 1, 'a function effect is disposed once')
  assert.doesNotThrow(() => effectDisposer(undefined)())
})
