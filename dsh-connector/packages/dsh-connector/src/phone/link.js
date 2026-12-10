/**
 * The phone link (docs/design/connector-mcp-qr/zero-config-pairing.md §3, §6): the phone listener —
 * one HTTPS server with this instance's self-signed key, serving only the phone's routes — and the
 * ways it is reached, per connection mode (CONNECTION_MODE, MODE_USES):
 * - LAN: bound on all IPv4 interfaces at the stored port (the OS picks the first; a taken port is
 *   replaced and stored), announced over mDNS, addresses re-read every PHONE_LISTENER.addressRefreshMs;
 * - Internet: a loopback tunnel origin (./tunnel-origin.js) that the supervised Cloudflare tunnel
 *   publishes; each phone WebSocket it accepts is TLS-terminated here with the same key and fed to a
 *   plain HTTP server with the same routes. The link does the TLS itself, rather than injecting the
 *   stream into the HTTPS server, because only then does it hold the TLS socket and can give it the
 *   stream's per-client `remoteAddress`: Node's TLS server keeps no link from its socket to an
 *   injected Duplex, and every tunnel caller would share one address in the per-address limits.
 *
 * `createPhoneLink(deps)` → `{configure(plan | undefined), endpoints(), gate(), identity(), origin(), status(), close()}`;
 * `plan` = `{mode, tunnelHost}` (tunnelHost: a usable tunnel hostname or null). Every change runs on one serial chain.
 */
import { TLSSocket, createSecureContext } from 'node:tls'
import { HTTP_STATUS } from '../../mcp-schema/index.js'
import { diagnosticOf } from '../errors.js'
import { URL_BASE } from '../mcp/http/constants.js'
import { SILENT_LOGGER } from '../mcp/oauth/constants.js'
import { sameJson } from '../same-json.js'
import { serialChain } from '../serial.js'
import { lanAddresses } from './addresses.js'
import { ENDPOINT_TYPE, LINK_STATE, LOG, MODE_USES, PHONE_LISTENER, QR, TUNNEL_ORIGIN } from './constants.js'
import { phoneGateFor } from './gate.js'
import { listenOn } from './listen.js'

const NO_ADDRESSES = Object.freeze([])
/** The LAN side in a state without a bind. */
const lanAt = (state) => Object.freeze({ state, port: null, addresses: NO_ADDRESSES })

/**
 * Whether a response proves its caller held a credential: every phone route answers a success only
 * to a caller it authenticated (MCP: a verified bearer; the token route: client credentials; the
 * pairing exchange: a live pairing code). Refusals, 404s and challenges are answered to anyone.
 */
const isVouched = (status) => status >= PHONE_LISTENER.vouchedStatus.min && status <= PHONE_LISTENER.vouchedStatus.max

/** The route of a request path, or undefined (a URL that cannot be parsed has none). */
function routeOf(routes, url) {
  try { return routes.get(new URL(url, URL_BASE).pathname) } catch { return undefined }
}

/**
 * @param deps.identity - ./identity.js store (`load`, `savePort`)
 * @param deps.createServer - node:https `createServer` (the LAN bind)
 * @param deps.createHttpServer - node:http `createServer` (tunnel streams, after the link's own TLS)
 * @param deps.routes - `Map<path, (req, res) => void>`: the only paths served (design §3.1); each
 *   answers a 2xx only to a caller it authenticated (`isVouched`: tunnel streams live on that)
 * @param deps.marks - ./gate.js `createRequestMarks()`
 * @param deps.interfaces - node:os `networkInterfaces`
 * @param deps.mdns - ./mdns.js responder
 * @param deps.createOrigin - `({instanceId, accept, logger}) => tunnel origin` (./tunnel-origin.js)
 * @param deps.facts - `{approvalPort, now}` for the phone gate
 * @param deps.timers - `{setInterval, clearInterval, setTimeout, clearTimeout}` (address refresh, tunnel stream deadlines)
 */
export function createPhoneLink({ identity: identityStore, createServer, createHttpServer, routes, marks, interfaces, mdns, createOrigin, facts, timers = globalThis, logger = SILENT_LOGGER }) {
  const chain = serialChain()
  let identity
  let server
  /** The HTTP server of tunnel streams (TLS already done by `accept`) and their TLS context. */
  let streamServer
  let secureContext
  let mode = null
  let lan = lanAt(LINK_STATE.off)
  /** Sockets the LAN bind accepted, ended when the bind closes. */
  const lanSockets = new Set()
  /** The bound tunnel origin and the hostname it is published on: `{origin, host}` or undefined. */
  let internet
  let watch
  let gate
  /** The `{port, addresses}` the current gate was built for. */
  let gateFacts
  /**
   * Per tunnel TLS socket: the request it is serving whose response has not finished, and the
   * function that ends a response for its client-turn deadline (see `accept`).
   */
  const serving = new WeakMap()
  const responded = new WeakMap()

  function dispatch(req, res) {
    marks.mark(req)
    const route = routeOf(routes, req.url)
    if (route === undefined) {
      res.statusCode = HTTP_STATUS.notFound
      res.end()
      return
    }
    route(req, res)
  }

  function makeServers() {
    const credentials = { key: identity.key, cert: identity.cert }
    server = createServer(credentials, dispatch)
    server.maxConnections = PHONE_LISTENER.maxConnections
    server.on(PHONE_LISTENER.connectionEvent, (socket) => {
      lanSockets.add(socket)
      socket.once(PHONE_LISTENER.closeEvent, () => lanSockets.delete(socket))
    })
    streamServer = createHttpServer(dispatch)
    streamServer.on(PHONE_LISTENER.requestEvent, (req, res) => {
      serving.set(req.socket, req)
      res.once(PHONE_LISTENER.finishEvent, () => {
        serving.delete(req.socket)
        responded.get(req.socket)?.(isVouched(res.statusCode))
      })
    })
    secureContext = createSecureContext(credentials)
  }

  const listen = (port) => listenOn(server, port, PHONE_LISTENER.bindHost, logger)
  /** Announces this instance's LAN bind over mDNS. */
  const announce = (port, addresses) => mdns.configure(Object.freeze({ instanceId: identity.instanceId, port, addresses }))

  /**
   * Stops listening on the LAN. Its open connections (an MCP listen stream lives an hour) are ended
   * first, since `close()` waits for them and would hold the chain; tunnel streams are left alone.
   */
  async function closeLan() {
    for (const socket of lanSockets) socket.destroy()
    lanSockets.clear()
    if (server?.listening) await new Promise((resolve) => server.close(() => resolve()))
  }

  async function bindLan() {
    if (lan.state === LINK_STATE.on) return
    let port
    try {
      port = await listen(identity.port ?? PHONE_LISTENER.anyPort)
    } catch (error) {
      if (identity.port === null || error?.code !== PHONE_LISTENER.portInUse) throw error
      port = await listen(PHONE_LISTENER.anyPort)
    }
    try {
      if (port !== identity.port) {
        await identityStore.savePort(port)
        identity = await identityStore.load()
      }
      lan = Object.freeze({ state: LINK_STATE.on, port, addresses: lanAddresses(interfaces()) })
      await announce(port, lan.addresses)
    } catch (error) {
      // Never bound while reported failed: the next attempt would find the port still listening.
      await closeLan()
      throw error
    }
    watch = timers.setInterval(() => { void chain(refreshAddresses) }, PHONE_LISTENER.addressRefreshMs)
    watch?.unref?.()
  }

  async function refreshAddresses() {
    if (lan.state !== LINK_STATE.on) return
    const addresses = lanAddresses(interfaces())
    if (sameJson(addresses, lan.addresses)) return
    lan = Object.freeze({ ...lan, addresses })
    await announce(lan.port, addresses)
  }

  async function unbindLan() {
    timers.clearInterval(watch)
    watch = undefined
    await mdns.configure(undefined)
    await closeLan()
    lan = lanAt(LINK_STATE.off)
  }

  async function closeInternet() {
    const current = internet
    internet = undefined
    await current?.origin.close()
  }

  /** Binds the tunnel origin (once; a new hostname keeps it: only the tunnel's ingress changes). */
  async function openInternet(host) {
    if (internet !== undefined) {
      internet = Object.freeze({ ...internet, host })
      return
    }
    const origin = createOrigin({ instanceId: identity.instanceId, accept, logger })
    await origin.listen()
    internet = Object.freeze({ origin, host })
  }

  /**
   * Takes a tunnel stream: runs the server side of its TLS with the instance key, then hands the TLS
   * socket, carrying the stream's `remoteAddress` (the phone's address, ./tunnel-origin.js), to the
   * stream server. One that arrives after the servers are gone is ended.
   *
   * The client-turn deadline: the stream server never listens, so none of Node's header and request
   * timers run on it, and an idle timer would not do either (a caller can trickle a byte at a time,
   * and the WebSocket below answers pings for it). So each turn gets PHONE_LISTENER.tunnelTurnMs in
   * all: the first from the stream's start (TLS handshake included), each next one from the end of a
   * **vouched** response (`isVouched`). Any other response (a 404, a 401 challenge, a refusal) starts
   * nothing: it is answered to anyone, and if it did a caller with no credential could hold the stream
   * forever with one cheap request per turn (re-audit MED-A). When the turn runs out the stream is
   * dropped, unless a request has fully arrived and its response is not finished: that wait is DSH's
   * (a tool call, an MCP listen stream that stays open for long), and the response's end decides — a
   * vouched one starts the next turn, any other drops the stream.
   */
  function accept(duplex) {
    if (streamServer === undefined) return duplex.destroy()
    const target = streamServer
    const secure = new TLSSocket(duplex, { isServer: true, secureContext })
    // An own property shadows net.Socket's `remoteAddress` getter, which knows no address for a Duplex.
    Object.defineProperty(secure, PHONE_LISTENER.remoteAddressField, { value: duplex.remoteAddress, enumerable: true })
    const drop = () => { secure.destroy(); duplex.destroy() }
    secure.on(PHONE_LISTENER.errorEvent, drop)
    let deadline
    /** The turn ran out while DSH was answering: the response's end decides. */
    let overdue = false
    const expire = () => {
      if (serving.get(secure)?.complete === true) overdue = true
      else drop()
    }
    const startTurn = () => {
      overdue = false
      timers.clearTimeout(deadline)
      deadline = timers.setTimeout(expire, PHONE_LISTENER.tunnelTurnMs)
      deadline?.unref?.()
    }
    responded.set(secure, (vouched) => {
      if (vouched) startTurn()
      else if (overdue) drop()
    })
    secure.once(PHONE_LISTENER.closeEvent, () => timers.clearTimeout(deadline))
    startTurn()
    secure.once(PHONE_LISTENER.secureEvent, () => target.emit(PHONE_LISTENER.connectionEvent, secure))
  }

  async function stop() {
    await closeInternet()
    await unbindLan()
    server?.closeAllConnections?.()
    server = undefined
    streamServer = undefined
    mode = null
  }

  async function apply(plan) {
    if (plan === undefined) return stop()
    identity ??= await identityStore.load()
    if (server === undefined) makeServers()
    mode = plan.mode
    if (MODE_USES.lan.includes(plan.mode)) {
      try { await bindLan() } catch (error) {
        logger.warn(LOG.format, LOG.lanFailed, diagnosticOf(error))
        lan = lanAt(LINK_STATE.failed)
      }
    } else await unbindLan()
    const tunnelHost = MODE_USES.relay.includes(plan.mode) ? plan.tunnelHost : null
    if (tunnelHost === null) return closeInternet()
    try { await openInternet(tunnelHost) } catch (error) {
      logger.warn(LOG.format, LOG.originFailed, diagnosticOf(error))
      await closeInternet()
    }
  }

  /** The origin's side of the Internet state; ./index.js refines `on` by the tunnel's own state. */
  const relayState = () => (internet !== undefined ? LINK_STATE.on : mode !== null && MODE_USES.relay.includes(mode) ? LINK_STATE.unavailable : LINK_STATE.off)

  return Object.freeze({
    configure: (plan) => chain(() => apply(plan)),
    /** The QR's endpoints now (design §4): LAN first (the phone races them), then the tunnel (`relay@wss://<host>`). */
    endpoints() {
      const lanItems = lan.state === LINK_STATE.on ? lan.addresses.map((address) => ({ type: ENDPOINT_TYPE.lan, address: address + QR.hostPortSeparator + lan.port })) : []
      return Object.freeze([...lanItems, ...(internet === undefined ? [] : [{ type: ENDPOINT_TYPE.relay, address: TUNNEL_ORIGIN.endpointScheme + internet.host }])])
    },
    /** The phone gate for the current addresses (rebuilt only when they change). */
    gate() {
      if (identity === undefined) return undefined
      const current = { port: lan.port, addresses: lan.addresses }
      if (!sameJson(current, gateFacts)) {
        gate = phoneGateFor({ instanceId: identity.instanceId, ...current }, facts)
        gateFacts = current
      }
      return gate
    },
    identity: () => identity,
    /** The bound tunnel origin's cloudflared service (`http://127.0.0.1:<port>`) and hostname, or undefined. */
    origin: () => (internet === undefined ? undefined : Object.freeze({ service: internet.origin.service(), host: internet.host })),
    status: () => Object.freeze({
      open: server !== undefined,
      lan: Object.freeze({ state: lan.state, port: lan.port, addresses: lan.addresses }),
      mdns: mdns.status(),
      relay: relayState(),
    }),
    close: () => chain(stop).then(() => mdns.close()),
  })
}
