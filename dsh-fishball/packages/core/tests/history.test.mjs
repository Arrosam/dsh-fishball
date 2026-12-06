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

registerContractCases()
registerDurableCases()
registerJournalCases()
registerArchiveEventCases()
registerStoreCases()
registerCoverageCases()
registerProjectionCases()
