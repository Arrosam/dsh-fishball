/**
 * The board's operations, shared by Fishball's tools (tools.js) and the owner's routes (routes.js),
 * so both enforce one set of rules (contract §3–§4). Each write runs under the store's writer with
 * the observed session states, then asks the scheduler to evaluate the affected edge.
 */
import { randomUUID } from 'node:crypto'
import { CLOSE, END_REASON, SESSION_OUTCOME } from './constants/closes.js'
import { HOST, NAMESPACE, ROUTE } from './constants/host.js'
import { ID, LIMITS } from './constants/persistence.js'
import { ACTIVITY, TEXT } from './constants/presentation.js'
import { PROCEDURE } from './constants/procedures.js'
import { PROJECT } from './constants/projects.js'
import { SCHEDULE } from './constants/scheduling.js'
import { CLOSED_STATUSES, SESSION_STATE, STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { addTasks, changeMemo, readArgs, updateTask } from './board.js'
import { checkFields, invalid, isRecord, refusal, refusalValue, taskText, transitionError } from './input.js'
import { checkVersion, revisedTask } from './revision.js'
import { isTimeZone } from './time-zone.js'
import { activeBindings, sessionKey } from './bindings.js'
import { attach, closeBindings, sessionsOf, settleProcedure, withActivity, withStatus, withTasks, zoneOf } from './tasks.js'
import { OWNER_CLOSE, instructionOf, ownedTask, ownerArgs, reopenCommit } from './owner.js'
import { closeCommit, closeNotice, closePlan, closeRecord, closeRecovery, isClosed, journaled, sessionOut, stepCloseNotice, stopOutcome } from './close.js'
import { OWNER_TEXT } from './wake.js'
import { boardView } from './view.js'
import { REVIEW, decisionRefusal, normalizeReview, workersRefusal } from './reviews.js'
import { claimOf, createProject, deletionScope, projectArgs, projection, renameProject, resolveProject } from './projects.js'
import { availableTo, createProcedure, deleteProcedure, libraryEntry, procedureArgs, updateProcedure } from './procedure-library.js'
import { isComplete, stepReviewOf, unstaffed } from './procedure-snapshot.js'
import { sentBackStep, stepArgs, stepped } from './procedure-transitions.js'
import { transitionRefusal } from './rules.js'

export const newId = (prefix) => prefix + randomUUID()
const taskIn = (doc, taskId) => {
  if (typeof taskId !== 'string') invalid('taskId')
  const task = doc.tasks.find((item) => item.id === taskId)
  if (!task) throw refusal(CODE.notFound, 'taskId')
  return task
}

/** The owner route's Project deletion body: the manager tool's delete without its `action`. */
const OWNER_DELETE_ARGS = Object.freeze(['id', 'confirm_token'])

/**
 * @param deps.store, deps.sessions (sessions.js), deps.stateOf(binding) (the observed state),
 *   deps.scheduler, deps.instance() (the bound core), deps.model (model.js), deps.now.
 */
export function createService({ store, sessions, stateOf, scheduler, instance, model, now }) {
  const timeZone = (doc = store.read()) => zoneOf(doc)
  const sessionsFor = (doc) => (taskId) => sessionsOf(doc, taskId, stateOf)

  /** One write: `fn(doc, at)` returns `{doc?, ...result}`; then an edge evaluation. */
  async function write(fn) {
    const { after, result } = await store.change((doc) => fn(doc, now()))
    void scheduler.evaluate()
    return { ok: true, revision: after.revision, ...result }
  }

  function view({ taskIds, project } = {}) {
    const doc = store.read()
    return boardView(doc, {
      stateOf, now: now(), timeZone: timeZone(doc), targets: sessions.targets(), listed: sessions.listed(),
      managerSessionId: instance()?.manager?.sessionId?.(), taskIds, project,
    })
  }
  const taskOut = (taskId) => view({ taskIds: [taskId] }).tasks[0]

  /** taskboard_read: the whole board, or one Project's direct tasks with its scope counts. */
  function read(args) {
    readArgs(args)
    const { taskIds, project } = args
    if (taskIds !== undefined && !(Array.isArray(taskIds) && taskIds.every((id) => typeof id === 'string'))) invalid('taskIds')
    return view({ taskIds, project: project === undefined ? undefined : resolveProject(store.read(), project, 'project') })
  }

  /** Where `target` points: a target id or name, or the one connected target when omitted. */
  function resolveTarget(target) {
    const connected = sessions.targets().filter((item) => item.state === HOST.targetConnected)
    if (target === undefined) {
      if (connected.length !== 1) throw refusal(CODE.targetAmbiguous, 'target')
      return connected[0]
    }
    if (typeof target !== 'string') invalid('target')
    const found = sessions.targets().find((item) => item.targetId === target || item.name === target)
    if (!found || found.state !== HOST.targetConnected) throw refusal(CODE.targetUnavailable, 'target')
    return found
  }

  // A close still owns its worker until stop/release finishes, even after detachment.
  const closingSessions = new Set()
  async function attachSession(args) {
    if (!isRecord(args)) invalid()
    if (typeof args.sessionId !== 'string' || !HOST.sessionIdPattern.test(args.sessionId)) invalid('sessionId')
    const target = resolveTarget(args.target)
    // A fresh, complete read proves the session exists there and is managed by this Fishball.
    if (!await sessions.refresh(target.targetId, target.endpointEpoch)) throw refusal(CODE.targetUnavailable, 'target')
    // Only that read's own listing proves membership; a title cached from an earlier read never does.
    const title = sessions.memberTitle(target.targetId, target.endpointEpoch, args.sessionId)
    // Absent from a complete list proves it is not managed here; absent from a full page proves nothing.
    if (title === undefined) throw refusal(sessions.complete(target.targetId, target.endpointEpoch) ? CODE.sessionNotManaged : CODE.targetUnavailable, 'sessionId')
    return write((doc, at) => {
      const task = taskIn(doc, args.taskId)
      checkVersion(task, args.expectedVersion)
      // A closed task never has sessions (close.js); reopening it is the owner's.
      if (isClosed(task)) throw refusal(CODE.taskClosed, 'taskId')
      const claim = { taskId: task.id, targetId: target.targetId, endpointEpoch: target.endpointEpoch, sessionId: args.sessionId, title, stepId: args.stepId }
      const done = attach(doc, claim, { at, newId, closing: closingSessions.has(sessionKey(claim)) })
      return {
        doc: done.doc, bindingId: done.binding.bindingId, stepId: done.binding.stepId ?? null, from: done.from, to: done.to, unstaffed: done.unstaffed,
        sessionState: sessions.stateOf(target.targetId, target.endpointEpoch, args.sessionId),
      }
    })
  }

  function detachSession(args) {
    if (!isRecord(args)) invalid()
    if (typeof args.bindingId !== 'string') invalid('bindingId')
    return write((doc, at) => {
      taskIn(doc, args.taskId)
      const next = closeBindings(doc, (binding) => binding.bindingId === args.bindingId && binding.taskId === args.taskId, END_REASON.detached, at)
      // A step's last session leaving is a gate (rule 0b) in this commit, not an error.
      return { doc: settleProcedure(next, args.taskId, at), closed: next !== doc }
    })
  }

  /**
   * The bridge calls of a close, on the session's target epoch (core's per-target bridge, the same
   * public X12 path the session reads use; the connector's own tree stop and release). Never throws:
   * a call that fails or cannot be made answers false.
   */
  async function sessionCall(binding, name, reason) {
    try {
      const client = instance()?.bridge(NAMESPACE, [HOST.sessionStop, HOST.sessionRelease], { targetId: binding.targetId, endpointEpoch: binding.endpointEpoch })
      return (await client?.call(name, { sessionId: binding.sessionId, reason }))?.ok === true
    } catch { return false }
  }

  /**
   * The one close of a task to done or dropped (close.js; the user, 2026-11-30), for every closer:
   * Fishball's update, the owner's Drop and Approve, a Project deletion. In the user's order:
   * 1. `check(doc)` throws a refusal before anything is touched;
   * 2. each attached session is stopped (its turn, subagents and background jobs);
   * 3. one commit detaches every attachment and applies `change` (the status);
   * 4. each stopped session is released to the owner (only after its detach, so the release's
   *    unlisting never closes the binding under another reason);
   * 5. one commit records what was done to each (`record`) and the `notice` to Fishball.
   * Outcomes: released; stopped (release failed); failed (stop failed: it may still run, detached
   * anyway); detached (attached while the close ran). A planned session that another write detached
   * during its stop is still released and reported by this close (close.js closeCommit), and commit 3
   * journals every planned session (`doc.closing`) until commit 5, so a restart in between reports
   * them once (recoverClose) instead of losing them. The task is held meanwhile (scheduler.hold: no
   * wake, no host-forced status, no expiry), so the stops cannot move it under the closer. Closes run
   * one at a time (`closeTail`), each planning from what the previous committed; nothing is stopped
   * while the board cannot be written, or for a task a Project deletion has claimed unless this close
   * is that deletion's own (`operationId`).
   * @param close - `{taskId, check(doc), reason, endReason, noticePrefix, change(doc, at), record(doc, {results, overtaken, at}), notice(args), ownerApproval?, operationId?, select?}`
   *   `select(binding)`: only these of the task's bindings are stopped, detached and released (a procedure step's)
   * @returns {Promise<{ok, revision, results, overtaken, ...extra}>} `extra`: what `change` returned beside its doc
   */
  let closeTail = Promise.resolve()
  const enqueueClose = (work) => {
    const run = closeTail.then(work)
    closeTail = run.catch(() => {})
    return run
  }
  const closeTask = (close) => enqueueClose(() => closeNow(close))
  async function closeNow({ taskId, check, reason, endReason, noticePrefix, change, record = (doc) => doc, notice, ownerApproval, operationId, select }) {
    if (!store.canWrite()) throw refusal(CODE.unavailable)
    const current = store.read()
    if (claimOf(current)?.tasks.has(taskId) && current.deletion.operation_id !== operationId) throw refusal(CODE.projectDeleting)
    await check(store.read())
    const unhold = scheduler.hold(taskId)
    try {
      const plan = closePlan(store.read(), taskId, select)
      for (const binding of plan) closingSessions.add(sessionKey(binding))
      const stopped = new Map()
      for (const binding of plan) stopped.set(binding.bindingId, await sessionCall(binding, HOST.sessionStop, reason))
      let closed
      await store.change((doc) => {
        closed = closeCommit(doc, { taskId, endReason, at: now(), change, select, planned: plan, stopped })
        // Only this owner's successful Approve commit suppresses its sidebar edge. While the
        // sessions are stopping, a different write can still move the task and must be observed.
        return { doc: closed.doc, ownerApprovedTaskId: ownerApproval && !closed.overtaken ? taskId : undefined, operationId }
      })
      const results = []
      for (const binding of closed.handled) {
        let outcome = stopOutcome(stopped, binding)
        if (outcome === undefined) {
          outcome = await sessionCall(binding, HOST.sessionRelease, reason) ? SESSION_OUTCOME.released : SESSION_OUTCOME.stopped
          // Journal the answered release before the next one; a failed write only leaves it reported unknown.
          await store.change((doc) => ({ doc: journaled(doc, binding.bindingId, outcome) })).catch(() => {})
        }
        results.push({ binding, outcome })
      }
      const { overtaken, before, extra } = closed
      const done = await write((doc, at) => ({ doc: closeRecord(doc, { taskId, before, results, overtaken, at, record, notice, noticeId: newId(noticePrefix) }), operationId }))
      return { ...extra, ok: true, revision: done.revision, results, overtaken }
    } finally {
      // Closes are serialized, so nothing else can own a reservation here.
      closingSessions.clear()
      unhold()
    }
  }
  const sessionsOut = (results) => results.map(({ binding, outcome }) => ({ bindingId: binding.bindingId, sessionId: binding.sessionId, targetId: binding.targetId, outcome }))

  /**
   * Fishball's taskboard_update. A change to done or dropped is a close (closeTask): its sessions are
   * stopped, detached and released, even while they run or wait. The update is checked before any
   * stop and applied again in the detach commit; the task is held meanwhile, so only a change by
   * someone else (a Drop, another tool call) can refuse it there, and then only the sessions'
   * handling stands (told to Fishball). Filing a review needs every current worker verified idle.
   * Any other change, a move included, is one ordinary write.
   */
  async function updateTaskTool(args) {
    const apply = (doc, at) => {
      const next = withTasks(doc, updateTask(doc, args, at, sessionsFor(doc), { newId }).doc.tasks, { at })
      if (args.status === STATUS.awaitingReview) {
        const refused = workersRefusal(sessionsFor(doc)(args.id))
        if (refused) throw refused
      }
      return { doc: next }
    }
    const closing = isRecord(args) && CLOSED_STATUSES.includes(args.status) && typeof args.id === 'string'
      && store.read().tasks.some((task) => task.id === args.id && task.status !== args.status)
    if (!closing) {
      const done = await write(apply)
      return { ...done, task: taskOut(args.id) }
    }
    let refused
    const done = await closeTask({
      taskId: args.id, reason: CLOSE.reason.fishball, endReason: END_REASON.closed, noticePrefix: SCHEDULE.notice.close,
      check: (doc) => { apply(doc, now()) },
      change: (doc, at) => {
        try { return apply(doc, at) } catch (error) { refused = error; return undefined }
      },
      notice: closeNotice,
    })
    // Refused in the commit (the task changed meanwhile): the sessions' handling stands and the notice names it.
    if (refused) throw refused
    return { ok: true, revision: done.revision, task: taskOut(args.id), sessions: sessionsOut(done.results) }
  }

  /**
   * Refresh the currently attached workers of the decided task, then check the decision against
   * the live set (docs/design/taskboard-v3 "Send back"): a set that changed meanwhile is refreshed
   * again, never compared with an earlier one; an ended binding is history, and a failed refresh
   * matters only for a binding that is still live (its session is then unknown).
   */
  async function verifyDecision(args) {
    const refreshed = new Map()
    const epochsOf = (doc) => new Map(activeBindings(doc, args.taskId).map((binding) => [TEXT.epochKey(binding.targetId, binding.endpointEpoch), binding]))
    for (let epochs = epochsOf(store.read()); [...epochs.keys()].some((key) => !refreshed.has(key)); epochs = epochsOf(store.read())) {
      await Promise.all([...epochs].filter(([key]) => !refreshed.has(key)).map(async ([key, { targetId, endpointEpoch }]) => {
        refreshed.set(key, await sessions.refresh(targetId, endpointEpoch))
      }))
    }
    const doc = store.read()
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
  const reviewIdOf = (args) => {
    if (typeof args.reviewId !== 'string' || !args.reviewId) invalid('reviewId')
    return args.reviewId
  }

  /**
   * The owner's Drop and Approve (the user, 2026-11-30; owner.js OWNER_CLOSE): the shared close
   * (closeTask) to dropped or done, with the owner's activity line and one notice to Fishball. An
   * Approve decides a review (`decision`): it is checked like Send back, plus the task version. The
   * answer names what was done to each session.
   */
  async function ownerClose(close, args, decision) {
    let refused
    const done = await closeTask({
      taskId: args.taskId, reason: close.reason, endReason: close.endReason, noticePrefix: SCHEDULE.notice.owner,
      ownerApproval: close.ownerApproval, select: close.selector(store.read(), args),
      check: async (doc) => {
        if (!decision) return close.check(doc, args)
        await verifyDecision(args)
        // The board may have changed during the refresh: check the version against the current one.
        return close.check(store.read(), args)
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
  const drop = (body) => ownerClose(OWNER_CLOSE.drop, ownerArgs(body))

  /** A step review's step (the owner, Q8: the same decisions route to it by its review ID), or undefined. */
  const reviewedStep = (args) => stepReviewOf(store.read().tasks.find((task) => task.id === args.taskId), args.reviewId)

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
    const result = await write((doc, at) => {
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
    const done = await write((doc, at) => ({
      doc: reopenCommit(doc, { task: ownedTask(doc, args), instruction, at, noticeId: newId(SCHEDULE.notice.wake), stateOf }),
    }))
    return { ...done, task: taskOut(args.taskId) }
  }

  // ---- Procedures ----------------------------------------------------------------------------

  /**
   * One step change on the task's copy (docs/design/taskboard-procedure §2.2–§2.4) as the writer
   * applies it: the procedure, its activity line, a filed step or task review, and the procedure's
   * hold (rule 0b) in the same commit. `closing`: the steps whose sessions the close ends.
   */
  function stepCommit(doc, args, at) {
    const task = taskIn(doc, args.taskId)
    checkVersion(task, args.expectedVersion)
    if (isClosed(task)) throw refusal(CODE.taskClosed, 'taskId')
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
   * sessions through the one close sequence (closeTask with a step selector); a review step's done
   * keeps its session; revise ends none. Checked before any stop and applied again in the commit.
   */
  async function step(args) {
    stepArgs(args)
    let closing = []
    let refused
    const done = await closeTask({
      taskId: args.taskId, reason: PROCEDURE.reason, endReason: END_REASON.closed, noticePrefix: SCHEDULE.notice.close,
      check: (doc) => { closing = stepCommit(doc, args, now()).closing },
      // The check's plan picks what is stopped; the commit plans again on the same writer-ordered close
      // queue, so both see the same steps unless another write moved the task (then it is overtaken).
      select: (binding) => closing.includes(binding.stepId),
      change: (doc, at) => {
        try { return stepCommit(doc, args, at) } catch (error) { refused = error; return undefined }
      },
      notice: stepCloseNotice,
    })
    if (refused) throw refused
    const doc = store.read()
    const task = taskIn(doc, args.taskId)
    return {
      ok: true, revision: done.revision, task: taskOut(task.id), sessions: sessionsOut(done.results),
      unstaffed: task.procedure ? unstaffed(task.procedure, activeBindings(doc, task.id)) : [],
    }
  }

  const procedureWrite = (change) => write((doc, at) => {
    const { doc: next, id } = change(doc, at)
    return { doc: next, procedure: libraryEntry(next, projection(next), next.procedures.find((item) => item.id === id)) }
  })

  /** taskboard_procedure: list (a Project's available ones, or all), create, update, delete. */
  function procedure(args) {
    procedureArgs(args)
    switch (args.action) {
      case PROCEDURE.action.list: {
        const doc = store.read()
        const projects = projection(doc)
        const items = args.project === undefined ? doc.procedures : availableTo(doc, resolveProject(doc, args.project, 'project', projects).id)
        return { ok: true, revision: doc.revision, procedures: items.map((item) => libraryEntry(doc, projects, item)) }
      }
      case PROCEDURE.action.create: return procedureWrite((doc, at) => createProcedure(doc, args, at, newId))
      case PROCEDURE.action.update: return procedureWrite((doc, at) => updateProcedure(doc, args, at))
      default: return write((doc) => deleteProcedure(doc, args))
    }
  }
  /** The owner's library writes: the tool's create, update and delete (the board already lists them). */
  const ownerProcedure = (body) => (isRecord(body) && body.action === PROCEDURE.action.list ? invalid('action') : procedure(body))

  // ---- Projects ------------------------------------------------------------------------------

  const projectOut = (doc, id) => {
    const { direct: _direct, subtree: _subtree, ...project } = projection(doc).entry(doc.projects.find((item) => item.id === id))
    return project
  }
  const projectWrite = (change) => write((doc) => {
    const { doc: next, id } = change(doc)
    return { doc: next, project: projectOut(next, id) }
  })

  /** The manager's taskboard_project: create, rename, list, delete (preview, then confirm). */
  function project(args) {
    projectArgs(args)
    switch (args.action) {
      case PROJECT.action.create: return projectWrite((doc) => createProject(doc, args, newId))
      case PROJECT.action.rename: return projectWrite((doc) => renameProject(doc, args))
      case PROJECT.action.list: {
        const doc = store.read()
        return { ok: true, revision: doc.revision, projects: projection(doc).entries() }
      }
      default: return deleteProject(args, PROJECT.caller.manager)
    }
  }

  /**
   * A Project deletion (docs/design/taskboard-v3 "Project deletion is a close operation"): without a
   * token, the preview, with no effects; with the preview's token, the cascade. Deletions run one at a
   * time; a replayed token answers the finished deletion's receipt and does nothing more.
   */
  let deleteTail = Promise.resolve()
  function deleteProject(args, caller) {
    if (!isRecord(args)) invalid()
    if (args.confirm_token === undefined) {
      const doc = store.read()
      return { ok: true, revision: doc.revision, preview: deletionScope(doc, args.id, caller) }
    }
    if (typeof args.confirm_token !== 'string') invalid('confirm_token')
    const run = deleteTail.then(() => confirmDeletion(args, caller))
    deleteTail = run.catch(() => {})
    return run
  }

  const receiptOf = (token) => store.read().deletions.find((item) => item.token === token)
  async function confirmDeletion({ id, confirm_token: token }, caller) {
    // A replay of a claimed deletion (a retry after a failure) resumes it rather than claiming again.
    if (!receiptOf(token) && store.read().deletion?.token !== token) {
      // Claimed inside the close queue, so no individual close is between its stop and its commit.
      await enqueueClose(() => store.change((doc) => {
        if (doc.deletion) throw refusal(CODE.projectDeleting)
        const scope = deletionScope(doc, id, caller)
        if (scope.confirm_token !== token) throw refusal(CODE.stale, 'confirm_token')
        const deletion = {
          operation_id: newId(ID.deletion), token, caller, id, project_path: scope.project_path,
          project_ids: scope.project_ids, task_ids: scope.task_ids, at: now(), closed: [], sessions: [],
        }
        return { doc: { ...doc, deletion }, operationId: deletion.operation_id }
      }))
    }
    if (!receiptOf(token)) await finishDeletion()
    return { ok: true, revision: store.read().revision, deleted: receiptOf(token).deleted }
  }

  /**
   * Close every claimed task through the shared close as an ordinary Drop does, then, in one commit,
   * keep them in Default Project and remove the claimed Projects. Each task's outcomes are recorded
   * with its close, so after a restart the remaining tasks are closed and an interrupted one reports
   * its ended bindings as `unknown` rather than repeating a remote effect it cannot verify.
   */
  async function finishDeletion() {
    const claim = store.read().deletion
    if (!claim) return undefined
    const unhold = claim.task_ids.map((taskId) => scheduler.hold(taskId))
    try {
      for (const taskId of claim.task_ids) {
        if (store.read().deletion.closed.includes(taskId)) continue
        await closeTask({
          taskId, operationId: claim.operation_id, reason: PROJECT.reason, endReason: END_REASON.dropped, noticePrefix: SCHEDULE.notice.close,
          check: () => {},
          change: (doc, at) => {
            const task = taskIn(doc, taskId)
            return { doc: task.status === STATUS.dropped ? doc : withStatus(doc, task, STATUS.dropped, at) }
          },
          record: (doc, { results, at }) => recordDeleted(doc, taskId, results, at),
          notice: () => undefined,
        })
      }
      return await write((doc, at) => finalizeDeletion(doc, at))
    } finally {
      for (const release of unhold) release()
    }
  }

  function recordDeleted(doc, taskId, results, at) {
    const claim = doc.deletion
    const handled = new Set(results.map(({ binding }) => binding.bindingId))
    const interrupted = doc.bindings.filter((binding) => binding.taskId === taskId && binding.endedAt !== null && binding.endedAt >= claim.at
      && binding.endReason === END_REASON.dropped && !handled.has(binding.bindingId))
    const outcomes = [...results.map(({ binding, outcome }) => sessionOut(binding, outcome)), ...interrupted.map((binding) => sessionOut(binding, SESSION_OUTCOME.unknown))]
    const next = withActivity(doc, taskId, ACTIVITY.project, PROJECT.activity(claim.project_path), at)
    return { ...next, deletion: { ...claim, closed: [...claim.closed, taskId], sessions: [...claim.sessions, ...outcomes] } }
  }

  function finalizeDeletion(doc, at) {
    const claim = doc.deletion
    const tasks = new Set(claim.task_ids)
    const removed = new Set(claim.project_ids)
    const deleted = {
      operation_id: claim.operation_id, id: claim.id, project_path: claim.project_path, removed_project_ids: claim.project_ids,
      task_ids: claim.task_ids, destination: projection(doc).ref(PROJECT.defaultId), sessions: claim.sessions,
    }
    const told = claim.caller === PROJECT.caller.owner || claim.sessions.some(({ outcome }) => outcome !== SESSION_OUTCOME.released)
    const notice = { noticeId: newId(SCHEDULE.notice.close), taskIds: [], text: OWNER_TEXT.deleteNotice(deleted), wake: false }
    return {
      operationId: claim.operation_id,
      doc: {
        ...doc,
        tasks: doc.tasks.map((task) => (tasks.has(task.id) ? revisedTask(task, { project_id: PROJECT.defaultId }, at) : task)),
        projects: doc.projects.filter((item) => !removed.has(item.id)),
        procedures: doc.procedures.filter((item) => !removed.has(item.project_id)),
        deletion: null,
        deletions: [...doc.deletions, { token: claim.token, deleted }].slice(-LIMITS.deletionReceipts),
        outbox: told ? [...doc.outbox, notice] : doc.outbox,
      },
    }
  }

  /**
   * A close a restart interrupted after its detach commit (`doc.closing`) is reported once, queued
   * before any new close could overwrite its journal (close.js closeRecovery: no stop or release is
   * repeated). A Project deletion's own close is left to that deletion's recovery, which reports it in
   * its receipt (recordDeleted) when it closes the task again.
   */
  const recoverClose = () => enqueueClose(async () => {
    if (!store.read().closing) return
    await write((doc, at) => (doc.closing && !claimOf(doc)?.tasks.has(doc.closing.taskId)
      ? { doc: closeRecovery(doc, { at, noticeId: newId(SCHEDULE.notice.close) }) } : {}))
  })

  /** A deletion interrupted by a restart continues before anything else may touch its members. */
  const recoverDeletion = () => {
    if (!store.read().deletion) return Promise.resolve()
    const run = deleteTail.then(finishDeletion)
    deleteTail = run.catch(() => {})
    return run
  }

  /** The owner's settings: exactly one of updaterModel, resume. */
  async function settings(body) {
    const keys = isRecord(body) ? Object.keys(body) : []
    if (keys.length !== 1) invalid()
    const [key] = keys
    const value = body[key]
    if (key === ROUTE.settingKeys.updaterModel) {
      if (value !== null && !(isRecord(value) && Object.keys(value).length === 2 && typeof value.provider === 'string' && typeof value.model === 'string')) invalid(key)
      // Only a model this DSH can call now may be picked; none picked turns auto-update off.
      if (value !== null && !await model.has(value)) invalid(key)
      return write((doc) => ({ doc: { ...doc, updater: { model: value } } }))
    }
    if (key === ROUTE.settingKeys.resume && value === true) return write((doc) => (doc.paused ? { doc: { ...doc, paused: null } } : {}))
    return invalid(key)
  }

  /** The owner's page tells its IANA zone; a valid new one is stored (it buckets the daily maximum). */
  function setZone(zone) {
    if (!isTimeZone(zone) || zone === store.read().timeZone || !store.canWrite()) return
    void store.change((doc) => (doc.timeZone === zone ? {} : { doc: { ...doc, timeZone: zone } })).catch(() => {})
  }

  return Object.freeze({
    stateOf, timeZone, view, read, setZone,
    add: (args) => write((doc, at) => addTasks(doc, args, at, newId)),
    update: updateTaskTool,
    memo: (args) => write((doc, at) => changeMemo(doc, args, at, newId)),
    project,
    deleteProject: (body) => { checkFields(body, OWNER_DELETE_ARGS); return deleteProject(body, PROJECT.caller.owner) },
    attach: attachSession, detach: detachSession, settings, drop, approve, sendBack, reopen,
    closeTask, recoverClose, recoverDeletion, procedure, ownerProcedure, step,
  })
}
