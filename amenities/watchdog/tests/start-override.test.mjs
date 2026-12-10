/**
 * Watchdog's own session_start (docs/design/override-name-shadowing ARCH §4, PLAN §2.2 / Q7 / Q8;
 * relayed seam: createWatchdog(…).startShadow, a function of the connector's dshConnectorSessions
 * that returns the ContributedTool Watchdog registers through dshConnectorToolOverrides v2) over
 * tests/world.mjs. "Supervise new sessions" (superviseAllStarts true or unset) → a definition;
 * only an explicit false → none. The definition: name session_start; description =
 * startDescription + one Watchdog sentence; inputSchema = startInput verbatim; outputSchema =
 * startOutput plus a required boolean `supervised`; no codes; annotations not read-only, not
 * destructive, not idempotent, closed world. execute(args, {principal}) = sessions.start for
 * principal.key with args unchanged, whose afterManaged briefs a managed session exactly as
 * watchdog_brief would for that principal: purpose = the trimmed title and message joined by a
 * newline, cut to 500 code points (the last an ellipsis when cut), scope "". The answer: the start's
 * success fields unchanged plus supervised (true iff the brief took effect); a start refusal passes
 * through verbatim (K1 code, no "session_start refused:" wrapping). A brief that does not take
 * (unmanaged, another manager, an empty derived purpose, a refusal, a throw) never stops the start.
 * Techniques: Decision Table (setting → definition; start outcome × brief outcome → answer), Boundary
 * Value Analysis (purpose 499 / 500 / 501 code points, astral and BMP), EP (start refusal codes, a
 * stale defaultScope, optional answer fields), Use Case (a supervised start).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CODE, TOOL } from '../src/constants.js'
import { CONFIG, MS, P, PURPOSE, Q, ROOT, refusesWith, startRefusal, startsWith, watchdogWorld } from './world.mjs'

const SHADOW = Object.freeze({ name: 'session_start', supervised: 'supervised', purposeMax: 500, watchdog: /Watchdog/ })
const ELLIPSIS = '…'
const NEWLINE = '\n'
const START = Object.freeze({ folder: '/work/login', title: 'Login fix', message: 'Fix the login bug', attachments: Object.freeze([]) })
const NAMES = Object.freeze({ [P]: 'Ops', [Q]: 'Board' })
const string = Object.freeze({ type: 'string' })
const boolean = Object.freeze({ type: 'boolean' })
/** dshConnectorSessions' session_start members (sessions.d.ts), as fixture values; frozen as the connector freezes them. */
const deepFreeze = (value) => { if (value && typeof value === 'object') { Object.values(value).forEach(deepFreeze); Object.freeze(value) } return value }
const START_MEMBERS = deepFreeze({
  startInput: { type: 'object', properties: { folder: string, title: string, message: string, attachments: { type: 'array', items: string }, preset: string }, required: ['folder', 'title', 'message', 'attachments'], additionalProperties: false },
  startOutput: { type: 'object', properties: { sessionId: string, managed: boolean, running: boolean, titleError: string, workspaceError: string }, required: ['sessionId', 'managed', 'running'], additionalProperties: false },
  startDescription: 'fbtest: Start a new session in a folder with a first message.',
})
const ANNOTATIONS = Object.freeze({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false })
const derived = (title, message) => title + NEWLINE + message
/** A config that still carries the removed defaultScope (a profile saved before 2026-12-09). */
const stale = (scope) => ({ defaultScope: scope })
const points = (ch, count) => ch.repeat(count)

/** The definition Watchdog registers, over the world's sessions plus session_start's members. */
const shadowOf = (w) => w.wd.startShadow({ ...START_MEMBERS, ...w.sessions })
/** A world whose start is scripted by `start` and whose session nobody manages before it starts. */
const startWorld = (t, start, options = {}) => watchdogWorld(t, { manager: undefined, start, ...options })
/** The shadow called as the connector calls it for `principal` with `args`. */
const runShadow = (w, { principal = P, args = START } = {}) =>
  shadowOf(w).execute(structuredClone(args), { principal: { key: principal, name: NAMES[principal] }, signal: new AbortController().signal })
/** A success answer: the start's fields plus supervised. */
const supervisedAnswer = (supervised, fields = {}) => ({ ok: true, data: { sessionId: ROOT, managed: true, running: true, ...fields, [SHADOW.supervised]: supervised } })
/** Nothing briefed, claimed or armed. */
const assertUntouched = (w, label) => assert.deepEqual([w.store.get(ROOT), w.claims(), w.timers.pending.size], [undefined, false, 0], label)
/** The brief Watchdog's start (afterManaged) or a later call left, as [principalKey, purpose, scope, paused]. */
const briefOf = (w) => { const b = w.store.get(ROOT); return [b?.principalKey, b?.purpose, b?.scope, b?.paused] }

// DT: [label, config, defined].
const SETTINGS = Object.freeze([
  ['true', { superviseAllStarts: true }, true],
  ['unset (default on)', {}, true],
  ['undefined', { superviseAllStarts: undefined }, true],
  ['unset, a stale defaultScope', stale('tests only'), true],
  ['false', { superviseAllStarts: false }, false],
])
test('DT: superviseAllStarts true, unset or undefined → a session_start definition; only false → none', async (t) => {
  for (const [label, config, defined] of SETTINGS) {
    const w = await startWorld(t, startsWith(), { config })
    if (!defined) { assert.equal(w.wd.startShadow, undefined, label); continue }
    assert.equal(shadowOf(w)?.name, SHADOW.name, label)
  }
})

test('EP: the definition: session_start; startDescription + a Watchdog sentence; input = startInput verbatim; output = startOutput + required boolean supervised; no codes or limits; not read-only, destructive or idempotent, closed world', async (t) => {
  const def = shadowOf(await startWorld(t, startsWith()))
  assert.equal(def.name, SHADOW.name)
  assert.ok(def.description.startsWith(START_MEMBERS.startDescription), def.description)
  const sentence = def.description.slice(START_MEMBERS.startDescription.length)
  assert.match(sentence, SHADOW.watchdog)
  assert.deepEqual(def.inputSchema, START_MEMBERS.startInput)
  const { properties, required, ...rest } = def.outputSchema
  const { properties: startProperties, required: startRequired, ...startRest } = START_MEMBERS.startOutput
  assert.deepEqual(rest, startRest, 'the other members of startOutput are kept')
  assert.deepEqual(properties, { ...startProperties, [SHADOW.supervised]: properties[SHADOW.supervised] })
  assert.equal(properties[SHADOW.supervised]?.type, boolean.type)
  assert.deepEqual([...required].sort(), [...startRequired, SHADOW.supervised].sort())
  assert.ok(def.codes === undefined || def.codes.length === 0, 'codes: ' + JSON.stringify(def.codes))
  assert.equal(def.limits, undefined)
  assert.deepEqual(def.annotations, ANNOTATIONS)
  assert.equal(typeof def.execute, 'function')
})

test('UC: a managed start → start(principal.key, args unchanged, no purpose or scope); briefed inside afterManaged as watchdog_brief for that principal (purpose "<title>\\n<message>" trimmed, scope ""), claimed, patrol armed; → the start\'s fields + supervised: true', async (t) => {
  const w = await startWorld(t, startsWith())
  const args = { ...START, title: '  ' + START.title + ' ', message: '\t' + START.message + '  ', preset: 'fbtest-preset', model: 'fake/fbtest', reasoningEffort: 'high' }
  assert.deepEqual(await runShadow(w, { args }), supervisedAnswer(true))
  assert.deepEqual(w.state.starts, [{ principalKey: P, args }])
  const { claims, brief, timers } = w.state.duringStart
  assert.deepEqual([claims, brief?.principalKey, brief?.purpose, brief?.scope, brief?.paused, timers], [true, P, derived(START.title, START.message), '', false, [CONFIG.minCheckIntervalSeconds * MS]])
  // As a watchdog_brief brief: that manager's own tools now see it.
  assert.equal((await w.brief()).code, CODE.conflict)
  assert.equal((await w.call(TOOL.refine, { scope: 'x' })).ok, true)
})

test('UC: the call\'s principal is the one the session is started and briefed for (Q, not P)', async (t) => {
  const w = await startWorld(t, startsWith())
  assert.deepEqual(await runShadow(w, { principal: Q }), supervisedAnswer(true))
  assert.equal(w.state.starts[0].principalKey, Q)
  assert.equal(briefOf(w)[0], Q)
})

test('EP: the start\'s optional success fields (titleError, workspaceError) pass through unchanged beside supervised', async (t) => {
  const fields = { titleError: 'title-failed', workspaceError: 'workspace-failed' }
  const w = await startWorld(t, startsWith({ answer: fields }))
  assert.deepEqual(await runShadow(w), supervisedAnswer(true, fields))
})

test('EP: a config carrying a stale defaultScope (empty, blank, non-empty; switch unset or true) → scope "" always', async (t) => {
  for (const config of [stale(''), stale('   '), stale('  tests only  '), { superviseAllStarts: true, ...stale('Read files under /work') }]) {
    const w = await startWorld(t, startsWith(), { config })
    await runShadow(w)
    assert.equal(w.store.get(ROOT)?.scope, '', JSON.stringify(config))
  }
})

// BVA on the joined purpose's length in code points: [label, title, message, expected purpose].
const T = 't'
const astral = '😀'
const LENGTHS = Object.freeze([
  ['499 (max − 1)', T, points('m', SHADOW.purposeMax - 3), derived(T, points('m', SHADOW.purposeMax - 3))],
  ['500 (max)', T, points('m', SHADOW.purposeMax - 2), derived(T, points('m', SHADOW.purposeMax - 2))],
  ['501 (max + 1)', T, points('m', SHADOW.purposeMax - 1), derived(T, points('m', SHADOW.purposeMax - 3)) + ELLIPSIS],
  ['500 astral code points (1000 UTF-16 units)', astral, points(astral, SHADOW.purposeMax - 2), derived(astral, points(astral, SHADOW.purposeMax - 2))],
  ['501 astral code points', astral, points(astral, SHADOW.purposeMax - 1), derived(astral, points(astral, SHADOW.purposeMax - 3)) + ELLIPSIS],
  ['a long title alone fills it', points('a', SHADOW.purposeMax + 10), 'm', points('a', SHADOW.purposeMax - 1) + ELLIPSIS],
  ['padding is trimmed before counting (500 after trim)', '   ' + T, points('m', SHADOW.purposeMax - 2) + '   ', derived(T, points('m', SHADOW.purposeMax - 2))],
])
test('BVA: the brief\'s purpose is cut to 500 code points, its last one an ellipsis, only when longer; the start\'s args stay uncut', async (t) => {
  for (const [label, title, message, expected] of LENGTHS) {
    const w = await startWorld(t, startsWith())
    assert.deepEqual(await runShadow(w, { args: { ...START, title, message } }), supervisedAnswer(true), label)
    const purpose = w.store.get(ROOT)?.purpose
    assert.equal(purpose, expected, label)
    assert.ok([...purpose].length <= SHADOW.purposeMax, label + ': ' + [...purpose].length + ' code points')
    assert.deepEqual([w.state.starts[0].args.title, w.state.starts[0].args.message], [title, message], label)
  }
})

/**
 * Who logs a brief that did not take: Watchdog itself for a refused brief; for a throwing brief
 * Watchdog or the connector's start (sessions.d.ts: a throw from afterManaged is logged there).
 */
const LOGGED = Object.freeze({ no: 'no', watchdog: 'watchdog', either: 'either' })
const wasLogged = (w, logged) => (logged === LOGGED.watchdog ? w.logs.length > 0 : w.logs.length > 0 || (w.state.afterManagedErrors?.length ?? 0) > 0)
// DT: the session starts, the brief does not take: [label, start, args, prepare(w), managed, logged].
const BLANK = Object.freeze(['', ' ', '\t\n  '])
const UNSUPERVISED = Object.freeze([
  ['afterManaged(…, managed: false)', startsWith({ managed: false }), START, undefined, false, LOGGED.no],
  ['another principal manages the session (forbidden)', startsWith({ manager: () => Q }), START, undefined, true, LOGGED.watchdog],
  ['nobody manages the session (forbidden)', startsWith({ manager: () => undefined }), START, undefined, true, LOGGED.watchdog],
  ['Watchdog\'s connector services are down (forbidden)', startsWith(), START, (w) => w.disconnect(), true, LOGGED.watchdog],
  ...BLANK.map((blank) => ['empty derived purpose: title and message ' + JSON.stringify(blank), startsWith(), { ...START, title: blank, message: blank }, undefined, true, LOGGED.watchdog]),
  ['the brief throws', startsWith(), START, (w) => { w.state.managerError = new Error('fbtest managerOf failed') }, true, LOGGED.either],
])
test('DT: unmanaged, another or no manager, no services, an empty derived purpose (no empty-purpose refusal), a throwing brief → started once, answered with the start\'s fields + supervised: false; nothing briefed, claimed or armed; a failed brief is logged', async (t) => {
  for (const [label, start, args, prepare, managed, logged] of UNSUPERVISED) {
    const w = await startWorld(t, start)
    prepare?.(w)
    assert.deepEqual(await runShadow(w, { args }), supervisedAnswer(false, { managed }), label)
    assert.deepEqual(w.state.starts, [{ principalKey: P, args }], label)
    delete w.state.managerError
    assertUntouched(w, label)
    if (logged !== LOGGED.no) assert.ok(wasLogged(w, logged), label + ': the failed brief is logged')
  }
})

test('DT: the manager already briefed the session (conflict) → its brief stays as it was; started, supervised: false, logged', async (t) => {
  const w = await startWorld(t, startsWith({ manager: () => P }))
  w.state.manager = P
  assert.equal((await w.brief({ scope: 'mine' })).ok, true)
  const before = structuredClone(w.store.get(ROOT))
  const logged = w.logs.length
  assert.deepEqual(await runShadow(w), supervisedAnswer(false))
  assert.deepEqual(w.store.get(ROOT), before)
  assert.ok(w.logs.length > logged, 'the refused brief is logged')
})

test('DT: a brief of an earlier manager is replaced by the calling manager\'s, as watchdog_brief replaces it', async (t) => {
  const w = await startWorld(t, startsWith({ manager: () => P }), { manager: Q })
  assert.equal((await w.brief({}, Q)).ok, true)
  assert.deepEqual(await runShadow(w), supervisedAnswer(true))
  assert.deepEqual(briefOf(w), [P, derived(START.title, START.message), '', false])
  assert.notEqual(w.store.get(ROOT)?.purpose, PURPOSE)
})

// EP over the start's K1 refusal codes (sessions.d.ts): [code, message].
const START_REFUSALS = Object.freeze([
  ['invalid-arguments', 'Invalid arguments: folder: expected a non-empty string'],
  ['limit-exceeded', undefined],
  ['forbidden', 'fbtest relative folder'],
  ['unknown-session', undefined],
  ['invalid-decision', undefined],
  ['feature-off', undefined],
  ['too-large', undefined],
  ['operation-failed', undefined],
])
test('EP: a start refusal passes through verbatim ({ok: false, code, message?}: the K1 code kept, no "session_start refused:" wrapping); started once; nothing briefed', async (t) => {
  for (const [code, message] of START_REFUSALS) {
    const w = await startWorld(t, refusesWith(code, message))
    assert.deepEqual(await runShadow(w), startRefusal(code, message), code)
    assert.deepEqual(w.state.starts, [{ principalKey: P, args: START }], code)
    assertUntouched(w, code)
  }
})

test('DT: watchdog_session_start while the shadow is on (default) briefs once, with its own purpose and scope, not the derived one: one store write, as one watchdog_brief', async (t) => {
  const plain = await startWorld(t, undefined, { manager: P })
  assert.equal((await plain.brief()).ok, true)
  const w = await startWorld(t, startsWith())
  assert.equal(typeof w.wd.startShadow, 'function', 'harness: the shadow is on')
  const r = await w.wd.call(TOOL.sessionStart, { ...START, purpose: PURPOSE, scope: 'tests' }, P)
  assert.deepEqual(r, supervisedAnswer(true))
  assert.deepEqual(briefOf(w), [P, PURPOSE, 'tests', false])
  assert.equal(w.state.writes, plain.state.writes, 'store writes')
})