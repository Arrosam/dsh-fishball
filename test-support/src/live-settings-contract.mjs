/**
 * The behaviour contract of a row's live settings (`settingsSnapshot`, `runWithSettings`), run against
 * any implementation handed in. Two packages keep a sanctioned copy of that module because the Fishball
 * and the DSH sides share no module (amenities/heartbeat/src/live-settings.js and
 * dsh-connector-shared/live-settings.js). Each side's test calls `registerLiveSettingsContract` with its
 * own copy, so both run this one table and a drift in either fails that side's own suite. Behaviour is
 * compared, never source text.
 *
 * The oracle is the contract the module documents, not either copy: a volatile field is a reference
 * with `.get()`, a plain value passes through, the snapshot is frozen, and the body runs as a child of
 * the row which a `loader/volatile-update` restarts (falling back to the row's own fiber when the child
 * cannot restart). The row context is a stand-in, so no installed DSH is needed.
 *
 * Techniques: EP over the config's field kinds, BVA over empty/absent configs and reference values,
 * DT over (child restart outcome × row restart outcome), ST over first run → live change → live change.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

export const LIVE_EVENT = 'loader/volatile-update'
const OTHER_EVENT = 'loader/update'
const EXPECTED_EXPORTS = Object.freeze(['settingsSnapshot', 'runWithSettings'])
const SETTLE_ROUNDS = 8

/** A volatile reference as DSH's Config hands it: a live `.get()` over the current value. */
const reference = (value) => ({ get: () => value })
/** A reference whose value can change, as the Loader commits a live change into the running reference. */
const mutable = (value) => { const ref = { value, get: () => ref.value }; return ref }

const BOUNDARY = Object.freeze({ zero: 0, empty: '', no: false })

/** Each snapshot case: a config factory and the plain `{field: value}` the snapshot must equal. */
const SNAPSHOT_CASES = Object.freeze([
  { id: 'LSP-EP-01', title: 'a volatile reference becomes its current value', config: () => ({ count: reference(3) }), expected: { count: 3 } },
  { id: 'LSP-EP-02', title: 'a plain value passes through', config: () => ({ mode: 'fast' }), expected: { mode: 'fast' } },
  { id: 'LSP-EP-03', title: 'references and plain values mix field by field', config: () => ({ count: reference(3), label: reference('a'), mode: 'fast' }), expected: { count: 3, label: 'a', mode: 'fast' } },
  { id: 'LSP-EP-04', title: 'an object value is kept as is (not mistaken for a reference)', config: () => ({ nested: { a: 1 } }), expected: { nested: { a: 1 } } },
  { id: 'LSP-EP-05', title: 'an array value is kept as is', config: () => ({ list: [1, 2] }), expected: { list: [1, 2] } },
  { id: 'LSP-EP-06', title: 'an object whose `get` is not a function is a plain value', config: () => ({ odd: { get: 'x' } }), expected: { odd: { get: 'x' } } },
  { id: 'LSP-EP-07', title: 'a reference to an object yields that object', config: () => ({ route: reference({ provider: 'p' }) }), expected: { route: { provider: 'p' } } },
  { id: 'LSP-BVA-01', title: 'an empty config gives an empty snapshot', config: () => ({}), expected: {} },
  { id: 'LSP-BVA-02', title: 'an absent config (undefined) gives an empty snapshot', config: () => undefined, expected: {} },
  { id: 'LSP-BVA-03', title: 'a null config gives an empty snapshot', config: () => null, expected: {} },
  { id: 'LSP-BVA-04', title: 'falsy plain values survive (0, empty string, false)', config: () => ({ a: BOUNDARY.zero, b: BOUNDARY.empty, c: BOUNDARY.no }), expected: { a: 0, b: '', c: false } },
  { id: 'LSP-BVA-05', title: 'null is a plain value, not a reference', config: () => ({ a: null }), expected: { a: null } },
  { id: 'LSP-BVA-06', title: 'a plain undefined field stays present', config: () => ({ a: undefined }), expected: { a: undefined } },
  { id: 'LSP-BVA-07', title: 'a reference to undefined gives undefined', config: () => ({ a: reference(undefined) }), expected: { a: undefined } },
  { id: 'LSP-BVA-08', title: 'a reference to a falsy value gives that value', config: () => ({ a: reference(0), b: reference(''), c: reference(false), d: reference(null) }), expected: { a: 0, b: '', c: false, d: null } },
])

/** A row context stand-in: records `plugin`, `on` and the restarts, with each restart's outcome configurable. */
function fakeRow({ childRestart = 'ok', rowRestart = 'ok', applyError } = {}) {
  const row = { listeners: new Map(), childRestarts: 0, rowRestarts: 0, order: [], plugin: undefined, bodyRuns: 0 }
  const outcome = (kind) => (kind === 'ok' ? Promise.resolve() : Promise.reject(new Error(kind)))
  const run = () => Promise.resolve().then(() => row.plugin.apply({ id: 'scope-' + ++row.bodyRuns }))
  const childFiber = { restart: () => { row.childRestarts++; row.order.push('child'); return childRestart === 'ok' ? run() : outcome(childRestart) } }
  const rowFiber = { restart: () => { row.rowRestarts++; row.order.push('row'); return outcome(rowRestart) } }
  row.ctx = {
    fiber: rowFiber,
    plugin(plugin) {
      row.plugin = plugin
      const first = applyError === undefined ? run() : Promise.reject(applyError)
      // A thenable view of the fiber, as DSH's `ctx.plugin` returns: awaiting it waits for the first run.
      return { then: (...args) => first.then(...args), ctx: { fiber: childFiber } }
    },
    on(event, listener) { row.listeners.set(event, [...(row.listeners.get(event) ?? []), listener]); return () => {} },
  }
  row.emit = (event) => { for (const listener of row.listeners.get(event) ?? []) listener() }
  row.settle = async () => { for (let i = 0; i < SETTLE_ROUNDS; i++) await new Promise((resolve) => setImmediate(resolve)) }
  return row
}

/**
 * Register the contract's node:test cases for one implementation.
 * @param implementation - the module's exports: `{settingsSnapshot, runWithSettings}`.
 * @param label - the implementation's name, prefixed to each case's title.
 */
export function registerLiveSettingsContract(implementation, label) {
  const { settingsSnapshot, runWithSettings } = implementation
  const name = (id, title) => label + ' ' + id + ' ' + title

  test(name('LSP-EX-01', 'exports exactly the contract functions'), () => {
    for (const exported of EXPECTED_EXPORTS) assert.equal(typeof implementation[exported], 'function', exported + ' is not exported')
  })

  for (const { id, title, config, expected } of SNAPSHOT_CASES) {
    test(name(id, 'settingsSnapshot: ' + title), () => {
      const snapshot = settingsSnapshot(config())
      assert.deepEqual({ ...snapshot }, expected)
      assert.ok(Object.isFrozen(snapshot), 'the snapshot is frozen')
    })
  }

  test(name('LSP-ST-01', 'settingsSnapshot reads the references at call time, and a taken snapshot does not follow later changes'), () => {
    const count = mutable(1)
    const config = { count }
    const first = settingsSnapshot(config)
    count.value = 2
    const second = settingsSnapshot(config)
    assert.equal(first.count, 1)
    assert.equal(second.count, 2)
  })

  test(name('LSP-EP-08', 'settingsSnapshot does not change the config it reads'), () => {
    const count = reference(3)
    const config = { count, mode: 'fast' }
    settingsSnapshot(config)
    assert.equal(config.count, count)
    assert.equal(Object.isFrozen(config), false)
    assert.deepEqual(Object.keys(config), ['count', 'mode'])
  })

  test(name('LSP-EP-09', 'settingsSnapshot is a new object each call'), () => {
    const config = { a: 1 }
    assert.notEqual(settingsSnapshot(config), settingsSnapshot(config))
  })

  test(name('LSP-UC-01', 'runWithSettings runs the body once as a child, with the child scope and a snapshot of the config'), async () => {
    const row = fakeRow()
    const seen = []
    await runWithSettings(row.ctx, { count: reference(3), mode: 'fast' }, (scope, settings) => { seen.push({ scope, settings }) })
    assert.equal(seen.length, 1)
    assert.equal(seen[0].scope.id, 'scope-1')
    assert.deepEqual({ ...seen[0].settings }, { count: 3, mode: 'fast' })
    assert.ok(Object.isFrozen(seen[0].settings))
    assert.deepEqual([row.childRestarts, row.rowRestarts], [0, 0])
  })

  test(name('LSP-UC-02', 'runWithSettings with an absent config runs the body over an empty snapshot'), async () => {
    const row = fakeRow()
    let settings
    await runWithSettings(row.ctx, undefined, (_scope, snapshot) => { settings = snapshot })
    assert.deepEqual({ ...settings }, {})
  })

  test(name('LSP-UC-03', 'runWithSettings listens for the volatile-update event and nothing else'), async () => {
    const row = fakeRow()
    await runWithSettings(row.ctx, {}, () => {})
    assert.deepEqual([...row.listeners.keys()], [LIVE_EVENT])
    assert.equal(row.listeners.get(LIVE_EVENT).length, 1)
  })

  test(name('LSP-ST-02', 'runWithSettings resolves only after an async first run settled'), async () => {
    const row = fakeRow()
    let finished = false
    await runWithSettings(row.ctx, {}, async () => { await row.settle(); finished = true })
    assert.equal(finished, true)
  })

  test(name('LSP-DT-01', 'a first run that throws rejects runWithSettings with that error'), async () => {
    const row = fakeRow()
    const failure = new Error('first run failed')
    await assert.rejects(runWithSettings(row.ctx, {}, () => { throw failure }), (error) => error === failure)
  })

  test(name('LSP-DT-02', 'a first run that rejects asynchronously rejects runWithSettings with that error'), async () => {
    const row = fakeRow()
    const failure = new Error('async failure')
    await assert.rejects(runWithSettings(row.ctx, {}, async () => { await row.settle(); throw failure }), (error) => error === failure)
  })

  test(name('LSP-ST-03', 'a volatile update restarts the child, which reads the latest settings; the row itself is not restarted'), async () => {
    const row = fakeRow()
    const count = mutable(1)
    const seen = []
    await runWithSettings(row.ctx, { count }, (_scope, settings) => { seen.push(settings.count) })
    count.value = 2
    row.emit(LIVE_EVENT)
    await row.settle()
    assert.deepEqual(row.order, ['child'])
    assert.deepEqual(seen, [1, 2])
  })

  test(name('LSP-ST-04', 'every volatile update re-runs the body once, in order'), async () => {
    const row = fakeRow()
    const count = mutable(1)
    const seen = []
    await runWithSettings(row.ctx, { count }, (_scope, settings) => { seen.push(settings.count) })
    for (const next of [2, 3]) { count.value = next; row.emit(LIVE_EVENT); await row.settle() }
    assert.deepEqual(seen, [1, 2, 3])
    assert.deepEqual([row.childRestarts, row.rowRestarts], [2, 0])
  })

  test(name('LSP-EP-10', 'an event other than the volatile update restarts nothing'), async () => {
    const row = fakeRow()
    await runWithSettings(row.ctx, {}, () => {})
    row.emit(OTHER_EVENT)
    await row.settle()
    assert.deepEqual([row.childRestarts, row.rowRestarts], [0, 0])
  })

  test(name('LSP-DT-03', 'a child restart that fails restarts the row, after the child'), async () => {
    const row = fakeRow({ childRestart: 'child failed' })
    await runWithSettings(row.ctx, {}, () => {})
    row.emit(LIVE_EVENT)
    await row.settle()
    assert.deepEqual(row.order, ['child', 'row'])
  })

  test(name('LSP-DT-04', 'a failing child restart and a failing row restart leave no unhandled rejection'), async (t) => {
    const row = fakeRow({ childRestart: 'child failed', rowRestart: 'row failed' })
    const unhandled = []
    const record = (reason) => unhandled.push(reason)
    process.on('unhandledRejection', record)
    t.after(() => process.off('unhandledRejection', record))
    await runWithSettings(row.ctx, {}, () => {})
    row.emit(LIVE_EVENT)
    await row.settle()
    assert.deepEqual(row.order, ['child', 'row'])
    assert.deepEqual(unhandled, [])
  })

  test(name('LSP-DT-05', 'a succeeding child restart never restarts the row'), async () => {
    const row = fakeRow({ rowRestart: 'row must not run' })
    await runWithSettings(row.ctx, {}, () => {})
    row.emit(LIVE_EVENT)
    await row.settle()
    assert.equal(row.rowRestarts, 0)
  })
}
