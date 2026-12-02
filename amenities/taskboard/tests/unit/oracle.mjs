/**
 * The decision table's oracle for one manual status change, derived from C §3.1 (the status table, rules 0-2,
 * 4-6 and the precedence paragraph, as the user decided on 2026-11-30) only; never from the implementation.
 */
import assert from 'node:assert/strict'
import { CLOSING, CODE, HINT, OPEN, SESSION_STATE, STATUS, TABLE, TASK_ID, sessionsOf, taskOf } from './constants.mjs'

const has = (states, state) => states.includes(state)
export const sorted = (list) => [...list].sort()
const json = (v) => JSON.stringify(v)

/**
 * C §3.1 precedence: the session lock of an open task (waiting, then running, then unknown out of
 * in_progress), or undefined. A closed task has no session lock.
 */
function lockCode(from, states) {
  if (!OPEN.includes(from)) return undefined
  if (has(states, SESSION_STATE.waiting)) return CODE.waitingForOwner
  if (has(states, SESSION_STATE.running)) return CODE.stillRunning
  if (from === STATUS.inProgress && has(states, SESSION_STATE.unknown)) return CODE.stateUnknown
  return undefined
}
/** The session state a lock code lists in its refusal's `sessions`. */
const LOCKING_STATE = Object.freeze({ [CODE.waitingForOwner]: SESSION_STATE.waiting, [CODE.stillRunning]: SESSION_STATE.running })

/** ST31: the row's closing targets (done / dropped the table lists for `from`). */
const closingOf = (from) => TABLE[from].filter((s) => CLOSING.includes(s))
/** C §3.1 (updated, ST31): the statuses a manual change may pick now: the table's row; while locked only its closing targets. */
export const expectedAllowed = (from, states) => (lockCode(from, states) ? closingOf(from) : [...TABLE[from]])

/**
 * C §3.1: undefined when from → to is allowed or a no-op, else the refusal code. Updated, ST31: a closing target the
 * row lists is allowed whatever the sessions do (closing stops and detaches them); a closing target the row does not
 * list (todo → done) keeps the usual precedence (the lock, then STATUS_TRANSITION_NOT_ALLOWED).
 */
export function expectedCode(from, to, states) {
  if (to === from && !([STATUS.blocked, STATUS.watching, STATUS.awaitingReview].includes(to) && lockCode(from, states))) return undefined
  if (to === STATUS.inProgress) return from === STATUS.todo ? CODE.startViaAttach : CODE.inProgressViaRunning
  if (closingOf(from).includes(to)) return undefined
  return lockCode(from, states) ?? (TABLE[from].includes(to) ? undefined : CODE.notAllowed)
}

/** C §3.1 rules 0, 1: running forces an open task that is not in_progress, unless one waits; closed never. */
export const expectedForced = (from, states) => OPEN.includes(from) && from !== STATUS.inProgress && from !== STATUS.watching && has(states, SESSION_STATE.running) && !has(states, SESSION_STATE.waiting)

/**
 * One decision-table cell: rules.transitionRefusal for a `from` task, target `to` and the sessions of
 * `states`, checked against the oracle (code, taskId/from/to, allowed, no in_progress in allowed, a hint, and
 * `sessions` = exactly the locking ones for SESSIONS_WAITING_FOR_OWNER / SESSIONS_STILL_RUNNING).
 */
export function assertTransition(rules, from, to, states) {
  const code = expectedCode(from, to, states)
  const sessions = sessionsOf(states)
  const out = rules.transitionRefusal({ task: taskOf(from), to, sessions })
  if (code === undefined) { assert.equal(out, undefined, 'allowed: ' + json(out)); return }
  assert.equal(out?.ok, false, json(out))
  assert.equal(out.code, code, json(out))
  assert.deepEqual([out.taskId, out.from, out.to], [TASK_ID, from, to])
  assert.deepEqual(sorted(out.allowed), sorted(expectedAllowed(from, states)), 'allowed: ' + json(out.allowed))
  assert.ok(!out.allowed.includes(STATUS.inProgress), 'allowed never lists in_progress')
  assert.equal(typeof out.hint, 'string')
  assert.ok(out.hint.trim().length > 0, 'a recovery hint')
  if (code === CODE.startViaAttach) assert.ok(out.hint.startsWith(HINT.startViaAttach), 'the START_VIA_ATTACH hint begins "' + HINT.startViaAttach + '": ' + json(out.hint))
  const locking = LOCKING_STATE[code]
  if (locking === undefined) return
  const pair = (s) => json([s.bindingId, s.sessionId])
  assert.deepEqual(sorted((out.sessions ?? []).map(pair)), sorted(sessions.filter((s) => s.state === locking).map(pair)), 'sessions lists exactly the ' + locking + ' ones: ' + json(out.sessions))
}
