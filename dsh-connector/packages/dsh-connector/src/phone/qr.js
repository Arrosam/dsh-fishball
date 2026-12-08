/**
 * The pairing QR (docs/design/connector-mcp-qr §5.2; owner decisions Q4, Q5): the payload carries
 * the entry's token and the Public MCP URL, and the npm package `qrcode` draws it as an SVG string
 * on the connector side, so the settings page's browser chunk needs no dependency.
 */
import { QR } from './constants.js'

/**
 * `fishball://pair?v=1&mcp=…&t=…&n=…`, every value percent-encoded.
 * @param input.mcpUrl - the Public MCP URL (already checked)
 * @param input.token - the entry's `dsht_` value
 * @param input.dshName - the DSH base name, display only for the app's confirmation
 */
export function pairingPayload({ mcpUrl, token, dshName }) {
  const query = [[QR.field.version, QR.version], [QR.field.mcp, mcpUrl], [QR.field.token, token], [QR.field.name, dshName]]
    .map(([name, value]) => name + QR.assign + encodeURIComponent(value)).join(QR.join)
  return QR.prefix + query
}

/**
 * `loadQrRenderer()` → `(payload) => Promise<svg>`; `qrSvg(payload)` draws one. The payload as an SVG QR string (QR.options). `qrcode` is loaded on the first QR, not with the
 * connector: a profile that lacks it then fails **Pair phone** only (500 `operation-failed`),
 * never the connector's start.
 */
export async function loadQrRenderer() {
  const { default: QRCode } = await import('qrcode')
  // A fresh copy each time: qrcode writes defaults into the options object it is given.
  return (payload) => QRCode.toString(payload, { ...QR.options })
}

export const qrSvg = async (payload) => (await loadQrRenderer())(payload)
