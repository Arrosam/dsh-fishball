/**
 * fishball-test-helpers ./sse-wire: a JSON Server-Sent Events stream read from Node.
 * Techniques: EP over event framings for sseEvents (LF, CRLF, one leading space, several data lines,
 * no data line, comments, incomplete tail, empty buffer), BVA on a UTF-8 character split at its
 * byte boundary across two network chunks, and ST for a probe's stream (open → messages → wait
 * met / budget → own close: no error; open → server destroys the connection: error, wait rejects).
 * A node:http loopback server plays the stream.
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'
import { JsonSseProbe, SSE_WIRE, sseEvents } from '../sse-wire.mjs'

const T = Object.freeze({
  host: '127.0.0.1',
  type: 'text/event-stream; charset=utf-8',
  header: 'x-fbtest-probe',
  headerValue: 'fbtest-1',
  routes: Object.freeze({ stream: '/fbtest/stream', destroy: '/fbtest/destroy' }),
  // '鱼' is three UTF-8 bytes; the split falls inside it.
  split: '鱼',
  splitAt: 1,
  gapMs: 15,
  shortBudgetMs: 40,
  notJson: 'not json',
})

const FRAME_ROWS = Object.freeze([
  { row: 1, why: 'LF ends an event', buffer: 'data: a\n\n', data: ['a'], rest: '' },
  { row: 2, why: 'CRLF ends an event', buffer: 'data: a\r\n\r\n', data: ['a'], rest: '' },
  { row: 3, why: 'only one leading space goes', buffer: 'data:  two\n\n', data: [' two'], rest: '' },
  { row: 4, why: 'no space to remove', buffer: 'data:x\n\n', data: ['x'], rest: '' },
  { row: 5, why: 'data lines join with a newline (LF and CRLF)', buffer: 'data: a\ndata: b\n\ndata: c\r\ndata: d\r\n\r\n', data: ['a\nb', 'c\nd'], rest: '' },
  { row: 6, why: 'events with no data line are skipped', buffer: 'event: ping\nid: 1\n\n: keepalive\n\ndata: z\n\n', data: ['z'], rest: '' },
  { row: 7, why: 'the incomplete tail is the rest', buffer: 'data: a\n\ndata: partial', data: ['a'], rest: 'data: partial' },
  { row: 8, why: 'one line end is not a blank line', buffer: 'data: a\n', data: [], rest: 'data: a\n' },
  { row: 9, why: 'empty buffer', buffer: '', data: [], rest: '' },
])
test('HLP-SSE-EP-01 sseEvents splits complete events at a blank line and keeps the incomplete rest', () => {
  for (const r of FRAME_ROWS) assert.deepEqual(sseEvents(r.buffer), { data: r.data, rest: r.rest }, `row ${r.row}: ${r.why}`)
})

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const frame = (data) => `data: ${data}\n\n`

/** A loopback stream server; `seen` keeps each request's headers. Closed after the test. */
async function startServer(t) {
  const seen = []
  const server = http.createServer(async (req, res) => {
    seen.push(req.headers)
    res.writeHead(200, { 'content-type': T.type })
    res.write(frame(JSON.stringify({ n: 1 })))
    if (req.url === T.routes.destroy) {
      await pause(T.gapMs)
      res.socket.destroy()
      return
    }
    // One UTF-8 character's bytes in two network chunks.
    const bytes = Buffer.from(frame(JSON.stringify({ s: T.split })))
    const cut = bytes.indexOf(Buffer.from(T.split)) + T.splitAt
    res.write(bytes.subarray(0, cut))
    await pause(T.gapMs)
    res.write(bytes.subarray(cut))
    res.write(`data: ${T.notJson}\r\n\r\n`)
  })
  await new Promise((resolve) => server.listen(0, T.host, resolve))
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }))
  return { seen, url: (route) => `http://${T.host}:${server.address().port}${route}` }
}

test('HLP-SSE-ST-01 a probe reads JSON messages in order across split chunks; wait meets or times out; its own close leaves no error', async (t) => {
  const server = await startServer(t)
  const probe = await JsonSseProbe.open(server.url(T.routes.stream), { headers: { [T.header]: T.headerValue } })
  assert.equal(probe.status, 200)
  assert.equal(probe.type, T.type)
  assert.equal(server.seen[0].accept, SSE_WIRE.accept)
  assert.equal(server.seen[0][T.header], T.headerValue)
  const met = await probe.wait((messages) => messages.length >= 3 && messages)
  assert.deepEqual(met, [{ n: 1 }, { s: T.split }, { unparsable: T.notJson }])
  assert.deepEqual(probe.messages, met)
  assert.ok(!(await probe.wait(() => false, T.shortBudgetMs)), 'falsy at the budget')
  await probe.close()
  assert.equal(probe.error, null, 'the probe\'s own close is not a failure')
})

test('HLP-SSE-ST-02 a connection the server destroys mid-stream is kept as error and fails wait', async (t) => {
  const server = await startServer(t)
  const probe = await JsonSseProbe.open(server.url(T.routes.destroy))
  await assert.rejects(probe.wait(() => false))
  assert.ok(probe.error, 'the read failure is kept')
  assert.deepEqual(probe.messages, [{ n: 1 }], 'messages before the failure stay')
  await probe.close()
})
