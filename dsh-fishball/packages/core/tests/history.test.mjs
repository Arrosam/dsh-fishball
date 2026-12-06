// fishball-core's history-trim area (docs/design/history-trim/ARCHITECTURE.md §5), registered once on the
// current DSH (fishball-test-helpers/dsh DSH_VERSION). One module per block under history/; a later block
// adds its register call here. See history/README.md.
import { registerPatchCases } from './history/b8-patch.mjs'
import { registerRowCases } from './history/b8-row.mjs'
import { registerContractCases } from './history/contracts.mjs'

registerContractCases()
registerRowCases()
registerPatchCases()
