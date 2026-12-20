/**
 * DRAWN-ICON-REGION: fishball-ui's sidebar brand (client.brand.js) and fishball-page (fishball-page/client.js) are classic
 * browser modules that can import no package module, so `node scripts/client-stamps.mjs` copies the `drawn-icon` region
 * of dsh-fishball/packages/core/ui/src/drawn-icon.js into each, re-indented (task t_c2c8b057). This root row (the root
 * may read both sides as files) pins that each copy is the source's region exactly, that no client restates the whitelist
 * or palette outside it, and that staleStamps reports neither client.
 * Not covered: a drifted-copy fixture. client-stamps.mjs resolves REGION_COPIES against the repository root only, so a
 * temp tree cannot carry one, and editing the real clients from a test is not acceptable.
 * Techniques: EP over the two copies; exact equality (a one-character drift fails); occurrence count = 1.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { staleStamps } from '../scripts/client-stamps.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '')
const UI = join(ROOT, 'dsh-fishball', 'packages', 'core', 'ui')
const REGION = Object.freeze({
  name: 'drawn-icon',
  source: join(UI, 'src', 'drawn-icon.js'),
  clients: Object.freeze([join(UI, 'client.brand.js'), join(UI, 'fishball-page', 'client.js')]),
  /** Text that only the whitelist / palette holds: each client must carry it once, inside the region. */
  once: Object.freeze(['MmLlHhVvCcSsQqTtAaZz', '#3974ed']),
})
const start = '// #region ' + REGION.name
const end = '// #endregion ' + REGION.name

/** The region's lines, start and end markers included, with the start marker's indentation removed; and its offsets. */
function regionOf(file) {
  const text = readFileSync(file, 'utf8')
  const lines = text.split('\n')
  const from = lines.findIndex((l) => l.trim() === start)
  const to = lines.findIndex((l) => l.trim() === end)
  assert.ok(from >= 0 && to > from, 'no ' + REGION.name + ' region in ' + file)
  assert.equal(lines.filter((l) => l.trim() === start).length, 1, 'more than one start marker in ' + file)
  const indent = lines[from].slice(0, lines[from].indexOf(start))
  const body = lines.slice(from, to + 1).map((l, at) => {
    if (l === '') return l
    assert.ok(l.startsWith(indent), file + ': region line ' + (from + at + 1) + ' is not indented as its marker')
    return l.slice(indent.length)
  })
  const offset = (line) => lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0)
  return { text, body, begin: offset(from), finish: offset(to + 1) }
}

test('DRAWN-ICON-REGION-1: each client\'s drawn-icon region, de-indented, equals the source region exactly', () => {
  const source = regionOf(REGION.source).body
  for (const client of REGION.clients) assert.deepEqual(regionOf(client).body, source, client)
})

test('DRAWN-ICON-REGION-2: no client restates the whitelist or palette outside the region (each marker text once, inside it)', () => {
  for (const client of REGION.clients) {
    const { text, begin, finish } = regionOf(client)
    for (const needle of REGION.once) {
      const at = [...text.matchAll(new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'))].map((m) => m.index)
      assert.equal(at.length, 1, client + ': ' + needle + ' occurs ' + at.length + ' times')
      assert.ok(at[0] >= begin && at[0] < finish, client + ': ' + needle + ' is outside the region')
    }
  }
})

test('DRAWN-ICON-REGION-3: staleStamps(repository root) reports neither client (no stale copy)', () => {
  const stale = staleStamps(ROOT)
  assert.deepEqual(stale.filter((file) => REGION.clients.includes(file)), [], 'stale: ' + JSON.stringify(stale))
})
