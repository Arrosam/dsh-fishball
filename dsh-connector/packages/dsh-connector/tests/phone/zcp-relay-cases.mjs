/**
 * ZCP-RELAY: the connector's relay client (design §6.4).
 *
 * - isRelayUrl: Equivalence Partitioning (wss / ws / https / comma / blank / not a string).
 * - relayEndpoint, helloText: the paths and the signed text.
 * - socketStream: a Duplex over a WebSocket (both directions, the far end closing).
 * - createRelayLink: State Transition starting → (challenge → hello) → on → (open → accept) → failed → re-dial →
 *   off; Boundary Value on the backoff (delay - 1 ms: no dial; delay: a dial; 1 s doubling, capped at 60 s; reset
 *   after a ready). The hello's signature is checked with node:crypto against the identity's public key.
 * Level: unit with a fake WebSocket class (zcp-fakes.mjs) and the fake clock.
 */
import assert from 'node:assert/strict'
import { createPublicKey, verify } from 'node:crypto'
import { Duplex } from 'node:stream'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { settle } from 'dsh-connector-test-helpers/wait'
import { fakeTime, recordingLogger } from './fakes.mjs'
import { CERT, RELAY, ZF, ZWAIT } from './zcp-constants.mjs'
import { FakeWebSocket, memoryTable, within } from './zcp-fakes.mjs'
import { zcp } from './zcp-subject.mjs'

const ID = Object.freeze({ cap: 'ZCP-RELAY-BVA-02', url: 'ZCP-RELAY-EP-01', text: 'ZCP-RELAY-EP-02', stream: 'ZCP-RELAY-EP-03', st: 'ZCP-RELAY-ST-01', backoff: 'ZCP-RELAY-BVA-01' })
const MS = 1
/** The backoff delays the design names: 1 s doubling, capped at 60 s. */
const DELAYS = Object.freeze([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000])
/** The lead's review fix (2026-12-10): at most this many accepted streams at once. */
const MAX_STREAMS = 32

/** A relay link over a fresh identity, the fake WebSocket and the fake clock. */
async function relayWorld(sdk) {
  FakeWebSocket.reset()
  const identity = await (await zcp(sdk, 'identity')).createIdentityStore(memoryTable()).load()
  const time = fakeTime(ZF.t0)
  const accepted = []
  const link = (await zcp(sdk, 'relay')).createRelayLink({ WebSocket: FakeWebSocket, url: ZF.relayUrl, identity, accept: (duplex) => { accepted.push(duplex) }, timers: time.timers, logger: recordingLogger() })
  await settle()
  return { identity, time, accepted, link, sockets: () => FakeWebSocket.made, control: () => FakeWebSocket.made.filter((s) => new URL(s.url).pathname.endsWith(RELAY.hostPath)) }
}
/** The control socket opens, is challenged and answers; `ready` then ends the handshake. */
async function handshake(ws, { ready = true } = {}) {
  await ws.open()
  await ws.receive(JSON.stringify({ t: RELAY.message.challenge, nonce: ZF.nonce }))
  if (ready) await ws.receive(JSON.stringify({ t: RELAY.message.ready }))
}
const pathOf = (url) => new URL(ZF.relayUrl).pathname.replace(/\/$/, '') + url

export function registerRelayCases(sdk) {
  const URL_TABLE = Object.freeze([
    ['wss', ZF.relayUrl, true],
    ['wss, root', 'wss://relay.example', true],
    ['ws (clear text)', 'ws://relay.example/fishball', false],
    ['https', 'https://relay.example/fishball', false],
    ['a comma (would split the QR list)', 'wss://relay.example/a,b', false],
    ['empty', '', false],
    ['spaces', '   ', false],
    ['not a URL', 'relay.example', false],
    ['undefined', undefined, false],
    ['null', null, false],
    ['number', 42, false],
  ])
  for (const [part, text, expected] of URL_TABLE) {
    caseTest(sdk, ID.url, part, `isRelayUrl(${JSON.stringify(text)}) → ${expected}`, async () => {
      assert.equal((await zcp(sdk, 'relay')).isRelayUrl(text), expected)
    })
  }
  caseTest(sdk, ID.text, 'endpoint', 'relayEndpoint(base, /v1/host, {id}) → <base>/v1/host?id=<id> (the base path kept)', async () => {
    const url = new URL((await zcp(sdk, 'relay')).relayEndpoint(ZF.relayUrl, RELAY.hostPath, { id: ZF.instanceId }))
    assert.deepEqual([url.protocol, url.host, url.pathname, url.searchParams.get('id')], [new URL(ZF.relayUrl).protocol, new URL(ZF.relayUrl).host, pathOf(RELAY.hostPath), ZF.instanceId])
  })
  caseTest(sdk, ID.text, 'hello text', "helloText(id, nonce) = 'fishball-relay-host-v1:<id>:<nonce>'", async () => {
    assert.equal((await zcp(sdk, 'relay')).helloText(ZF.instanceId, ZF.nonce), RELAY.helloPrefix + ZF.instanceId + ':' + ZF.nonce)
  })

  // ---------------------------------------------------------------- socketStream
  caseTest(sdk, ID.stream, 'both ways', 'socketStream(ws): a Duplex; bytes written reach ws.send; a binary message is read; the far end closing ends the stream', async () => {
    FakeWebSocket.reset()
    const ws = new FakeWebSocket(ZF.relayUrl)
    await ws.open()
    const duplex = (await zcp(sdk, 'relay')).socketStream(ws, globalThis)
    assert.ok(duplex instanceof Duplex, 'not a Duplex')
    const read = []
    duplex.on('data', (c) => read.push(Buffer.from(c)))
    const ended = new Promise((resolve) => { duplex.once('end', resolve); duplex.once('close', resolve) })
    await within(new Promise((resolve) => duplex.write(Buffer.from('to-relay'), resolve)), ZWAIT.socketMs, 'the write callback')
    await settle()
    assert.equal(Buffer.concat(ws.sent.map((m) => Buffer.from(m))).toString(), 'to-relay')
    const bytes = Buffer.from('from-relay')
    await ws.receive(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length))
    assert.equal(Buffer.concat(read).toString(), 'from-relay')
    await ws.drop()
    await within(ended, ZWAIT.socketMs, 'the stream ending')
    duplex.destroy()
  })

  // ---------------------------------------------------------------- createRelayLink
  caseTest(sdk, ID.st, 'starting', 'a new link: status starting; one control socket to <url>/v1/host?id=<instanceId>', async () => {
    const w = await relayWorld(sdk)
    assert.equal(w.link.status(), RELAY.state.starting)
    assert.equal(w.link.url, ZF.relayUrl)
    assert.equal(w.sockets().length, 1)
    const url = new URL(w.sockets()[0].url)
    assert.deepEqual([url.host, url.pathname, url.searchParams.get('id')], [new URL(ZF.relayUrl).host, pathOf(RELAY.hostPath), w.identity.instanceId])
  })
  caseTest(sdk, ID.st, 'challenge → hello', 'a challenge is answered by {t: hello, spki: base64url DER SPKI of the identity, sig: base64url ECDSA-SHA256 over helloText(id, nonce)} that node:crypto verifies', async () => {
    const w = await relayWorld(sdk)
    const ws = w.control()[0]
    await handshake(ws, { ready: false })
    const hello = ws.json().find((m) => m.t === RELAY.message.hello)
    assert.ok(hello, 'no hello: ' + JSON.stringify(ws.sent))
    const spki = Buffer.from(hello.spki, 'base64url')
    assert.deepEqual(spki, w.identity.publicKey.export(CERT.spki))
    const key = createPublicKey({ key: spki, format: 'der', type: 'spki' })
    const text = (await zcp(sdk, 'relay')).helloText(w.identity.instanceId, ZF.nonce)
    assert.equal(verify(RELAY.hash, Buffer.from(text), key, Buffer.from(hello.sig, 'base64url')), true, 'the signature does not verify')
    assert.equal(verify(RELAY.hash, Buffer.from(text + 'x'), key, Buffer.from(hello.sig, 'base64url')), false)
    assert.equal(w.link.status(), RELAY.state.starting)
  })
  caseTest(sdk, ID.st, 'ready → on', '{t: ready} after the hello: status on', async () => {
    const w = await relayWorld(sdk)
    await handshake(w.control()[0])
    assert.equal(w.link.status(), RELAY.state.on)
  })
  caseTest(sdk, ID.st, 'open → accept', '{t: open, stream} on: a socket to <url>/v1/accept?id=<id>&stream=<s>; accept(duplex) only once it opened', async () => {
    const w = await relayWorld(sdk)
    await handshake(w.control()[0])
    await w.control()[0].receive(JSON.stringify({ t: RELAY.message.open, stream: ZF.stream }))
    const accept = w.sockets().find((s) => new URL(s.url).pathname === pathOf(RELAY.acceptPath))
    assert.ok(accept, 'no accept socket: ' + w.sockets().map((s) => s.url))
    const url = new URL(accept.url)
    assert.deepEqual([url.searchParams.get('id'), url.searchParams.get('stream')], [w.identity.instanceId, ZF.stream])
    assert.equal(w.accepted.length, 0, 'accept before the socket opened')
    await accept.open()
    assert.equal(w.accepted.length, 1)
    assert.ok(w.accepted[0] instanceof Duplex)
  })
  caseTest(sdk, ID.backoff, 'delays', 'the control socket keeps dropping: status failed; re-dials after 1, 2, 4, 8, 16, 32, 60, 60 s (none at delay - 1 ms)', async () => {
    const w = await relayWorld(sdk)
    for (const delay of DELAYS) {
      const ws = w.control().at(-1)
      await ws.open()
      await ws.drop()
      assert.equal(w.link.status(), RELAY.state.failed)
      const count = w.control().length
      await w.time.advance(delay - MS)
      assert.equal(w.control().length, count, 're-dialled before ' + delay + ' ms')
      await w.time.advance(MS)
      assert.equal(w.control().length, count + 1, 'no re-dial at ' + delay + ' ms')
    }
  })
  caseTest(sdk, ID.backoff, 'reset', 'two drops (1 s, 2 s), then a ready, then a drop: the next re-dial is after 1 s again', async () => {
    const w = await relayWorld(sdk)
    for (const delay of DELAYS.slice(0, 2)) {
      await w.control().at(-1).open()
      await w.control().at(-1).drop()
      await w.time.advance(delay)
    }
    await handshake(w.control().at(-1))
    assert.equal(w.link.status(), RELAY.state.on)
    await w.control().at(-1).drop()
    const count = w.control().length
    await w.time.advance(DELAYS[0] - MS)
    assert.equal(w.control().length, count)
    await w.time.advance(MS)
    assert.equal(w.control().length, count + 1, 'the backoff was not reset by the ready')
  })
  caseTest(sdk, ID.st, 'close → off', 'close(): status off, the control socket closed, no dial ever after (also not a pending re-dial)', async () => {
    const w = await relayWorld(sdk)
    await handshake(w.control()[0])
    await w.control()[0].drop()
    await w.link.close()
    assert.equal(w.link.status(), RELAY.state.off)
    const count = w.sockets().length
    await w.time.advance(DELAYS.at(-1) * 4)
    assert.equal(w.sockets().length, count)
  })
  caseTest(sdk, ID.st, 'close while on', 'close() while on: the control socket is closed by the link', async () => {
    const w = await relayWorld(sdk)
    await handshake(w.control()[0])
    await w.link.close()
    assert.equal(w.control()[0].closed, true)
    assert.equal(w.link.status(), RELAY.state.off)
  })
  /** Opens `n` relay streams on an on link; answers every accept socket made so far. */
  const openStreams = async (w, n) => {
    for (let i = 0; i < n; i += 1) await w.control()[0].receive(JSON.stringify({ t: RELAY.message.open, stream: ZF.stream + '-' + w.sockets().length + '-' + i }))
    return w.sockets().filter((s) => new URL(s.url).pathname === pathOf(RELAY.acceptPath))
  }
  caseTest(sdk, ID.cap, 'streams', 'BVA on the stream cap: ' + MAX_STREAMS + ' open streams are accepted; one more open is ignored (no socket)', async () => {
    const w = await relayWorld(sdk)
    await handshake(w.control()[0])
    const accepts = await openStreams(w, MAX_STREAMS)
    for (const s of accepts) await s.open()
    assert.equal(w.accepted.length, MAX_STREAMS)
    const more = await openStreams(w, 1)
    assert.equal(more.length, MAX_STREAMS, 'a stream beyond the cap was dialled')
    for (const d of w.accepted) d.destroy()
  })
  caseTest(sdk, ID.st, 'close ends streams', 'close() destroys the accepted streams; a stream socket opening after close() is not accepted', async () => {
    const w = await relayWorld(sdk)
    await handshake(w.control()[0])
    const [first, late] = await openStreams(w, 2)
    await first.open()
    await w.link.close()
    assert.equal(w.accepted[0].destroyed, true, 'an accepted stream outlived close()')
    await late.open()
    assert.equal(w.accepted.length, 1, 'a stream was accepted after close()')
  })
}
