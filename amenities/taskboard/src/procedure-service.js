/** The procedure library (taskboard_procedure, the owner's route) and a task's steps (taskboard_step, through the one close). */
import { CLOSE_SOURCE, END_REASON } from './constants/closes.js'
import { ACTIVITY } from './constants/presentation.js'
import { PROCEDURE } from './constants/procedures.js'
import { SCHEDULE } from './constants/scheduling.js'
import { STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { invalid, isRecord, refusal, transitionError } from './input.js'
import { newId, openTaskIn, sessionsOut } from './board-context.js'
import { hostChange, settleProcedure, unitSessions, withActivity, withChange } from './tasks.js'
import { stepCloseNotice } from './close.js'
import { HOOK, checkNoOwnerQuestion, checkOwnBlock, linkedFeedback, normalizeBlock, openQuestionFor, pendingHook } from './blocks.js'
import { REVIEW, normalizeReview, reviewOf, workersRefusal } from './reviews.js'
import { projection, resolveProject } from './projects.js'
import { advanced, availableTo, createProcedure, currentSteps, deleteProcedure, isComplete, libraryEntry, procedureArgs, redoesReview, stepArgs, stepped, updateProcedure } from './procedures.js'
import { transitionRefusal } from './rules.js'
import { projectInScope, taskInScope } from './board.js'

/** The progress, redo and wait actions a task may take on its own step: never revise (it changes the task's later stages). */
const OWN_STEP_ACTIONS = Object.freeze([
  PROCEDURE.stepAction.done, PROCEDURE.stepAction.skip, PROCEDURE.stepAction.redo, PROCEDURE.stepAction.block,
])

export function createProcedureService({ board, closes, sessionsFor, taskOut, cards = () => undefined }) {
  /** One step change with its activity line, filed review and the procedure's hold in one commit; `closing`: the steps whose sessions end. */
  function stepCommit(doc, args, at, ownRole, scope) {
    // A scoped caller's missing/foreign task is refused before version, review or hook checks (no hint).
    if (scope !== undefined) taskInScope(doc, args.taskId, 'taskId', scope)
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
      // A task's own step wait follows its own block rules (C04): a card link to its own ask_user question, never a question projected by the board.
      if (ownRole) checkOwnBlock(unit, args.block)
      const feedback = ownRole ? linkedFeedback(openQuestionFor(task, cards)) : undefined
      return { status: STATUS.blocked, ...waiting, block: normalizeBlock(doc, task, args.block, at, newId, undefined, feedback) }
    }
    const { procedure, closing, step } = stepped(task.procedure, { ...args, review: stepReview, block: stepBlock }, { at, newId })
    // A task may not dispose of the owner's review: only the owner approves, sends back or asks for a redo past its review.
    if (ownRole && step) {
      // C04: a task cannot give up its own wait for the owner's decision; only the owner's admitted answer resolves it.
      checkNoOwnerQuestion(step)
      if (args.action === PROCEDURE.stepAction.redo && currentSteps(task.procedure).some((item) => pendingHook(item)?.kind === HOOK.feedback)) throw refusal(CODE.ownerQuestionPending, 'taskId')
      if (args.action === PROCEDURE.stepAction.skip && (step.review || step.status === STATUS.awaitingReview)) throw refusal(CODE.reviewOwnerOnly, 'stepId')
      if (args.action === PROCEDURE.stepAction.redo
        && (currentSteps(task.procedure).some((item) => item.status === STATUS.awaitingReview) || redoesReview(task.procedure, args.stepId))) throw refusal(CODE.reviewOwnerOnly, 'stepId')
    }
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
  async function stepRun(args, ready, line, own, scope) {
    let closing = []
    const done = await closes.closeApplying({
      taskId: args.taskId, reason: PROCEDURE.reason, endReason: END_REASON.closed, noticePrefix: SCHEDULE.notice.close, ready,
      source: CLOSE_SOURCE.procedure,
      // The check's apply picks what is stopped; the commit plans again on the same queue (another write: overtaken).
      apply: (doc, at) => {
        const committed = stepCommit(doc, args, at, own, scope)
        closing = committed.closing
        return { ...committed, doc: line(committed.doc, at) }
      },
      select: (binding) => closing.includes(binding.stepId),
      notice: stepCloseNotice,
    })
    return { ok: true, revision: done.revision, task: taskOut(args.taskId), sessions: sessionsOut(done.results) }
  }

  async function step(args, ready, line = (doc) => doc, scope) {
    stepArgs(args)
    if (scope !== undefined) taskInScope(board.read(), args.taskId, 'taskId', scope)
    return stepRun(args, ready, line, false, scope)
  }

  /** A task Session's restricted taskboard_step: its own card only (task-entries.js guard) and only progress actions. */
  async function stepOwn(args) {
    stepArgs(args)
    if (!OWN_STEP_ACTIONS.includes(args.action)) invalid('action')
    return stepRun(args, undefined, (doc) => doc, true)
  }

  const libraryWrite = (change) => board.writeEntry(change, (doc, id) => ({
    procedure: libraryEntry(doc, projection(doc), doc.procedures.find((item) => item.id === id)),
  }))

  /**
   * The procedure library. Unscoped (owner routes/internal) keeps every action. A scoped caller (`{role, projectId}`
   * from a role setup: a Project session or main's Default-pinned own surface) lists only procedures available to
   * its own Project (own, ancestors', global) and may create/update/delete only procedures owned by its own Project.
   */
  function procedure(args, scope) {
    procedureArgs(args)
    switch (args.action) {
      case PROCEDURE.action.list: {
        const doc = board.read()
        const projects = projection(doc)
        if (scope === undefined) {
          const items = args.project === undefined ? doc.procedures : availableTo(doc, resolveProject(doc, args.project, 'project', projects).id)
          return { ok: true, revision: doc.revision, procedures: items.map((item) => libraryEntry(doc, projects, item)) }
        }
        projectInScope(doc, scope.projectId, 'project', scope)
        if (args.project !== undefined) {
          let selected
          try { selected = resolveProject(doc, args.project, 'project', projects) } catch (error) {
            if (error?.code === CODE.projectNotFound) throw refusal(CODE.projectNotOwned, 'project')
            throw error
          }
          if (selected.id !== scope.projectId) throw refusal(CODE.projectNotOwned, 'project')
        }
        const items = availableTo(doc, scope.projectId)
        return { ok: true, revision: doc.revision, procedures: items.map((item) => libraryEntry(doc, projects, item)) }
      }
      case PROCEDURE.action.create: return libraryWrite((doc, at) => {
        if (scope === undefined) return createProcedure(doc, args, at, newId)
        projectInScope(doc, scope.projectId, 'project_id', scope)
        if (args.project_id === null) throw refusal(CODE.projectNotOwned, 'project_id')
        if (args.project_id !== undefined) {
          if (typeof args.project_id !== 'string') invalid('project_id')
          if (args.project_id !== scope.projectId) throw refusal(CODE.projectNotOwned, 'project_id')
        }
        // A scoped create is always its own Project's procedure; global/ancestor procedures stay owner-managed.
        return createProcedure(doc, { ...args, project_id: scope.projectId }, at, newId)
      })
      case PROCEDURE.action.update: return libraryWrite((doc, at) => {
        if (scope === undefined) return updateProcedure(doc, args, at)
        projectInScope(doc, scope.projectId, 'id', scope)
        if (typeof args.id === 'string') {
          const found = doc.procedures.find((item) => item.id === args.id)
          if (found !== undefined && found.project_id !== scope.projectId) throw refusal(CODE.projectNotOwned, 'id')
        }
        return updateProcedure(doc, args, at)
      })
      default: return board.write((doc) => {
        if (scope === undefined) return deleteProcedure(doc, args)
        projectInScope(doc, scope.projectId, 'id', scope)
        if (typeof args.id === 'string') {
          const found = doc.procedures.find((item) => item.id === args.id)
          if (found !== undefined && found.project_id !== scope.projectId) throw refusal(CODE.projectNotOwned, 'id')
        }
        return deleteProcedure(doc, args)
      })
    }
  }

  /** The step judge's verdict (updater.js) on the close queue, serialized with every close and owner action: a step change after `ready()` with its `line`, or a handoff `handoff(doc)` (none: stale). */
  function judged({ ready, change, handoff, line }) {
    if (change) return step(change, ready, line)
    const stale = () => { throw refusal(CODE.stale) }
    return closes.enqueue(() => board.change((doc) => ({ doc: handoff(doc) || stale() })))
  }

  return Object.freeze({
    step: (args) => step(args), stepOwn, procedure, judged,
    ownerProcedure: (body) => (isRecord(body) && body.action === PROCEDURE.action.list ? invalid('action') : procedure(body)),
  })
}
