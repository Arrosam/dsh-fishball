// M3 connector MCP exposure + QR phone pairing (docs/design/connector-mcp-qr), as the token-first redesign keeps it
// (docs/design/zero-config-pairing/ARCH.md, item 1): the Public MCP URL rule, host trust, the tunnel's origin, config
// and supervisor, the phone's readiness and sync, the phone settings kept until item 5, the redemption, and the wired
// connector; see each *-cases.mjs. The QR v1 payload and the removals are in token-first.test.mjs.
// Registered once per DSH version of the run.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { registerConfigCases } from './config-cases.mjs'
import { registerPhoneCases } from './phone-cases.mjs'
import { registerRedeemCases } from './redeem-cases.mjs'
import { registerPhoneSettingsCases } from './settings-cases.mjs'
import { registerTrustCases } from './trust-cases.mjs'
import { registerTunnelCases } from './tunnel-cases.mjs'
import { registerUrlCases } from './url-cases.mjs'
import { registerWireCases } from './wire-cases.mjs'

forEachVersion((version) => {
  registerUrlCases(version)
  registerTrustCases(version)
  registerConfigCases(version)
  registerTunnelCases(version)
  registerPhoneCases(version)
  registerPhoneSettingsCases(version)
  registerRedeemCases(version)
  registerWireCases(version)
})
