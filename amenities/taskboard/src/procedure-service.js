/**
 * Procedures as Fishball's tools and the owner's route change them (docs/design/taskboard-procedure):
 * the library (taskboard_procedure, the owner's library writes) and a task's steps (taskboard_step),
 * whose ending steps stop, detach and release their sessions through the one close queue.
 */
import { END_REASON } from './constants/closes.js'
import { ACTIVITY } from './constants/presentation.js'
import { PROCEDURE } from './constants/procedures.js'
import { SCHEDULE } from './constants/scheduling.js'
import { STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { invalid, isRecord, refusal, transitionError } from './input.js'
import { revisedTask } from './revision.js'
import { activeBindings } from './bindings.js'
import { newId, openTaskIn, sessionsOut, taskIn } from './board-context.js'
import { settleProcedure, withActivity, withTasks } from './tasks.js'
import { stepCloseNotice } from './close.js'
import { normalizeReview, workersRefusal } from './reviews.js'
import { projection, resolveProject } from './projects.js'
import { availableTo, createProcedure, deleteProcedure, libraryEntry, procedureArgs, updateProcedure } from './procedure-library.js'
import { isComplete, unstaffed } from './procedure-snapshot.js'
import { stepArgs, stepped } from './procedure-transitions.js'
import { transitionRefusal } from './rules.js'

/**
 * @param deps.board - the Store; deps.closes - the close service; deps.sessionsFor(doc)(taskId);
 *   deps.taskOut(taskId) - the task as the answers show it.
 */
export function createProcedureService({ board, closes, sessionsFor, taskOut }) {
  /**
   * One step change on the task's copy (docs/design/taskboard-procedure §2.2–§2.4) as the writer
   * applies it: the procedure, its activity line, a filed step or task review, and the procedure's
   * hold (rule 0b) in the same commit. `closing`: the steps whose sessions the close ends.
   */
  function stepCommit(doc, args, at) {
    const task = openTaskIn(doc, args.taskId, args.expectedVersion)
    // A task awaiting its final review has a complete procedure: the owner decides it first.
    if (task.status === STATUS.awaitingReview) throw refusal(CODE.procedureComplete, 'taskId')
    const sessions = sessionsFor(doc)(task.id)
    // A review step's done files its review once that step's own workers are verified idle.
    const stepReview = () => {
      if (args.review === undefined) throw refusal(CODE.reviewRequired, 'review')
      const busy = workersRefusal(sessions.filter((session) => session.stepId === args.stepId))
      if (busy) throw busy
      return normalizeReview(args.review, at, newId)
    }
    const { procedure, closing, step } = stepped(task.procedure, { ...args, review: stepReview }, { at, newId })
    const finishing = isComplete(procedure) && !isComplete(task.procedure)
    const taskReview = args.review !== undefined && !step?.review
    if (taskReview && !finishing) invalid('review')
    const index = doc.tasks.indexOf(task)
    let next = withTasks(doc, doc.tasks.with(index, revisedTask(task, { procedure }, at)), { at })
    next = settleProcedure(withActivity(next, task.id, ACTIVITY.step, PROCEDURE.activity(args.action, step), at), task.id, at)
    if (taskReview) {
      // The last stage done with the task's review in the same call: awaiting_review, under the status rules.
      const reviewed = next.tasks[index]
      const refused = transitionRefusal({ task: reviewed, to: STATUS.awaitingReview, sessions: sessionsFor(next)(task.id).filter((session) => !closing.includes(session.stepId)) })
      if (refused) throw transitionError(refused)
      next = withTasks(next, next.tasks.with(index, revisedTask(reviewed, { status: STATUS.awaitingReview, review: normalizeReview(args.review, at, newId) }, at)), { at })
    }
    return { doc: next, closing }
  }

  /**
   * Fishball's taskboard_step. Ending steps (done, skip, redo) stop, detach and release only their
   * sessions through the one close sequence (a step selector); a review step's done keeps its
   * session; revise ends none. Checked before any stop and applied again in the commit.
   */
  async function step(args) {
    stepArgs(args)
    let closing = []
    const done = await closes.closeApplying({
      taskId: args.taskId, reason: PROCEDURE.reason, endReason: END_REASON.closed, noticePrefix: SCHEDULE.notice.close,
      // The check's plan picks what is stopped (closePlan runs before the commit's own apply); the commit
      // plans again on the same writer-ordered close queue, so both see the same steps unless another
      // write moved the task (then it is overtaken).
      apply: (doc, at) => {
        const committed = stepCommit(doc, args, at)
        closing = committed.closing
        return committed
      },
      select: (binding) => closing.includes(binding.stepId),
      notice: stepCloseNotice,
    })
    const doc = board.read()
    const task = taskIn(doc, args.taskId)
    return {
      ok: true, revision: done.revision, task: taskOut(task.id), sessions: sessionsOut(done.results),
      unstaffed: task.procedure ? unstaffed(task.procedure, activeBindings(doc, task.id)) : [],
    }
  }

  const libraryWrite = (change) => board.writeEntry(change, (doc, id) => ({
    procedure: libraryEntry(doc, projection(doc), doc.procedures.find((item) => item.id === id)),
  }))

  /** taskboard_procedure: list (a Project's available ones, or all), create, update, delete. */
  function procedure(args) {
    procedureArgs(args)
    switch (args.action) {
      case PROCEDURE.action.list: {
        const doc = board.read()
        const projects = projection(doc)
        const items = args.project === undefined ? doc.procedures : availableTo(doc, resolveProject(doc, args.project, 'project', projects).id)
        return { ok: true, revision: doc.revision, procedures: items.map((item) => libraryEntry(doc, projects, item)) }
      }
      case PROCEDURE.action.create: return libraryWrite((doc, at) => createProcedure(doc, args, at, newId))
      case PROCEDURE.action.update: return libraryWrite((doc, at) => updateProcedure(doc, args, at))
      default: return board.write((doc) => deleteProcedure(doc, args))
    }
  }

  return Object.freeze({
    step, procedure,
    /** The owner's library writes: the tool's create, update and delete (the board already lists them). */
    ownerProcedure: (body) => (isRecord(body) && body.action === PROCEDURE.action.list ? invalid('action') : procedure(body)),
  })
}
