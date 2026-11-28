/**
 * Verifiable progress and the stall counter (goal-continuation.md §三次无进展怎么数).
 * One accepted judgment (a human turn, a board-woken turn or the final stop) is one count. It
 * resets only when all of these hold:
 * - the task was already actionable (todo / in progress) at the turn's start, read from the
 *   board as it was committed when that turn began;
 * - this turn itself committed the change (a board tool in this turn or this judgment's patch;
 *   the user's own edits never count);
 * - the committed value is a net forward move past the task's high-water mark: the highest status
 *   rank and progress the task ever had on the board, credited or not (so a drop and a re-climb,
 *   or a late record of an earlier move, is no new progress). Blocked, closed, a pending review, a
 *   new or split task, a title or note change are not forward moves;
 * - the host recorded an independent action in the same turn: a successful call of a tool that is
 *   not the board's own (the board's write receipt only proves "the board changed"). A receipt
 *   already credited once is never credited again.
 * Pure.
 */
import { isActionable } from './board.js'
import { STATUS_RANK } from './judge-constants.js'

/** A task's status rank and progress; a status outside the ranks (blocked, closed) is not forward. */
const markOf = (task) => ({ rank: STATUS_RANK[task.status] ?? Number.NEGATIVE_INFINITY, progress: task.progress })
const higher = (a, b) => ({ rank: Math.max(a.rank, b.rank), progress: Math.max(a.progress, b.progress) })

/** Raise every task's high-water mark to what a committed board shows (called on every commit). */
export function raiseHighWater(highWater, board) {
  let next = highWater
  for (const task of board.tasks) {
    const mark = markOf(task)
    const old = highWater[task.id]
    if (old !== undefined && mark.rank <= old.rank && mark.progress <= old.progress) continue
    next = next === highWater ? { ...highWater } : next
    next[task.id] = old === undefined ? mark : higher(old, mark)
  }
  return next
}

/**
 * @param input.startBoard - the board committed when the turn began.
 * @param input.touched - task ids this turn's own tools or patch changed.
 * @param input.board - the board after the judgment's commit.
 * @param input.reviewing - task ids with a pending review after the commit.
 * @param input.highWater - `{taskId: {rank, progress}}` as of the turn's start.
 * @param input.receipts - this turn's independent receipt ids (successful non-board tool calls).
 * @param input.credited - receipt ids already credited.
 * @returns {{progressed: boolean, credited}}
 */
export function assessProgress({ startBoard, touched, board, reviewing, highWater, receipts, credited }) {
  const fresh = receipts.filter((id) => !credited.includes(id))
  const before = new Map(startBoard.tasks.map((task) => [task.id, task]))
  const moved = board.tasks.some((task) => {
    const start = before.get(task.id)
    if (!start || !isActionable(start) || !touched.has(task.id) || reviewing.has(task.id) || !isActionable(task)) return false
    const mark = highWater[task.id] ?? markOf(start)
    const now = markOf(task)
    return now.rank > mark.rank || now.progress > mark.progress
  })
  const progressed = moved && fresh.length > 0
  return { progressed, credited: progressed ? [...credited, ...fresh] : credited }
}
