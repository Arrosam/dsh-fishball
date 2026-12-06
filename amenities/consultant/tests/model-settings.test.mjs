// Model settings: the row's Config (parsed by the installed DSH's schemastery) and readModel. The settings
// card the owner picks the model on is card-model.test.mjs.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { SDK } from './support/sdk.mjs'

const { Config, readModel } = await import('../src/config.js')

const ROUTE = Object.freeze({ provider: 'p', model: 'm', reasoningEffort: 'low' })
const MISSING = Object.freeze({ provider: 'gone', model: 'old' })
const FIELD = 'model'

describe('the row Config', () => {
  test('EP: the volatile model field parses unset, a route with or without effort, and the retired string as unset', { skip: SDK.skip }, () => {
    assert.equal(Config.dict?.[FIELD]?.meta?.volatile, true)
    assert.equal(typeof Config({ model: ROUTE })[FIELD].get, 'function', 'a live reference')
    for (const [model, read] of [[undefined, {}], [MISSING, MISSING], [ROUTE, ROUTE], ['review-provider/review-model', {}]]) {
      assert.deepEqual(readModel(Config(model === undefined ? {} : { model })), read, JSON.stringify(model))
    }
  })

  test('DT: readModel reads a live reference at each call, a plain value, or undefined', () => {
    let current = MISSING
    const live = { model: { get: () => current } }
    assert.equal(readModel(live), MISSING)
    current = ROUTE
    assert.equal(readModel(live), ROUTE)
    assert.equal(readModel({ model: ROUTE }), ROUTE)
    assert.equal(readModel({}), undefined)
    assert.equal(readModel(undefined), undefined)
  })
})
