/**
 * Shared steps of the rows where an attached session waits on the owner (waiting.test.mjs, owner-waiting.test.mjs;
 * the user's decisions of 2026-11-30, W1–W9; C §2 Session state, §3.1 rule 0): a task at a given status with one
 * idle attached session, the session asking the owner (sessions_list pendingInteraction true) and the wait's end.
 * Test data and harness steps only; every expected value comes from ./constants.mjs (the requirements).
 */
import assert from 'node:assert/strict'
import { BLOCKED_REASON, FIXTURE, SESSION_STATE, STATUS, TARGET, TOOL } from './constants.mjs'
import { statusChange, sessionOf, setWorker, worker } from './cases.mjs'
import { backToTodo } from './owner.mjs'
import { json } from './world.mjs'

/** Whether the task's active session `sessionId` reads `state`. */
export const stateIs = (sessionId, state) => (t) => sessionOf(t, sessionId)?.state === state
/** C §3.1 rule 0: blocked by a waiting session. */
export const blockedByWait = (t) => t.status === STATUS.blocked && t.blockedReason === BLOCKED_REASON.waitingForOwner

/** The session asks the owner (a question, plan review or permission): pendingInteraction true, its turn not running. */
export const ask = (tb, s, extra = {}) => setWorker(tb, s, { running: false, pendingInteraction: true, ...extra })
/** The wait ends: pendingInteraction false with the given running flag. */
export const answered = (tb, s, running = false) => setWorker(tb, s, { running, pendingInteraction: false })

/**
 * A task at `status` with one idle session on target a, attached for the open statuses but todo (attach, then by hand
 * from in_progress). Updated, ST31: todo comes from done and the owner's Reopen, and closed tasks never keep a binding,
 * so for todo, done and dropped the session `s` is listed but no longer attached (its close released it).
 * Answers {id, s, bindingId}.
 */
export async function taskAt(tb, status, label = status) {
  const id = await tb.addOne(FIXTURE.title('wait ' + label))
  const s = await worker(tb, { pendingInteraction: false })
  const { bindingId } = await tb.attach(id, s, TARGET.a.targetId)
  if (status === STATUS.todo) await backToTodo(tb, id)
  // Blocked by hand from in_progress (no manual todo → blocked since the 2026-11-30 table, later revision).
  if ([STATUS.blocked, STATUS.awaitingReview, STATUS.done, STATUS.dropped].includes(status)) await tb.ok(TOOL.update, statusChange(id, status))
  const t = await tb.task(id)
  assert.equal(t.status, status, 'precondition: the task is ' + status + ': ' + json(t))
  return { id, s, bindingId }
}
/**
 * ST31: the only way a todo task gets a session is the attach, which starts it (rule 3): a todo task with a new
 * session listed with `summary` (fishball-test-helpers worker options), attached. Answers {id, s, bindingId, attached}.
 */
export async function todoWith(tb, summary, label) {
  const id = await tb.addOne(FIXTURE.title('todo ' + label))
  const s = await worker(tb, summary)
  const attached = await tb.attach(id, s, TARGET.a.targetId)
  return { id, s, bindingId: attached.bindingId, attached }
}
/**
 * A task that started at open `status`, now blocked (waiting_for_owner) by its one attached session `s` that waits.
 * Updated, ST31: a todo task holds no binding (a reopened task has none, an attach starts the task), so "from todo" is
 * an attach of an already-waiting session to a todo task (rule 3 then rule 0). Answers {id, s, bindingId, before}
 * with the task as it was before the wait (todo: right after taskboard_add). `summary`: the wait's other listed fields.
 */
export async function waitingFrom(tb, status, label = status, summary = {}) {
  if (status === STATUS.todo) {
    const id = await tb.addOne(FIXTURE.title('wait ' + label))
    const before = await tb.task(id)
    const s = await worker(tb, { pendingInteraction: true })
    const { bindingId } = await tb.attach(id, s, TARGET.a.targetId)
    await whenBlocked(tb, id, s)
    return { id, s, bindingId, before }
  }
  const t = await taskAt(tb, status, label)
  const before = await tb.task(t.id)
  await ask(tb, t.s, summary)
  await whenBlocked(tb, t.id, t.s)
  return { ...t, before }
}
/** Waits until the task is blocked by the wait and its session `s` reads waiting; answers the task. */
export const whenBlocked = (tb, id, s, why = 'W1: the wait forces blocked (waiting_for_owner)') => tb.taskWhen(id, (t) => blockedByWait(t) && stateIs(s, SESSION_STATE.waiting)(t), why)
