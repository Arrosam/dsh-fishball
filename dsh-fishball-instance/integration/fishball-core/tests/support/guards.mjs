/**
 * Core's guards. Since dsh-fishball bafdd900 ("Remove Fishball guard override notices") core keeps no
 * guard check, so contracts/guards.d.ts no longer declares GuardedRow, ShippedPresetRow or
 * IntendedPolicy: core's bundle patch (cordis.patch.yml) is "the source of Fishball's default guards,
 * policy and preset". So the guard rows are read from that patch as the SDK's own dsh-app-boot
 * parses it. The policy and the shipped presets are the contract's documented values (constants.mjs
 * POLICY, SHIPPED_PRESETS), kept independent of the patch so a changed patch cannot redefine them.
 */
import assert from 'node:assert/strict'
import { corePatch } from './compose.mjs'
import { OVERLAY, POLICY, SHIPPED_PRESETS } from './constants.mjs'

/** A guard op: a bare `{id, disabled: true}` row switched off by core's patch (no config, no insert). */
const isGuard = (op) => op !== null && typeof op === 'object' && op.disabled === true
  && typeof op.id === 'string' && Object.keys(op).every((key) => key === 'id' || key === 'disabled')

const cached = new Map()
/** {rows, shippedPresets, policy}: core's guarded rows and switched-off DSH presets on `sdk`, and the documented policy. */
export async function guards(sdk) {
  if (!cached.has(sdk)) {
    const ids = (await corePatch(sdk)).filter(isGuard).map((op) => op.id)
    const rows = ids.filter((id) => !OVERLAY.presetRow.test(id))
    assert.deepEqual(ids.filter((id) => OVERLAY.presetRow.test(id)), [...SHIPPED_PRESETS], "core's patch does not switch off exactly the documented shipped presets")
    assert.ok(rows.length > 0, "precondition: core's patch switches off no guarded row")
    cached.set(sdk, Object.freeze({ rows: Object.freeze(rows), shippedPresets: SHIPPED_PRESETS, policy: POLICY }))
  }
  return cached.get(sdk)
}