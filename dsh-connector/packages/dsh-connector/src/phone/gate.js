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
import { createRequestGate } from '../mcp/http/index.js'
import { PHONE_LISTENER, QR } from './constants.js'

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
 * the gate's own rule: only this computer can dial them, so they open nothing to the LAN.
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
      // A marked request with no phone gate cannot happen (the listener is gone); refuse it as DSH would a stranger.
      return (phoneGate() ?? dshGate).check(req, surface)
    },
    admit: (req, surface, caller) => dshGate.admit(req, surface, caller),
  })
}
