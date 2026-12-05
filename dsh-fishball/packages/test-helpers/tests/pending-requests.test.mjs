/**
 * fishball-test-helpers ./pending-requests and ./browser's Devtools client. ST over one request's life
 * (waiting → resolved / rejected / timed out / send threw / rejected by rejectAll → late replies
 * ignored), BVA on the timeout (one tick short still waits), and ST for the Devtools socket
 * (open → close or error → every outstanding and later send rejects; a late reply is harmless).
 * EP over the frames the client reads: a result reply, an error reply, an event without id.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { PendingRequests } from '../pending-requests.mjs'
import { Devtools } from '../browser.mjs'

const T = Object.freeze({
  value: 'fbtest-value', other: 'fbtest-other', timeoutMs: 50, unknownId: -1,
  method: 'Runtime.evaluate', params: { expression: '1' }, session: 'fbtest-session', event: 'Page.loadEventFired',
  message: 'fbtest-remote-error', promptMs: 200, endings: ['close', 'error'],
  pending: 'pending', fulfilled: 'fulfilled', rejected: 'rejected',
})
const errorOf = (name) => new Error(name)

/** Settle state of a promise within a bounded wait: a hang shows as 'pending', never as a stuck test. */
function outcome(promise, ms = T.promptMs) {
  let timer
  const hang = new Promise((resolve) => { timer = setTimeout(() => resolve({ state: T.pending }), ms) })
  const settled = promise.then((value) => ({ state: T.fulfilled, value }), (error) => ({ state: T.rejected, error }))
  return Promise.race([settled, hang]).finally(() => clearTimeout(timer))
}

/** Requests whose send records the ids it is given. */
function recorded() {
  const pending = new PendingRequests()
  const ids = []
  const ask = (options) => pending.request((id) => { ids.push(id) }, options)
  return { pending, ids, ask }
}

test('HLP-PEND-ST-01 resolve and reject settle their own request once; send runs synchronously; a late or unknown reply answers false', async () => {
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

test('HLP-PEND-ST-02 a send that throws rejects that request with the thrown error', async () => {
  const pending = new PendingRequests()
  const thrown = errorOf(T.value)
  let sentId
  const request = pending.request((id) => { sentId = id; throw thrown })
  assert.deepEqual(await outcome(request), { state: T.rejected, error: thrown })
  assert.equal(pending.size, 0)
  assert.equal(pending.resolve(sentId, T.value), false)
})

test('HLP-PEND-ST-03 timeout: one tick short still waits; at the limit timeoutError() rejects and a later reply answers false', async (t) => {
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

test('HLP-PEND-ST-04 rejectAll rejects every waiting request; every later request rejects at once without sending', async () => {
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

/** A WebSocket-like stub: the client listens with addEventListener and sends JSON strings. */
class StubSocket extends EventTarget {
  frames = []
  send(frame) { this.frames.push(JSON.parse(frame)) }
  deliver(data) { this.dispatchEvent(Object.assign(new Event('message'), { data: JSON.stringify(data) })) }
  end(type) { this.dispatchEvent(new Event(type)) }
}

test('HLP-DEVT-EP-01 send frames method, params and sessionId; replies settle by id (result / error message); a frame without id is an event', async () => {
  const socket = new StubSocket()
  const devtools = new Devtools(socket)
  const events = []
  devtools.onEvent((frame) => events.push(frame))
  const ok = devtools.send(T.method, T.params, T.session)
  const failed = devtools.send(T.method, T.params)
  const [okFrame, failedFrame] = socket.frames
  assert.equal(okFrame.method, T.method)
  assert.deepEqual(okFrame.params, T.params)
  assert.equal(okFrame.sessionId, T.session)
  assert.notEqual(okFrame.id, failedFrame.id)
  socket.deliver({ id: failedFrame.id, error: { message: T.message } })
  socket.deliver({ method: T.event, params: T.params })
  socket.deliver({ id: okFrame.id, result: T.value })
  assert.deepEqual(await outcome(ok), { state: T.fulfilled, value: T.value })
  const refused = await outcome(failed)
  assert.equal(refused.state, T.rejected)
  assert.match(refused.error.message, new RegExp(T.message))
  assert.deepEqual(events, [{ method: T.event, params: T.params }])
})

for (const ending of T.endings) {
  test('HLP-DEVT-ST-01 socket ' + ending + ': outstanding and later sends reject promptly; a late reply changes nothing', async () => {
    const socket = new StubSocket()
    const devtools = new Devtools(socket)
    const events = []
    devtools.onEvent((frame) => events.push(frame))
    const outstanding = [devtools.send(T.method, T.params), devtools.send(T.method, T.params, T.session)]
    socket.end(ending)
    for (const request of outstanding) assert.equal((await outcome(request)).state, T.rejected)
    assert.equal((await outcome(devtools.send(T.method, T.params))).state, T.rejected)
    for (const frame of socket.frames) socket.deliver({ id: frame.id, result: T.value })
    assert.deepEqual(events, [])
  })
}
