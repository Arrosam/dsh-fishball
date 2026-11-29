/**
 * Shared steps of the rows where an attached session waits on the owner (waiting.test.mjs, owner-waiting.test.mjs;
 * the user's decisions of 2026-11-30, W1–W9; C §2 Session state, §3.1 rule 0): a task at a given status with one
 * idle attached session, the session asking the owner (sessions_list pendingInteraction true) and the wait's end.
 * Test data and harness steps only; every expected value comes from ./constants.mjs (the requirements).
 */
import assert from 'node:assert/strict'
import { BLOCKED_REASON, FIXTURE, SESSION_STATE, STATUS, TARGET, TOOL } from './constants.mjs'
import { sessionOf, setWorker, worker } from './cases.mjs'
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

/** A task at `status` with one idle attached session on target a (todo: attach, done, the owner's Reopen; others: attach, then by hand from in_progress); answers {id, s, bindingId}. */
export async function taskAt(tb, status, label = status) {
  const id = await tb.addOne(FIXTURE.title('wait ' + label))
  const s = await worker(tb, { pendingInteraction: false })
  const { bindingId } = await tb.attach(id, s, TARGET.a.targetId)
  // 2026-11-30 table: todo is reached again only by the owner's Reopen, which keeps the binding.
  if (status === STATUS.todo) await backToTodo(tb, id)
  // Blocked by hand from in_progress (no manual todo → blocked since the 2026-11-30 table, later revision).
  if ([STATUS.blocked, STATUS.awaitingReview, STATUS.done, STATUS.dropped].includes(status)) await tb.ok(TOOL.update, { id, status })
  const t = await tb.task(id)
  assert.equal(t.status, status, 'precondition: the task is ' + status + ': ' + json(t))
  return { id, s, bindingId }
}
/** Waits until the task is blocked by the wait and its session `s` reads waiting; answers the task. */
export const whenBlocked = (tb, id, s, why = 'W1: the wait forces blocked (waiting_for_owner)') => tb.taskWhen(id, (t) => blockedByWait(t) && stateIs(s, SESSION_STATE.waiting)(t), why)
