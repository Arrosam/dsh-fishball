/**
 * The tunnel origin (docs/design/connector-mcp-qr/zero-config-pairing.md §6): a loopback-only HTTP
 * server that the supervised Cloudflare tunnel publishes on the owner's tunnel hostname. It accepts
 * exactly one thing: a WebSocket upgrade at `TUNNEL_ORIGIN.path?id=<this instance id>` without an
 * `Origin` header. Every accepted WebSocket is a byte stream carrying the phone's TLS (pinned to
 * this instance's key) and is handed to the phone listener as one more connection (`accept`), so
 * Cloudflare relays only ciphertext and every rule of the LAN path applies unchanged.
 *
 * `createTunnelOrigin({createServer, instanceId, accept, timers, logger})` → `{listen(), port(), service(), close()}`.
 * Each accepted stream carries the phone's own address as `remoteAddress` (the edge's
 * TUNNEL_ORIGIN.clientAddressHeader), as a TCP socket would, so the token and MCP endpoints' per-address
 * limits keep every Internet caller apart; the origin's own WebSocket cap is per address too (an IPv6
 * caller's /64 counting as one address, `addressBucketOf`).
 */
import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import { Duplex } from 'node:stream'
import { HTTP_STATUS } from '../../mcp-schema/index.js'
import { URL_BASE } from '../mcp/http/constants.js'
import { SILENT_LOGGER } from '../mcp/oauth/constants.js'
import { SOCKET_TIMEOUT, TUNNEL_ORIGIN, WEBSOCKET } from './constants.js'
import { listenOn } from './listen.js'

const OP = WEBSOCKET.opcode
const EMPTY = Buffer.alloc(0)
const { u16Bytes: U16_BYTES, u64Bytes: U64_BYTES, shortHeadBytes: SHORT_HEAD } = WEBSOCKET

/** `Sec-WebSocket-Accept` for a client key (RFC 6455 §4.2.2). */
export const acceptKeyOf = (key) => createHash(WEBSOCKET.acceptHash).update(key + WEBSOCKET.guid).digest(WEBSOCKET.keyEncoding)

/** One unmasked server frame (servers never mask, RFC 6455 §5.1). */
export function encodeFrame(opcode, payload = EMPTY) {
  const length = payload.length
  const extra = length < WEBSOCKET.length16 ? 0 : length <= WEBSOCKET.maxLength16 ? U16_BYTES : U64_BYTES
  const head = Buffer.alloc(SHORT_HEAD + extra)
  head[0] = WEBSOCKET.fin | opcode
  if (extra === 0) head[1] = length
  else if (extra === U16_BYTES) { head[1] = WEBSOCKET.length16; head.writeUInt16BE(length, SHORT_HEAD) }
  else { head[1] = WEBSOCKET.length64; head.writeBigUInt64BE(BigInt(length), SHORT_HEAD) }
  return Buffer.concat([head, payload])
}

/**
 * The first complete client frame of `buffer`: `undefined` (more bytes needed), `{error: closeCode}`
 * (a frame the origin refuses), or `{fin, opcode, payload, size}` with the payload unmasked.
 */
export function decodeFrame(buffer) {
  if (buffer.length < SHORT_HEAD) return undefined
  const first = buffer[0]
  const second = buffer[1]
  const opcode = first & WEBSOCKET.opcodeMask
  // Client frames are always masked and use no extension (none is negotiated).
  if ((first & WEBSOCKET.rsvMask) !== 0 || (second & WEBSOCKET.maskBit) === 0) return { error: WEBSOCKET.closeCode.protocol }
  let length = second & WEBSOCKET.lengthMask
  let offset = SHORT_HEAD
  if (length === WEBSOCKET.length16) {
    if (buffer.length < offset + U16_BYTES) return undefined
    length = buffer.readUInt16BE(offset)
    offset += U16_BYTES
  } else if (length === WEBSOCKET.length64) {
    if (buffer.length < offset + U64_BYTES) return undefined
    const long = buffer.readBigUInt64BE(offset)
    if (long > BigInt(WEBSOCKET.maxFrameBytes)) return { error: WEBSOCKET.closeCode.tooBig }
    length = Number(long)
    offset += U64_BYTES
  }
  if (length > WEBSOCKET.maxFrameBytes) return { error: WEBSOCKET.closeCode.tooBig }
  const fin = (first & WEBSOCKET.fin) !== 0
  const control = opcode >= OP.close
  if (control && (!fin || length > WEBSOCKET.maxControlBytes)) return { error: WEBSOCKET.closeCode.protocol }
  if (buffer.length < offset + WEBSOCKET.maskKeyBytes + length) return undefined
  const mask = buffer.subarray(offset, offset + WEBSOCKET.maskKeyBytes)
  offset += WEBSOCKET.maskKeyBytes
  const payload = Buffer.from(buffer.subarray(offset, offset + length))
  for (let index = 0; index < payload.length; index += 1) payload[index] ^= mask[index % WEBSOCKET.maskKeyBytes]
  return { fin, opcode, payload, size: offset + length }
}

/**
 * The answer to a peer's close payload (RFC 6455 §5.5.1, §7.4): none for none, its own code when that
 * code may be sent, else a protocol error (a 1-byte payload, or a reserved code such as 1005/1006).
 */
function closeEcho(payload) {
  if (payload.length === 0) return EMPTY
  const code = payload.length >= U16_BYTES ? payload.readUInt16BE(0) : undefined
  const sendable = code !== undefined && code >= WEBSOCKET.closeCode.normal && !WEBSOCKET.closeCode.reserved.includes(code) && code <= WEBSOCKET.closeCode.max
  return closePayload(sendable ? code : WEBSOCKET.closeCode.protocol)
}

/** A close frame's payload: the status code (RFC 6455 §5.5.1). */
const closePayload = (code) => {
  const payload = Buffer.alloc(U16_BYTES)
  payload.writeUInt16BE(code)
  return payload
}

/**
 * An upgraded socket as a byte Duplex: data frames (binary and their continuations) are pushed as
 * received, written chunks go out as binary frames (the socket's own write callback gives the
 * backpressure), a ping is answered, a close is echoed, anything else (text, unknown opcodes,
 * malformed frames, a continuation with no message started or a new message before the last one
 * finished, RFC 6455 §5.4) closes with its code. A peer silent through WEBSOCKET.idlePingIntervals
 * pings is dropped. Never destroyed with an error: the TLS layer above sees an ordinary end, as for
 * a dropped LAN socket.
 */
export function webSocketStream(socket, timers = globalThis) {
  let pending = EMPTY
  let closing = false
  let pinger
  /** Whether a fragmented data message is open (its last frame had FIN clear). */
  let inMessage = false
  /** Ping ticks since the peer last sent anything. */
  let silentTicks = 0
  const send = (opcode, payload, done) => socket.write(encodeFrame(opcode, payload), done)

  const stream = new Duplex({
    // Not destroyed when both sides end: that would destroy the socket before the close frame is out.
    // The socket's own 'close' destroys the stream (below).
    autoDestroy: false,
    read() { socket.resume() },
    write(chunk, encoding, done) {
      if (closing) return done()
      send(OP.binary, chunk, () => done())
    },
    final(done) { closeWith(closePayload(WEBSOCKET.closeCode.normal)); done() },
    destroy(error, done) {
      timers.clearInterval(pinger)
      socket.destroy()
      done()
    },
  })

  /** Sends one close frame (no data follows it, RFC 6455 §5.5.1) and ends the socket once it is out. */
  function closeWith(payload) {
    if (closing) return
    closing = true
    timers.clearInterval(pinger)
    send(OP.close, payload, () => socket.end())
  }
  /** Ends the reading side too: a refused frame or the peer's close. */
  const finish = (payload) => { closeWith(payload); stream.push(null) }

  function onFrame(frame) {
    if (frame.opcode === OP.binary || frame.opcode === OP.continuation) {
      // A continuation must continue an open message, and a new message must not start inside one.
      if ((frame.opcode === OP.continuation) !== inMessage) return finish(closePayload(WEBSOCKET.closeCode.protocol))
      inMessage = !frame.fin
      if (!stream.push(frame.payload)) socket.pause()
    } else if (frame.opcode === OP.ping) send(OP.pong, frame.payload)
    // The peer's close is echoed with its code (or none; an unsendable one becomes a protocol error).
    else if (frame.opcode === OP.close) finish(closeEcho(frame.payload))
    else if (frame.opcode !== OP.pong) finish(closePayload(WEBSOCKET.closeCode.unsupported))
  }

  socket.on(TUNNEL_ORIGIN.dataEvent, (chunk) => {
    if (closing) return
    silentTicks = 0
    pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk])
    while (!closing && pending.length > 0) {
      const frame = decodeFrame(pending)
      if (frame === undefined) return
      if (frame.error !== undefined) { pending = EMPTY; finish(closePayload(frame.error)); return }
      pending = pending.subarray(frame.size)
      onFrame(frame)
    }
  })
  socket.once(TUNNEL_ORIGIN.endEvent, () => stream.push(null))
  socket.once(TUNNEL_ORIGIN.closeEvent, () => stream.destroy())
  pinger = timers.setInterval(() => {
    if (closing) return
    // A dead peer gets no close handshake: it would never answer it.
    if (silentTicks >= WEBSOCKET.idlePingIntervals) return stream.destroy()
    silentTicks += 1
    send(OP.ping, EMPTY)
  }, WEBSOCKET.pingIntervalMs)
  pinger?.unref?.()
  return stream
}

/** Writes a refusal status and closes the upgrade socket. */
const refuse = (socket, statusLine) => { socket.end(statusLine + WEBSOCKET.refusalTail) }

/** Whether a comma-separated header list holds a token (case-insensitive). */
const listHas = (value, token) => typeof value === 'string' && value.split(WEBSOCKET.listSeparator).some((item) => item.trim().toLowerCase() === token)

/** The refusal for an upgrade request, or undefined when it is the phone's WebSocket for this instance. */
function refusalOf(req, instanceId) {
  let url
  try { url = new URL(req.url, URL_BASE) } catch { return WEBSOCKET.refusal.notFound }
  if (url.pathname !== TUNNEL_ORIGIN.path || url.searchParams.get(TUNNEL_ORIGIN.query.id) !== instanceId) return WEBSOCKET.refusal.notFound
  if (req.headers[TUNNEL_ORIGIN.originHeader] !== undefined) return WEBSOCKET.refusal.forbidden
  const H = WEBSOCKET.header
  const key = req.headers[H.key]
  const keyOk = typeof key === 'string' && Buffer.from(key, WEBSOCKET.keyEncoding).length === WEBSOCKET.keyBytes
  const ok = req.method === WEBSOCKET.getMethod && listHas(req.headers[H.upgrade], WEBSOCKET.upgradeToken)
    && req.headers[H.version] === WEBSOCKET.version && keyOk && clientAddressOf(req) !== undefined
  return ok ? undefined : WEBSOCKET.refusal.badRequest
}

/**
 * The phone's address as Cloudflare's edge reports it (TUNNEL_ORIGIN.clientAddressHeader), or
 * undefined when it is absent or not an IP address. An upgrade without one is refused: the edge
 * always sets it, and a stream without its own address would fall back into the one bucket every
 * tunnel caller shares (all arrive from cloudflared on loopback).
 */
function clientAddressOf(req) {
  const value = req.headers[TUNNEL_ORIGIN.clientAddressHeader]
  return typeof value === 'string' && isIP(value) !== TUNNEL_ORIGIN.notAnIp ? value : undefined
}

/**
 * The bucket of a client address for the per-address WebSocket cap: an IPv4 address is its own; an
 * IPv6 address counts as its /64 (TUNNEL_ORIGIN.ipv6.prefixGroups), since one host, a home router's
 * client included, is handed a whole /64 and could rotate through its addresses for free (re-audit
 * MED-A). An IPv6 text with a dotted IPv4 tail (`::ffff:a.b.c.d`) stays whole: its /64 would be one
 * bucket shared by every IPv4 caller.
 */
export function addressBucketOf(address) {
  const V6 = TUNNEL_ORIGIN.ipv6
  if (isIP(address) !== V6.family || address.includes(V6.ipv4Tail)) return address
  const [head, tail] = address.split(V6.zoneSeparator)[0].split(V6.elision)
  const groupsOf = (part) => (part === undefined || part === '' ? [] : part.split(V6.groupSeparator))
  const left = groupsOf(head)
  const right = groupsOf(tail)
  // `::` (if any) stands for the zero groups the written ones leave out.
  const groups = tail === undefined ? left : [...left, ...Array(V6.groups - left.length - right.length).fill(V6.zeroGroup), ...right]
  const prefix = groups.slice(0, V6.prefixGroups).map((group) => Number.parseInt(group, V6.radix).toString(V6.radix))
  return prefix.join(V6.groupSeparator) + V6.prefixSuffix
}

/**
 * @param deps.createServer - node:http `createServer`
 * @param deps.instanceId - this instance's id (the only `id` accepted)
 * @param deps.accept - `(duplex) => void`: hands a phone's stream (with `remoteAddress`) to the phone listener
 * @param deps.timers - `{setInterval, clearInterval}` (the keep-alive pings)
 * @param deps.logger - `{warn}` (a listening server's later errors)
 */
export function createTunnelOrigin({ createServer, instanceId, accept, timers = globalThis, logger = SILENT_LOGGER }) {
  /** Upgraded sockets, destroyed when the origin closes (a WebSocket would keep `close()` waiting). */
  const sockets = new Set()
  /** Open WebSockets per client address bucket (`addressBucketOf`): one may hold only TUNNEL_ORIGIN.maxSocketsPerAddress of them. */
  const perAddress = new Map()
  /** Connections not (yet) upgraded: capped and timed out, so silent strangers cannot pile them up. */
  const plain = new Set()
  let bound = null
  const server = createServer((req, res) => {
    // Plain requests are never served: the tunnel publishes only the WebSocket path.
    res.statusCode = HTTP_STATUS.notFound
    res.end()
  })
  server.on(TUNNEL_ORIGIN.connectionEvent, (socket) => {
    if (plain.size >= TUNNEL_ORIGIN.maxPlainConnections) return socket.destroy()
    plain.add(socket)
    socket.setTimeout(TUNNEL_ORIGIN.plainIdleTimeoutMs, () => socket.destroy())
    socket.once(TUNNEL_ORIGIN.closeEvent, () => plain.delete(socket))
  })
  server.on(TUNNEL_ORIGIN.upgradeEvent, (req, socket, head) => {
    // Node drops its own socket error listener on 'upgrade': without one, a peer that resets during
    // a refusal (anyone on the internet can reach this through the tunnel) would throw in DSH.
    socket.on(TUNNEL_ORIGIN.errorEvent, () => {})
    const refusal = sockets.size >= TUNNEL_ORIGIN.maxSockets ? WEBSOCKET.refusal.busy : refusalOf(req, instanceId)
    if (refusal !== undefined) return refuse(socket, refusal)
    // refusalOf has checked the address: an accepted upgrade always has one.
    const address = clientAddressOf(req)
    const bucket = addressBucketOf(address)
    const held = perAddress.get(bucket) ?? 0
    if (held >= TUNNEL_ORIGIN.maxSocketsPerAddress) return refuse(socket, WEBSOCKET.refusal.tooMany)
    // Now a WebSocket: the plain rules end, the WebSocket's own idle rule takes over.
    plain.delete(socket)
    socket.setTimeout(SOCKET_TIMEOUT.none)
    socket.write(WEBSOCKET.switching + acceptKeyOf(req.headers[WEBSOCKET.header.key]) + WEBSOCKET.headEnd)
    if (head?.length > 0) socket.unshift(head)
    sockets.add(socket)
    perAddress.set(bucket, held + 1)
    socket.once(TUNNEL_ORIGIN.closeEvent, () => {
      sockets.delete(socket)
      const left = perAddress.get(bucket) - 1
      if (left === 0) perAddress.delete(bucket)
      else perAddress.set(bucket, left)
    })
    const stream = webSocketStream(socket, timers)
    stream.remoteAddress = address
    accept(stream)
  })

  return Object.freeze({
    /** Listens on a loopback port the OS picks; resolves it, or rejects with the listen error. */
    listen: async () => {
      bound = await listenOn(server, TUNNEL_ORIGIN.anyPort, TUNNEL_ORIGIN.bindHost, logger)
      return bound
    },
    /** The bound port, or null. */
    port: () => bound,
    /** The cloudflared ingress service for the bound port (`http://127.0.0.1:<port>`). */
    service: () => (bound === null ? null : TUNNEL_ORIGIN.serviceScheme + TUNNEL_ORIGIN.bindHost + TUNNEL_ORIGIN.portSeparator + bound),
    close: () => new Promise((resolve) => {
      // Each socket's own 'close' leaves the counts (sockets, perAddress).
      for (const socket of sockets) socket.destroy()
      bound = null
      if (!server.listening) return resolve()
      server.close(() => resolve())
      // Kept-alive plain requests (cloudflared pools its origin connections) would hold close() open.
      server.closeAllConnections()
    }),
  })
}
