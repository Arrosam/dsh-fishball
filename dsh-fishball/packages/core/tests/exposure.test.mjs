// fishball-core's exposure area (single sidebar URL: the Quick access URL offer and its Test route),
// registered once on the current DSH. See exposure/README.md.
import { registerOfferCases } from './exposure/offers.mjs'
import { registerProbeCases } from './exposure/probe.mjs'

// The Test route and the removed read route on one standalone Fishball DSH.
registerProbeCases()
// The offer to the parent and an added target, hosted children with fake target DSHs.
registerOfferCases()
