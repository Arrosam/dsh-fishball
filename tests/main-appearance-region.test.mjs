/**
 * MAIN-APPEARANCE-REGION: the main-session appearance model (dsh-fishball/packages/core/ui/src/main-appearance.js) is
 * copied as its `main-appearance` region into the classic browser modules that cannot import it: fishball-ui's sidebar
 * brand (client.brand.js), fishball-page (fishball-page/client.js), core's settings chunk (client.settings.js) and, since a
 * connected DSH shows main's look (2026-12-23), the connector's browser shell (client.shell.js); and into fishball-core itself
 * (src/main-icon/appearance.js), which may import nothing of fishball-ui (HOST-EP-03). This root row (the root may read every
 * side as files) pins that each copy is the source's region exactly, that staleStamps reports none of them, and that the
 * model's magenta is the brand chunk's own accent (BRAND.accent.fishball.color, #EC0A6E, not the count badge's #D40063). Requirements: the lead's "Main-session
 * appearance" (2026-12-21).
 * Techniques: EP over the five copies; exact equality (a one-character drift fails); one value parity.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { staleStamps } from '../scripts/client-stamps.mjs'
import { regionOf } from './support/region.mjs'
import { constantOf, sourceOf, stringKeyOf } from './support/source-constants.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '')
const CORE = join(ROOT, 'dsh-fishball', 'packages', 'core')
const UI = join(CORE, 'ui')
const REGION = Object.freeze({
  name: 'main-appearance',
  source: join(UI, 'src', 'main-appearance.js'),
  copies: Object.freeze([join(UI, 'client.brand.js'), join(UI, 'fishball-page', 'client.js'), join(CORE, 'client.settings.js'),
    join(ROOT, 'dsh-connector', 'packages', 'dsh-connector', 'ui', 'src', 'client', 'client.shell.js'),
    join(CORE, 'src', 'main-icon', 'appearance.js')]),
})

test('MAIN-APPEARANCE-REGION-1: each copy\'s main-appearance region, de-indented, equals the source region exactly', () => {
  const source = regionOf(REGION.source, REGION.name).body
  for (const copy of REGION.copies) assert.deepEqual(regionOf(copy, REGION.name).body, source, copy)
})

test('MAIN-APPEARANCE-REGION-2: staleStamps(repository root) reports none of the copies', () => {
  const stale = staleStamps(ROOT)
  assert.deepEqual(stale.filter((file) => REGION.copies.includes(file)), [], 'stale: ' + JSON.stringify(stale))
})

test('MAIN-APPEARANCE-REGION-3: MAIN_APPEARANCE.colors.magenta equals client.brand.js BRAND.accent.fishball.color (#EC0A6E), not the badge colour', () => {
  // Read as constant text, as every parity row does (a root test imports no workspace's source; the constant's other
  // members name the module's functions, so only the literal `magenta: '<hex>'` is read).
  const magenta = stringKeyOf(sourceOf('dsh-fishball/packages/core/ui/src/main-appearance.js'), 'MAIN_APPEARANCE', 'magenta')
  const brand = constantOf(sourceOf('dsh-fishball/packages/core/ui/client.brand.js'), 'BRAND')
  assert.equal(magenta.toLowerCase(), String(brand.accent.fishball.color).toLowerCase())
  assert.equal(magenta.toLowerCase(), '#ec0a6e')
})
