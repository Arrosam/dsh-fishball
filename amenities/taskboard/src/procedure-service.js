/** The procedure library (taskboard_procedure, the owner's route) and a task's steps (taskboard_step, through the one close). */
import { END_REASON } from './constants/closes.js'
import { ACTIVITY } from './constants/presentation.js'
import { PROCEDURE } from './constants/procedures.js'
import { SCHEDULE } from './constants/scheduling.js'
import { STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { invalid, isRecord, refusal, transitionError } from './input.js'
import { newId, openTaskIn, sessionsOut } from './board-context.js'
import { settleProcedure, unitSessions, withActivity, withChange } from './tasks.js'
import { stepCloseNotice } from './close.js'
import { normalizeBlock } from './blocks.js'
import { REVIEW, normalizeReview, reviewOf, workersRefusal } from './reviews.js'
import { projection, resolveProject } from './projects.js'
import { advanced, availableTo, createProcedure, deleteProcedure, isComplete, libraryEntry, procedureArgs, stepArgs, stepped, updateProcedure } from './procedures.js'
import { transitionRefusal } from './rules.js'

export function createProcedureService({ board, closes, sessionsFor, taskOut }) {
  /** One step change with its activity line, filed review and the procedure's hold in one commit; `closing`: the steps whose sessions end. */
  function stepCommit(doc, args, at) {
    const task = openTaskIn(doc, args.taskId, args.expectedVersion)
    // A task awaiting its final review has a complete procedure: the owner decides it first.
    if (reviewOf(task)) throw refusal(CODE.procedureComplete, 'taskId')
    const sessions = sessionsFor(doc)(task.id)
    // A review step's done files its review once that step's own workers are verified idle.
    const stepReview = () => {
      if (args.review === undefined) throw refusal(CODE.reviewRequired, 'review')
      const busy = workersRefusal(sessions.filter((session) => session.stepId === args.stepId))
      if (busy) throw busy
      return normalizeReview(args.review, at, newId, REVIEW.kind.step)
    }
    // A step is blocked by the task's own rule for → blocked: its table, its session locks and its hooks.
    const stepBlock = (unit) => {
      const refused = transitionRefusal({ task: unit, to: STATUS.blocked, sessions: unitSessions(task, unit, sessions) })
      if (refused) throw transitionError(refused)
      return { status: STATUS.blocked, block: normalizeBlock(doc, task, args.block, at, newId) }
    }
    const { procedure, closing, step } = stepped(task.procedure, { ...args, review: stepReview, block: stepBlock }, { at, newId })
    const finishing = isComplete(advanced(procedure)) && !isComplete(task.procedure)
    const taskReview = args.review !== undefined && !step?.review
    if (taskReview && !finishing) invalid('review')
    const index = doc.tasks.indexOf(task)
    let next = withChange(doc, task, { procedure }, at)
    next = settleProcedure(withActivity(next, task.id, ACTIVITY.step, PROCEDURE.activity(args.action, step), at), task.id, at)
    if (taskReview) {
      // The last stage done with the task's review in the same call: awaiting_review, under the status rules.
      const reviewed = next.tasks[index]
      const refused = transitionRefusal({ task: reviewed, to: STATUS.awaitingReview, sessions: sessionsFor(next)(task.id).filter((session) => !closing.includes(session.stepId)) })
      if (refused) throw transitionError(refused)
      next = withChange(next, reviewed, { status: STATUS.awaitingReview, review: normalizeReview(args.review, at, newId) }, at)
    }
    return { doc: next, closing }
  }

  /**
   * Fishball's taskboard_step: ending steps' sessions only go through the close; a review step's done keeps its session.
   * The step judge's (`judged`) also awaits `ready` inside the close queue, before any stop.
   */
  async function step(args, ready) {
    stepArgs(args)
    let closing = []
    const done = await closes.closeApplying({
      taskId: args.taskId, reason: PROCEDURE.reason, endReason: END_REASON.closed, noticePrefix: SCHEDULE.notice.close, ready,
      // The check's apply picks what is stopped; the commit plans again on the same queue (another write: overtaken).
      apply: (doc, at) => {
        const committed = stepCommit(doc, args, at)
        closing = committed.closing
        return committed
      },
      select: (binding) => closing.includes(binding.stepId),
      notice: stepCloseNotice,
    })
    return { ok: true, revision: done.revision, task: taskOut(args.taskId), sessions: sessionsOut(done.results) }
  }

  const libraryWrite = (change) => board.writeEntry(change, (doc, id) => ({
    procedure: libraryEntry(doc, projection(doc), doc.procedures.find((item) => item.id === id)),
  }))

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

  /**
   * The step judge's verdict (updater.js), on the close queue so it serializes with every close and owner action:
   * `ready()` (the setting, the turn, the step still judged) is checked inside it before any side effect. A step change
   * goes through the one close at the version read before (`expectedVersion`: nothing moved since); a handoff
   * (`handoff(doc)`, undefined when the step moved) is bookkeeping and raises no version.
   */
  function judged({ ready, change, handoff }) {
    if (change) return step(change, ready)
    return closes.enqueue(async () => {
      const next = await ready() && handoff(board.read())
      if (!next) throw refusal(CODE.stale)
      await board.change((doc) => {
        const written = handoff(doc)
        if (!written) throw refusal(CODE.stale)
        return { doc: written }
      })
    })
  }

  return Object.freeze({
    step: (args) => step(args), procedure, judged,
    ownerProcedure: (body) => (isRecord(body) && body.action === PROCEDURE.action.list ? invalid('action') : procedure(body)),
  })
}