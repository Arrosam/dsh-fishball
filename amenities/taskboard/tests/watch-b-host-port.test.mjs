// Black-box tests for the Host Watch service port (slice B).
// The port provides ctx.provide('fishballWatch'), verifies a matching schedule.history delivery
// receipt (bounded retry, abort-safe) before delegating to the current service().watch, and fails
// with a clear unavailable refusal when the coordinator/service is absent.
import assert from 'node:assert/strict'
import path from 'node:path'
import { before, test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'

import { WATCH_FINISH_REFUSAL } from '../src/watch/finish-contract.js'
import { WATCH_HOST_PORT } from '../src/watch/constants.js'
import { WATCH_SCHEDULE_MESSAGE_FIXTURES } from '../src/watch/fixtures.js'

const WATCH_DIR = path.join(import.meta.dirname, '..', 'src', 'watch')
const FIXTURE = WATCH_SCHEDULE_MESSAGE_FIXTURES
const CANONICAL_OCCURRENCE = FIXTURE.occurrenceAt
const IDENTITY = Object.freeze({
  scheduleId: FIXTURE.scheduleId,
  occurrenceAt: CANONICAL_OCCURRENCE,
  key: JSON.stringify([FIXTURE.scheduleId, CANONICAL_OCCURRENCE]),
})
const VALID_RESULT = Object.freeze({ status: 'none', coverage: Object.freeze(['gmail:personal']) })
const noopLogger = Object.freeze({
  trace() {}, debug() {}, info() {}, warn() {}, error() {}, log() {}, child() { return noopLogger },
})

let hostPortPlugin
let provideWatchHost

before(async () => {
  hostPortPlugin = await importBound(path.join(WATCH_DIR, 'host-port.js'))
  provideWatchHost = hostPortPlugin.provideWatchHost
})

const json = (value) => JSON.stringify(value)

function request(overrides = {}) {
  return {
    identity: overrides.identity === undefined ? { ...IDENTITY } : overrides.identity,
    sessionId: overrides.sessionId === undefined ? FIXTURE.sessionId : overrides.sessionId,
    messageId: overrides.messageId === undefined ? FIXTURE.messageId : overrides.messageId,
    result: overrides.result === undefined ? VALID_RESULT : overrides.result,
    signal: overrides.signal === undefined ? new AbortController().signal : overrides.signal,
  }
}

function receipt(overrides = {}) {
  return {
    scheduledAt: FIXTURE.occurrenceAt,
    deliveredAt: '2026-12-19T12:51:55.000Z',
    messageId: FIXTURE.messageId,
    targetSessionId: FIXTURE.sessionId,
    prompt: FIXTURE.prompt,
    ...overrides,
  }
}

function fakeSchedule(handler) {
  const calls = []
  const schedule = {
    async history(query) {
      calls.push(query)
      const value = await handler(query, calls.length)
      if (Array.isArray(value)) return { records: value, earlierRecordsUnavailable: false, earlierRecordsPruned: false }
      if (value && typeof value === 'object' && Array.isArray(value.records)) return value
      return { records: value ?? [], earlierRecordsUnavailable: false, earlierRecordsPruned: false }
    },
  }
  return { calls, schedule }
}

function makeService() {
  const calls = []
  const state = {
    finishResponse: {
      ok: true, watchId: 'w_fixture', taskId: 't_fixture', runId: 'wr_fixture',
      identity: { ...IDENTITY }, outcome: 'none', stop: null,
    },
    inspectResponse: { ok: true, detail: { watchId: 'w_fixture' } },
    reconcileResponse: { ok: true, checked: 3 },
  }
  const service = {
    watch: {
      async finish(req) {
        calls.push({ method: 'finish', req })
        return typeof state.finishResponse === 'function' ? state.finishResponse(req) : state.finishResponse
      },
      async inspect(query) {
        calls.push({ method: 'inspect', query })
        return typeof state.inspectResponse === 'function' ? state.inspectResponse(query) : state.inspectResponse
      },
      async reconcile(req) {
        calls.push({ method: 'reconcile', req })
        return typeof state.reconcileResponse === 'function' ? state.reconcileResponse(req) : state.reconcileResponse
      },
    },
  }
  return { calls, service, state }
}

function mountHost({ service = () => undefined, schedule, fallbackSchedule } = {}) {
  const provided = []
  const ctx = {
    provide(name, value) {
      provided.push({ name, value })
      return () => {}
    },
    get(name) {
      return name === 'schedule' ? schedule : undefined
    },
  }
  if (fallbackSchedule !== undefined) ctx.schedule = fallbackSchedule
  const disposer = provideWatchHost(ctx, {
    service,
    store: {},
    now: () => Date.parse(CANONICAL_OCCURRENCE),
    logger: noopLogger,
  })
  const entry = provided.find((item) => item.name === WATCH_HOST_PORT.service)
  return { ctx, provided, port: entry?.value, disposer }
}

function assertRefusal(result, code, label) {
  assert.ok(result && typeof result === 'object', label + ': expected refusal object, got ' + json(result))
  assert.equal(result.ok, false, label + ': ok must be false: ' + json(result))
  assert.equal(result.code, code, label + ': unexpected code: ' + json(result))
}

function assertBoundedHistoryQuery(query, scheduleId, label) {
  assert.equal(query.id, scheduleId, label + ': history id is the request schedule id')
  assert.ok(Number.isInteger(query.limit), label + ': history limit is an integer: ' + json(query.limit))
  assert.ok(query.limit >= 1 && query.limit <= 100, label + ': history limit is bounded 1..100: ' + json(query.limit))
}

test('host-port: exports, provideWatchHost provides fishballWatch once with finish/inspect/reconcile and returns a disposer', () => {
  assert.equal(typeof provideWatchHost, 'function')
  if (hostPortPlugin.createWatchHostPort !== undefined) {
    assert.equal(typeof hostPortPlugin.createWatchHostPort, 'function', 'createWatchHostPort is a function when exported')
  }
  if (hostPortPlugin.WATCH_HOST_REFUSAL !== undefined) {
    assert.equal(hostPortPlugin.WATCH_HOST_REFUSAL.unavailable, 'unavailable')
  }

  const provided = []
  let disposed = 0
  const ctx = {
    provide(name, value) {
      provided.push({ name, value })
      return () => { disposed++ }
    },
    get() { return undefined },
  }
  const disposer = provideWatchHost(ctx, {
    service: () => ({ watch: { finish() {}, inspect() {}, reconcile() {} } }),
    store: {},
    now: () => 0,
    logger: noopLogger,
  })
  assert.equal(provided.length, 1, 'ctx.provide is called once')
  assert.equal(provided[0].name, 'fishballWatch')
  assert.equal(provided[0].name, WATCH_HOST_PORT.service)
  const port = provided[0].value
  for (const method of ['finish', 'inspect', 'reconcile']) {
    assert.equal(typeof port?.[method], 'function', 'port implements ' + method)
  }
  assert.equal(typeof disposer, 'function', 'provideWatchHost returns a disposer')
  disposer()
  assert.ok(disposed <= 1, 'disposer forwards once or cleans up without throwing')
})

test('host-port: finish rejects malformed requests with invalid before reading history or calling the coordinator', async () => {
  const missing = (omit) => {
    const value = request()
    delete value[omit]
    return value
  }
  const invalidCases = [
    ['undefined', undefined],
    ['null', null],
    ['non-object', 'finish'],
    ['empty object', {}],
    ['missing identity', missing('identity')],
    ['null identity', request({ identity: null })],
    ['missing sessionId', missing('sessionId')],
    ['empty sessionId', request({ sessionId: '' })],
    ['non-string sessionId', request({ sessionId: 7 })],
    ['missing messageId', missing('messageId')],
    ['empty messageId', request({ messageId: '   ' })],
    ['missing result', missing('result')],
    ['null result', request({ result: null })],
    ['missing scheduleId', request({ identity: { occurrenceAt: CANONICAL_OCCURRENCE, key: 'forged' } })],
    ['empty scheduleId', request({ identity: { ...IDENTITY, scheduleId: '' } })],
    ['non-string scheduleId', request({ identity: { ...IDENTITY, scheduleId: 12 } })],
    ['missing occurrenceAt', request({ identity: { scheduleId: FIXTURE.scheduleId, key: 'forged' } })],
    ['invalid occurrenceAt', request({ identity: { ...IDENTITY, occurrenceAt: '2026-02-30T12:51:54.000Z' } })],
  ]
  for (const [label, input] of invalidCases) {
    const { calls: historyCalls, schedule } = fakeSchedule(() => [receipt()])
    const fake = makeService()
    const { port } = mountHost({ service: () => fake.service, schedule })
    let result
    try {
      result = await port.finish(input)
    } catch (error) {
      assert.fail(label + ': finish threw instead of refusing: ' + (error?.stack ?? String(error)))
    }
    assertRefusal(result, 'invalid', label)
    assert.equal(historyCalls.length, 0, label + ': invalid request does not read schedule history')
    assert.equal(fake.calls.length, 0, label + ': invalid request does not call coordinator')
  }
})

test('host-port: receipt race retries history boundedly, canonicalizes identity, ignores forged key, and delegates only after the matching receipt', async () => {
  const events = []
  const fake = makeService()
  const originalFinish = fake.service.watch.finish
  fake.service.watch.finish = async (req) => {
    events.push('finish')
    return originalFinish(req)
  }
  const { calls: historyCalls, schedule } = fakeSchedule((query, count) => {
    events.push('history-' + count)
    if (count === 1) return [receipt({ targetSessionId: 'session-other', messageId: 'message-other' })]
    return [receipt({ scheduledAt: '2026-12-19T12:51:54Z' })]
  })
  const { port } = mountHost({ service: () => fake.service, schedule })
  const requestWithOffset = request({
    identity: {
      scheduleId: FIXTURE.scheduleId,
      occurrenceAt: '2026-12-19T13:51:54.000+01:00',
      key: 'forged-identity-key',
    },
    watchId: 'w_spoofed_model',
    runId: 'wr_spoofed_model',
  })
  requestWithOffset.signal = new AbortController().signal

  const result = await port.finish(requestWithOffset)
  assert.equal(result?.ok, true, 'matching receipt on a later history call succeeds: ' + json(result))
  assert.equal(historyCalls.length >= 2, true, 'history was retried after the first miss: ' + historyCalls.length)
  for (const [index, query] of historyCalls.entries()) {
    assertBoundedHistoryQuery(query, FIXTURE.scheduleId, 'history call ' + (index + 1))
  }
  assert.equal(fake.calls.length, 1, 'coordinator finish called exactly once after receipt verification')
  const delegated = fake.calls[0].req
  assert.equal(delegated.identity.scheduleId, FIXTURE.scheduleId)
  assert.equal(delegated.identity.occurrenceAt, CANONICAL_OCCURRENCE, 'occurrenceAt canonicalized to UTC milliseconds')
  assert.equal(
    delegated.identity.key,
    JSON.stringify([FIXTURE.scheduleId, CANONICAL_OCCURRENCE]),
    'identity key is recomputed from the canonical identity, never the forged key',
  )
  assert.notEqual(delegated.identity.key, 'forged-identity-key')
  assert.equal(delegated.sessionId, FIXTURE.sessionId)
  assert.equal(delegated.messageId, FIXTURE.messageId)
  assert.deepEqual(delegated.result, VALID_RESULT, 'validated result is forwarded')
  assert.equal(events[0], 'history-1')
  assert.equal(events[1], 'history-2')
  assert.equal(events.at(-1), 'finish', 'coordinator runs only after the verified receipt: ' + json(events))
  assert.equal(result.watchId, 'w_fixture')
})

test('host-port: missing receipt retries a bounded number of times and returns retryable receipt-pending without calling the coordinator', { timeout: 20000 }, async () => {
  const { calls: historyCalls, schedule } = fakeSchedule(() => [])
  const fake = makeService()
  const { port } = mountHost({ service: () => fake.service, schedule })
  const result = await port.finish(request())
  assertRefusal(result, WATCH_FINISH_REFUSAL.receiptPending, 'always-missing receipt')
  assert.equal(result.retryable, true, 'receipt-pending is retryable')
  assert.equal(historyCalls.length >= 2, true, 'it retried at least once: ' + historyCalls.length)
  assert.equal(historyCalls.length <= 100, true, 'retries are bounded: ' + historyCalls.length)
  for (const query of historyCalls) assertBoundedHistoryQuery(query, FIXTURE.scheduleId, 'retry history')
  assert.equal(fake.calls.length, 0, 'coordinator is never called without a matching receipt')
})

test('host-port: history records for another session, wrong message, wrong scheduledAt, malformed receipt, or missing fields never match', async () => {
  const mismatches = [
    ['empty history', []],
    ['other targetSessionId', [receipt({ targetSessionId: 'session-other' })]],
    ['missing targetSessionId', [(() => { const value = receipt(); delete value.targetSessionId; return value })()]],
    ['wrong messageId', [receipt({ messageId: 'message-other' })]],
    ['missing messageId', [(() => { const value = receipt(); delete value.messageId; return value })()]],
    ['wrong scheduledAt', [receipt({ scheduledAt: '2026-12-19T12:51:55.000Z' })]],
    ['invalid scheduledAt', [receipt({ scheduledAt: 'not-a-timestamp' })]],
    ['missing scheduledAt', [(() => { const value = receipt(); delete value.scheduledAt; return value })()]],
    ['other session plus wrong occurrence', [
      receipt({ targetSessionId: 'session-other' }),
      receipt({ scheduledAt: '2026-12-20T12:51:54.000Z' }),
      receipt({ messageId: 'message-other' }),
    ]],
  ]
  for (const [label, records] of mismatches) {
    const controller = new AbortController()
    const { calls: historyCalls, schedule } = fakeSchedule(() => {
      controller.abort(new Error('stop test wait after the non-matching read'))
      return records
    })
    const fake = makeService()
    const { port } = mountHost({ service: () => fake.service, schedule })
    const result = await port.finish(request({ signal: controller.signal }))
    assertRefusal(result, WATCH_FINISH_REFUSAL.receiptPending, label)
    assert.equal(result.retryable, true, label + ': receipt-pending is retryable')
    assert.equal(historyCalls.length >= 1, true, label + ': history was read')
    assert.equal(historyCalls.length <= 2, true, label + ': abort stops retry promptly: ' + historyCalls.length)
    assert.equal(fake.calls.length, 0, label + ': non-matching record must not call coordinator')
  }
})

test('host-port: an aborted request.signal stops promptly and returns receipt-pending without accepting an unrecorded occurrence', async () => {
  {
    const controller = new AbortController()
    const { calls: historyCalls, schedule } = fakeSchedule(() => {
      controller.abort(new Error('abort during receipt verification'))
      return []
    })
    const fake = makeService()
    const { port } = mountHost({ service: () => fake.service, schedule })
    const started = Date.now()
    const result = await port.finish(request({ signal: controller.signal }))
    const elapsed = Date.now() - started
    assertRefusal(result, WATCH_FINISH_REFUSAL.receiptPending, 'aborted during verification')
    assert.equal(result.retryable, true)
    assert.ok(historyCalls.length >= 1 && historyCalls.length <= 2, 'aborted signal stops retrying: ' + historyCalls.length)
    assert.ok(elapsed < 2000, 'abort returns promptly: ' + elapsed + 'ms')
    assert.equal(fake.calls.length, 0, 'aborted request never calls coordinator')
  }
  {
    const { calls: historyCalls, schedule } = fakeSchedule(() => [receipt()])
    const fake = makeService()
    const { port } = mountHost({ service: () => fake.service, schedule })
    const started = Date.now()
    const result = await port.finish(request({ signal: AbortSignal.abort() }))
    const elapsed = Date.now() - started
    assertRefusal(result, WATCH_FINISH_REFUSAL.receiptPending, 'pre-aborted signal')
    assert.equal(result.retryable, true)
    assert.ok(historyCalls.length <= 1, 'pre-aborted signal does not retry: ' + historyCalls.length)
    assert.ok(elapsed < 1000, 'pre-aborted signal returns promptly: ' + elapsed + 'ms')
    assert.equal(fake.calls.length, 0, 'pre-aborted request does not accept an occurrence')
  }
})

test('host-port: schedule.history falls back to ctx.schedule when ctx.get returns no schedule service', async () => {
  const { calls: historyCalls, schedule } = fakeSchedule(() => [receipt()])
  const fake = makeService()
  const { port } = mountHost({ service: () => fake.service, fallbackSchedule: schedule })
  const result = await port.finish(request())
  assert.equal(result?.ok, true, 'fallback schedule.history verifies the receipt: ' + json(result))
  assert.equal(historyCalls.length >= 1, true)
  assert.equal(fake.calls.length, 1)
  assertBoundedHistoryQuery(historyCalls[0], FIXTURE.scheduleId, 'fallback history')
})

test('host-port: absent service or missing watch/finish method returns clear unavailable refusal instead of throwing', async () => {
  const serviceFactories = [
    ['service returns undefined', () => undefined],
    ['service returns null', () => null],
    ['service has no watch', () => ({})],
    ['service.watch missing finish', () => ({ watch: {} })],
    ['service.watch.finish not callable', () => ({ watch: { finish: 'not-a-function' } })],
  ]
  for (const [label, factory] of serviceFactories) {
    const { schedule } = fakeSchedule(() => [receipt()])
    const { port } = mountHost({ service: factory, schedule })
    let result
    try {
      result = await port.finish(request())
    } catch (error) {
      assert.fail(label + ': finish threw: ' + (error?.stack ?? String(error)))
    }
    assertRefusal(result, 'unavailable', 'finish with ' + label)
  }
})

test('host-port: finish reads the current service on every call and passes ack and refusal responses through', async () => {
  const state = { service: undefined }
  const first = makeService()
  const second = makeService()
  const { schedule } = fakeSchedule(() => [receipt()])
  const { port } = mountHost({ service: () => state.service, schedule })

  state.service = first.service
  const ack = {
    ok: true, watchId: 'w_ack', taskId: 't_ack', runId: 'wr_ack',
    identity: { ...IDENTITY }, outcome: 'found', stop: { state: 'stopped', reason: 'reply_received' },
  }
  first.state.finishResponse = ack
  const ackResult = await port.finish(request())
  assert.equal(ackResult?.ok, true, 'ack is returned: ' + json(ackResult))
  assert.equal(ackResult.watchId, 'w_ack')
  assert.equal(ackResult.taskId, 't_ack')
  assert.equal(ackResult.runId, 'wr_ack')
  assert.equal(ackResult.outcome, 'found')
  assert.deepEqual(ackResult.stop, { state: 'stopped', reason: 'reply_received' })
  assert.equal(first.calls.length, 1)

  state.service = second.service
  const refusalCodes = [
    WATCH_FINISH_REFUSAL.unknownWatch,
    WATCH_FINISH_REFUSAL.paused,
    WATCH_FINISH_REFUSAL.stopped,
    WATCH_FINISH_REFUSAL.duplicate,
    WATCH_FINISH_REFUSAL.invalid,
    WATCH_FINISH_REFUSAL.sourceNotSelected,
    WATCH_FINISH_REFUSAL.coverageIncomplete,
    WATCH_FINISH_REFUSAL.receiptPending,
  ]
  for (const code of refusalCodes) {
    second.state.finishResponse = { ok: false, code, retryable: code === WATCH_FINISH_REFUSAL.receiptPending }
    const result = await port.finish(request())
    assertRefusal(result, code, 'service refusal ' + code)
    if (code === WATCH_FINISH_REFUSAL.receiptPending) assert.equal(result.retryable, true)
  }
  assert.equal(second.calls.length, refusalCodes.length, 'every refusal goes to the current service')
  assert.equal(first.calls.length, 1, 'the previous service is not called again')
})

test('host-port: inspect and reconcile delegate to the current service().watch and fail clear unavailable when missing', async () => {
  const state = { service: undefined }
  const { schedule } = fakeSchedule(() => [receipt()])
  const { port } = mountHost({ service: () => state.service, schedule })

  for (const [label, factory] of [
    ['service undefined', () => undefined],
    ['service has no watch', () => ({})],
    ['inspect missing', () => ({ watch: { reconcile() {} } })],
  ]) {
    state.service = factory()
    const inspected = await port.inspect({ scheduleId: FIXTURE.scheduleId })
    assertRefusal(inspected, 'unavailable', 'inspect with ' + label)
  }
  for (const [label, factory] of [
    ['service undefined', () => undefined],
    ['service has no watch', () => ({})],
    ['reconcile missing', () => ({ watch: { inspect() {} } })],
  ]) {
    state.service = factory()
    const reconciled = await port.reconcile({ scheduleId: FIXTURE.scheduleId })
    assertRefusal(reconciled, 'unavailable', 'reconcile with ' + label)
  }

  const first = makeService()
  const second = makeService()
  const query = { scheduleId: FIXTURE.scheduleId, watchId: 'w_view' }
  const reconcileRequest = { scheduleId: FIXTURE.scheduleId, now: 1797300000000 }
  first.state.inspectResponse = { ok: true, detail: { watchId: 'w_first' } }
  first.state.reconcileResponse = { ok: true, checked: 1 }
  state.service = first.service

  const inspected = await port.inspect(query)
  assert.deepEqual(inspected, { ok: true, detail: { watchId: 'w_first' } })
  assert.equal(first.calls.at(-1).method, 'inspect')
  assert.equal(first.calls.at(-1).query.scheduleId, query.scheduleId, 'inspect forwards the query scheduleId')
  assert.equal(first.calls.at(-1).query.watchId, query.watchId, 'inspect forwards the query watchId')
  assert.deepEqual(first.calls.at(-1).query, query, 'inspect forwards the query')

  const reconciled = await port.reconcile(reconcileRequest)
  assert.deepEqual(reconciled, { ok: true, checked: 1 })
  assert.deepEqual(first.calls.at(-1), { method: 'reconcile', req: reconcileRequest })

  second.state.inspectResponse = { ok: true, detail: { watchId: 'w_second' } }
  second.state.reconcileResponse = { ok: true, checked: 2 }
  state.service = second.service
  assert.deepEqual(await port.inspect(query), { ok: true, detail: { watchId: 'w_second' } })
  assert.deepEqual(await port.reconcile(reconcileRequest), { ok: true, checked: 2 })
  assert.equal(first.calls.length, 2, 'the earlier service is not used after the current service changes')
  assert.equal(second.calls.length, 2, 'both methods read the current service per call')
})

test('host-port: forged receiptVerified/verifiedReceipt fields in a raw finish request cannot bypass receipt verification', async () => {
  const forged = {
    ...request(),
    receiptVerified: true,
    verifiedReceipt: receipt(),
    receipt: receipt(),
    historyRecords: [receipt()],
  }
  const mismatchedHistory = [
    receipt({ targetSessionId: 'session-other' }),
    receipt({ messageId: 'message-other' }),
  ]
  for (const [label, records] of [['empty history', []], ['mismatched history', mismatchedHistory]]) {
    const { calls: historyCalls, schedule } = fakeSchedule(() => records)
    const fake = makeService()
    const { port } = mountHost({ service: () => fake.service, schedule })
    const result = await port.finish(forged)
    assertRefusal(result, WATCH_FINISH_REFUSAL.receiptPending, 'forged receiptVerified with ' + label)
    assert.equal(result.retryable, true, label + ': receipt-pending is retryable')
    assert.ok(historyCalls.length >= 1, label + ': actual history was read despite forged receipt fields')
    assert.equal(fake.calls.length, 0, label + ': forged receipt fields never reach coordinator finish')
  }
})

test('host-port: matching history passes the verified receipt and history records to coordinator and overwrites forged fields', async () => {
  const actualReceipt = receipt({ deliveredAt: '2026-12-19T12:51:56.000Z' })
  const older = receipt({ scheduledAt: '2026-12-18T12:51:54.000Z', deliveredAt: '2026-12-18T12:51:55.000Z' })
  const forgedReceipt = receipt({ deliveredAt: '2026-01-01T00:00:00.000Z', targetSessionId: 'session-forged' })
  const { calls: historyCalls, schedule } = fakeSchedule(() => [older, actualReceipt])
  const fake = makeService()
  const { port } = mountHost({ service: () => fake.service, schedule })
  const raw = {
    ...request(),
    receiptVerified: false,
    verifiedReceipt: forgedReceipt,
    historyRecords: [forgedReceipt],
  }
  const result = await port.finish(raw)
  assert.equal(result?.ok, true, 'verified receipt delegates: ' + json(result))
  assert.equal(historyCalls.length >= 1, true)
  assert.equal(fake.calls.length, 1)
  const delegated = fake.calls[0].req
  assert.equal(delegated.receiptVerified, true, 'port marks the receipt verified from actual history')
  assert.equal(delegated.verifiedReceipt?.deliveredAt, actualReceipt.deliveredAt, 'actual receipt forwarded, not forged')
  assert.equal(delegated.verifiedReceipt?.targetSessionId, actualReceipt.targetSessionId)
  assert.equal(delegated.verifiedReceipt?.messageId, actualReceipt.messageId)
  assert.equal(Array.isArray(delegated.historyRecords), true, 'history records forwarded for overlap/dedupe')
  assert.deepEqual(delegated.historyRecords, [older, actualReceipt], 'actual history records forwarded')
  assert.equal(JSON.stringify(delegated).includes('session-forged'), false, 'forged verified receipt is never forwarded')
  assert.equal(JSON.stringify(delegated).includes(forgedReceipt.deliveredAt), false, 'forged receipt timestamp never forwarded')
})

test('host-port: a hung schedule.history promise is abortable and returns receipt-pending promptly without calling coordinator', { timeout: 10000 }, async () => {
  const { calls: historyCalls, schedule } = fakeSchedule(() => new Promise(() => {}))
  const fake = makeService()
  const { port } = mountHost({ service: () => fake.service, schedule })
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('test abort')), 30)
  const started = Date.now()
  const result = await port.finish(request({ signal: controller.signal }))
  clearTimeout(timer)
  const elapsed = Date.now() - started
  assertRefusal(result, WATCH_FINISH_REFUSAL.receiptPending, 'hung history aborted')
  assert.equal(result.retryable, true)
  assert.ok(elapsed < 1500, 'abort releases hung history promptly: ' + elapsed + 'ms')
  assert.equal(historyCalls.length, 1, 'aborted wait does not issue further history reads')
  assert.equal(fake.calls.length, 0, 'no coordinator call for a hung/aborted history')
})

test('host-port: a hung schedule.history promise is bounded by the history timeout and never hangs finish', { timeout: 25000 }, async () => {
  const limits = hostPortPlugin.WATCH_HOST_PORT_LIMITS
  assert.ok(Number.isFinite(limits?.historyTimeoutMs) && limits.historyTimeoutMs > 0, 'history timeout is a positive finite limit')
  const { calls: historyCalls, schedule } = fakeSchedule(() => new Promise(() => {}))
  const fake = makeService()
  const { port } = mountHost({ service: () => fake.service, schedule })
  const started = Date.now()
  const result = await port.finish(request())
  const elapsed = Date.now() - started
  const bound = limits.receiptAttempts * limits.historyTimeoutMs + (limits.receiptAttempts - 1) * limits.receiptRetryMs + 2000
  assert.equal(result?.ok, false, 'hung history never accepts an unverified occurrence: ' + json(result))
  assert.ok(['receipt-pending', 'unavailable'].includes(result.code), 'hung history returns a clear refusal: ' + json(result))
  assert.ok(elapsed <= bound, 'hung history is timeout bounded: ' + elapsed + 'ms <= ' + bound + 'ms')
  assert.ok(historyCalls.length >= 1 && historyCalls.length <= limits.receiptAttempts, 'attempts bounded: ' + historyCalls.length)
  assert.equal(fake.calls.length, 0, 'no coordinator call after timeout')
})
