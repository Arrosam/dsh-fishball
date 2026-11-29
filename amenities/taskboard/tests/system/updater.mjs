/**
 * Shared steps of the auto-update rows (C §7): a managed session's return, the owner's model choice, a
 * scripted patch answer, one bound in_progress task, and the updater requests made since a mark. Test
 * data and harness steps only; every oracle stays in the rows (./constants.mjs values).
 */
import { FAKE_CORE, FIXTURE, ROUTE, TARGET, UPDATER } from './constants.mjs'
import { worker } from './cases.mjs'

let sequence = 0
/** One managed session's return (CORE turn-finished), test data. Resolves once every observer has run. */
export const finish = (tb, sessionId, { outcome = FAKE_CORE.outcome.completed, text = FIXTURE.reportText('return'), truncated = false } = {}) =>
  tb.call('coreTurnFinished', { target: TARGET.a, sessionId, outcome, text, truncated, eventId: FIXTURE.eventId(), turnId: FIXTURE.turnId(), sequence: ++sequence })
export const setModel = (tb, updaterModel) => tb.post(ROUTE.settings, { updaterModel })
/** The only accepted answer's shape (C §7): {"patch": rows}. */
export const patch = (rows) => JSON.stringify({ patch: rows })
/** Sets up one bound in_progress task (attached to `s`, or to a new session); answers {id, s}. */
export async function bound(tb, label, s) {
  const id = await tb.addOne(FIXTURE.title(label))
  const sessionId = s ?? await worker(tb)
  await tb.attach(id, sessionId, TARGET.a.targetId)
  return { id, s: sessionId }
}
/** The updater requests made since `from`, once the world is quiet. */
export async function settledCalls(tb, from) { await tb.quiet(); return tb.call('updaterCalls', { from }) }
/** Whether the task's activity names the skip word (C §7: "Every skip is a fixed word in the task's activity"). */
export const activityNames = (task, word) => JSON.stringify(task?.activity ?? []).includes(word)
/** The request's one user message parsed as the JSON C §7 names, or undefined. */
export function requestOf(call) { try { return JSON.parse(call.user) } catch { return undefined } }
export const sortedKeys = (value) => Object.keys(value ?? {}).sort()
export const USER_ONLY = Object.freeze([UPDATER.userRole])
