/**
 * watchdog_session_start (requirement H; SESSION-PRESETS, the user, 2026-11-30) over src/core.js,
 * src/tools.js and tests/world.mjs: the connector's dshConnectorSessions.start for the caller, whose
 * afterManaged briefs the session before its first message; session_start's own arguments (preset
 * included) pass through unchanged and its refusals keep their code. Techniques: UC, EP, DT.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CODE, TOOL } from '../src/constants.js'
import { watchdogTools } from '../src/tools.js'
import { CONFIG, MS, P, PURPOSE, Q, ROOT, watchdogWorld } from './world.mjs'

const START_ARGS = Object.freeze({ folder: '/work/login', title: 'Login fix', message: 'Fix the login bug', attachments: [] })
const PRESET = 'fbtest-preset'
/** watchdog_session_start as P calls it. */
const startCall = (w, args = {}) => w.wd.call(TOOL.sessionStart, { ...START_ARGS, purpose: PURPOSE, ...args }, P)
/**
 * A scripted dshConnectorSessions.start: records its input, makes manager(principalKey) manage
 * ROOT (as the connector does before afterManaged), awaits afterManaged(ROOT, managed) and records
 * what Watchdog had set up at that moment, then answers {ok, sessionId, managed, running, ...answer}.
 */
const startsWith = ({ managed = true, manager = (key) => key, answer = {} } = {}) => async (input, w) => {
  w.state.starts.push({ principalKey: input.principalKey, args: { ...input.args }, afterManaged: typeof input.afterManaged })
  if (managed) w.state.manager = manager(input.principalKey)
  await input.afterManaged?.(ROOT, managed)
  const brief = w.store.get(ROOT)
  w.state.duringStart = { claims: w.wd.delegate.claims(ROOT), brief: brief && { ...brief }, timers: w.timers.delays() }
  return { ok: true, sessionId: ROOT, managed, running: true, ...answer }
}
/** A scripted start that refuses with code (and message) before anything is created. */
const refusesWith = (code, message) => async (input, w) => {
  w.state.starts.push({ principalKey: input.principalKey, args: { ...input.args } })
  return { ok: false, code, ...(message === undefined ? {} : { message }) }
}
const startWorld = (t, start, options) => watchdogWorld(t, { manager: undefined, start, ...options })

test('UC: watchdog_session_start → start(principalKey, args without purpose and scope); briefed inside afterManaged (brief stored, patrol armed, delegate claims) → {ok, data: start\'s fields + supervised: true}', async (t) => {
  const w = await startWorld(t, startsWith())
  const r = await startCall(w, { scope: 'running the test suite', preset: PRESET, model: 'fake/fbtest', reasoningEffort: 'high' })
  assert.deepEqual(w.state.starts, [{ principalKey: P, args: { ...START_ARGS, preset: PRESET, model: 'fake/fbtest', reasoningEffort: 'high' }, afterManaged: 'function' }])
  assert.deepEqual(r, { ok: true, data: { sessionId: ROOT, managed: true, running: true, supervised: true } })
  // Inside afterManaged (before the first message): the brief already holds.
  const during = w.state.duringStart
  assert.equal(during.claims, true, 'the delegate did not claim the session inside afterManaged')
  assert.deepEqual([during.brief?.purpose, during.brief?.scope, during.brief?.principalKey], [PURPOSE, 'running the test suite', P])
  assert.deepEqual(during.timers, [CONFIG.minCheckIntervalSeconds * MS], 'the patrol was not armed')
})

test('EP: the start\'s optional fields pass through (titleError, workspaceError); no scope → the brief\'s scope is ""; purpose is trimmed as watchdog_brief trims it', async (t) => {
  const w = await startWorld(t, startsWith({ answer: { titleError: 'title-failed', workspaceError: 'workspace-failed' } }))
  const r = await startCall(w, { purpose: '  ' + PURPOSE + '  ' })
  assert.deepEqual(r, { ok: true, data: { sessionId: ROOT, managed: true, running: true, titleError: 'title-failed', workspaceError: 'workspace-failed', supervised: true } })
  assert.deepEqual(w.state.starts[0].args, START_ARGS, 'purpose or scope reached session_start')
  assert.deepEqual([w.store.get(ROOT).purpose, w.store.get(ROOT).scope], [PURPOSE, ''])
})

// DT: refused before session_start is called (an empty purpose; no start to call).
const BEFORE_START = Object.freeze([
  ...['', ' ', '\t\n  '].map((purpose) => ['purpose ' + JSON.stringify(purpose), startsWith(), (w) => startCall(w, { purpose }), CODE.emptyPurpose]),
  ['a dshConnectorSessions without start', undefined, (w) => startCall(w), CODE.forbidden],
  ['no connector services', startsWith(), (w) => { w.disconnect(); return startCall(w) }, CODE.forbidden],
])
test('DT: an empty or whitespace purpose → empty-purpose; no start or no connector services → forbidden; start is not called and nothing is briefed', async (t) => {
  for (const [label, start, call, code] of BEFORE_START) {
    const w = await startWorld(t, start)
    assert.deepEqual(await call(w), { ok: false, code }, label)
    assert.deepEqual(w.state.starts, [], label)
    assert.equal(w.store.get(ROOT), undefined, label)
  }
})

// DT over afterManaged's outcome → the brief does not take effect.
const UNSUPERVISED = Object.freeze([
  ['afterManaged(sessionId, managed: false)', { managed: false }, { sessionId: ROOT, managed: false, running: true, supervised: false }],
  ['managed, but by another principal when afterManaged runs', { manager: () => Q }, { sessionId: ROOT, managed: true, running: true, supervised: false }],
])
test('DT: unmanaged, or managed by another principal → {ok, data: {…, supervised: false}}; nothing claimed, no patrol', async (t) => {
  for (const [label, script, data] of UNSUPERVISED) {
    const w = await startWorld(t, startsWith(script))
    assert.deepEqual(await startCall(w, { scope: 'tests' }), { ok: true, data }, label)
    assert.equal(w.store.get(ROOT), undefined, label + ': an unsupervised session was briefed')
    assert.equal(w.wd.delegate.claims(ROOT), false, label)
    assert.equal(w.timers.pending.size, 0, label + ': a patrol was armed for an unsupervised session')
  }
})

// DT over session_start's refusal → watchdog_session_start's refusal (the code kept, its message
// named); the unknown preset comes back as the connector's invalid-arguments refusal.
const START_REFUSALS = Object.freeze([
  ['limit-exceeded', undefined, {}],
  ['invalid-arguments', 'Invalid arguments: preset: expected one of ["fbtest-main","fbtest-bare"]', { preset: 'fbtest-no-such-preset' }],
  ['forbidden', 'fbtest relative folder', {}],
])
test('DT: session_start refusals keep the code and the optional connector message; the arguments (an unknown preset too) reached start once; nothing is briefed', async (t) => {
  for (const [code, message, args] of START_REFUSALS) {
    const w = await startWorld(t, refusesWith(code, message))
    const r = await startCall(w, { scope: 'tests', ...args })
    const suffix = message === undefined ? '' : ' (' + message + ')'
    assert.deepEqual(r, { ok: false, code, message: 'session_start refused: ' + code + suffix }, code)
    assert.deepEqual(w.state.starts.map((s) => s.args), [{ ...START_ARGS, ...args }], code + ': start was not called once with the arguments')
    assert.equal(w.store.get(ROOT), undefined, code + ': briefed after a refusal')
    assert.equal(w.wd.delegate.claims(ROOT), false, code)
    assert.equal(w.timers.pending.size, 0, code)
  }
})

/** A session_start input schema as the connector publishes it (fixture restating K1's shape: four required, three optional). */
const START_INPUT = Object.freeze({
  type: 'object',
  properties: Object.freeze({
    folder: Object.freeze({ type: 'string' }), title: Object.freeze({ type: 'string' }), message: Object.freeze({ type: 'string' }),
    attachments: Object.freeze({ type: 'array', items: Object.freeze({ type: 'string' }) }),
    model: Object.freeze({ type: 'string' }), reasoningEffort: Object.freeze({ type: 'string' }), preset: Object.freeze({ type: 'string' }),
  }),
  required: Object.freeze(['folder', 'title', 'message', 'attachments']),
  additionalProperties: false,
})
test('EP (SESSION-PRESETS): watchdog_session_start\'s input has session_start\'s properties (preset included, as a string) plus purpose and scope; required = session_start\'s + purpose; preset optional', () => {
  const definitions = watchdogTools(() => { throw new Error('harness: call reached') }, START_INPUT)
  const def = definitions.find((d) => d.name === TOOL.sessionStart)
  assert.ok(def, 'no watchdog_session_start definition')
  assert.equal(def.name, 'watchdog_session_start')
  assert.match(def.description, /\bpreset\b/)
  assert.ok(definitions.find((d) => d.name === TOOL.brief).description.includes(def.name))
  const schema = def.inputSchema
  for (const [key, node] of Object.entries(START_INPUT.properties)) assert.deepEqual(schema.properties?.[key], node, key)
  for (const key of ['purpose', 'scope']) assert.equal(schema.properties?.[key]?.type, 'string', key)
  assert.deepEqual([...schema.required].sort(), [...START_INPUT.required, 'purpose'].sort())
  assert.equal(schema.required.includes('preset'), false, 'preset became required')
})
