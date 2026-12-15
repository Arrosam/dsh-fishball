// fishball-core's persona rules, registered once on the current DSH: the bold-text rule (R-B4), with
// DSH's own chat markdown parser cut from the current DSH's web frontend, and the required task start
// rule (PTS-*) in the persona and the fishball-task-dispatch skill. See persona/README.md.
import { registerPersonaBoldCases } from './persona/cases.mjs'
import { registerTaskStartCases } from './persona/task-start-cases.mjs'

registerPersonaBoldCases()
registerTaskStartCases()
