/**
 * The Node half of core's settings, unchanged by the redesign and kept from the old page suite: core's row
 * Config (src/main/config.js, imported with fishball-test-helpers/bind so its schemastery is the current DSH's)
 * reads approvals.highRiskNeedsUser (default on; a malformed value reads on: the safety switch fails closed) and
 * the wake delay (volatile; an unusable stored value reads as the default), and core's status snapshot
 * carries the logo theme brand.style (fishball / deepseek, anything else fishball), live.
 *
 * Techniques: EP (stored partitions → the value read), BVA (whole seconds, timeout ceiling), ST (the
 * stored logo theme changes → recomposed snapshots follow).
 *
 * Main-session appearance (2026-12-21): the Config accepts `appearance: {icon, color}` (icon a preset key or
 * 'drawing'; color a preset key or a hex text exactly as typed) and keeps it as stored; a malformed stored
 * appearance never throws (loose) and leaves the other settings read as before (APPEARANCE-CFG-*).
 *
 * CORE-WRITE-DT-01 (2026-12-22): the scripted page's form for core follows DSH's rule for the real Config, so a page that
 * writes a path DSH refuses fails here as it does in DSH.
 */
import assert from 'node:assert/strict'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { worldFor } from '../status/world.mjs'
import { APPEARANCE, CORE, PATH, SUBJECT, DELAY } from './constants.mjs'
import { set, settingsWorld, show } from './page.mjs'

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

  for (const appearance of [
    ...APPEARANCE.icons.map((icon, at) => ({ icon, color: Object.keys(APPEARANCE.colors)[at] })),
    { icon: APPEARANCE.drawing, color: '#0af' },
    { icon: 'rocket', color: '#0891B2' },
    { icon: 'flask', color: '#0AF' },
  ]) {
    caseTest('APPEARANCE-CFG-EP-01', appearance.icon + ' ' + appearance.color, 'Config keeps the stored appearance ' + show(appearance) + ' as stored', async () => {
      const mod = await config()
      assert.deepEqual(Object.fromEntries(Object.keys(appearance).map((key) => [key, read(mod, { appearance }, [...PATH.appearance, key])])), appearance)
    })
  }
  for (const [part, appearance] of [
    ['null', null], ['a string', 'rocket'], ['a number', 7], ['an array', ['rocket', 'violet']], ['an unknown icon', { icon: 'whale', color: 'violet' }],
    ['a numeric icon', { icon: 7, color: 'violet' }], ['an unknown colour', { icon: 'rocket', color: 'red' }], ['an 8-digit hex', { icon: 'rocket', color: '#0891B2FF' }],
    ['a hex with a space', { icon: 'rocket', color: ' #0af' }], ['an object colour', { icon: 'rocket', color: {} }], ['an extra member', { icon: 'rocket', color: 'violet', brand: 'deepseek' }],
  ]) {
    caseTest('APPEARANCE-CFG-EP-02', part, 'a stored appearance that is ' + part + ' does not throw in Config, and approvals.highRiskNeedsUser false and the wake delay 3 still read as stored', async () => {
      const mod = await config()
      const raw = { appearance, ...nested(PATH.highRisk, false), ...nested(PATH.wakeWindow, 3) }
      let parsed
      assert.doesNotThrow(() => { parsed = mod.Config(raw) })
      assert.equal(mod.valueAt(parsed, [...PATH.highRisk]), false)
      assert.equal(mod.valueAt(parsed, [...PATH.wakeWindow]), 3)
    })
  }

  const identity = { name: 'Ada', id: 'fb-one' }
  for (const [part, ops, accepted] of [
    ['a live leaf', [set(PATH.name, 'Bo')], true],
    ['the two appearance members', [set(PATH.appearanceIcon, 'rocket'), set(PATH.appearanceColor, '#0af')], true],
    ['the identity object', [set(['identity'], { name: 'Bo' })], false],
    ['the wake object', [set(['wake'], { quietWindowSeconds: 1 })], false],
    ['the connect object', [set(['connect'], {})], false],
    ['an unknown field', [set(['nowhere'], 1)], false],
    ['a live leaf and an unknown field', [set(PATH.name, 'Bo'), set(['nowhere'], 1)], false],
  ]) {
    caseTest('CORE-WRITE-DT-01', part, 'saving ' + part + ' to core\'s form is ' + (accepted ? 'accepted' : 'refused: false, nothing written'), async () => {
      const world = settingsWorld({ core: { identity } })
      assert.equal(await world.services.configForms.get(CORE.namespace).mutate(ops), accepted)
      if (!accepted) assert.deepEqual(world.valueOf(CORE.namespace), { identity })
      else for (const { path, value } of ops) assert.deepEqual(path.reduce((node, key) => node[key], world.valueOf(CORE.namespace)), value)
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
