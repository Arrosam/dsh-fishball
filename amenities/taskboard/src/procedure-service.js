/** The procedure library (taskboard_procedure, the owner's route) and a task's steps (taskboard_step, through the one close). */
import { END_REASON } from './constants/closes.js'
import { ACTIVITY } from './constants/presentation.js'
import { PROCEDURE } from './constants/procedures.js'
import { SCHEDULE } from './constants/scheduling.js'
import { STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { invalid, isRecord, refusal, transitionError } from './input.js'
import { newId, openTaskIn, sessionsOut } from './board-context.js'
import { hostChange, settleProcedure, unitSessions, withActivity, withChange } from './tasks.js'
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
    // A step whose session is observed waiting is judged as blocked (waiting_for_owner), the status the host
    // forces, even before the scheduler stores it (asynchronously, only when an evaluation runs): the re-block
    // is accepted and keeps waiting_for_owner, as over a stored one. Only the wait is applied here.
    const stepBlock = (unit) => {
      const own = unitSessions(task, unit, sessions)
      const forced = hostChange(unit, own)
      const waiting = forced?.status === STATUS.blocked ? forced : undefined
      const refused = transitionRefusal({ task: waiting ? { ...unit, ...waiting } : unit, to: STATUS.blocked, sessions: own })
      if (refused) throw transitionError(refused)
      return { status: STATUS.blocked, ...waiting, block: normalizeBlock(doc, task, args.block, at, newId) }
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

  /** Fishball's taskboard_step (and the step judge's, with `ready` and its activity `line` in the step's commit): ending steps' sessions only go through the close; a review step's done keeps its session. */
  async function step(args, ready, line = (doc) => doc) {
    stepArgs(args)
    let closing = []
    const done = await closes.closeApplying({
      taskId: args.taskId, reason: PROCEDURE.reason, endReason: END_REASON.closed, noticePrefix: SCHEDULE.notice.close, ready,
      // The check's apply picks what is stopped; the commit plans again on the same queue (another write: overtaken).
      apply: (doc, at) => {
        const committed = stepCommit(doc, args, at)
        closing = committed.closing
        return { ...committed, doc: line(committed.doc, at) }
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

  /** The step judge's verdict (updater.js) on the close queue, serialized with every close and owner action: a step change after `ready()` with its `line`, or a handoff `handoff(doc)` (none: stale). */
  function judged({ ready, change, handoff, line }) {
    if (change) return step(change, ready, line)
    const stale = () => { throw refusal(CODE.stale) }
    return closes.enqueue(() => board.change((doc) => ({ doc: handoff(doc) || stale() })))
  }

  return Object.freeze({
    step: (args) => step(args), procedure, judged,
    ownerProcedure: (body) => (isRecord(body) && body.action === PROCEDURE.action.list ? invalid('action') : procedure(body)),
  })
}