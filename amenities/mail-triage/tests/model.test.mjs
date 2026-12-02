import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createModel } from '../src/model.js'
import { MAIL, VERDICT } from './fixtures.mjs'

const ROUTE = { provider: 'fixture-provider', model: 'fixture-model' }
const DESTINATION = 'https://triage.example.test'
const ACK = { ...ROUTE, destination: DESTINATION }
const INPUT = {
  mail: { sender: MAIL.sender, subject: 'Synthetic classification', body: MAIL.body },
  rules: { instruction: 'Foil routine fixture mail.' },
}
const ANSWER = VERDICT.important
const RETRY = 1_234

function fakeModel({ route = ROUTE, disclosure, trust = () => ACK, finish = { kind: 'stop' }, advertised = true } = {}) {
  const catalogs = []
  const prepared = []
  const attested = []
  const dispatches = []
  const llm = {
    async listModels(provider) {
      catalogs.push(provider)
      return [{ id: advertised ? ROUTE.model : 'different-model', inputModalities: ['text'] }]
    },
    async prepareCall(config) {
      const call = {
        config, context: { contextWindow: 8192 }, inputModalities: ['text'],
        async *stream(options) {
          dispatches.push({ call, options })
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: ANSWER }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: ANSWER } }
          yield { type: 'finish', reason: finish }
        },
      }
      prepared.push(call)
      return call
    },
  }
  const routeTrust = (request) => { attested.push(request); return trust(request) }
  const model = createModel({ ctx: { get: (key) => key === 'llm' ? llm : undefined }, config: { route, disclosure }, routeTrust })
  const signal = new AbortController().signal
  return {
    catalogs, prepared, attested, dispatches,
    available: () => model.available(signal),
    classify: () => model.classify({ ...INPUT, signal }),
  }
}

for (const [name, options, code] of [
  ['no route attestation', { disclosure: ACK, trust: () => null }, 'route-unverified'],
  ['unacknowledged route', {}, 'privacy-denied'],
  ['changed destination', { disclosure: ACK, trust: () => ({ ...ACK, destination: 'https://different.example.test' }) }, 'privacy-denied'],
  ['saved model missing from catalog', { disclosure: ACK, advertised: false }, 'unavailable'],
]) {
  test('one-shot classifier blocks ' + name + ' without streaming or fallback', async () => {
    const stub = fakeModel(options)
    assert.equal(await stub.available(), false)
    await assert.rejects(stub.classify(), { code })
    assert.deepEqual(stub.dispatches, [])
    assert.ok(stub.catalogs.every((provider) => provider === ROUTE.provider))
  })
}

for (const [name, options] of [
  ['acknowledged external', { disclosure: ACK }],
  ['attested local', { trust: () => ({ ...ACK, local: true }) }],
]) {
  test('one-shot classifier streams once on the exact ' + name + ' prepared handle', async () => {
    const stub = fakeModel(options)
    assert.equal(await stub.available(), true)
    assert.deepEqual(stub.dispatches, [], 'availability does not send mail')
    assert.equal(await stub.classify(), ANSWER)
    assert.equal(stub.dispatches.length, 1)
    const [{ call, options: packet }] = stub.dispatches
    assert.ok(stub.attested.some((request) => request.call === call && request.provider === ROUTE.provider && request.model === ROUTE.model))
    assert.ok(JSON.stringify(packet).includes(MAIL.body), 'only the attested synthetic route sees the body')
  })
}

test('one-shot classifier returns a typed throttle, not a partial valid verdict or diagnostic', async () => {
  const privateMessage = 'SYNTHETIC_PRIVATE_PROVIDER_MESSAGE'
  const finish = { kind: 'error', failure: { status: 429, code: 'HTTP_429', providerRetryAfterMs: RETRY, message: privateMessage } }
  const stub = fakeModel({ disclosure: ACK, finish })
  await assert.rejects(stub.classify(), (error) => {
    assert.equal(error.code, 'rate-limited')
    assert.equal(error.retryAfterMs, RETRY)
    assert.ok(!error.message.includes(privateMessage))
    return true
  })
  assert.equal(stub.dispatches.length, 1, 'no retry inside a classification attempt')
})
