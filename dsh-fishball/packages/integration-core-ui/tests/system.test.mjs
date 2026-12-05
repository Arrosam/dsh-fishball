// A booted standalone DSH with fishball-core and fishball-ui (one boot for every area), registered once on
// the current DSH; see system/facts.mjs.
import { registerCompositionCases } from './system/composition.mjs'
import { bothFacts } from './system/facts.mjs'
import { registerModelStripCases } from './system/model-strip.mjs'

const facts = bothFacts()
registerCompositionCases(facts)
registerModelStripCases(facts)
