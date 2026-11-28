// fishball-taskboard across restarts of one DSH home: the /goal takeover and the native-goal import,
// the legacy-board migration, persistence, and manual mode when the goal gate is unmet; see
// taskboard/lifecycle-cases.mjs and taskboard/USE-CASES.md.
import { registerLifecycleCases } from './taskboard/lifecycle-cases.mjs'

registerLifecycleCases()
