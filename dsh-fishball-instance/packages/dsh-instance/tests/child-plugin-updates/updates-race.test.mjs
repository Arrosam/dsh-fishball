/**
 * Both sides at once (dsh-fishball DESIGN §28, "Both sides at once"): the main DSH changes the child
 * profile through createChildPlugins while the child's own process changes it too. The main side is
 * the SDK's real plugin manager with a pnpm that can be held (fake-pnpm.mjs); the other side is a
 * second process that takes DSH's real lock on the profile and writes as an install, update,
 * uninstall or switch there does (other-side.mjs). Only the files and the service's answers are
 * compared, after both sides ended.
 *
 * Windows of the other side's change:
 *   asking      complete, while the update still asks the registry for its target (before its lock)
 *   first       it holds the lock when the update comes for it, and writes while the update waits
 *   installing  it comes for the lock while the update's pnpm run holds it, and writes afterwards
 *
 * | Case | Technique | Input | Expected |
 * |---|---|---|---|
 * | CPU-DT-RACE | decision table: other's change (install, uninstall, update, switch off) × window | update of B succeeds | B staged at its target; the other's change stays |
 * | CPU-DT-RACE-FAIL | decision table: B's failure (4) × window | the other side installs C | B failed, verified back at its old version; C stays |
 * | CPU-ST-RACE-RESTORE | state transition | C arrives while the failed update reinstalls the old files | B verified back; no recovery; C stays |
 * | CPU-DT-RACE-STOP | decision table: how the other's install ends without success | it had the lock first and wrote half | B staged at its target; nothing of C |
 * | CPU-DT-RACE-SAME | decision table: change of B itself × window before the lock | B uninstalled, another version, the target version | no pnpm add; B as the other side left it; stale-check |
 * | CPU-ST-RACE-SAME | state transition | [A, B], B uninstalled while A is asked for | A staged; B stale-check |
 * | CPU-DT-RACE-RECOVERY | decision table: change after an unverified restore | installs C, uninstalls B, updates B, switches D off, nothing | the check keeps the current files (none changed: the recorded ones), reinstalls, releases the recovery |
 * | CPU-ST-RACE-RECOVERY | state transition | required → C declared, not installed; repair fails → repair works | stays required → released, C installed |
 * | CPU-DT-RACE-LINK | decision table: main install, update, uninstall × who has the lock first | the other side links a folder some time before it declares it | the link stays and is declared; the folder is unchanged |
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from '@dsh-instance/test-helpers/cases'
import { treeState, writeFolderPlugin } from '@dsh-instance/test-helpers/folder-plugin'
import { show } from '@dsh-instance/test-helpers/json'
import { APPLIED, CODE, FIX, ITEM, RECOVERY, SDKS, STATUS, failuresOf } from './constants.mjs'
import { itemStates, pkg, published, settled, sleep, updateWorld, waitFor } from './world.mjs'

const [A, B, C, D, E] = ['fbtest-r-a', 'fbtest-r-b', 'fbtest-r-c', 'fbtest-r-d', 'fbtest-r-e']
const [OTHER, FOLDER] = ['fbtest-r-other', 'fbtest-r-folder']
const TARGET = Object.freeze({ [A]: '1.1.0', [B]: '1.2.0' })
/** Versions only the other side installs. */
const THEIRS = Object.freeze({ [B]: '1.1.5', [C]: '1.0.0', [E]: '1.5.0' })
const B_SPEC = '^1.0.0'
const PACKAGES = Object.freeze({ [A]: pkg(FIX.old), [B]: pkg(B_SPEC), [D]: pkg(FIX.old), [E]: pkg(FIX.old) })
const [NEW, NEW_VERSION] = FIX.newSpec.split('@')
const REGISTRY = Object.freeze({
  ...Object.fromEntries(Object.entries(TARGET).map(([name, version]) => [name, published({ [version]: {} })])),
  [NEW]: published({ [NEW_VERSION]: {} }),
})
const specOf = (name) => name + '@' + TARGET[name]

/** stateOf() of a package installed at `version`; of one that is gone. */
const at = (version, extra = {}) => ({ spec: version, locked: version, installed: version, selected: true, ...extra })
const GONE = Object.freeze({ spec: undefined, locked: undefined, installed: undefined, selected: false })
const OLD_B = Object.freeze(at(FIX.old, { spec: B_SPEC }))
const NEW_B = Object.freeze(at(TARGET[B]))

/** The other side's changes: `steps` it writes under the lock, and what is then true of `name`. */
const CHANGE = Object.freeze({
  installC: { name: C, steps: [['install', { name: C, version: THEIRS[C] }]], left: at(THEIRS[C]) },
  uninstallD: { name: D, steps: [['uninstall', { name: D }]], left: GONE },
  updateE: { name: E, steps: [['update', { name: E, version: THEIRS[E] }]], left: at(THEIRS[E]) },
  switchDOff: { name: D, steps: [['switchOff', { name: D }]], left: at(FIX.old, { selected: false }) },
  uninstallB: { name: B, steps: [['uninstall', { name: B }]], left: GONE },
  updateB: { name: B, steps: [['update', { name: B, version: THEIRS[B] }]], left: at(THEIRS[B]) },
  updateBToTarget: { name: B, steps: [['update', { name: B, version: TARGET[B] }]], left: NEW_B },
})
const OTHERS = Object.freeze([['installs C', CHANGE.installC], ['uninstalls D', CHANGE.uninstallD], ['updates E', CHANGE.updateE], ['switches D off', CHANGE.switchDOff]])
const FAILURES = failuresOf(B, OTHER)

/** One whole operation of a new other side; answers when it ended. */
const theirChange = async (w, steps) => (await (await w.otherSide()).change(steps)).done

async function raceWorld(t, sdk, state) {
  const w = await updateWorld(t, sdk, { packages: PACKAGES, registry: REGISTRY, state })
  const { after } = await w.checked()
  for (const name of Object.keys(TARGET)) assert.equal(after.rows[name]?.status, STATUS.update, name + ': ' + show(after.rows))
  return w
}
async function startUpdate(w, names) {
  const started = await w.plugins.update({ names })
  assert.equal(started.ok, true, show(started))
}
/** Hold the update of `names` where it asks the registry for `name`, let `during` run, then release it. */
async function whileAsking(w, names, name, during) {
  const release = w.hold('view:' + name)
  await startUpdate(w, names)
  await waitFor(() => w.ran('view', specOf(name)))
  await during()
  release()
}

/** Each window runs one update of B and one change of the other side; both have ended when it returns. */
const WINDOW = Object.freeze({
  async asking(w, steps) {
    await whileAsking(w, [B], B, () => theirChange(w, steps))
    return settled(w)
  },
  async first(w, steps) {
    const other = await w.otherSide()
    await other.lock()
    await startUpdate(w, [B])
    await waitFor(() => w.ran('view', specOf(B)))
    await sleep(FIX.overlapMs) // the update now waits for the lock
    for (const [op, facts] of steps) await other.write(op, facts)
    await other.release()
    return settled(w)
  },
  async installing(w, steps) {
    const other = await w.otherSide()
    const release = w.hold('add:' + B)
    await startUpdate(w, [B])
    await waitFor(() => w.ran('add', specOf(B)))
    const { done } = await other.change(steps)
    release()
    const [after] = await Promise.all([settled(w), done])
    return after
  },
})
const WINDOWS = Object.freeze(Object.keys(WINDOW))
const BEFORE_LOCK = Object.freeze(['asking', 'first'])

const assertStaged = (w, after) => {
  assert.deepEqual(itemStates(after.job), { [B]: ITEM.staged }, show(after.job))
  assert.deepEqual(after.staged, [{ name: B, from: FIX.old, to: TARGET[B] }])
  assert.equal(after.recovery, null, show(after.recovery))
  assert.deepEqual(w.stateOf(B), NEW_B)
}
/** B failed and is back: a clean failure wrote nothing, so there a verified restore need not be claimed. */
const assertRolledBack = (w, after, { claimed = true } = {}) => {
  assert.deepEqual(itemStates(after.job), { [B]: ITEM.failed }, show(after.job))
  const [item] = after.job.items
  assert.equal(typeof item.code, 'string', show(item))
  if (claimed) assert.deepEqual([item.recovery, item.restored], [RECOVERY.verified, FIX.old], show(item))
  assert.equal(after.recovery, null, show(after.recovery))
  assert.deepEqual(after.staged, [])
  assert.deepEqual(w.stateOf(B), OLD_B)
}

for (const sdk of SDKS.updates) {
  for (const window of WINDOWS) for (const [part, change] of OTHERS) {
    caseTest(sdk, 'CPU-DT-RACE', part + ', ' + window, 'the update of B is staged and the other side\'s change stays', async (t) => {
      const w = await raceWorld(t, sdk)
      const after = await WINDOW[window](w, change.steps)
      assert.deepEqual(w.stateOf(change.name), change.left, 'the other side\'s change')
      assertStaged(w, after)
    })
  }

  for (const window of WINDOWS) for (const [part, failure] of FAILURES) {
    caseTest(sdk, 'CPU-DT-RACE-FAIL', part + ', ' + window, 'the update of B fails and B is back at its old version; the plugin the other side installed stays', async (t) => {
      const w = await raceWorld(t, sdk, failure)
      const after = await WINDOW[window](w, CHANGE.installC.steps)
      assert.deepEqual(w.stateOf(C), CHANGE.installC.left, 'the other side\'s install')
      assertRolledBack(w, after, { claimed: !Object.values(failure.addMode).includes('clean') })
      const { spec, locked, selected } = w.stateOf(OTHER)
      assert.deepEqual({ spec, locked, selected }, { spec: undefined, locked: undefined, selected: false }, 'what the failed run added by itself')
    })
  }

  caseTest(sdk, 'CPU-ST-RACE-RESTORE', 'restoring', 'the other side comes while a failed update reinstalls the old files: B is verified back, no recovery is required, and C stays', async (t) => {
    const w = await raceWorld(t, sdk, { addMode: { [B]: 'dirty' } })
    const other = await w.otherSide()
    const release = w.hold('install')
    await startUpdate(w, [B])
    await waitFor(() => w.ran('install'))
    const { done } = await other.change(CHANGE.installC.steps)
    release()
    const [after] = await Promise.all([settled(w), done])
    assert.deepEqual(w.stateOf(C), CHANGE.installC.left)
    assertRolledBack(w, after)
  })

  for (const [part, end] of [['fails', 'release'], ['is stopped', 'die']]) {
    caseTest(sdk, 'CPU-DT-RACE-STOP', 'the other install ' + part, 'half written when the update came for the lock, then put back: the update of B is staged, nothing of C is left', async (t) => {
      const w = await raceWorld(t, sdk)
      const other = await w.otherSide()
      await other.lock()
      await other.write('save')
      for (const [op, facts] of CHANGE.installC.steps) await other.write(op, facts)
      await startUpdate(w, [B])
      await waitFor(() => w.ran('view', specOf(B)))
      await sleep(FIX.overlapMs)
      await other.write('restore', { name: C })
      await other[end]()
      const after = await settled(w)
      assert.deepEqual(w.stateOf(C), GONE)
      assertStaged(w, after)
    })
  }

  for (const window of BEFORE_LOCK) for (const [part, change] of [['uninstalled', CHANGE.uninstallB], ['another version', CHANGE.updateB], ['the target version', CHANGE.updateBToTarget]]) {
    caseTest(sdk, 'CPU-DT-RACE-SAME', 'B ' + part + ', ' + window, 'B was changed before the update got the lock: no pnpm add, B stays as the other side left it, the item fails stale-check', async (t) => {
      const w = await raceWorld(t, sdk)
      const after = await WINDOW[window](w, change.steps)
      assert.deepEqual(w.adds(), [], 'pnpm add ran')
      assert.deepEqual(w.stateOf(B), change.left)
      assert.deepEqual(itemStates(after.job), { [B]: ITEM.failed }, show(after.job))
      assert.equal(after.job.items[0].code, CODE.stale, show(after.job))
      assert.deepEqual(after.staged, [])
      assert.equal(after.recovery, null, show(after.recovery))
    })
  }

  caseTest(sdk, 'CPU-ST-RACE-SAME', 'second item', 'B uninstalled while the first item is asked for: A is staged, B fails stale-check and stays uninstalled', async (t) => {
    const w = await raceWorld(t, sdk)
    await whileAsking(w, [A, B], A, () => theirChange(w, CHANGE.uninstallB.steps))
    const after = await settled(w)
    assert.deepEqual(w.stateOf(B), GONE)
    assert.deepEqual(w.stateOf(A), at(TARGET[A]))
    assert.deepEqual(itemStates(after.job), { [A]: ITEM.staged, [B]: ITEM.failed }, show(after.job))
    assert.equal(after.job.items[1].code, CODE.stale, show(after.job))
  })

  /** B's update failed after writing, and its restore could not be verified; pnpm works again unless `broken`. */
  async function recoveryWorld(t, { broken = false } = {}) {
    const w = await raceWorld(t, sdk, { addMode: { [B]: 'dirty' }, repairFails: true })
    const recorded = w.childText()
    const { after } = await w.updated([B])
    assert.equal(after.recovery?.name, B, 'precondition: ' + show(after))
    w.setState({ addMode: {}, repairFails: broken })
    return { w, recorded }
  }
  /** Check while `w` requires recovery; answers updates(). `current`: the texts the check must keep. */
  async function recheck(w, current) {
    const installs = w.ran('install')
    const { after } = await w.checked()
    assert.deepEqual(w.childText(), current, 'package.json or the lockfile changed')
    assert.ok(w.ran('install') > installs, 'no pnpm install ran')
    return after
  }
  const assertReleased = async (w, after) => {
    assert.equal(after.recovery, null, show(after.recovery))
    const locked = w.locked()
    for (const name of Object.keys(w.childManifest().dependencies)) assert.equal(w.resolved(name), locked[name], name + ' in node_modules')
    assert.deepEqual(await w.plugins.setEnabled(A, false), { ok: true, name: A, enabled: false, applied: APPLIED.nextStart })
  }

  for (const [part, change] of [['installs C', CHANGE.installC], ['uninstalls B', CHANGE.uninstallB], ['updates B', CHANGE.updateB], ['switches D off', CHANGE.switchDOff]]) {
    caseTest(sdk, 'CPU-DT-RACE-RECOVERY', part, 'the other side changed the files after an unverified restore: the next check keeps them, reinstalls and releases the recovery', async (t) => {
      const { w } = await recoveryWorld(t)
      await theirChange(w, change.steps)
      const after = await recheck(w, w.childText())
      assert.deepEqual(w.stateOf(change.name), change.left)
      if (change.name !== B) assert.deepEqual(w.stateOf(B), OLD_B)
      await assertReleased(w, after)
    })
  }

  caseTest(sdk, 'CPU-DT-RACE-RECOVERY', 'nothing', 'nobody changed the files after an unverified restore: the next check restores the recorded files and releases the recovery', async (t) => {
    const { w, recorded } = await recoveryWorld(t)
    const after = await recheck(w, recorded)
    assert.deepEqual(w.stateOf(B), OLD_B)
    await assertReleased(w, after)
  })

  caseTest(sdk, 'CPU-ST-RACE-RECOVERY', 'package missing', 'a check whose reinstall fails keeps the other side\'s files and the recovery; the next one installs the missing package and releases it', async (t) => {
    const { w } = await recoveryWorld(t, { broken: true })
    await theirChange(w, [['declare', { name: C, version: THEIRS[C] }]])
    const current = w.childText()
    const failed = await recheck(w, current)
    assert.equal(failed.recovery?.name, B, show(failed.recovery))
    assert.deepEqual(await w.plugins.setEnabled(A, false), { ok: false, code: CODE.recovery })
    w.setState({ repairFails: false })
    const after = await recheck(w, current)
    assert.deepEqual(w.stateOf(C), CHANGE.installC.left)
    await assertReleased(w, after)
  })

  for (const [part, held, run] of [
    ['install', ['add', FIX.newSpec, NEW], (w) => w.plugins.install({ spec: FIX.newSpec, requestId: FIX.requestId })],
    ['update', ['add', specOf(B), B], async (w) => {
      const { after } = await w.updated([B])
      return { ok: after.job?.items[0].state === ITEM.staged, after }
    }],
    ['uninstall', ['remove', D, D], (w) => w.plugins.uninstall(D)],
  ]) for (const [order, race] of [
    ['link first', async (w, steps) => {
      const { done } = await (await w.otherSide()).change(steps)
      const [answer] = await Promise.all([run(w), done])
      return answer
    }],
    ['main first', async (w, steps) => {
      const [command, spec, name] = held
      const release = w.hold(command + ':' + name)
      const main = run(w)
      await waitFor(() => w.ran(command, spec))
      const { done } = await (await w.otherSide()).change(steps)
      release()
      const [answer] = await Promise.all([main, done])
      return answer
    }],
  ]) {
    caseTest(sdk, 'CPU-DT-RACE-LINK', part + ', ' + order, 'a folder plugin the other side links before declaring it keeps its link through the main DSH\'s run, and ends installed', async (t) => {
      const w = await raceWorld(t, sdk)
      const folder = writeFolderPlugin(path.join(w.home, 'owner folder', FOLDER), FOLDER)
      const before = treeState(folder)
      const answer = await race(w, [['link', { name: FOLDER, folder }], ['pause', { ms: FIX.overlapMs }], ['declareLink', { name: FOLDER, folder }]])
      const slot = path.join(w.profile, 'node_modules', FOLDER)
      assert.equal(fs.lstatSync(slot, { throwIfNoEntry: false })?.isSymbolicLink(), true, 'the link was removed')
      assert.equal(fs.realpathSync(slot), fs.realpathSync(folder))
      assert.deepEqual(treeState(folder), before, 'the owner\'s folder changed')
      assert.equal(answer.ok, true, show(answer))
      const { spec, selected } = w.stateOf(FOLDER)
      assert.deepEqual({ spec, selected }, { spec: 'link:' + folder, selected: true })
    })
  }
}
