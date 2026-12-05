// Child lifecycle: each consultation starts one subagent with the fixed spawn spec, releases it exactly
// once whatever the outcome and before answering, cancellation, and independent concurrent asks.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { settle } from 'fishball-test-helpers/wait'
import { FakeSubagents, fakeExec, fakeLogger } from './support/fakes.mjs'
import {
  ADVICE, AGENT, CODE, Consultation, EMPTY_REFUSAL, EVIDENCE, QUESTION, ROUTE, STOP, SUBJECT,
  assertRefusal, codeError, completed, untilWaiting,
} from './support/consultation.mjs'

const SPEC = Object.freeze({ provider: 'spawn', agentPreset: 'fishball-consultant', delivery: 'caller' })
const ABSENT_SPEC_KEYS = Object.freeze(['name', 'outputSchema', 'childId'])
const START_CODE = 'CHILD_START_REFUSED'
const RETURNED = 'returned'

/**
 * A cancelled consultation still answers only with its child's result. Absence of an answer can only
 * be observed after letting pending work run, hence the one bounded settle here.
 */
async function assertUnanswered(pending) {
  let answered = false
  pending.then(() => { answered = true })
  await settle()
  assert.equal(answered, false, 'answered before the child result settled')
}

test('EP: startActivation gets the spawn spec once, with the calling agent as parent, the route and the call signal', async () => {
  const c = new Consultation()
  const { pending, run, exec } = await c.started({ question: QUESTION, evidence: EVIDENCE })
  const [spec, ...more] = c.subagents.calls
  assert.deepEqual(more, [])
  assert.deepEqual({ provider: spec.provider, agentPreset: spec.agentPreset, delivery: spec.delivery }, SPEC)
  assert.equal(spec.parent, AGENT)
  assert.deepEqual(spec.agentOptions, ROUTE)
  assert.equal(spec.signal, exec.signal)
  for (const key of ABSENT_SPEC_KEYS) assert.equal(spec[key], undefined, key + ' is not passed')
  run.result.resolve(completed(ADVICE))
  await pending
})

test('DT: a rejected start refuses UNAVAILABLE; only a string code becomes reason; nothing is disposed', async () => {
  for (const [error, reason] of [[codeError(START_CODE), START_CODE], [codeError(), undefined], [codeError(42), undefined]]) {
    const c = new Consultation({ subagents: new FakeSubagents({ startError: error }) })
    const value = await c.askValid()
    assertRefusal(assert, value, CODE.unavailable)
    assert.equal(value.reason, reason)
    assert.deepEqual([c.subagents.calls.length, c.subagents.disposals()], [1, 0])
  }
})

test('ST: a start that rejects after the call was cancelled is the cancelled consultation, not UNAVAILABLE', async () => {
  const { exec, controller } = fakeExec(AGENT)
  const c = new Consultation({ subagents: new FakeSubagents({ startError: codeError(START_CODE), onStart: () => controller.abort() }) })
  const value = await c.ask({ question: QUESTION }, exec)
  assertRefusal(assert, value, CODE.failed)
  assert.equal(value.stopReason, STOP.aborted)
  assert.equal(c.subagents.disposals(), 0)
})

test('ST: the answer comes only after the release settled, for advice and for empty advice', async () => {
  for (const [output, expected] of [[completed(ADVICE).output, { ok: true, advice: ADVICE }], [[], EMPTY_REFUSAL]]) {
    const c = new Consultation({ subagents: new FakeSubagents({ gateDispose: true }) })
    const { pending, run } = await c.started()
    const answered = pending.then((value) => { run.events.push(RETURNED); return value })
    run.result.resolve({ output, stopReason: STOP.completed })
    await Promise.race([run.disposed.promise, answered])
    run.gate.resolve()
    assert.deepEqual(await answered, expected)
    assert.deepEqual(run.events, ['disposed', 'released', RETURNED])
  }
})

test('DT: every outcome disposes once; a rejecting dispose changes no outcome, never throws, and is logged', async () => {
  const outcomes = [
    [(run) => run.result.resolve(completed(ADVICE)), (v) => assert.deepEqual(v, { ok: true, advice: ADVICE })],
    [(run) => run.result.resolve({ output: [], stopReason: STOP.error }), (v) => assertRefusal(assert, v, CODE.failed)],
    [(run) => run.result.resolve({ output: [], stopReason: STOP.completed }), (v) => assert.deepEqual(v, EMPTY_REFUSAL)],
    [(run) => run.result.reject(codeError('CHILD_LOST')), (v) => assertRefusal(assert, v, CODE.failed)],
  ]
  for (const [finish, check] of outcomes) {
    const logger = fakeLogger()
    const c = new Consultation({ logger, subagents: new FakeSubagents({ disposeError: codeError('DISPOSE_FAILED') }) })
    const { pending, run } = await c.started()
    finish(run)
    check(await pending)
    assert.equal(run.disposals, 1)
    assert.equal(logger.warnings.length, 1, 'the dispose failure is logged')
  }
})

test('ST: cancelling while waiting disposes at once, before the result settles; one dispose in total', async () => {
  const { pending, run, controller } = await new Consultation().started()
  assert.equal(run.disposals, 0)
  controller.abort()
  assert.equal(run.disposals, 1, 'disposed on abort')
  await assertUnanswered(pending)
  run.result.resolve({ output: [], stopReason: STOP.aborted })
  const value = await pending
  assertRefusal(assert, value, CODE.failed)
  assert.equal(value.stopReason, STOP.aborted)
  assert.equal(run.disposals, 1)
})

test('ST: a call cancelled while its child was starting disposes the child as soon as it exists; one dispose', async () => {
  const { exec, controller } = fakeExec(AGENT)
  const c = new Consultation({ subagents: new FakeSubagents({ onStart: () => controller.abort() }) })
  const pending = c.ask({ question: QUESTION }, exec)
  const [run] = c.subagents.runs
  await untilWaiting(run, pending)
  assert.equal(run.disposals, 1, 'disposed though no abort event fires after the start')
  await assertUnanswered(pending)
  run.result.reject(codeError('CHILD_LOST'))
  assertRefusal(assert, await pending, CODE.failed)
  assert.equal(run.disposals, 1)
})

test('ST: two concurrent asks are independent: two children, each answer its own, each disposed once', async () => {
  const c = new Consultation()
  const first = await c.started({ question: QUESTION })
  const second = await c.started({ subject: SUBJECT, question: QUESTION })
  second.run.result.resolve(completed(SUBJECT))
  first.run.result.resolve(completed(ADVICE))
  assert.deepEqual(await first.pending, { ok: true, advice: ADVICE })
  assert.deepEqual(await second.pending, { ok: true, advice: SUBJECT })
  assert.deepEqual(c.subagents.runs.map((run) => run.disposals), [1, 1])
})