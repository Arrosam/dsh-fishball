/**
 * The one place that binds the phone cases to the relayed modules (task brief M3, 2026-12-09; token-first items 1, 2
 * and 5, the lead 2026-12-11):
 *
 *   src/phone/index.js        exactly createPhoneRedemption, doorRoutes, pairingPayload, qrSvg (item 5, R5.2)
 *   src/phone/constants.js    the phone vocabulary (read only for what it no longer exports, R5.2)
 *   src/phone/qr.js           pairingPayload({mcpUrl, token, dshName}) → the v1 payload, loadQrRenderer(),
 *                             qrSvg(payload) → Promise<string>
 *   src/phone/redeem.js       createPhoneRedemption({tokenStore, tokenRegistry, pairStore}) → the ticket handler
 *   src/phone/routes.js       doorRoutes({mcpHandler, tokenEndpoint, redemption}) → a Map path → handler (item 2)
 *   src/mcp/http/index.js     createHostTrust(facts), createRequestGate(facts)
 *
 * Every module is imported bound to the SDK under test (its `@deepseek-ai/*` imports resolve to that
 * SDK). Nothing else of the modules is read.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { REPO } from 'dsh-connector-test-helpers/legacy'
import { importBound } from 'dsh-connector-test-helpers/sdk'
import { resolveRuntimePackages } from '../pairs/subject.mjs'
import { SUBJECT } from './constants.mjs'

/** `file` bound to `sdk`, with `names` exported. */
export async function bound(sdk, file, names) {
  assert.ok(fs.existsSync(file), `${path.relative(REPO, file)} does not exist`)
  resolveRuntimePackages()
  const mod = await importBound(sdk, file)
  for (const name of names) assert.notEqual(mod[name], undefined, `${path.relative(REPO, file)} exports no ${name}`)
  return mod
}

export const phoneModule = (sdk) => bound(sdk, SUBJECT.phone, SUBJECT.exports.phone)
export const phoneConstantsModule = (sdk) => bound(sdk, SUBJECT.phoneConstants, SUBJECT.exports.phoneConstants)
export const qrModule = (sdk) => bound(sdk, SUBJECT.qr, SUBJECT.exports.qr)
export const redeemModule = (sdk) => bound(sdk, SUBJECT.redeem, SUBJECT.exports.redeem)
export const routesModule = (sdk) => bound(sdk, SUBJECT.routes, SUBJECT.exports.routes)
export const httpModule = (sdk) => bound(sdk, SUBJECT.httpIndex, SUBJECT.exports.httpIndex)
