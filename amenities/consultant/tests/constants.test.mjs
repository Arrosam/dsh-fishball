// src/constants.js: the package's data (ids, host contract, setting, subagent spec, tool, limits,
// refusal codes) and refuse(). Expected values come from the requirements, not the module.
import assert from 'node:assert/strict'
import test from 'node:test'
import './support/sdk.mjs'

const { ID, HOST, MODEL_SETTING, SUBAGENT, TOOL, LIMIT, C, PROMPT, refuse } = await import('../src/constants.js')

const EXPECTED = Object.freeze({
  id: 'fishball-consultant',
  host: { service: 'fishballInstance', apiVersion: 2, serviceEvent: 'internal/service', appReady: 'appReady' },
  modelField: 'model',
  modelKeys: ['provider', 'model', 'reasoningEffort'],
  subagent: { service: 'subagents', provider: 'spawn', preset: 'fishball-consultant', delivery: 'caller', label: 'Consultant' },
  tool: { ask: 'consultant_ask', fields: ['subject', 'question', 'evidence'] },
  limit: { subjectBytes: 256, questionBytes: 4096, evidenceBytes: 8192 },
  codes: { model: 'CONFIGURE_MODEL', unavailable: 'UNAVAILABLE', failed: 'CONSULTATION_FAILED', input: 'INVALID_INPUT', empty: 'EMPTY_ADVICE' },
})
const CONFIGURE_MESSAGE = 'Configure the consultant model in Plugins \u2192 fishball-consultant.'
const EMPTY_MESSAGE = 'The consultant gave no advice; you can ask again.'
const EXTRA = Object.freeze({ reason: 'sample-reason', stopReason: 'error' })

const nonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0

test('EP: the identity, host contract, subagent spec, tool and refusal codes are the required data', () => {
  assert.equal(ID, EXPECTED.id)
  assert.deepEqual({ ...HOST }, EXPECTED.host)
  assert.deepEqual({ ...SUBAGENT }, EXPECTED.subagent)
  assert.deepEqual({ ask: TOOL.ask, fields: [...TOOL.fields] }, EXPECTED.tool)
  assert.deepEqual({ ...C }, EXPECTED.codes)
})

test('BVA data: the UTF-8 byte limits are 256 / 4096 / 8192', () => {
  assert.deepEqual({ ...LIMIT }, EXPECTED.limit)
})

test('EP: the model setting names its field, its three keys and a description', () => {
  assert.equal(MODEL_SETTING.field, EXPECTED.modelField)
  assert.deepEqual([...MODEL_SETTING.keys], EXPECTED.modelKeys)
  assert.ok(nonEmptyString(MODEL_SETTING.description))
})

test('EP: PROMPT.instruction is a fixed non-empty advisory instruction', () => {
  assert.ok(nonEmptyString(PROMPT.instruction))
})

test('DT: refuse(code) is { ok: false, code, message } for every code; refuse(code, extra) adds extra', () => {
  for (const code of Object.values(C)) {
    const plain = refuse(code)
    assert.deepEqual(Object.keys(plain).sort(), ['code', 'message', 'ok'])
    assert.equal(plain.ok, false)
    assert.equal(plain.code, code)
    assert.ok(nonEmptyString(plain.message), code + ' has a message')
    assert.deepEqual(refuse(code, EXTRA), { ...plain, ...EXTRA })
  }
})

test('EP: the CONFIGURE_MODEL refusal carries the exact required message', () => {
  assert.equal(refuse(C.model).message, CONFIGURE_MESSAGE)
})

test('EP: the EMPTY_ADVICE refusal is exactly { ok: false, code, message } with the required message', () => {
  assert.deepEqual(refuse(C.empty), { ok: false, code: EXPECTED.codes.empty, message: EMPTY_MESSAGE })
})
