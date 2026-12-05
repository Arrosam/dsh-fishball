// fishball-core's manager area, registered once on the current DSH (fishball-test-helpers/dsh DSH_VERSION):
// reminders, the manager singleton and setup, the generated identity and Fishball's model in a real DSH
// (manager/cases.mjs), the R-FIX-CORE rows in-process (rfix.mjs, rfix2.mjs) and the Watchdog persona
// (watchdog-persona.mjs). See manager/README.md.
import { registerManagerCases } from './manager/cases.mjs'

import './manager/ptc.mjs'
import './manager/question-cards.mjs'
import { registerQuestionValidationCases } from './manager/question-validation.mjs'
import { registerPendingRequestCases } from './manager/pending-requests.mjs'
import { registerQuestionMultiCases } from './manager/question-multiselect.mjs'
import { registerR3ReminderStoreCases } from './manager/r3-reminder-store.mjs'

registerManagerCases()
registerQuestionValidationCases()
// R3 (the user, 2026-11-30): the turn-end reminder of undecided managed-session requests.
registerPendingRequestCases()
// fix-ask-user-multiselect (the lead, 2026-12-01, R1–R4): multi-choice questions and the refused multiSelect.
registerQuestionMultiCases()
// R3-CORE (the lead, 2026-12-05): the reminder store is read with a bound.
registerR3ReminderStoreCases()
