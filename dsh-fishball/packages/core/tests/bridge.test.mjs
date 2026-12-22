// fishball-core's bridge area (the façade over the link, F-FACADE), registered once on the current DSH:
// bridge/cases.mjs, with the R-FIX-CORE attachment rows (rfix.mjs).
import { registerFacadeCases } from './bridge/cases.mjs'

registerFacadeCases()
;(await import('./bridge/required-task-start.mjs')).registerRequiredTaskStartCases()
;(await import('./bridge/project-work.mjs')).registerProjectWorkBridgeCases()
;(await import('./bridge/role-tools.mjs')).registerRoleToolsBridgeCases()
