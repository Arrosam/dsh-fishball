// Request and advice: which asks are eligible (input, model route, host, in that order), the UTF-8
// input bounds, what the consultant is asked, and how its result becomes consultant_ask's answer.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { askInput } from '../src/consultant.js'
import { FakeSubagents, fakeExec } from './support/fakes.mjs'
import {
  ADVICE, AGENT, CODE, Consultation, EMPTY_REFUSAL, EVIDENCE, QUESTION, ROUTE, STOP, SUBJECT,
  assertRefusal, codeError, completed, text,
} from './support/consultation.mjs'

const LIMIT_BYTES = Object.freeze({ subject: 256, question: 4096, evidence: 8192 })
const EMOJI = '\u{1F600}'
const EMOJI_BYTES = 4
const BLANK = ' \n\t '
const PAD = '  '
const ONE_CHAR = 'x'
const PARTIAL = 'Half an answer'
const DIAGNOSTIC = Object.freeze({ message: 'provider overloaded' })
const CONFIGURE_MESSAGE = 'Configure the consultant model in Plugins \u2192 fishball-consultant.'
const EFFORT = 'high'
const NON_TEXT = Object.freeze([{ type: 'image', data: 'ignored-bytes' }, { type: 'tool-use', text: 'ignored text of a non-text block' }])
/** Saved values the consultant cannot run: unset, empty, the retired string form, partial, wrong types. */
const INCOMPLETE_ROUTES = Object.freeze([undefined, {}, ROUTE.provider + '/' + ROUTE.model, { provider: ROUTE.provider }, { model: ROUTE.model },
  { provider: 1, model: ROUTE.model }, { ...ROUTE, reasoningEffort: 5 }])

/** A string of exactly n UTF-8 bytes of emoji, filled up with ASCII. */
const ofBytes = (n) => EMOJI.repeat(Math.floor(n / EMOJI_BYTES)) + ONE_CHAR.repeat(n % EMOJI_BYTES)

describe('input', () => {
  test('DT: every field rejects wrong types, blank strings and lone surrogates, and accepts a surrogate pair', () => {
    for (const field of Object.keys(LIMIT_BYTES)) {
      for (const wrong of [1, null, [QUESTION], '', BLANK, '\uD800', '\uDC00']) {
        assert.equal(askInput({ question: QUESTION, [field]: wrong }), false, field + ' = ' + JSON.stringify(wrong))
      }
      assert.equal(askInput({ question: QUESTION, [field]: EMOJI }), true, field + ' with a surrogate pair')
    }
  })

  test('BVA: each limit counts UTF-8 bytes: at the limit accepted, one byte over refused', () => {
    for (const [field, limit] of Object.entries(LIMIT_BYTES)) {
      assert.equal(Buffer.byteLength(ofBytes(limit)), limit)
      assert.equal(askInput({ question: QUESTION, [field]: ofBytes(limit) }), true, field + ' at ' + limit)
      assert.equal(askInput({ question: QUESTION, [field]: ofBytes(limit) + ONE_CHAR }), false, field + ' at ' + (limit + 1))
    }
  })

  test('DT 1 before 2: invalid input refuses INVALID_INPUT with or without a model, starting nothing', async () => {
    for (const route of [undefined, ROUTE]) {
      const c = new Consultation({ route })
      for (const input of [undefined, {}, { question: PAD }, { question: QUESTION, topic: SUBJECT }]) {
        assertRefusal(assert, await c.ask(input, fakeExec(AGENT).exec), CODE.input)
      }
      assert.equal(c.subagents.calls.length, 0)
    }
  })
})

describe('model route', () => {
  test('DT 2: an incomplete or malformed route refuses CONFIGURE_MODEL with the exact message, starting nothing', async () => {
    for (const route of INCOMPLETE_ROUTES) {
      const c = new Consultation({ route })
      const { ok, code, message } = await c.askValid()
      assert.deepEqual({ ok, code, message }, { ok: false, code: CODE.model, message: CONFIGURE_MESSAGE }, JSON.stringify(route))
      assert.equal(c.subagents.calls.length, 0)
    }
  })

  test('DT 2 before 3: no model and no host refuses CONFIGURE_MODEL', async () => {
    assertRefusal(assert, await new Consultation({ route: undefined, host: () => undefined }).askValid({}), CODE.model)
  })

  test('EP: the child runs the trimmed route; a blank effort is omitted', async () => {
    const rows = [
      [{ provider: PAD + ROUTE.provider + PAD, model: PAD + ROUTE.model, reasoningEffort: EFFORT + PAD }, { ...ROUTE, reasoningEffort: EFFORT }],
      [{ ...ROUTE, reasoningEffort: PAD }, ROUTE],
    ]
    for (const [route, options] of rows) {
      const c = new Consultation({ route })
      await c.answer(completed(ADVICE))
      assert.deepEqual(c.subagents.calls[0].agentOptions, options)
    }
  })

  test('ST: the setting is read at every ask; a changed or cleared route applies to the next ask', async () => {
    const OTHER = Object.freeze({ provider: 'other-provider', model: 'other-model' })
    let route = ROUTE
    const c = new Consultation({ route: () => route })
    await c.answer(completed(ADVICE))
    route = OTHER
    await c.answer(completed(ADVICE))
    route = undefined
    assertRefusal(assert, await c.askValid(), CODE.model)
    assert.deepEqual(c.subagents.calls.map((call) => call.agentOptions), [ROUTE, OTHER])
  })
})

describe('host', () => {
  test('DT 3: no subagents service, or one without startActivation, refuses UNAVAILABLE', async () => {
    for (const host of [() => undefined, () => ({}), () => ({ startActivation: 'not a function' })]) {
      assertRefusal(assert, await new Consultation({ host }).askValid(), CODE.unavailable)
    }
  })

  test('DT 3: an exec without agent or signal refuses UNAVAILABLE, starting nothing', async () => {
    const c = new Consultation()
    assertRefusal(assert, await c.askValid({ signal: new AbortController().signal }), CODE.unavailable)
    assertRefusal(assert, await c.askValid(fakeExec(undefined).exec), CODE.unavailable)
    assert.equal(c.subagents.calls.length, 0)
  })

  test('ST: the service is looked up at every ask; one that appears later is used', async () => {
    let service
    const subagents = new FakeSubagents()
    const c = new Consultation({ subagents, host: () => service })
    assertRefusal(assert, await c.askValid(), CODE.unavailable)
    service = subagents.service
    assert.deepEqual(await c.answer(completed(ADVICE)), { ok: true, advice: ADVICE })
  })
})

describe('advice', () => {
  test('EP: one text prompt: instruction, then the question, then evidence only when given; label is the subject or the default', async () => {
    const rows = [[{ question: QUESTION, evidence: EVIDENCE }, 'Consultant'], [{ subject: SUBJECT, question: QUESTION }, SUBJECT]]
    for (const [input, label] of rows) {
      const c = new Consultation()
      await c.answer(completed(ADVICE), input)
      const { prompt, label: sent } = c.subagents.calls[0]
      assert.equal(sent, label)
      assert.equal(prompt.length, 1)
      assert.equal(prompt[0].type, 'text')
      const at = prompt[0].text.indexOf(QUESTION)
      assert.match(prompt[0].text.slice(0, at), /advi[cs]/i)
      assert.equal(prompt[0].text.indexOf(EVIDENCE) > at, input.evidence !== undefined)
    }
  })

  test('EP: completed returns { ok: true, advice } from the trimmed text blocks only', async () => {
    const output = [text('  Prefer plan B'), ...NON_TEXT, text(' because it is additive.  ')]
    assert.deepEqual(await new Consultation().answer({ output, stopReason: STOP.completed }), { ok: true, advice: ADVICE })
  })

  test('EP: a completed run with no or only blank text refuses EMPTY_ADVICE', async () => {
    for (const output of [[], [text(BLANK), ...NON_TEXT]]) {
      assert.deepEqual(await new Consultation().answer({ output, stopReason: STOP.completed }), EMPTY_REFUSAL)
    }
  })

  test('DT: another stopReason refuses CONSULTATION_FAILED with it, advice only when non-blank, diagnostic when present', async () => {
    const rows = [
      [STOP.aborted, [text(PARTIAL)], DIAGNOSTIC, PARTIAL],
      [STOP.error, [text(PAD)], undefined, undefined],
      ['max-tokens', [text(BLANK)], DIAGNOSTIC, undefined],
      ['refusal', [text(ONE_CHAR)], undefined, ONE_CHAR],
      [STOP.error, [], DIAGNOSTIC, undefined],
    ]
    for (const [stopReason, output, diagnostic, advice] of rows) {
      const value = await new Consultation().answer({ output, stopReason, ...(diagnostic && { diagnostic }) })
      const label = stopReason + ' ' + JSON.stringify(output)
      assertRefusal(assert, value, CODE.failed)
      assert.deepEqual([value.stopReason, value.advice, value.diagnostic], [stopReason, advice, diagnostic], label)
    }
  })

  test('DT: a rejected result refuses CONSULTATION_FAILED; only a string code becomes reason', async () => {
    for (const [error, reason] of [[codeError('CHILD_LOST'), 'CHILD_LOST'], [codeError(), undefined], [codeError(42), undefined]]) {
      const { pending, run } = await new Consultation().started()
      run.result.reject(error)
      const value = await pending
      assertRefusal(assert, value, CODE.failed)
      assert.equal(value.reason, reason)
    }
  })
})
