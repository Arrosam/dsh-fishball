/**
 * Phone pairing, the connector side: M3's Phone settings and supervised tunnel (docs/design/connector-mcp-qr
 * README), and the zero-config pairing that replaced its QR (zero-config-pairing.md): the phone link
 * (LAN listener + the Cloudflare tunnel's loopback origin), one-time codes and QR v2.
 *
 * `createPhone({readSettings, tokens, hostTrust, listener, tunnel, link, codes, dshName, logger})` →
 * - `state()`: the settings page's `phone` block: M3's Public MCP URL judgement and tunnel status
 *   (the Phone card), plus `connection` (CONNECTION_MODE), `relay` (whether the Internet path is
 *   set up: a valid tunnel hostname and a credentials file), `tunnelHost`, `link` (the phone link's
 *   status; its `relay` follows the tunnel once the origin is bound) and `pairings` (./codes.js `list`);
 * - `sync()`: the phone link is open while an **enabled phone entry** exists or a code can still be
 *   used, in the connection mode's shape (design §3.1, §6.3); then the one supervised cloudflared runs
 *   the rules that are wanted: the tunnel origin's WebSocket path (Internet path, design §6) and M3's
 *   paths (only in a mode with the Internet path: Same Wi-Fi publishes nothing). C-WIRE calls it after every settings change (every token list change included) and when a
 *   code expires;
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
import {
  CONNECTION_MODE, HOME_PREFIX, LINK_STATE, LOG, MODE_USES, ORIGIN_SERVICE, PAIR_FAILED, PAIR_REFUSAL, READY_REASON, TUNNEL, TUNNEL_LINK_STATE, TUNNEL_ORIGIN,
} from './constants.js'
import { parsePublicMcpUrl, settingText, tunnelHostnameOf } from './public-url.js'
import { loadQrRenderer, pairingPayload } from './qr.js'

export { parsePublicMcpUrl, tunnelHostnameOf } from './public-url.js'
export { createTunnel } from './tunnel.js'
export { createPhoneRedemption } from './redeem.js'
export { pairingPayload, qrSvg } from './qr.js'
export { CONNECTION_MODE, LINK_STATE, PAIRING_STATE, PAIR_REFUSAL, READY_REASON, TUNNEL_REASON, TUNNEL_STATE } from './constants.js'
export { openPhoneIdentity } from './identity.js'
export { createPairingCodes } from './codes.js'
export { createPairingExchange } from './exchange.js'
export { createMdnsResponder } from './mdns.js'
export { createTunnelOrigin } from './tunnel-origin.js'
export { createPhoneLink } from './link.js'
export { createRequestMarks, phoneAwareGate } from './gate.js'

/**
 * The exact paths M3's rule publishes (design §3.2): the MCP endpoint, the token endpoint, the two
 * metadata documents. Nothing else of DSH's listener is reachable on the public host. (QR v1's
 * redemption path, PATHS.ticket, is no longer served.)
 */
export const PHONE_PATHS = Object.freeze([
  PATHS.mcp,
  PATHS.token,
  PATHS.protectedResourcePrefix + PATHS.mcp,
  PATHS.authorizationServerPrefix + PATHS.issuer,
])

/** The tunnel origin's one published path (design §6.2). */
const ORIGIN_PATHS = Object.freeze([TUNNEL_ORIGIN.path])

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
 * @param deps.readSettings - `() => {phone: {publicMcpUrl, tunnelCredentialsFile, cloudflared, connection, tunnelHostname}}` (src/settings `read`)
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

  /**
   * M3's rule (README §3.2): its paths on the Public MCP URL's host to DSH's listener. Kept while the
   * link is wanted (not only once an entry exists, as M3 had it): every rule runs in one cloudflared and
   * a plan change restarts it, so the entry the pairing exchange makes must not change the plan and
   * drop the phone's first tunnel session. Never in a mode without the Internet path (owner
   * 2026-12-11, M2: Same Wi-Fi turns the public exposure off completely): DSH's own listener is then
   * not published at all, even with an older Public MCP URL and credentials file still set.
   */
  function m3Rules(now) {
    if (!now.url.valid || !linkWanted() || !MODE_USES.relay.includes(linkPlan().mode)) return []
    const current = listener()
    return [Object.freeze({ hostname: now.url.hostname, paths: PHONE_PATHS, service: originService(current), tls: current.secure === true })]
  }

  /** The Internet path's rule (design §6): the WebSocket path on the tunnel hostname to the bound origin. */
  function originRules() {
    const origin = link.origin()
    return origin === undefined ? [] : [Object.freeze({ hostname: origin.host, paths: ORIGIN_PATHS, service: origin.service, tls: false })]
  }

  /** What the tunnel should run now (see the module comment), or undefined. */
  function plan() {
    const now = settingsNow()
    if (now.credentials === undefined) return undefined
    const rules = [...originRules(), ...m3Rules(now)]
    if (rules.length === 0) return undefined
    return Object.freeze({ credentialsFile: credentialsPath(now.credentials), program: now.program, rules: Object.freeze(rules) })
  }

  /** The connection mode and the tunnel hostname, when the tunnel can run (a credentials file is set; null: no Internet path). */
  function linkPlan() {
    const { connection, tunnelHostname, tunnelCredentialsFile } = readSettings().phone
    const host = settingText(tunnelCredentialsFile) === undefined ? undefined : tunnelHostnameOf(tunnelHostname)
    return Object.freeze({
      mode: Object.values(CONNECTION_MODE).includes(connection) ? connection : CONNECTION_MODE.auto,
      tunnelHost: host ?? null,
    })
  }
  const linkWanted = () => hasPhoneEntry() || codes.pending()

  /**
   * Resolves once the link and then the tunnel follow the settings (the tunnel's rule needs the
   * origin the link binds). The tunnel follows even when the link could not (M3's rule needs no link);
   * rejects when the link cannot change.
   */
  async function sync() {
    try {
      await link.configure(linkWanted() ? linkPlan() : undefined)
    } finally {
      await tunnel.configure(plan())
    }
  }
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
    // The code just issued keeps the link wanted, so this opens it (and the tunnel) in the mode's shape.
    try { await sync() } catch { return withdraw(PAIR_FAILED) }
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
      const linkStatus = link.status()
      const tunnelStatus = tunnel.status()
      return Object.freeze({
        connection: linkNow.mode,
        relay: linkNow.tunnelHost !== null,
        tunnelHost: linkNow.tunnelHost,
        // A bound origin is reachable only through a connected tunnel (TUNNEL_LINK_STATE).
        link: linkStatus.relay === LINK_STATE.on ? Object.freeze({ ...linkStatus, relay: TUNNEL_LINK_STATE[tunnelStatus.state] }) : linkStatus,
        pairings: codes.list(),
        publicMcpUrl: now.raw,
        valid: now.url.valid,
        host: now.url.valid ? now.url.host : null,
        trusted: now.trusted,
        credentialsSet: now.credentials !== undefined,
        ready: now.reason === null,
        reason: now.reason,
        tunnel: tunnelStatus,
      })
    },
    close: async () => { codes.close(); await Promise.all([tunnel.close(), link.close()]) },
  })
}
