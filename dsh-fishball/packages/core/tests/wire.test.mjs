// fishball-core's wire area, registered once on the current DSH (fishball-test-helpers/dsh DSH_VERSION).
// One suite module per business area (see wire/README.md); world.mjs and constants.mjs register no case.
import { registerWireCases } from './wire/cases.mjs'
import { registerMultiCases } from './wire/multi.mjs'
import { registerLifecycleCases } from './wire/lifecycle.mjs'
import { registerRetirementCases } from './wire/retirement.mjs'
import { registerRunningSessionsCases } from './wire/running-sessions.mjs'
import { registerRunningSessionsWatchCases } from './wire/running-sessions-watch.mjs'
import { registerRunningSessionsSubagentsCases } from './wire/running-sessions-subagents.mjs'
import { registerRunningSessionsWaitingCases } from './wire/running-sessions-waiting.mjs'
import { registerBrandConfigCases } from './wire/brand-config.mjs'
import { registerAppearanceConfigCases } from './wire/appearance-config.mjs'
import { registerWakeSystemCases } from './wire/batch.mjs'
import { registerGuardAdmissionCases } from './wire/guard-admission.mjs'
import { registerPermissionHandoffCases } from './wire/permission-handoff.mjs'
import { registerGuardOverrideCases } from './wire/guard-override-silence.mjs'

// MULTI-1: targets, hosted lifecycle, retirement at the link boundary.
registerMultiCases()
registerLifecycleCases()
registerRetirementCases()
// Running managed sessions of a target (SESSIONS*).
registerRunningSessionsCases()
registerRunningSessionsWatchCases()
registerRunningSessionsSubagentsCases()
registerRunningSessionsWaitingCases()
// The persisted brand config and wake batching seen from the manager.
registerBrandConfigCases()
registerAppearanceConfigCases()
registerWakeSystemCases()
// Manager guards and NO-DIRECT-TO-USER.
registerGuardAdmissionCases()
registerPermissionHandoffCases()
registerGuardOverrideCases()
// Core's package surface and core alone in a real DSH (WIRE-*).
registerWireCases()
