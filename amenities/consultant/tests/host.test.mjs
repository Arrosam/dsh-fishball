// src/host.js mountTools: the one consultant_ask tool (schema, render, execute delegating to
// consultant.ask and never throwing) and the optional prompt section. Fakes only.
import assert from 'node:assert/strict'
import test from 'node:test'
import './support/sdk.mjs'
import { fakeAgentCtx, fakeExec } from './support/fakes.mjs'

const { mountTools } = await import('../src/host.js')

const TOOL_NAME = 'consultant_ask'
const RETIRED_TOOL = 'consultant_close'
const FIELDS = Object.freeze(['subject', 'question', 'evidence'])
const REQUIRED = Object.freeze(['question'])
const STRING = 'string'
const OBJECT = 'object'
const SECTION = Object.freeze({ name: 'fishball-consultant', orderName: 'DEPLOYMENT_PERSONA_SUFFIX', mentions: ['consultant_ask', 'CONFIGURE_MODEL', 'EMPTY_ADVICE'] })
const ORDER = 4200
const NON_FINITE_ORDERS = Object.freeze([undefined, NaN, Infinity, -Infinity, '4200', null])
const UNAVAILABLE = 'UNAVAILABLE'
const QUESTION = 'Which migration is easier to roll back?'
const AGENT = Object.freeze({ id: 'manager-agent' })
const ANSWER = Object.freeze({ ok: true, advice: 'Prefer plan B.' })

/** A consultant fake recording ask(input, exec) and answering with answer(). */
function fakeConsultant(answer = async () => ANSWER) {
  const calls = []
  return { calls, consultant: { ask: (input, exec) => { calls.push({ input, exec }); return answer() } } }
}

function mounted(options) {
  const host = fakeAgentCtx(options)
  const fake = fakeConsultant(options?.answer)
  mountTools(host.agentCtx, fake.consultant)
  return { ...host, ...fake }
}

const textOf = async (section) => (typeof section.text === 'function' ? section.text({}) : section.text)

test('EP: exactly one tool, consultant_ask, is registered; consultant_close is not', () => {
  const { tools } = mounted({ order: ORDER })
  assert.deepEqual(tools.map((t) => t.name), [TOOL_NAME])
  assert.ok(!tools.some((t) => t.name === RETIRED_TOOL))
})

test('EP: the parameters schema is a closed object with string subject/question/evidence and question required', () => {
  const [tool] = mounted({ order: ORDER }).tools
  const schema = tool.parameters
  assert.equal(schema.type, OBJECT)
  assert.equal(schema.additionalProperties, false)
  assert.deepEqual(schema.required, REQUIRED)
  assert.deepEqual(Object.keys(schema.properties).sort(), [...FIELDS].sort())
  for (const field of FIELDS) assert.equal(schema.properties[field].type, STRING, field)
})

// DSH's tool output contract (dsh-tools ToolOutput): render(args, value) -> ContentBlock[].
test('EP: the output renders the value as one JSON text block', async () => {
  const [tool] = mounted({ order: ORDER }).tools
  assert.equal(typeof tool.output?.render, 'function')
  for (const value of [ANSWER, { ok: false, code: UNAVAILABLE, message: QUESTION }]) {
    assert.deepEqual(await tool.output.render({ question: QUESTION }, value), [{ type: 'text', text: JSON.stringify(value) }])
  }
})

test('ST: execute passes input and exec to consultant.ask and returns its result', async () => {
  const w = mounted({ order: ORDER })
  const { exec } = fakeExec(AGENT)
  const input = { question: QUESTION }
  assert.deepEqual(await w.tools[0].execute(input, exec), ANSWER)
  assert.equal(w.calls.length, 1)
  assert.equal(w.calls[0].input, input)
  assert.equal(w.calls[0].exec, exec)
})

test('DT: execute returns refuse UNAVAILABLE when consultant.ask throws or rejects', async () => {
  const failures = [() => { throw new Error('sync failure') }, async () => { throw new Error('async failure') }]
  for (const answer of failures) {
    const w = mounted({ order: ORDER, answer })
    const value = await w.tools[0].execute({ question: QUESTION }, fakeExec(AGENT).exec)
    assert.equal(value.ok, false)
    assert.equal(value.code, UNAVAILABLE)
    assert.equal(typeof value.message, 'string')
  }
})

test('DT: a finite section order adds one fishball-consultant section mentioning consultant_ask, CONFIGURE_MODEL and EMPTY_ADVICE', async () => {
  for (const order of [ORDER, 0, -1]) {
    const { sections, orderQueries } = mounted({ order })
    assert.ok(orderQueries.includes(SECTION.orderName))
    assert.equal(sections.length, 1)
    assert.equal(sections[0].name, SECTION.name)
    assert.equal(sections[0].order, order)
    const text = await textOf(sections[0])
    for (const word of SECTION.mentions) assert.ok(text.includes(word), word)
  }
})

test('DT: a non-finite order adds no section and does not throw; the tool is still registered', () => {
  for (const order of NON_FINITE_ORDERS) {
    const { sections, tools } = mounted({ order })
    assert.equal(sections.length, 0, String(order))
    assert.deepEqual(tools.map((t) => t.name), [TOOL_NAME])
  }
})

test('DT: no systemPrompt adds no section and does not throw', () => {
  const { tools } = mounted({ systemPrompt: false })
  assert.deepEqual(tools.map((t) => t.name), [TOOL_NAME])
})
