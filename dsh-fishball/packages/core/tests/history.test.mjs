// fishball-core's history-trim area (docs/design/history-trim/ARCHITECTURE.md §5), registered once on the
// current DSH (fishball-test-helpers/dsh DSH_VERSION). One module per block under history/; a later block
// adds its register call here. See history/README.md.
import { registerContractCases } from './history/contracts.mjs'
import { registerDurableCases } from './history/b4-durable.mjs'
import { registerJournalCases } from './history/b4-journal.mjs'
import { registerArchiveEventCases } from './history/b2-archive-events.mjs'
import { registerStoreCases } from './history/b2-store.mjs'
import { registerCoverageCases } from './history/b1-coverage.mjs'
import { registerProjectionCases } from './history/b1-projection.mjs'
import { registerSuccessorCases } from './history/b3-successor.mjs'
import { registerRebindManagerCases } from './history/b5-manager.mjs'
import { registerRebindQuestionCases } from './history/b5-questions.mjs'
import { registerRebindRegistryCases } from './history/b5-registry.mjs'
import { registerRebindReminderCases } from './history/b5-reminders.mjs'
import { registerPatchCases } from './history/b8-patch.mjs'
import { registerRowCases } from './history/b8-row.mjs'
import { registerVerifyCases } from './history/b7-verify.mjs'
import { registerFenceCases } from './history/b6-fence.mjs'
import { registerRotationCases } from './history/b6-rotation.mjs'
import { registerRecoveryCases } from './history/b6-recovery.mjs'
import { registerT9IntegrationCases } from './history/t9-integration.mjs'
import { registerT9KillCases } from './history/t9-kill.mjs'
import { registerT9FaultCases } from './history/t9-faults.mjs'
import { registerT9ReviewCases } from './history/t9-review.mjs'
import { registerT9FlushCases } from './history/t9-flush.mjs'
import { registerMailGuardCases } from './history/t9-mailguard.mjs'
import { registerArchiveTitleCases } from './history/q6-archive-title.mjs'
import { registerSuccessorStateCases } from './history/q11-successor-state.mjs'
import { registerT10GuardCases } from './history/t10-guards.mjs'
import { registerFuzzCases } from './history/t10-fuzz.mjs'
import { registerOccurrenceCases } from './history/t10-occ.mjs'
import { registerCardCases } from './history/t10-card.mjs'
import { registerKeepCases } from './history/t11-keep.mjs'
import { registerV3FuzzCases } from './history/t11-fuzz.mjs'

registerContractCases()
registerDurableCases()
registerJournalCases()
registerArchiveEventCases()
registerStoreCases()
registerCoverageCases()
registerProjectionCases()
registerSuccessorCases()
registerRebindRegistryCases()
registerRebindReminderCases()
registerRebindQuestionCases()
registerRebindManagerCases()
registerRowCases()
registerPatchCases()
registerVerifyCases()
registerFenceCases()
registerRotationCases()
registerRecoveryCases()
registerT9IntegrationCases()
registerT9KillCases()
registerT9FaultCases()
registerT9ReviewCases()
registerT9FlushCases()
registerMailGuardCases()
registerArchiveTitleCases()
registerSuccessorStateCases()
registerT10GuardCases()
registerFuzzCases()
registerOccurrenceCases()
registerCardCases()
registerKeepCases()
registerV3FuzzCases()
