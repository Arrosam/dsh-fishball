/**
 * Updates of the Fishball child's registry plugins (createChildPlugins: update(), updates(),
 * started(), and the restart-pending refusal of install/use/setEnabled/uninstall), on the SDK's real
 * plugin manager over a scratch child profile with a scripted registry and pnpm (fake-pnpm.mjs).
 *
 * | Case | Technique | Input | Expected |
 * |---|---|---|---|
 * | CPU-DT-VALIDATE | decision table over the held check | no check; current; failed; unknown name; one of two stale | stale-check, nothing written |
 * | CPU-ST-UPDATE | state transition | checked → update → staged | job running → staged; child at target; registry of the check; no restart |
 * | CPU-ST-BATCH | state transition, order | three names, given order | sequential in that order; progress items; all staged |
 * | CPU-DT-FAIL | decision table over the failing item | clean failure; failure after writing; wrong version; other dependency changed | item 2 failed + recovery verified + restored; item 1 staged; item 3 not-attempted |
 * | CPU-ST-RECOVERY | state transition | failure after writing and repair fails | recovery required; further updates refused recovery-required |
 * | CPU-EP-LOCK | EP | no pnpm-lock.yaml | failed no-lockfile, no pnpm add, files unchanged |
 * | CPU-ST-STALE | state transition | installed version or source changed after the check | stale-check |
 * | CPU-DT-PENDING | decision table staged × instance on | 4 ops × (staged on, staged off, none on) | restart-pending before any write / proceeds |
 * | CPU-ST-STARTED | state transition | staged → started() | staged cleared, operations allowed again |
 * | CPU-EP-BUSY | EP | job running; check running | busy() true; update and mutations refused busy |
 * | CPU-DT-FAIL precheck / build | EP | DSH refuses before pnpm; build scripts blocked | no rollback claim, no recovery; code build-blocked |
 * | CPU-ST-RECOVERY blocks | state transition | recovery required → owner repair → check | mutations recovery-required; recovery cleared; mutations allowed |
 * | CPU-ST-STALE mutation | state transition | checked → successful / refused switch | held checks dropped / kept |
 * | CPU-ST-STARTED mark | state transition | staged A → beginStart → staged B → started(mark) → started() | [B] → [] |
 */
import assert from 'node:assert/strict'
import { caseTest } from '@dsh-instance/test-helpers/cases'
import { show } from '@dsh-instance/test-helpers/json'
import { APPLIED, CODE, FIX, ITEM, PHASES, RECOVERY, SDKS, STATUS } from './constants.mjs'
import { itemStates, pkg, published, updateWorld, waitFor } from './world.mjs'

const [A, B, C] = ['fbtest-u-a', 'fbtest-u-b', 'fbtest-u-c']
const TARGET = Object.freeze({ [A]: '1.1.0', [B]: '1.2.0', [C]: '1.3.0' })
const THREE = Object.freeze({ [A]: pkg('1.0.0'), [B]: pkg('^1.0.0'), [C]: pkg('1.0.0', { enabled: false }) })
const REGISTRY = Object.freeze(Object.fromEntries(Object.entries(TARGET).map(([name, v]) => [name, published({ [v]: {} })])))
const OTHER = 'fbtest-u-other'

async function checkedWorld(t, sdk, options = {}) {
  const w = await updateWorld(t, sdk, { packages: THREE, registry: REGISTRY, ...options })
  const { after } = await w.checked()
  for (const name of Object.keys(TARGET)) assert.equal(after.rows[name]?.status, STATUS.update, name + ': ' + show(after.rows))
  return w
}

/** The four mutations that would restart an enabled child. */
const MUTATIONS = Object.freeze([
  Object.freeze({ op: 'install', run: (p) => p.install({ spec: FIX.newSpec, requestId: FIX.requestId }) }),
  Object.freeze({ op: 'use', run: (p) => p.use(FIX.shipped) }),
  Object.freeze({ op: 'setEnabled', run: (p) => p.setEnabled(C, true) }),
  Object.freeze({ op: 'uninstall', run: (p) => p.uninstall(B) }),
])

/** CPU-DT-FAIL rows: how item B fails. */
const FAILURES = Object.freeze([
  ['clean failure', { addMode: { [B]: 'clean' } }],
  ['failure after writing', { addMode: { [B]: 'dirty' } }],
  ['wrong version resolved', { addMode: { [B]: 'wrong' }, wrongVersion: '1.1.9' }],
  ['another dependency changed', { addMode: { [B]: 'other' }, other: OTHER, otherVersion: '2.0.0' }],
])

for (const sdk of SDKS.updates) {
  caseTest(sdk, 'CPU-DT-VALIDATE', 'no check', 'update without a held check is refused stale-check, nothing written', async (t) => {
    const w = await updateWorld(t, sdk, { packages: THREE, registry: REGISTRY })
    const before = w.childText()
    assert.deepEqual(await w.plugins.update({ names: [A] }), { ok: false, code: CODE.stale })
    assert.deepEqual(w.childText(), before)
    assert.deepEqual(w.adds(), [])
  })

  caseTest(sdk, 'CPU-DT-VALIDATE', 'held results', "a name whose held check is current, failed or absent refuses the whole request; nothing is attempted", async (t) => {
    const current = 'fbtest-u-current'
    const missing = 'fbtest-u-missing'
    const w = await updateWorld(t, sdk, {
      packages: { ...THREE, [current]: pkg('1.0.0'), [missing]: pkg('1.0.0') },
      registry: { ...REGISTRY, [current]: published({ '1.0.0': {} }) },
    })
    const { after } = await w.checked()
    assert.equal(after.rows[current]?.status, STATUS.current, show(after.rows))
    assert.equal(after.rows[missing]?.status, STATUS.failed, show(after.rows))
    const before = w.childText()
    for (const names of [[current], [missing], ['fbtest-u-unknown'], [A, current], [current, A], ['fishball-core']]) {
      assert.deepEqual(await w.plugins.update({ names }), { ok: false, code: CODE.stale }, show(names))
    }
    assert.deepEqual(w.childText(), before)
    assert.deepEqual(w.adds(), [])
    assert.equal((await w.updates()).job, null)
  })

  caseTest(sdk, 'CPU-ST-UPDATE', 'one item', 'checked → running → staged: the child is at the target, selection kept, the registry that answered is used, nothing restarts', async (t) => {
    const w = await checkedWorld(t, sdk, { enabled: true })
    const selectionBefore = w.childManifest().dsh.profile.bundles
    const release = w.hold('add:' + A)
    t.after(release)
    const started = await w.plugins.update({ names: [A] })
    assert.equal(started.ok, true, show(started))
    assert.equal(started.job?.running, true, show(started))
    assert.equal(typeof started.job.id, 'string')
    assert.deepEqual(started.job.items.map(({ name, from, to }) => ({ name, from, to })), [{ name: A, from: FIX.old, to: TARGET[A] }])
    assert.equal(w.plugins.busy(), true)
    const running = await waitFor(async () => { const u = await w.updates(); return u.job.items[0].state === ITEM.running && u })
    assert.ok(PHASES.includes(running.job.items[0].phase), show(running.job))
    release()
    await waitFor(async () => (await w.updates()).job?.running === false)
    const after = await w.updates()
    assert.deepEqual(itemStates(after.job), { [A]: ITEM.staged }, show(after.job))
    assert.deepEqual(after.staged, [{ name: A, from: FIX.old, to: TARGET[A] }])
    assert.equal(after.recovery, null)
    assert.equal(w.resolved(A), TARGET[A])
    assert.equal(w.childManifest().dependencies[A], TARGET[A])
    assert.deepEqual(w.childManifest().dsh.profile.bundles, selectionBefore, 'the selection changed')
    // The check was answered by pnpm's own registry (DSH's default plan, registry null), so the exact
    // install asks it again: no --registry flag (the fallback case in updates-check names a URL).
    assert.deepEqual(w.adds(), [[A + '@' + TARGET[A], undefined]], show(w.adds()))
    assert.equal(w.restarts(), 0, 'an update restarted the child')
    assert.equal(w.plugins.busy(), false)
  })

  caseTest(sdk, 'CPU-ST-BATCH', 'given order', 'three names run one at a time in the given order and all stage; a disabled bundle stays disabled', async (t) => {
    const w = await checkedWorld(t, sdk)
    const order = [C, A, B]
    const releases = Object.fromEntries(order.map((name) => [name, w.hold('add:' + name)]))
    t.after(() => { for (const release of Object.values(releases)) release() })
    const started = await w.plugins.update({ names: order })
    assert.equal(started.ok, true, show(started))
    assert.deepEqual(started.job.items.map((item) => item.name), order)
    for (const [index, name] of order.entries()) {
      const u = await waitFor(async () => { const now = await w.updates(); return now.job.items[index].state === ITEM.running && now })
      assert.deepEqual(u.job.items.map((item) => item.state), order.map((_, i) => (i < index ? ITEM.staged : i === index ? ITEM.running : ITEM.queued)), show(u.job))
      // "running" may be reported while DSH still checks the target, before its pnpm add starts.
      await waitFor(() => w.adds().length === index + 1)
      assert.deepEqual(w.adds().map(([spec]) => spec), order.slice(0, index + 1).map((n) => n + '@' + TARGET[n]))
      releases[name]()
    }
    await waitFor(async () => (await w.updates()).job?.running === false)
    const after = await w.updates()
    assert.deepEqual(after.staged, order.map((name) => ({ name, from: FIX.old, to: TARGET[name] })))
    for (const name of order) assert.equal(w.resolved(name), TARGET[name])
    assert.equal(w.childManifest().dsh.profile.bundles.includes(C), false, 'the disabled bundle was switched on')
    assert.equal(w.restarts(), 0)
  })

  for (const [part, failure] of FAILURES) {
    caseTest(sdk, 'CPU-DT-FAIL', part, 'item 2 fails and is verified rolled back to its old version; item 1 stays staged; item 3 is not attempted', async (t) => {
      const w = await checkedWorld(t, sdk, { state: failure })
      const baselineB = { spec: w.childManifest().dependencies[B], selection: w.childManifest().dsh.profile.bundles }
      const { started, after } = await w.updated([A, B, C])
      assert.equal(started.ok, true, show(started))
      assert.deepEqual(itemStates(after.job), { [A]: ITEM.staged, [B]: ITEM.failed, [C]: ITEM.notAttempted }, show(after.job))
      const item = after.job.items.find((i) => i.name === B)
      assert.equal(typeof item.code, 'string', show(item))
      if (part === 'clean failure') {
        // pnpm wrote nothing: a rollback may be claimed only as the old version, never recovery required.
        assert.notEqual(item.recovery, RECOVERY.required, show(item))
        if ('restored' in item) assert.equal(item.restored, FIX.old, show(item))
      } else {
        assert.equal(item.recovery, RECOVERY.verified, show(item))
        assert.equal(item.restored, FIX.old, show(item))
      }
      assert.deepEqual(after.staged, [{ name: A, from: FIX.old, to: TARGET[A] }])
      assert.equal(after.recovery, null, show(after.recovery))
      assert.equal(w.resolved(A), TARGET[A], 'the earlier success was lost')
      assert.equal(w.resolved(B), FIX.old, 'item 2 was not restored on disk')
      assert.equal(w.childManifest().dependencies[B], baselineB.spec)
      assert.equal(w.childManifest().dependencies[OTHER], undefined, 'the unexpected dependency stayed declared')
      assert.deepEqual(w.childManifest().dsh.profile.bundles, baselineB.selection)
      assert.equal(w.resolved(C), FIX.old)
      assert.equal(w.adds().some(([spec]) => spec.startsWith(C + '@')), false, 'item 3 was attempted')
      assert.equal(w.restarts(), 0)
    })
  }

  caseTest(sdk, 'CPU-ST-RECOVERY', 'repair fails', 'a failed item that cannot be verified restored: recovery required, and every further update is refused', async (t) => {
    const w = await checkedWorld(t, sdk, { state: { addMode: { [A]: 'dirty' }, repairFails: true } })
    const { after } = await w.updated([A, B])
    assert.deepEqual(itemStates(after.job), { [A]: ITEM.failed, [B]: ITEM.notAttempted }, show(after.job))
    const item = after.job.items[0]
    assert.equal(item.recovery, RECOVERY.required, show(item))
    assert.equal('restored' in item, false, 'a rollback was claimed without verification: ' + show(item))
    assert.equal(after.recovery?.name, A, show(after.recovery))
    assert.equal(typeof after.recovery.code, 'string')
    w.setState({ addMode: {}, repairFails: false })
    assert.deepEqual(await w.plugins.update({ names: [B] }), { ok: false, code: CODE.recovery })
    assert.equal(w.adds().some(([spec]) => spec.startsWith(B + '@')), false)
  })

  caseTest(sdk, 'CPU-EP-LOCK', 'no lockfile', 'a child without pnpm-lock.yaml fails the item no-lockfile before any pnpm add or write', async (t) => {
    const w = await checkedWorld(t, sdk, { lockfile: false })
    const before = w.childText()
    const { started, after } = await w.updated([A, B])
    assert.equal(started.ok, true, show(started))
    assert.deepEqual(itemStates(after.job), { [A]: ITEM.failed, [B]: ITEM.notAttempted }, show(after.job))
    assert.equal(after.job.items[0].code, CODE.noLockfile)
    assert.deepEqual(w.adds(), [])
    assert.deepEqual(w.childText(), before, 'the child files changed')
    assert.deepEqual(after.staged, [])
  })

  for (const [part, drift] of [
    ['newer version installed', { spec: '1.0.5', version: '1.0.5' }],
    ['source turned local', { spec: 'file:/fbtest-nowhere/fbtest-u-a' }],
  ]) {
    caseTest(sdk, 'CPU-ST-STALE', part, 'a change after the check makes its result stale: stale-check, nothing attempted', async (t) => {
      const w = await checkedWorld(t, sdk)
      w.drift(A, drift)
      const before = w.childText()
      assert.deepEqual(await w.plugins.update({ names: [A] }), { ok: false, code: CODE.stale })
      assert.deepEqual(w.adds(), [])
      assert.deepEqual(w.childText(), before)
    })
  }

  caseTest(sdk, 'CPU-DT-PENDING', 'staged, instance on', 'install, use, switch and uninstall are refused restart-pending before any write, pnpm run or restart', async (t) => {
    const w = await checkedWorld(t, sdk, { enabled: true })
    await w.updated([A])
    assert.equal((await w.updates()).staged.length, 1)
    const before = w.childText()
    const runs = w.runs().length
    for (const { op, run } of MUTATIONS) assert.deepEqual(await run(w.plugins), { ok: false, code: CODE.restartPending }, op)
    assert.deepEqual(w.childText(), before)
    assert.equal(w.runs().length, runs, 'pnpm ran: ' + show(w.runs().slice(runs)))
    assert.equal(w.restarts(), 0)
    assert.equal(w.plugins.busy(), false)
  })

  caseTest(sdk, 'CPU-DT-PENDING', 'staged, instance off', 'with the instance off the same operations proceed for next start and nothing restarts', async (t) => {
    const w = await checkedWorld(t, sdk, { enabled: false })
    await w.updated([A])
    assert.equal((await w.updates()).applies, 'next-start')
    assert.deepEqual(await w.plugins.setEnabled(C, true), { ok: true, name: C, enabled: true, applied: APPLIED.nextStart })
    const uninstall = await w.plugins.uninstall(B)
    assert.equal(uninstall.ok, true, show(uninstall))
    assert.equal(w.childManifest().dsh.profile.bundles.includes(C), true)
    assert.equal(w.restarts(), 0)
  })

  caseTest(sdk, 'CPU-DT-PENDING', 'nothing staged, instance on', 'without staged updates a switch restarts the child as before', async (t) => {
    const w = await checkedWorld(t, sdk, { enabled: true })
    assert.deepEqual(await w.plugins.setEnabled(C, true), { ok: true, name: C, enabled: true, applied: APPLIED.restarting })
    assert.equal(w.restarts(), 1)
  })

  caseTest(sdk, 'CPU-ST-STARTED', 'ready after restart', 'started() clears the staged list; the refused switch is then allowed', async (t) => {
    const w = await checkedWorld(t, sdk, { enabled: true })
    await w.updated([A])
    assert.deepEqual(await w.plugins.setEnabled(C, true), { ok: false, code: CODE.restartPending })
    assert.equal(typeof w.plugins.started, 'function', 'no started() hook')
    await w.plugins.started()
    assert.deepEqual((await w.updates()).staged, [])
    assert.deepEqual(await w.plugins.setEnabled(C, true), { ok: true, name: C, enabled: true, applied: APPLIED.restarting })
  })

  caseTest(sdk, 'CPU-EP-BUSY', 'job running', 'while a job runs busy() is true and a second update or a switch is refused busy', async (t) => {
    const w = await checkedWorld(t, sdk)
    const release = w.hold('add:' + A)
    t.after(release)
    assert.equal((await w.plugins.update({ names: [A] })).ok, true)
    assert.equal(w.plugins.busy(), true)
    assert.deepEqual(await w.plugins.update({ names: [B] }), { ok: false, code: CODE.busy })
    assert.deepEqual(await w.plugins.setEnabled(C, true), { ok: false, code: CODE.busy })
    release()
    await waitFor(async () => (await w.updates()).job?.running === false)
    assert.equal(w.plugins.busy(), false)
  })

  caseTest(sdk, 'CPU-ST-UPDATE', 'after success', 'a staged name cannot be updated again from the same check', async (t) => {
    const w = await checkedWorld(t, sdk)
    await w.updated([A])
    assert.deepEqual(await w.plugins.update({ names: [A] }), { ok: false, code: CODE.stale })
  })
  caseTest(sdk, 'CPU-DT-FAIL', 'precheck refusal', 'DSH refuses the target before pnpm runs: item failed with nothing written, no rollback claim, no recovery', async (t) => {
    const w = await checkedWorld(t, sdk)
    w.setState({ packages: { ...REGISTRY, [A]: published({ [TARGET[A]]: { bundle: false } }) } })
    const before = w.childText()
    const { after } = await w.updated([A, B])
    assert.deepEqual(itemStates(after.job), { [A]: ITEM.failed, [B]: ITEM.notAttempted }, show(after.job))
    const [item] = after.job.items
    assert.equal(typeof item.code, 'string', show(item))
    assert.equal('restored' in item, false, 'a rollback was claimed although nothing was written: ' + show(item))
    assert.notEqual(item.recovery, RECOVERY.verified, show(item))
    assert.notEqual(item.recovery, RECOVERY.required, show(item))
    assert.equal(after.recovery, null)
    assert.deepEqual(w.adds(), [])
    assert.deepEqual(w.childText(), before)
  })

  caseTest(sdk, 'CPU-DT-FAIL', 'build scripts blocked', 'a pnpm run DSH stopped for build scripts fails the item build-blocked; later items not attempted', async (t) => {
    const w = await checkedWorld(t, sdk, { state: { addMode: { [A]: 'blocked' } } })
    const { after } = await w.updated([A, B])
    assert.deepEqual(itemStates(after.job), { [A]: ITEM.failed, [B]: ITEM.notAttempted }, show(after.job))
    assert.equal(after.job.items[0].code, 'build-blocked', show(after.job.items[0]))
    assert.equal(w.resolved(A), FIX.old)
    assert.deepEqual(after.staged, [])
  })

  caseTest(sdk, 'CPU-ST-RECOVERY', 'blocks mutations, cleared by a check', 'recovery required refuses install, use, switch and uninstall before writing; a check that finds the baseline again clears it', async (t) => {
    const w = await checkedWorld(t, sdk, { state: { addMode: { [A]: 'dirty' }, repairFails: true } })
    const baseline = w.childText()
    const { after } = await w.updated([A])
    assert.equal(after.recovery?.name, A, show(after))
    const before = w.childText()
    const runs = w.runs().length
    for (const { op, run } of MUTATIONS) assert.deepEqual(await run(w.plugins), { ok: false, code: CODE.recovery }, op)
    assert.deepEqual(w.childText(), before)
    assert.equal(w.runs().length, runs)
    // The owner repairs the child by hand: the failed item's baseline again.
    w.setState({ addMode: {}, repairFails: false })
    w.restoreText(baseline)
    w.setResolved(A, FIX.old)
    const { after: rechecked } = await w.checked()
    assert.equal(rechecked.recovery, null, 'recovery stayed after the baseline was found again: ' + show(rechecked.recovery))
    assert.deepEqual(await w.plugins.setEnabled(C, true), { ok: true, name: C, enabled: true, applied: APPLIED.nextStart })
  })

  caseTest(sdk, 'CPU-ST-RECOVERY', 'precedence', 'with recovery required and updates staged on a running instance, mutations answer recovery-required', async (t) => {
    const w = await checkedWorld(t, sdk, { enabled: true, state: { addMode: { [B]: 'dirty' }, repairFails: true } })
    const { after } = await w.updated([A, B])
    assert.deepEqual(after.staged.map((s) => s.name), [A], show(after))
    assert.equal(after.recovery?.name, B, show(after))
    for (const { op, run } of MUTATIONS) assert.deepEqual(await run(w.plugins), { ok: false, code: CODE.recovery }, op)
  })

  caseTest(sdk, 'CPU-ST-STALE', 'after a mutation', 'a successful switch drops every held check: rows empty, checkedAt null, Update refused stale-check', async (t) => {
    const w = await checkedWorld(t, sdk)
    assert.deepEqual(await w.plugins.setEnabled(C, true), { ok: true, name: C, enabled: true, applied: APPLIED.nextStart })
    const after = await w.updates()
    assert.deepEqual(after.rows, {}, show(after.rows))
    assert.equal(after.checkedAt, null)
    assert.deepEqual(await w.plugins.update({ names: [A] }), { ok: false, code: CODE.stale })
    assert.deepEqual(w.adds(), [])
  })

  caseTest(sdk, 'CPU-ST-STALE', 'after a refused mutation', 'a refused switch keeps the held checks', async (t) => {
    const w = await checkedWorld(t, sdk)
    const rows = (await w.updates()).rows
    assert.equal((await w.plugins.setEnabled('fishball-core', true)).ok, false)
    assert.deepEqual((await w.updates()).rows, rows)
  })

  caseTest(sdk, 'CPU-EP-BUSY', 'check running', 'update while a check runs is refused busy', async (t) => {
    const w = await checkedWorld(t, sdk)
    const release = w.hold('list:' + A)
    t.after(release)
    assert.equal((await w.plugins.check()).ok, true)
    assert.deepEqual(await w.plugins.update({ names: [A] }), { ok: false, code: CODE.busy })
    release()
    await waitFor(async () => (await w.updates()).checking === false)
    assert.deepEqual(w.adds(), [])
  })

  caseTest(sdk, 'CPU-ST-STARTED', 'start mark', 'started(mark) clears only updates staged before beginStart(); started() clears the rest', async (t) => {
    const w = await checkedWorld(t, sdk, { enabled: true })
    await w.updated([A])
    assert.equal(typeof w.plugins.beginStart, 'function', 'no beginStart()')
    const mark = await w.plugins.beginStart()
    await w.updated([B])
    assert.deepEqual((await w.updates()).staged.map((s) => s.name), [A, B])
    await w.plugins.started(mark)
    assert.deepEqual((await w.updates()).staged, [{ name: B, from: FIX.old, to: TARGET[B] }], 'started(mark) cleared the wrong updates')
    await w.plugins.started()
    assert.deepEqual((await w.updates()).staged, [])
  })
}
