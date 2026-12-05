/**
 * The Node half of core's settings, unchanged by the redesign and kept from the old page suite: core's row
 * Config (src/main/config.js, imported with fishball-test-helpers/bind so its schemastery is the current DSH's)
 * reads approvals.highRiskNeedsUser (default on; a malformed value reads on: the safety switch fails closed) and
 * the WAKE-BATCH fields (volatile; an unusable stored value reads as the default), and core's status snapshot
 * carries the logo theme brand.style (fishball / deepseek, anything else fishball), live.
 *
 * Techniques: EP (stored partitions → the value read), BVA (quiet window 0 / 1.5, largest batch 0 / 1), ST (the
 * stored logo theme changes → recomposed snapshots follow).
 */
import assert from 'node:assert/strict'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { worldFor } from '../status/world.mjs'
import { PATH, SUBJECT, WAKE_DEFAULT } from './constants.mjs'
import { show } from './page.mjs'

const BRAND = Object.freeze({ default: 'fishball', other: 'deepseek', unknown: 'orca' })
const config = () => importBound(SUBJECT.config)
/** A path read through Config; a volatile map (wake.classes) is read as one reference, then indexed. */
const read = (mod, raw, at) => {
  const [field, ...inside] = at.length > 2 ? [at.slice(0, 2), ...at.slice(2)] : [at]
  return inside.reduce((node, key) => node?.[key], mod.valueAt(mod.Config(raw), field))
}
const nested = (path, value) => path.reduceRight((inner, key) => ({ [key]: inner }), value)

export function registerConfigCases() {
  for (const [part, raw, expected] of [
    ['absent', {}, true],
    ['false', nested(PATH.highRisk, false), false],
    ['a string', nested(PATH.highRisk, 'off'), true],
    ['null', nested(PATH.highRisk, null), true],
  ]) {
    caseTest('HIGHRISK-CFG-EP-01', part, 'Config with approvals.highRiskNeedsUser ' + part + ' reads ' + expected, async () => {
      assert.equal(read(await config(), raw, [...PATH.highRisk]), expected)
    })
  }
  caseTest('WAKE-SET-CFG-01', 'volatile', 'the three wake fields are volatile in core\'s Config (a change applies without a restart)', async () => {
    const wake = (await config()).Config.dict?.wake
    assert.ok(wake, 'Config has no wake field')
    for (const field of ['quietWindowSeconds', 'maxBatch', 'classes']) {
      const node = wake.dict?.[field]
      assert.ok(node, 'Config.wake has no ' + field)
      const members = Object.values(node.dict ?? {})
      assert.ok(node.meta?.volatile === true || wake.meta?.volatile === true || (members.length > 0 && members.every((m) => m.meta?.volatile === true)), 'wake.' + field + ' is not volatile')
    }
  })
  for (const [part, at, value, expected] of [
    ['window 0', PATH.wakeWindow, 0, 0],
    ['window 1.5', PATH.wakeWindow, 1.5, WAKE_DEFAULT.quietWindowSeconds],
    ['max batch 1', PATH.wakeBatch, 1, 1],
    ['max batch 0', PATH.wakeBatch, 0, WAKE_DEFAULT.maxBatch],
    ['class silent', PATH.wakeClass('message'), 'silent', 'silent'],
    ['class unknown word', PATH.wakeClass('message'), 'loud', 'wake'],
  ]) {
    caseTest('WAKE-SET-CFG-02', part, 'Config with ' + at.join('.') + ' = ' + show(value) + ' reads ' + show(expected), async () => {
      assert.strictEqual(read(await config(), nested(at, value), [...at]), expected)
    })
  }

  caseTest('BRAND-STATUS-EP-01', 'default', 'with no brand port (an absent stored value) the status snapshot brand is exactly {style: fishball}, frozen', async (c) => {
    const w = await worldFor(c)
    assert.deepEqual(w.snapshot().brand, { style: BRAND.default })
    assert.ok(Object.isFrozen(w.snapshot().brand))
  })
  for (const [part, stored, expected] of [['deepseek', BRAND.other, BRAND.other], ['unknown', BRAND.unknown, BRAND.default]]) {
    caseTest('BRAND-STATUS-EP-02', part, 'stored logo theme ' + part + ' → brand.style ' + expected, async (c) => {
      assert.deepEqual((await worldFor(c, { brand: () => stored })).snapshot().brand, { style: expected })
    })
  }
  caseTest('BRAND-STATUS-ST-01', 'live', 'after the stored choice changes and core recomposes, the snapshot reads fishball → deepseek → fishball', async (c) => {
    let stored = BRAND.default
    const w = await worldFor(c, { brand: () => stored })
    const seen = [w.snapshot().brand.style]
    for (const next of [BRAND.other, BRAND.default]) { stored = next; seen.push((await w.recompose()).snapshot().brand.style) }
    assert.deepEqual(seen, [BRAND.default, BRAND.other, BRAND.default])
  })
}
