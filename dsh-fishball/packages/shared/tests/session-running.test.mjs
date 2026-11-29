// fishball-shared's ./session-running (SR-*: sessionRunning and SESSION_RUNNING, the sidebar spinner's
// running rule for a sessions_list summary), registered once on the current DSH
// (fishball-test-helpers/dsh DSH_VERSION); see session-running/cases.mjs and README.md.
import { registerSessionRunningCases } from './session-running/cases.mjs'
import { registerSessionWaitingCases } from './session-running/waiting-cases.mjs'

registerSessionRunningCases()
registerSessionWaitingCases()
