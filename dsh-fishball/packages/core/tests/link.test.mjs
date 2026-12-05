// fishball-core's link area (F-LINK: REM-UC-02 Fishball side, REM-EP-01, REM-DT-01, the definition of done;
// F-FIX-3 LNK-FIX3-*; R-FIX-CORE F02–F04), registered once on the current DSH, one suite per business area;
// see link/README.md.
import { registerClientImportCases } from './link/client-import.mjs'
import { registerFLinkCases } from './link/cases.mjs'
import { registerRfixLinkCases } from './link/rfix.mjs'

registerFLinkCases()
// F-FIX-3: the link's own MCP client load.
registerClientImportCases()
// R-FIX-CORE (F02, F03, F04) and the optional-tool probe.
registerRfixLinkCases()
