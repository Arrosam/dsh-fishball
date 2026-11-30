// fishball-core's asks area (Fishball's own question cards, the two card routes and the Waiting-for-you
// notices), registered once on the current DSH: asks/cases.mjs with asks/notices.mjs. The target permission
// card store and its rows (MULTI-ASK, RFIX-F12, NODIRECT, ASK-*) were removed with it (NO-DIRECT-TO-USER part 2).
import { registerAskCases } from './asks/cases.mjs'

registerAskCases()
