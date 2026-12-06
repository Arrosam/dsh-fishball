// fishball-core's exposure area (settings redesign: the hosted Fishball's Exposed URL),
// registered once on the current DSH. See exposure/README.md.
import { registerRuleCases } from './exposure/rules.mjs'
import { registerDeliveryCases } from './exposure/delivery.mjs'
import { registerProbeCases } from './exposure/probe.mjs'
import { registerCleanupCases } from './exposure/cleanup.mjs'

// A: the settings and the URL rule (pure, Config).
registerRuleCases()
// C (and B's no-parent row): the Test route on one standalone Fishball DSH.
registerProbeCases()
// B: the delivery to the parent, hosted children with fake target DSHs.
registerDeliveryCases()
// The one-time removal of a stored exposure.port through DSH's config editor.
registerCleanupCases()
