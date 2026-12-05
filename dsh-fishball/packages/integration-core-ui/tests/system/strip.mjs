/**
 * The strip's first frame on a standalone DSH with no target (STRIP-SYS-01; MULTI-3 B: the strip route serves
 * targetsView's frame): exactly the documented keys, on, no target, a list of notices and a nonempty
 * empty-state text. Every condition holds unconditionally: an off frame or one with targets fails.
 */
import assert from 'node:assert/strict'
import { SYS } from './constants.mjs'

export function assertEmptyStrip(frame) {
  assert.deepEqual(Object.keys(frame ?? {}).sort(), [...SYS.frameKeys].sort())
  assert.equal(frame.on, true, 'the strip is off')
  assert.deepEqual(frame.targets, [])
  assert.ok(Array.isArray(frame.notices), 'notices is not a list')
  assert.equal(typeof frame.empty, 'string')
  assert.notEqual(frame.empty.length, 0, 'no empty text')
}
