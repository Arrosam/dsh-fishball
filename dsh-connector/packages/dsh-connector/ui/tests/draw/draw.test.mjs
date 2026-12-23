// U-DRAW (embed-UI draws, the connector holds the state: window, hint, Retry link, marks, Hand over / Take back, fish light, notify prompt, contributed tools); the ICON-SET plain-fish rows; the R-FIX-CUI rows of cui-cases.mjs; the hosted page URL and sidebar row rows of hosted-page-cases.mjs; Open in new window (open-window-cases.mjs); a restart under an open window (restart-cases.mjs, restart-recovery-cases.mjs); see cases.mjs, icon-cases.mjs and USE-CASES.md.
// Registered once per DSH version of the run: the current DSH day to day, the release matrix at release.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { registerFrameReadyCases } from './frame-ready-cases.mjs'
import { registerUDrawCases } from './cases.mjs'
import { registerUDrawPolishCases } from './polish-cases.mjs'
import { registerIconDrawCases } from './icon-cases.mjs'
import { registerCuiDrawCases } from './cui-cases.mjs'
import { registerCheckingCases } from './checking-cases.mjs'
import { registerStreamCases } from './stream-cases.mjs'
import { registerVisibilityCases } from './visibility-cases.mjs'
import { registerWindowDrawCases } from './window-cases.mjs'
import { registerHostedPageCases } from './hosted-page-cases.mjs'
import { registerHostedNameCases } from './hosted-name-cases.mjs'
import { registerOpenWindowCases } from './open-window-cases.mjs'
import { registerRestartCases } from './restart-cases.mjs'
import { registerRestartRecoveryCases } from './restart-recovery-cases.mjs'

forEachVersion((version) => {
  registerStreamCases(version)
  registerCheckingCases(version)
  registerUDrawCases(version)
  registerFrameReadyCases(version)
  registerUDrawPolishCases(version)
  registerIconDrawCases(version)
  registerCuiDrawCases(version)
  registerVisibilityCases(version)
  registerWindowDrawCases(version)
  registerHostedPageCases(version)
  registerHostedNameCases(version)
  registerOpenWindowCases(version)
  registerRestartCases(version)
  registerRestartRecoveryCases(version)
})
