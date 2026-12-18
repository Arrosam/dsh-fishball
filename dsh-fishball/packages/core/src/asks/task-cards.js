/**
 * The board's card capability (DESIGN §41.2, split tasks C04 and C07): `fishballInstance.taskCards`, an additive
 * apiVersion 2 member through which fishball-taskboard, a separate package, asks whether a task's own card question
 * still waits (C04 `isOpen`) and withdraws a closing task's open question cards while that task still binds its
 * Session, before it unbinds anything (C07 `withdrawTask`). `withdrawTask` is board-only, as `taskSessions` and
 * `boardQueue` are: a card's withdrawal by task is the close's step, never a tool of another plugin, so no other caller
 * can retract a task's questions by naming its id.
 */
import { boardCallerOf } from '../wake-queue/board.js'
import { NOTICES, observeProducers } from '../wake-queue/notices.js'

export const TASK_CARDS = Object.freeze({ member: 'taskCards', withdrawTask: 'taskCards.withdrawTask' })

/**
 * @param {object} ctx - core main's row context (caller tracing).
 * @param {{withdrawTask(taskId: string): Promise<object>}} questions - questions.js createQuestionCards.
 * @returns {Readonly<{withdrawTask(taskId: string): Promise<object>}>} `withdrawTask` authenticates its traced caller
 *   as the board producer (board.js boardCallerOf; anything else is refused `wake-invalid` before any read or write)
 *   and answers questions.js `withdrawTask`: `{ok: true, taskId, cards}` once every open question of the task's
 *   cards is durably withdrawn, else `{ok: false, code}` with nothing unconfirmed withdrawn.
 */
export function createTaskCardsMember(ctx, questions) {
  observeProducers(ctx)
  const member = Object.freeze({
    [NOTICES.tracker]: NOTICES.trackerOptions,
    /** C04: whether question `questionId` of card `cardId` still waits for the owner (questions.js taskQuestionOpen). */
    isOpen(query) { return questions.taskQuestionOpen(query) },
    async withdrawTask(taskId) {
      boardCallerOf(ctx, member, this, TASK_CARDS.withdrawTask)
      return questions.withdrawTask(taskId)
    },
  })
  return member
}
