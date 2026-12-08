/**
 * Phone pairing (docs/design/connector-mcp-qr; owner decisions Q1–Q7, 2026-12-09), the connector
 * side: the Phone settings as the page shows them, and the supervised tunnel's plan.
 *
 * `createPhone({readSettings, tokens, hostTrust, listener, tunnel})` →
 * - `state()`: the settings page's `phone` block: the Public MCP URL and whether it is valid, its
 *   host and whether DSH trusts it (the gate's own rule), whether a credentials file is set,
 *   `reason` (READY_REASON, or null when **Pair phone** is ready) and the tunnel's status;
 * - `sync()`: tells the tunnel what should run now. It is wanted while the Public MCP URL is valid,
 *   a credentials file is set and at least one **enabled phone entry** exists (made by **Pair
 *   phone**, scanned or not: the QR never expires, Q4); C-WIRE calls it after every settings
 *   change, which includes every token list change;
 * - `pair()`: **Pair phone** (owner decisions Q3, Q4): when ready, one new phone entry and its QR
 *   (`{ok: true, entryKey, label, payload, svg, host, dshName}`; the payload carries the token and
 *   the Public MCP URL, no expiry); otherwise `{ok: false, code}` (READY_REASON, or
 *   `operation-failed` when the entry could not be written) and nothing is made;
 * - `close()`: stops the tunnel.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { HOSTS, PATHS, TOKEN_VALUE } from '../../mcp-schema/index.js'
import { diagnosticOf } from '../errors.js'
import { HOME_PREFIX, LOG, ORIGIN_SERVICE, PAIR_FAILED, READY_REASON, TOKEN_ENCODING, TUNNEL } from './constants.js'
import { parsePublicMcpUrl, settingText } from './public-url.js'
import { loadQrRenderer, pairingPayload } from './qr.js'

export { parsePublicMcpUrl } from './public-url.js'
export { createTunnel } from './tunnel.js'
export { createPhoneRedemption } from './redeem.js'
export { pairingPayload, qrSvg } from './qr.js'
export { READY_REASON, TUNNEL_REASON, TUNNEL_STATE } from './constants.js'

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

/** A token-shaped stand-in (TOKEN_VALUE's prefix and length) for the trial QR of `pair()`. */
const STAND_IN_TOKEN = TOKEN_VALUE.generatedPrefix + Buffer.alloc(TOKEN_VALUE.generatedBytes).toString(TOKEN_ENCODING)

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
 * @param deps.readSettings - `() => {phone: {publicMcpUrl, tunnelCredentialsFile, cloudflared}}` (src/settings `read`)
 * @param deps.tokens - the token registry (`list`: entries with `phone` and `enabled`)
 * @param deps.hostTrust - `(authority) => boolean`, the gate's Host rule (src/mcp/http `createHostTrust`)
 * @param deps.listener - `() => {host, port, secure}`: DSH's web listener now
 * @param deps.tunnel - ./tunnel.js `createTunnel(...)`
 * @param deps.dshName - `() => string`: the DSH base name (the approval page's), shown by the app
 * @param deps.logger - `{warn}`
 */
export function createPhone({ readSettings, tokens, hostTrust, listener, tunnel, dshName, logger }) {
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

  /** Resolves once the tunnel follows the plan; rejects (nothing changed) when the settings cannot be read. */
  const sync = async () => tunnel.configure(plan())

  async function pair() {
    const now = settingsNow()
    if (now.reason !== null) return Object.freeze({ ok: false, code: now.reason })
    let draw
    let created
    // The drawer is loaded before the entry exists, so a profile without `qrcode` never leaves a
    // token whose QR nobody saw. The registry logged a failed write with the label; the answer
    // carries the code only.
    const name = dshName()
    const payloadWith = (token) => pairingPayload({ mcpUrl: now.url.url, token, dshName: name })
    // A trial QR with a stand-in token of the real token's length: a QR depends only on the
    // payload's length, so if this draws, the real one does too (a very long DSH name or URL could
    // exceed a QR's capacity), and no token is ever made whose QR cannot be shown.
    try {
      draw = await loadQrRenderer()
      await draw(payloadWith(STAND_IN_TOKEN))
    } catch { return Object.freeze({ ok: false, code: PAIR_FAILED }) }
    try { created = await tokens.createPhone() } catch { return Object.freeze({ ok: false, code: PAIR_FAILED }) }
    const payload = payloadWith(created.value)
    const svg = await draw(payload)
    // The registry's write already fired a settings change, which syncs the tunnel; this one only
    // makes sure, and is not awaited, so the answer never waits behind a tunnel stop.
    sync().catch((error) => logger.warn(LOG.format, LOG.syncFailed, diagnosticOf(error)))
    return Object.freeze({ ok: true, entryKey: created.entryKey, label: created.label, payload, svg, host: now.url.host, dshName: name })
  }

  return Object.freeze({
    sync,
    pair,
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
