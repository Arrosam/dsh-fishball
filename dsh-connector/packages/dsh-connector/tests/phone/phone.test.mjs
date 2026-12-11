// The phone pieces the token-first redesign keeps (docs/design/zero-config-pairing/ARCH.md): the ticket redemption
// (redeem-cases.mjs) and the wired connector (wire-cases.mjs). The named tunnel, the Public MCP URL, host trust rows,
// the phone module and its settings went with item 5 (obsolete.test.mjs pins their absence); the QR v1 payload and the
// item 1 removals are in token-first.test.mjs, the door's route map in door-routes.test.mjs.
// Registered once per DSH version of the run.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { registerRedeemCases } from './redeem-cases.mjs'
import { registerWireCases } from './wire-cases.mjs'

forEachVersion((version) => {
  registerRedeemCases(version)
  registerWireCases(version)
})
