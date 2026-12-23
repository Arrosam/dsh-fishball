// fishball-core's events area, registered once on the current DSH (fishball-test-helpers/dsh DSH_VERSION).
// One suite module per business area; world.mjs, unit-fakes.mjs, crash.mjs and constants.mjs register nothing.
import { registerInterceptCases } from './events/cases.mjs'
import { registerRfixEventCases } from './events/rfix.mjs'
import { registerMultiEventCases } from './events/multi.mjs'
import { registerRetiredRecoveryCases } from './events/retired.mjs'
import { registerDiscardUnitCases } from './events/discard-unit.mjs'
import { registerWorkAnswersUnitCases } from './events/work-answers-unit.mjs'
import { registerBatchEventCases } from './events/batch.mjs'
import { registerBatchUnitCases } from './events/batch-unit.mjs'
import { registerTurnObserverCases } from './events/turn-observer.mjs'
import { registerR3RedeliverCases } from './events/r3-redeliver.mjs'
import { registerR3SilentBacklogCases } from './events/r3-silent-backlog.mjs'
import { registerR3LedgerRetentionCases } from './events/r3-ledger-retention.mjs'
import { registerOfferDedupeCases } from './events/offer-dedupe.mjs'
import { registerHandoverWakeCases } from './events/handover-wake.mjs'

// Interception, the acceptance ledger and the one wake (EVT-*), with R-FIX-CORE F11/F14.
registerInterceptCases()
registerDiscardUnitCases()
registerWorkAnswersUnitCases()
registerRfixEventCases()
// MULTI-1: per-target tuples and recovery of a retired epoch.
registerMultiEventCases()
registerRetiredRecoveryCases()
// Wake batching: one system row per rule, every value at unit level.
registerBatchEventCases()
registerBatchUnitCases()
// The read-only turn-finished observer.
registerTurnObserverCases()
// R3-CORE regression rows (unit level, events/unit-fakes.mjs).
registerR3RedeliverCases()
registerR3SilentBacklogCases()
registerR3LedgerRetentionCases()
// One request, one wake (2026-12-08): duplicate and superseded offers, and the hand-over's one busy retry.
registerOfferDedupeCases()
registerHandoverWakeCases()
