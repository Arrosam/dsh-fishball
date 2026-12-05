/**
 * dsh-test-support ./pending-requests: request/reply by id, each request settled once.
 * Techniques: ST over one request's life (waiting → resolved / rejected / timed out / send threw /
 * rejected by rejectAll → late replies ignored); BVA on the timeout (one tick short still waits, at
 * the limit it rejects). The DevTools client built on it is covered in chromium.test.mjs.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { PendingRequests } from 'dsh-test-support/pending-requests'
import { OUTCOME, outcome } from './fixtures/outcome.mjs'

const T = Object.freeze({ ...OUTCOME, value: 'tstest-value', other: 'tstest-other', timeoutMs: 50, unknownId: -1 })
const errorOf = (name) => new Error(name)

/** Requests whose send records the ids it is given. */
function recorded() {
  const pending = new PendingRequests()
  const ids = []
  const ask = (options) => pending.request((id) => { ids.push(id) }, options)
  return { pending, ids, ask }
}

test('TS-PEND-ST-01 resolve and reject settle their own request once; send runs synchronously; a late or unknown reply answers false', async () => {
  const { pending, ids, ask } = recorded()
  const first = ask()
  const second = ask()
  assert.equal(ids.length, 2, 'send is called synchronously')
  assert.notEqual(ids[0], ids[1])
  assert.equal(pending.size, 2)
  assert.equal(pending.resolve(ids[1], T.other), true)
  assert.equal(pending.reject(ids[0], errorOf(T.value)), true)
  assert.deepEqual(await outcome(second), { state: T.fulfilled, value: T.other })
  assert.equal((await outcome(first)).error.message, T.value)
  assert.equal(pending.size, 0)
  for (const id of ids) {
    assert.equal(pending.resolve(id, T.value), false)
    assert.equal(pending.reject(id, errorOf(T.value)), false)
  }
  assert.equal(pending.resolve(T.unknownId, T.value), false)
})

test('TS-PEND-ST-02 a send that throws rejects that request with the thrown error', async () => {
  const pending = new PendingRequests()
  const thrown = errorOf(T.value)
  let sentId
  const request = pending.request((id) => { sentId = id; throw thrown })
  assert.deepEqual(await outcome(request), { state: T.rejected, error: thrown })
  assert.equal(pending.size, 0)
  assert.equal(pending.resolve(sentId, T.value), false)
})

test('TS-PEND-ST-03 timeout: one tick short still waits; at the limit timeoutError() rejects and a later reply answers false', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { pending, ids, ask } = recorded()
  const timedOut = errorOf(T.value)
  const request = ask({ timeoutMs: T.timeoutMs, timeoutError: () => timedOut })
  const settled = request.then(() => T.fulfilled, (error) => error)
  t.mock.timers.tick(T.timeoutMs - 1)
  assert.equal(pending.size, 1, 'one tick short of the timeout the request still waits')
  t.mock.timers.tick(1)
  assert.equal(await settled, timedOut)
  assert.equal(pending.size, 0)
  assert.equal(pending.resolve(ids[0], T.value), false)
})

test('TS-PEND-ST-04 rejectAll rejects every waiting request; every later request rejects at once without sending', async () => {
  const { pending, ids, ask } = recorded()
  const waiting = [ask(), ask()]
  const closed = errorOf(T.value)
  pending.rejectAll(closed)
  for (const request of waiting) assert.deepEqual(await outcome(request), { state: T.rejected, error: closed })
  assert.equal(pending.size, 0)
  const sent = ids.length
  assert.deepEqual(await outcome(ask()), { state: T.rejected, error: closed })
  assert.equal(ids.length, sent, 'a request after rejectAll is never sent')
  assert.equal(pending.resolve(ids[0], T.value), false)
})
