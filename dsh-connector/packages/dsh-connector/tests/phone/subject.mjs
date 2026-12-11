/**
 * The one place that binds the M3 phone cases to the relayed modules (task brief M3, 2026-12-09):
 *
 *   src/phone/public-url.js   parsePublicMcpUrl(value) → frozen {set, valid[, url, host, hostname]}
 *   src/phone/index.js        parsePublicMcpUrl, originService({host, port, secure}), PHONE_PATHS,
 *                             createPhone({readSettings, tokens, hostTrust, listener, tunnel, logger})
 *                               → {state(), sync(), close()} (item 1, R1.7), createTunnel, READY_REASON, TUNNEL_STATE,
 *                             TUNNEL_REASON, CONNECTION_MODE, pairingPayload, qrSvg, createPhoneRedemption (R1.3);
 *                             doorRoutes (item 2)
 *   src/phone/tunnel.js       configText(plan, tunnelId), createTunnel({spawn, files, tmpdir, timers, now, logger})
 *                               → {configure(plan | undefined), status(), close()}
 *   src/phone/qr.js           pairingPayload({mcpUrl, token, dshName}) → the v1 payload, loadQrRenderer(),
 *                             qrSvg(payload) → Promise<string>
 *   src/phone/redeem.js       createPhoneRedemption({tokenStore, tokenRegistry, pairStore}) → the ticket handler
 *   src/phone/routes.js       doorRoutes({mcpHandler, tokenEndpoint, redemption}) → a frozen Map path → handler (item 2)
 *   src/mcp/http/gate.js      createHostTrust(facts) → (authority) → boolean; createRequestGate(facts)
 *   src/mcp/http/index.js     re-exports both
 *
 * Every module is imported bound to the SDK under test (its `@deepseek-ai/*` imports resolve to that
 * SDK). Nothing else of the modules is read.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { REPO } from 'dsh-connector-test-helpers/legacy'
import { importBound, requireSdk } from 'dsh-connector-test-helpers/sdk'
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
export const publicUrlModule = (sdk) => bound(sdk, SUBJECT.publicUrl, SUBJECT.exports.publicUrl)
export const tunnelModule = (sdk) => bound(sdk, SUBJECT.tunnel, SUBJECT.exports.tunnel)
export const qrModule = (sdk) => bound(sdk, SUBJECT.qr, SUBJECT.exports.qr)
export const redeemModule = (sdk) => bound(sdk, SUBJECT.redeem, SUBJECT.exports.redeem)
export const routesModule = (sdk) => bound(sdk, SUBJECT.routes, SUBJECT.exports.routes)
export const gateModule = (sdk) => bound(sdk, SUBJECT.gate, SUBJECT.exports.gate)
export const httpModule = (sdk) => bound(sdk, SUBJECT.httpIndex, SUBJECT.exports.httpIndex)

/** DSH's own YAML package of `sdk` (a connector peer), to read the generated config as cloudflared would. */
export const yamlOf = (sdk) => requireSdk(sdk, 'yaml')

/** A tunnel supervisor over the fakes of `deps` (fakes.mjs tunnelDeps), with its members required. */
export async function makeTunnel(sdk, deps) {
  const tunnel = (await tunnelModule(sdk)).createTunnel(deps)
  for (const member of SUBJECT.tunnelMembers) assert.equal(typeof tunnel?.[member], 'function', `the tunnel has no ${member}()`)
  return tunnel
}

/** A phone over the fakes of `deps` (fakes.mjs phoneDeps), with its members required. */
export async function makePhone(sdk, deps) {
  const phone = (await phoneModule(sdk)).createPhone(deps)
  for (const member of SUBJECT.phoneMembers) assert.equal(typeof phone?.[member], 'function', `the phone has no ${member}()`)
  return phone
}
