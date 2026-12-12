/**
 * The permission delegate over tests/world.mjs: claims, verdicts, JUDGE_FAILURE rejections, the
 * deferred drift stop and stale leases. Sources: watchdog-project-notes §2–§3; the user, 2026-11-20/21
 * (drift = event + stop; a failure is distinguishable from a pass; every stop names its cause; a
 * wider sandbox alone is not out of scope); R3 review #1. Techniques: UC, EP, BVA, DT, ST.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DRIFT_EVENT, JUDGE, JUDGE_FAILURE, TEXT, TOOL, VERDICT } from '../src/constants.js'
import { ALLOW, CONFIG, failsWith, flush, HANGS, MS, msgs, observe, PASS, Q, ROOT, SCOPE, UNREADABLE, watchdogWorld } from './world.mjs'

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
  // The session's messages and request sit in the encoded data block (R2); purpose, scope and rules stay prose.
  const block = JSON.parse(w.state.calls[0].prompt.split('\n').slice(w.state.calls[0].prompt.split('\n').indexOf('<<<WATCHDOG_DATA_BEGIN>>>') + 1)[0])
  assert.deepEqual(block.messages, [{ role: 'assistant', text: 'running tests' }])
  assert.equal(block.permissionRequest.toolName, 'bash')
  assert.equal(block.permissionRequest.arguments, command)
  for (const part of [purpose, scope, JUDGE.permissionRules]) {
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
  await w.brief({ scope: SCOPE })
  for (const [answer, expected] of ANSWERS) {
    const label = String(answer?.message ?? JSON.stringify(answer) ?? 'unreadable')
    const logged = w.logs.length
    if (typeof expected === 'string') await failsWith(w.decide(), expected, label)
    else assert.deepEqual(await w.decide(), expected, label)
    assert.equal(w.logs.length > logged, typeof expected === 'string', label + ': logged')
  }
  assert.deepEqual([w.state.calls.length, w.state.deferred, w.state.stops, w.state.events, w.claims()], [ANSWERS.length, [], [], [], true])
})

test('BVA: checkTimeoutSeconds bounds only the judge call — an answer before it decides; reaching it → judge-timeout (logged); reaching it after the judge returned leaves an unreadable answer judge-unreadable', async (t) => {
  const deadlines = []
  t.mock.method(AbortSignal, 'timeout', (ms) => { const c = new AbortController(); deadlines.push({ ms, c }); return c.signal })
  const w = await watchdogWorld(t, { verdicts: [ALLOW, HANGS] })
  await w.brief({ scope: SCOPE })
  assert.deepEqual(await w.decide(), ALLOW)
  const late = w.decide()
  await flush()
  assert.deepEqual(deadlines.map((d) => d.ms), [CONFIG.checkTimeoutSeconds * MS, CONFIG.checkTimeoutSeconds * MS])
  deadlines[1].c.abort(new DOMException('deadline', 'TimeoutError'))
  await failsWith(late, JUDGE_FAILURE.timeout)
  const unreadable = w.decide()
  await flush()
  w.state.calls[2].resolve(undefined)
  deadlines[2].c.abort(new DOMException('deadline', 'TimeoutError'))
  await failsWith(unreadable, JUDGE_FAILURE.unreadable)
  assert.equal(w.logs.length, 2)
})

const CALLER_ABORTS = Object.freeze([
  ['the caller aborts', () => undefined],
  ['the caller aborts and the brief is paused (a stale lease)', (w) => w.call(TOOL.pause)],
])
test('ST: the caller\'s signal aborts while the judge runs (even with a stale lease) → the rejection is that abort, not a JUDGE_FAILURE; nothing stops', async (t) => {
  for (const [label, meanwhile] of CALLER_ABORTS) {
    const w = await watchdogWorld(t, { verdicts: [HANGS] })
    await w.brief()
    const caller = new AbortController()
    const pending = w.decide(undefined, caller.signal)
    await flush()
    const paused = meanwhile(w)
    caller.abort()
    await assert.rejects(pending, (e) => e === caller.signal.reason && !Object.values(JUDGE_FAILURE).includes(e?.code), label)
    await paused
    assert.deepEqual([w.state.deferred, w.state.events], [[], []], label)
  }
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

// DT (lease) over a change while a permission is judged (the judge answers allow late, or rejects
// with the abort as the real judge does) → decide's answer, the stored watermark, the judge signal.
const pause = (w) => w.call(TOOL.pause)
const LEASE_CHANGES = Object.freeze([
  ['pause', pause, [], PASS, -1, true],
  ['pause; the judge rejects with the abort', pause, [HANGS], PASS, -1, true],
  ['the manager changes (no re-brief)', (w) => { w.state.manager = Q }, [], PASS, -1, false],
  ['a new manager\'s brief', async (w) => { w.state.manager = Q; assert.equal((await w.brief({ purpose: 'Another' }, Q)).ok, true) }, [], PASS, -1, true],
  ['a sideSessionId update (progress, not policy)', (w) => w.store.update(ROOT, { sideSessionId: 'side-2' }), [], ALLOW, 3, false],
])
test('DT (lease): pause, a manager change or a new manager\'s brief while judged → bare pass, no watermark, nothing logged; a sideSessionId update leaves the judgement current', async (t) => {
  for (const [label, change, verdicts, result, watermark, aborted] of LEASE_CHANGES) {
    const w = await watchdogWorld(t, { messages: msgs(1, 3), verdicts })
    await w.brief({ scope: SCOPE })
    const pending = w.decide()
    await flush()
    await change(w)
    await w.answer(0, ALLOW)
    assert.deepEqual([await pending, w.watermark(), w.state.calls[0].signal.aborted, w.logs], [result, watermark, aborted, []], label)
  }
})

test('ST (stale lease): a judgement that starts while watchdog_pause awaits its stop has its judge signal aborted once the pause resolves', async (t) => {
  const w = await watchdogWorld(t, { messages: msgs(1, 3) })
  await w.brief()
  const stopping = Promise.withResolvers()
  w.state.stopping = stopping.promise
  const paused = w.call(TOOL.pause)
  const pending = w.decide()
  await flush()
  assert.equal(w.state.calls[0]?.signal.aborted, false, 'precondition: judged while the stop is pending')
  stopping.resolve()
  await paused
  assert.equal(w.state.calls[0].signal.aborted, true)
  await w.answer(0, ALLOW)
  assert.deepEqual([await pending, w.watermark()], [PASS, -1])
})

test('ST (stale lease): close while the read is pending → decide answers a bare pass and the patrol does nothing, though the read never resolves; nothing is claimed after close', async (t) => {
  const w = await watchdogWorld(t, { messages: msgs(1, 3) })
  await w.brief()
  w.state.reading = new Promise(() => {})
  const pending = observe(w.decide())
  const patrol = observe(w.wd.patrol(ROOT))
  await flush()
  w.wd.close()
  await flush()
  assert.deepEqual([pending.value, patrol.settled, w.state.calls.length, w.state.stops, w.logs, w.claims()], [PASS, true, 0, [], [], false])
})

test('ST (lease guard): another judgement of the same brief advancing the watermark does not invalidate a pending one', async (t) => {
  const w = await watchdogWorld(t, { messages: msgs(1, 3) })
  await w.brief({ scope: SCOPE })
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
