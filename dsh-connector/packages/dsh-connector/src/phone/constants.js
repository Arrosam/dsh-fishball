/**
 * Phone pairing's own constants (docs/design/connector-mcp-qr; owner decisions Q1–Q7, 2026-12-09;
 * token first: docs/design/zero-config-pairing/ARCH.md). Paths, schemes and loopback names are K1's
 * (`../../mcp-schema`) and are imported where used.
 */

/**
 * The QR payload, v1 (docs/design/zero-config-pairing/ARCH.md §4): the only shape the installed
 * Fishball app reads (its `PairingLinks.read` refuses any other `v`). A `fishball://` deep link, not
 * `https`, so a camera that opens a browser never puts the token in its history. `field` is also the
 * LAN round's seam: it may add `fp`, which installed apps ignore (they only look fields up); `v`
 * stays '1' and `mcp` stays the tunnel URL.
 */
export const QR = Object.freeze({
  prefix: 'fishball://pair?',
  version: '1',
  /** In the payload's order. */
  field: Object.freeze({ version: 'v', mcp: 'mcp', token: 't', name: 'n' }),
  assign: '=',
  join: '&',
  /** `qrcode`'s options: an SVG string, error correction M (15 %, enough for a screen). */
  options: Object.freeze({ type: 'svg', errorCorrectionLevel: 'M' }),
})

/**
 * The paired phone (owner decision Q2: id + token, the existing machine-client way). The redemption
 * asks for this agent name; a clash gets a generated one by the pair store's rule.
 */
export const PHONE_AGENT = Object.freeze({ name: 'Fishball Mobile' })

/** The fields the redemption adds to the standard token response (design §5.3). */
export const REDEEM_FIELD = Object.freeze({ clientId: 'client_id', name: 'name', mcpUrl: 'mcp_url' })
/** The redemption's refusal descriptions (OAuth `error_description`; ARCH §5 T4). */
export const REDEEM_REFUSAL = Object.freeze({ idTaken: 'id-taken' })
