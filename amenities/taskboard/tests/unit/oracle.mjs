/**
 * The decision table's oracle for one manual status change, from C §3.1 (the user's decisions of 2026-11-30) as Task
 * Board v4 rewrote it (docs/design/taskboard-v4 §1, "Owner's final answers" and "Decisions taken in the build") only.
 */
import assert from 'node:assert/strict'
import { CLOSING, CODE, KIND, OPEN, SESSION_STATE, STATUS, TASK_ID, kindTaskOf, sessionsOf, tableOf } from './constants.mjs'

const has = (states, state) => states.includes(state)
export const sorted = (list) => [...list].sort()
const json = (v) => JSON.stringify(v)

/**
 * C §3.1 precedence: the session lock of an open work task (waiting, then running, then unknown out of in_progress),
 * or undefined. A closed task has no session lock; v4: a watching task's sessions never lock or move its status.
 */
function lockCode(kind, from, states) {
  if (kind === KIND.watching || !OPEN.includes(from)) return undefined
  if (has(states, SESSION_STATE.waiting)) return CODE.waitingForOwner
  if (has(states, SESSION_STATE.running)) return CODE.stillRunning
  if (from === STATUS.inProgress && has(states, SESSION_STATE.unknown)) return CODE.stateUnknown
  return undefined
}
/** The session state a lock code lists in its refusal's `sessions`. */
const LOCKING_STATE = Object.freeze({ [CODE.waitingForOwner]: SESSION_STATE.waiting, [CODE.stillRunning]: SESSION_STATE.running })

/** ST31: the row's closing targets (done / dropped the kind's table lists for `from`). */
const closingOf = (kind, from) => tableOf(kind)[from].filter((s) => CLOSING.includes(s))
/** C §3.1 (updated, ST31): the statuses a manual change may pick now: the table's row; while locked only its closing targets. */
export const expectedAllowed = (from, states, kind = KIND.work) => tableOf(kind)[from].filter((to) => CLOSING.includes(to) || !lockCode(kind, from, states))

/**
 * C §3.1, v4: undefined when from → to is allowed or a no-op, else the refusal code. A closing target the row lists is
 * allowed whatever the sessions do (ST31); in_progress on a work task is refused IN_PROGRESS_VIA_RUNNING_SESSION (rule 2),
 * on a watching task like any other status of the work kind (STATUS_TRANSITION_NOT_ALLOWED); otherwise the lock, then
 * STATUS_TRANSITION_NOT_ALLOWED.
 */
export function expectedCode(from, to, states, kind = KIND.work) {
  if (to === from) return undefined
  if (to === STATUS.inProgress && kind === KIND.work) return CODE.inProgressViaRunning
  if (closingOf(kind, from).includes(to)) return undefined
  return lockCode(kind, from, states) ?? (tableOf(kind)[from].includes(to) ? undefined : CODE.notAllowed)
}

/** C §3.1 rules 0, 1 (v4: work tasks only): running forces an open task that is not in_progress, unless one waits; closed never. */
export const expectedForced = (from, states, kind = KIND.work) => kind === KIND.work && OPEN.includes(from) && from !== STATUS.inProgress && has(states, SESSION_STATE.running) && !has(states, SESSION_STATE.waiting)

/**
 * One decision-table cell: rules.transitionRefusal for a `kind` task at `from`, target `to` and the sessions of
 * `states`, checked against the oracle (code, taskId/from/to, allowed, no in_progress in allowed, a hint, and
 * `sessions` = exactly the locking ones for SESSIONS_WAITING_FOR_OWNER / SESSIONS_STILL_RUNNING).
 */
export function assertTransition(rules, from, to, states, kind = KIND.work) {
  const code = expectedCode(from, to, states, kind)
  const sessions = sessionsOf(states)
  const out = rules.transitionRefusal({ task: kindTaskOf(kind, from), to, sessions })
  if (code === undefined) { assert.equal(out, undefined, 'allowed: ' + json(out)); return }
  assert.equal(out?.ok, false, json(out))
  assert.equal(out.code, code, json(out))
  assert.deepEqual([out.taskId, out.from, out.to], [TASK_ID, from, to])
  assert.deepEqual(sorted(out.allowed), sorted(expectedAllowed(from, states, kind)), 'allowed: ' + json(out.allowed))
  assert.ok(!out.allowed.includes(STATUS.inProgress), 'allowed never lists in_progress')
  assert.equal(typeof out.hint, 'string')
  assert.ok(out.hint.trim().length > 0, 'a recovery hint')
  const locking = LOCKING_STATE[code]
  if (locking === undefined) return
  const pair = (s) => json([s.bindingId, s.sessionId])
  assert.deepEqual(sorted((out.sessions ?? []).map(pair)), sorted(sessions.filter((s) => s.state === locking).map(pair)), 'sessions lists exactly the ' + locking + ' ones: ' + json(out.sessions))
}
