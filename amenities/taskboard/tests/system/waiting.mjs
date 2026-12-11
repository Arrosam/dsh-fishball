/**
 * Shared steps of the rows where an attached session waits on the owner (W1–W9, the user's decisions of 2026-11-30; C §2,
 * §3.1 rule 0): a task at a status with one idle attached session, the session asking the owner and the wait's end; and
 * the owner's review cards in the waiting panel (REVIEW_CARD, the owner's decision of 2026-12-11).
 */
import assert from 'node:assert/strict'
import { BLOCKED_REASON, FIXTURE, REVIEW_CARD, SESSION_STATE, STATUS, TARGET, TOOL } from './constants.mjs'
import { statusChange, sessionOf, setWorker, worker } from './cases.mjs'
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
 * A work task at `status` with one idle session on target a: created in_progress, attached, then moved by hand.
 * ST31: closed tasks never keep a binding, so for done and dropped the session `s` is listed but no longer attached
 * (its close released it). Answers {id, s, bindingId}.
 */
export async function taskAt(tb, status, label = status) {
  const id = await tb.addOne(FIXTURE.title('wait ' + label))
  const s = await worker(tb, { pendingInteraction: false })
  const { bindingId } = await tb.attach(id, s, TARGET.a.targetId)
  // Moved by hand from in_progress (C §3.1 table, v4).
  if ([STATUS.blocked, STATUS.awaitingReview, STATUS.done, STATUS.dropped].includes(status)) await tb.ok(TOOL.update, statusChange(id, status))
  const t = await tb.task(id)
  assert.equal(t.status, status, 'precondition: the task is ' + status + ': ' + json(t))
  return { id, s, bindingId }
}
/**
 * A work task that started at open `status`, now blocked (waiting_for_owner) by its one attached session `s` that
 * waits. Answers {id, s, bindingId, before} with the task as it was before the wait. `summary`: the wait's other listed
 * fields.
 */
export async function waitingFrom(tb, status, label = status, summary = {}) {
  const t = await taskAt(tb, status, label)
  const before = await tb.task(t.id)
  await ask(tb, t.s, summary)
  await whenBlocked(tb, t.id, t.s)
  return { ...t, before }
}
/** Waits until the task is blocked by the wait and its session `s` reads waiting; answers the task. */
export const whenBlocked = (tb, id, s, why = 'W1: the wait forces blocked (waiting_for_owner)') => tb.taskWhen(id, (t) => blockedByWait(t) && stateIs(s, SESSION_STATE.waiting)(t), why)

// ---------------------------------------------------------------- the owner's review cards (REVIEW_CARD, 2026-12-11)
/** The review question cards the Task Board offers the waiting panel now. */
export const reviewCards = (tb) => tb.call('coreWaitingQuestions', { source: REVIEW_CARD.source })
/** The review card of task `taskId` (its header is the task's title; test titles are unique), or undefined. */
export async function reviewCard(tb, taskId) {
  const { title } = await tb.task(taskId)
  return (await reviewCards(tb)).find((c) => c.question?.header === title)
}
/** Core's admitted reply to review card `cardId` (questionId defaults to it); rejects when the provider throws. */
export const answerReview = (tb, cardId, { questionId = cardId, selected = [], custom } = {}) =>
  tb.call('coreWaitingAnswer', { source: REVIEW_CARD.source, cardId, questionId, selected, ...(custom === undefined ? {} : { custom }) })
/** D2: the same reply, answering how the provider ended: { taken: true } or { taken: false, reason, code, message }. */
export const answerOutcome = (tb, cardId, { questionId = cardId, selected = [], custom } = {}) =>
  tb.call('coreWaitingAnswerOutcome', { source: REVIEW_CARD.source, cardId, questionId, selected, ...(custom === undefined ? {} : { custom }) })
/** The detail's lines, trimmed. */
const detailLines = (card) => String(card?.question?.detail ?? '').split('\n').map((l) => l.trim())
/** Whether the card's detail has the Sessions section. */
export const hasSessions = (card) => detailLines(card).includes(REVIEW_CARD.heading.sessions)
/** The roster lines of a review card's detail (the bullets after its Sessions heading; [] when it is omitted). */
export function cardSessions(card) {
  const lines = detailLines(card)
  const at = lines.indexOf(REVIEW_CARD.heading.sessions)
  return at < 0 ? [] : lines.slice(at + 1).filter((l) => l.startsWith(REVIEW_CARD.bullet))
}
/**
 * The card's Sessions section: present exactly when `lines` (REVIEW_CARD.sessionLine values) is non-empty, listing those
 * lines (order aside: the requirement names the roster, not its order).
 */
export function assertRoster(card, lines, why = 'the roster') {
  assert.deepEqual([hasSessions(card), [...cardSessions(card)].sort()], [lines.length > 0, [...lines].sort()], why + ': ' + json(card?.question?.detail))
}
