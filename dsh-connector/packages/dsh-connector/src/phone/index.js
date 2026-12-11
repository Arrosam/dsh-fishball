/**
 * Phone pairing, the connector side: M3's Phone settings and supervised tunnel (docs/design/connector-mcp-qr
 * README), the phone redemption, the tunnel door's route map (./routes.js) and the QR (v1,
 * docs/design/zero-config-pairing/ARCH.md §4).
 *
 * `createPhone({readSettings, tokens, hostTrust, listener, tunnel})` →
 * - `state()`: the settings page's `phone` block: M3's Public MCP URL judgement and the tunnel status
 *   (the Phone card);
 * - `sync()`: the one supervised cloudflared runs M3's rule while an **enabled phone entry** exists,
 *   in a connection mode that publishes (PUBLISHING_MODES); C-WIRE calls it after every settings
 *   change (every token list change included);
 * - `close()`: stops the tunnel.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { HOSTS, PATHS } from '../../mcp-schema/index.js'
import { CONNECTION_MODE, HOME_PREFIX, ORIGIN_SERVICE, PUBLISHING_MODES, READY_REASON, TUNNEL } from './constants.js'
import { parsePublicMcpUrl, settingText } from './public-url.js'

export { parsePublicMcpUrl } from './public-url.js'
export { createTunnel } from './tunnel.js'
export { createPhoneRedemption } from './redeem.js'
export { doorRoutes } from './routes.js'
export { pairingPayload, qrSvg } from './qr.js'
export { CONNECTION_MODE, READY_REASON, TUNNEL_REASON, TUNNEL_STATE } from './constants.js'

/**
 * The exact paths M3's rule publishes (design §3.2): the MCP endpoint, the token endpoint, the two
 * metadata documents. Nothing else of DSH's listener is reachable on the public host.
 */
export const PHONE_PATHS = Object.freeze([
  PATHS.mcp,
  PATHS.token,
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
 * @param deps.readSettings - `() => {phone: {publicMcpUrl, tunnelCredentialsFile, cloudflared, connection}}` (src/settings `read`)
 * @param deps.tokens - the token registry (`list`: entries with `phone` and `enabled`)
 * @param deps.hostTrust - `(authority) => boolean`, the gate's Host rule (src/mcp/http `createHostTrust`)
 * @param deps.listener - `() => {host, port, secure}`: DSH's web listener now
 * @param deps.tunnel - ./tunnel.js `createTunnel(...)`
 */
export function createPhone({ readSettings, tokens, hostTrust, listener, tunnel }) {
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

  /** The connection mode; an unknown value reads as automatic, the default. */
  function mode() {
    const { connection } = readSettings().phone
    return Object.values(CONNECTION_MODE).includes(connection) ? connection : CONNECTION_MODE.auto
  }

  /**
   * What the tunnel should run now, or undefined: M3's rule (README §3.2), its paths on the Public
   * MCP URL's host to DSH's listener, while an enabled phone entry exists. Never in a mode that does
   * not publish (owner 2026-12-11, M2: Same Wi-Fi turns the public exposure off completely): DSH's
   * own listener is then not published at all, even with a Public MCP URL and credentials file set.
   */
  function plan() {
    const now = settingsNow()
    if (now.credentials === undefined || !now.url.valid || !hasPhoneEntry() || !PUBLISHING_MODES.includes(mode())) return undefined
    const current = listener()
    const rule = Object.freeze({ hostname: now.url.hostname, paths: PHONE_PATHS, service: originService(current), tls: current.secure === true })
    return Object.freeze({ credentialsFile: credentialsPath(now.credentials), program: now.program, rules: Object.freeze([rule]) })
  }

  return Object.freeze({
    /** Resolves once the tunnel follows the settings. */
    sync: () => tunnel.configure(plan()),
    state() {
      const now = settingsNow()
      return Object.freeze({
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
    close: () => tunnel.close(),
  })
}
