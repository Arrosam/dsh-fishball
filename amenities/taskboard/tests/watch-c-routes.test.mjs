// Black-box contract tests for Slice C's owner Watch routes (WATCH_ROUTE pause/resume).
// Expectations derive only from the Watch redesign requirements and the existing owner-route conventions.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerWatchRoutes } from '../src/watch-routes.js'
import { WATCH_ROUTE } from '../src/watch/constants.js'
import { ROUTE } from '../src/constants/host.js'
import { CODE } from '../src/constants/transitions.js'

const PATHS = Object.freeze([WATCH_ROUTE.pause, WATCH_ROUTE.resume])
const JSON_HEADERS = Object.freeze({ 'content-type': 'application/json', 'cache-control': 'no-store' })

const postRequest = (path, body, { raw = false } = {}) => new Request('http://localhost' + path, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: raw ? body : JSON.stringify(body),
})

async function assertJsonResponse(response, status, expected, label = '') {
  assert.equal(response.status, status, label + ': HTTP status')
  assert.equal(response.headers.get('content-type'), JSON_HEADERS['content-type'], label + ': content-type')
  assert.equal(response.headers.get('cache-control'), JSON_HEADERS['cache-control'], label + ': cache-control')
  const body = await response.json()
  assert.deepEqual(body, expected, label + ': JSON envelope ' + JSON.stringify(body))
  return body
}

const thrownRefusal = (code, extra = {}) => Object.assign(new Error(code), { code, ...extra })

function setup({ bound, service } = {}) {
  const registrations = []
  const withdrawn = []
  let serviceCalls = 0
  let modelCalls = 0
  let onBoardCalls = 0
  let current = bound
  const ctx = {
    connection: {
      fetch: {
        register(entry) {
          registrations.push(entry)
          return async () => { withdrawn.push(entry.path) }
        },
      },
    },
  }
  const serviceFn = service ?? (() => { serviceCalls += 1; return current })
  const dispose = registerWatchRoutes(ctx, {
    service: serviceFn,
    models: async () => { modelCalls += 1; return [] },
    onBoard: () => { onBoardCalls += 1; return () => {} },
  })
  const entryOf = (path) => {
    const entry = registrations.find((candidate) => candidate.path === path)
    assert.ok(entry, 'registered route for ' + path)
    return entry
  }
  const call = (path, body, options) => entryOf(path).fetch(postRequest(path, body, options))
  return {
    ctx, registrations, withdrawn, dispose, serviceCalls: () => serviceCalls,
    modelCalls: () => modelCalls, onBoardCalls: () => onBoardCalls, entryOf, call,
    setBound: (value) => { current = value },
  }
}

test('WATCH-C-ROUTES-REG: registers exactly the two owner POST routes with buffered request bodies and withdraws both', async () => {
  assert.equal(WATCH_ROUTE.pause, '/api/fishball-taskboard/watch/pause')
  assert.equal(WATCH_ROUTE.resume, '/api/fishball-taskboard/watch/resume')
  assert.equal(ROUTE.requestBody, 'buffered')
  const h = setup({ bound: { watchPause() {}, watchResume() {} } })
  assert.equal(typeof h.dispose, 'function', 'registerWatchRoutes returns a disposer')
  assert.equal(h.registrations.length, 2, 'exactly two route registrations')
  assert.deepEqual(h.registrations.map((entry) => entry.path).sort(), [...PATHS].sort(), 'only pause and resume paths')
  for (const entry of h.registrations) {
    assert.deepEqual(entry.methods, ['POST'], entry.path + ': POST only (no GET)')
    assert.ok(!entry.methods.includes('GET'), entry.path + ': must not expose GET')
    assert.equal(entry.requestBody, ROUTE.requestBody, entry.path + ': buffered requestBody')
    assert.equal(entry.requestBody, 'buffered', entry.path + ': requestBody value')
    assert.equal(typeof entry.fetch, 'function', entry.path + ': fetch handler')
  }
  assert.equal(h.serviceCalls(), 0, 'registering does not resolve or touch the service')
  await h.dispose()
  assert.equal(h.withdrawn.length, 2, 'both registrations withdrawn')
  assert.deepEqual([...h.withdrawn].sort(), [...PATHS].sort(), 'each registration withdrawn once')
})

test('WATCH-C-ROUTES-LAZY: resolves service() lazily, answers 503 board-unavailable while unbound, then serves late binding', async () => {
  const h = setup({ bound: undefined })
  assert.equal(h.serviceCalls(), 0, 'service() is not called during registration')
  for (const path of PATHS) {
    const response = await h.call(path, { taskId: 't_1', expectedVersion: 1 })
    await assertJsonResponse(response, 503, { ok: false, code: 'board-unavailable' }, path + ' unbound')
  }
  assert.ok(h.serviceCalls() >= 2, 'service() resolved per request')
  h.setBound(null)
  await assertJsonResponse(await h.call(WATCH_ROUTE.pause, { taskId: 't_1', expectedVersion: 1 }), 503, { ok: false, code: 'board-unavailable' }, 'null service')
  const calls = { pause: [], resume: [] }
  h.setBound({
    watchPause(body) { calls.pause.push(body); return { ok: true, revision: 4, task: { id: body.taskId } } },
    watchResume(body) { calls.resume.push(body); return { ok: true, revision: 5, task: { id: body.taskId } } },
  })
  const body = { taskId: 't_1', expectedVersion: 2 }
  await assertJsonResponse(await h.call(WATCH_ROUTE.pause, body), 200, { ok: true, revision: 4, task: { id: 't_1' } }, 'late bound pause')
  assert.deepEqual(calls.pause, [body], 'late-bound service method called with parsed body')
  assert.deepEqual(calls.resume, [], 'resume not called by pause')
  await h.dispose()
})

test('WATCH-C-ROUTES-INPUT: invalid JSON and non-object JSON bodies answer 400 invalid-input without calling the service', async () => {
  const calls = []
  const h = setup({ bound: {
    watchPause(body) { calls.push(['pause', body]); return { ok: true } },
    watchResume(body) { calls.push(['resume', body]); return { ok: true } },
  } })
  const BAD = Object.freeze([
    ['malformed JSON', '{'], ['empty body', ''], ['array', '[]'], ['null', 'null'],
    ['number', '42'], ['string', '"fbtest"'], ['boolean', 'true'],
  ])
  for (const path of PATHS) {
    for (const [label, raw] of BAD) {
      const response = await h.call(path, undefined, { raw })
      await assertJsonResponse(response, 400, { ok: false, code: 'invalid-input' }, path + ' ' + label)
    }
  }
  assert.deepEqual(calls, [], 'service is not called for rejected bodies')
  await h.dispose()
})

test('WATCH-C-ROUTES-SUCCESS: pause and resume each call only their own method once with the parsed body and return the service fields with JSON/no-store headers', async () => {
  const calls = { pause: [], resume: [] }
  const results = Object.freeze({
    pause: { ok: true, revision: 7, task: { id: 't_1', watch: { statusChip: 'paused' } } },
    resume: { ok: true, revision: 8, task: { id: 't_1', watch: { statusChip: 'active' } } },
  })
  const h = setup({ bound: {
    async watchPause(body) { calls.pause.push(body); return results.pause },
    async watchResume(body) { calls.resume.push(body); return results.resume },
  } })
  const pauseBody = { taskId: 't_1', expectedVersion: 4 }
  await assertJsonResponse(await h.call(WATCH_ROUTE.pause, pauseBody), 200, results.pause, 'pause success')
  assert.deepEqual(calls.pause, [pauseBody], 'watchPause called once with parsed JSON object')
  assert.deepEqual(calls.resume, [], 'pause success never calls watchResume')
  const resumeBody = { taskId: 't_1', expectedVersion: 5 }
  await assertJsonResponse(await h.call(WATCH_ROUTE.resume, resumeBody), 200, results.resume, 'resume success')
  assert.deepEqual(calls.pause, [pauseBody], 'resume success never calls watchPause again')
  assert.deepEqual(calls.resume, [resumeBody], 'watchResume called once with parsed JSON object')
  await h.dispose()
})

test('WATCH-C-ROUTES-UNAVAILABLE: a bound service without the required method (absent or not a function) answers 503 watch-unavailable without throwing', async () => {
  const cases = Object.freeze([
    [WATCH_ROUTE.pause, 'no methods on service', {}, null],
    [WATCH_ROUTE.resume, 'no methods on service', {}, null],
    [WATCH_ROUTE.pause, 'only resume present', {}, 'resume'],
    [WATCH_ROUTE.resume, 'only pause present', {}, 'pause'],
    [WATCH_ROUTE.pause, 'pause not a function', { watchPause: 'nope' }, 'resume'],
    [WATCH_ROUTE.resume, 'resume not a function', { watchResume: 17 }, 'pause'],
  ])
  for (const [path, label, baseBound, other] of cases) {
    let otherCalls = 0
    const bound = { ...baseBound }
    if (other) bound[other === 'pause' ? 'watchPause' : 'watchResume'] = () => { otherCalls += 1; return { ok: true } }
    const h = setup({ bound })
    const response = await h.call(path, { taskId: 't_1', expectedVersion: 1 })
    await assertJsonResponse(response, 503, { ok: false, code: 'watch-unavailable' }, label)
    assert.equal(otherCalls, 0, label + ': the other service method is never called')
    await h.dispose()
  }
})

test('WATCH-C-ROUTES-RETURN-REFUSAL: a service result {ok:false, code,...} is returned as a refusal envelope with the mapped status, never as a success', async () => {
  const cases = Object.freeze([
    [400, { ok: false, code: 'invalid-input', field: 'taskId', hint: 'fbtest hint' }],
    [409, { ok: false, code: 'stale', field: 'expectedVersion' }],
    [404, { ok: false, code: 'not-found' }],
    [503, { ok: false, code: 'board-unavailable' }],
    [409, { ok: false, code: CODE.notAllowed, hint: 'fbtest transition hint' }],
  ])
  for (const path of PATHS) {
    for (const [status, result] of cases) {
      const h = setup({ bound: {
        watchPause() { return result },
        watchResume() { return result },
      } })
      const response = await h.call(path, { taskId: 't_1', expectedVersion: 1 })
      await assertJsonResponse(response, status, result, path + ' returned ' + result.code)
      await h.dispose()
    }
  }
})

test('WATCH-C-ROUTES-THROWN: thrown board refusals mirror routes.js status mapping and envelope (field, hint and transition details preserved)', async () => {
  const transition = Object.freeze({
    ok: false, code: CODE.notAllowed, taskId: 't_1', from: 'watching', to: 'done', allowed: ['dropped'], hint: 'fbtest transition hint',
  })
  const transitionError = () => Object.assign(new Error(transition.code), { code: transition.code, transition })
  const CASES = Object.freeze([
    ['invalid-input with field and hint', 400, () => thrownRefusal(CODE.invalidInput, { field: 'taskId', details: { hint: 'fbtest hint' } }), { ok: false, code: CODE.invalidInput, field: 'taskId', hint: 'fbtest hint' }],
    ['limit-reached', 400, () => thrownRefusal(CODE.limitReached, { field: 'tasks' }), { ok: false, code: CODE.limitReached, field: 'tasks' }],
    ['default-project', 400, () => thrownRefusal(CODE.defaultProject), { ok: false, code: CODE.defaultProject }],
    ['not-found', 404, () => thrownRefusal(CODE.notFound), { ok: false, code: CODE.notFound }],
    ['project-not-found', 404, () => thrownRefusal(CODE.projectNotFound), { ok: false, code: CODE.projectNotFound }],
    ['procedure-not-found', 404, () => thrownRefusal(CODE.procedureNotFound), { ok: false, code: CODE.procedureNotFound }],
    ['board-unavailable', 503, () => thrownRefusal(CODE.unavailable), { ok: false, code: CODE.unavailable }],
    ['TASK_ARCHIVE_INCOMPLETE', 503, () => thrownRefusal(CODE.archiveIncomplete), { ok: false, code: CODE.archiveIncomplete }],
    ['TASK_REOPEN_FAILED', 503, () => thrownRefusal(CODE.reopenFailed), { ok: false, code: CODE.reopenFailed }],
    ['stale', 409, () => thrownRefusal(CODE.stale, { field: 'expectedVersion' }), { ok: false, code: CODE.stale, field: 'expectedVersion' }],
    ['other known code', 409, () => thrownRefusal(CODE.taskClosed), { ok: false, code: CODE.taskClosed }],
    ['transition refusal with details', 409, transitionError, transition],
    ['unknown thrown Error', 503, () => new Error('fbtest unknown failure'), { ok: false, code: CODE.unavailable }],
    ['unknown refusal code', 503, () => thrownRefusal('fbtest-unknown-code'), { ok: false, code: CODE.unavailable }],
  ])
  for (const path of PATHS) {
    for (const [label, status, makeError, expected] of CASES) {
      let ownCalls = 0
      const own = path === WATCH_ROUTE.pause ? 'watchPause' : 'watchResume'
      const bound = {}
      bound[own] = () => { ownCalls += 1; throw makeError() }
      const h = setup({ bound })
      const response = await h.call(path, { taskId: 't_1', expectedVersion: 1 })
      await assertJsonResponse(response, status, expected, path + ' ' + label)
      assert.equal(ownCalls, 1, label + ': service called once')
      await h.dispose()
    }
  }
})

test('WATCH-C-ROUTES-NO-MUTATION: a refusal changes no board state by the route and calls no other service method, models or onBoard', async () => {
  const board = { revision: 1, tasks: [{ id: 't_1', kind: 'watching', status: 'watching', version: 2, watch: { model: 'scheduled', statusChip: 'active' } }] }
  const snapshot = structuredClone(board)
  for (const [path, own, other] of [[WATCH_ROUTE.pause, 'watchPause', 'watchResume'], [WATCH_ROUTE.resume, 'watchResume', 'watchPause']]) {
    const calls = { watchPause: 0, watchResume: 0 }
    const bound = {}
    bound[own] = () => { calls[own] += 1; throw thrownRefusal(CODE.stale, { field: 'expectedVersion' }) }
    bound[other] = () => { calls[other] += 1; return { ok: true, revision: 99 } }
    const h = setup({ bound })
    const response = await h.call(path, { taskId: 't_1', expectedVersion: 1 })
    await assertJsonResponse(response, 409, { ok: false, code: CODE.stale, field: 'expectedVersion' }, path + ' refusal')
    assert.deepEqual(board, snapshot, path + ': board state unchanged by the route')
    assert.equal(calls[own], 1, path + ': only its own method called once')
    assert.equal(calls[other], 0, path + ': the other method not called')
    assert.deepEqual([h.modelCalls(), h.onBoardCalls()], [0, 0], path + ': models/onBoard untouched')
    await h.dispose()
  }
})

