// fishball-core's events area, registered once on the current DSH (fishball-test-helpers/dsh DSH_VERSION):
// the interception service, the acceptance ledger and the one wake (events/cases.mjs), with the
// R-FIX-CORE rows (rfix.mjs), MULTI-1 (multi.mjs, retired.mjs) and wake batching (batch.mjs).
import { registerInterceptCases } from './events/cases.mjs'
import { registerR3RedeliverCases } from './events/r3-redeliver.mjs'
import { registerR3SilentBacklogCases } from './events/r3-silent-backlog.mjs'
import { registerR3LedgerRetentionCases } from './events/r3-ledger-retention.mjs'

registerInterceptCases()
// R3-CORE regression rows (unit level, events/unit-fakes.mjs).
registerR3RedeliverCases()
registerR3SilentBacklogCases()
registerR3LedgerRetentionCases()
