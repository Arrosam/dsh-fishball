import assert from 'node:assert/strict'
import test from 'node:test'
import { assertObjectJsonSchema } from '@deepseek-ai/dsh-tools'
import { MESSAGE_TOOL } from '../src/manager/message-tools.js'
import { registerMessageTools } from '../src/manager/message-user.js'

const Q = Object.freeze({
  text: '**Short answer.**',
  quote: 'Which build should I check?',
  messageId: 'msg-owner-42',
  long200: 'q'.repeat(200),
  over201: 'q'.repeat(201),
  id100: 'm'.repeat(100),
  idOver101: 'm'.repeat(101),
})

function toolDefinition() {
  let definition
  let disposed = false
  const disposer = registerMessageTools({
    register(tool) { definition = tool; return () => { disposed = true } },
  })
  assert.equal(disposed, false)
  assertObjectJsonSchema(definition.parameters, 'the schema stays inside DSH supported subset')
  assert.equal(definition.name, MESSAGE_TOOL.send)
  disposer()
  assert.equal(disposed, true)
  return definition
}

test('message_user quote parameters: optional strings within the 200/100 contract, persona aligned', async () => {
  const { PERSONA_ROLE } = await import('../src/persona.js')
  const def = toolDefinition()
  assert.deepEqual(def.parameters.required, ['message'])
  for (const name of [MESSAGE_TOOL.quoteArgument, MESSAGE_TOOL.quoteMessageIdArgument]) {
    assert.equal(def.parameters.properties[name].type, 'string')
    assert.equal(typeof def.parameters.properties[name].description, 'string')
  }
  assert.match(def.parameters.properties.quote.description, /200/)
  assert.match(def.parameters.properties.quoteMessageId.description, /100/)
  assert.equal(MESSAGE_TOOL.quoteMaxLength, 200)
  assert.equal(MESSAGE_TOOL.quoteMessageIdMaxLength, 100)
  assert.match(PERSONA_ROLE, /quoteMessageId/)
  assert.match(PERSONA_ROLE, /\bquote\b/)
  assert.match(PERSONA_ROLE, /conclusion first/)
})

test('message_user quote meta and execute: valid quote, quote-only, exact boundaries and compatibility without quote', async () => {
  const def = toolDefinition()
  const messageOnly = { message: Q.text }
  const fullArgs = { message: Q.text, quote: Q.quote, quoteMessageId: Q.messageId }
  const fullMeta = def.output.presentationMeta(fullArgs, await def.execute(fullArgs))
  assert.deepEqual(fullMeta, {
    [MESSAGE_TOOL.meta]: Q.text,
    [MESSAGE_TOOL.quoteMeta]: { quote: Q.quote, quoteMessageId: Q.messageId },
  })

  const quoteOnlyArgs = { message: Q.text, quote: Q.quote }
  assert.deepEqual(def.output.presentationMeta(quoteOnlyArgs, await def.execute(quoteOnlyArgs)), {
    [MESSAGE_TOOL.meta]: Q.text,
    [MESSAGE_TOOL.quoteMeta]: { quote: Q.quote },
  })

  const boundaryArgs = { message: Q.text, quote: Q.long200, quoteMessageId: Q.id100 }
  const boundaryResult = await def.execute(boundaryArgs)
  assert.deepEqual(boundaryResult, { shown: true })
  assert.deepEqual(def.output.presentationMeta(boundaryArgs, boundaryResult), {
    [MESSAGE_TOOL.meta]: Q.text,
    [MESSAGE_TOOL.quoteMeta]: { quote: Q.long200, quoteMessageId: Q.id100 },
  })

  const legacyMeta = def.output.presentationMeta(messageOnly, await def.execute(messageOnly))
  assert.deepEqual(legacyMeta, { fishballMessage: Q.text }, 'sends without quote keep the exact legacy string meta')
})

test('message_user quote limits: oversized quote or quoteMessageId is refused and never projected into meta', async () => {
  const def = toolDefinition()
  for (const [args, code, directMeta] of [
    [{ message: Q.text, quote: Q.over201 }, 'quote-too-long', { [MESSAGE_TOOL.meta]: Q.text }],
    [{ message: Q.text, quote: Q.quote, quoteMessageId: Q.idOver101 }, 'quote-message-id-too-long',
      { [MESSAGE_TOOL.meta]: Q.text, [MESSAGE_TOOL.quoteMeta]: { quote: Q.quote } }],
    [{ message: Q.text, quote: Q.over201, quoteMessageId: Q.messageId }, 'quote-too-long', { [MESSAGE_TOOL.meta]: Q.text }],
  ]) {
    const value = await def.execute(args)
    assert.deepEqual(value, { shown: false, code })
    assert.deepEqual(def.output.presentationMeta(args, value), {}, 'refused sends write no meta')
    assert.deepEqual(def.output.presentationMeta(args, { shown: true }), directMeta,
      'presentationMeta also drops an over-limit field against direct calls')
  }
})
