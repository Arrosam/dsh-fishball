/**
 * Display name in the token registry (the owner's bug report, 2026-12-09; K1 index.d.ts TokenEntry.displayName,
 * TokenSettingsItem.displayName): the settings item's optional `displayName` names the agent's sidebar button only.
 * TokenEntry.displayName is the trimmed value, null when absent or blank; saving it never changes the entry's label,
 * enabled state or generation, and the value keeps matching (display only, never a revocation).
 * Techniques: Equivalence Partitioning and Boundary Value Analysis over the saved value (absent, empty, whitespace
 * only, a name, a padded name, one character), and a State Transition walk (none → a name → another → blank →
 * absent). Level: integration over the real registry and DSH storage (world.mjs).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { FIXTURE } from './constants.mjs'
import { worldFor } from './world.mjs'

const ID = Object.freeze({ ep: 'DISPLAY-NAME-EP-01', st: 'DISPLAY-NAME-ST-01' })
/** Fixture names (not product values). */
const NAME = Object.freeze({ name: 'Scout', other: 'Pilot', one: 'S' })
const ABSENT = Symbol('absent')

/** The item of `key` in `list` with displayName `value` (ABSENT: the field removed). */
const withName = (list, key, value) => list.map((i) => {
  if (i.key !== key) return i
  const { displayName: _old, ...rest } = i
  return value === ABSENT ? rest : { ...rest, displayName: value }
})

/** Saves displayName `value` on `made`'s item; asserts every registry view says `expected` and nothing else moved. */
async function saveAndExpect(world, made, value, expected) {
  const before = world.registry.get(made.entryKey)
  assert.deepEqual(await world.save(withName(world.doc.tokens, made.entryKey, value)), { ok: true })
  const entry = world.registry.get(made.entryKey)
  assert.equal(entry.displayName, expected, 'get')
  assert.equal(world.registry.list().find((e) => e.entryKey === made.entryKey)?.displayName, expected, 'list')
  const hit = world.registry.match(made.value)
  assert.equal(hit?.entryKey, made.entryKey, 'the value no longer matches its entry')
  assert.equal(hit.displayName, expected, 'match')
  assert.deepEqual([entry.label, entry.enabled, entry.generation], [before.label, before.enabled, before.generation], 'a Display name changed the label, enabled state or generation')
}

export function registerDisplayNameTokenCases(sdk) {
  const row = (id, part, title, fn) => caseTest(sdk, id, part, title, fn)
  row(ID.ep, 'new entry', 'a new entry (no displayName in its item) has displayName null', async (t) => {
    const world = await worldFor(t, sdk)
    const made = await world.registry.create(FIXTURE.labelA)
    assert.equal(Object.hasOwn(world.doc.tokens.find((i) => i.key === made.entryKey), 'displayName'), false, 'the new item was given a displayName')
    assert.equal(world.registry.get(made.entryKey).displayName, null)
  })
  for (const [label, value, expected] of [
    ['absent', ABSENT, null],
    ['empty', '', null],
    ['whitespace only', ' \t ', null],
    ['a name', NAME.name, NAME.name],
    ['one character (shortest)', NAME.one, NAME.one],
    ['padded with spaces', '  ' + NAME.name + '  ', NAME.name],
    ['padded with a tab and a newline', '\t' + NAME.name + '\n', NAME.name],
    ['inner spaces kept', NAME.name + '  ' + NAME.other, NAME.name + '  ' + NAME.other],
    ['equal to the label', FIXTURE.labelA, FIXTURE.labelA],
  ]) {
    row(ID.ep, label, `displayName ${value === ABSENT ? 'absent' : JSON.stringify(value)} → TokenEntry.displayName ${JSON.stringify(expected)} in get, list and match; label, enabled and generation unchanged`, async (t) => {
      const world = await worldFor(t, sdk)
      const made = await world.registry.create(FIXTURE.labelA)
      await saveAndExpect(world, made, value, expected)
    })
  }
  row(ID.st, 'none → name → other → blank → absent', 'none → a name → another → blank → absent: each save sets TokenEntry.displayName (null for blank and absent), the label never moves, another entry keeps its own', async (t) => {
    const world = await worldFor(t, sdk)
    const made = await world.registry.create(FIXTURE.labelA)
    const other = await world.registry.create(FIXTURE.labelB)
    for (const [value, expected] of [[NAME.name, NAME.name], [NAME.other, NAME.other], ['   ', null], [ABSENT, null]]) {
      await saveAndExpect(world, made, value, expected)
      assert.deepEqual([world.registry.get(other.entryKey).label, world.registry.get(other.entryKey).displayName], [FIXTURE.labelB, null], 'another entry changed')
    }
  })
  row(ID.st, 'restart', 'a saved displayName survives a connector restart (it is the settings document\'s)', async (t) => {
    const world = await worldFor(t, sdk)
    const made = await world.registry.create(FIXTURE.labelA)
    await saveAndExpect(world, made, NAME.name, NAME.name)
    const next = await world.restart()
    assert.deepEqual(next.startResult, { ok: true })
    assert.deepEqual([next.registry.get(made.entryKey).displayName, next.registry.get(made.entryKey).label], [NAME.name, FIXTURE.labelA])
  })
}
