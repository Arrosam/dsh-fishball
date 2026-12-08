// R5: the taskboard binds to core through FISHBALL_HOST (fishball-shared). The fake core publishes FISHBALL_HOST.apiVersion
// by default, so a changed constant moves core and taskboard together; a core on any other version leaves the board inert.
import assert from 'node:assert/strict'
import { FISHBALL_HOST } from 'fishball-shared/instance-follower'
import { caseTest } from 'fishball-test-helpers/cases'
import { FAKE_CORE, TOOLS, WAIT } from './system/constants.mjs'
import { sharedWorld } from './system/world.mjs'

const VERSIONS = Object.freeze([
  ['v (the constant itself)', 'v', FISHBALL_HOST.apiVersion, true],
  ['v - 1', 'lower', FISHBALL_HOST.apiVersion - 1, false],
  ['v + 1', 'higher', FISHBALL_HOST.apiVersion + 1, false],
])
for (const [label, key, version, active] of VERSIONS) {
  const world = sharedWorld('tb-host-' + key, { env: { [FAKE_CORE.apiVersionEnv]: String(version) } })
  caseTest('TBB-BVA-' + key, 'binding', 'a core publishing apiVersion ' + label + ' makes the board ' + (active ? 'active (tools visible)' : 'inert (no tools)'), { timeout: WAIT.testMs }, async () => {
    const tb = await world()
    assert.deepEqual(await tb.call('visibleTools', { sessionId: tb.manager, names: TOOLS }), Object.fromEntries(TOOLS.map((n) => [n, active])))
  })
}
