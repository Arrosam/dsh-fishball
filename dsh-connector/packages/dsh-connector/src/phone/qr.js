/**
 * The pairing QR, v2 (docs/design/connector-mcp-qr/zero-config-pairing.md §4): the instance id, the
 * endpoint list, the certificate's key fingerprint and a one-time code; no long-lived credential.
 * The npm package `qrcode` draws it as an SVG string on the connector side (owner decision Q5), so
 * the settings page's browser chunk needs no dependency.
 */
import { QR } from './constants.js'

/** One `eps` item: `<type>@<address>`. */
export const endpointText = ({ type, address }) => type + QR.typeSeparator + address

/**
 * `fishball://pair?v=2&id=…&eps=…&fp=…&code=…&n=…`, every value percent-encoded.
 * @param input.instanceId - the phone identity's instance id
 * @param input.endpoints - `[{type, address}]` (ENDPOINT_TYPE), in the order the phone should prefer
 * @param input.fingerprint - base64url SHA-256 of the certificate's SPKI
 * @param input.code - the one-time pairing code
 * @param input.dshName - the DSH base name, display only
 */
export function pairingPayload({ instanceId, endpoints, fingerprint, code, dshName }) {
  const F = QR.field
  const query = [
    [F.version, QR.version], [F.id, instanceId], [F.endpoints, endpoints.map(endpointText).join(QR.endpointJoin)],
    [F.fingerprint, fingerprint], [F.code, code], [F.name, dshName],
  ].map(([name, value]) => name + QR.assign + encodeURIComponent(value)).join(QR.join)
  return QR.prefix + query
}

/**
 * `loadQrRenderer()` → `(payload) => Promise<svg>`; `qrSvg(payload)` draws one. `qrcode` is loaded
 * on the first QR, not with the connector: a profile that lacks it then fails **Pair phone** only
 * (500 `operation-failed`), never the connector's start.
 */
export async function loadQrRenderer() {
  const { default: QRCode } = await import('qrcode')
  // A fresh copy each time: qrcode writes defaults into the options object it is given.
  return (payload) => QRCode.toString(payload, { ...QR.options })
}

export const qrSvg = async (payload) => (await loadQrRenderer())(payload)
