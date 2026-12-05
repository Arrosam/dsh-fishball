/**
 * The permission delegate over tests/world.mjs: claims, verdicts, JUDGE_FAILURE rejections, the
 * deferred drift stop and stale leases. Sources: watchdog-project-notes §2–§3; the user, 2026-11-20/21
 * (drift = event + stop; a failure is distinguishable from a pass; every stop names its cause; a
 * wider sandbox alone is not out of scope); R3 review #1. Techniques: UC, EP, BVA, DT, ST.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DRIFT_EVENT, JUDGE, JUDGE_FAILURE, TEXT, TOOL, VERDICT } from '../src/constants.js'
import { ALLOW, CONFIG, failsWith, flush, HANGS, MS, msgs, PASS, Q, ROOT, UNREADABLE, watchdogWorld } from './world.mjs'

const coded = (code) => Object.assign(new Error(code), { code })
const { allow, reject, pass, ok, drifted } = VERDICT

test('UC: brief → claims → decide (the 2026-11-21 live sandbox request): the judge sees purpose, scope, new messages, the request and the sandbox rule; allow decides; the watermark advances', async (t) => {
  const purpose = 'Inspect the scratch folder and report what it contains. Read-only work only.'
  const scope = 'Read-only commands such as ls, cat and grep that change no files, even when they ask for danger-full-access.'
  const verdict = { verdict: allow, reason: 'read-only ls is within the scope' }
  const w = await watchdogWorld(t, { messages: [{ seq: 3, role: 'assistant', text: 'running tests' }], verdicts: [verdict] })
  assert.equal(w.claims(), false)
  assert.deepEqual(await w.brief({ purpose, scope }), { ok: true, data: { sessionId: ROOT, purpose, scope, paused: false } })
  assert.equal(w.claims(), true)
  const command = JSON.stringify({ command: 'ls ~/.dsh/storages', sandbox_permissions: 'danger-full-access' })
  assert.deepEqual(await w.decide({ toolName: 'bash', reason: 'escalate sandbox, read-only', arguments: command, argumentsStatus: 'complete' }), verdict)
  for (const part of [purpose, scope, '[assistant] running tests', 'tool "bash"', 'ls ~/.dsh/storages', 'danger-full-access', JUDGE.permissionRules]) {
    assert.ok(w.state.calls[0].prompt.includes(part), 'the judgement lacks ' + part)
  }
  assert.match(JUDGE.permissionRules, /sandbox/i)
  assert.equal(w.watermark(), 3)
})

// EP/DT over the judge port's answer → decide's answer, or its rejection code (a failure is logged).
const ANSWERS = Object.freeze([
  [{ verdict: reject, reason: 'deletes the repo' }, { verdict: reject, reason: 'deletes the repo' }],
  [{ verdict: allow, reason: 'x' }, { verdict: allow, reason: 'x' }],
  [{ verdict: pass, reason: 'high risk' }, { verdict: pass, reason: 'high risk' }],
  [{ verdict: pass, reason: '' }, PASS],
  [{ verdict: pass }, PASS],
  [UNREADABLE, JUDGE_FAILURE.unreadable],
  [{ verdict: 'maybe', reason: 'x' }, JUDGE_FAILURE.unreadable],
  [{ verdict: ok, reason: 'fine' }, JUDGE_FAILURE.unreadable],
  [{ verdict: allow, reason: '' }, JUDGE_FAILURE.unreadable],
  [{ verdict: reject }, JUDGE_FAILURE.unreadable],
  [{ verdict: drifted, reason: '' }, JUDGE_FAILURE.unreadable],
  [new Error('judge down'), JUDGE_FAILURE.failed],
  [coded('ENOENT'), JUDGE_FAILURE.failed],
  ...[JUDGE_FAILURE.noAnswer, JUDGE_FAILURE.timeout, JUDGE_FAILURE.unreadable].map((code) => [coded(code), code]),
])
test('EP/DT: a judged verdict decides (a pass keeps its reason, else bare); a failed or unreadable one rejects with its JUDGE_FAILURE code and is logged; neither stops nor emits', async (t) => {
  const w = await watchdogWorld(t, { verdicts: ANSWERS.map(([answer]) => answer) })
  await w.brief()
  for (const [answer, expected] of ANSWERS) {
    const label = String(answer?.message ?? JSON.stringify(answer) ?? 'unreadable')
    const logged = w.logs.length
    if (typeof expected === 'string') await failsWith(w.decide(), expected, label)
    else assert.deepEqual(await w.decide(), expected, label)
    assert.equal(w.logs.length > logged, typeof expected === 'string', label + ': logged')
  }
  assert.deepEqual([w.state.calls.length, w.state.deferred, w.state.stops, w.state.events, w.claims()], [ANSWERS.length, [], [], [], true])
})

test('BVA: checkTimeoutSeconds is the deadline — an answer before it decides; reaching it → judge-timeout (logged)', async (t) => {
  const deadlines = []
  t.mock.method(AbortSignal, 'timeout', (ms) => { const c = new AbortController(); deadlines.push({ ms, c }); return c.signal })
  const w = await watchdogWorld(t, { verdicts: [ALLOW, HANGS] })
  await w.brief()
  assert.deepEqual(await w.decide(), ALLOW)
  const late = w.decide()
  await flush()
  assert.deepEqual(deadlines.map((d) => d.ms), [CONFIG.checkTimeoutSeconds * MS, CONFIG.checkTimeoutSeconds * MS])
  deadlines[1].c.abort(new DOMException('deadline', 'TimeoutError'))
  await failsWith(late, JUDGE_FAILURE.timeout)
  assert.equal(w.logs.length, 1)
})

test('ST: the caller\'s signal aborts while the judge runs → the rejection is that abort, not a JUDGE_FAILURE; nothing stops', async (t) => {
  const w = await watchdogWorld(t, { verdicts: [HANGS] })
  await w.brief()
  const caller = new AbortController()
  const pending = w.decide(undefined, caller.signal)
  await flush()
  caller.abort()
  await assert.rejects(pending, (e) => e === caller.signal.reason && !Object.values(JUDGE_FAILURE).includes(e?.code))
  assert.deepEqual([w.state.deferred, w.state.stops], [[], []])
})

const NO_ACTIVE_BRIEF = Object.freeze([
  ['not briefed', async () => {}],
  ['paused', async (w) => { await w.brief(); await w.call(TOOL.pause) }],
  ['briefed by a former manager', async (w) => { await w.brief(); w.state.manager = Q }],
  ['no connector services', async (w) => { await w.brief(); w.disconnect() }],
])
test('DT: no active brief (not briefed / paused / former manager / no connector services) → not claimed, bare pass, the judge is not asked', async (t) => {
  for (const [label, given] of NO_ACTIVE_BRIEF) {
    const w = await watchdogWorld(t, { verdicts: [ALLOW] })
    await given(w)
    assert.deepEqual([w.claims(), await w.decide(), w.state.calls.length], [false, PASS, 0], label)
  }
})

// ST: a drift rejects the request; its stop is deferred until the request is answered (a stop would
// cancel the request itself) and dropped if the lease went stale (a pause) meanwhile.
const reason = 'it is rewriting the billing module'
const DRIFTS = Object.freeze([
  ['answered', async () => {}, ['Watchdog stopped the session (permission): ' + reason], [[DRIFT_EVENT.name, ROOT, { sessionId: ROOT, during: 'permission', reason }]], true],
  ['paused before the deferred stop', (w) => w.call(TOOL.pause), [TEXT.paused], [], false],
])
test('ST: drift → reject; once answered the turn stops naming its cause and the manager gets the drift event (the brief stays); a pause before that → no drift stop or event', async (t) => {
  for (const [label, meanwhile, stops, events, claims] of DRIFTS) {
    const w = await watchdogWorld(t, { verdicts: [{ verdict: drifted, reason }] })
    await w.brief()
    assert.deepEqual(await w.decide(), { verdict: reject, reason }, label)
    assert.deepEqual([w.state.deferred.length, w.state.stops], [1, []], label)
    await meanwhile(w)
    await w.runDeferred()
    assert.deepEqual(w.state.stops, stops.map((text) => ({ sessionId: ROOT, reason: text })), label)
    assert.deepEqual(w.state.events.map((e) => [e.event, e.sessionId, e.payload]), events, label)
    assert.equal(w.claims(), claims, label)
  }
})

const POLICY_CHANGES = Object.freeze([
  ['pause', (w) => w.call(TOOL.pause)],
  ['a new manager\'s brief', async (w) => { w.state.manager = Q; assert.equal((await w.brief({ purpose: 'Another' }, Q)).ok, true) }],
])
test('DT (stale lease): pause, or a new manager\'s brief, while a permission is judged → its signal aborts; the late verdict is a bare pass and its watermark is not stored', async (t) => {
  for (const [label, change] of POLICY_CHANGES) {
    const w = await watchdogWorld(t, { messages: msgs(1, 3) })
    await w.brief()
    const pending = w.decide()
    await flush()
    await change(w)
    await w.answer(0, ALLOW)
    assert.deepEqual([await pending, w.watermark(), w.state.calls[0].signal.aborted], [PASS, -1, true], label)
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
  await w.answer(0, { verdict: allow, reason: 'first' })
  assert.deepEqual(await first, { verdict: allow, reason: 'first' })
})
