/**
 * The Fishball set's member libraries are protected like the bundles the instance owns (README
 * "Plugins for Fishball": the child's base bundles, the Fishball set, its member libraries
 * fishball-consultant, fishball-heartbeat, fishball-shared, fishball-taskboard and
 * dsh-instance are never listed or uninstalled). Before, the Fishball tab listed the members and its
 * Uninstall ran pnpm remove on them, which left the child unable to start.
 * On the SDK's real plugin manager over a scratch child profile, with a recording pnpm stand-in.
 *
 * Decision table, name class × operation (uninstall, use, switch on, switch off):
 *   member | earlier protected → {ok:false, code:'protected'}, no pnpm run, package.json unchanged, no restart;
 *   near miss of a member (one character longer or shorter, scoped, bare prefix), not installed
 *     → the ordinary unknown-name refusals (unknown-bundle; use: not-official), never 'protected';
 *   third-party bundle → allowed as before (uninstall runs pnpm remove first, then leaves the list).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { missingSibling, siblingPackage } from '@dsh-instance/test-helpers/siblings'
import { gate, turn } from '@dsh-instance/test-helpers/wait'
import { MANIFEST } from '../placement/constants.mjs'
import { EARLIER_PROTECTED, MEMBERS, PROTECTED } from '../support/constants.mjs'
import { MEMBER_CASE, PACKAGE_STATE, TOGGLE } from './constants.mjs'
import { load, pluginWorld, scopeOf } from './worlds.mjs'

const STATES = Object.values(PACKAGE_STATE)
const sorted = (names) => [...new Set(names)].sort()
const show = (value) => JSON.stringify(value)
/**
 * Earlier-protected bundles a child really holds as packages: the set it places (fishball-core) and
 * the withdrawn fishball-amenities, which a child an earlier instance set up holds until its next start.
 */
const PLACED_SET = Object.freeze(['fishball-amenities', 'fishball-core'])

/** A child holding every member (in each state in turn), the placed set, the toggle fixture and a third-party bundle. */
const MIXED = Object.freeze({
  ...Object.fromEntries(MEMBERS.map((name, index) => [name, STATES[index % STATES.length]])),
  ...Object.fromEntries(PLACED_SET.map((name) => [name, PACKAGE_STATE.declaredOn])),
  [TOGGLE.name]: PACKAGE_STATE.declaredOn,
  [MEMBER_CASE.thirdParty]: PACKAGE_STATE.declaredOn,
})

const OPERATIONS = Object.freeze([
  Object.freeze({ op: 'uninstall', run: (plugins, name) => plugins.uninstall(name), unknown: TOGGLE.unknown }),
  Object.freeze({ op: 'use', run: (plugins, name) => plugins.use(name), unknown: MEMBER_CASE.notOfficial }),
  Object.freeze({ op: 'switch on', run: (plugins, name) => plugins.setEnabled(name, true), unknown: TOGGLE.unknown }),
  Object.freeze({ op: 'switch off', run: (plugins, name) => plugins.setEnabled(name, false), unknown: TOGGLE.unknown }),
])

/** The name classes of the decision table that are refused, with the code each operation answers. */
const REFUSED_CLASSES = Object.freeze([
  Object.freeze({ part: 'members', names: MEMBERS, code: () => TOGGLE.protected }),
  Object.freeze({ part: 'earlier protected', names: EARLIER_PROTECTED, code: () => TOGGLE.protected }),
  Object.freeze({ part: 'near misses', names: MEMBER_CASE.nearMisses, code: ({ unknown }) => unknown }),
])

/** The first two words of each recorded pnpm run: the command and the package it names. */
const pnpmRuns = (w) => w.pnpm().map((line) => line.split(' ').slice(0, 2))

/** A refused operation leaves no trace: same package.json, no pnpm run, no restart, not busy. */
function assertUntouched(w, before, restarts = 0) {
  assert.equal(w.text(), before, 'the child package.json changed')
  assert.deepEqual(w.pnpm(), [], 'pnpm ran')
  assert.equal(w.restarts(), restarts, 'a restart was queued')
  assert.equal(w.plugins.busy(), false, 'a refused operation left the busy state set')
}

eachSdk((sdk) => {
  caseTest(sdk, 'CP-EP-PROTECT', 'protected set', 'CHILD_OWN_BUNDLES and the list\'s protected names are the earlier set plus exactly the five members', async (t) => {
    const { CHILD_OWN_BUNDLES } = await load(sdk, 'constants')
    assert.deepEqual(sorted(CHILD_OWN_BUNDLES), sorted(PROTECTED), show(CHILD_OWN_BUNDLES))
    const list = await (await pluginWorld(t, sdk)).plugins.list()
    assert.equal(list.ok, true, show(list))
    assert.deepEqual(sorted(list.protected), sorted(PROTECTED), show(list.protected))
  })

  caseTest(sdk, 'CP-EP-PROTECT', 'set members', 'every library a set bundle of this checkout bundles at its own version is protected', async () => {
    const { CHILD_OWN_BUNDLES } = await load(sdk, 'constants')
    const pinned = MEMBER_CASE.setSources.flatMap((folder) => {
      const dir = siblingPackage('fishball', folder)
      assert.ok(dir, 'the set bundle ' + folder + ' is absent from the checkout')
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8'))
      return (manifest.bundleDependencies ?? []).filter((name) => manifest.dependencies?.[name] === manifest.version)
    })
    assert.ok(pinned.length > 0, 'no set bundle bundles a library at its own version')
    assert.deepEqual(pinned.filter((name) => !CHILD_OWN_BUNDLES.includes(name)), [], 'unprotected set members: ' + show(pinned))
  }, { skip: missingSibling('fishball') })

  // R2: one row per state the manager can report; a non-protected control in the same state shows the state is listed.
  for (const [part, state] of Object.entries(PACKAGE_STATE)) {
    caseTest(sdk, 'CP-DT-PROTECT-LIST', part, 'members and the placed set are never listed; a third-party bundle and a near miss in the same state are', async (t) => {
      const controls = [MEMBER_CASE.thirdParty, MEMBER_CASE.nearMisses[0]]
      const packages = Object.fromEntries([...MEMBERS, ...PLACED_SET, ...controls].map((name) => [name, state]))
      const w = await pluginWorld(t, sdk, { packages })
      const list = await w.plugins.list()
      assert.equal(list.ok, true, show([list, w.warnings]))
      assert.deepEqual(sorted(list.bundles.map((bundle) => bundle.name)), sorted(controls), show(list.bundles))
      for (const bundle of list.bundles) assert.equal(bundle.enabled, state.enabled, show(bundle))
    })
  }

  // R3 / R1: refused name classes × every operation, the instance switched on.
  for (const { part, names, code } of REFUSED_CLASSES) {
    caseTest(sdk, 'CP-DT-PROTECT', part, 'every operation is refused without a pnpm run, a write or a restart, and leaves the tab idle', async (t) => {
      const w = await pluginWorld(t, sdk, { enabled: true, packages: MIXED })
      const before = w.text()
      for (const name of names) for (const operation of OPERATIONS) {
        const answer = await operation.run(w.plugins, name)
        assert.deepEqual(answer, { ok: false, code: code(operation) }, show([name, operation.op, w.warnings]))
        assert.equal(w.plugins.busy(), false, show([name, operation.op]))
      }
      assertUntouched(w, before)
    })
  }

  // R4: a third-party bundle is switched and uninstalled as before.
  for (const [part, enabled, applied, restarts] of [['instance off', false, TOGGLE.nextStart, 0], ['instance on', true, TOGGLE.restarting, 1]]) {
    caseTest(sdk, 'CP-DT-PROTECT', 'third party, ' + part, 'uninstall runs pnpm remove for it alone, then drops it from the bundle list', async (t) => {
      const w = await pluginWorld(t, sdk, { enabled, packages: MIXED })
      const others = w.bundles().filter((name) => name !== MEMBER_CASE.thirdParty)
      assert.deepEqual(await w.plugins.uninstall(MEMBER_CASE.thirdParty), { ok: true, name: MEMBER_CASE.thirdParty, applied }, show(w.warnings))
      assert.deepEqual(pnpmRuns(w), [[MEMBER_CASE.remove, MEMBER_CASE.thirdParty]])
      assert.deepEqual(w.bundles(), others)
      assert.equal(w.restarts(), restarts)
    })
  }

  caseTest(sdk, 'CP-ST-PROTECT', 'idle, busy, idle', 'a refused member operation never sets or clears the busy state; allowed operations before and after still work', async (t) => {
    const held = gate()
    const w = await pluginWorld(t, sdk, { enabled: true, restart: () => held.promise, packages: MIXED })
    scopeOf(t).defer(() => held.open())
    const [member] = MEMBERS
    const protectedAnswer = { ok: false, code: TOGGLE.protected }

    // idle → refused → idle
    const before = w.text()
    assert.deepEqual(await w.plugins.uninstall(member), protectedAnswer)
    assertUntouched(w, before)

    // idle → allowed switch → busy until its restart settles
    assert.deepEqual(await w.plugins.setEnabled(TOGGLE.name, false), { ok: true, name: TOGGLE.name, enabled: false, applied: TOGGLE.restarting }, show(w.warnings))
    assert.equal(w.plugins.busy(), true)
    held.open()
    await turn() // only the restart promise's settlement handlers remain, no clocks or I/O
    assert.equal(w.plugins.busy(), false)

    // idle → refused (each operation) → idle, nothing written or restarted
    const switched = w.text()
    for (const operation of OPERATIONS) assert.deepEqual(await operation.run(w.plugins, member), protectedAnswer, operation.op)
    assertUntouched(w, switched, 1)

    // idle → allowed uninstall of the third-party bundle: pnpm remove for it alone, then off the list
    assert.deepEqual(await w.plugins.uninstall(MEMBER_CASE.thirdParty), { ok: true, name: MEMBER_CASE.thirdParty, applied: TOGGLE.restarting }, show(w.warnings))
    assert.deepEqual(pnpmRuns(w), [[MEMBER_CASE.remove, MEMBER_CASE.thirdParty]])
    assert.equal(w.bundles().includes(MEMBER_CASE.thirdParty), false)
    assert.equal(w.restarts(), 2)
    await turn()
    assert.equal(w.plugins.busy(), false)
  })
})
