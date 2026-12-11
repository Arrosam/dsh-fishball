/**
 * M3 phone marker in the token registry (docs/design/connector-mcp-qr §5.1, §7; task brief B), after token-first
 * item 1 (R1.5): the registry no longer makes phone entries itself (createPhone is gone, see
 * ../phone/removal-cases.mjs); page-made and hosted entries are not phone entries. An entry becomes a phone entry only
 * through expose (item 2: expose-cases.mjs). Equivalence Partitioning over the two creators. Level: integration over
 * the real registry and DSH storage (world.mjs).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { FIXTURE } from './constants.mjs'
import { PHONE_SETTINGS } from '../phone/constants.mjs'
import { worldFor } from './world.mjs'

const ID = Object.freeze({ ep: 'PHONE-TOK-EP-01' })
const MARK = PHONE_SETTINGS.entryKey

/** The marker as list(), get() and match() each show it. */
export function assertMarked(world, made, phone) {
  assert.equal(world.registry.get(made.entryKey)?.[MARK], phone, 'get')
  assert.equal(world.registry.list().find((e) => e.entryKey === made.entryKey)?.[MARK], phone, 'list')
  const hit = world.registry.match(made.value)
  assert.equal(hit?.entryKey, made.entryKey, 'the value does not match its entry')
  assert.equal(hit[MARK], phone, 'match')
}

export function registerPhoneTokenCases(sdk) {
  caseTest(sdk, ID.ep, 'other creators', 'create(label) and createHosted() entries are not phone entries', async (t) => {
    const world = await worldFor(t, sdk)
    assertMarked(world, await world.registry.create(FIXTURE.labelA), false)
    assertMarked(world, await world.registry.createHosted(), false)
  })
}
