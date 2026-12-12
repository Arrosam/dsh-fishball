/**
 * Review Issue 2 (HIGH): a judge 'allow' never auto-approves a call for a brief with no approvable
 * scope. Watchdog is the permission delegate of the sessions it supervises (sessions.d.ts: 'allow'
 * decides one call, 'pass' hands the request to the manager). A session started through Watchdog's
 * session_start (superviseAllStarts unset or true) is briefed with an empty scope. At the decision
 * boundary, when the brief's scope is empty or whitespace-only, the judge's 'allow' becomes 'pass';
 * 'reject' and 'drifted' (reject + deferred stop + drift event) are unchanged; a non-empty scope
 * lets 'allow' through with its reason. superviseAllStarts: false leaves session_start the plain
 * built-in: nothing is briefed, Watchdog approves nothing. Techniques: Use Case, Decision Table
 * (setting × scope × judge verdict → delegate answer), Equivalence Partitions (empty / blank /
 * non-empty scope), Boundary Values (zero vs one non-space character), State Transitions (refine
 * non-empty → empty → non-empty → blank).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DRIFT_EVENT, TOOL, VERDICT } from '../src/constants.js'
import { P, PASS, ROOT, startsWith, watchdogWorld } from './world.mjs'

const { allow, reject, pass, drifted } = VERDICT

const FIXTURE = Object.freeze({
  start: Object.freeze({ folder: '/work/login', title: 'Login fix', message: 'Fix the login bug', attachments: Object.freeze([]) }),
  /** dshConnectorSessions' session_start members the shadow wraps (sessions.d.ts), as fixture values. */
  startMembers: Object.freeze({
    startInput: Object.freeze({ type: 'object', properties: Object.freeze({}), additionalProperties: false }),
    startOutput: Object.freeze({ type: 'object', properties: Object.freeze({}), required: Object.freeze([]) }),
    startDescription: 'fbtest: Start a new session in a folder with a first message.',
  }),
  principalName: 'Ops',
  scope: Object.freeze({
    empty: '',
    oneSpace: ' ',
    blank: '   ',
    blankMixed: ' \t\n ',
    single: 'x',
    singlePadded: '  x  ',
    readOnly: 'Read-only commands such as ls, cat and grep that change no files.',
  }),
  allowReason: 'read-only ls is within the scope',
  rejectReason: 'deletes the repository',
  driftReason: 'it is rewriting the billing module',
  passReason: 'high risk',
  supervisedField: 'supervised',
  driftDuring: 'permission',
})

const SETTING = Object.freeze({
  unset: Object.freeze({}),
  undefined: Object.freeze({ superviseAllStarts: undefined }),
  on: Object.freeze({ superviseAllStarts: true }),
  off: Object.freeze({ superviseAllStarts: false }),
})

const ALLOWED = Object.freeze({ verdict: allow, reason: FIXTURE.allowReason })
const REJECTED = Object.freeze({ verdict: reject, reason: FIXTURE.rejectReason })
const DRIFTED = Object.freeze({ verdict: drifted, reason: FIXTURE.driftReason })
const PASSED = Object.freeze({ verdict: pass, reason: FIXTURE.passReason })

/** A world whose session nobody manages until the scripted start makes P its manager. */
const startWorld = (t, config, verdicts = []) => watchdogWorld(t, { manager: undefined, start: startsWith(), config, verdicts })

/** Watchdog's session_start shadow called as the connector calls it for P. */
const runShadow = (w) => w.wd.startShadow({ ...FIXTURE.startMembers, ...w.sessions })
  .execute(structuredClone(FIXTURE.start), { principal: { key: P, name: FIXTURE.principalName }, signal: new AbortController().signal })

/** A session started through Watchdog's session_start; asserts it is supervised with an empty scope. */
async function supervisedStart(t, config, verdicts, label) {
  const w = await startWorld(t, config, verdicts)
  assert.equal(typeof w.wd.startShadow, 'function', label + ': the session_start shadow is defined')
  const answer = await runShadow(w)
  assert.equal(answer.ok, true, label + ': ' + JSON.stringify(answer))
  assert.equal(answer.data[FIXTURE.supervisedField], true, label + ': supervised')
  assert.equal(w.store.get(ROOT)?.scope, FIXTURE.scope.empty, label + ': scope')
  assert.equal(w.claims(), true, label + ': claimed')
  return w
}

/** A session P briefed with watchdog_brief and the given scope. */
async function briefedWith(t, scope, verdicts) {
  const w = await watchdogWorld(t, { verdicts })
  assert.equal((await w.brief({ scope })).ok, true, 'brief with scope ' + JSON.stringify(scope))
  return w
}

/** The delegate's answer is a pass (the manager decides), never an allow. */
const assertPass = (answer, label) => {
  assert.notEqual(answer?.verdict, allow, label + ': the delegate must not allow: ' + JSON.stringify(answer))
  assert.equal(answer?.verdict, pass, label + ': ' + JSON.stringify(answer))
}
const assertAllowed = (answer, label) => assert.deepEqual(answer, ALLOWED, label)

/** Everything a decision changed: its answer, the deferred stop, the stops and drift events, the claim. */
async function decideFully(w) {
  const answer = await w.decide()
  const deferred = w.state.deferred.length
  await w.runDeferred()
  return { answer, deferred, stops: w.state.stops, events: w.state.events.map((e) => [e.event, e.sessionId, e.payload]), claims: w.claims() }
}

// UC / EP over the default-on settings: session_start → supervised, empty scope → allow becomes pass.
const DEFAULT_ON = Object.freeze([
  ['superviseAllStarts unset (default on)', SETTING.unset],
  ['superviseAllStarts undefined', SETTING.undefined],
  ['superviseAllStarts true', SETTING.on],
])
test('UC: session_start with superviseAllStarts unset (or undefined / true) → supervised with an empty scope; the judge answers allow → the delegate answers pass; nothing is stopped or emitted', async (t) => {
  for (const [label, config] of DEFAULT_ON) {
    const w = await supervisedStart(t, config, [ALLOWED], label)
    assertPass(await w.decide(), label)
    await w.runDeferred()
    assert.deepEqual([w.state.stops, w.state.events, w.claims()], [[], [], true], label)
  }
})

test('DT: superviseAllStarts false → no session_start shadow; the plain built-in start briefs nothing; a permission request is not approved by Watchdog (pass, the judge is not asked)', async (t) => {
  const w = await startWorld(t, SETTING.off, [ALLOWED])
  assert.equal(w.wd.startShadow, undefined, 'session_start stays the plain built-in')
  // The plain built-in start: the connector starts and manages the session; Watchdog is not involved.
  const started = await w.sessions.start({ principalKey: P, args: structuredClone(FIXTURE.start), afterManaged: async () => {} })
  assert.equal(started.ok, true)
  assert.deepEqual([w.store.get(ROOT), w.claims()], [undefined, false], 'not briefed, not claimed')
  assertPass(await w.decide(), 'opt-out')
  assert.equal(w.state.calls.length, 0, 'the judge is not asked')
})

// ST: [label, scope to refine to (null: none), expectation of the delegate's answer to a judge allow].
const REFINES = Object.freeze([
  ['briefed with a non-empty scope', null, assertAllowed],
  ['refined to an empty scope', FIXTURE.scope.empty, assertPass],
  ['refined back to a non-empty scope', FIXTURE.scope.readOnly, assertAllowed],
  ['refined to a whitespace-only scope', FIXTURE.scope.blank, assertPass],
  ['refined to a mixed-whitespace scope', FIXTURE.scope.blankMixed, assertPass],
])
test('ST: a non-empty scope lets allow through with its reason; refine to "" → pass; refine back → allow; refine to whitespace-only → pass', async (t) => {
  const w = await briefedWith(t, FIXTURE.scope.readOnly, REFINES.map(() => ALLOWED))
  for (const [label, scope, expect] of REFINES) {
    if (scope !== null) assert.equal((await w.call(TOOL.refine, { scope })).ok, true, label + ': refine accepted')
    expect(await w.decide(), label)
  }
  assert.deepEqual([w.state.stops, w.state.events, w.claims()], [[], [], true])
})

test('ST: a session started through session_start (empty scope) and then refined to a non-empty scope → allow passes through with its reason', async (t) => {
  const w = await supervisedStart(t, SETTING.unset, [ALLOWED, ALLOWED], 'unset')
  assertPass(await w.decide(), 'before the refine')
  assert.equal((await w.call(TOOL.refine, { scope: FIXTURE.scope.readOnly })).ok, true)
  assertAllowed(await w.decide(), 'after the refine')
})

// DT: empty-or-blank scope × reject / drifted → exactly what a non-empty scope produces.
const EMPTY_SCOPES = Object.freeze([
  ['session_start (scope "")', (t, verdicts) => supervisedStart(t, SETTING.unset, verdicts, 'session_start')],
  ['brief with scope ""', (t, verdicts) => briefedWith(t, FIXTURE.scope.empty, verdicts)],
  ['brief with a whitespace-only scope', (t, verdicts) => briefedWith(t, FIXTURE.scope.blank, verdicts)],
])
const PRESERVED = Object.freeze([
  ['reject', REJECTED, { answer: REJECTED, deferred: 0, stopped: [], events: [], claims: true }],
  ['drifted', DRIFTED, {
    answer: { verdict: reject, reason: FIXTURE.driftReason },
    deferred: 1,
    stopped: [ROOT],
    events: [[DRIFT_EVENT.name, ROOT, { sessionId: ROOT, during: FIXTURE.driftDuring, reason: FIXTURE.driftReason }]],
    claims: true,
  }],
])
test('DT: with an empty or whitespace-only scope, reject keeps its reason and drifted still rejects, stops the session once answered and sends the drift event — the same as with a non-empty scope', async (t) => {
  for (const [verdictLabel, verdict, expected] of PRESERVED) {
    const baseline = await decideFully(await briefedWith(t, FIXTURE.scope.readOnly, [verdict]))
    assert.deepEqual(
      [baseline.answer, baseline.deferred, baseline.stops.map((s) => s.sessionId), baseline.events, baseline.claims],
      [expected.answer, expected.deferred, expected.stopped, expected.events, expected.claims],
      verdictLabel + ': baseline (non-empty scope)')
    for (const [scopeLabel, make] of EMPTY_SCOPES) {
      const label = scopeLabel + ' × ' + verdictLabel
      const outcome = await decideFully(await make(t, [verdict]))
      assert.deepEqual(outcome, baseline, label + ': as with a non-empty scope')
      if (verdict === DRIFTED) assert.ok(outcome.stops[0]?.reason?.includes(FIXTURE.driftReason), label + ': the stop names its cause')
    }
  }
})

test('DT: with an empty scope a judge pass stays the same pass (reason kept)', async (t) => {
  const w = await supervisedStart(t, SETTING.unset, [PASSED], 'unset')
  assert.deepEqual(await w.decide(), PASSED)
})

// BVA on the scope's non-space content: 0 characters → pass; 1 character → allow.
const BOUNDARY = Object.freeze([
  ['"" (0 characters)', FIXTURE.scope.empty, false],
  ['" " (one space, 0 non-space)', FIXTURE.scope.oneSpace, false],
  ['spaces only', FIXTURE.scope.blank, false],
  ['"x" (one non-space character)', FIXTURE.scope.single, true],
  ['one non-space character, padded', FIXTURE.scope.singlePadded, true],
])
test('BVA: a scope with no non-space character turns allow into pass; a single non-space character still allows (reason kept)', async (t) => {
  for (const [label, scope, allows] of BOUNDARY) {
    const w = await briefedWith(t, scope, [ALLOWED])
    const answer = await w.decide()
    if (allows) assertAllowed(answer, label)
    else assertPass(answer, label)
  }
})

test('EP: an unbriefed session still answers the bare pass without asking the judge', async (t) => {
  const w = await watchdogWorld(t, { verdicts: [ALLOWED] })
  assert.deepEqual([await w.decide(), w.state.calls.length], [PASS, 0])
})
