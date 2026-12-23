// TURN-CUT (a managed session's turn cut by a stop, restart or crash of its DSH), on a real DSH; see interrupted-turns-cases.mjs.
// Registered once per DSH version of the run: the current DSH day to day, the release matrix at release.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { registerInterruptedTurnCases } from './interrupted-turns-cases.mjs'

forEachVersion(registerInterruptedTurnCases)
