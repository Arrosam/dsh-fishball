// M3 connector MCP exposure + QR phone pairing (docs/design/connector-mcp-qr): the Public MCP URL rule, host trust,
// the tunnel's origin, config and supervisor, the phone's readiness, sync and pairing, the QR payload, and the
// redemption route; see each *-cases.mjs. Registered once per DSH version of the run.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { registerConfigCases } from './config-cases.mjs'
import { registerPhoneCases } from './phone-cases.mjs'
import { registerRedeemCases } from './redeem-cases.mjs'
import { registerTrustCases } from './trust-cases.mjs'
import { registerTunnelCases } from './tunnel-cases.mjs'
import { registerUrlCases } from './url-cases.mjs'
import { registerWireCases } from './wire-cases.mjs'
import { registerZcpWireCases } from './zcp-wire-cases.mjs'

forEachVersion((version) => {
  registerUrlCases(version)
  registerTrustCases(version)
  registerConfigCases(version)
  registerTunnelCases(version)
  registerPhoneCases(version)
  registerRedeemCases(version)
  registerWireCases(version)
  registerZcpWireCases(version)
})