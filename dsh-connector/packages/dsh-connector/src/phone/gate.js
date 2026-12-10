/**
 * The phone listener's Host rule (docs/design/connector-mcp-qr/zero-config-pairing.md §3.3).
 *
 * The MCP endpoint and the token pipeline are built once, with one RequestGate, and serve both DSH's
 * web listener and the phone listener. The phone listener **marks** each request it receives
 * (`createRequestMarks`); `phoneAwareGate` then checks a marked request with the phone gate and every
 * other request with DSH's own gate, unchanged. The mark is the identity of the request's headers
 * object (every gate call passes `req.headers` itself), never a header a client could forge.
 * Per-entry limits (`admit`) stay DSH's gate's: one budget per token whichever door it uses.
 */
import { FORBIDDEN } from '../mcp/http/gate.js'
import { createRequestGate } from '../mcp/http/index.js'
import { PHONE_LISTENER, QR } from './constants.js'

/** The check for a phone request with no phone gate: always the gate's body-less 403. */
const NO_PHONE_GATE = Object.freeze({ check: () => FORBIDDEN })

export function createRequestMarks() {
  const marked = new WeakSet()
  return Object.freeze({
    mark: (req) => { marked.add(req.headers) },
    owns: (headers) => headers !== null && typeof headers === 'object' && marked.has(headers),
  })
}

/** The relay's virtual host (design §6.2): never resolves (`.invalid`), names this instance. */
export const virtualHostOf = (instanceId) => instanceId + PHONE_LISTENER.virtualHostSuffix

/**
 * The phone listener's own gate: TLS, the LAN addresses on the listener port (exact authorities) and
 * the relay's virtual host are trusted. Loopback names (and the wildcard bind address) also pass, by
 * the shared gate's rule. The Host check is only a fence against DNS rebinding (a browser page whose
 * name was re-pointed at this computer sends its own name): it is not access control, since any LAN
 * client can write `Host: localhost`. Access is the bearer token or the pairing code, over pinned TLS.
 * @param view - `{instanceId, port, addresses}`
 * @param facts - `{approvalPort, now}` of DSH's listener facts
 */
export function phoneGateFor({ instanceId, port, addresses }, { approvalPort, now }) {
  const trustedHosts = [...(port === null ? [] : addresses.map((address) => address + QR.hostPortSeparator + port)), virtualHostOf(instanceId)]
  return createRequestGate(Object.freeze({ host: PHONE_LISTENER.bindHost, secure: true, trustedHosts, approvalPort, now }))
}

/**
 * @param dshGate - DSH's listener's RequestGate
 * @param marks - `createRequestMarks()`
 * @param phoneGate - `() => RequestGate | undefined`: the phone gate now (undefined: no phone listener)
 */
export function phoneAwareGate(dshGate, marks, phoneGate) {
  return Object.freeze({
    check(req, surface) {
      if (!marks.owns(req.headers)) return dshGate.check(req, surface)
      // A marked request with no phone gate (the listener just went away) is refused outright: DSH's
      // gate would pass it on a loopback Host, which any LAN client can send.
      return (phoneGate() ?? NO_PHONE_GATE).check(req, surface)
    },
    admit: (req, surface, caller) => dshGate.admit(req, surface, caller),
  })
}
