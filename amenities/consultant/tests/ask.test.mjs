// createConsultant().ask: the decision order (input, model, host, start, result), the subagent spec,
// advice and failure mapping, exactly one dispose on every outcome after a start, cancellation, and
// independence of calls. Observed through fakes of DSH's subagents service, exec and logger.
import assert from 'node:assert/strict'
import test from 'node:test'
import './support/sdk.mjs'
import { fakeExec, fakeLogger, fakeSubagents, settle, track } from './support/fakes.mjs'

const { createConsultant, promptOf } = await import('../src/consultant.js')

const CODE = Object.freeze({ model: 'CONFIGURE_MODEL', unavailable: 'UNAVAILABLE', failed: 'CONSULTATION_FAILED', input: 'INVALID_INPUT', empty: 'EMPTY_ADVICE' })
const CONFIGURE_MESSAGE = 'Configure the consultant model in Plugins \u2192 fishball-consultant.'
const EMPTY_REFUSAL = Object.freeze({ ok: false, code: 'EMPTY_ADVICE', message: 'The consultant gave no advice; you can ask again.' })
const BLANK_TEXTS = Object.freeze(['', ' ', '\n', '\t', ' \n\t \r\n '])
const ONE_CHAR = 'x'
const SPEC = Object.freeze({ provider: 'spawn', agentPreset: 'fishball-consultant', delivery: 'caller', defaultLabel: 'Consultant' })
const ABSENT_SPEC_KEYS = Object.freeze(['name', 'outputSchema', 'childId'])
const STOP = Object.freeze({ completed: 'completed', aborted: 'aborted', error: 'error', others: ['aborted', 'error', 'max-tokens', 'refusal'] })
const ROUTE = Object.freeze({ provider: 'review-provider', model: 'review-model' })
const EFFORT = 'high'
const ROUTE_EFFORT = Object.freeze({ ...ROUTE, reasoningEffort: EFFORT })
const OTHER_ROUTE = Object.freeze({ provider: 'other-provider', model: 'other-model' })
const PAD = '  '
const PADDED_ROUTE = Object.freeze({ provider: PAD + ROUTE.provider + PAD, model: PAD + ROUTE.model, reasoningEffort: EFFORT + PAD })
const INCOMPLETE_ROUTES = Object.freeze([undefined, {}, ROUTE.provider + '/' + ROUTE.model, { provider: ROUTE.provider }, { model: ROUTE.model }, { provider: 1, model: ROUTE.model }])
const QUESTION = 'Which migration is easier to roll back?'
const SUBJECT = 'Migration review'
const EVIDENCE = 'Plan A drops a column; plan B adds a view.'
const UNKNOWN_KEY = 'topic'
const AGENT = Object.freeze({ id: 'manager-agent' })
const ADVICE_PARTS = Object.freeze(['  Prefer plan B', ' because it is additive.  '])
const ADVICE = 'Prefer plan B because it is additive.'
const PARTIAL = 'Half an answer'
const DIAGNOSTIC = Object.freeze({ message: 'provider overloaded' })
const START_CODE = 'CHILD_START_REFUSED'
const RESULT_CODE = 'CHILD_LOST'
const DISPOSE_CODE = 'DISPOSE_FAILED'
const NON_STRING_CODE = 42
const IMAGE_BLOCK = Object.freeze({ type: 'image', data: 'ignored-bytes' })
const TOOL_BLOCK = Object.freeze({ type: 'tool-use', text: 'ignored text of a non-text block' })

const text = (t) => ({ type: 'text', text: t })
const codeError = (code) => Object.assign(new Error('fake failure'), code === undefined ? {} : { code })
const completed = (t) => ({ output: [text(t)], stopReason: STOP.completed })

/**
 * A consultant over fresh fakes. route: getModel's value (a function to vary it per call); an
 * explicit undefined route is kept (no default parameter, which would replace it with ROUTE).
 */
function world(options = {}) {
  const { subagents = fakeSubagents(), logger, host = () => subagents.service } = options
  const route = Object.hasOwn(options, 'route') ? options.route : ROUTE
  const getModel = typeof route === 'function' ? route : () => route
  const consultant = createConsultant({ getModel, getSubagents: host, ...(logger ? { logger } : {}) })
  return { consultant, subagents }
}

/** Starts one ask and waits until its activation exists. */
async function started(w, input = { question: QUESTION }, agent = AGENT) {
  const { exec, controller } = fakeExec(agent)
  const pending = w.consultant.ask(input, exec)
  const state = track(pending)
  await settle()
  return { pending, state, controller, exec, run: w.subagents.runs.at(-1) }
}

const VALID_INPUT = Object.freeze({ question: QUESTION })
/** One ask with an explicit input and exec (no default parameters: undefined must stay undefined). */
const ask = (w, input, exec) => w.consultant.ask(input, exec)
const askValid = (w, exec = fakeExec(AGENT).exec) => ask(w, VALID_INPUT, exec)

function assertRefusal(value, code) {
  assert.equal(value.ok, false)
  assert.equal(value.code, code)
  assert.equal(typeof value.message, 'string')
}

test('ST: createConsultant returns a frozen object with ask', () => {
  const { consultant } = world()
  assert.ok(Object.isFrozen(consultant))
  assert.equal(typeof consultant.ask, 'function')
})

test('DT 1: invalid input refuses INVALID_INPUT and starts no subagent', async () => {
  const w = world()
  for (const input of [undefined, {}, { question: PAD }, { question: QUESTION, [UNKNOWN_KEY]: SUBJECT }]) {
    assertRefusal(await ask(w, input, fakeExec(AGENT).exec), CODE.input)
  }
  assert.equal(w.subagents.calls.length, 0)
})

test('DT 1 before 2: invalid input with no model refuses INVALID_INPUT', async () => {
  assertRefusal(await ask(world({ route: undefined }), {}, fakeExec(AGENT).exec), CODE.input)
})

test('DT 2: an incomplete model refuses CONFIGURE_MODEL with the exact message and starts nothing', async () => {
  for (const route of INCOMPLETE_ROUTES) {
    const w = world({ route })
    const value = await askValid(w)
    assert.deepEqual({ ok: value.ok, code: value.code, message: value.message }, { ok: false, code: CODE.model, message: CONFIGURE_MESSAGE }, JSON.stringify(route))
    assert.equal(w.subagents.calls.length, 0)
  }
})

test('DT 2 before 3: no model and no host refuses CONFIGURE_MODEL', async () => {
  assertRefusal(await askValid(world({ route: undefined, host: () => undefined }), {}), CODE.model)
})

test('DT 3: a missing subagents service or one without a startActivation function refuses UNAVAILABLE', async () => {
  for (const host of [() => undefined, () => ({}), () => ({ startActivation: 'not a function' })]) {
    assertRefusal(await askValid(world({ host })), CODE.unavailable)
  }
})

test('DT 3: an exec without agent refuses UNAVAILABLE and starts nothing', async () => {
  const w = world()
  assertRefusal(await askValid(w, { signal: new AbortController().signal }), CODE.unavailable)
  assertRefusal(await askValid(w, fakeExec(undefined).exec), CODE.unavailable)
  assert.equal(w.subagents.calls.length, 0)
})

test('EP 4: startActivation gets the spawn spec once, with the default label, parent, route and signal', async () => {
  const w = world()
  const s = await started(w, { question: QUESTION, evidence: EVIDENCE })
  assert.equal(w.subagents.calls.length, 1)
  const spec = w.subagents.calls[0]
  assert.equal(spec.provider, SPEC.provider)
  assert.equal(spec.agentPreset, SPEC.agentPreset)
  assert.equal(spec.delivery, SPEC.delivery)
  assert.equal(spec.label, SPEC.defaultLabel)
  assert.deepEqual(spec.prompt, [text(promptOf({ question: QUESTION, evidence: EVIDENCE }))])
  assert.equal(spec.parent, AGENT)
  assert.deepEqual(spec.agentOptions, ROUTE)
  assert.equal(spec.signal, s.exec.signal)
  for (const key of ABSENT_SPEC_KEYS) assert.equal(spec[key], undefined, key + ' is not passed')
  s.run.result.resolve(completed(ADVICE))
  await s.pending
})

test('EP 4: the label is the subject when given; the route is trimmed and keeps reasoningEffort', async () => {
  const w = world({ route: PADDED_ROUTE })
  const s = await started(w, { subject: SUBJECT, question: QUESTION })
  const spec = w.subagents.calls[0]
  assert.equal(spec.label, SUBJECT)
  assert.deepEqual(spec.prompt, [text(promptOf({ question: QUESTION }))])
  assert.deepEqual(spec.agentOptions, ROUTE_EFFORT)
  s.run.result.resolve(completed(ADVICE))
  await s.pending
})

test('DT 4: a rejected start refuses UNAVAILABLE; only a string code becomes reason; nothing is disposed', async () => {
  for (const [error, reason] of [[codeError(START_CODE), START_CODE], [codeError(), undefined], [codeError(NON_STRING_CODE), undefined]]) {
    const w = world({ subagents: fakeSubagents({ startError: error }) })
    const value = await askValid(w)
    assertRefusal(value, CODE.unavailable)
    assert.equal(value.reason, reason)
    assert.equal(w.subagents.calls.length, 1)
    assert.equal(w.subagents.disposals(), 0)
  }
})

test('EP 5: completed returns { ok: true, advice } from the trimmed text blocks only, disposed once', async () => {
  const w = world()
  const s = await started(w)
  s.run.result.resolve({ output: [text(ADVICE_PARTS[0]), IMAGE_BLOCK, TOOL_BLOCK, text(ADVICE_PARTS[1])], stopReason: STOP.completed })
  assert.deepEqual(await s.pending, { ok: true, advice: ADVICE })
  assert.equal(s.run.disposals, 1)
})

/** Completes one ask with output and returns its value; the subagent must be disposed exactly once. */
async function completedWith(output) {
  const w = world()
  const s = await started(w)
  s.run.result.resolve({ output, stopReason: STOP.completed })
  const value = await s.pending
  assert.equal(s.run.disposals, 1, 'disposed once before ask resolved')
  return value
}

test('EP 5 empty: completed with no output, no text blocks or only non-text blocks refuses EMPTY_ADVICE (exactly ok/code/message)', async () => {
  for (const output of [[], [IMAGE_BLOCK], [IMAGE_BLOCK, TOOL_BLOCK]]) {
    assert.deepEqual(await completedWith(output), EMPTY_REFUSAL, JSON.stringify(output))
  }
})

test('BVA 5 empty: completed whose text is empty or whitespace only (spaces, newlines, tabs) refuses EMPTY_ADVICE', async () => {
  for (const blank of BLANK_TEXTS) {
    assert.deepEqual(await completedWith([text(blank)]), EMPTY_REFUSAL, JSON.stringify(blank))
    assert.deepEqual(await completedWith([text(blank), IMAGE_BLOCK, text(blank)]), EMPTY_REFUSAL, 'several blank blocks ' + JSON.stringify(blank))
  }
})

test('BVA 5 non-empty: a single non-space character, even padded with whitespace, is advice', async () => {
  assert.deepEqual(await completedWith([text(ONE_CHAR)]), { ok: true, advice: ONE_CHAR })
  for (const blank of BLANK_TEXTS) {
    assert.deepEqual(await completedWith([text(blank), text(ONE_CHAR), IMAGE_BLOCK, text(blank)]), { ok: true, advice: ONE_CHAR }, JSON.stringify(blank))
  }
})

test('ST 6 empty: an empty completed answer waits for dispose before resolving', async () => {
  const w = world({ subagents: fakeSubagents({ gateDispose: true }) })
  const s = await started(w)
  s.run.result.resolve({ output: [], stopReason: STOP.completed })
  await settle()
  assert.equal(s.run.disposals, 1)
  assert.equal(s.state.settled, false, 'still awaiting dispose')
  s.run.disposeGate.resolve()
  assert.deepEqual(await s.pending, EMPTY_REFUSAL)
})

test('DT 5: another stopReason refuses CONSULTATION_FAILED with stopReason, advice only when non-empty, diagnostic when present', async () => {
  const rows = [
    { output: [text(PARTIAL)], diagnostic: DIAGNOSTIC, advice: PARTIAL },
    { output: [text(PAD)], diagnostic: undefined, advice: undefined },
    { output: [text(BLANK_TEXTS.at(-1))], diagnostic: DIAGNOSTIC, advice: undefined },
    { output: [text(ONE_CHAR)], diagnostic: undefined, advice: ONE_CHAR },
    { output: [], diagnostic: DIAGNOSTIC, advice: undefined },
  ]
  for (const stopReason of STOP.others) {
    for (const row of rows) {
      const w = world()
      const s = await started(w)
      s.run.result.resolve({ output: row.output, stopReason, ...(row.diagnostic ? { diagnostic: row.diagnostic } : {}) })
      const value = await s.pending
      const label = stopReason + ' ' + JSON.stringify(row)
      assertRefusal(value, CODE.failed)
      assert.equal(value.stopReason, stopReason, label)
      assert.equal(value.advice, row.advice, label)
      assert.deepEqual(value.diagnostic, row.diagnostic, label)
      assert.equal(s.run.disposals, 1)
    }
  }
})

test('DT 5: a rejected result refuses CONSULTATION_FAILED, reason only for a string code, disposed once', async () => {
  for (const [error, reason] of [[codeError(RESULT_CODE), RESULT_CODE], [codeError(), undefined], [codeError(NON_STRING_CODE), undefined]]) {
    const w = world()
    const s = await started(w)
    s.run.result.reject(error)
    const value = await s.pending
    assertRefusal(value, CODE.failed)
    assert.equal(value.reason, reason)
    assert.equal(s.run.disposals, 1)
  }
})

test('ST 6: ask resolves only after dispose has settled', async () => {
  const w = world({ subagents: fakeSubagents({ gateDispose: true }) })
  const s = await started(w)
  s.run.result.resolve(completed(ADVICE))
  await settle()
  assert.equal(s.run.disposals, 1)
  assert.equal(s.state.settled, false, 'still awaiting dispose')
  s.run.disposeGate.resolve()
  assert.deepEqual(await s.pending, { ok: true, advice: ADVICE })
})

test('DT 6: a rejecting dispose changes no outcome, never throws, and is logged as a warning', async () => {
  const outcomes = [
    [(run) => run.result.resolve(completed(ADVICE)), (v) => assert.deepEqual(v, { ok: true, advice: ADVICE })],
    [(run) => run.result.resolve({ output: [], stopReason: STOP.error }), (v) => assertRefusal(v, CODE.failed)],
    [(run) => run.result.resolve({ output: [], stopReason: STOP.completed }), (v) => assert.deepEqual(v, EMPTY_REFUSAL)],
    [(run) => run.result.reject(codeError(RESULT_CODE)), (v) => assertRefusal(v, CODE.failed)],
  ]
  for (const [finish, check] of outcomes) {
    const logger = fakeLogger()
    const w = world({ logger, subagents: fakeSubagents({ disposeError: codeError(DISPOSE_CODE) }) })
    const s = await started(w)
    finish(s.run)
    check(await s.pending)
    assert.equal(s.run.disposals, 1)
    assert.ok(logger.warnings.length >= 1, 'the dispose failure is logged')
  }
})

test('DT 6: without a logger a rejecting dispose still does not throw', async () => {
  const w = world({ subagents: fakeSubagents({ disposeError: codeError(DISPOSE_CODE) }) })
  const s = await started(w)
  s.run.result.resolve(completed(ADVICE))
  assert.deepEqual(await s.pending, { ok: true, advice: ADVICE })
})

test('ST 7: aborting while waiting disposes at once, before the result settles; still one dispose in total', async () => {
  const w = world()
  const s = await started(w)
  assert.equal(s.run.disposals, 0)
  s.controller.abort()
  await settle()
  assert.equal(s.run.disposals, 1, 'disposed on abort')
  assert.equal(s.state.settled, false, 'the result has not settled yet')
  s.run.result.resolve({ output: [], stopReason: STOP.aborted })
  assertRefusal(await s.pending, CODE.failed)
  assert.equal(s.run.disposals, 1)
})

test('ST 7: a signal already aborted when startActivation resolves disposes at once; one dispose', async () => {
  const { exec, controller } = fakeExec(AGENT)
  const subagents = fakeSubagents({ onStart: () => controller.abort() })
  const w = world({ subagents })
  const pending = w.consultant.ask({ question: QUESTION }, exec)
  const state = track(pending)
  await settle()
  const run = subagents.runs[0]
  assert.equal(run.disposals, 1, 'disposed though no abort event fires after the start')
  assert.equal(state.settled, false)
  run.result.reject(codeError(RESULT_CODE))
  assertRefusal(await pending, CODE.failed)
  assert.equal(run.disposals, 1)
})

test('ST 7: after ask returns, aborting the signal triggers nothing further', async () => {
  const w = world()
  const s = await started(w)
  s.run.result.resolve(completed(ADVICE))
  await s.pending
  s.controller.abort()
  await settle()
  assert.equal(s.run.disposals, 1)
  assert.equal(w.subagents.calls.length, 1)
})

test('ST 8: two asks are independent: two starts, two disposes, each with its own result', async () => {
  const w = world()
  const first = await started(w, { question: QUESTION })
  const second = await started(w, { subject: SUBJECT, question: QUESTION })
  assert.notEqual(first.run, second.run)
  second.run.result.resolve(completed(PARTIAL))
  first.run.result.resolve(completed(ADVICE))
  assert.deepEqual(await first.pending, { ok: true, advice: ADVICE })
  assert.deepEqual(await second.pending, { ok: true, advice: PARTIAL })
  assert.equal(w.subagents.calls.length, 2)
  assert.deepEqual(w.subagents.runs.map((r) => r.disposals), [1, 1])
  assert.deepEqual(w.subagents.calls.map((c) => c.label), [SPEC.defaultLabel, SUBJECT])
})

test('ST 2: getModel is read at every ask; a changed or cleared setting applies to the next ask', async () => {
  let route = ROUTE
  const w = world({ route: () => route })
  const finish = async (s) => { s.run.result.resolve(completed(ADVICE)); return s.pending }
  await finish(await started(w))
  route = OTHER_ROUTE
  await finish(await started(w))
  assert.deepEqual(w.subagents.calls.map((c) => c.agentOptions), [ROUTE, OTHER_ROUTE])
  route = undefined
  assertRefusal(await askValid(w), CODE.model)
  assert.equal(w.subagents.calls.length, 2)
})

test('ST 3: getSubagents is read at every ask; a service that appears later is used', async () => {
  let service
  const subagents = fakeSubagents()
  const w = world({ subagents, host: () => service })
  assertRefusal(await askValid(w), CODE.unavailable)
  service = subagents.service
  const s = await started(w)
  s.run.result.resolve(completed(ADVICE))
  assert.deepEqual(await s.pending, { ok: true, advice: ADVICE })
})
