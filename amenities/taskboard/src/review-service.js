/**
 * The owner's task decisions (the user, 2026-11-30; docs/design/taskboard-v3 "Send back"): Drop, Approve
 * (of a task or a step review), Send back and Reopen. Drop and Approve run through the one close queue
 * (close-service.js); a decision is verified against freshly refreshed workers (Inventory `refresh`).
 */
import { ACTIVITY, TEXT } from './constants/presentation.js'
import { SCHEDULE } from './constants/scheduling.js'
import { SESSION_STATE, STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { invalid, refusalValue, taskText, transitionError } from './input.js'
import { revisedTask } from './revision.js'
import { activeBindings } from './bindings.js'
import { newId, sessionsOut, taskIn } from './board-context.js'
import { withActivity, withStatus } from './tasks.js'
import { OWNER_CLOSE, instructionOf, ownedTask, ownerArgs, reopenCommit } from './owner.js'
import { REVIEW, decisionRefusal } from './reviews.js'
import { stepReviewOf } from './procedure-snapshot.js'
import { sentBackStep } from './procedure-transitions.js'

const reviewIdOf = (args) => {
  if (typeof args.reviewId !== 'string' || !args.reviewId) invalid('reviewId')
  return args.reviewId
}

/**
 * @param deps.board - the Store; deps.inventory - `refresh(targetId, endpointEpoch)` (sessions.js);
 *   deps.closes - the close service; deps.sessionsFor(doc)(taskId) - observed sessions; deps.stateOf;
 *   deps.taskOut(taskId) - the task as the answers show it.
 */
export function createReviewService({ board, inventory, closes, sessionsFor, stateOf, taskOut }) {
  /**
   * Refresh the currently attached workers of the decided task, then check the decision against
   * the live set: a set that changed meanwhile is refreshed again, never compared with an earlier
   * one; an ended binding is history, and a failed refresh matters only for a binding that is still
   * live (its session is then unknown).
   */
  async function verifyDecision(args) {
    const refreshed = new Map()
    const epochsOf = (doc) => new Map(activeBindings(doc, args.taskId).map((binding) => [TEXT.epochKey(binding.targetId, binding.endpointEpoch), binding]))
    for (let epochs = epochsOf(board.read()); [...epochs.keys()].some((key) => !refreshed.has(key)); epochs = epochsOf(board.read())) {
      await Promise.all([...epochs].filter(([key]) => !refreshed.has(key)).map(async ([key, { targetId, endpointEpoch }]) => {
        refreshed.set(key, await inventory.refresh(targetId, endpointEpoch))
      }))
    }
    const doc = board.read()
    const task = taskIn(doc, args.taskId)
    const current = sessionsFor(doc)(task.id).map((session) => refreshed.get(TEXT.epochKey(session.targetId, session.endpointEpoch)) ? session : { ...session, state: SESSION_STATE.unknown })
    const refused = decisionRefusal(task, args.reviewId, current)
    if (refused) throw refused
  }

  /** Reserve the decision and its stable coordinator message in the same commit as the status (`wake`: a flag, or a rule on the decided task). */
  function recordDecision(doc, { taskId, reviewId }, { action, detail, feedback, closed, instruction, wake = true }, at) {
    const task = taskIn(doc, taskId)
    const next = withActivity(doc, taskId, ACTIVITY.review, feedback === undefined ? action : action + ': ' + feedback, at)
    const notice = {
      noticeId: SCHEDULE.notice.owner + reviewId, taskIds: [taskId],
      text: REVIEW.notice(task, action, detail, feedback), wake: typeof wake === 'function' ? wake(task) : wake, owner: true, ...(closed ? { closed: true } : {}), ...(instruction ? { instruction: true } : {}),
    }
    return { ...next, outbox: [...next.outbox, notice] }
  }

  /**
   * The owner's Drop and Approve (owner.js OWNER_CLOSE): the shared close to dropped or done (or of a
   * step's sessions), with the owner's activity line and one notice to Fishball. An Approve decides a
   * review (`decision`): it is checked like Send back, plus the task version. The answer names what
   * was done to each session.
   */
  async function ownerClose(close, args, decision) {
    let refused
    const done = await closes.closeTask({
      taskId: args.taskId, reason: close.reason, endReason: close.endReason, noticePrefix: SCHEDULE.notice.owner,
      ownerApproval: close.ownerApproval, select: close.selector(board.read(), args),
      check: async (doc) => {
        if (!decision) return close.check(doc, args)
        await verifyDecision(args)
        // The board may have changed during the refresh: check the version against the current one.
        return close.check(board.read(), args)
      },
      change: (doc, at) => {
        // The stops may take time. Recheck this task in the writer, not the board revision.
        const task = taskIn(doc, args.taskId)
        refused = decision && decisionRefusal(task, args.reviewId, [])
        if (refused) return undefined
        try {
          const next = close.change(doc, task, args, at)
          return next && { doc: decision ? recordDecision(next, args, decision, at) : next }
        } catch (error) {
          if (error.code !== CODE.stale) throw error
          // Keep cleanup for sessions already stopped, without changing the task's status.
          refused = error
          return undefined
        }
      },
      record: (doc, outcome) => close.record(doc, args.taskId, outcome),
      notice: (closed) => close.notice(closed),
    })
    const sessions = sessionsOut(done.results)
    const task = taskOut(args.taskId)
    // The task changed while its sessions were stopped: what was done to them is recorded and told,
    // and the owner hears why the task kept its own status.
    if (done.overtaken) {
      if (!refused) throw close.refusal(task, sessions)
      throw sessions.length ? transitionError({ ...refusalValue(refused), sessions }) : refused
    }
    return { ok: true, revision: done.revision, task, sessions }
  }

  /** A step review's step (the owner, Q8: the same decisions route to it by its review ID), or undefined. */
  const reviewedStep = (args) => stepReviewOf(board.read().tasks.find((task) => task.id === args.taskId), args.reviewId)

  function approve(body) {
    const args = ownerArgs(body)
    reviewIdOf(args)
    const feedback = args.feedback === undefined ? undefined : taskText(args.feedback, REVIEW.feedback, 'feedback')
    const step = reviewedStep(args)
    // Not a task close: Fishball hears it once, as information; the gate or completion wakes it. A
    // todo task (its review was filed while todo, after a Send back) has neither, so the notice wakes.
    if (step) return ownerClose(OWNER_CLOSE.approveStep, args, { action: REVIEW.step.approved, detail: REVIEW.step.approvedDetail(step), feedback, wake: (task) => task.status === STATUS.todo })
    return ownerClose(OWNER_CLOSE.approve, args, { action: REVIEW.approved, detail: REVIEW.approvedDetail, feedback, closed: true })
  }

  /**
   * Send back: the filed review ID is the decision token (no task version). Accepted with no worker
   * or only idle ones: Todo, the review closed, the feedback recorded and one owner instruction
   * reserved under the review ID, in one commit; idle workers stay attached and none is started.
   */
  async function sendBack(body) {
    const args = ownerArgs(body, false)
    reviewIdOf(args)
    const feedback = taskText(args.feedback, REVIEW.feedback, 'feedback')
    await verifyDecision(args)
    const result = await board.write((doc, at) => {
      const task = taskIn(doc, args.taskId)
      const refused = decisionRefusal(task, args.reviewId, sessionsFor(doc)(task.id))
      if (refused) throw refused
      // A step review sent back reopens that step; the task returns to todo as a task Send back does.
      const step = stepReviewOf(task, args.reviewId)
      const reopened = step ? revisedTask(task, { procedure: sentBackStep(task.procedure, step.id) }, at) : task
      const next = withStatus({ ...doc, tasks: doc.tasks.with(doc.tasks.indexOf(task), reopened) }, reopened, STATUS.todo, at)
      const decision = step
        ? { action: REVIEW.step.sentBack, detail: REVIEW.step.sentBackDetail(step) }
        : { action: REVIEW.sentBack, detail: REVIEW.sentBackDetail }
      return { doc: recordDecision(next, args, { ...decision, feedback, instruction: true }, at) }
    })
    return { ...result, task: taskOut(args.taskId) }
  }

  /** The owner's Reopen of a done or dropped task, with its required one-line instruction for Fishball. */
  async function reopen(body) {
    const args = ownerArgs(body)
    const instruction = instructionOf(args.instruction)
    const done = await board.write((doc, at) => ({
      doc: reopenCommit(doc, { task: ownedTask(doc, args), instruction, at, noticeId: newId(SCHEDULE.notice.wake), stateOf }),
    }))
    return { ...done, task: taskOut(args.taskId) }
  }

  return Object.freeze({ drop: (body) => ownerClose(OWNER_CLOSE.drop, ownerArgs(body)), approve, sendBack, reopen })
}
