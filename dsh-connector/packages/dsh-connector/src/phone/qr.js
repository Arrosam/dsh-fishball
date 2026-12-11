/**
 * The pairing QR, v1 (docs/design/zero-config-pairing/ARCH.md §4): the tunnel's MCP URL, a token
 * and the DSH name, the one shape the installed Fishball app reads. The npm package `qrcode` draws
 * it as an SVG string on the connector side (owner decision Q5), so the settings page's browser
 * chunk needs no dependency.
 */
import { QR } from './constants.js'

/**
 * `fishball://pair?v=1&mcp=…&t=…&n=…`, in QR.field's order, every value percent-encoded.
 * @param input.mcpUrl - the MCP endpoint the app calls: `oauthUrls('https://' + <tunnel hostname>).resource`,
 *   the same function the redemption answers `mcp_url` with, so the app's equality check cannot drift
 * @param input.token - the token entry's value
 * @param input.dshName - the DSH base name, display only
 */
export function pairingPayload({ mcpUrl, token, dshName }) {
  const F = QR.field
  const query = [[F.version, QR.version], [F.mcp, mcpUrl], [F.token, token], [F.name, dshName]]
    .map(([name, value]) => name + QR.assign + encodeURIComponent(value)).join(QR.join)
  return QR.prefix + query
}

/**
 * `loadQrRenderer()` → `(payload) => Promise<svg>`; `qrSvg(payload)` draws one. `qrcode` is loaded
 * on the first QR, not with the connector: a profile that lacks it then fails drawing a QR only
 * (500 `operation-failed`), never the connector's start.
 */
export async function loadQrRenderer() {
  const { default: QRCode } = await import('qrcode')
  // A fresh copy each time: qrcode writes defaults into the options object it is given.
  return (payload) => QRCode.toString(payload, { ...QR.options })
}

export const qrSvg = async (payload) => (await loadQrRenderer())(payload)
