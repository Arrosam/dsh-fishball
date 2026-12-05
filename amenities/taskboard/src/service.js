/**
 * The board's operations, shared by Fishball's tools (tools.js) and the owner's routes (routes.js),
 * so both enforce one set of rules (contract §3–§4). Each write runs under the store's writer with
 * the observed session states, then asks the scheduler to evaluate the affected edge. The task
 * operations live here; the closes, the owner's decisions, procedures and Projects are their own
 * services (close-service.js, review-service.js, procedure-service.js, project-service.js), each given
 * only the interfaces it needs: the board Store, the session Inventory, the SessionControl.
 */
import { CLOSE, END_REASON } from './constants/closes.js'
import { HOST, ROUTE } from './constants/host.js'
import { SCHEDULE } from './constants/scheduling.js'
import { CLOSED_STATUSES, STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { addTasks, changeMemo, readArgs, updateTask } from './board.js'
import { invalid, isRecord, refusal } from './input.js'
import { isTimeZone } from './time-zone.js'
import { boardStore, newId, openTaskIn, sessionsOut, taskIn, unpaused } from './board-context.js'
import { attach, closeBindings, sessionsOf, settleProcedure, withTasks, zoneOf } from './tasks.js'
import { closeNotice } from './close.js'
import { boardView } from './view.js'
import { workersRefusal } from './reviews.js'
import { resolveProject } from './projects.js'
import { createSessionControl } from './session-control.js'
import { createCloseService } from './close-service.js'
import { createReviewService } from './review-service.js'
import { createProcedureService } from './procedure-service.js'
import { createProjectService } from './project-service.js'

/**
 * @param deps.store, deps.sessions (sessions.js: the Inventory), deps.stateOf(binding) (the observed state),
 *   deps.scheduler, deps.instance() (the bound core), deps.model (model.js), deps.now.
 */
export function createService({ store, sessions, stateOf, scheduler, instance, model, now }) {
  const board = boardStore({ store, scheduler, now })
  const timeZone = (doc = store.read()) => zoneOf(doc)
  const sessionsFor = (doc) => (taskId) => sessionsOf(doc, taskId, stateOf)

  function view({ taskIds, project } = {}) {
    const doc = store.read()
    return boardView(doc, {
      stateOf, now: now(), timeZone: timeZone(doc), targets: sessions.targets(), listed: sessions.listed(),
      managerSessionId: instance()?.manager?.sessionId?.(), taskIds, project,
    })
  }
  const taskOut = (taskId) => view({ taskIds: [taskId] }).tasks[0]

  const closes = createCloseService({ board, control: createSessionControl(instance), scheduler })
  const reviews = createReviewService({ board, inventory: sessions, closes, sessionsFor, stateOf, taskOut })
  const procedures = createProcedureService({ board, closes, sessionsFor, taskOut })
  const projects = createProjectService({ board, closes, scheduler })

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
    return board.write((doc, at) => {
      const task = openTaskIn(doc, args.taskId, args.expectedVersion)
      const claim = { taskId: task.id, targetId: target.targetId, endpointEpoch: target.endpointEpoch, sessionId: args.sessionId, title, stepId: args.stepId }
      // A close still owns its worker until stop/release finishes, even after detachment.
      const done = attach(doc, claim, { at, newId, closing: closes.owns(claim) })
      return {
        doc: done.doc, bindingId: done.binding.bindingId, stepId: done.binding.stepId ?? null, from: done.from, to: done.to, unstaffed: done.unstaffed,
        sessionState: sessions.stateOf(target.targetId, target.endpointEpoch, args.sessionId),
      }
    })
  }

  function detachSession(args) {
    if (!isRecord(args)) invalid()
    if (typeof args.bindingId !== 'string') invalid('bindingId')
    return board.write((doc, at) => {
      taskIn(doc, args.taskId)
      const next = closeBindings(doc, (binding) => binding.bindingId === args.bindingId && binding.taskId === args.taskId, END_REASON.detached, at)
      // A step's last session leaving is a gate (rule 0b) in this commit, not an error.
      return { doc: settleProcedure(next, args.taskId, at), closed: next !== doc }
    })
  }

  /**
   * Fishball's taskboard_update. A change to done or dropped is a close (close-service.js
   * closeApplying): its sessions are stopped, detached and released, even while they run or wait;
   * the update is checked before any stop and applied again in the detach commit. Filing a review
   * needs every current worker verified idle. Any other change, a move included, is one ordinary write.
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
      const done = await board.write(apply)
      return { ...done, task: taskOut(args.id) }
    }
    // Refused in the commit (the task changed meanwhile): the sessions' handling stands and the notice names it.
    const done = await closes.closeApplying({
      taskId: args.id, reason: CLOSE.reason.fishball, endReason: END_REASON.closed, noticePrefix: SCHEDULE.notice.close, apply, notice: closeNotice,
    })
    return { ok: true, revision: done.revision, task: taskOut(args.id), sessions: sessionsOut(done.results) }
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
      return board.write((doc) => ({ doc: { ...doc, updater: { model: value } } }))
    }
    if (key === ROUTE.settingKeys.resume && value === true) return board.write(unpaused)
    return invalid(key)
  }

  /** The owner's page tells its IANA zone; a valid new one is stored (it buckets the daily maximum). */
  function setZone(zone) {
    if (!isTimeZone(zone) || zone === store.read().timeZone || !store.canWrite()) return
    void store.change((doc) => (doc.timeZone === zone ? {} : { doc: { ...doc, timeZone: zone } })).catch(() => {})
  }

  return Object.freeze({
    stateOf, timeZone, view, read, setZone,
    add: (args) => board.write((doc, at) => addTasks(doc, args, at, newId)),
    update: updateTaskTool,
    memo: (args) => board.write((doc, at) => changeMemo(doc, args, at, newId)),
    attach: attachSession, detach: detachSession, settings,
    ...reviews, ...procedures, ...projects,
    recoverClose: closes.recover,
  })
}
