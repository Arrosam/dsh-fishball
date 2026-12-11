/**
 * The tunnel door (docs/design/zero-config-pairing/ARCH.md §3.1–§3.4, §9): a loopback HTTP server
 * that cloudflared's quick tunnel points at. It serves exactly the routes it is given (./routes.js:
 * the three POST paths the installed app calls) and refuses everything else before a body byte is
 * read. It is a separate server from DSH's listener, with no path to DSH's UI, the owner routes or
 * the approval listener; DSH's own listener is never published and needs no `--trusted-host`.
 *
 * The filter, in order (a request failing two steps gets the earlier answer); every refusal is
 * body-less with `Connection: close`:
 * - F1 the peer is loopback (defence in depth: the bind is loopback already) → else 403;
 * - F2 the raw request-target is exactly a route's path (a string compare on `req.url`: no
 *   normalisation, so a query, a trailing slash, percent-encoding, dot segments, the absolute form or
 *   another case are all unknown) → else 404;
 * - F3 exactly one `Host`, equal (case-insensitively, no port) to the tunnel's current hostname; no
 *   hostname yet (starting, restarting) → 403;
 * - F4 `cf-connecting-ip` exactly once and an IP literal (the edge always sends it) → else 403;
 * - F5 in-flight caps: all requests (503) and per caller bucket (429), with `Retry-After`;
 * - F6 the request is marked with the caller's address (./gate.js), then handed to the route's
 *   handler, the same instance DSH's listener uses (shared budgets, limits, revocation and audit).
 * Methods are not filtered here: a non-POST on a served path gets the shared gate's 405.
 */
import { isIP } from 'node:net'
import { HTTP_STATUS } from '../../mcp-schema/index.js'
import { diagnosticOf } from '../errors.js'
import { addressBucketOf } from './address-bucket.js'
import { DOOR_STATE, LOG, NODE_EVENT, TUNNEL_DOOR } from './constants.js'
import { listenOn } from './listen.js'

const SILENT_LOGGER = Object.freeze({ warn() {} })
const D = TUNNEL_DOOR

/** How many times `name` (lowercase) appears in a request's raw header list. */
function countOf(req, name) {
  let count = 0
  for (let at = 0; at < req.rawHeaders.length; at += 2) if (req.rawHeaders[at].toLowerCase() === name) count += 1
  return count
}

/** A body-less refusal that closes the connection, so the unread body is never drained. */
function refuse(res, status, headers = {}) {
  res.writeHead(status, { ...headers, [D.connectionHeader]: D.connectionClose })
  res.end()
}
const RETRY_AFTER = Object.freeze({ [D.retryAfterHeader]: D.retryAfterSeconds })

/**
 * @param deps.createServer - node:http `createServer`
 * @param deps.routes - `Map<path, (req, res) => Promise<void>>` (./routes.js `doorRoutes`)
 * @param deps.marks - ./gate.js `createRequestMarks()`
 * @param deps.hostname - `() => string | null`: the tunnel's current hostname, read per request
 * @param deps.logger - `{warn}`; codes only
 * @returns `{open(): Promise<port>, close(): Promise<void>, status(): {state, port}}`. `open` while
 *   open answers the same port (the port is kept for the whole open period: cloudflared's `--url`
 *   names it); a failed open rejects and leaves the door `failed` until the next `open`.
 */
export function createTunnelDoor({ createServer, routes, marks, hostname, logger = SILENT_LOGGER }) {
  let server
  let port = null
  let state = DOOR_STATE.closed
  let opening
  const sockets = new Set()
  let inFlight = 0
  const perBucket = new Map()

  /** Takes one in-flight slot for `bucket` until the response closes; false when a cap is reached. */
  function take(bucket, res) {
    inFlight += 1
    perBucket.set(bucket, (perBucket.get(bucket) ?? 0) + 1)
    res.once(NODE_EVENT.close, () => {
      inFlight -= 1
      const left = perBucket.get(bucket) - 1
      if (left === 0) perBucket.delete(bucket)
      else perBucket.set(bucket, left)
    })
  }

  async function handle(req, res) {
    if (!D.loopbackPeers.includes(req.socket.remoteAddress)) return refuse(res, HTTP_STATUS.forbidden)
    const route = routes.get(req.url)
    if (route === undefined) return refuse(res, HTTP_STATUS.notFound)
    const current = hostname()
    const host = req.headers[D.hostHeader]
    if (current === null || current === undefined || countOf(req, D.hostHeader) !== 1 || typeof host !== 'string' || host.toLowerCase() !== current) {
      return refuse(res, HTTP_STATUS.forbidden)
    }
    const address = req.headers[D.clientAddressHeader]
    if (countOf(req, D.clientAddressHeader) !== 1 || typeof address !== 'string' || isIP(address) === 0) return refuse(res, HTTP_STATUS.forbidden)
    if (inFlight >= D.maxInFlight) return refuse(res, HTTP_STATUS.serviceUnavailable, RETRY_AFTER)
    const bucket = addressBucketOf(address)
    if ((perBucket.get(bucket) ?? 0) >= D.maxInFlightPerAddress) return refuse(res, HTTP_STATUS.tooManyRequests, RETRY_AFTER)
    take(bucket, res)
    marks.mark(req, { address })
    try { await route(req, res) } catch (error) {
      logger.warn(LOG.format, LOG.handlerFailed, diagnosticOf(error))
      if (res.headersSent) res.destroy()
      else refuse(res, HTTP_STATUS.internalServerError)
    }
  }

  async function bind() {
    const next = createServer((req, res) => { void handle(req, res) })
    next.headersTimeout = D.headersTimeoutMs
    next.requestTimeout = D.requestTimeoutMs
    next.keepAliveTimeout = D.keepAliveTimeoutMs
    next.on(NODE_EVENT.connection, (socket) => {
      sockets.add(socket)
      socket.once(NODE_EVENT.close, () => sockets.delete(socket))
    })
    try {
      port = await listenOn(next, D.anyPort, D.bindHost, logger)
    } catch (error) {
      state = DOOR_STATE.failed
      port = null
      logger.warn(LOG.format, LOG.doorFailed, diagnosticOf(error))
      throw error
    }
    server = next
    state = DOOR_STATE.open
    return port
  }

  return Object.freeze({
    open() {
      if (state === DOOR_STATE.open) return Promise.resolve(port)
      opening ??= bind().finally(() => { opening = undefined })
      return opening
    },
    /** Stops accepting and ends every open connection (a held listen stream cannot keep it open). */
    async close() {
      await opening?.catch(() => {})
      const current = server
      server = undefined
      port = null
      state = DOOR_STATE.closed
      if (current === undefined) return
      const closed = new Promise((resolve) => current.close(() => resolve()))
      for (const socket of sockets) socket.destroy()
      sockets.clear()
      await closed
    },
    status: () => Object.freeze({ state, port }),
  })
}
