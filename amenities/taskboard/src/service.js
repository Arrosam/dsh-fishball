/**
 * The board's operations, shared by Fishball's tools and the owner's routes so both enforce one rule
 * set (contract §3–§4). Task operations live here; closes, owner decisions, procedures and Projects
 * are their own services, each given only the interfaces it needs.
 */
import { CLOSE, CLOSE_SOURCE, END_REASON } from './constants/closes.js'
import { HOST, ROUTE } from './constants/host.js'
import { ID, TASK_SESSION } from './constants/persistence.js'
import { PROJECT } from './constants/projects.js'
import { SCHEDULE } from './constants/scheduling.js'
import { CLOSED_STATUSES, isClosed, STATUS, TASK_KIND } from './constants/statuses.js'
import { CODE, canonicalProjectCode } from './constants/transitions.js'
import { checkOwnWatch, publicWatch, saveWatch } from './watches.js'
import { addTasks, appendTask, armWatchingTask, changeMemo, checkUpdateArm, projectForScope, readArgs, reportTask, taskInScope, updateTask, watchHookArgs } from './board.js'
import { isManagerStopped, isStopped } from './wake.js'
import { EXCHANGE_TEXT } from './constants/exchanges.js'
import { checkNoOwnerQuestion, checkOwnBlock, linkedCard, linkedFeedback, openQuestionFor, pendingHook } from './blocks.js'
import { defaultLimits } from './limits.js'
import { watchRuntimeOf } from './watch/runtime.js'
import { isScheduledWatch } from './watch/classification.js'
import { buildWatchDetailView } from './watch/read-model-builder.js'
import { WATCH_SERVICE_SURFACE } from './watch/constants.js'
import { checkFields, invalid, isRecord, isTimeZone, nonblank, refusal, refusalValue } from './input.js'
import { boardStore, boundTask, newId, openTaskIn, sessionsOut, taskIn, taskResumed, toldByAnswer, unpaused } from './board-context.js'
import { activeBindings, attach, closeBindings, hasTaskSession, isActive, sessionKey, sessionsOf, settleProcedure, unitsOf, withTask, withTasks, zoneOf } from './tasks.js'
import { closeNotice, createCloseService } from './close.js'
import { toolUpdateIntent } from './whole-close.js'
import { boardView, taskView } from './view.js'
import { workersRefusal } from './reviews.js'
import { projection, resolveProject } from './projects.js'
import { availableTo } from './procedures.js'
import { boundProjectSessionId, projectSessionArchived } from './project-handoff.js'
import { createOwnerService } from './owner.js'
import { createTaskLead } from './task-lead.js'
import { FAILURE } from './constants/failures.js'
import { giveUp, handled } from './failures.js'
import { answeredBlock, checkNotOwnerStopped } from './exchanges.js'
import { TASK_SESSIONS_SETTING } from './config.js'
import { createProcedureService } from './procedure-service.js'
import { createProjectExchange } from './project-exchange.js'
import { createProjectService } from './project-service.js'
import {
  HANDOFF, createHandoffRunner, disabledHandoff, handOff, handoffIncomplete, handoffRecordOf, handoffRecords,
  markBriefAdmitted, markHandoffBound, newHandoffRequest, pruneHandoffs, isStartFailed, tellStartFailure } from './handoff.js'

/** The worker arguments the attach and the task port's workSession read. */
const WORKER = Object.freeze({ sessionField: 'sessionId', stepField: 'stepId', taskField: 'taskId', targetField: 'target', projectField: 'projectId' })
/** The owner's answer core reports to feedbackAnswered (C04): `{id, selected, custom?}`, as core's question cards admit it. */
const ANSWER = Object.freeze({ field: 'answer' })
/** taskboard_project_message's fixed shape (design §3.2): one coordinator input queued on a Project lane. */
const PROJECT_MESSAGE = Object.freeze({
  args: Object.freeze(['project', 'text']),
  state: Object.freeze({ queued: 'queued' }),
  delivered: Object.freeze([PROJECT.session.handoff.queued, PROJECT.session.handoff.admitted]),
})
/** The target (or its epoch) is not connected or no longer current; nothing was read on it or written. */
const targetUnavailable = () => refusal(CODE.targetUnavailable, WORKER.targetField)
const ownerOf = (doc, taskSessionId) => doc.tasks.find((task) => task.taskSessionId === taskSessionId)

/**
 * `limits()`: the board's caps now (limits.js boardLimits). `cards()`: core's task question cards
 * (`fishballInstance.taskCards`, split task C04), or undefined without them, read on use.
 * `taskSessions()`: whether each new work card gets its own task Session now;
 * on by default, read at each add/recovery so the owner's setting applies without remounting.
 * `suggestions`: the next steps of the emptied board or Project (suggestions.js); the owner's page reads them on their own route only.
 * `notify()`: publishes a fresh board frame (the row's one change fan-out to SSE and page topics).
 */
export function createService({ store, sessions, stateOf, scheduler, instance, model, now, limits = defaultLimits, cards = () => undefined, taskSessions = () => TASK_SESSIONS_SETTING.defaultValue, notify, logger, suggestions }) {
  let self
  const watchNow = () => watchRuntimeOf(self)
  const board = boardStore({ store, scheduler, now })
  const handoffs = createHandoffRunner({ store, instance, board, logger })
  const splitTaskSessions = () => (typeof taskSessions === 'function' ? taskSessions() : taskSessions) === true
  const sessionsFor = (doc) => (taskId) => sessionsOf(doc, taskId, stateOf)
  /** Live archive state of a Project's Project session (core capability first, then the DSH registry runtime view). */
  function projectArchived(project) {
    try {
      const capability = instance()?.[HOST.projectSessions]
      if (typeof capability?.archived === 'function') {
        const flag = capability.archived(project.id)
        if (typeof flag === 'boolean') return flag
      }
    } catch { /* fall back to the runtime archive view */ }
    return projectSessionArchived(project)
  }

  function view({ taskIds, project } = {}) {
    const doc = store.read()
    const runtime = watchNow()
    return boardView(doc, {
      stateOf, now: now(), timeZone: zoneOf(doc), targets: sessions.targets(), listed: sessions.listed(),
      managerSessionId: instance()?.manager?.sessionId?.(), taskIds, project,
      scheduleOf: runtime ? (task) => runtime.scheduleSnapshot?.(task) : undefined,
      watchOptions: runtime?.sourceOptions?.() ?? {},
    })
  }
  const taskOut = (taskId) => view({ taskIds: [taskId] }).tasks[0]

  const closes = createCloseService({ board, instance, scheduler })
  const onTaskChange = async (taskId, change) => {
    const runtime = watchNow()
    if (runtime) await runtime.onTaskChanged?.(taskId, change)
  }
  const reviews = createOwnerService({ board, inventory: sessions, closes, sessionsFor, stateOf, taskOut, instance, onTaskChange })
  const procedures = createProcedureService({ board, closes, sessionsFor, taskOut, cards })
  const projects = createProjectService({ board, closes, scheduler, instance, notify, archivedOf: projectArchived })
  const exchanges = createProjectExchange({ board, instance, archived: projectArchived })

  /** A whole-board read with each Project's goal, shortened: the page's own board view goes without. */
  function withGoals(doc, board) {
    const goals = new Map(doc.projects.map((item) => [item.id, [...(item.brief?.goal ?? '')]]))
    const short = (goal) => (goal.length > PROJECT.goalChars ? goal.slice(0, PROJECT.goalChars).join('') + '…' : goal.join(''))
    return { ...board, projects: board.projects.map((item) => (goals.get(item.id)?.length ? { ...item, goal: short(goals.get(item.id)) } : item)) }
  }

  /**
   * taskboard_read. Main reads the all-Project index (`scope` absent). A Project role reads only its own
   * direct tasks plus a read-only subtree summary and available procedures, with no memos, unassigned
   * sessions or other Projects' tasks; foreign/missing selectors refuse project-not-owned/task-not-in-project.
   */
  function read(args, scope) {
    readArgs(args)
    const { taskIds, project } = args
    if (taskIds !== undefined && !(Array.isArray(taskIds) && taskIds.every((id) => typeof id === 'string'))) invalid('taskIds')
    const doc = store.read()
    if (scope === undefined) {
      return withGoals(doc, view({ taskIds, project: project === undefined ? undefined : resolveProject(doc, project, 'project') }))
    }
    const projects = projection(doc)
    const own = projectForScope(doc, project, 'project', projects, scope)
    if (taskIds !== undefined) {
      const direct = new Set(doc.tasks.filter((task) => task.project_id === own.id).map((task) => task.id))
      if (taskIds.some((id) => !direct.has(id))) throw refusal(CODE.taskNotInProject, 'taskIds')
    }
    const raw = view({ taskIds, project: own })
    const subtree = new Set(projects.descendants(own.id))
    const available = new Set(availableTo(doc, own.id).map((item) => item.id))
    const entry = projects.entry(own)
    return {
      ok: raw.ok, revision: raw.revision, timeZone: raw.timeZone, now: raw.now, paused: raw.paused,
      targets: raw.targets, defaultProjectId: raw.defaultProjectId,
      projects: raw.projects.filter((item) => subtree.has(item.id)),
      procedures: raw.procedures.filter((item) => available.has(item.id)),
      scope: { project: projects.ref(own.id), direct: entry.direct, subtree: entry.subtree },
      tasks: raw.tasks,
    }
  }

  /**
   * A task's read of its own card (split task B02): `taskId` is the caller's verified binding (task-entries.js), never a
   * selector. Only that card's view, without the board shell (revision, counts, memos, Projects, targets, unassigned
   * sessions), since those carry every other task's work. A missing card is `not-found` and names nothing else.
   */
  function readOwn({ taskId }) {
    const doc = store.read()
    const runtime = watchNow()
    return { ok: true, task: taskView(doc, taskIn(doc, taskId), {
      stateOf, now: now(), scheduleOf: runtime ? (task) => runtime.scheduleSnapshot?.(task) : undefined,
      watchOptions: runtime?.sourceOptions?.() ?? {},
    }) }
  }

  /**
   * One card's current task-session binding for the owner page's report entry (split task U13). Read by the
   * task id from the committed board only: a card with no binding is TASK_SESSION_UNAVAILABLE, never a work
   * session, another card or main. A missing/blank task id is invalid input; an unknown or unbound card is
   * the same refusal so the browser can show one outcome and navigate nowhere.
   */
  function taskSession({ taskId }) {
    if (!nonblank(taskId)) invalid('taskId')
    const task = store.read().tasks.find((candidate) => candidate.id === taskId)
    if (task === undefined || !hasTaskSession(task)) throw refusal(CODE.taskSessionUnavailable, 'taskId')
    return { ok: true, taskId: task.id, sessionId: task.taskSessionId }
  }

  /**
   * One task changed under taskboard_update's rules (board.js updateTask), with its status activity (withTasks).
   * `author`: the calling Session's id, which an arm (status watching) needs to be the card's own (A02);
   * `feedback`: how a userFeedback block is taken (main's projected question unless given, C04).
   */
  const updatedDoc = (doc, args, at, { author, feedback, scope } = {}) => {
    const next = withTasks(doc, updateTask(doc, args, at, sessionsFor(doc), { newId, author, feedback, scope, archivedOf: projectArchived }).doc.tasks, { at })
    // Changing the task deals with what its Session gave up over; handing it to another Project does not.
    return Object.hasOwn(args, 'project_id') ? next : handled(next, args.id)
  }
  /** updatedDoc, where filing a review (awaiting_review) also needs every attached worker verified idle (reviews.js workersRefusal). */
  function filedDoc(doc, args, at, author, scope) {
    const next = updatedDoc(doc, args, at, { author, scope })
    if (args.status === STATUS.awaitingReview) {
      const refused = workersRefusal(sessionsFor(doc)(args.id))
      if (refused) throw refused
    }
    return next
  }

  /**
   * A task blocking itself (split task B03): taskboard_update's blocked move, on the caller's own card only. `taskId`
   * is the verified binding (task-entries.js); `block.hook.taskId` only names the task waited for. Every check runs in
   * one write, in this order: the open card at `expectedVersion`, no pending owner question and an own hook kind
   * (blocks.js checkOwnBlock), then the board's own: the status table, the trimmed reason, the one hook's fields, a time
   * later than this write's clock, a dependency that exists, is unmet and closes no cycle, and (split task C04) a
   * userFeedback link to a question its own Session's card still holds open (blocks.js linkedFeedback, asked of core
   * inside this write, so an answer core settles meanwhile is either refused here or reported to feedbackAnswered
   * after it). A refusal therefore writes nothing (version, activity, wakes). A pending hook wakes nobody (wake.js
   * awaitsFishball); a time or dependency hook resolves through resolveBlocks and latchDependencyChanges like any block,
   * a linked question only through feedbackAnswered.
   * Answers the own card as readOwn does, read after the write like taskboard_update's answer, so a later concurrent
   * write may already show in it.
   */
  async function blockOwn({ taskId, block, expectedVersion }) {
    await board.write((doc, at) => {
      const task = openTaskIn(doc, taskId, expectedVersion)
      checkOwnBlock(task, block)
      // Asked of core for this card's own Session: never a question of main's or of another task's.
      return { doc: updatedDoc(doc, { id: taskId, status: STATUS.blocked, block }, at, { feedback: linkedFeedback(openQuestionFor(task, cards)) }) }
    })
    return readOwn({ taskId })
  }

  /**
   * Core's report (split task C04) that the owner's answer `answer` (`{id, selected, custom?}`) to `questionId` of card
   * `cardId`, which `sessionId` filed for `taskId`, was admitted in that Session. When the task is still bound to that
   * very Session and one of its units waits on exactly that card question (a pending linked hook, blocks.js
   * linkedFeedback), that block unlocks with the answer as its evidence, and the unit counts as told by the answer itself
   * (board-context.js toldByAnswer), so the unlock queues no second wake. Anything else (another task, Session, card or
   * question, main's projected question, no pending hook, a closed task, a repeat) changes nothing: a replay of the same
   * outcome is a no-op, and no other task's answer or step can resolve it. Answers `{resolved}`.
   */
  function feedbackAnswered({ taskId, sessionId, cardId, questionId, answer }) {
    if (!nonblank(sessionId)) invalid(WORKER.sessionField)
    if (!isRecord(answer) || !Array.isArray(answer.selected)) invalid(ANSWER.field)
    return board.write((doc, at) => {
      const task = boundTask(doc, taskId, sessionId)
      const waits = (unit) => {
        const card = linkedCard(pendingHook(unit))
        return card?.cardId === cardId && card.questionId === questionId
      }
      const unit = task && unitsOf(task).find(waits)
      if (!unit) return { resolved: false }
      const answered = answeredBlock(doc, task.id, unit.id, at, answer)
      return { doc: toldByAnswer(answered, task, unit.id), resolved: true }
    })
  }

  /**
   * A task submitting itself for the owner's final acceptance (split task L02): taskboard_update's awaiting_review move,
   * on the caller's own card only (`taskId` is the verified binding, task-entries.js), in one write: the open card at
   * `expectedVersion` (`stale`, `TASK_CLOSED`), no pending owner question on it (as blockOwn: submitting would replace
   * that block and withdraw the owner's card), then the board's own checks: the status table (a running procedure or
   * an unfinished one refuses PROCEDURE_INCOMPLETE, a running or waiting worker its lock), both review texts
   * (normalizeReview) and every attached worker idle (workersRefusal). Only work-session bindings count as workers: the
   * task Session's own turn, still running while it calls this, is not one. Success stores a new review id, the
   * decision token the owner's Approve or Send back must name, so a resubmission makes an earlier decision stale. It is
   * a pending decision only: it publishes no fact and wakes nobody (an awaiting_review card is quiet, wake.js). A
   * refusal writes nothing. Answers the own card as readOwn does.
   */
  async function submitOwn({ taskId, review, expectedVersion }) {
    await board.write((doc, at) => {
      checkNoOwnerQuestion(openTaskIn(doc, taskId, expectedVersion))
      return { doc: filedDoc(doc, { id: taskId, status: STATUS.awaitingReview, review }, at) }
    })
    return readOwn({ taskId })
  }

  /**
   * Main's explicit requirement addition (split task B06): append one text entry after the brief in commit order,
   * leaving brief, owner words and note untouched. The card is the target (id); a closed card is TASK_CLOSED. A
   * task with its own Session gets one task-addressed queue fact keyed by the addition id, so only undelivered
   * additions are handed over, in order, and an admitted batch is never sent again. A task awaiting its final
   * review returns to in_progress in this same write and its old review id is refused (L10, board.js appendTask).
   * Returns the addition and the card.
   */
  async function append(args, scope) {
    const done = await board.write((doc, at) => {
      const appended = appendTask(doc, args, at, newId, { scope })
      // An addition is delivered to the task's Session like the manager's message, so the owner's Stop refuses it too.
      if (hasTaskSession(appended.task)) checkNotOwnerStopped(doc, appended.task, 'id')
      return { ...appended, doc: handled(appended.doc, appended.task.id) }
    })
    return { ok: true, revision: done.revision, addition: done.addition, task: taskOut(args.id) }
  }

  /**
   * A task's own requirement addition (split task B06): the task board entry guard has already pinned taskId to
   * the caller's binding (S02), and the write applies the same append rules as main's append. Answers its own
   * card as readOwn does; a refusal writes nothing, so a foreign id reaches no card and no queue record.
   */
  async function appendOwn({ taskId, text, expectedVersion }) {
    await board.write((doc, at) => appendTask(doc, { taskId, text, expectedVersion }, at, newId, { own: true }))
    return readOwn({ taskId })
  }
  /**
   * A task publishing its latest report on its own card (split task U12). The task board entry guard has already pinned
   * taskId to the caller's verified binding (S02 + task-entries.js), so a foreign id writes nothing; the write replaces
   * only that card's previous latestReport (board.js reportTask). Answers its own card as readOwn does.
   */
  /**
   * The task's own Session gives its task up (failures.js giveUp): its manager is told, nothing is closed or stopped.
   * `author`: the calling Agent's id, from the execution. Answers the own card as readOwn does.
   */
  async function giveUpOwn({ taskId, reason, progress }, author) {
    const closing = (task, doc) => closes.closingFor(task.id, { taskSessionId: task.taskSessionId ?? null, generation: task[TASK_SESSION.generationField] ?? TASK_SESSION.firstGeneration }, doc)
    await board.write((doc) => ({ doc: giveUp(doc, { taskId, reason, progress }, author, newId(SCHEDULE.notice.failed), closing) }))
    return { ...readOwn({ taskId }), failure: { cause: FAILURE.cause.giveUp } }
  }
  async function reportOwn({ taskId, text, expectedVersion }) {
    await board.write((doc, at) => reportTask(doc, { taskId, text, expectedVersion }, at))
    return readOwn({ taskId })
  }

  /**
   * A watching task arming its own watch (split task A02): `hook` is the structured definition its own Session submits
   * (a timer or an instant, watches.js OWN_WATCH_KINDS), `author` the calling Agent's id from the execution
   * (task-entries.js), never an argument. One write, in this order: the open card at `expectedVersion` (`stale`,
   * `TASK_CLOSED`), the hook kind, then savedAndArmed: saveWatch's definition checks (title, a positive delay, an
   * instant later than this write's clock), the card's kind (`TASK_KIND_WATCHING`) and the author against the card's
   * binding as it is in this write (`task-not-owned` when it changed while the call waited). Success saves the
   * definition and replaces the card's arm with a new one (its own id, `armed`, the due time armWatch computes); a
   * refusal writes nothing, so no definition is left without its arm. Answers the own card as readOwn does, its
   * `watch` carrying the arm's id, state and due time.
   */
  async function watchOwn({ taskId, hook, expectedVersion }, author) {
    await board.write((doc, at) => {
      openTaskIn(doc, taskId, expectedVersion)
      checkOwnWatch(hook)
      return { doc: savedAndArmed(doc, { taskId }, hook, at, author).doc }
    })
    return readOwn({ taskId })
  }

  function resolveTarget(target) {
    const connected = sessions.targets().filter((item) => item.state === HOST.targetConnected)
    if (target === undefined) {
      if (connected.length !== 1) throw refusal(CODE.targetAmbiguous, WORKER.targetField)
      return connected[0]
    }
    if (typeof target !== 'string') invalid(WORKER.targetField)
    const found = sessions.targets().find((item) => item.targetId === target || item.name === target)
    if (!found || found.state !== HOST.targetConnected) throw targetUnavailable()
    return found
  }

  /**
   * W02: `target` (`{targetId, endpointEpoch}`) unchanged while its epoch is still the target's current one (connected
   * or not: a reconnect keeps the epoch), else `TARGET_UNAVAILABLE`. The task port's attach takes exactly the epoch that
   * started the session, never the target resolved again by id, by name or as the only connected one: a replacement
   * endpoint may hold a session of the same id, and a membership read there proves nothing about the start.
   */
  function currentEpoch(target) {
    if (!sessions.targets().some((item) => item.targetId === target.targetId && item.endpointEpoch === target.endpointEpoch)) throw targetUnavailable()
    return target
  }

  /**
   * taskboard_attach's rules, the one copy (contract §3.1): the open task at the caller's version, then the attach itself
   * (tasks.js: the worker's one live binding, the procedure step claim). Pure: it answers the next document and keeps
   * nothing, so the task port's pre-check can run it on a snapshot and drop the result.
   */
  function attachedDoc(doc, claim, expectedVersion, at, scope) {
    if (scope !== undefined) taskInScope(doc, claim.taskId, 'taskId', scope)
    const openTask = openTaskIn(doc, claim.taskId, expectedVersion)
    if (isScheduledWatch(openTask)) throw refusal(CODE.watchNotAttachable, 'taskId')
    // A close still owns its worker until stop/release finishes, even after detachment.
    return attach(doc, claim, { at, newId, closing: closes.owns(claim) })
  }

  /** A worker session id as taskboard_attach accepts it; anything else is refused on `sessionId`. */
  function checkSessionId(sessionId) {
    if (typeof sessionId !== 'string' || !HOST.sessionIdPattern.test(sessionId)) invalid(WORKER.sessionField)
  }

  /** taskboard_attach: the worker on the target `args.target` names (id or name; the only connected one when absent). */
  async function attachSession(args, scope) {
    if (!isRecord(args)) invalid()
    checkSessionId(args.sessionId)
    const guardTask = typeof args.taskId === 'string' ? store.read().tasks.find((task) => task.id === args.taskId) : undefined
    if (isScheduledWatch(guardTask)) throw refusal(CODE.watchNotAttachable, 'taskId')
    if (scope !== undefined) {
      // A scoped caller's foreign/missing task and a worker already bound to another task are refused before
      // resolveTarget/refresh reaches the connector or managed-session service.
      const doc = store.read()
      taskInScope(doc, args.taskId, 'taskId', scope)
      const target = resolveTarget(args.target)
      const key = sessionKey({ targetId: target.targetId, endpointEpoch: target.endpointEpoch, sessionId: args.sessionId })
      const bound = activeBindings(doc).find((binding) => sessionKey(binding) === key)
      if (bound !== undefined && bound.taskId !== args.taskId) throw refusal(CODE.sessionAlreadyBound, WORKER.sessionField)
      return attachOn(target, args, scope)
    }
    return attachOn(resolveTarget(args.target), args)
  }

  /**
   * No work session joins a stopped task through a guarded start: one already starting when the stop came is refused here,
   * inside the attach's own write, and core then stops and releases it. The stop itself reaches those attached before it.
   */
  function checkStartable(doc, taskId) {
    if (isStopped(doc, taskId)) throw refusal(CODE.taskStopped, WORKER.taskField, undefined, { hint: EXCHANGE_TEXT.stoppedStart })
  }
  /** The attach of `args.sessionId` on the one target epoch `target` (`{targetId, endpointEpoch}`), already resolved. */
  async function attachOn(target, args, scope, guardedStart = false) {
    // A fresh, complete read proves the session exists there and is managed by this Fishball.
    if (!await sessions.refresh(target.targetId, target.endpointEpoch)) throw targetUnavailable()
    // Only that read's own listing proves membership; a title cached from an earlier read never does.
    const title = sessions.memberTitle(target.targetId, target.endpointEpoch, args.sessionId)
    // Absent from a complete list proves it is not managed here; absent from a full page proves nothing.
    if (title === undefined) throw refusal(sessions.complete(target.targetId, target.endpointEpoch) ? CODE.sessionNotManaged : CODE.targetUnavailable, WORKER.sessionField)
    return board.write((doc, at) => {
      // W02: the epoch may have been replaced while the read was awaited or this write waited its turn. A binding is
      // written only on an epoch that is still current, so a read of the old epoch never binds on its replacement.
      currentEpoch(target)
      if (guardedStart) checkStartable(doc, args.taskId)
      const claim = { taskId: args.taskId, targetId: target.targetId, endpointEpoch: target.endpointEpoch, sessionId: args.sessionId, title, stepId: args.stepId }
      const done = attachedDoc(doc, claim, args.expectedVersion, at, scope)
      return {
        doc: done.doc, bindingId: done.binding.bindingId, stepId: done.binding.stepId ?? null, from: done.from, to: done.to,
        sessionState: sessions.stateOf(target.targetId, target.endpointEpoch, args.sessionId),
      }
    })
  }

  /** A task port method: a refusal resolves as taskboard_attach's own refusal value (tools.js), never a rejection. */
  const portMethod = (work) => async (args) => {
    try {
      if (!isRecord(args)) invalid()
      return await work(args)
    } catch (error) { return refusalValue(error) }
  }

  // Check both ends inside the writer: concurrent assignments must see the last committed pair.
  // Like everAttached, identity is host bookkeeping, not a user edit or a procedure claim.
  function bindTaskSession({ taskId, taskSessionId }) {
    if (!nonblank(taskSessionId)) invalid(TASK_SESSION.field)
    return board.write((doc, at) => {
      const owner = ownerOf(doc, taskSessionId)
      if (owner && owner.id === taskId) {
        const next = markHandoffBound(doc, taskId, taskSessionId, at)
        return next === doc ? {} : { doc: next }
      }
      // Closed cards retain their pair but can be pruned in this very commit.
      const task = openTaskIn(doc, taskId)
      if (isScheduledWatch(task)) throw refusal(CODE.watchNoTaskSession, TASK_SESSION.field)
      if (task.taskSessionId != null || owner) throw refusal(CODE.sessionAlreadyBound, TASK_SESSION.field)
      // S04a: the journal records the binding in the same write, so a restart after binding knows it was reached.
      const next = markHandoffBound(doc, taskId, taskSessionId, at)
      return { doc: { ...withTask(next, task, { ...task, taskSessionId }) } }
    })
  }

  /**
   * A Project session's worker calls (core's Project work tools) name the caller's Project as `projectId`: the task must
   * then be a direct task of exactly that Project, read inside the same check, attach write or binding read, so a task
   * moved away meanwhile is refused task-not-in-project before any binding is written. Absent (main's and a task's
   * calls), nothing is scoped, as before. Any other value is invalid-input on `projectId`, never an unscoped call.
   */
  function portScope(projectId) {
    if (projectId === undefined) return undefined
    if (!nonblank(projectId)) invalid(WORKER.projectField)
    return Object.freeze({ role: HOST.role.project, projectId })
  }

  /** The card with `taskId` as the board is now, or undefined: the port's synchronous lookups by task. */
  const taskById = (taskId) => store.read().tasks.find((task) => task.id === taskId)
  /**
   * The host port keeps ordinary session ownership separate from guarded remote starts:
   * - check: the attach rules against the board as it is now, with no session yet; the next document is dropped, so it
   *   writes nothing (no binding, step claim, opened procedure, version or activity) and reserves nothing;
   * - attach: taskboard_attach's attach for the started session, on exactly the start's target epoch (`currentEpoch`,
   *   W02): it re-reads that epoch's sessions like any other attach, and refuses `TARGET_UNAVAILABLE` once the epoch
   *   is not the target's current one, before any read.
   */
  const taskPort = Object.freeze({
    bindTaskSession: portMethod(bindTaskSession),
    taskSessionIdFor: (taskId) => taskById(taskId)?.taskSessionId ?? null,
    taskIdForSession: (taskSessionId) => nonblank(taskSessionId) ? ownerOf(store.read(), taskSessionId)?.id ?? null : null,
    feedbackAnswered: portMethod(feedbackAnswered),
    /** The owner sent that task's Session the answers to its cards: whatever Stop holds it is lifted, as their message there does (index.js onResume). */
    ownerContinued: portMethod(async ({ taskId, sessionId }) => {
      const resumed = boundTask(store.read(), taskId, sessionId) !== undefined && isStopped(store.read(), taskId)
      await board.write((doc) => taskResumed(doc, taskId, sessionId))
      return { ok: true, resumed }
    }),
    /**
     * Q04 + L00: what core re-reads before each hand-over to a task's Session (contracts `TaskStanding`): its committed
     * Session binding, its generation, whether a whole-task close is in flight (`closing`, marked after the close's
     * qualification check and before its first asynchronous stop) and whether it still takes deliveries (`open`: false
     * while closing, done or dropped). A step's close leaves the task open. Synchronous like the session lookups above;
     * reads only; null for an unknown task.
     */
    taskStanding(taskId) {
      const doc = store.read()
      const task = doc.tasks.find((item) => item.id === taskId)
      if (task === undefined) return null
      const standing = { taskSessionId: task.taskSessionId ?? null, generation: task[TASK_SESSION.generationField] ?? TASK_SESSION.firstGeneration }
      const closing = closes.closingFor(taskId, standing, doc)
      return { ...standing, open: !isClosed(task) && !closing, closing, ...(isStopped(doc, taskId) || scheduler.stopping?.(task.taskSessionId) === true ? { stopped: true } : {}) }
    },
    /**
     * PS1: the task's committed Project id now (p_default for Default/legacy tasks), null for an unknown task.
     * Core's wake recipients re-read this at hand-over (taskAcceptable), so a task-stamped Project fact is
     * accepted only while the task still belongs to that Project. Kept beside taskStanding instead of adding
     * a field there so the existing Q04/L08 standing shape stays exactly {taskSessionId, generation, open, closing}.
     */
    taskProjectId: (taskId) => taskById(taskId)?.project_id ?? null,
    /**
     * C05: the card's current title, or null for an unknown task. Core reads it when a task's card round is sent, to
     * name the task in main's silent copy of that question and answer. Synchronous and read-only, like the lookups above.
     */
    taskTitle: (taskId) => taskById(taskId)?.title ?? null,
    /**
     * S04a: core verified that the first brief was admitted in the bound Session's history (`messageId`, same
     * generation source/content). Settles that item of the handoff journal; a repeat or another pair writes nothing.
     */
    briefAdmitted: portMethod(async ({ taskId, sessionId, messageId }) => {
      if (!nonblank(taskId) || !nonblank(sessionId) || !nonblank(messageId)) invalid('messageId')
      return board.write((doc, at) => markBriefAdmitted(doc, { taskId, sessionId, messageId, at }))
    }),
    check: portMethod(async ({ taskId, stepId, projectId }) => {
      checkStartable(store.read(), taskId)
      attachedDoc(store.read(), { taskId, stepId }, undefined, now(), portScope(projectId))
      return { ok: true }
    }),
    attach: portMethod(async ({ taskId, stepId, targetId, endpointEpoch, sessionId, projectId }) => {
      checkSessionId(sessionId)
      const done = await attachOn(currentEpoch({ targetId, endpointEpoch }), { taskId, stepId, sessionId }, portScope(projectId), true)
      return { ok: true, bindingId: done.bindingId }
    }),
    /**
     * A task's follow-up on a worker (W01): only that task's active binding of exactly this worker on exactly this
     * target epoch, read from the board as it is now, before core sends anything. Every other case is one code, so a
     * task learns nothing about another task's workers. The call's step must be the binding's own: a binding on a step
     * needs that step named on every call (owner, 2026-12-18), and a binding without one takes none (absent or null).
     * An `order` (new work for the worker) is refused while the task is stopped, as a start is; reading, stopping and
     * releasing it is not.
     */
    workSession: portMethod(async ({ taskId, stepId, targetId, endpointEpoch, sessionId, projectId, order }) => {
      // Without a task id activeBindings would answer every task's bindings.
      if (typeof taskId !== 'string') invalid(WORKER.taskField)
      const scope = portScope(projectId)
      if (scope !== undefined) taskInScope(store.read(), taskId, WORKER.taskField, scope)
      checkSessionId(sessionId)
      const key = sessionKey({ targetId, endpointEpoch, sessionId })
      const binding = activeBindings(store.read(), taskId).find((item) => sessionKey(item) === key)
      if (binding === undefined) throw refusal(CODE.workSessionNotBound, WORKER.sessionField)
      const boundStep = binding.stepId ?? null
      if ((stepId ?? null) !== boundStep) throw refusal(CODE.workSessionNotBound, WORKER.stepField)
      if (order === true) checkStartable(store.read(), taskId)
      return { ok: true, bindingId: binding.bindingId, stepId: boundStep }
    }),
    /**
     * The task that owns a worker (W03): the one active binding of exactly this worker on exactly this target epoch
     * (a worker key has at most one, tasks.js attach), read from the board as it is now, or null. Core routes each
     * connector event a worker raises to that task's own Session by it. Synchronous like the session lookups above,
     * since core asks it on its delivery path; malformed arguments answer null, as an unbound worker does.
     */
    workOwner(args) {
      if (!isRecord(args)) return null
      const key = sessionKey(args)
      const binding = activeBindings(store.read()).find((item) => sessionKey(item) === key)
      return binding === undefined ? null : { taskId: binding.taskId, stepId: binding.stepId ?? null, bindingId: binding.bindingId }
    },
    /** PS1-WORKER: the task that held a worker no task holds now, for its late events (contracts `lastWork`). */
    lastWork(args) {
      if (!isRecord(args)) return null
      if (![args.targetId, args.endpointEpoch, args.sessionId].every(nonblank)) return null
      const doc = store.read()
      const key = sessionKey(args)
      const mine = doc.bindings.filter((item) => item.sessionId === args.sessionId && doc.tasks.some((task) => task.id === item.taskId))
      const here = mine.filter((item) => item.targetId === args.targetId)
      // A DSH removed in Fishball's settings and added again is another target there, though its sessions are the same ones.
      // Only a target that is gone, while the asking one is listed, can have become it.
      const listed = new Set(sessions.targets().map(({ targetId }) => targetId))
      const known = here.length > 0 || !listed.has(args.targetId) ? here : mine.filter((item) => !listed.has(item.targetId))
      const ended = known.filter((item) => !isActive(item) && sessionKey(item) === key)
      // The DSH's address changed (a new epoch) while the session itself went on: the binding under the old one tells whose
      // work it is, whether or not the board has closed it yet. It gives nobody control back (workOwner stays exact).
      const candidates = ended.length > 0 ? ended : known.filter((item) => item.endpointEpoch !== args.endpointEpoch)
      const when = (item) => item.endedAt ?? item.attachedAt
      const last = candidates.reduce((newest, item) => (newest === undefined || when(item) >= when(newest) ? item : newest), undefined)
      return last === undefined ? null : { taskId: last.taskId, stepId: last.stepId ?? null, bindingId: last.bindingId, endedAt: when(last) }
    },
  })

  async function detachSession(args, scope) {
    if (!isRecord(args)) invalid()
    if (typeof args.bindingId !== 'string') invalid('bindingId')
    // A stop on its way to this worker lands before the worker can be handed to another task (task-lead.js).
    const stopping = lead.settled(args.taskId)
    if (stopping !== undefined) await stopping
    return board.write((doc, at) => {
      if (scope !== undefined) taskInScope(doc, args.taskId, 'taskId', scope)
      else taskIn(doc, args.taskId)
      const next = closeBindings(doc, (binding) => binding.bindingId === args.bindingId && binding.taskId === args.taskId, END_REASON.detached, at)
      // A step's last session leaving is a gate (rule 0b) in this commit, not an error.
      return { doc: settleProcedure(next, args.taskId, at), closed: next !== doc }
    })
  }

  /**
   * Fishball's taskboard_update: a change to done or dropped is a close (closeApplying); filing a review needs every
   * worker verified idle; an arm is the watching card's own Session's (A02), so main's is refused before the write.
   */
  async function updateTaskTool(args, exec, scope) {
    const author = exec?.agent?.id
    // Refuse a foreign/missing task before any arm check or close preparation; the scope is checked again in the write.
    if (scope !== undefined && isRecord(args) && typeof args.id === 'string') taskInScope(store.read(), args.id, 'id', scope)
    // Likewise the task itself is handed to another manager only after its present manager's stop has landed.
    const stopping = isRecord(args) && Object.hasOwn(args, 'project_id') ? lead.settled(args.id) : undefined
    if (stopping !== undefined) await stopping
    const runtime = watchNow()
    const target = isRecord(args) && typeof args.id === 'string' ? store.read().tasks.find((task) => task.id === args.id) : undefined
    if (runtime && target !== undefined) {
      // A v2 watch payload on a legacy watching card is an explicit conversion, never a silent reinterpretation.
      if (target.kind === TASK_KIND.watching && !isScheduledWatch(target) && Object.hasOwn(args, 'watch')
        && isRecord(args.watch) && args.watch.schema === 2) {
        return runtime.convert(args, { scope })
      }
      // Scheduled watch edits (watch definition, title, note) go through the coordinator's Host-first flow.
      if (isScheduledWatch(target) && args.status !== STATUS.dropped && !Object.hasOwn(args, 'project_id')) {
        return runtime.edit(args, { scope })
      }
    }
    checkUpdateArm(store.read(), args, author)
    const apply = (doc, at) => ({ doc: filedDoc(doc, args, at, author, scope) })
    const closing = isRecord(args) && CLOSED_STATUSES.includes(args.status) && typeof args.id === 'string'
      && store.read().tasks.some((task) => task.id === args.id && task.status !== args.status)
    if (!closing) {
      const done = await board.write(apply)
      if (runtime) await runtime.onTaskChanged?.(args.id, { action: 'update' })
      return { ...done, task: taskOut(args.id) }
    }
    // Refused in the commit (the task changed meanwhile): the sessions' handling stands and the notice names it.
    const done = await closes.closeApplying({
      taskId: args.id, reason: CLOSE.reason.fishball, endReason: END_REASON.closed, noticePrefix: SCHEDULE.notice.close, apply, notice: closeNotice,
      source: args.status === STATUS.dropped ? CLOSE_SOURCE.toolDrop : CLOSE_SOURCE.toolDone,
      // L09: persist the validated update as the close's decision before its first stop so recovery can apply it.
      intent: toolUpdateIntent(args),
    })
    if (runtime) await runtime.onTaskChanged?.(args.id, { action: args.status === STATUS.dropped ? 'drop' : 'close' })
    return {
      ok: true, revision: done.revision, task: taskOut(args.id), sessions: sessionsOut(done.results),
      ...(done.taskSession === undefined ? {} : { taskSession: done.taskSession }),
    }
  }

  async function settings(body) {
    const keys = isRecord(body) ? Object.keys(body) : []
    if (keys.length !== 1) invalid()
    const [key] = keys
    const value = body[key]
    if (key === ROUTE.settingKeys.updaterModel) {
      // Only a model this DSH can call now (model.js modelRoute) may be picked; none picked turns auto-update off.
      if (value !== null && !await model.has(value)) invalid(key)
      return board.write((doc) => ({ doc: { ...doc, updater: { model: value } } }))
    }
    if (key === ROUTE.settingKeys.resume && value === true) return board.write(unpaused)
    return invalid(key)
  }

  /**
   * One commit's definition and arm: `definition` saved (saveWatch) and, with `args.taskId`, that watching card armed
   * with it by `author` (board.js armWatchingTask, whose updateTask holds A02's author rule). A refusal throws, so the
   * write saves neither.
   */
  function savedAndArmed(doc, args, definition, at, author) {
    const saved = saveWatch(doc, definition, { at, newId, maxHooks: limits().watchHooks })
    const armed = armWatchingTask(saved.doc, args, saved.hook, at, newId, author)
    return { doc: withTasks(saved.doc, armed.doc.tasks, { at }), hook: saved.hook, task: armed.task }
  }

  /**
   * taskboard_write_watch_hook's commit (the subagent has written `output`): the hook saved and, with `args.taskId`, that
   * watching task re-armed in the same commit, which only its own task Session (`author`) may (A02; main's call is
   * refused before its subagent starts, checkWatchHook); any refusal saves nothing. It creates no task (taskboard_add
   * does, A01).
   */
  async function saveWatchHook(args, output, isCurrent, author) {
    const done = await board.write((doc, at) => {
      if (!isCurrent()) throw refusal(CODE.notManager)
      const { doc: next, hook, task } = savedAndArmed(doc, args, output, at, author)
      return { doc: next, hook: publicWatch(hook), taskId: task?.id }
    })
    const { taskId, ...result } = done
    return { ...result, ...(taskId === undefined ? {} : { task: taskOut(taskId) }) }
  }

  /**
   * taskboard_add: the batch is committed first. With automatic task sessions switched off (`taskSessions`
   * false) that is all: no reserve/ensure, journal, handoff or tasks folder, and each created
   * card answers `handoff: {ok: false, code: 'task-sessions-disabled'}`. With the setting on (the default), each created
   * card is handed off to its own Session (handoff.js, split tasks S04/S04a). `options.requestId` is the
   * host-stable identity of this request (the tool's call id): replaying the same request finds the journaled
   * cards, creates none, and retries only the items whose handoff is not yet admitted. Without core's
   * `reserve`/`ensure` members it falls back to S04's one-shot `create` handoff. `ownerWords`: the host's
   * snapshot for this call (owner-words.js).
   * A scheduled watching card never gets a task Session, so it has no journal item; a mixed batch is journaled like any
   * other, its watching cards answering `scheduled-watch`.
   */
  async function add(args, ownerWords, options = {}) {
    const scope = options?.scope
    const runtime = watchNow()
    const watchOptions = runtime?.sourceOptions?.() ?? {}
    // A replayed request is answered from its receipt before anything is validated again or the setting is read.
    const replayed = nonblank(options?.requestId) && handoffRecordOf(store.read(), options.requestId) !== undefined
    let addCards = (doc, at) => addTasks(doc, args, at, newId, limits().openTasks, ownerWords, scope, watchOptions)
    const watching = !replayed && Array.isArray(args?.tasks) && args.tasks.some((item) => isRecord(item) && item.kind === TASK_KIND.watching)
    if (watching) {
      // Validate the whole batch and pre-resolve the Watch preset before any board or Host write.
      const initial = store.read()
      const preview = addCards(initial, now())
      if (!runtime) throw refusal(CODE.unavailable, 'watch')
      await runtime.precheckPreset()
      const addAgain = addCards
      addCards = (doc, at) => (doc === initial ? { doc: preview.doc, project: preview.project, created: preview.created } : addAgain(doc, at))
    }
    const scheduledIn = (doc, created) => new Set(created.filter((card) => isScheduledWatch(doc.tasks.find((task) => task.id === card.id))).map((card) => card.id))
    /** The batch's answer: a scheduled watch never gets a task session; every other card answers its own handoff. */
    const answer = (done, handoffOf) => {
      const doc = store.read()
      const scheduled = scheduledIn(doc, done.created)
      return {
        ok: true, revision: doc.revision, project: done.project,
        created: done.created.map((card, position) => ({ ...card, handoff: scheduled.has(card.id) ? { ok: false, code: HANDOFF.code.scheduled } : handoffOf(card, position) })),
      }
    }
    /** Commit the cards; the scheduled watches of a batch committed now (not a replay) then get their Host schedules. */
    const commit = async (write) => {
      const done = await board.write(write)
      if (watching && done.replayed !== true) await runtime.activateCreated([...scheduledIn(store.read(), done.created)])
      return done
    }
    // Switched off: the cards only. No reserve/ensure, no journal, no handoff and no tasks folder.
    if (!replayed && !splitTaskSessions()) return answer(await commit(addCards), disabledHandoff)
    const member = instance()?.[HANDOFF.member]
    if (typeof member?.reserve !== 'function' || typeof member?.ensure !== 'function') {
      const done = await commit(addCards)
      const scheduled = scheduledIn(store.read(), done.created)
      const led = done.created.filter((card) => !scheduled.has(card.id))
      const handoffs = await handOff(store, instance(), led)
      return answer(done, (card) => handoffs[led.indexOf(card)])
    }
    const requestId = nonblank(options?.requestId) ? options.requestId : newId(ID.handoffRequest)
    const done = await commit((doc, at) => {
      if (scope !== undefined && !doc.projects.some((project) => project.id === scope.projectId)) throw refusal(CODE.projectNotOwned, 'project')
      const existing = handoffRecordOf(doc, requestId)
      if (existing !== undefined) {
        // A replay is the same Project's request only: another Project's request identity reveals nothing.
        if (scope !== undefined && existing.project?.id !== scope.projectId) throw refusal(CODE.projectNotOwned, 'project')
        return { request: existing, created: existing.created, project: existing.project, replayed: true }
      }
      const added = addCards(doc, at)
      const scheduled = scheduledIn(added.doc, added.created)
      const sessions = instance()?.[HANDOFF.member]
      if (typeof sessions?.reserve !== 'function') throw refusal(CODE.unavailable)
      const reservations = added.created.map((card, position) => {
        if (scheduled.has(card.id)) return undefined
        const reserved = sessions.reserve({ requestId, position })
        if (!nonblank(reserved?.sessionId)) throw refusal(CODE.unavailable)
        return reserved
      })
      const record = newHandoffRequest({
        requestId, at, project: added.project, created: added.created,
        tasks: added.doc.tasks, reservations,
      })
      const handoffs = pruneHandoffs([...handoffRecords(doc), record])
      return { doc: { ...added.doc, handoffs }, project: added.project, created: added.created, request: record }
    })
    // A replay finishes what was interrupted; it answers a recorded failure as it stands, without another try.
    const open = (item) => !isStartFailed(item)
    const ran = done.request.items.filter(open)
    const results = await handoffs.run(requestId, open)
    return answer(done, (_card, position) => {
      const item = done.request.items.find((entry) => entry.position === position)
      if (item !== undefined && !open(item)) return { ok: false, code: item.lastError }
      const result = results[ran.indexOf(item)] ?? { ok: false, code: HANDOFF.code.failed }
      return result.ok === true ? { ok: true, taskSessionId: item.sessionId } : { ok: false, code: result.code }
    })
  }

  /**
   * Finish the journaled handoffs an interruption left open (split task S04a): called on attach at cold start and safe any
   * time. One recorded as failed is never run here (owner, 2026-12-22): its manager is told once and starts it again.
   */
  async function recoverHandoffs() {
    if (typeof instance()?.[HANDOFF.member]?.ensure !== 'function') return []
    // A Session its manager started (task-lead.js) is finished whatever the automatic setting says now.
    const automatic = splitTaskSessions()
    const wanted = (item) => !isStartFailed(item) && (automatic || item.onDemand === true)
    const untold = (record) => record.items.filter((item) => isStartFailed(item) && item.toldAt === undefined)
    if (handoffRecords(store.read()).some((record) => untold(record).length > 0)) {
      await board.write((doc, at) => ({
        doc: handoffRecords(doc).reduce((next, record) => untold(record).reduce((told, { position }) => tellStartFailure(told, { requestId: record.requestId, position, at }), next), doc),
      }))
    }
    const pending = handoffRecords(store.read()).filter((record) => handoffIncomplete(record) && record.items.some(wanted)).map((record) => record.requestId)
    return Promise.all(pending.map((requestId) => handoffs.run(requestId, wanted)))
  }

  /**
   * Main's guarded coordinator message to a non-Default Project's Project session (design §3.2, Q4).
   * Resolves the Project selector on the committed board, refuses Default/unknown/unavailable/archived,
   * then delegates the durable queue write to core's projectSessions.message with the host tool call id
   * as its deterministic messageId (one idempotent occurrence per call). Commits no board change.
   */
  async function projectMessage(args, options = {}) {
    if (!isRecord(args)) invalid()
    checkFields(args, PROJECT_MESSAGE.args)
    if (!nonblank(args.project)) invalid('project')
    if (!nonblank(args.text)) invalid('text')
    const doc = store.read()
    const project = resolveProject(doc, args.project, 'project', projection(doc))
    if (project.id === PROJECT.defaultId) throw refusal(CODE.defaultProject, 'project')
    const sessionId = boundProjectSessionId(project)
    const delivered = PROJECT_MESSAGE.delivered.includes(project.projectHandoff?.state)
    if (!nonblank(sessionId) || project.projectSessionStatus !== PROJECT.session.status.active || !delivered) {
      throw refusal(CODE.projectSessionUnavailable, 'project')
    }
    const capability = instance()?.[HOST.projectSessions]
    if (projectArchived(project)) throw refusal(CODE.projectArchived, 'project')
    if (typeof capability?.message !== 'function') throw refusal(CODE.projectSessionUnavailable)
    const request = { projectId: project.id, text: args.text, ...(nonblank(options.messageId) ? { messageId: options.messageId } : {}) }
    let answer
    try { answer = await capability.message(request) } catch (error) {
      const code = canonicalProjectCode(typeof error?.code === 'string' && error.code !== '' ? error.code : CODE.unavailable)
      throw refusal(code, error?.field)
    }
    if (!isRecord(answer) || answer.ok !== true) {
      const code = canonicalProjectCode(typeof answer?.code === 'string' && answer.code !== '' ? answer.code : CODE.unavailable)
      throw refusal(code, answer?.field)
    }
    const nextDoc = store.read()
    return {
      ok: true, project: projection(nextDoc).ref(project.id),
      sessionId: answer.sessionId ?? sessionId, state: answer.state ?? PROJECT_MESSAGE.state.queued,
    }
  }

  function setZone(zone) {
    if (!isTimeZone(zone) || zone === store.read().timeZone || !store.canWrite()) return
    void store.change((doc) => (doc.timeZone === zone ? {} : { doc: { ...doc, timeZone: zone } })).catch(() => {})
  }

  const lead = createTaskLead({ store, board, handoffs, instance, taskOut })

  // The core board port is one object: task-session members plus the Project-session members (contracts FishballBoardPort).
  const boardPort = Object.freeze({ ...taskPort, ...projects.projectPort })

  function requireWatch() {
    const runtime = watchNow()
    if (!runtime) throw refusal(CODE.unavailable, 'watch')
    return runtime
  }
  function inspectWatchWithoutRuntime(query) {
    if (!isRecord(query)) return { ok: false, code: CODE.invalidInput }
    const doc = store.read()
    let task
    if (typeof query.taskId === 'string') task = doc.tasks.find((item) => item.id === query.taskId)
    else if (typeof query.watchId === 'string') task = doc.tasks.find((item) => item.kind === TASK_KIND.watching && item.watch?.id === query.watchId)
    else if (typeof query.scheduleId === 'string') task = doc.tasks.find((item) => isScheduledWatch(item) && item.watch.hostSchedule?.scheduleId === query.scheduleId)
    if (!task || task.kind !== TASK_KIND.watching) return { ok: true, detail: null }
    return { ok: true, detail: buildWatchDetailView(task, { now: now(), doc }) }
  }
  const watch = Object.freeze({
    [WATCH_SERVICE_SURFACE.methods.finish]: (request) => {
      const runtime = watchNow()
      return runtime ? runtime.finish(request) : Promise.resolve({ ok: false, code: CODE.unavailable })
    },
    [WATCH_SERVICE_SURFACE.methods.inspect]: async (query) => {
      const runtime = watchNow()
      return runtime ? runtime.inspect(query) : inspectWatchWithoutRuntime(query)
    },
    [WATCH_SERVICE_SURFACE.methods.reconcile]: (request) => {
      const runtime = watchNow()
      return runtime ? runtime.reconcile(request) : Promise.resolve({ ok: false, code: CODE.unavailable })
    },
  })
  const api = Object.freeze({
    view, read, readOwn, taskSession, blockOwn, submitOwn, watchOwn, append, appendOwn, reportOwn, giveUpOwn, setZone, saveWatchHook,
    suggestions: suggestions?.read,
    checkWatchHook: (args, author) => watchHookArgs(store.read(), args, author),
    add, recoverHandoffs, projectMessage,
    /** taskboard_task: the manager's actions on a direct task's own Session (task-lead.js). */
    manageTask: lead.manage,
    /** taskboard_ask_project: the Task's request to its manager, answered with its own card like its other entries. */
    async askProject(args) {
      const { requestId } = await lead.ask(args)
      return { ...readOwn(args), requestId }
    },
    update: updateTaskTool,
    memo: (args) => board.write((doc, at) => changeMemo(doc, args, at, newId)),
    attach: attachSession, detach: detachSession, settings, taskPort: boardPort,
    watch,
    [WATCH_SERVICE_SURFACE.owner.pause]: (body, scope) => requireWatch().pause(body, { scope }),
    [WATCH_SERVICE_SURFACE.owner.resume]: (body, scope) => requireWatch().resume(body, { scope }),
    [WATCH_SERVICE_SURFACE.owner.convert]: (body, scope) => requireWatch().convert(body, { scope }),
    ...reviews, ...procedures, ...projects, ...exchanges,
    recoverClose: closes.recover,
  })
  self = api
  return api
}
