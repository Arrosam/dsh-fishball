/**
 * The Phone settings' rules. The **Public MCP URL** rule (docs/design/connector-mcp-qr §3.3): empty, or an absolute `https:`
 * URL whose path is exactly the MCP endpoint's (K1 PATHS.mcp), with no query, no fragment and no
 * userinfo. Its host is the name the supervised tunnel publishes and the QR carries. Pure.
 */
import { HOSTS, PATHS } from '../../mcp-schema/index.js'
import { TUNNEL_HOSTNAME, UNSET_TEXT } from './constants.js'

/** Characters whose presence means a query or a fragment, even an empty one the URL parser drops. */
const QUERY_OR_FRAGMENT = /[?#]/

/** A setting value as text, or undefined when it is absent, not a string or only whitespace. */
export const settingText = (value) => (typeof value === 'string' && value.trim() !== UNSET_TEXT ? value : undefined)

/**
 * @param value - the raw setting
 * @returns `{set: false}` (unset), `{set: true, valid: false}`, or `{set: true, valid: true, url, host,
 *   hostname}` with the URL as parsed (`url` its href, `host` with any written port, `hostname` without)
 */
export function parsePublicMcpUrl(value) {
  const text = settingText(value)
  if (text === undefined) return Object.freeze({ set: false, valid: false })
  const invalid = Object.freeze({ set: true, valid: false })
  if (QUERY_OR_FRAGMENT.test(text)) return invalid
  let url
  try { url = new URL(text) } catch { return invalid }
  const bare = url.username === UNSET_TEXT && url.password === UNSET_TEXT
  if (url.protocol !== HOSTS.remoteScheme || url.pathname !== PATHS.mcp || !bare) return invalid
  return Object.freeze({ set: true, valid: true, url: url.href, host: url.host, hostname: url.hostname })
}

/**
 * The **Tunnel hostname** rule (zero-config-pairing.md §6; TUNNEL_HOSTNAME): a bare DNS name, no
 * scheme, port or path. Pure.
 * @returns the hostname in lowercase, or undefined when the setting is unset or not a hostname
 */
export function tunnelHostnameOf(value) {
  const text = settingText(value)?.trim().toLowerCase()
  if (text === undefined || text.length > TUNNEL_HOSTNAME.maxLength) return undefined
  const labels = text.split(TUNNEL_HOSTNAME.labelSeparator)
  return labels.length >= TUNNEL_HOSTNAME.minLabels && labels.every((label) => TUNNEL_HOSTNAME.label.test(label)) ? text : undefined
}
