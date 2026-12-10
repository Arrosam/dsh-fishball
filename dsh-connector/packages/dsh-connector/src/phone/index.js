/**
 * Phone pairing, the connector side: M3's Phone settings and supervised tunnel (docs/design/connector-mcp-qr
 * README), and the zero-config pairing that replaced its QR (zero-config-pairing.md): the phone link
 * (LAN listener + relay), one-time codes and QR v2.
 *
 * `createPhone({readSettings, tokens, hostTrust, listener, tunnel, link, codes, dshName, logger})` →
 * - `state()`: the settings page's `phone` block: M3's Public MCP URL judgement and tunnel status
 *   (the Phone card), plus `connection` (CONNECTION_MODE), `relay` (whether a relay URL is usable),
 *   `link` (the phone link's status) and `pairings` (the codes, ./codes.js `list`);
 * - `sync()`: the tunnel follows M3's plan; the phone link is open while an **enabled phone entry**
 *   exists or a code can still be used, in the connection mode's shape (design §3.1, §6.3). C-WIRE
 *   calls it after every settings change (every token list change included) and when a code expires;
 * - `pair()`: **Pair phone**, always available (design §2): opens the link, issues a one-time code
 *   and draws QR v2: `{ok: true, pairingId, payload, svg, expiresAt, endpoints, dshName}`; or
 *   `{ok: false, code}`: `no-endpoint` (nothing the mode can list), `operation-failed` (the link or
 *   the QR failed). No token entry is made here: the exchange makes it (./exchange.js);
 * - `close()`: stops the tunnel and the link.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { HOSTS, PATHS } from '../../mcp-schema/index.js'
import { diagnosticOf } from '../errors.js'
import { CONNECTION_MODE, HOME_PREFIX, LOG, ORIGIN_SERVICE, PAIR_FAILED, PAIR_REFUSAL, READY_REASON, RELAY, TUNNEL } from './constants.js'
import { parsePublicMcpUrl, settingText } from './public-url.js'
import { loadQrRenderer, pairingPayload } from './qr.js'
import { isRelayUrl } from './relay.js'

export { parsePublicMcpUrl } from './public-url.js'
export { createTunnel } from './tunnel.js'
export { createPhoneRedemption } from './redeem.js'
export { pairingPayload, qrSvg } from './qr.js'
export { CONNECTION_MODE, LINK_STATE, PAIRING_STATE, PAIR_REFUSAL, READY_REASON, TUNNEL_REASON, TUNNEL_STATE } from './constants.js'
export { openPhoneIdentity } from './identity.js'
export { createPairingCodes } from './codes.js'
export { createPairingExchange } from './exchange.js'
export { createMdnsResponder } from './mdns.js'
export { createRelayLink, isRelayUrl } from './relay.js'
export { createPhoneLink } from './link.js'
export { createRequestMarks, phoneAwareGate } from './gate.js'

/**
 * The exact paths the tunnel publishes (design §3.2): the MCP endpoint, the token endpoint, the QR
 * redemption, the two metadata documents. Nothing else of DSH's listener is reachable on the public host.
 */
export const PHONE_PATHS = Object.freeze([
  PATHS.mcp,
  PATHS.token,
  PATHS.ticket,
  PATHS.protectedResourcePrefix + PATHS.mcp,
  PATHS.authorizationServerPrefix + PATHS.issuer,
])

/** A credentials path, with a leading `~/` under the home folder (cloudflared's own place for it). */
const credentialsPath = (text) => (text.startsWith(HOME_PREFIX) ? join(homedir(), text.slice(HOME_PREFIX.length)) : text)

/**
 * DSH's listener as the tunnel's origin service: its bound address (loopback for a wildcard bind,
 * bracketed when IPv6) and port, under the listener's scheme.
 * @param listener - `{host, port, secure}`
 */
export function originService({ host, port, secure }) {
  const O = ORIGIN_SERVICE
  const bound = typeof host !== 'string' || O.wildcardHosts.includes(host) ? O.loopbackHost : host
  const address = bound.includes(O.ipv6Mark) && !bound.startsWith(O.ipv6Open) ? O.ipv6Open + bound + O.ipv6Close : bound
  return (secure ? HOSTS.remoteScheme : HOSTS.loopbackScheme) + O.schemeSuffix + address + O.portSeparator + port
}

/**
 * @param deps.readSettings - `() => {phone: {publicMcpUrl, tunnelCredentialsFile, cloudflared, connection, relayUrl}}` (src/settings `read`)
 * @param deps.tokens - the token registry (`list`: entries with `phone` and `enabled`)
 * @param deps.hostTrust - `(authority) => boolean`, the gate's Host rule (src/mcp/http `createHostTrust`)
 * @param deps.listener - `() => {host, port, secure}`: DSH's web listener now
 * @param deps.tunnel - ./tunnel.js `createTunnel(...)`
 * @param deps.link - ./link.js `createPhoneLink(...)`
 * @param deps.codes - ./codes.js `createPairingCodes(...)`
 * @param deps.dshName - `() => string`: the DSH base name (the approval page's), shown by the app
 * @param deps.logger - `{warn}`
 */
export function createPhone({ readSettings, tokens, hostTrust, listener, tunnel, link, codes, dshName, logger }) {
  /** The Phone settings, judged now. */
  function settingsNow() {
    const { publicMcpUrl, tunnelCredentialsFile, cloudflared } = readSettings().phone
    const url = parsePublicMcpUrl(publicMcpUrl)
    const credentials = settingText(tunnelCredentialsFile)
    const trusted = url.valid && hostTrust(url.host)
    const reason = !url.set ? READY_REASON.noPublicUrl : !url.valid ? READY_REASON.invalidPublicUrl
      : !trusted ? READY_REASON.hostNotTrusted : credentials === undefined ? READY_REASON.noCredentials : null
    return { raw: settingText(publicMcpUrl) ?? null, url, credentials, program: settingText(cloudflared) ?? TUNNEL.program, trusted, reason }
  }

  const hasPhoneEntry = () => tokens.list().some((entry) => entry.phone === true && entry.enabled)

  /** What the tunnel should run now (see the module comment), or undefined. */
  function plan() {
    const now = settingsNow()
    if (!now.url.valid || now.credentials === undefined || !hasPhoneEntry()) return undefined
    const current = listener()
    return Object.freeze({
      hostname: now.url.hostname,
      credentialsFile: credentialsPath(now.credentials),
      program: now.program,
      service: originService(current),
      tls: current.secure === true,
      paths: PHONE_PATHS,
    })
  }

  /** The connection mode and the usable relay URL (the setting, else the built-in default; null: none). */
  function linkPlan() {
    const { connection, relayUrl } = readSettings().phone
    const url = settingText(relayUrl) ?? RELAY.defaultUrl
    return Object.freeze({
      mode: Object.values(CONNECTION_MODE).includes(connection) ? connection : CONNECTION_MODE.auto,
      relayUrl: isRelayUrl(url) ? url : null,
    })
  }
  const linkWanted = () => hasPhoneEntry() || codes.pending()

  /** Resolves once the tunnel and the link follow the settings; rejects (nothing changed) when they cannot be read. */
  const sync = async () => { await Promise.all([tunnel.configure(plan()), link.configure(linkWanted() ? linkPlan() : undefined)]) }
  const failed = (code) => Object.freeze({ ok: false, code })

  async function pair() {
    let draw
    // The drawer is loaded first, so a profile without `qrcode` issues no code at all.
    try { draw = await loadQrRenderer() } catch { return failed(PAIR_FAILED) }
    const issued = codes.issue()
    // A code that is never shown is dropped, and the link follows (it may close again).
    const withdraw = (code) => {
      codes.drop(issued.id)
      sync().catch((error) => logger.warn(LOG.format, LOG.syncFailed, diagnosticOf(error)))
      return failed(code)
    }
    try { await link.configure(linkPlan()) } catch { return withdraw(PAIR_FAILED) }
    const endpoints = link.endpoints()
    if (endpoints.length === 0) return withdraw(PAIR_REFUSAL.noEndpoint)
    const identity = link.identity()
    const name = dshName()
    const payload = pairingPayload({ instanceId: identity.instanceId, endpoints, fingerprint: identity.fingerprint, code: issued.code, dshName: name })
    let svg
    try { svg = await draw(payload) } catch { return withdraw(PAIR_FAILED) }
    return Object.freeze({ ok: true, pairingId: issued.id, payload, svg, expiresAt: issued.expiresAt, endpoints, dshName: name })
  }

  return Object.freeze({
    sync,
    pair,
    state() {
      const now = settingsNow()
      const linkNow = linkPlan()
      return Object.freeze({
        connection: linkNow.mode,
        relay: linkNow.relayUrl !== null,
        link: link.status(),
        pairings: codes.list(),
        publicMcpUrl: now.raw,
        valid: now.url.valid,
        host: now.url.valid ? now.url.host : null,
        trusted: now.trusted,
        credentialsSet: now.credentials !== undefined,
        ready: now.reason === null,
        reason: now.reason,
        tunnel: tunnel.status(),
      })
    },
    close: async () => { codes.close(); await Promise.all([tunnel.close(), link.close()]) },
  })
}