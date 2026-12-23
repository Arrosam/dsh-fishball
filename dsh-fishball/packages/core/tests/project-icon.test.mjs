// fishball-core's main identity (project self-drawn icon): fishballInstance.mainIcon, the status snapshot's
// mainIcon and embed-UI's identity.set offer; registered once on the current DSH. See project-icon/README.md.
import { registerMainIconCases } from './project-icon/main-icon.mjs'
import { registerBoardWordCases } from './project-icon/board-word.mjs'
import { registerOfferCases } from './project-icon/offer.mjs'

registerMainIconCases()
registerOfferCases()
registerBoardWordCases()
