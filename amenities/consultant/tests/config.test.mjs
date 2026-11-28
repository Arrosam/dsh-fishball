// src/config.js: Config parsed by the installed DSH's real schemastery (unset, saved, legacy values),
// the volatile model field, and readModel over live references and plain values.
import assert from 'node:assert/strict'
import test from 'node:test'
import { SDK } from './support/sdk.mjs'

const { Config, readModel } = await import('../src/config.js')

const ROUTE = Object.freeze({ provider: 'review-provider', model: 'review-model' })
const ROUTE_EFFORT = Object.freeze({ ...ROUTE, reasoningEffort: 'medium' })
const LEGACY_ROUTE = 'review-provider/review-model'
const LEGACY_KEYS = Object.freeze({ targetId: 'review-target', endpointEpoch: 'epoch-1', workspaceId: 'workspace-1', paused: true, asksPerSubject: 3, asksPerDay: 20 })
const FIELD = 'model'

/** The model value a parsed config holds, through its live reference when it has one. */
const modelValue = (parsed) => readModel(parsed)
const parsing = { skip: SDK.skipParsing }

test('EP: {} parses to an unset (empty object) model', parsing, () => {
  assert.deepEqual(modelValue(Config({})), {})
})

test('EP: a saved route is kept, with or without reasoningEffort', parsing, () => {
  assert.deepEqual(modelValue(Config({ model: ROUTE })), ROUTE)
  assert.deepEqual(modelValue(Config({ model: ROUTE_EFFORT })), ROUTE_EFFORT)
})

test('EP legacy: a provider/model string does not throw and reads as unset', parsing, () => {
  assert.deepEqual(modelValue(Config({ model: LEGACY_ROUTE })), {})
})

test('EP legacy: the old design keys do not make parsing throw', parsing, () => {
  assert.deepEqual(modelValue(Config({ ...LEGACY_KEYS })), {})
  assert.deepEqual(modelValue(Config({ ...LEGACY_KEYS, model: ROUTE })), ROUTE)
  assert.deepEqual(modelValue(Config({ ...LEGACY_KEYS, model: LEGACY_ROUTE })), {})
})

test('EP: the model field is volatile (the parsed value is a live reference with get)', parsing, () => {
  assert.equal(Config.dict?.[FIELD]?.meta?.volatile, true)
  assert.equal(typeof Config({ model: ROUTE })[FIELD].get, 'function')
})

test('DT: readModel reads a live reference, a plain value, or undefined', () => {
  let current = ROUTE
  assert.deepEqual(readModel({ model: { get: () => current } }), ROUTE)
  current = ROUTE_EFFORT
  assert.deepEqual(readModel({ model: { get: () => current } }), ROUTE_EFFORT, 'read at each call')
  assert.equal(readModel({ model: ROUTE }), ROUTE)
  assert.equal(readModel({}), undefined)
  assert.equal(readModel(undefined), undefined)
})
