// fishball-core's manager area, registered once on the current DSH (fishball-test-helpers/dsh DSH_VERSION). Each
// suite module is registration-free, one per business area; this entry registers them in order. See manager/README.md.
import { registerManagerCases } from './manager/cases.mjs'
import { registerClearSessionCases } from './manager/clear-session.mjs'
import { registerGeneratedIdCases } from './manager/generated-id.mjs'
import { registerManagerSessionCases } from './manager/manager-session.mjs'
import { registerMcpReadyCases } from './manager/mcp-ready.mjs'
import { registerPendingIdleCases } from './manager/pending-idle.mjs'
import { registerPendingNoticeCases } from './manager/pending-notice.mjs'
import { registerPendingRequestCases } from './manager/pending-requests.mjs'
import { registerPendingScopeCases } from './manager/pending-requests-scope.mjs'
import { registerPersonaCases } from './manager/persona.mjs'
import { registerPtcCases } from './manager/ptc.mjs'
import { registerQuestionBatchingCases } from './manager/question-batching.mjs'
import { registerQuestionComposerCases } from './manager/question-composer.mjs'
import { registerQuestionDeliveryCases } from './manager/question-delivery.mjs'
import { registerQuestionLifecycleCases } from './manager/question-lifecycle.mjs'
import { registerQuestionValidationCases } from './manager/question-validation.mjs'

registerPtcCases()
// Question cards: card lifecycle and withdrawal, batching (R8/R9, merged send), held delivery and restart (R1–R4).
registerQuestionLifecycleCases()
registerQuestionBatchingCases()
registerQuestionDeliveryCases()
// The native-composer change (the owner, 2026-12-11, R7): owner chat messages ([ask:] blocks included) settle nothing, through the real manager.
registerQuestionComposerCases()
// R-FIX-CORE / R-FIX-CORE-2 / R3-CORE in-process rows: the manager session (local reminder engine retired in F01).
registerManagerSessionCases()
// F-WIRE: one booted DSH scenario (singleton, identity, model, retired reminder tool absence), then the persona text.
registerManagerCases()
// R1 (2026-12-09): the generated identity.id helpers (storage and the settings save) at unit level.
registerGeneratedIdCases()
registerPersonaCases()
// UX-POLISH R1/R2 (2026-11-29) and fix-ask-user-multiselect (2026-12-01): validation and the answer summary.
registerQuestionValidationCases()
// R3 (the user, 2026-11-30): the turn-end reminder of undecided managed-session requests.
registerPendingRequestCases()
// The wake prompt optimization (2026-12-08): the reminder's wake notice, D1 arrival and asked-request rules, counters.
registerPendingNoticeCases()
// Wake-unified (2026-12-09) and the wake idle trigger (2026-12-10): the reminder goes as soon as Fishball is idle after its latest turn.
registerPendingIdleCases()
// W04 (2026-12-18): undecided-request reminders go only to the owning task (main / task scopes of the same watcher).
registerPendingScopeCases()
// Clear (owner, 2026-12-10): session.clear() and the service's manager.clearSession().
registerClearSessionCases()
// Prompt-cache stability (3): the first-turn MCP gate (mcpSettled, and the manager's agent/created hook awaiting it).
registerMcpReadyCases()
