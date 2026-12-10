/**
 * The phone link (docs/design/connector-mcp-qr/zero-config-pairing.md §3, §6): the phone listener —
 * one HTTPS server with this instance's self-signed key, serving only the phone's routes — and the
 * ways it is reached, per connection mode (CONNECTION_MODE, MODE_USES):
 * - LAN: bound on all IPv4 interfaces at the stored port (the OS picks the first; a taken port is
 *   replaced and stored), announced over mDNS, addresses re-read every PHONE_LISTENER.addressRefreshMs;
 * - Internet: a loopback tunnel origin (./tunnel-origin.js) that the supervised Cloudflare tunnel
 *   publishes; each phone WebSocket it accepts is fed to the same server.
 *
 * `createPhoneLink(deps)` → `{configure(plan | undefined), endpoints(), gate(), identity(), origin(), status(), close()}`;
 * `plan` = `{mode, tunnelHost}` (tunnelHost: a usable tunnel hostname or null). Every change runs on one serial chain.
 */
import { Socket } from 'node:net'
import { HTTP_STATUS } from '../../mcp-schema/index.js'
import { diagnosticOf } from '../errors.js'
import { URL_BASE } from '../mcp/http/constants.js'
import { SILENT_LOGGER } from '../mcp/oauth/constants.js'
import { serialChain } from '../serial.js'
import { lanAddresses } from './addresses.js'
import { ENDPOINT_TYPE, LINK_STATE, LOG, MODE_USES, PHONE_LISTENER, QR, TUNNEL_ORIGIN } from './constants.js'
import { phoneGateFor } from './gate.js'

const sameList = (a, b) => a.length === b.length && a.every((value, index) => value === b[index])
const NO_ADDRESSES = Object.freeze([])
/** The LAN side in a state without a bind. */
const lanAt = (state) => Object.freeze({ state, port: null, addresses: NO_ADDRESSES })

/** The route of a request path, or undefined (a URL that cannot be parsed has none). */
function routeOf(routes, url) {
  try { return routes.get(new URL(url, URL_BASE).pathname) } catch { return undefined }
}

/**
 * @param deps.identity - ./identity.js store (`load`, `savePort`)
 * @param deps.createServer - node:https `createServer`
 * @param deps.routes - `Map<path, (req, res) => void>`: the only paths served (design §3.1)
 * @param deps.marks - ./gate.js `createRequestMarks()`
 * @param deps.interfaces - node:os `networkInterfaces`
 * @param deps.mdns - ./mdns.js responder
 * @param deps.createOrigin - `({instanceId, accept}) => tunnel origin` (./tunnel-origin.js)
 * @param deps.facts - `{approvalPort, now}` for the phone gate
 */
export function createPhoneLink({ identity: identityStore, createServer, routes, marks, interfaces, mdns, createOrigin, facts, timers = globalThis, logger = SILENT_LOGGER }) {
  const chain = serialChain()
  let identity
  let server
  let mode = null
  let lan = lanAt(LINK_STATE.off)
  /** Sockets the LAN bind accepted (tunnel streams are Duplexes, not sockets), ended when the bind closes. */
  const lanSockets = new Set()
  /** The bound tunnel origin and the hostname it is published on: `{origin, host}` or undefined. */
  let internet
  let watch
  let gate
  let gateKey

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

  function makeServer() {
    const made = createServer({ key: identity.key, cert: identity.cert }, dispatch)
    made.on(PHONE_LISTENER.connectionEvent, (socket) => {
      if (!(socket instanceof Socket)) return
      lanSockets.add(socket)
      socket.once(PHONE_LISTENER.closeEvent, () => lanSockets.delete(socket))
    })
    return made
  }

  /** Listens on `port`; resolves the bound port or rejects with the listen error. */
  const listen = (port) => new Promise((resolve, reject) => {
    const failed = (error) => { server.off(PHONE_LISTENER.listeningEvent, bound); reject(error) }
    const bound = () => { server.off(PHONE_LISTENER.errorEvent, failed); resolve(server.address().port) }
    server.once(PHONE_LISTENER.errorEvent, failed)
    server.once(PHONE_LISTENER.listeningEvent, bound)
    server.listen(port, PHONE_LISTENER.bindHost)
  })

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
      await mdns.configure(Object.freeze({ instanceId: identity.instanceId, port, addresses: lan.addresses }))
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
    if (sameList(addresses, lan.addresses)) return
    lan = Object.freeze({ ...lan, addresses })
    await mdns.configure(Object.freeze({ instanceId: identity.instanceId, port: lan.port, addresses }))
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
    const origin = createOrigin({ instanceId: identity.instanceId, accept })
    await origin.listen()
    internet = Object.freeze({ origin, host })
  }

  /** Hands a tunnel stream to the server; one that arrives after the server is gone is ended. */
  function accept(duplex) {
    if (server === undefined) duplex.destroy()
    else server.emit(PHONE_LISTENER.connectionEvent, duplex)
  }

  async function stop() {
    await closeInternet()
    await unbindLan()
    server?.closeAllConnections?.()
    server = undefined
    mode = null
  }

  async function apply(plan) {
    if (plan === undefined) return stop()
    identity ??= await identityStore.load()
    server ??= makeServer()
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
      const key = JSON.stringify([lan.port, lan.addresses])
      if (key !== gateKey) {
        gate = phoneGateFor({ instanceId: identity.instanceId, port: lan.port, addresses: lan.addresses }, facts)
        gateKey = key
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
