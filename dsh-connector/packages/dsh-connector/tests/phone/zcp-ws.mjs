/**
 * The phone's side of the tunnel origin's WebSocket (design §6.2), as harness code written from RFC 6455 alone:
 *
 * - `clientFrame(opcode, payload, options)`: one client frame (masked unless `masked: false`; FIN, RSV bits as given).
 * - `rawClient(port)`: a TCP client that sends a hand-written upgrade request and then frames, and reads the
 *   answer's status line and headers and every server frame after it (`frame()`, `closed`).
 * - `wsDuplex(url, clientIp)`: Node's own WebSocket client (undici) as a byte Duplex, the way the app carries its TLS
 *   inside the WebSocket (binary messages in, binary messages out), with the edge's client address header.
 * - `acceptOf(key)`: Sec-WebSocket-Accept computed independently (RFC 6455 §4.2.2).
 */
import { createHash, randomBytes } from 'node:crypto'
import net from 'node:net'
import { Duplex } from 'node:stream'
import { CLIENT_IP, TUNNEL_ORIGIN, WS, ZF, ZWAIT } from './zcp-constants.mjs'
import { within } from './zcp-fakes.mjs'

const CRLF = '\r\n'
const HEAD_END = Buffer.from(CRLF + CRLF)
const FIN = 0x80
const MASK = 0x80
const LOW7 = 0x7f
const OPCODE = 0x0f

export const acceptOf = (key) => createHash('sha1').update(key + WS.guid).digest('base64')
export const newKey = (bytes = WS.keyBytes) => randomBytes(bytes).toString('base64')
/** The origin's connect path for `id` (null: no id parameter). */
export const connectPath = (id = ZF.instanceId, path = TUNNEL_ORIGIN.path) => (id === null ? path : path + '?' + TUNNEL_ORIGIN.idParam + '=' + encodeURIComponent(id))
/**
 * A valid upgrade request's headers for `key`, with the edge's client address `clientIp` (R1: every upgrade the edge
 * relays carries one; `null` leaves the header out).
 */
export const upgradeHeaders = (key = newKey(), clientIp = CLIENT_IP.v4) => ({
  host: TUNNEL_ORIGIN.loopback, upgrade: 'websocket', connection: 'Upgrade', 'sec-websocket-version': WS.version, 'sec-websocket-key': key,
  ...(clientIp === null ? {} : { [CLIENT_IP.header]: clientIp }),
})

/** The length field of a payload of `n` bytes: [7-bit value, extended bytes]. */
function lengthField(n) {
  if (n <= WS.len7Max) return [n, Buffer.alloc(0)]
  if (n <= WS.len16Max) { const b = Buffer.alloc(2); b.writeUInt16BE(n); return [WS.len16Marker, b] }
  const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return [WS.len64Marker, b]
}

/** One client frame. */
export function clientFrame(opcode, payload = Buffer.alloc(0), { fin = true, rsv = 0, masked = true } = {}) {
  const data = Buffer.from(payload)
  const [len7, extended] = lengthField(data.length)
  const head = Buffer.from([(fin ? FIN : 0) | rsv | opcode, (masked ? MASK : 0) | len7])
  if (!masked) return Buffer.concat([head, extended, data])
  const key = randomBytes(4)
  const body = Buffer.from(data.map((byte, i) => byte ^ key[i % 4]))
  return Buffer.concat([head, extended, key, body])
}
/** A close frame's payload with `code`. */
export const closePayload = (code) => { const b = Buffer.alloc(2); b.writeUInt16BE(code); return b }

/** The first whole server frame of `buffer`: {fin, rsv, opcode, masked, len7, payload, size} or undefined. */
export function serverFrame(buffer) {
  if (buffer.length < 2) return undefined
  const len7 = buffer[1] & LOW7
  let offset = 2
  let length = len7
  if (len7 === WS.len16Marker) { if (buffer.length < 4) return undefined; length = buffer.readUInt16BE(2); offset = 4 }
  if (len7 === WS.len64Marker) { if (buffer.length < 10) return undefined; length = Number(buffer.readBigUInt64BE(2)); offset = 10 }
  const masked = (buffer[1] & MASK) !== 0
  if (masked) offset += 4
  if (buffer.length < offset + length) return undefined
  return { fin: (buffer[0] & FIN) !== 0, rsv: buffer[0] & 0x70, opcode: buffer[0] & OPCODE, masked, len7, payload: buffer.subarray(offset, offset + length), size: offset + length }
}
export const closeCodeOf = (frame) => (frame.payload.length >= 2 ? frame.payload.readUInt16BE(0) : undefined)

/**
 * A raw TCP client of the origin on `port`: `request({method, path, headers})` writes the request and resolves
 * {status, headers} once the head is read; then `send(bytes)`, `frame()` (the next server frame, bounded by
 * ZWAIT.socketMs), `framesNow()` (every frame read so far, consumed), `closed` (resolves when the TCP connection ends).
 */
export function rawClient(port) {
  const socket = net.connect({ host: TUNNEL_ORIGIN.loopback, port })
  const c = { socket, buffer: Buffer.alloc(0), head: undefined, waiters: [], ended: false }
  const wake = () => { for (const w of c.waiters.splice(0)) w() }
  socket.on('data', (chunk) => { c.buffer = Buffer.concat([c.buffer, chunk]); wake() })
  socket.on('error', () => {})
  c.closed = new Promise((resolve) => socket.once('close', () => { c.ended = true; wake(); resolve() }))
  const changed = () => new Promise((resolve) => c.waiters.push(resolve))
  const connected = new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('error', reject) })
  // A client the origin drops before any request (R4c) may never be awaited: its rejection is not unhandled.
  connected.catch(() => {})
  /** Resolves once the TCP connection is open (rejects when it failed). */
  c.connected = connected
  c.request = async ({ method = 'GET', path = connectPath(), headers = upgradeHeaders() } = {}) => {
    await connected
    socket.write(method + ' ' + path + ' HTTP/1.1' + CRLF + Object.entries(headers).map(([k, v]) => k + ': ' + v + CRLF).join('') + CRLF)
    const read = (async () => {
      for (;;) {
        const at = c.buffer.indexOf(HEAD_END)
        if (at !== -1) {
          const [statusLine, ...lines] = c.buffer.subarray(0, at).toString('latin1').split(CRLF)
          c.buffer = c.buffer.subarray(at + HEAD_END.length)
          const answer = { status: Number(statusLine.split(' ')[1]), statusLine, headers: Object.fromEntries(lines.map((l) => [l.slice(0, l.indexOf(':')).trim().toLowerCase(), l.slice(l.indexOf(':') + 1).trim()])) }
          c.head = answer
          return answer
        }
        if (c.ended) throw new Error('fbtest: the origin closed before answering')
        await changed()
      }
    })()
    return within(read, ZWAIT.socketMs, 'the upgrade answer')
  }
  c.send = (bytes) => new Promise((resolve) => { if (socket.destroyed) { resolve(false); return } socket.write(bytes, (error) => resolve(!error)) })
  c.frame = () => within((async () => {
    for (;;) {
      const f = serverFrame(c.buffer)
      if (f) { c.buffer = c.buffer.subarray(f.size); return f }
      if (c.ended) throw new Error('fbtest: the connection ended with no further frame')
      await changed()
    }
  })(), ZWAIT.socketMs, 'a server frame')
  c.framesNow = () => {
    const out = []
    for (let f = serverFrame(c.buffer); f; f = serverFrame(c.buffer)) { c.buffer = c.buffer.subarray(f.size); out.push(f) }
    return out
  }
  /** The next frame that is not a ping (keep-alive pings may come at any time). */
  c.dataFrame = async () => { for (;;) { const f = await c.frame(); if (f.opcode !== WS.op.ping) return f } }
  c.endedWithin = () => within(c.closed, ZWAIT.socketMs, 'the connection end')
  c.destroy = () => socket.destroy()
  return c
}

/** Node's WebSocket client (undici) to `url` as a byte Duplex, resolved once open; sent as the edge would, with `clientIp` (R1). */
export function wsDuplex(url, clientIp = CLIENT_IP.v4) {
  // undici's WebSocketInit takes extra request headers (not in the browser API).
  const ws = new WebSocket(url, { headers: { [CLIENT_IP.header]: clientIp } })
  ws.binaryType = 'arraybuffer'
  const duplex = new Duplex({
    read() {},
    write(chunk, _encoding, callback) { ws.send(chunk); callback() },
    final(callback) { ws.close(); callback() },
    destroy(error, callback) { try { ws.close() } catch { /* already closed */ } callback(error) },
  })
  ws.addEventListener('message', (event) => { duplex.push(Buffer.from(event.data)) })
  ws.addEventListener('close', () => { duplex.push(null) })
  const opened = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve(duplex), { once: true })
    ws.addEventListener('error', (event) => reject(new Error('fbtest: the WebSocket did not open: ' + (event?.message ?? event?.error?.message ?? 'error'))), { once: true })
  })
  return within(opened, ZWAIT.socketMs, 'the WebSocket open')
}
