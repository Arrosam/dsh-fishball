// fishball-core's history-trim area (docs/design/history-trim/ARCHITECTURE.md §5), registered once on the
// current DSH (fishball-test-helpers/dsh DSH_VERSION). One module per block under history/; a later block
// adds its register call here. See history/README.md.
import { registerContractCases } from './history/contracts.mjs'
import { registerCoverageCases } from './history/b1-coverage.mjs'
import { registerProjectionCases } from './history/b1-projection.mjs'

registerContractCases()
registerCoverageCases()
registerProjectionCases()
