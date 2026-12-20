/**
 * Session activity (docs/design/sidebar-project-sessions): fishball-core's host projection row, the last-message
 * time of each Session that the Fishball page's Project sessions list orders by. Black-box, written from the
 * feature requirements (section A, the lead's relay 2026-12-20) alone: the module is loaded by its published
 * subpath `fishball-core/session-activity` and driven only through its exports; the patch and manifest are read
 * as DSH reads them (../tests/support/core-static.mjs). No expected value is read from the implementation.
 *
 * Techniques:
 * - EP: the module face (name, inject, apply, SESSION_ACTIVITY, lastMessageProjection) and the definition fields;
 * - decision table: event type (user/message, assistant/message, every other type) x surfaceOp (append,
 *   replace, absent) -> the event's time or the SAME state reference;
 * - BVA / EP of the schemas: null and finite numbers (0, negative, fractional, MAX_VALUE, MIN_VALUE) accepted
 *   unchanged; strings, NaN, +-Infinity, undefined, objects, arrays, booleans refused (throw);
 * - state transitions: init (null) -> first message -> later message -> compaction replace -> tool / turn events
 *   (unchanged) -> new message; apply(ctx) pending until register resolves; a rejected register rejects apply.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { coreManifest, corePatchRows, insertedRows } from './support/core-static.mjs'

/** The requirement's names and values. */
const SA = Object.freeze({
  module: 'fishball-core/session-activity',
  exportPath: './session-activity',
  exportTarget: './src/session/activity.js',
  row: Object.freeze({ id: 'fishball-core-session-activity', name: 'fishball-core/session-activity' }),
  key: 'fishballLastMessageAt',
  stateVersion: 1,
  inject: Object.freeze(['sessionProjections']),
  type: Object.freeze({ user: 'user/message', assistant: 'assistant/message' }),
  op: Object.freeze({ append: 'append' }),
})
/** Event types that are not messages of the owner or the model (DSH's session event vocabulary). */
const OTHER_TYPES = Object.freeze([
  'tool/result', 'tool/call', 'tool/ptc-dispatch', 'turn/start', 'turn/end', 'step/start', 'step/end', 'llm/retry',
  'system/message', 'developer/message', 'session/title', 'title/update', 'plugin:fishball/direct-reply',
  'plugin:fishball/task-answer-copy', 'plugin:fishball-taskboard/task', 'session/running',
])
/** Non-append surface markers: DSH's compaction replace, and none at all. */
const NON_APPEND = Object.freeze([
  Object.freeze(['replace (compaction)', Object.freeze({ op: 'replace', startSeq: 1, endSeq: 4 })]),
  Object.freeze(['replace string', 'replace']),
  Object.freeze(['absent', undefined]),
])
/** Prior states the fold may hold: none yet, an epoch time, the epoch itself. */
const STATES = Object.freeze([null, 1_766_000_000_000, 0])
const TIME = 1_766_200_000_123
const show = (v) => JSON.stringify(v)

const load = () => import(SA.module)
const definitionOf = async () => (await load()).lastMessageProjection()
/** One committed session event of DSH's shape (seq, time, type, data, surfaceOp when given). */
function event(type, time, surfaceOp, seq = 7) {
  const out = { type, seq, time, data: { turn: 1, step: 1, message: { id: 'fbtest-msg-' + seq, role: type.split('/')[0], content: [{ type: 'text', text: 'fbtest' }] } } }
  if (surfaceOp !== undefined) out.surfaceOp = surfaceOp
  return out
}
function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const tick = () => new Promise((resolve) => setImmediate(resolve))

// ------------------------------------------------------------------------------------------ module face
caseTest('SA-FACE-EP-01', 'exports', 'the module exports a string name, inject [\'sessionProjections\'], an async apply, a frozen SESSION_ACTIVITY whose key is fishballLastMessageAt and lastMessageProjection()', async () => {
  const mod = await load()
  assert.equal(typeof mod.name, 'string', 'name is a string')
  assert.ok(mod.name.length > 0, 'name is not empty')
  assert.deepEqual([...mod.inject], [...SA.inject], 'inject')
  assert.equal(typeof mod.apply, 'function', 'apply is a function')
  assert.ok(mod.SESSION_ACTIVITY && typeof mod.SESSION_ACTIVITY === 'object', 'SESSION_ACTIVITY is an object')
  assert.equal(Object.isFrozen(mod.SESSION_ACTIVITY), true, 'SESSION_ACTIVITY is frozen')
  assert.equal(mod.SESSION_ACTIVITY.key, SA.key, 'SESSION_ACTIVITY.key')
  assert.equal(typeof mod.lastMessageProjection, 'function', 'lastMessageProjection is a function')
})

caseTest('SA-FACE-EP-02', 'definition fields', 'the definition: key fishballLastMessageAt, stateVersion 1 (a non-negative integer), init/apply functions, stateSchema and wire.viewSchema with parse, wire.view a function, wire.summary absent or true', async () => {
  const def = await definitionOf()
  assert.equal(def.key, SA.key, 'key')
  assert.equal(Number.isInteger(def.stateVersion) && def.stateVersion >= 0, true, 'stateVersion is a non-negative integer: ' + show(def.stateVersion))
  assert.equal(def.stateVersion, SA.stateVersion, 'stateVersion')
  assert.equal(typeof def.init, 'function', 'init')
  assert.equal(typeof def.apply, 'function', 'apply')
  assert.equal(typeof def.stateSchema?.parse, 'function', 'stateSchema.parse')
  assert.ok(def.wire && typeof def.wire === 'object', 'wire is present (a client view)')
  assert.equal(typeof def.wire.view, 'function', 'wire.view')
  assert.equal(typeof def.wire.viewSchema?.parse, 'function', 'wire.viewSchema.parse')
  assert.ok(def.wire.summary === undefined || def.wire.summary === true, 'wire.summary is absent or true: ' + show(def.wire.summary))
  const again = await definitionOf()
  assert.equal(again.key, def.key, 'a second lastMessageProjection() has the same key')
})

// ------------------------------------------------------------------------------------------ apply(ctx)
caseTest('SA-APPLY-ST-01', 'registers once and awaits', 'apply(ctx) calls ctx.sessionProjections.register exactly once with the fishballLastMessageAt definition and stays pending until that registration resolves', async () => {
  const mod = await load()
  const calls = []
  const held = deferred()
  const ctx = { sessionProjections: { register(definition) { calls.push(definition); return held.promise } } }
  let settled = false
  const running = Promise.resolve(mod.apply(ctx)).then(() => { settled = true })
  for (let i = 0; i < 5; i += 1) await tick()
  assert.equal(calls.length, 1, 'register called once')
  assert.equal(calls[0]?.key, SA.key, 'the registered definition key')
  assert.equal(calls[0]?.stateVersion, SA.stateVersion, 'the registered definition stateVersion')
  assert.equal(typeof calls[0]?.apply, 'function', 'the registered definition folds')
  assert.equal(settled, false, 'apply resolved before the registration did (it must await it)')
  held.resolve({ stateOf() { return null }, readerFor() { return () => null }, async dispose() {} })
  await running
  assert.equal(settled, true, 'apply resolves after the registration')
  assert.equal(calls.length, 1, 'still exactly one register call')
})

caseTest('SA-APPLY-ST-02', 'register rejects', 'apply(ctx) awaits the registration, so a rejected register rejects apply (no silent success) after one call', async () => {
  const mod = await load()
  let calls = 0
  const ctx = { sessionProjections: { register() { calls += 1; return Promise.reject(new Error('fbtest: register refused')) } } }
  await assert.rejects(() => Promise.resolve(mod.apply(ctx)), /fbtest: register refused/)
  assert.equal(calls, 1, 'register called once')
})

// ------------------------------------------------------------------------------------------ init and fold
caseTest('SA-INIT-EP-01', 'no message yet', 'init(header, inherited) is null for an empty log and for a fork-inherited prefix (0, 1, 50 inherited events)', async () => {
  const def = await definitionOf()
  const header = { id: 'session-fbtest-activity', createdAt: TIME, cwd: '/tmp/fbtest' }
  for (const inherited of [0, 1, 50]) assert.equal(def.init(header, inherited), null, 'inherited ' + inherited)
})

for (const [label, type] of Object.entries(SA.type)) {
  caseTest('SA-FOLD-DT-01', label + ' append', 'a ' + type + ' event with surfaceOp append returns that event\'s time, whatever the prior state (null, a time, 0)', async () => {
    const def = await definitionOf()
    for (const prior of STATES) assert.equal(def.apply(prior, event(type, TIME, SA.op.append)), TIME, 'prior ' + show(prior))
  })
  for (const [opLabel, op] of NON_APPEND) {
    caseTest('SA-FOLD-DT-02', label + ' ' + opLabel, 'a ' + type + ' event with a non-append surfaceOp (' + opLabel + ') returns the SAME state', async () => {
      const def = await definitionOf()
      for (const prior of STATES) assert.ok(Object.is(def.apply(prior, event(type, TIME, op)), prior), 'prior ' + show(prior))
    })
  }
}

caseTest('SA-FOLD-DT-03', 'other event types', 'every other event type (tool, turn, step, system/developer messages, title, running and plugin:* records), appended or not, returns the SAME state', async () => {
  const def = await definitionOf()
  for (const type of OTHER_TYPES) {
    for (const op of [SA.op.append, undefined]) {
      for (const prior of STATES) assert.ok(Object.is(def.apply(prior, event(type, TIME, op)), prior), type + ' op ' + show(op) + ' prior ' + show(prior))
    }
  }
})

caseTest('SA-FOLD-BVA-01', 'event times', 'an appended message returns its own time at the boundaries: 0, 1, the prior time itself, an older time than the prior state (log order), a fractional and a very large epoch', async () => {
  const def = await definitionOf()
  const prior = 1_766_000_000_000
  for (const time of [0, 1, prior, prior - 1, prior + 1, 1_766_000_000_000.5, 8_640_000_000_000_000]) {
    assert.equal(def.apply(prior, event(SA.type.user, time, SA.op.append)), time, 'user time ' + time)
    assert.equal(def.apply(prior, event(SA.type.assistant, time, SA.op.append)), time, 'assistant time ' + time)
  }
})

caseTest('SA-FOLD-ST-01', 'a session log', 'folding a log: init null -> turn/start null -> owner prompt t1 -> tool events t1 -> reply t2 -> compaction replace t2 -> background reminder (user/message) t3 -> title / plugin records t3 -> reply t4', async () => {
  const def = await definitionOf()
  const log = [
    [event('turn/start', 10, undefined, 1), null],
    [event(SA.type.user, 100, SA.op.append, 2), 100],
    [event('tool/call', 150, undefined, 3), 100],
    [event('tool/result', 160, SA.op.append, 4), 100],
    [event(SA.type.assistant, 200, SA.op.append, 5), 200],
    [event(SA.type.assistant, 300, { op: 'replace', startSeq: 2, endSeq: 5 }, 6), 200],
    [event(SA.type.user, 310, { op: 'replace', startSeq: 2, endSeq: 5 }, 7), 200],
    [event('turn/end', 320, undefined, 8), 200],
    [event(SA.type.user, 400, SA.op.append, 9), 400],
    [event('session/title', 450, undefined, 10), 400],
    [event('plugin:fishball/direct-reply', 460, undefined, 11), 400],
    [event(SA.type.assistant, 500, SA.op.append, 12), 500],
  ]
  let state = def.init({ id: 'session-fbtest-activity' }, 0)
  assert.equal(state, null, 'init')
  for (const [e, expected] of log) {
    state = def.apply(state, e)
    assert.equal(state, expected, 'after seq ' + e.seq + ' ' + e.type + ' ' + show(e.surfaceOp))
  }
})

// ------------------------------------------------------------------------------------------ wire and schemas
caseTest('SA-WIRE-EP-01', 'view', 'wire.view(state) returns the state value: null and epoch times unchanged', async () => {
  const def = await definitionOf()
  for (const state of [null, 0, 1, TIME, 1_766_000_000_000.5]) assert.ok(Object.is(def.wire.view(state), state), 'view ' + show(state))
})

const ACCEPTED = Object.freeze([null, 0, -1, 1, 1.5, TIME, Number.MAX_VALUE, Number.MIN_VALUE, -Number.MAX_VALUE])
const REFUSED = Object.freeze([
  ['a numeric string', '1766200000123'], ['an empty string', ''], ['NaN', Number.NaN], ['Infinity', Number.POSITIVE_INFINITY],
  ['-Infinity', Number.NEGATIVE_INFINITY], ['undefined', undefined], ['an object', {}], ['an object with a time', { time: TIME }],
  ['an array', [TIME]], ['true', true], ['false', false], ['a bigint', 1n],
])
for (const which of ['stateSchema', 'viewSchema']) {
  const schemaOf = (def) => (which === 'stateSchema' ? def.stateSchema : def.wire.viewSchema)
  caseTest('SA-SCHEMA-BVA-01', which + ' accepts', which + '.parse accepts null and finite numbers (0, negative, fractional, MAX_VALUE, MIN_VALUE) and returns them unchanged', async () => {
    const schema = schemaOf(await definitionOf())
    for (const value of ACCEPTED) assert.ok(Object.is(schema.parse(value), value), which + ' ' + show(value))
  })
  caseTest('SA-SCHEMA-EP-01', which + ' refuses', which + '.parse throws for strings, NaN, +-Infinity, undefined, objects, arrays, booleans and bigints', async () => {
    const schema = schemaOf(await definitionOf())
    for (const [label, value] of REFUSED) assert.throws(() => schema.parse(value), undefined, which + ' accepted ' + label)
  })
}

// ------------------------------------------------------------------------------------------ publication
caseTest('SA-PKG-EP-01', 'manifest export', 'package fishball-core exports ./session-activity as ./src/session/activity.js', () => {
  const manifest = coreManifest()
  assert.equal(manifest.exports?.[SA.exportPath], SA.exportTarget)
})

caseTest('SA-PKG-EP-02', 'patch row', 'core\'s cordis.patch.yml (as DSH parses it) inserts exactly one row { id: fishball-core-session-activity, name: fishball-core/session-activity }', async () => {
  const rows = insertedRows(await corePatchRows()).filter((r) => r?.id === SA.row.id)
  assert.equal(rows.length, 1, 'rows with the id: ' + show(rows))
  assert.equal(rows[0].name, SA.row.name, 'row name')
  assert.notEqual(rows[0].disabled, true, 'the row is not disabled')
})
