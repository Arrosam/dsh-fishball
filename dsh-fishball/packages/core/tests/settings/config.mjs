/**
 * The Node half of core's settings, unchanged by the redesign and kept from the old page suite: core's row
 * Config (src/main/config.js, imported with fishball-test-helpers/bind so its schemastery is the current DSH's)
 * reads approvals.highRiskNeedsUser (default on; a malformed value reads on: the safety switch fails closed) and
 * the wake delay (volatile; an unusable stored value reads as the default), and core's status snapshot
 * carries the logo theme brand.style (fishball / deepseek, anything else fishball), live.
 *
 * Techniques: EP (stored partitions → the value read), BVA (whole seconds, timeout ceiling), ST (the
 * stored logo theme changes → recomposed snapshots follow).
 */
import assert from 'node:assert/strict'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { worldFor } from '../status/world.mjs'
import { PATH, SUBJECT, DELAY } from './constants.mjs'
import { show } from './page.mjs'

const BRAND = Object.freeze({ default: 'fishball', other: 'deepseek', unknown: 'orca' })
const config = () => importBound(SUBJECT.config)
const read = (mod, raw, at) => mod.valueAt(mod.Config(raw), at)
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
  caseTest('WAKE-SET-CFG-01', 'volatile', 'the only wake setting is a live delay', async () => {
    const wake = (await config()).Config.dict.wake
    const field = PATH.wakeWindow.at(-1)
    assert.deepEqual(Object.keys(wake.dict), [field])
    assert.ok(wake.meta?.volatile || wake.dict[field].meta?.volatile)
  })
  const obsolete = { maxBatch: 1, classes: { message: 'silent' } }
  for (const [value, expected] of [
    ...[undefined, -1, 1.5, '1', DELAY.max + 1].map((value) => [value, DELAY.default]),
    ...[0, 1, DELAY.default, DELAY.max].map((value) => [value, value]),
  ]) {
    caseTest('WAKE-SET-CFG-02', typeof value + ':' + value, 'stored delay ' + show(value) + ' reads ' + expected + ' despite obsolete settings', async () => {
      const wake = value === undefined ? obsolete : { ...obsolete, quietWindowSeconds: value }
      assert.equal(read(await config(), { wake }, [...PATH.wakeWindow]), expected)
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
