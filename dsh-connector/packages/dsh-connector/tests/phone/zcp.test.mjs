// Zero-config phone pairing (docs/design/connector-mcp-qr/zero-config-pairing.md): identity, addresses, codes, QR v2,
// the exchange, the Host rule, mDNS, the relay link, the phone link and the phone module; see each zcp-*-cases.mjs.
// Registered once per DSH version of the run.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { registerCodesCases } from './zcp-codes-cases.mjs'
import { registerGateCases } from './zcp-gate-cases.mjs'
import { registerIdentityCases } from './zcp-identity-cases.mjs'
import { registerLinkCases } from './zcp-link-cases.mjs'
import { registerMdnsCases } from './zcp-mdns-cases.mjs'
import { registerPhoneZcpCases } from './zcp-phone-cases.mjs'
import { registerRelayCases } from './zcp-relay-cases.mjs'
import { registerZcpSettingsCases } from './zcp-settings-cases.mjs'

forEachVersion((version) => {
  registerIdentityCases(version)
  registerCodesCases(version)
  registerGateCases(version)
  registerMdnsCases(version)
  registerRelayCases(version)
  registerLinkCases(version)
  registerPhoneZcpCases(version)
  registerZcpSettingsCases(version)
})