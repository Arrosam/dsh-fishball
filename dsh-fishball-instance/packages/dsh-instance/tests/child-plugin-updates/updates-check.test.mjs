/**
 * Version checks of the Fishball child's plugins (createChildPlugins: list(), updates(), check()),
 * on the SDK's real plugin manager over a scratch child profile, with DSH's pnpm lookups answered by
 * a scripted registry (fake-pnpm.mjs). Black box: only the service's public answers and the pnpm
 * runs DSH made are observed.
 *
 * | Case | Technique | Input | Expected |
 * |---|---|---|---|
 * | CPU-EP-LIST | EP over source | registry on/off, file:, link:, git#sha, tarball, shipped, alias | source class, updatable only for own-name registry rows |
 * | CPU-EP-MANAGED | EP over ownership | placed set (vendor copy, packed exact pin, legacy ui), base, members, dsh-instance | managed rows for the set only; never in bundles; others nowhere |
 * | CPU-EP-ICON | EP over icon | ./icon.svg, none, absolute path | data: URL from DSH's meta, omitted, omitted |
 * | CPU-DT-RECOMMEND | decision table (bundle × incompatible × deprecated × prerelease × omitted) | 14 rows | update target / current / unsure / failed |
 * | CPU-EP-ELIGIBLE | EP | the source partitions above | only registry rows are looked up; instance-owned never |
 * | CPU-ST-CHECK | state transitions | idle → checking → checked; coalesced repeat; serial | checking true at once, one lookup per name, one at a time, checkedAt set |
 * | CPU-BVA-WINDOW | BVA on DSH's 20-version window | 20 vs 21 newer versions, none suitable | current vs unsure |
 * | CPU-EP-REFUSE | EP over refusal | no child profile; update job running; listBundles fails; network | not-ready; busy; no rows and checkedAt null; failed network |
 * | CPU-EP-SDK | EP over SDK | 0.2.1-rc.5 (no listVersions) | available false; check/update refused updates-unavailable |
 * | CPU-EP-REGISTRY | use case | pnpm's own registry unreachable | the fallback answers and is the registry the update uses |
 */
import assert from 'node:assert/strict'
import { caseTest } from '@dsh-instance/test-helpers/cases'
import { show } from '@dsh-instance/test-helpers/json'
import { APPLIES, CODE, FIX, OWN, SDKS, SOURCES, STATUS } from './constants.mjs'
import { pkg, published, sleep, updateWorld, waitFor } from './world.mjs'

const NEWER = (count, from = 1) => Array.from({ length: count }, (_, i) => '1.0.' + (from + i))
const each = (versions, facts = {}) => Object.fromEntries(versions.map((v) => [v, facts]))

/** CPU-DT-RECOMMEND rows: [name, registry versions, expected check]. DSH lists only versions newer than 1.0.0. */
const RECOMMEND = Object.freeze([
  ['fbtest-r-highest', { '1.1.0': {}, '1.2.0': {} }, { status: STATUS.update, target: '1.2.0' }],
  ['fbtest-r-deprecated', { '1.1.0': {}, '1.2.0': { deprecated: 'fbtest: do not use' } }, { status: STATUS.update, target: '1.1.0' }],
  ['fbtest-r-incompatible', { '1.1.0': {}, '1.2.0': { engines: FIX.incompatible } }, { status: STATUS.update, target: '1.1.0' }],
  ['fbtest-r-prerelease', { '1.1.0': {}, '1.2.0-beta.1': {} }, { status: STATUS.update, target: '1.1.0' }],
  ['fbtest-r-not-bundle', { '1.1.0': {}, '1.2.0': { bundle: false } }, { status: STATUS.update, target: '1.1.0' }],
  ['fbtest-r-only-prerelease', { '1.1.0-rc.1': {} }, { status: STATUS.current }],
  ['fbtest-r-none-newer', { '0.9.0': {}, '1.0.0': {} }, { status: STATUS.current }],
  ['fbtest-r-none-suitable', { '1.1.0': { deprecated: 'x' }, '1.2.0': { engines: FIX.incompatible }, '1.3.0': { bundle: false } }, { status: STATUS.current }],
  // BVA on DSH's window of 20 newer versions: 20 unsuitable → nothing omitted → current; 21 → one omitted → unsure.
  ['fbtest-r-window-20', each(NEWER(20), { deprecated: 'x' }), { status: STATUS.current }],
  ['fbtest-r-window-21', { ...each(NEWER(20, 2), { deprecated: 'x' }), '1.0.1': {} }, { status: STATUS.unsure }],
  ['fbtest-r-window-21-top-ok', { ...each(NEWER(20, 1)), '1.0.21': {} }, { status: STATUS.update, target: '1.0.21' }],
  ['fbtest-r-equal', { '1.0.0': {} }, { status: STATUS.current }],
])
const MISSING = 'fbtest-r-missing'
const REGISTRY = Object.freeze(Object.fromEntries(RECOMMEND.map(([name, versions]) => [name, published(versions)])))

/** The source partitions of the child (CPU-EP-LIST, CPU-EP-ELIGIBLE). */
function sourcePackages(home = '/fbtest-nowhere') {
  return {
    'fbtest-s-registry': pkg('^1.0.0'),
    'fbtest-s-registry-off': pkg('1.0.0', { enabled: false }),
    'fbtest-s-file': pkg('file:' + home + '/fbtest-local'),
    'fbtest-s-link': pkg('link:' + home + '/fbtest-link'),
    'fbtest-s-git': pkg('github:fbtest/fbtest-s-git#' + FIX.sha),
    'fbtest-s-tarball': pkg('https://fbtest.invalid/fbtest-s-tarball-1.0.0.tgz'),
    'fbtest-s-alias': pkg('npm:fbtest-other@1.0.0'),
    [FIX.shipped]: pkg(undefined, { version: null }),
  }
}
const EXPECTED_SOURCE = Object.freeze({
  'fbtest-s-registry': 'registry', 'fbtest-s-registry-off': 'registry', 'fbtest-s-file': 'local', 'fbtest-s-link': 'link',
  'fbtest-s-git': 'git', 'fbtest-s-tarball': 'tarball', [FIX.shipped]: 'shipped',
})
const ELIGIBLE = Object.freeze(['fbtest-s-registry', 'fbtest-s-registry-off'])

/** Fishball's own placed bundles in their placement forms, and names that are never shown. */
const OWNED = Object.freeze({
  'fishball-core': pkg(OWN.vendor('fishball-core')),
  'fishball-amenities': pkg('1.0.0'), // the packed distribution's exact registry pin: still instance-owned
  'fishball-ui': pkg(OWN.vendor('fishball-ui')),
  'fishball-shared': pkg('1.0.0', { enabled: false }),
  'fishball-board': pkg('1.0.0', { enabled: false }),
  'dsh-instance': pkg('1.0.0'),
  '@deepseek-ai/dsh-base': pkg(undefined, { version: null }),
})

const names = (rows) => (rows ?? []).map((row) => row.name).sort()

for (const sdk of SDKS.inventory) {
  caseTest(sdk, 'CPU-EP-LIST', 'sources', 'every child bundle gets its source class; updatable only for an own-name registry dependency; no spec or path leaks', async (t) => {
    const w = await updateWorld(t, sdk, { packages: sourcePackages() })
    const list = await w.plugins.list()
    assert.equal(list.ok, true, show(list))
    const byName = Object.fromEntries(list.bundles.map((b) => [b.name, b]))
    for (const [name, source] of Object.entries(EXPECTED_SOURCE)) {
      assert.ok(byName[name], 'missing ' + name + ' in ' + show(names(list.bundles)))
      assert.equal(byName[name].source, source, show(byName[name]))
    }
    for (const bundle of list.bundles) {
      assert.ok(SOURCES.includes(bundle.source), 'source outside the contract: ' + show(bundle))
      // 0.2.1-rc.5's listBundles carries neither update nor updatable: nothing is updatable there.
      assert.equal(bundle.updatable, ELIGIBLE.includes(bundle.name) && sdk !== SDKS.noUpdates, show(bundle))
      assert.doesNotMatch(String(bundle.source), /[:/@#]/, 'a raw spec or path in source: ' + show(bundle))
    }
    assert.equal(byName['fbtest-s-registry-off'].enabled, false)
  })

  caseTest(sdk, 'CPU-EP-MANAGED', 'ownership', 'the placed set appears only as read-only managed rows; base, members and dsh-instance appear nowhere', async (t) => {
    const w = await updateWorld(t, sdk, { packages: { ...OWNED, 'fbtest-s-registry': pkg('1.0.0') } })
    const list = await w.plugins.list()
    assert.equal(list.ok, true, show(list))
    assert.deepEqual(names(list.managed), [...OWN.managed].sort(), show(list.managed))
    for (const row of list.managed) {
      assert.equal(row.version, FIX.old, show(row))
      assert.ok(SOURCES.includes(row.source), show(row))
      for (const key of Object.keys(row)) assert.ok(['name', 'version', 'description', 'icon', 'source'].includes(key), 'unexpected managed field ' + key)
    }
    assert.deepEqual(names(list.bundles), ['fbtest-s-registry'], show(list.bundles))
    for (const hidden of OWN.hidden) assert.ok(![...list.bundles, ...list.managed].some((row) => row.name === hidden), hidden + ' is shown')
  })

  caseTest(sdk, 'CPU-EP-ICON', 'three partitions', "a bundle's own icon is DSH's data: URL; no icon or an invalid icon omits the field", async (t) => {
    const w = await updateWorld(t, sdk, { packages: {
      'fbtest-i-own': pkg('1.0.0', { icon: true }),
      'fbtest-i-none': pkg('1.0.0'),
      'fbtest-i-bad': pkg('1.0.0', { icon: '/etc/fbtest-absolute.svg' }),
      'fishball-core': pkg(OWN.vendor('fishball-core'), { icon: true }),
    } })
    const list = await w.plugins.list()
    const byName = Object.fromEntries(list.bundles.map((b) => [b.name, b]))
    assert.equal(byName['fbtest-i-own'].icon, 'data:' + FIX.iconType + ';base64,' + Buffer.from(FIX.icon).toString('base64'))
    assert.equal('icon' in byName['fbtest-i-none'], false, show(byName['fbtest-i-none']))
    assert.equal('icon' in byName['fbtest-i-bad'], false, show(byName['fbtest-i-bad']))
    assert.equal(list.managed.find((row) => row.name === 'fishball-core')?.icon, byName['fbtest-i-own'].icon)
  })
}

caseTest(SDKS.noUpdates, 'CPU-EP-SDK', 'no listVersions', 'an SDK without listVersions/updateBundle: updates unavailable, check and update refused, no lookup', async (t) => {
  const w = await updateWorld(t, SDKS.noUpdates, { packages: { 'fbtest-s-registry': pkg('1.0.0') }, registry: { 'fbtest-s-registry': published({ '1.1.0': {} }) } })
  const answer = await w.updates()
  assert.equal(answer.ok, true, show(answer))
  assert.equal(answer.available, false, show(answer))
  assert.deepEqual(await w.plugins.check(), { ok: false, code: CODE.unavailable })
  assert.deepEqual(await w.plugins.update({ names: ['fbtest-s-registry'] }), { ok: false, code: CODE.unavailable })
  assert.deepEqual(w.listings('fbtest-s-registry'), [])
})

for (const sdk of SDKS.updates) {
  caseTest(sdk, 'CPU-ST-CHECK', 'initial', 'before any check: available, idle, checkedAt null, no rows, no job, nothing staged, no recovery; applies follows the switch', async (t) => {
    const w = await updateWorld(t, sdk, { packages: { 'fbtest-s-registry': pkg('1.0.0') } })
    assert.deepEqual(await w.updates(), { ok: true, available: true, checking: false, checkedAt: null, applies: APPLIES.nextStart, rows: {}, job: null, staged: [], recovery: null })
    w.flags.enabled = true
    assert.equal((await w.updates()).applies, APPLIES.restart)
    assert.equal(w.plugins.busy(), false)
  })

  caseTest(sdk, 'CPU-DT-RECOMMEND', 'all rows', "each row follows DSH's updateCandidate; a refused lookup is failed, never current", async (t) => {
    const packages = Object.fromEntries([...RECOMMEND.map(([name]) => name), MISSING].map((name) => [name, pkg('1.0.0')]))
    const w = await updateWorld(t, sdk, { packages, registry: REGISTRY })
    const { after } = await w.checked()
    for (const [name, , expected] of RECOMMEND) {
      assert.deepEqual(after.rows[name], { ...expected, installed: FIX.old }, name + ': ' + show(after.rows[name]))
    }
    assert.equal(after.rows[MISSING]?.status, STATUS.failed, show(after.rows[MISSING]))
    assert.equal(after.rows[MISSING].problem, 'not-found', show(after.rows[MISSING]))
    assert.equal(typeof after.checkedAt, 'number')
    assert.equal(after.checking, false)
  })

  caseTest(sdk, 'CPU-EP-REFUSE', 'network', 'every registry unreachable: failed with problem network, and no Update can start from it', async (t) => {
    const name = 'fbtest-s-registry'
    const w = await updateWorld(t, sdk, { packages: { [name]: pkg('1.0.0') }, registry: { [name]: published({ '1.1.0': {} }) }, state: { down: { all: ['own', FIX.mirror] } } })
    const { after } = await w.checked()
    assert.deepEqual(after.rows[name], { status: STATUS.failed, problem: 'network' }, show(after.rows))
    assert.deepEqual(await w.plugins.update({ names: [name] }), { ok: false, code: CODE.stale })
    assert.deepEqual(w.adds(), [])
  })

  caseTest(sdk, 'CPU-EP-ELIGIBLE', 'sources', 'only own-name registry rows (switched on or off) are looked up; local, link, Git, tarball, shipped, alias and instance-owned never', async (t) => {
    const all = { ...sourcePackages(), ...OWNED }
    const registry = Object.fromEntries(Object.keys(all).map((name) => [name, published({ '1.1.0': {} })]))
    const w = await updateWorld(t, sdk, { packages: all, registry })
    const { after } = await w.checked()
    assert.deepEqual(Object.keys(after.rows).sort(), [...ELIGIBLE].sort(), show(after.rows))
    for (const name of Object.keys(all)) assert.equal(w.listings(name).length, ELIGIBLE.includes(name) ? 1 : 0, name)
    for (const name of ELIGIBLE) assert.deepEqual(after.rows[name], { status: STATUS.update, installed: FIX.old, target: '1.1.0' })
  })

  caseTest(sdk, 'CPU-ST-CHECK', 'transitions', 'check answers at once with checking; a repeat coalesces; lookups run one at a time; then checkedAt and idle', async (t) => {
    const [a, b] = ['fbtest-c-a', 'fbtest-c-b']
    const w = await updateWorld(t, sdk, { packages: { [a]: pkg('1.0.0'), [b]: pkg('1.0.0') }, registry: { [a]: published({ '1.1.0': {} }), [b]: published({ '1.2.0': {} }) } })
    const releaseA = w.hold('list:' + a)
    const releaseB = w.hold('list:' + b)
    t.after(() => { releaseA(); releaseB() })
    const started = await w.plugins.check()
    assert.equal(started.ok, true, show(started))
    assert.equal(started.checking, true, show(started))
    assert.equal(w.plugins.busy(), true)
    await waitFor(() => w.listings(a).length + w.listings(b).length > 0)
    const again = await w.plugins.check()
    assert.equal(again.ok, true, 'a repeated check while checking must coalesce, not refuse: ' + show(again))
    await sleep(FIX.serialGraceMs)
    assert.equal(w.listings(a).length + w.listings(b).length, 1, 'a second lookup started while the first was held: ' + show(w.runs()))
    assert.equal((await w.updates()).checking, true)
    releaseA(); releaseB()
    await waitFor(async () => (await w.updates()).checking === false)
    const after = await w.updates()
    assert.equal(w.listings(a).length, 1, 'coalesced checks looked up ' + a + ' again')
    assert.equal(w.listings(b).length, 1, 'coalesced checks looked up ' + b + ' again')
    assert.deepEqual(after.rows, { [a]: { status: STATUS.update, installed: FIX.old, target: '1.1.0' }, [b]: { status: STATUS.update, installed: FIX.old, target: '1.2.0' } })
    assert.equal(typeof after.checkedAt, 'number')
    assert.equal(w.plugins.busy(), false)
  })

  caseTest(sdk, 'CPU-ST-CHECK', 'no eligible rows', 'a check with nothing eligible finishes with no rows, a checkedAt and no lookup', async (t) => {
    const w = await updateWorld(t, sdk, { packages: { 'fbtest-s-file': pkg('file:/fbtest-nowhere/x') } })
    const { started, after } = await w.checked()
    assert.equal(started.ok, true, show(started))
    assert.deepEqual(after.rows, {})
    assert.equal(typeof after.checkedAt, 'number')
    assert.deepEqual(w.runs().filter((argv) => argv.includes('view')), [])
  })

  caseTest(sdk, 'CPU-EP-REFUSE', 'not-ready', 'no child profile: check is refused not-ready and nothing is created', async (t) => {
    const w = await updateWorld(t, sdk, { profile: false })
    assert.deepEqual(await w.plugins.check(), { ok: false, code: CODE.notReady })
    const { existsSync } = await import('node:fs')
    assert.equal(existsSync(w.profile), false, 'a check created the child profile')
  })

  caseTest(sdk, 'CPU-EP-REFUSE', 'busy', 'while an update job runs: check is refused busy', async (t) => {
    const name = 'fbtest-c-a'
    const w = await updateWorld(t, sdk, { packages: { [name]: pkg('1.0.0') }, registry: { [name]: published({ '1.1.0': {} }) } })
    await w.checked()
    const release = w.hold('add:' + name)
    t.after(release)
    const started = await w.plugins.update({ names: [name] })
    assert.equal(started.ok, true, show(started))
    assert.deepEqual(await w.plugins.check(), { ok: false, code: CODE.busy })
    release()
    await waitFor(async () => (await w.updates()).job?.running === false)
  })

  caseTest(sdk, 'CPU-EP-REGISTRY', 'fallback', "pnpm's own registry is unreachable: the configured fallback answers, and the update installs from it", async (t) => {
    const name = 'fbtest-c-a'
    const w = await updateWorld(t, sdk, {
      packages: { [name]: pkg('1.0.0') }, registry: { [name]: published({ '1.1.0': {} }) },
      registries: { registry: null, fallbackRegistries: [FIX.mirror] }, state: { down: { listing: ['own'] } },
    })
    const { after } = await w.checked()
    assert.deepEqual(after.rows[name], { status: STATUS.update, installed: FIX.old, target: '1.1.0' }, show(after.rows))
    const { after: done } = await w.updated([name])
    assert.equal(done.job.items[0].state, 'staged', show(done.job))
    assert.deepEqual(w.adds().map(([, flag]) => flag), ['--registry=' + FIX.mirror], show(w.adds()))
  })
  caseTest(sdk, 'CPU-EP-REFUSE', 'inventory unreadable', "DSH's listBundles fails during a check: no crash, no rows held, checkedAt null, not checking", async (t) => {
    const name = 'fbtest-c-a'
    const w = await updateWorld(t, sdk, { packages: { [name]: pkg('1.0.0') }, registry: { [name]: published({ '1.1.0': {} }) } })
    const undo = w.corrupt()
    const started = await w.plugins.check()
    if (started.ok !== false) await waitFor(async () => (await w.updates()).checking === false)
    const after = await w.updates()
    assert.equal(after.ok, true, show(after))
    assert.deepEqual(after.rows, {}, show(after.rows))
    assert.equal(after.checkedAt, null)
    assert.equal(after.checking, false)
    assert.equal(w.plugins.busy(), false)
    undo()
    const { after: again } = await w.checked()
    assert.equal(again.rows[name]?.status, STATUS.update, 'a later check did not work: ' + show(again))
  })
}
