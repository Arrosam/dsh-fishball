/**
 * watchdog_session_start over tests/world.mjs and src/tools.js (requirement H; SESSION-PRESETS, the
 * user, 2026-11-30): dshConnectorSessions.start for the caller, whose afterManaged briefs the session
 * before its first message; session_start's own arguments (preset included) pass through unchanged
 * and its refusals keep their code. Techniques: UC, EP, DT.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CODE, TOOL } from '../src/constants.js'
import { watchdogTools } from '../src/tools.js'
import { ALLOW, CONFIG, MS, P, PURPOSE, Q, ROOT, watchdogWorld } from './world.mjs'

const START_ARGS = Object.freeze({ folder: '/work/login', title: 'Login fix', message: 'Fix the login bug', attachments: [] })
const startCall = (w, args = {}) => w.wd.call(TOOL.sessionStart, { ...START_ARGS, purpose: PURPOSE, ...args }, P)
/** A scripted start: manager(principalKey) manages ROOT, afterManaged runs, what Watchdog set up then is recorded. */
const startsWith = ({ managed = true, manager = (key) => key, answer = {} } = {}) => async (input, w) => {
  w.state.starts.push({ principalKey: input.principalKey, args: input.args })
  if (managed) w.state.manager = manager(input.principalKey)
  await input.afterManaged(ROOT, managed)
  w.state.duringStart = { claims: w.claims(), brief: w.store.get(ROOT), timers: [...w.timers.pending.values()] }
  return { ok: true, sessionId: ROOT, managed, running: true, ...answer }
}
const refusesWith = (code, message) => async (input, w) => { w.state.starts.push({ args: input.args }); return { ok: false, code, message } }
const startWorld = (t, start, verdicts) => watchdogWorld(t, { manager: undefined, start, verdicts })

test('UC: start(principalKey, args without purpose and scope); briefed inside afterManaged (stored, patrol armed, claimed) → {ok, data: start\'s fields + supervised: true}', async (t) => {
  const w = await startWorld(t, startsWith(), [ALLOW])
  const extra = { preset: 'fbtest-preset', model: 'fake/fbtest', reasoningEffort: 'high' }
  assert.deepEqual(await startCall(w, { scope: 'running the test suite', ...extra }), { ok: true, data: { sessionId: ROOT, managed: true, running: true, supervised: true } })
  assert.deepEqual(w.state.starts, [{ principalKey: P, args: { ...START_ARGS, ...extra } }])
  const { claims, brief, timers } = w.state.duringStart
  assert.deepEqual([claims, brief?.purpose, brief?.scope, brief?.principalKey, timers], [true, PURPOSE, 'running the test suite', P, [CONFIG.minCheckIntervalSeconds * MS]])
  // The session's very first permission request is judged against that brief.
  assert.deepEqual(await w.decide(), ALLOW)
  assert.ok([PURPOSE, 'running the test suite'].every((part) => w.state.calls[0].prompt.includes(part)), 'not judged against the brief')
})

test('EP: the start\'s optional fields pass through (titleError, workspaceError); no scope → scope ""; purpose trimmed as watchdog_brief trims it', async (t) => {
  const w = await startWorld(t, startsWith({ answer: { titleError: 'title-failed', workspaceError: 'workspace-failed' } }))
  const r = await startCall(w, { purpose: '  ' + PURPOSE + '  ' })
  assert.deepEqual(r, { ok: true, data: { sessionId: ROOT, managed: true, running: true, titleError: 'title-failed', workspaceError: 'workspace-failed', supervised: true } })
  assert.deepEqual(w.state.starts[0].args, START_ARGS, 'purpose or scope reached session_start')
  assert.deepEqual([w.store.get(ROOT).purpose, w.store.get(ROOT).scope], [PURPOSE, ''])
})

// DT: refused before session_start is called, or the brief does not take effect.
const NOT_SUPERVISED = Object.freeze([
  ...['', ' ', '\t\n  '].map((purpose) => ['purpose ' + JSON.stringify(purpose), startsWith(), { purpose }, { ok: false, code: CODE.emptyPurpose }, 0]),
  ['no start offered', undefined, {}, { ok: false, code: CODE.forbidden }, 0],
  ['no connector services', 'offline', {}, { ok: false, code: CODE.forbidden }, 0],
  ['afterManaged(…, managed: false)', startsWith({ managed: false }), {}, { ok: true, data: { sessionId: ROOT, managed: false, running: true, supervised: false } }, 1],
  ['managed by another principal', startsWith({ manager: () => Q }), {}, { ok: true, data: { sessionId: ROOT, managed: true, running: true, supervised: false } }, 1],
])
test('DT: empty purpose → empty-purpose, no start or services → forbidden (start not called); unmanaged or another manager → supervised: false; nothing briefed, claimed or armed', async (t) => {
  for (const [label, start, args, result, starts] of NOT_SUPERVISED) {
    const w = await startWorld(t, start === 'offline' ? startsWith() : start)
    if (start === 'offline') w.disconnect()
    assert.deepEqual(await startCall(w, args), result, label)
    assert.deepEqual([w.state.starts.length, w.store.get(ROOT), w.claims(), w.timers.pending.size], [starts, undefined, false, 0], label)
  }
})

// DT over session_start's refusal (an unknown preset is the connector's invalid-arguments) → the code kept, its message named.
const START_REFUSALS = Object.freeze([
  ['limit-exceeded', undefined, {}],
  ['invalid-arguments', 'Invalid arguments: preset: expected one of ["fbtest-main","fbtest-bare"]', { preset: 'fbtest-no-such-preset' }],
  ['forbidden', 'fbtest relative folder', {}],
])
test('DT: session_start refusals keep the code and the optional message; the arguments (an unknown preset too) reached start once; nothing is briefed', async (t) => {
  for (const [code, message, args] of START_REFUSALS) {
    const w = await startWorld(t, refusesWith(code, message))
    const r = await startCall(w, { scope: 'tests', ...args })
    assert.deepEqual(r, { ok: false, code, message: 'session_start refused: ' + code + (message ? ' (' + message + ')' : '') }, code)
    assert.deepEqual(w.state.starts.map((s) => s.args), [{ ...START_ARGS, ...args }], code)
    assert.deepEqual([w.store.get(ROOT), w.claims(), w.timers.pending.size], [undefined, false, 0], code)
  }
})

test('EP (SESSION-PRESETS): the input is session_start\'s properties (preset a string) plus purpose and scope; required = session_start\'s + purpose', () => {
  const string = { type: 'string' }
  const properties = { folder: string, title: string, message: string, attachments: { type: 'array', items: string }, model: string, reasoningEffort: string, preset: string }
  const required = ['folder', 'title', 'message', 'attachments']
  const definitions = watchdogTools(() => assert.fail('call reached'), { type: 'object', properties, required, additionalProperties: false })
  const def = definitions.find((d) => d.name === TOOL.sessionStart)
  assert.equal(def?.name, 'watchdog_session_start')
  assert.match(def.description, /\bpreset\b/)
  assert.ok(definitions.find((d) => d.name === TOOL.brief).description.includes(def.name))
  assert.deepEqual(def.inputSchema.properties, { ...properties, purpose: def.inputSchema.properties.purpose, scope: def.inputSchema.properties.scope })
  assert.deepEqual([def.inputSchema.properties.purpose.type, def.inputSchema.properties.scope.type], ['string', 'string'])
  assert.deepEqual([...def.inputSchema.required].sort(), [...required, 'purpose'].sort())
})
