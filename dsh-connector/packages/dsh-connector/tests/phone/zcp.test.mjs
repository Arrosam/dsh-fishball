// Zero-config phone pairing (docs/design/connector-mcp-qr/zero-config-pairing.md): identity, addresses, codes, QR v2,
// the exchange, the Host rule, mDNS, the tunnel origin, the shared listen step, the phone link (and its tunnel streams'
// client-turn deadline) and the phone module; see each zcp-*-cases.mjs.
// Registered once per DSH version of the run.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { registerCodesCases } from './zcp-codes-cases.mjs'
import { registerGateCases } from './zcp-gate-cases.mjs'
import { registerIdentityCases } from './zcp-identity-cases.mjs'
import { registerLinkCases } from './zcp-link-cases.mjs'
import { registerListenCases } from './zcp-listen-cases.mjs'
import { registerMdnsCases } from './zcp-mdns-cases.mjs'
import { registerOriginCases } from './zcp-origin-cases.mjs'
import { registerPhoneZcpCases } from './zcp-phone-cases.mjs'
import { registerZcpSettingsCases } from './zcp-settings-cases.mjs'
import { registerTurnCases } from './zcp-turn-cases.mjs'

forEachVersion((version) => {
  registerIdentityCases(version)
  registerCodesCases(version)
  registerGateCases(version)
  registerMdnsCases(version)
  registerOriginCases(version)
  registerListenCases(version)
  registerLinkCases(version)
  registerTurnCases(version)
  registerPhoneZcpCases(version)
  registerZcpSettingsCases(version)
})
