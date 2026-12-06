// fishball-core's history-trim area (docs/design/history-trim/ARCHITECTURE.md §5), registered once on the
// current DSH (fishball-test-helpers/dsh DSH_VERSION). One module per block under history/; a later block
// adds its register call here. See history/README.md.
import { registerContractCases } from './history/contracts.mjs'
import { registerRebindManagerCases } from './history/b5-manager.mjs'
import { registerRebindQuestionCases } from './history/b5-questions.mjs'
import { registerRebindRegistryCases } from './history/b5-registry.mjs'
import { registerRebindReminderCases } from './history/b5-reminders.mjs'

registerContractCases()
registerRebindRegistryCases()
registerRebindReminderCases()
registerRebindQuestionCases()
registerRebindManagerCases()
