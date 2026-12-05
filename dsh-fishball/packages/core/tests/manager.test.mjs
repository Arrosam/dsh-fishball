// fishball-core's manager area, registered once on the current DSH (fishball-test-helpers/dsh DSH_VERSION). Each
// suite module is registration-free; this entry registers them in order. See manager/README.md.
import { registerManagerCases } from './manager/cases.mjs'
import { registerPtcCases } from './manager/ptc.mjs'
import { registerQuestionLifecycleCases } from './manager/question-lifecycle.mjs'
import { registerQuestionBatchingCases } from './manager/question-batching.mjs'
import { registerQuestionDeliveryCases } from './manager/question-delivery.mjs'
import { registerQuestionValidationCases } from './manager/question-validation.mjs'
import { registerPendingRequestCases } from './manager/pending-requests.mjs'
import { registerR3ReminderStoreCases } from './manager/r3-reminder-store.mjs'

registerPtcCases()
// Question cards: card lifecycle and withdrawal, batching (R8/R9, merged send), held delivery and restart (R1–R4).
registerQuestionLifecycleCases()
registerQuestionBatchingCases()
registerQuestionDeliveryCases()
registerManagerCases()
// UX-POLISH R1/R2 (2026-11-29) and fix-ask-user-multiselect (2026-12-01): validation and the answer summary.
registerQuestionValidationCases()
// R3 (the user, 2026-11-30): the turn-end reminder of undecided managed-session requests.
registerPendingRequestCases()
// R3-CORE (the lead, 2026-12-05): the reminder store is read with a bound.
registerR3ReminderStoreCases()
