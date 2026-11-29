/**
 * The decision table's oracle for one manual status change, derived from C §3.1 (rules 2, 4-7 and the
 * precedence paragraph) only; never from the implementation.
 */
import { CODE, SESSION_STATE, STATUS, TABLE } from './constants.mjs'

const has = (states, state) => states.includes(state)

/** C §3.1: the statuses a manual change may pick now (never in_progress, never the current one). */
export function expectedAllowed(from, states) {
  if (has(states, SESSION_STATE.running)) return []
  if (from === STATUS.inProgress && has(states, SESSION_STATE.unknown)) return []
  return [...TABLE[from]]
}

/** C §3.1: undefined when from → to is allowed or a no-op, else the refusal code. */
export function expectedCode(from, to, states) {
  if (to === from) return undefined
  if (to === STATUS.inProgress) return from === STATUS.todo ? CODE.startViaAttach : CODE.inProgressViaRunning
  if (has(states, SESSION_STATE.running)) return CODE.stillRunning
  if (from === STATUS.inProgress && has(states, SESSION_STATE.unknown)) return CODE.stateUnknown
  return TABLE[from].includes(to) ? undefined : CODE.notAllowed
}

/** C §3.1 rule 1 / API forcedInProgress. */
export const expectedForced = (from, states) => from !== STATUS.inProgress && has(states, SESSION_STATE.running)

export const sorted = (list) => [...list].sort()
