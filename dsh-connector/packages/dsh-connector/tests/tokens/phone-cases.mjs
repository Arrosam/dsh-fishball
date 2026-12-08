/**
 * M3 phone entries in the token registry (docs/design/connector-mcp-qr §4.1, §5.1, §7; task brief B):
 * `createPhone()` makes a "Fishball Mobile" entry marked phone; page-made and hosted entries are
 * not phone entries; the marker survives a restart; a record stored before M3 (no `phone` field)
 * loads as a non-phone entry and still authenticates. Equivalence Partitioning over the three
 * creators, State Transition over restart and Off. Level: integration over the real registry and
 * DSH storage (world.mjs).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { FIXTURE, VALUE_PATTERN } from './constants.mjs'
import { PAIRING, PHONE_SETTINGS } from '../phone/constants.mjs'
import { worldFor } from './world.mjs'

const ID = Object.freeze({ ep: 'PHONE-TOK-EP-01', st: 'PHONE-TOK-ST-01' })
const MARK = PHONE_SETTINGS.entryKey

/** The marker as list(), get() and match() each show it. */
function assertMarked(world, made, phone) {
  assert.equal(world.registry.get(made.entryKey)?.[MARK], phone, 'get')
  assert.equal(world.registry.list().find((e) => e.entryKey === made.entryKey)?.[MARK], phone, 'list')
  const hit = world.registry.match(made.value)
  assert.equal(hit?.entryKey, made.entryKey, 'the value does not match its entry')
  assert.equal(hit[MARK], phone, 'match')
}
/** The table key of the entry's record (found by its entryKey field). */
const recordKeyOf = (table, entryKey) => {
  const found = [...table.entries()].find(([, r]) => r?.entryKey === entryKey)
  assert.ok(found, 'harness: no record for the entry')
  return found[0]
}

export function registerPhoneTokenCases(sdk) {
  const row = (id, part, title, fn) => caseTest(sdk, id, part, title, fn)
  row(ID.ep, 'createPhone', `createPhone() → {entryKey, label: ${PAIRING.label}, value}; the entry is phone, enabled, not hosted; the value matches it`, async (t) => {
    const world = await worldFor(t, sdk)
    assert.equal(typeof world.registry.createPhone, 'function', 'the registry has no createPhone()')
    const made = await world.registry.createPhone()
    assert.equal(typeof made.entryKey, 'string')
    assert.equal(made.label, PAIRING.label)
    assert.match(made.value, VALUE_PATTERN)
    const entry = world.registry.get(made.entryKey)
    assert.deepEqual([entry.label, entry.enabled, entry.hosted, entry[MARK]], [PAIRING.label, true, false, true])
    assertMarked(world, made, true)
  })
  row(ID.ep, 'other creators', 'create(label) and createHosted() entries are not phone entries', async (t) => {
    const world = await worldFor(t, sdk)
    assertMarked(world, await world.registry.create(FIXTURE.labelA), false)
    assertMarked(world, await world.registry.createHosted(), false)
  })
  row(ID.ep, 'one token = one QR', 'two createPhone() calls make two entries with different values', async (t) => {
    const world = await worldFor(t, sdk)
    const a = await world.registry.createPhone()
    const b = await world.registry.createPhone()
    assert.notEqual(a.entryKey, b.entryKey)
    assert.notEqual(a.value, b.value)
    assertMarked(world, a, true)
    assertMarked(world, b, true)
  })
  row(ID.st, 'restart', 'after a connector restart the phone entry is still a phone entry and its value still matches', async (t) => {
    const world = await worldFor(t, sdk)
    const made = await world.registry.createPhone()
    const page = await world.registry.create(FIXTURE.labelA)
    const next = await world.restart()
    assert.deepEqual(next.startResult, { ok: true })
    assertMarked(next, made, true)
    assertMarked(next, page, false)
  })
  row(ID.st, 'older record', 'a record stored without the phone field (before M3) loads as phone: false and still authenticates', async (t) => {
    const world = await worldFor(t, sdk)
    const made = await world.registry.createPhone()
    const next = await world.restart({
      stage: (table) => table.update(recordKeyOf(table, made.entryKey), (r) => {
        const { [MARK]: _dropped, ...older } = r
        return older
      }),
    })
    assert.deepEqual(next.startResult, { ok: true })
    assertMarked(next, made, false)
  })
  row(ID.st, 'Off', 'a phone entry switched off: still listed as phone, enabled false, its value matches nothing', async (t) => {
    const world = await worldFor(t, sdk)
    const made = await world.registry.createPhone()
    const result = await world.save(world.doc.tokens.map((i) => (i.key === made.entryKey ? { ...i, enabled: false } : i)))
    assert.deepEqual(result, { ok: true })
    const entry = world.registry.get(made.entryKey)
    assert.deepEqual([entry.enabled, entry[MARK]], [false, true])
    assert.equal(world.registry.match(made.value), undefined)
  })
}
