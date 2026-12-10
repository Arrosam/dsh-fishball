// C-TOOLS (core MCP tools over the V2 domain, result envelope, no watch tools; v3-tasks.md row C-TOOLS); see cases.mjs.
// ARGS-* (field-names-cases.mjs): invalid-arguments messages name each field (R-ARGS, 2026-11-30).
// WSCREATE-* (workspace-create-cases.mjs): workspace_create over the real session domain (DSH-WORKSPACE-CREATE, 2026-12-10).
// PRESETS-ARG-* (presets-cases.mjs): session_start's preset argument at the tool layer (SESSION-PRESETS, 2026-11-30).
// Registered once per DSH version of the run: the current DSH day to day, the release matrix at release.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { registerCToolsCases } from './cases.mjs'
import { registerConnToolsBoundaryCases } from './conn-tools-cases.mjs'
import { registerDiscoveryToolsCases } from './discovery-cases.mjs'
import { registerFieldNameCases } from './field-names-cases.mjs'
import { registerPresetArgumentCases } from './presets-cases.mjs'
import { registerWorkspaceCreateCases } from './workspace-create-cases.mjs'

forEachVersion((version) => {
  registerCToolsCases(version)
  registerConnToolsBoundaryCases(version)
  registerDiscoveryToolsCases(version)
  registerFieldNameCases(version)
  registerPresetArgumentCases(version)
  registerWorkspaceCreateCases(version)
})
