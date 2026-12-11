/**
 * The tunnel door's request marks and gate (docs/design/zero-config-pairing/ARCH.md §3.2–§3.4).
 *
 * The MCP endpoint and the token pipeline are built once, with one RequestGate, and serve both DSH's
 * web listener and the tunnel door. The door **marks** each request it accepts (`createRequestMarks`),
 * with the caller's address the edge reported; `tunnelAwareGate` then checks a marked request with
 * the tunnel's own gate and every other request with DSH's own gate, unchanged. The mark is the
 * identity of the request's headers object (every gate call passes `req.headers` itself), never a
 * header a client could forge. Per-entry limits (`admit`) stay DSH's gate's: one budget per token
 * whichever door it uses.
 */
import { FORBIDDEN } from '../mcp/http/gate.js'
import { createRequestGate } from '../mcp/http/index.js'
import { TUNNEL_DOOR } from './constants.js'

/** The check for a marked request while the tunnel has no hostname: always the gate's body-less 403. */
const NO_TUNNEL_GATE = Object.freeze({ check: () => FORBIDDEN })

/**
 * `{mark(req, {address}), owns(headers), addressOf(req)}`: `addressOf` is the caller's address the
 * door recorded (the edge's `cf-connecting-ip`), or undefined for a request the door did not mark.
 * It buckets limits only; it is never a trust input.
 */
export function createRequestMarks() {
  const marked = new WeakMap()
  return Object.freeze({
    mark: (req, { address }) => { marked.set(req.headers, address) },
    owns: (headers) => headers !== null && typeof headers === 'object' && marked.has(headers),
    addressOf: (req) => (req?.headers !== null && typeof req?.headers === 'object' ? marked.get(req.headers) : undefined),
  })
}

/**
 * The tunnel's own gate for its current hostname: TLS (it ended at Cloudflare's edge, so every
 * origin is `https:`) and that hostname trusted. The door has already refused any other `Host`
 * (F3); this gate keeps the shared 405 with `Allow`, the `Origin` refusal and the origin rule.
 * @param hostname - the quick tunnel's hostname now
 * @param facts - `{approvalPort, now}` of DSH's listener facts
 */
export function tunnelGateFor(hostname, { approvalPort, now }) {
  return createRequestGate(Object.freeze({ host: TUNNEL_DOOR.bindHost, secure: true, trustedHosts: Object.freeze([hostname]), approvalPort, now }))
}

/**
 * @param dshGate - DSH's listener's RequestGate
 * @param marks - `createRequestMarks()`
 * @param tunnelGate - `() => RequestGate | undefined`: the tunnel gate now (undefined: no hostname)
 */
export function tunnelAwareGate(dshGate, marks, tunnelGate) {
  return Object.freeze({
    check(req, surface) {
      if (!marks.owns(req.headers)) return dshGate.check(req, surface)
      // A marked request while the tunnel has no hostname (it just went away) is refused outright:
      // DSH's gate would pass it on a loopback Host.
      return (tunnelGate() ?? NO_TUNNEL_GATE).check(req, surface)
    },
    admit: (req, surface, caller) => dshGate.admit(req, surface, caller),
  })
}
