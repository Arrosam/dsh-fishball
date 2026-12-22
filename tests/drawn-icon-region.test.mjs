/**
 * DRAWN-ICON-REGION: fishball-ui's sidebar brand (client.brand.js), fishball-page (fishball-page/client.js) and, since a
 * connected DSH shows main's look (2026-12-23), the connector's browser shell (client.shell.js) are classic browser modules
 * that can import no package module, and fishball-core (src/main-icon/appearance.js) may import nothing of fishball-ui
 * (HOST-EP-03), so `node scripts/client-stamps.mjs` copies the `drawn-icon` region of
 * dsh-fishball/packages/core/ui/src/drawn-icon.js into each, re-indented (task t_c2c8b057). This root row (the root
 * may read both sides as files) pins that each copy is the source's region exactly, that no copy restates the whitelist
 * or palette outside it, and that staleStamps reports none of them.
 * A drifted copy (in a temp repository): tests/client-stamps.test.mjs.
 * Techniques: EP over the four copies; exact equality (a one-character drift fails); occurrence count = 1.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { staleStamps } from '../scripts/client-stamps.mjs'
import { regionOf } from './support/region.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '')
const CORE = join(ROOT, 'dsh-fishball', 'packages', 'core')
const UI = join(CORE, 'ui')
const REGION = Object.freeze({
  name: 'drawn-icon',
  source: join(UI, 'src', 'drawn-icon.js'),
  copies: Object.freeze([join(UI, 'client.brand.js'), join(UI, 'fishball-page', 'client.js'),
    join(ROOT, 'dsh-connector', 'packages', 'dsh-connector', 'ui', 'src', 'client', 'client.shell.js'),
    join(CORE, 'src', 'main-icon', 'appearance.js')]),
  /**
   * Text that only the whitelist / palette holds: each copy must carry it once, inside the region. The palette marker
   * is blue's light surface, not its seed: since the main-session appearance (2026-12-21) the preset Blue #3974ED is
   * also restated, by design, in each copy's main-appearance region (tests/main-appearance-region.test.mjs).
   */
  once: Object.freeze(['MmLlHhVvCcSsQqTtAaZz', '#d8e7ff']),
})
test('DRAWN-ICON-REGION-1: each copy\'s drawn-icon region, de-indented, equals the source region exactly', () => {
  const source = regionOf(REGION.source, REGION.name).body
  for (const copy of REGION.copies) assert.deepEqual(regionOf(copy, REGION.name).body, source, copy)
})

test('DRAWN-ICON-REGION-2: no copy restates the whitelist or palette outside the region (each marker text once, inside it)', () => {
  for (const copy of REGION.copies) {
    const { text, begin, finish } = regionOf(copy, REGION.name)
    for (const needle of REGION.once) {
      const at = [...text.matchAll(new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'))].map((m) => m.index)
      assert.equal(at.length, 1, copy + ': ' + needle + ' occurs ' + at.length + ' times')
      assert.ok(at[0] >= begin && at[0] < finish, copy + ': ' + needle + ' is outside the region')
    }
  }
})

test('DRAWN-ICON-REGION-3: staleStamps(repository root) reports none of the copies', () => {
  const stale = staleStamps(ROOT)
  assert.deepEqual(stale.filter((file) => REGION.copies.includes(file)), [], 'stale: ' + JSON.stringify(stale))
})
