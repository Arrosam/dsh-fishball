/**
 * The relay link, connector side (docs/design/connector-mcp-qr/zero-config-pairing.md §6). The DSH
 * dials **out** to the relay, so no port forwarding, public URL or firewall prompt is needed. The relay
 * is a blind pipe: the phone runs TLS pinned to this instance's key inside its relay stream, and each
 * stream is handed to the phone listener as one more connection (`accept(duplex)`), so the relay
 * sees only ciphertext and every rule of the LAN path applies unchanged.
 *
 * Protocol (design §6.4): control socket `<url>/v1/host?id=`; `challenge` → `hello` (the SPKI and an
 * ECDSA signature over `fishball-relay-host-v1:<id>:<nonce>`) → `ready`; then each `open` names a
 * stream the DSH accepts at `<url>/v1/accept?id=&stream=`. The control socket is re-dialled with
 * RELAY.backoff while the link is open.
 *
 * `createRelayLink({WebSocket, url, identity, accept, timers, logger})` → `{url, status(), close()}`.
 */
import { createPrivateKey, sign } from 'node:crypto'
import { Duplex } from 'node:stream'
import { diagnosticOf } from '../errors.js'
import { SILENT_LOGGER } from '../mcp/oauth/constants.js'
import { IDENTITY, LINK_STATE, LOG, RELAY } from './constants.js'

const EVENT = Object.freeze({ open: 'open', message: 'message', close: 'close', error: 'error' })
const TRAILING_SLASH = /\/+$/

/** Whether a relay base URL is usable (a `wss:` URL that fits one QR list item). */
export function isRelayUrl(text) {
  if (typeof text !== 'string' || text.includes(RELAY.forbiddenChar)) return false
  try { return RELAY.schemes.includes(new URL(text).protocol) } catch { return false }
}

/** `<base><path>?<query>` with the base's own path kept. */
export function relayEndpoint(base, path, query) {
  const url = new URL(base)
  url.pathname = url.pathname.replace(TRAILING_SLASH, '') + path
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value)
  return url.href
}

/** The signed hello text (design §6.4 step 3). */
export const helloText = (instanceId, nonce) => RELAY.signedPrefix + instanceId + RELAY.signedSeparator + nonce

/**
 * A WebSocket (WHATWG API, Node's global) as a byte Duplex: written chunks are sent as binary
 * messages, received messages are pushed, a close ends the stream. A write completes only once the
 * socket's send buffer is under RELAY.sendBufferBytes again, so a slow phone slows the server down
 * instead of piling bytes up in memory.
 */
export function socketStream(ws, timers = globalThis) {
  ws.binaryType = RELAY.binaryType
  const drained = (done) => {
    if (ws.bufferedAmount <= RELAY.sendBufferBytes || ws.readyState > RELAY.openState) return done()
    timers.setTimeout(() => drained(done), RELAY.drainPollMs)
  }
  const stream = new Duplex({
    read() {},
    write(chunk, encoding, done) {
      try { ws.send(chunk) } catch (error) { return done(error) }
      drained(done)
    },
    final(done) { ws.close(); done() },
    destroy(error, done) {
      try { ws.close() } catch { /* already closing */ }
      done(error)
    },
  })
  ws.addEventListener(EVENT.message, (event) => { stream.push(Buffer.from(event.data)) })
  ws.addEventListener(EVENT.close, () => { stream.push(null) })
  ws.addEventListener(EVENT.error, () => { stream.destroy() })
  return stream
}

const parseMessage = (data) => {
  if (typeof data !== 'string') return undefined
  try { return JSON.parse(data) } catch { return undefined }
}

/**
 * @param deps.WebSocket - a WHATWG WebSocket constructor (Node's global)
 * @param deps.url - the relay base URL (`isRelayUrl`)
 * @param deps.identity - the phone identity (`instanceId`, `key` PEM, `publicKey`)
 * @param deps.accept - `(duplex) => void`: hands a phone's stream to the phone listener
 */
export function createRelayLink({ WebSocket, url, identity, accept, timers = globalThis, logger = SILENT_LOGGER }) {
  const F = RELAY.field
  const privateKey = createPrivateKey(identity.key)
  const id = { [RELAY.query.id]: identity.instanceId }
  let closed = false
  let control
  let timer
  let delayMs = RELAY.backoff.firstMs
  let state = LINK_STATE.starting
  /** Accepted streams: ended when the link closes, and at most RELAY.maxStreams at once. */
  const streams = new Set()

  const sendJson = (ws, message) => ws.send(JSON.stringify(message))

  function openStream(stream) {
    // A relay that asks for more streams than a phone needs is ignored beyond the cap.
    if (streams.size >= RELAY.maxStreams) return
    const ws = new WebSocket(relayEndpoint(url, RELAY.path.accept, { ...id, [RELAY.query.stream]: stream }))
    const duplex = socketStream(ws, timers)
    streams.add(duplex)
    duplex.once(EVENT.close, () => streams.delete(duplex))
    ws.addEventListener(EVENT.open, () => { if (!closed) accept(duplex) }, { once: true })
  }

  function onMessage(ws, data) {
    const message = parseMessage(data)
    const M = RELAY.message
    if (message?.[F.type] === M.challenge && typeof message[F.nonce] === 'string') {
      // DER (ASN.1 SEQUENCE of r, s): the encoding design §6.4 names for the relay to verify.
      const sig = sign(IDENTITY.signHash, Buffer.from(helloText(identity.instanceId, message[F.nonce])), { key: privateKey, dsaEncoding: RELAY.signatureEncoding })
      sendJson(ws, {
        [F.type]: M.hello,
        [F.spki]: identity.publicKey.export(IDENTITY.spkiExport).toString(IDENTITY.fingerprintEncoding),
        [F.sig]: sig.toString(IDENTITY.fingerprintEncoding),
      })
    } else if (message?.[F.type] === M.ready) {
      state = LINK_STATE.on
      delayMs = RELAY.backoff.firstMs
    } else if (message?.[F.type] === M.open && typeof message[F.stream] === 'string' && state === LINK_STATE.on) {
      openStream(message[F.stream])
    }
  }

  /** The control socket is gone (or never opened): `failed`, and a new dial after the backoff. */
  function retry(code) {
    control = undefined
    if (closed) return
    state = LINK_STATE.failed
    logger.warn(LOG.format, LOG.relayDown, code)
    timer = timers.setTimeout(connect, delayMs)
    timer?.unref?.()
    delayMs = Math.min(delayMs * RELAY.backoff.factor, RELAY.backoff.maxMs)
  }
  const down = (ws) => { if (ws === control) retry(LINK_STATE.failed) }

  function connect() {
    if (closed) return
    let ws
    try {
      ws = new WebSocket(relayEndpoint(url, RELAY.path.host, id))
    } catch (error) {
      return retry(diagnosticOf(error))
    }
    control = ws
    ws.addEventListener(EVENT.message, (event) => onMessage(ws, event.data))
    ws.addEventListener(EVENT.close, () => down(ws))
  }

  connect()
  return Object.freeze({
    url,
    status: () => state,
    close() {
      closed = true
      timers.clearTimeout(timer)
      try { control?.close?.() } catch { /* closing */ }
      control = undefined
      for (const stream of streams) stream.destroy()
      streams.clear()
      state = LINK_STATE.off
    },
  })
}
