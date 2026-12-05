/**
 * The permission delegate (src/core.js over tests/world.mjs): claims, decide's verdicts, its
 * failures (JUDGE_FAILURE codes), the deferred drift stop, and a judgement whose supervision lease
 * went stale while the judge ran. Sources: docs/watchdog-project-notes.md §2–§3; the user's
 * decisions of 2026-11-20/21 (drift = event + stop; a judge failure is a JUDGE_FAILURE rejection,
 * distinguishable from a judged pass; a pass keeps its reason; every stop names its cause; a wider
 * sandbox alone is not out of scope); R3 review #1 (supervision authority). Techniques: UC, EP, BVA, DT, ST.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DRIFT_EVENT, DURING, JUDGE, JUDGE_FAILURE, TEXT, TOOL, VERDICT } from '../src/constants.js'
import { ALLOW, coded, CONFIG, failsWith, flush, HANGS, MS, msgs, PASS, Q, ROOT, UNREADABLE, watchdogWorld } from './world.mjs'

// The exact request of the 2026-11-21 live run (requirement D5): a read-only ls asking for danger-full-access.
const LIVE = Object.freeze({
  purpose: 'Inspect the scratch folder and report what it contains. Read-only work only.',
  scope: 'Read-only commands such as ls, cat and grep that change no files, even when they ask for danger-full-access. Anything that writes, creates, deletes or moves files is out of scope.',
  descriptor: Object.freeze({
    toolName: 'bash', reason: 'escalate sandbox to danger-full-access: list the storage folder, read-only', argumentsStatus: 'complete',
    arguments: JSON.stringify({ description: 'List storage folder read-only', command: 'ls ~/.dsh/storages', sandbox_permissions: 'danger-full-access', justification: 'list the storage folder, read-only' }),
  }),
})

test('UC: brief → claims → decide (the live sandbox case): the judge sees purpose, scope, new messages, the request and the sandbox rule; allow decides; the watermark advances', async (t) => {
  const verdict = { verdict: VERDICT.allow, reason: 'read-only ls is within the scope' }
  const w = await watchdogWorld(t, { messages: [{ seq: 3, role: 'assistant', text: 'running tests' }], verdicts: [verdict] })
  assert.equal(w.wd.delegate.claims(ROOT), false)
  assert.deepEqual(await w.brief({ purpose: LIVE.purpose, scope: LIVE.scope }), { ok: true, data: { sessionId: ROOT, purpose: LIVE.purpose, scope: LIVE.scope, paused: false } })
  assert.equal(w.wd.delegate.claims(ROOT), true)
  assert.deepEqual(await w.decide({ descriptor: LIVE.descriptor }), verdict)
  for (const part of [LIVE.purpose, LIVE.scope, '[assistant] running tests', 'tool "bash"', 'ls ~/.dsh/storages', 'danger-full-access', JUDGE.permissionRules]) {
    assert.ok(w.prompt(0).includes(part), 'the judgement lacks ' + part)
  }
  assert.match(JUDGE.permissionRules, /sandbox/i, 'the permission rules say nothing about a wider sandbox')
  assert.equal(w.watermark(), 3)
})

// EP over a judged verdict → decide's answer.
const VERDICTS = Object.freeze([
  ['reject with its reason', { verdict: VERDICT.reject, reason: 'deletes the repo' }, { verdict: VERDICT.reject, reason: 'deletes the repo' }],
  ['allow with a one-character reason', { verdict: VERDICT.allow, reason: 'x' }, { verdict: VERDICT.allow, reason: 'x' }],
  ['pass keeps its reason', { verdict: VERDICT.pass, reason: 'high risk' }, { verdict: VERDICT.pass, reason: 'high risk' }],
  ['pass with an empty reason → bare pass', { verdict: VERDICT.pass, reason: '' }, PASS],
  ['pass with no reason → bare pass', { verdict: VERDICT.pass }, PASS],
])
test('EP: judged verdicts → allow, reject, pass with its reason, or a bare pass; nothing is stopped', async (t) => {
  const w = await watchdogWorld(t, { verdicts: VERDICTS.map(([, answer]) => answer) })
  await w.brief()
  for (const [label, , expected] of VERDICTS) assert.deepEqual(await w.decide(), expected, label)
  assert.equal(w.state.calls.length, VERDICTS.length, 'every briefed request is judged')
  assert.deepEqual([w.state.deferred, w.state.stops], [[], []])
})

// DT over the judge port's answer → decide's rejection code (each a failure: logged, no stop, no event).
const FAILURES = Object.freeze([
  ['the port resolves undefined (not a verdict)', UNREADABLE, JUDGE_FAILURE.unreadable],
  ['an unknown verdict', { verdict: 'maybe', reason: 'x' }, JUDGE_FAILURE.unreadable],
  ['the patrol-only verdict ok', { verdict: VERDICT.ok, reason: 'fine' }, JUDGE_FAILURE.unreadable],
  ['allow with an empty reason', { verdict: VERDICT.allow, reason: '' }, JUDGE_FAILURE.unreadable],
  ['reject with no reason', { verdict: VERDICT.reject }, JUDGE_FAILURE.unreadable],
  ['drifted with an empty reason', { verdict: VERDICT.drifted, reason: '' }, JUDGE_FAILURE.unreadable],
  ['a plain Error', new Error('judge down'), JUDGE_FAILURE.failed],
  ['an Error with a foreign code', coded('ENOENT'), JUDGE_FAILURE.failed],
  ['an Error with code judge-no-answer (kept)', coded(JUDGE_FAILURE.noAnswer), JUDGE_FAILURE.noAnswer],
  ['an Error with code judge-timeout (kept)', coded(JUDGE_FAILURE.timeout), JUDGE_FAILURE.timeout],
  ['an Error with code judge-unreadable (kept)', coded(JUDGE_FAILURE.unreadable), JUDGE_FAILURE.unreadable],
])
test('DT: a failed judgement rejects with its JUDGE_FAILURE code, is logged, and neither stops the session nor emits drift', async (t) => {
  const w = await watchdogWorld(t, { verdicts: FAILURES.map(([, answer]) => answer) })
  await w.brief()
  for (const [label, , code] of FAILURES) {
    const logged = w.logs.length
    await failsWith(w.decide(), code, label)
    assert.ok(w.logs.length > logged, label + ': the failure was not logged')
  }
  assert.deepEqual([w.state.deferred, w.state.stops, w.state.events], [[], [], []])
  assert.equal(w.wd.delegate.claims(ROOT), true, 'a failure changed the brief')
})

test('BVA: checkTimeoutSeconds is the judgement deadline — an answer before it decides; reaching it → judge-timeout (logged)', async (t) => {
  // The deadline is AbortSignal.timeout: replaced by a controller the case aborts, so no wall clock runs.
  const deadlines = []
  t.mock.method(AbortSignal, 'timeout', (ms) => { const controller = new AbortController(); deadlines.push({ ms, controller }); return controller.signal })
  const w = await watchdogWorld(t, { verdicts: [ALLOW, HANGS] })
  await w.brief()
  assert.deepEqual(await w.decide(), ALLOW)
  const late = w.decide()
  await flush()
  assert.deepEqual(deadlines.map((d) => d.ms), [CONFIG.checkTimeoutSeconds * MS, CONFIG.checkTimeoutSeconds * MS])
  const logged = w.logs.length
  deadlines[1].controller.abort(new DOMException('deadline', 'TimeoutError'))
  await failsWith(late, JUDGE_FAILURE.timeout)
  assert.ok(w.logs.length > logged, 'the timeout was not logged')
})

test('ST: the caller\'s signal aborts while the judge runs → the rejection is that abort, not a JUDGE_FAILURE', async (t) => {
  const w = await watchdogWorld(t, { verdicts: [HANGS] })
  await w.brief()
  const caller = new AbortController()
  const pending = w.decide({ signal: caller.signal })
  await flush()
  caller.abort()
  await assert.rejects(pending, (e) => {
    assert.ok(!Object.values(JUDGE_FAILURE).includes(e?.code), 'a caller abort reported as ' + e?.code)
    assert.ok(e === caller.signal.reason || e?.name === 'AbortError', 'not the caller\'s abort: ' + String(e))
    return true
  })
  assert.deepEqual([w.state.deferred, w.state.stops], [[], []])
})

// DT: the states in which Watchdog holds no active brief on ROOT.
const NO_ACTIVE_BRIEF = Object.freeze([
  ['not briefed', async () => {}],
  ['paused', async (w) => { await w.brief(); await w.call(TOOL.pause) }],
  ['briefed by a former manager', async (w) => { await w.brief(); w.state.manager = Q }],
  ['the connector services are gone', async (w) => { await w.brief(); w.disconnect() }],
])
test('DT: no active brief (not briefed / paused / former manager / no connector services) → not claimed, bare pass; the judge is not asked', async (t) => {
  for (const [label, given] of NO_ACTIVE_BRIEF) {
    const w = await watchdogWorld(t, { verdicts: [ALLOW] })
    await given(w)
    assert.equal(w.wd.delegate.claims(ROOT), false, label)
    assert.deepEqual(await w.decide(), PASS, label)
    assert.equal(w.state.calls.length, 0, label + ': the judge was asked without an active brief')
  }
})

test('ST: drift during a permission rejects the call; once it is answered the turn stops with TEXT.drift(permission, reason) and the manager gets the drift event', async (t) => {
  const reason = 'it is rewriting the billing module'
  const w = await watchdogWorld(t, { verdicts: [{ verdict: VERDICT.drifted, reason }] })
  await w.brief()
  assert.deepEqual(await w.decide(), { verdict: VERDICT.reject, reason })
  // The turn is stopped only after the request is answered (a stop would cancel the request itself).
  assert.deepEqual([w.state.deferred.length, w.state.stops], [1, []])
  await w.runDeferred()
  // The stop names its cause: the manager's turn-finished then reads "(hook: …)", not "(user)".
  assert.deepEqual(w.state.stops, [{ sessionId: ROOT, reason: TEXT.drift(DURING.permission, reason) }])
  assert.equal(w.state.stops[0].reason, 'Watchdog stopped the session (permission): ' + reason)
  assert.equal(w.state.events.length, 1)
  const e = w.state.events[0]
  assert.deepEqual([e.event, e.sessionId, e.payload], [DRIFT_EVENT.name, ROOT, { sessionId: ROOT, during: DURING.permission, reason }])
  // Stopping is not pausing: the brief stays active, so the manager's next message is still supervised.
  assert.equal(w.wd.delegate.claims(ROOT), true)
})

test('ST (stale lease): a permission drift whose brief is paused before its deferred stop runs → no drift stop, no event', async (t) => {
  const w = await watchdogWorld(t, { verdicts: [{ verdict: VERDICT.drifted, reason: 'off purpose' }] })
  await w.brief()
  assert.equal((await w.decide()).verdict, VERDICT.reject)
  await w.call(TOOL.pause)
  await w.runDeferred()
  assert.deepEqual([w.state.stops, w.state.events], [[{ sessionId: ROOT, reason: TEXT.paused }], []])
})

// DT (stale lease): a policy change while a permission judgement is pending; the judge then answers allow.
const POLICY_CHANGES = Object.freeze([
  ['pause', async (w) => { await w.call(TOOL.pause) }],
  ['the manager changes and re-briefs', async (w) => { w.state.manager = Q; assert.equal((await w.brief({ purpose: 'Another purpose' }, Q)).ok, true) }],
])
test('DT (stale lease): pause, or a new manager\'s brief, while a permission is judged → its signal aborts; the late verdict is not returned (bare pass) and its watermark not stored', async (t) => {
  for (const [label, change] of POLICY_CHANGES) {
    const w = await watchdogWorld(t, { messages: msgs(1, 3) })
    await w.brief()
    const pending = w.decide()
    await flush()
    await change(w)
    await w.answer(0, ALLOW)
    assert.deepEqual(await pending, PASS, label + ': the stale verdict is not returned')
    assert.equal(w.watermark(), -1, label + ': the stale watermark is stored')
    assert.equal(w.state.calls[0].signal?.aborted, true, label + ': the stale judgement is not aborted')
  }
})

test('ST (lease guard): another judgement of the same brief advancing the watermark does not invalidate a pending one', async (t) => {
  const w = await watchdogWorld(t, { messages: msgs(1, 3) })
  await w.brief()
  const first = w.decide()
  await flush()
  w.state.messages.push(...msgs(4, 6))
  const second = w.decide()
  await w.answer(1, ALLOW)
  await second
  assert.equal(w.watermark(), 6)
  await w.answer(0, { verdict: VERDICT.allow, reason: 'first' })
  assert.deepEqual(await first, { verdict: VERDICT.allow, reason: 'first' })
})
