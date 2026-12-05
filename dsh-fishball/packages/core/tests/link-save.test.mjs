// fishball-core's link-save area (F-LINK-SAVE: REM-UC-04, REM-ST-01, FLS-*; X-11..13; E-FIX-3 EFIX3-LS-*;
// R-FIX-CORE F01/F10/F16; MULTI-1 credentials), registered once on the current DSH, one suite per business
// area; see link-save/USE-CASES.md.
import { registerConnectCases } from './link-save/connect.mjs'
import { registerDiscoveryCases } from './link-save/discovery.mjs'
import { registerImportFaultCases } from './link-save/import-fault.mjs'
import { registerMultiLinkSaveCases } from './link-save/multi.mjs'
import { registerSavedCredentialCases } from './link-save/saved-credential.mjs'

registerSavedCredentialCases()
registerConnectCases()
registerDiscoveryCases()
// E-FIX-3: Connect's own MCP client load logs its failure.
registerImportFaultCases()
// MULTI-1: per-target credentials.
registerMultiLinkSaveCases()
