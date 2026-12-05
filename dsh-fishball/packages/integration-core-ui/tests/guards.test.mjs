// Core's guards beside fishball-ui in booted standalone DSHs with stand-in bundles, registered once on the
// current DSH: one set of worlds (guards/scenarios.mjs) read by the reorder, owner and session areas.
import { registerOwnerCases } from './guards/owner.mjs'
import { registerReorderCases } from './guards/reorder.mjs'
import { guardScenarios } from './guards/scenarios.mjs'
import { registerSessionCases } from './guards/sessions.mjs'

const worlds = guardScenarios()
registerReorderCases(worlds)
registerOwnerCases(worlds)
registerSessionCases(worlds)
