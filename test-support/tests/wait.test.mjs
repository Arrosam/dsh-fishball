/**
 * dsh-test-support ./wait: harness waits.
 * Techniques: BVA for until's deadline (0: one call; a deadline the predicate meets on a later poll;
 * one it never meets), EP for the predicate's answers (truthy at once, falsy then truthy, falsy
 * throughout, answering the last falsy value), ST for a deferred (pending → resolved / rejected),
 * EP for the loop waits (settle over a promise chain, spin, settleFor under mocked timers, sleep);
 * DT for untilOrFail (truthy at once / later → its value; budget 0 with each falsy value → the named
 * timeout; a predicate that throws → that error).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { deferred, settle, settleFor, sleep, spin, until, untilOrFail } from 'dsh-test-support/wait'

const T = Object.freeze({
  stepMs: 1,
  /** A deadline long enough for a few 1 ms polls. */
  shortMs: 20,
  /** A deadline no case reaches (the predicate turns truthy first). */
  longMs: 5000,
  truthy: 'ready',
  falsy: Object.freeze([0, '', null, false]),
  value: 'done',
  failure: 'tstest deferred failure',
  what: 'tstest condition',
  timedOut: 'timed out waiting for tstest condition',
  thrown: 'tstest predicate failure',
  /** A promise chain shorter than settle's default rounds. */
  chain: 10,
  realMs: 5,
  /** A guard against a wait that never ends under mocked timers. */
  caseTimeoutMs: 2000,
})

/** A predicate answering `answers` in turn (the last one repeated), counting its calls. */
function scripted(answers) {
  const p = () => { p.calls += 1; return answers[Math.min(p.calls - 1, answers.length - 1)] }
  p.calls = 0
  return p
}

const UNTIL_ROWS = Object.freeze([
  { row: 1, answers: [T.truthy], timeoutMs: T.longMs, result: T.truthy, calls: 1, why: 'truthy at once: one call' },
  { row: 2, answers: [T.truthy], timeoutMs: 0, result: T.truthy, calls: 1, why: 'deadline 0, truthy: still one call' },
  { row: 3, answers: [null], timeoutMs: 0, result: null, calls: 1, why: 'deadline 0, falsy: one call, its value' },
  { row: 4, answers: [...T.falsy, T.truthy], timeoutMs: T.longMs, result: T.truthy, calls: T.falsy.length + 1, why: 'falsy, then truthy on a later poll' },
])
test('TS-WAIT-BVA-01 until polls until the predicate is truthy and answers that value; deadline 0 still asks once', async () => {
  for (const r of UNTIL_ROWS) {
    const p = scripted(r.answers)
    assert.equal(await until(p, r.timeoutMs, T.stepMs), r.result, `row ${r.row}: ${r.why}`)
    assert.equal(p.calls, r.calls, `row ${r.row}: ${r.why}`)
  }
})

test('TS-WAIT-EP-01 on timeout until answers the predicate\'s last falsy value, having asked more than once', async () => {
  const p = scripted(T.falsy)
  assert.equal(await until(p, T.shortMs, T.stepMs), T.falsy.at(-1))
  assert.ok(p.calls > 1, 'polled until the deadline')
})

test('TS-WAIT-ST-01 a deferred is pending until the case resolves or rejects it', async () => {
  const ok = deferred()
  let settled = false
  ok.promise.then(() => { settled = true })
  await settle()
  assert.equal(settled, false, 'pending')
  ok.resolve(T.value)
  assert.equal(await ok.promise, T.value)
  const bad = deferred()
  const failure = new Error(T.failure)
  bad.reject(failure)
  await assert.rejects(bad.promise, (error) => error === failure)
})

test('TS-WAIT-EP-02 settle runs a pending promise chain; spin, sleep and settleFor resolve', { timeout: T.caseTimeoutMs }, async (t) => {
  let done = false
  let chain = Promise.resolve()
  for (let i = 0; i < T.chain; i++) chain = chain.then(() => undefined)
  chain.then(() => { done = true })
  await settle()
  assert.equal(done, true, 'the chain ran within settle\'s default rounds')
  assert.equal(await spin(), undefined)
  const started = performance.now()
  await sleep(T.realMs)
  assert.ok(performance.now() - started >= T.realMs - T.stepMs, 'sleep waits about ms')
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  await spin()
  await settleFor(T.realMs)
  // Reached: neither waits on a mocked timer.
})

const OR_FAIL_ROWS = Object.freeze([
  { row: 1, answers: [T.truthy], timeoutMs: T.longMs, result: T.truthy, why: 'truthy at once: its value' },
  { row: 2, answers: [null, T.truthy], timeoutMs: T.longMs, result: T.truthy, why: 'falsy, then truthy: the truthy value' },
  { row: 3, answers: [T.truthy], timeoutMs: 0, result: T.truthy, why: 'budget 0, truthy: its value' },
  ...T.falsy.map((falsy, i) => ({ row: 4 + i, answers: [falsy], timeoutMs: 0, error: T.timedOut, why: 'budget 0, ' + JSON.stringify(falsy) + ': the named timeout' })),
])
test('TS-WAIT-DT-01 untilOrFail answers the truthy value, or throws "timed out waiting for <what>"', async () => {
  for (const r of OR_FAIL_ROWS) {
    const wait = untilOrFail(scripted(r.answers), r.timeoutMs, T.what, T.stepMs)
    if (r.error) await assert.rejects(wait, { message: r.error }, `row ${r.row}: ${r.why}`)
    else assert.equal(await wait, r.result, `row ${r.row}: ${r.why}`)
  }
})

test('TS-WAIT-DT-02 a predicate that throws rejects untilOrFail with that error', async () => {
  const thrown = new Error(T.thrown)
  await assert.rejects(untilOrFail(() => { throw thrown }, T.longMs, T.what, T.stepMs), (error) => error === thrown)
})
