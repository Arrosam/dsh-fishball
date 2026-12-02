/**
 * R1 black-box cases for `dsh-connector-shared/live-settings` (USE-CASES.md beside this file): `settingsSnapshot(config)` and
 * `runWithSettings(ctx, config, body)`, written from the requirement alone (R1, relayed by the lead on 2026-11-22; live-settings.js was not read).
 *
 * Techniques: EP (LS-EP-*: the config partitions and the rows a change belongs to), BVA (LS-BVA-*:
 * the schema's min/max edges of a live value), DT (LS-DT-*: change kind × outcome), ST (LS-ST-*:
 * first run → re-run → … → dispose / restart), UC (LS-UC-*: the row a settings page edits).
 *
 * Level: integration. A fixture row whose apply returns runWithSettings is mounted as a loader row
 * on the SDK's real cordis + cordis-plugin-loader, and its config is changed with loader.update, so
 * a volatile-only change is the Loader's own commit + 'loader/volatile-update'. Observation is the
 * body's calls (settings, scope), the disposers of effects it registers on its scope, how often the
 * row's apply ran (a remount re-runs it) and the row fiber's state.
 */
import assert from 'node:assert/strict'
import { ROW, SDK, SUBJECT } from './constants.mjs'
import { caseTest, liveWorld, plainConfig, schemaOf, subject } from './world.mjs'

const show = (value) => JSON.stringify(value)
/** The settings one run receives, as plain data. */
const valuesOf = (run) => ({ count: run.settings.count, label: run.settings.label, mode: run.settings.mode })

export function registerLiveSettingsCases(sdk) {
  // ============================================================================================
  // settingsSnapshot

  caseTest(sdk, 'LS-EP-01', 1, 'a schema-resolved config: each volatile reference becomes its current value, a plain field passes through', async () => {
    const { settingsSnapshot } = await subject()
    const Config = await schemaOf(sdk)
    const resolved = Config({ count: ROW.initial, label: ROW.label, mode: ROW.ordinary })
    assert.equal(typeof resolved.count?.get, 'function', 'fixture: count is a volatile reference')
    const snap = settingsSnapshot(resolved)
    assert.deepEqual({ ...snap }, { count: ROW.initial, label: ROW.label, mode: ROW.ordinary })
    assert.ok(Object.isFrozen(snap), 'the snapshot is frozen')
  })
  caseTest(sdk, 'LS-EP-01', 3, 'a plain object of values (no references) passes through unchanged and frozen', async () => {
    const { settingsSnapshot } = await subject()
    const plain = { count: ROW.next, label: ROW.label, nested: { a: 1 }, list: [1, 2] }
    const snap = settingsSnapshot(plain)
    assert.deepEqual({ ...snap }, plain)
    assert.ok(Object.isFrozen(snap))
    assert.equal(Object.isFrozen(plain), false, 'the input is not frozen in place')
  })
  for (const [part, input] of [[4, undefined], [5, null]]) {
    caseTest(sdk, 'LS-EP-01', part, `config ${String(input)} → an empty frozen object`, async () => {
      const { settingsSnapshot } = await subject()
      const snap = settingsSnapshot(input)
      assert.deepEqual({ ...snap }, {})
      assert.ok(Object.isFrozen(snap))
    })
  }
  // ============================================================================================
  // runWithSettings: first run

  caseTest(sdk, 'LS-UC-01', 1, 'the first run: body(scope, settings) once, with the row\'s values, as a child plugin of the row', async (t) => {
    const w = await liveWorld(t, sdk)
    const row = await w.mount({ ...plainConfig(ROW.initial), label: ROW.label })
    assert.equal(row.applies, 1)
    assert.equal(row.runs.length, 1, 'one run: ' + show(row.runs.map(valuesOf)))
    assert.deepEqual(valuesOf(row.runs[0]), { count: ROW.initial, label: ROW.label, mode: ROW.ordinaryDefault })
    assert.ok(Object.isFrozen(row.runs[0].settings), 'the settings are frozen')
    const scope = row.runs[0].scope
    assert.notEqual(scope, row.applyCtx, 'the scope is not the row context itself')
    assert.notEqual(scope.fiber, row.applyCtx.fiber, 'the body runs in its own fiber (a child plugin)')
    assert.ok(row.active(), 'the row is active')
  })
  caseTest(sdk, 'LS-UC-01', 2, 'runWithSettings resolves only once an async first run has settled', async (t) => {
    const w = await liveWorld(t, sdk)
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const row = await w.mount(plainConfig(ROW.initial), { body: async () => { await gate }, wait: false })
    let settled = false
    row.result.then(() => { settled = true }, () => { settled = true })
    await w.settle()
    assert.equal(settled, false, 'still pending while the body is')
    release()
    await row.result
    assert.equal(settled, true)
  })
  caseTest(sdk, 'LS-UC-01', 3, 'a first run that throws: runWithSettings rejects with that very error', async (t) => {
    const w = await liveWorld(t, sdk)
    const failure = new Error('fbtest first run')
    const row = await w.mount(plainConfig(ROW.initial), { body: () => { throw failure }, wait: false })
    const error = await row.result.then(() => undefined, (e) => e)
    assert.equal(error, failure)
  })
  caseTest(sdk, 'LS-UC-01', 4, 'a first run that rejects asynchronously: runWithSettings rejects with that error', async (t) => {
    const w = await liveWorld(t, sdk)
    const failure = new Error('fbtest async first run')
    const row = await w.mount(plainConfig(ROW.initial), { body: async () => { await w.settle(); throw failure }, wait: false })
    assert.equal(await row.result.then(() => undefined, (e) => e), failure)
  })

  // ============================================================================================
  // runWithSettings: live changes

  caseTest(sdk, 'LS-ST-01', 'lifecycle', 'volatile updates dispose all old effects before rerunning, keep snapshots, and dispose the current child with the row', async (t) => {
    const w = await liveWorld(t, sdk)
    const disposed = []
    const effectKeys = ['a', 'b', 'c']
    const body = (scope, settings) => {
      for (const key of effectKeys) scope.effect(() => () => disposed.push(settings.count + ':' + key))
    }
    const row = await w.mount(plainConfig(ROW.initial), { body })
    const fiber = row.fiber()
    const first = row.runs[0].settings
    await w.update(row, { ...plainConfig(ROW.next), label: ROW.label })
    await w.update(row, plainConfig(ROW.min))
    assert.deepEqual(row.runs.map(valuesOf), [
      { count: ROW.initial, label: undefined, mode: ROW.ordinaryDefault },
      { count: ROW.next, label: ROW.label, mode: ROW.ordinaryDefault },
      { count: ROW.min, label: undefined, mode: ROW.ordinaryDefault },
    ])
    assert.equal(first.count, ROW.initial, 'the first snapshot did not follow the commits')
    const expectLog = ['run ' + ROW.initial, 'dispose ' + ROW.initial, 'run ' + ROW.next, 'dispose ' + ROW.next, 'run ' + ROW.min]
    const disposedKeys = (...counts) => counts.flatMap((count) => effectKeys.map((key) => count + ':' + key)).sort()
    assert.deepEqual([...disposed].sort(), disposedKeys(ROW.initial, ROW.next), 'only the superseded children were disposed')
    assert.equal(row.applies, 1, 'no remount')
    assert.equal(row.fiber(), fiber, 'same row fiber')
    assert.ok(row.active())
    assert.notEqual(row.runs.at(-1).scope.fiber, fiber, 'the re-run has its own child scope')

    await w.disable(row)
    assert.deepEqual(row.log, [...expectLog, 'dispose ' + ROW.min], 'old effects were disposed before each run; disable only disposes')
    assert.deepEqual([...disposed].sort(), disposedKeys(ROW.initial, ROW.next, ROW.min))
  })

  caseTest(sdk, 'LS-BVA-01', 'accepted', 'inclusive lower and upper live count bounds re-run the child', async (t) => {
    const w = await liveWorld(t, sdk)
    const row = await w.mount(plainConfig(ROW.initial))
    for (const value of [ROW.min, ROW.max]) await w.update(row, plainConfig(value))
    assert.deepEqual(row.runs.map((run) => run.settings.count), [ROW.initial, ROW.min, ROW.max])
    assert.equal(row.applies, 1)
    assert.ok(row.active())
  })
  caseTest(sdk, 'LS-BVA-01', 'refused', 'below-minimum, above-maximum and fractional counts leave the previous child and count in place', async (t) => {
    const w = await liveWorld(t, sdk)
    const row = await w.mount(plainConfig(ROW.initial))
    for (const value of [ROW.min - 1, ROW.max + 1, ROW.initial + 0.5]) await w.update(row, plainConfig(value))
    assert.deepEqual(row.log, ['run ' + ROW.initial], 'no re-run or disposal after any refusal')
    await w.update(row, { ...plainConfig(ROW.initial), label: ROW.label })
    assert.deepEqual(row.runs.map(valuesOf), [
      { count: ROW.initial, label: undefined, mode: ROW.ordinaryDefault },
      { count: ROW.initial, label: ROW.label, mode: ROW.ordinaryDefault },
    ])
    assert.equal(row.applies, 1)
    assert.ok(row.active())
  })

  // ============================================================================================
  // DT: change kind × body outcome

  caseTest(sdk, 'LS-DT-01', 1, 'a re-run whose body throws: the row is restarted (apply runs again) and comes up with the new value', async (t) => {
    const w = await liveWorld(t, sdk)
    let thrown = false
    const body = (scope, settings) => {
      if (settings.count === ROW.failMarker && !thrown) { thrown = true; throw new Error('fbtest re-run failure') }
    }
    const row = await w.mount(plainConfig(ROW.initial), { body })
    await w.update(row, plainConfig(ROW.failMarker))
    assert.ok(thrown, 'the re-run ran')
    assert.equal(row.applies, 2, 'the row was restarted: its apply ran again')
    assert.equal(row.runs.at(-1).settings.count, ROW.failMarker, 'the restarted row runs with the new value')
    assert.ok(row.active(), 'the restarted row is active')
  })
  caseTest(sdk, 'LS-DT-01', 2, 'a re-run whose async body rejects: the row is restarted too', async (t) => {
    const w = await liveWorld(t, sdk)
    let thrown = false
    const body = async (scope, settings) => {
      await new Promise((resolve) => setImmediate(resolve))
      if (settings.count === ROW.failMarker && !thrown) { thrown = true; throw new Error('fbtest async re-run failure') }
    }
    const row = await w.mount(plainConfig(ROW.initial), { body })
    await w.update(row, plainConfig(ROW.failMarker))
    assert.ok(thrown)
    assert.equal(row.applies, 2)
  })
  caseTest(sdk, 'LS-DT-01', 3, 'an ordinary (non-volatile) change remounts the row: apply runs again with the new values', async (t) => {
    const w = await liveWorld(t, sdk)
    const row = await w.mount(plainConfig(ROW.initial))
    await w.update(row, { ...plainConfig(ROW.next), mode: ROW.ordinary })
    assert.equal(row.applies, 2)
    assert.deepEqual(valuesOf(row.runs.at(-1)), { count: ROW.next, label: undefined, mode: ROW.ordinary })
    assert.ok(row.log.includes('dispose ' + ROW.initial), 'the old run was disposed with the old row')
  })
  // ============================================================================================
  // EP: whose change it is

  caseTest(sdk, 'LS-EP-02', 1, 'equal settings do not re-run; a live change re-runs only the updated row', async (t) => {
    const w = await liveWorld(t, sdk)
    const a = await w.mount(plainConfig(ROW.initial))
    const b = await w.mount(plainConfig(ROW.initial), { name: ROW.other })
    await w.update(a, plainConfig(ROW.initial))
    assert.equal(a.runs.length, 1, 'no re-run when values are equal')
    await w.update(a, plainConfig(ROW.next))
    assert.equal(a.runs.length, 2)
    assert.equal(b.runs.length, 1, 'the other row was not re-run')
    assert.deepEqual(b.log, ['run ' + ROW.initial])
  })
}

export { SDK, SUBJECT }
