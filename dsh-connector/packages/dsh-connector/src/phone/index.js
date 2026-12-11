/**
 * Phone pairing, the connector side, token first (docs/design/zero-config-pairing/ARCH.md): the
 * phone redemption (./redeem.js), the tunnel door's route map (./routes.js) and the QR (v1, ./qr.js).
 */
export { createPhoneRedemption } from './redeem.js'
export { doorRoutes } from './routes.js'
export { pairingPayload, qrSvg } from './qr.js'
