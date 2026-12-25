/**
 * Fishball's taskboard_project and the owner's Project routes: create/start/list, rename, icon,
 * archive/unarchive, project-session lookup, and the deletion cascade that closes each task as a Drop
 * does and then archives removed Projects' Project sessions before finalizing.
 *
 * PS1 Project lifecycle (docs/design/project-session): create/start commit the Project, its reserved
 * Session id, immutable brief and single handoff record atomically, then run core's reentrant ensure;
 * a failed start leaves the record with start-failed and the same reserved id for an explicit retry (never an
 * automatic one). Default Project is sessionless. Legacy non-default Projects without session/brief refuse session actions
 * (project-session-unavailable) until an explicit start with a complete brief migrates them; nothing is
 * silently minted. Live archive state comes from core/DSH; an archive takes the active sub-Projects along and stops what works
 * in them, and an unarchive brings those back and tells it to go on (project-reclaim.js); neither changes a task's status or card.
 */
import { CLOSE_SOURCE, END_REASON, SESSION_OUTCOME } from './constants/closes.js'
import { HOST } from './constants/host.js'
import { ID, LIMITS } from './constants/persistence.js'
import { ACTIVITY } from './constants/presentation.js'
import { PROJECT } from './constants/projects.js'
import { SCHEDULE } from './constants/scheduling.js'
import { STATUS } from './constants/statuses.js'
import { CODE, canonicalProjectCode } from './constants/transitions.js'
import { checkFields, codePoints, invalid, isRecord, nonblank, refusal, refusalValue, revisedTask } from './input.js'
import { newId, taskIn } from './board-context.js'
import { withActivity, withNotice, withStatus } from './tasks.js'
import { controlSession, sessionOut, stopTaskSession } from './close.js'
import { OWNER_TEXT } from './wake.js'
import { NO_OWNER_WORDS } from './owner-words.js'
import {
  createMainOnly, createProject, changeProjectIcon, withBuiltInIcon, claimOf, deletionScope, projectArgs, projectById, projection, projectName, renameProject, requireSeen, withFreeNames,
} from './projects.js'
import {
  boundProjectSessionId, buildProjectBrief, isLegacyProject, projectBriefBlocks, projectCore, projectHandoffStateOf,
  projectIconId, projectIconOf, projectSessionArchived, projectSessionIdOf, projectSessionRunning, taskSessionRunning, withProjectHandoff,
} from './project-handoff.js'
import { deletionReleased, retried, startFailed, tellNeedsStart, tellUnarchived, unarchiving, withStarted } from './project-start.js'
import {
  archiveRequests, broughtBack, busyTasks, openTasksOf, parentIdOf, requireIdle, takenAlong, unfinishedOf, withArchiveMarks, withArchiveRequest, withDeclined, withFinalStatus, withRestored, withTasksCut, withoutRequests,
} from './project-reclaim.js'
import { isSuspended } from './project-suspend.js'
import { activeBindings } from './tasks.js'
import { serialQueue } from './store.js'
import { drawnFieldsOf, parseProjectSvg, projectIconColor, withDrawnIcon, withoutDrawnIcon } from './project-icon.js'
import { PROJECT_DRAWN } from './constants/projects.js'
import { withoutUnseen } from './constants/unseen.js'

const OWNER_DELETE_ARGS = Object.freeze(['id', 'confirm_token'])
const STOP_REASON = 'Its Project was archived'
const DEFAULT_PROJECT = PROJECT.defaultId
const SESSION_STATE = PROJECT.session.handoff
const SESSION_STATUS = PROJECT.session.status

/** One claimed task's close outcomes, with an interrupted close's ended bindings as `unknown`, on the claim. */
function recordDeleted(doc, taskId, results, at) {
  const claim = doc.deletion
  const handled = new Set(results.map(({ binding }) => binding.bindingId))
  const interrupted = doc.bindings.filter((binding) => binding.taskId === taskId && binding.endedAt !== null && binding.endedAt >= claim.at
    && binding.endReason === END_REASON.dropped && !handled.has(binding.bindingId))
  const outcomes = [...results.map(({ binding, outcome }) => sessionOut(binding, outcome)), ...interrupted.map((binding) => sessionOut(binding, SESSION_OUTCOME.unknown))]
  const next = withActivity(doc, taskId, ACTIVITY.project, PROJECT.activity(claim.project_path), at)
  return { ...next, deletion: { ...claim, closed: [...claim.closed, taskId], sessions: [...claim.sessions, ...outcomes] } }
}

/** The deletion's last commit: its tasks kept in Default Project, its Projects and their procedures removed, the receipt kept. */
function finalizeDeletion(doc, at) {
  const claim = doc.deletion
  const tasks = new Set(claim.task_ids)
  const removed = new Set(claim.project_ids)
  const deleted = {
    operation_id: claim.operation_id, id: claim.id, project_path: claim.project_path, removed_project_ids: claim.project_ids,
    task_ids: claim.task_ids, destination: projection(doc).ref(PROJECT.defaultId), sessions: claim.sessions,
  }
  const told = claim.caller === PROJECT.caller.owner || claim.sessions.some(({ outcome }) => outcome !== SESSION_OUTCOME.released)
  const next = {
    ...doc,
    tasks: doc.tasks.map((task) => (tasks.has(task.id) ? revisedTask(task, { project_id: PROJECT.defaultId }, at) : task)),
    projects: doc.projects.filter((item) => !removed.has(item.id)),
    procedures: doc.procedures.filter((item) => !removed.has(item.project_id)),
    deletion: null,
    deletions: [...doc.deletions, { token: claim.token, deleted }].slice(-LIMITS.deletionReceipts),
  }
  return {
    operationId: claim.operation_id,
    doc: told ? withNotice(next, {
      noticeId: SCHEDULE.notice.close + claim.operation_id, taskIds: [], text: OWNER_TEXT.deleteNotice(deleted), wake: false,
    }) : next,
  }
}

/**
 * A parsed owner Project target body: canonical `projectId` or legacy `id`, exactly one of them, plus
 * the action's own extra keys. Unknown keys are invalid-input before any state is read.
 */
function projectTarget(body, extraKeys = []) {
  if (!isRecord(body)) invalid()
  const hasProjectId = Object.hasOwn(body, 'projectId')
  const hasId = Object.hasOwn(body, 'id')
  if (hasProjectId && hasId) invalid('projectId')
  const field = hasId && !hasProjectId ? 'id' : 'projectId'
  checkFields(body, [field, ...extraKeys])
  if ((!hasProjectId && !hasId) || typeof body[field] !== 'string' || !nonblank(body[field])) invalid(field)
  return { id: body[field], field }
}

export function createProjectService({ board, closes, scheduler, instance, notify, archivedOf, recoverStarts = async () => {} }) {
  // Deletions run one at a time (their own queue; each claim is taken on the close queue).
  const deletions = serialQueue()
  const ensuring = new Map()
  /** The Project Session ids of each archive/unarchive call core has not answered yet, one array per call. */
  const archiving = new Set()
  /** The stops of the last archives that have not ended: a restore waits a while for them, so none lands on work that goes on again. */
  let stopping = Promise.resolve()
  const core = typeof instance === 'function' ? instance : () => instance ?? projectCore()
  /** Archive state is live in core/DSH, not the board document; a frame publish refreshes open pages. */
  const archivedProject = (project) => {
    try {
      const answer = typeof archivedOf === 'function' ? archivedOf(project) : projectSessionArchived(project)
      return answer === true
    } catch { return false }
  }
  /**
   * Whether this Project's Session is being archived or unarchived now. A start let in meanwhile would settle active
   * with its brief blocked by the archive, a state neither Retry start nor unarchive can leave.
   */
  const archiveUnderway = (project) => [...archiving].some((sessionIds) => sessionIds.includes(project.projectSessionId))
  const archivedOrUnderway = (project) => archiveUnderway(project) || archivedProject(project)
  /**
   * Whether `project` rests in the archive. One whose session never bound has none that an archive could take, so it rests with its
   * parent; any other counts by itself, since a sub-Project may be restored alone (the owner, 2026-12-24).
   */
  const atRest = (doc, project) => archivedOrUnderway(project) || (project.parent_project_id !== null && project.id !== DEFAULT_PROJECT
    && boundProjectSessionId(project) === null && atRest(doc, projectById(doc, project.parent_project_id, PROJECT.parentField)))
  /** Publish a fresh board frame after archive-state changes that do not write the board. */
  const publishFrame = () => {
    if (typeof notify !== 'function') return
    try { notify() } catch { /* a frame listener never fails the archive action */ }
  }
  /** The shared start preconditions for main's tool and the owner start route: known, non-Default, not deleting/archived. */
  function startableProject(doc, id, field) {
    const project = projectById(doc, id, field)
    if (project.id === DEFAULT_PROJECT) throw refusal(CODE.defaultProject, field)
    if (claimOf(doc)?.projects.has(project.id)) throw refusal(CODE.projectDeleting)
    if (atRest(doc, project)) throw refusal(CODE.projectArchived, field)
    return project
  }

  function projectSessionsCapability() {
    const current = core()
    try { return current?.[HOST.projectSessions] } catch { return undefined }
  }

  function refusalFrom(error, fallback) {
    const raw = typeof error?.code === 'string' && error.code !== '' ? error.code
      : typeof error === 'string' && error !== '' ? error : fallback
    // Mark a typed core Project-session refusal so routes preserve its code (409 fallback) instead of
    // taskboard's generic unknown-code board-unavailable mapping used by task/card operations.
    return Object.assign(refusal(canonicalProjectCode(raw)), { projectRefusal: true })
  }

  function reserveProject(request) {
    const pss = projectSessionsCapability()
    if (typeof pss?.reserve !== 'function') throw refusal(CODE.projectSessionUnavailable)
    let answer
    try { answer = pss.reserve({ requestId: request.requestId, position: request.position }) } catch (error) {
      throw refusalFrom(error, CODE.projectSessionUnavailable)
    }
    if (!isRecord(answer) || !nonblank(answer.sessionId) || !answer.sessionId.startsWith(PROJECT.session.prefix)) {
      throw refusal(CODE.projectSessionUnavailable)
    }
    return answer
  }

  const projectAnswer = (projectId, handoff) => {
    const doc = board.read()
    const project = doc.projects.find((item) => item.id === projectId)
    if (!project) throw refusal(CODE.projectNotFound, 'projectId')
    return {
      ok: true, revision: doc.revision,
      project: projection(doc).entry(project),
      session: { sessionId: projectSessionIdOf(project), status: project.projectSessionStatus ?? null },
      handoff,
    }
  }

  /** Core ensure's answer must name the same reserved Session and one of queued/admitted. */
  function ensureAnswer(answer, sessionId) {
    if (!isRecord(answer) || answer.sessionId !== sessionId) return undefined
    if (answer.state !== SESSION_STATE.queued && answer.state !== SESSION_STATE.admitted) return undefined
    const admitted = answer.state === SESSION_STATE.admitted
    if (answer.admitted !== undefined && answer.admitted !== admitted) return undefined
    return { admitted, state: answer.state }
  }

  /** Settle a successful ensure: active + queued/admitted (never downgrading an already admitted record). */
  async function settleHandoffSuccess(projectId, sessionId, requestId, state) {
    await board.write((doc) => {
      const project = doc.projects.find((item) => item.id === projectId)
      if (!project || project.projectSessionId !== sessionId || project.projectHandoff?.requestId !== requestId) return {}
      const current = project.projectHandoff
      const nextState = current.state === SESSION_STATE.admitted ? SESSION_STATE.admitted : state
      if (project.projectSessionStatus === SESSION_STATUS.active && current.state === nextState && current.lastError === undefined) return {}
      return { doc: withStarted(doc, project, nextState) }
    })
  }

  /**
   * Settle a failed ensure: start-failed; failed only before binding, bound/queued/admitted kept as the fail-closed marker.
   * Main is told (project-start.js), except of its own call (`byMain`), whose answer says it.
   * An ensure that ends after this service's core went away (Fishball stopping, core reloading) was interrupted, not
   * refused: nothing is written, since a recorded failure is never recovered automatically and an interruption must be.
   */
  async function settleHandoffFailure(projectId, sessionId, requestId, code, { byMain = false } = {}) {
    await board.write((doc) => {
      if (core() == null) return {}
      const project = doc.projects.find((item) => item.id === projectId)
      if (!project || project.projectSessionId !== sessionId || project.projectHandoff?.requestId !== requestId) return {}
      const current = project.projectHandoff
      const failedBeforeBind = current.state === SESSION_STATE.reserved || current.state === SESSION_STATE.failed
      const nextState = failedBeforeBind ? SESSION_STATE.failed : current.state
      const failed = { ...doc, projects: doc.projects.with(doc.projects.indexOf(project), startFailed(project, nextState, code)) }
      return { doc: byMain ? failed : tellNeedsStart(failed, projectId) }
    })
  }

  /**
   * Reentrant handoff of one committed Project record through core's projectSessions.ensure under its
   * reserved Session id and stored brief. Never creates a second id or rewrites the brief; every step
   * decides from the committed record and core's Session store/history. Concurrent triggers coalesce. Answers
   * `{answer, sent}`: `sent` when this handoff put the brief before the session, false when its history already had it.
   */
  async function ensureHandoff(projectId, how) {
    const done = (handoff, sent = false) => ({ answer: projectAnswer(projectId, handoff), sent })
    const doc = board.read()
    const project = doc.projects.find((item) => item.id === projectId)
    if (!project) throw refusal(CODE.projectNotFound, 'projectId')
    if (project.id === DEFAULT_PROJECT) throw refusal(CODE.defaultProject, 'projectId')
    if (claimOf(doc)?.projects.has(project.id)) throw refusal(CODE.projectDeleting)
    if (!nonblank(project.projectSessionId) || !project.brief || !project.projectHandoff) {
      throw refusal(CODE.projectSessionUnavailable, 'projectId')
    }
    const sessionId = project.projectSessionId
    const requestId = project.projectHandoff.requestId
    if (project.projectHandoff.state === SESSION_STATE.admitted && project.projectSessionStatus === SESSION_STATUS.active) {
      return done({ ok: true, sessionId })
    }
    // Again here: recovery and a replayed create have no start preconditions, and no brief may run in an archived Session.
    if (atRest(doc, project)) throw refusal(CODE.projectArchived, 'projectId')
    if (project.firstTurn === PROJECT.firstTurn.failed) await board.write((current) => {
      const failed = current.projects.find((item) => item.id === projectId)
      return failed === undefined ? {} : { doc: { ...current, projects: current.projects.with(current.projects.indexOf(failed), retried(failed)) } }
    })
    const pss = projectSessionsCapability()
    if (typeof pss?.ensure !== 'function') {
      await settleHandoffFailure(projectId, sessionId, requestId, CODE.projectSessionUnavailable, how)
      return done({ ok: false, code: CODE.projectSessionUnavailable })
    }
    try {
      const answer = await pss.ensure({
        projectId: project.id, sessionId, requestId,
        position: PROJECT.session.position,
        brief: projectBriefBlocks(project.brief, project.id),
      })
      const settled = ensureAnswer(answer, sessionId)
      if (settled === undefined) {
        await settleHandoffFailure(projectId, sessionId, requestId, PROJECT.run.failedCode, how)
        return done({ ok: false, code: PROJECT.run.failedCode })
      }
      await settleHandoffSuccess(projectId, sessionId, requestId, settled.state)
      // `project` is from before this start: one whose first turn had failed is told to go on (withStarted).
      return done({ ok: true, sessionId }, !settled.admitted || [PROJECT.firstTurn.failed, PROJECT.firstTurn.retried].includes(project.firstTurn))
    } catch (error) {
      const code = typeof error?.code === 'string' && error.code !== '' ? canonicalProjectCode(error.code) : PROJECT.run.failedCode
      await settleHandoffFailure(projectId, sessionId, requestId, code, how)
      return done({ ok: false, code })
    }
  }

  /** `how`: `{byMain?}`, see settleHandoffFailure. */
  function handOver(projectId, how) {
    const running = ensuring.get(projectId)
    if (running !== undefined) return running
    const work = ensureHandoff(projectId, how).finally(() => { if (ensuring.get(projectId) === work) ensuring.delete(projectId) })
    ensuring.set(projectId, work)
    return work
  }
  const finishHandoff = async (projectId) => (await handOver(projectId)).answer

  /** Whether a setup's trusted scope and Session are main's, and that Session is main's now (a Clear replaces it). */
  const isLiveMain = (scope, sessionId) => scope?.role === HOST.role.main && nonblank(sessionId) && core()?.manager?.sessionId?.() === sessionId
  const requireMain = (options) => { if (!isLiveMain(options?.scope, options?.sessionId)) throw createMainOnly() }

  /**
   * A replayed create must carry the arguments its request id committed: each one is compared with the committed
   * record (name as createProject normalizes it, an omitted parent/icon as createProject defaults it, the brief's
   * exact strings), and the first that differs is invalid-input, so a reused call id never returns or resumes
   * another request's Project. The record's name and icon are compared as they are now: an owner rename or icon
   * change since the create also refuses a later replay, which stays fail-closed (restart recovery still finishes
   * an unfinished handoff) rather than storing a second copy of the create arguments.
   */
  function checkReplayArgs(args, existing) {
    if (projectName(args.name, 'name') !== existing.name) invalid('name')
    if ((args.parent_project_id ?? null) !== existing.parent_project_id) invalid(PROJECT.parentField)
    // Only an omitted icon takes the default, as createProject does: an explicit null is a different argument
    // (a fresh create refuses it), so `??` here would let a null replay return and resume the committed Project.
    if ((args.icon === undefined ? PROJECT.defaultIcon : args.icon) !== projectIconOf(existing)) invalid('icon')
    for (const key of PROJECT.brief.fields) if (args[key] !== existing.brief?.[key]) invalid(key)
  }

  /**
   * One new Project: validate everything, reserve its Session id in the same commit, then ensure. Only main creates
   * (owner, 2026-12-23): `options.scope` and `options.sessionId` are the calling setup's trusted scope and Session, never
   * arguments, and a caller that names neither is refused, not taken for main. This is the one place a Project is
   * added, so no tool, stale setup or future caller gets past it. Main may name any Project, or Home, as the parent.
   */
  async function createProjectWithBrief(args, options = {}) {
    const requestId = nonblank(options?.requestId) ? options.requestId : newId(ID.handoffRequest)
    const done = await board.write((doc, at) => {
      // Inside the write and before the replay: main may have been replaced while this waited, and a refused caller
      // neither reads nor resumes another's Project.
      requireMain(options)
      // S04a idempotent replay: the same host request identity with the same arguments finds its committed
      // Project (if any) and retries only its handoff; it never creates a second Project, Session id or brief.
      // Changed arguments are refused inside this write, so nothing is written and no handoff is resumed.
      if (nonblank(options?.requestId)) {
        const existing = doc.projects.find((project) => project.projectHandoff?.requestId === requestId)
        if (existing !== undefined) {
          checkReplayArgs(args, existing)
          return { id: existing.id }
        }
      }
      const parent = doc.projects.find((project) => project.id === args.parent_project_id)
      if (parent !== undefined) requireSeen(doc, parent, PROJECT.parentField, options.scope.projectId, archivedProject)
      if (parent !== undefined && atRest(doc, parent)) throw refusal(CODE.projectArchived, PROJECT.parentField)
      const result = createProject(doc, args, newId, {
        at,
        ownerWords: options?.ownerWords ?? NO_OWNER_WORDS,
        attachments: options?.attachments,
        requestId,
        reserve: (request) => reserveProject(request),
        archived: archivedProject,
      })
      return { doc: result.doc, id: result.id }
    })
    return handOver(done.id, { byMain: options?.byMain })
  }

  /**
   * taskboard_project action "start": retry an existing Project's reserved handoff, or migrate a legacy
   * non-default Project by supplying a complete brief (never silently minting one). Default refuses. Answers handOver's `{answer, sent}`.
   */
  async function startProject(args, options = {}) {
    const field = nonblank(options?.field) ? options.field : 'id'
    if (typeof args.id !== 'string') invalid(field)
    const initial = board.read()
    const project = startableProject(initial, args.id, field)
    if (isLegacyProject(project)) {
      // Validate the icon now; the brief is validated (all three fields) inside the write before reserve.
      if (args.icon !== undefined) projectIconId(args.icon, 'icon')
      const requestId = nonblank(options?.requestId) ? options.requestId : newId(ID.handoffRequest)
      const ownerWords = options?.ownerWords ?? NO_OWNER_WORDS
      const attachments = options?.attachments
      await board.write((doc, at) => {
        const current = startableProject(doc, args.id, field)
        if (!isLegacyProject(current)) return {}
        const brief = buildProjectBrief(args, { projectId: current.id, at, ownerWords, attachments })
        const sessionId = reserveProject({ requestId, position: PROJECT.session.position }).sessionId
        // A given built-in icon clears any self-drawn one, as every built-in choice does (withBuiltInIcon).
        const next = {
          ...(args.icon === undefined ? { ...current, icon: projectIconOf(current) } : withBuiltInIcon(current, args.icon)),
          projectSessionId: sessionId,
          projectSessionStatus: SESSION_STATUS.starting,
          brief,
          projectHandoff: { requestId, state: SESSION_STATE.reserved },
          firstTurn: PROJECT.firstTurn.awaited,
        }
        return { doc: { ...doc, projects: doc.projects.with(doc.projects.indexOf(current), next) } }
      })
      return handOver(args.id, { byMain: options.byMain })
    }
    // The stored brief is immutable: start/retry never rewrites it.
    for (const key of PROJECT.brief.fields) if (args[key] !== undefined) invalid(key)
    if (args.icon !== undefined) {
      const icon = projectIconId(args.icon, 'icon')
      // Not skipped when the built-in id is unchanged: choosing it still clears a self-drawn icon and its colour
      // (changeProjectIcon), and leaves an unchanged board unwritten.
      await board.write((doc) => {
        if (claimOf(doc)?.projects.has(args.id)) throw refusal(CODE.projectDeleting)
        const result = changeProjectIcon(doc, args.id, icon, field)
        return result.doc === doc ? {} : { doc: result.doc }
      })
      // An archive or deletion may have started, and even finished, while the icon was written.
      startableProject(board.read(), args.id, field)
    }
    return handOver(args.id, { byMain: options.byMain })
  }

  /**
   * Owner HTTP route POST project/start: UI's Start with brief (legacy/unavailable) and Retry start (start-failed).
   * Calls the shared core Project start path. An identical complete brief on a starting/active Project is an
   * idempotent replay of the committed reserved handoff; a retry without brief is refused outside
   * start-failed/unavailable, and changed or partial brief fields stay immutable-brief refusals.
   */
  async function startProjectRoute(body) {
    const { id, field } = projectTarget(body, [...PROJECT.brief.fields, 'brief'])
    const flatKeys = PROJECT.brief.fields.filter((key) => Object.hasOwn(body, key))
    let briefProvided = flatKeys.length > 0
    let brief = Object.fromEntries(flatKeys.map((key) => [key, body[key]]))
    if (Object.hasOwn(body, 'brief')) {
      if (flatKeys.length > 0) invalid(flatKeys[0])
      if (!isRecord(body.brief)) invalid('brief')
      checkFields(body.brief, PROJECT.brief.fields)
      briefProvided = true
      brief = Object.fromEntries(PROJECT.brief.fields.map((key) => [key, body.brief[key]]))
    }
    const args = { action: PROJECT.action.start, id, ...brief }
    const options = { field }
    const project = startableProject(board.read(), id, field)
    if (isLegacyProject(project)) return (await startProject(args, options)).answer
    const providedKeys = PROJECT.brief.fields.filter((key) => Object.hasOwn(brief, key))
    if (briefProvided) {
      for (const key of providedKeys) {
        if (!nonblank(brief[key]) || brief[key] !== project.brief?.[key]) invalid(key)
      }
    }
    const retry = { action: PROJECT.action.start, id }
    if (project.projectSessionStatus === SESSION_STATUS.startFailed) {
      // A complete unchanged brief on a failed start is the same start request replayed (e.g. a late double click).
      if (briefProvided && !PROJECT.brief.fields.every((key) => Object.hasOwn(brief, key))) invalid(providedKeys[0] ?? PROJECT.brief.fields[0])
      return (await startProject(retry, options)).answer
    }
    if (briefProvided) {
      if (!PROJECT.brief.fields.every((key) => Object.hasOwn(brief, key))) invalid(providedKeys[0] ?? PROJECT.brief.fields[0])
      // Same committed brief: an in-flight or finished double click finds the existing reserved handoff.
      return (await startProject(retry, options)).answer
    }
    // A retry without brief is allowed only from start-failed/unavailable (legacy handled above).
    throw refusal(CODE.projectSessionUnavailable, field)
  }

  /**
   * Restart/refresh recovery of the non-claimed Project handoffs an interruption left unfinished. Each Project
   * decides from its committed record and core's actual Session store/history; ensure is reentrant and idempotent.
   * A start recorded as failed is left alone however often this runs (owner's decision, 2026-12-22): starting it
   * runs a brief nobody asked to run now, so it waits for Retry start or a manager's start. The status alone says so,
   * before binding (handoff failed) and after it (handoff kept at bound/queued/admitted). A retry keeps start-failed
   * until it settles, so one cut off by a restart is, on the record, still the failure it was retrying and waits too.
   */
  async function recoverProjects() {
    const doc = board.read()
    const claim = claimOf(doc)
    const pending = doc.projects.filter((project) => project.id !== DEFAULT_PROJECT
      && nonblank(project.projectSessionId) && project.brief && project.projectHandoff
      && !(claim?.projects.has(project.id))
      && project.projectSessionStatus !== SESSION_STATUS.startFailed
      && !(project.projectHandoff.state === SESSION_STATE.admitted && project.projectSessionStatus === SESSION_STATUS.active))
    return Promise.all(pending.map((project) => finishHandoff(project.id).catch((error) => (
      { ok: false, code: typeof error?.code === 'string' ? canonicalProjectCode(error.code) : CODE.unavailable }
    ))))
  }

  /** Owner project-icon route: unknown icon invalid-input; deletion refuses; every other state accepts. */
  async function setProjectIcon(body) {
    checkFields(body, ['projectId', 'icon'])
    if (!nonblank(body.projectId)) invalid('projectId')
    const icon = projectIconId(body.icon, 'icon')
    await board.write((doc) => {
      if (claimOf(doc)?.projects.has(body.projectId)) throw refusal(CODE.projectDeleting)
      const result = changeProjectIcon(doc, body.projectId, icon, 'projectId')
      return result.doc === doc ? {} : { doc: result.doc }
    })
    const nextDoc = board.read()
    return { ok: true, revision: nextDoc.revision, project: projection(nextDoc).entry(projectById(nextDoc, body.projectId, 'projectId')) }
  }

  /**
   * set_project_icon (docs/project-icon.md): the caller's own Project only (`scope` is the trusted setup scope, never
   * an argument). The SVG and colour are checked before any state is read; inside the write the Project must still
   * exist, not be claimed by a deletion, and still be bound to the calling session (main: the current manager
   * session; a Project session: the record's projectSessionId), else forbidden. Replacing without a colour keeps
   * the stored one. Any other write failure is write_failed; nothing changes or publishes on a refusal.
   *
   * `svg: null` removes the drawing instead (task t_1b0af88f): the same clear as picking a built-in icon on the
   * Project page (withoutDrawnIcon: drawing and colour gone, the stored built-in `icon` shown again, the revision
   * advanced so the clear is published versioned), since the model otherwise had no way back to its built-in icon.
   * A colour means nothing without a drawing, so one sent with the clear is invalid_color; a clear with no drawing
   * stored writes nothing.
   */
  async function setDrawnProjectIcon(args, scope, sessionId) {
    const extra = Object.keys(args).find((key) => !Object.values(PROJECT_DRAWN.fields).includes(key))
    if (extra !== undefined) invalid(extra)
    const clearing = args.svg === null
    if (clearing && args.color !== undefined) throw refusal(CODE.invalidColor, PROJECT_DRAWN.fields.color)
    const drawnIcon = clearing ? null : parseProjectSvg(args.svg)
    const color = args.color === undefined ? undefined : projectIconColor(args.color)
    const forbidden = () => refusal(CODE.iconForbidden)
    const liveCaller = (project) => (scope.role === HOST.role.main
      ? isLiveMain(scope, sessionId)
      : nonblank(sessionId) && project.projectSessionId === sessionId)
    let written
    try {
      written = await board.write((doc) => {
        const project = doc.projects.find((item) => item.id === scope.projectId)
        if (project === undefined || claimOf(doc)?.projects.has(project.id) || !liveCaller(project)) throw forbidden()
        if (clearing && project.drawnIcon == null) return { project }
        const next = clearing ? withoutDrawnIcon(project) : withDrawnIcon(project, drawnIcon, color)
        return { doc: { ...doc, projects: doc.projects.with(doc.projects.indexOf(project), next) }, project: next }
      })
    } catch (error) {
      throw error?.code === CODE.iconForbidden ? error : refusal(CODE.iconWriteFailed)
    }
    const { iconRevision, iconColor } = drawnFieldsOf(written.project)
    return { ok: true, projectId: written.project.id, revision: iconRevision, color: iconColor }
  }

  /** Owner rename route: same name rules as the old tool action, no session change. */
  async function renameProjectRoute(body) {
    const { id, field } = projectTarget(body, ['name'])
    await board.write((doc) => {
      if (claimOf(doc)?.projects.has(id)) throw refusal(CODE.projectDeleting)
      // The owner may type or paste a name with break marks (Khmer, Thai, Burmese) or others nobody sees: they are left out, not refused.
      // One over the length as given is refused as it is, so no pasted run of them is worked through.
      const cleanable = typeof body.name === 'string' && codePoints(body.name) <= LIMITS.titleChars.max
      const name = cleanable ? withoutUnseen(body.name) : body.name
      const result = renameProject(doc, { id, name }, field)
      return result.doc === doc ? {} : { doc: result.doc }
    })
    const nextDoc = board.read()
    return { ok: true, revision: nextDoc.revision, project: projection(nextDoc).entry(projectById(nextDoc, id, field)) }
  }

  function archiveTarget(body, withInstruction) {
    const { id, field } = projectTarget(body, withInstruction ? ['instruction'] : [])
    let instruction
    if (withInstruction && Object.hasOwn(body, 'instruction')) {
      if (!nonblank(body.instruction)) invalid('instruction')
      instruction = body.instruction
    }
    const doc = board.read()
    const project = projectById(doc, id, field)
    if (project.id === DEFAULT_PROJECT) throw refusal(CODE.defaultProject, field)
    if (claimOf(doc)?.projects.has(project.id)) throw refusal(CODE.projectDeleting)
    return { id: project.id, field, instruction, doc, project }
  }

  /**
   * A bound start-failed Project may be archived or deleted, but no Project of the subtree while a start of it runs: a
   * retried record keeps reading start-failed until it settles, and core checks only the subtree's root, so the
   * protection of a starting Project is kept here. One that has not bound has no Session in the subtree's list yet: only an archive
   * waits for it (`unbound`), which would leave the Session it is about to get at work.
   */
  function refuseWhileStarting(doc, project, field, { unbound = false } = {}) {
    const view = projection(doc)
    const starts = (item) => ensuring.has(item.id) && item.projectSessionStatus !== SESSION_STATUS.active && (unbound || boundProjectSessionId(item) !== null)
    if (view.descendants(project.id).some((id) => starts(view.byId.get(id)))) throw refusal(CODE.projectSessionUnavailable, field)
  }

  /**
   * Archive or unarchive the Project sessions of `projects`, `project`'s own among them, in one call to core. Archive state lives in core/DSH and writes
   * no board document: a frame is published so open Project pages read Archived/active at once, even after a refusal.
   * `prepare`: a board write needed before core changes anything, made once nothing refuses and no start can come in between.
   */
  async function changeArchive({ project, field, instruction }, projects, method, prepare = async () => {}) {
    refuseWhileStarting(board.read(), project, field, { unbound: method === 'archive' })
    if (boundProjectSessionId(project) === null) throw refusal(CODE.projectSessionUnavailable, field)
    const pss = projectSessionsCapability()
    if (typeof pss?.[method] !== 'function') throw refusal(CODE.projectSessionUnavailable)
    const sessionIds = projects.map(boundProjectSessionId).filter((sessionId) => sessionId !== null)
    let result
    let failure
    archiving.add(sessionIds)
    try {
      await prepare()
      result = await pss[method]({ projectId: project.id, projectSessionIds: sessionIds, ...(instruction === undefined ? {} : { instruction }) })
    } catch (error) { failure = error } finally { archiving.delete(sessionIds) }
    publishFrame()
    // The same holds for the watches of an archived Project: their running checks end now (check-runner.js sweep).
    void board.write(() => ({})).catch(() => {})
    if (failure !== undefined) throw refusalFrom(failure, CODE.projectSessionUnavailable)
    if (!isRecord(result) || result.ok !== true) throw refusalFrom(result, CODE.projectSessionUnavailable)
    return { ...result, ok: true, projectId: result.projectId ?? project.id, sessions: Array.isArray(result.sessions) ? result.sessions : sessionIds }
  }

  const changed = (change) => board.write((doc) => {
    const next = change(doc)
    return next === doc ? {} : { doc: next }
  })

  /**
   * Stops what works on the open tasks of the archived `projects`: each task's own Session, and its work sessions. Not waited for by the
   * archive; one that cannot be reached goes on, and what it reports waits for the restore.
   */
  function stopWork(projects) {
    const doc = board.read()
    const stops = openTasksOf(doc, projects).filter((task) => isSuspended(doc, task)).flatMap((task) => [
      stopTaskSession(core, task.id, { taskSessionId: task.taskSessionId }),
      ...activeBindings(doc, task.id).map((binding) => controlSession(core, binding, HOST.sessionStop, STOP_REASON)),
    ])
    stopping = Promise.all([stopping, ...stops])
  }

  /** The one archive: the Project goes back to its parent, whose session is told its final status once it is archived. */
  async function reclaim(target) {
    const { project, doc } = target
    if (archivedOrUnderway(project)) throw refusal(CODE.projectArchived, target.field)
    const along = takenAlong(doc, project, archivedProject).filter((item) => boundProjectSessionId(item) !== null)
    // Its own session last: a call that fails on the way leaves the Project active, to be archived again.
    const projects = [...along, project]
    const marked = (current) => withArchiveMarks(current, project, along, projectSessionRunning, taskSessionRunning)
    try {
      // With nothing to mark it waits for no other write.
      const answer = await changeArchive(target, projects, 'archive', async () => { if (marked(board.read()) !== board.read()) await changed(marked) })
      await changed((current) => withFinalStatus(withoutRequests(current, projects), projectById(current, project.id, target.field)))
      return answer
    } finally { stopWork(projects) }
  }

  /**
   * taskboard_project "archive": only the session of the Project's direct parent may reclaim it (main's for Default Project). With
   * unfinished tasks the owner decides first (`decideArchive`); the request is on the board, so it waits over a restart too.
   */
  async function reclaimChild(args, { scope, sessionId } = {}) {
    const target = archiveTarget({ id: args.id }, false)
    const { project, doc } = target
    if (scope?.projectId !== parentIdOf(project) || (scope.role === HOST.role.main && !isLiveMain(scope, sessionId))) throw refusal(CODE.projectNotOwned, target.field)
    if (archivedOrUnderway(project)) throw refusal(CODE.projectArchived, target.field)
    const projects = [project, ...takenAlong(doc, project, archivedProject)]
    if (unfinishedOf(doc, projects).length === 0) {
      requireIdle(projects, projectSessionRunning)
      return reclaim(target)
    }
    if (boundProjectSessionId(project) === null) throw refusal(CODE.projectSessionUnavailable, target.field)
    refuseWhileStarting(doc, project, target.field)
    await board.write((current, at) => {
      if (claimOf(current)?.projects.has(project.id)) throw refusal(CODE.projectDeleting)
      const next = withArchiveRequest(current, project, newId(ID.archiveRequest), at)
      return next === current ? {} : { doc: next }
    })
    return { ok: true, projectId: project.id, pending: true, next: PROJECT.reclaim.asked }
  }

  /** The owner's answer to one archive they were asked about (panels.js); an answered or withdrawn request is no more there. */
  async function decideArchive({ requestId, allow, words }) {
    const project = archiveRequests(board.read(), archivedProject).find((item) => item.project.archiveRequest.id === requestId)?.project
    if (project === undefined) return
    if (allow) await reclaim(archiveTarget({ projectId: project.id }, false))
    else await changed((doc) => withDeclined(doc, projectById(doc, project.id, 'projectId'), words))
  }

  /** The selected Project comes back with the sub-Projects that were archived along with it; one archived before stays archived. */
  async function unarchive(body) {
    let timer
    await Promise.race([stopping, new Promise((resolve) => { timer = setTimeout(resolve, PROJECT.reclaim.stopWaitMs) })])
    clearTimeout(timer)
    const target = archiveTarget(body, true)
    const { project, instruction, doc } = target
    const projects = [project, ...broughtBack(doc, project, archivedProject)]
    // Core answers ok for a session that is not archived too, whose first turn may well run.
    const restored = projects.filter(archivedProject)
    const wereArchived = restored.map((item) => item.projectSessionId)
    const instructed = instruction === undefined ? undefined : project.id
    const answer = await changeArchive(target, projects, 'unarchive', () => changed((current) => withFreeNames(unarchiving(current, wereArchived, instructed), restored, archivedProject)))
    await goOn(restored, (current) => tellUnarchived(current, wereArchived), instructed)
    return answer
  }
  /** What rested in the `restored` Projects goes on: the tasks and sessions told so, the starts that waited run. */
  async function goOn(restored, tell = (doc) => doc, instructed) {
    await board.write((current, at) => {
      // DSH's own sidebar restores without asking the board, so a name taken meanwhile gives way here too.
      const next = withFreeNames(withRestored(tell(current), restored, { at, newId, instructed }), restored, archivedProject)
      return next === current ? {} : { doc: next }
    })
    void recoverStarts().catch(() => {})
  }

  /** The Project whose session DSH itself archives or restores (its sidebar), not a call of this service. */
  const nativelyChanged = (sessionId) => board.read().projects.find((project) => boundProjectSessionId(project) === sessionId
    && !archiveUnderway(project) && !claimOf(board.read())?.projects.has(project.id))
  /** DSH archived one session: if it is a Project's, what works in that Project stops as well. */
  function sessionArchived(sessionId) {
    const project = nativelyChanged(sessionId)
    if (project === undefined) return
    const cut = busyTasks(board.read(), project, taskSessionRunning)
    if (withTasksCut(board.read(), project.id, cut) !== board.read()) void changed((doc) => withTasksCut(doc, project.id, cut)).catch(() => {})
    stopWork([project])
  }
  /** DSH only announces that a session is about to leave the archive: look again until it has, then that Project goes on. */
  function sessionUnarchiving(sessionId, left = PROJECT.reclaim.unarchiveCheck.times) {
    if (nativelyChanged(sessionId) === undefined) return
    setTimeout(() => {
      const project = core() == null ? undefined : nativelyChanged(sessionId)
      if (project === undefined) return
      if (!archivedProject(project)) void goOn([project]).catch(() => {})
      else if (left > 1) sessionUnarchiving(sessionId, left - 1)
    }, PROJECT.reclaim.unarchiveCheck.ms).unref?.()
  }

  /**
   * Verified Project-session lookup for Open Project session: only a bound, active Project's committed
   * Project Session id; unknown/legacy/starting/start-failed (and Default) are one refusal.
   */
  function projectSession(args) {
    if (!isRecord(args)) invalid('projectId')
    checkFields(args, ['projectId'])
    if (!nonblank(args.projectId)) invalid('projectId')
    const doc = board.read()
    const project = doc.projects.find((item) => item.id === args.projectId)
    if (!project || project.id === DEFAULT_PROJECT) throw refusal(CODE.projectSessionUnavailable, 'projectId')
    const sessionId = boundProjectSessionId(project)
    const delivered = project.projectHandoff?.state === SESSION_STATE.queued || project.projectHandoff?.state === SESSION_STATE.admitted
    if (!nonblank(sessionId) || project.projectSessionStatus !== SESSION_STATUS.active || !delivered) {
      throw refusal(CODE.projectSessionUnavailable, 'projectId')
    }
    return { ok: true, projectId: project.id, sessionId }
  }

  const projectWrite = (change) => board.writeEntry(change, (doc, id) => {
    const { direct: _direct, subtree: _subtree, ...project } = projection(doc).entry(doc.projects.find((item) => item.id === id))
    return { project }
  })

  /** A manager tool's create or start answer: `next` says whether the session was just given the brief or had it before, when nothing was sent. */
  const withNext = ({ answer, sent }) => (answer.handoff.ok ? { ...answer, next: sent ? PROJECT.brief.taken : PROJECT.brief.had } : answer)

  async function project(args, options = {}) {
    // Before the arguments are read, so a refused caller is told the rule and not how to fix its call.
    if (isRecord(args) && args.action === PROJECT.action.create) requireMain(options)
    projectArgs(args)
    // From a tool, an archived Project is not there (the owner, 2026-12-25); the page still names it as archived.
    if (options?.scope !== undefined && [PROJECT.action.start, PROJECT.action.archive].includes(args.action)) {
      const doc = board.read()
      requireSeen(doc, doc.projects.find((item) => item.id === args.id), 'id', options.scope.projectId, archivedProject)
    }
    switch (args.action) {
      case PROJECT.action.create: return withNext(await createProjectWithBrief(args, options))
      case PROJECT.action.start: return withNext(await startProject(args, options))
      case PROJECT.action.rename: return projectWrite((doc) => {
        if (claimOf(doc)?.projects.has(args.id)) throw refusal(CODE.projectDeleting)
        return renameProject(doc, args, 'id', archivedProject)
      })
      case PROJECT.action.list: {
        const doc = board.read()
        return { ok: true, revision: doc.revision, projects: projection(doc).entries() }
      }
      case PROJECT.action.archive: return reclaimChild(args, options)
      default: return deleteProject(args, PROJECT.caller.manager)
    }
  }

  /** Without a token the preview (no effects); with its token the cascade; a replayed token answers the finished receipt. */
  function deleteProject(args, caller) {
    if (!isRecord(args)) invalid()
    if (args.confirm_token === undefined) {
      const doc = board.read()
      return { ok: true, revision: doc.revision, preview: deletionScope(doc, args.id, caller) }
    }
    if (typeof args.confirm_token !== 'string') invalid('confirm_token')
    return deletions(() => confirmDeletion(args, caller))
  }

  const receiptOf = (token) => board.read().deletions.find((item) => item.token === token)
  async function confirmDeletion({ id, confirm_token: token }, caller) {
    // A replay of a claimed deletion (a retry after a failure) resumes it rather than claiming again.
    if (!receiptOf(token) && board.read().deletion?.token !== token) {
      // Claimed inside the close queue, so no individual close is between its stop and its commit.
      await closes.enqueue(() => board.change((doc) => {
        if (doc.deletion) throw refusal(CODE.projectDeleting)
        const scope = deletionScope(doc, id, caller)
        refuseWhileStarting(doc, projectById(doc, id, 'id'), 'id')
        if (scope.confirm_token !== token) throw refusal(CODE.stale, 'confirm_token')
        const deletion = {
          operation_id: newId(ID.deletion), token, caller, id, project_path: scope.project_path,
          project_ids: scope.project_ids, task_ids: scope.task_ids, project_session_ids: scope.project_session_ids,
          at: board.now(), closed: [], sessions: [],
        }
        return { doc: { ...doc, deletion }, operationId: deletion.operation_id }
      }))
    }
    if (!receiptOf(token)) await finishDeletion()
    return { ok: true, revision: board.read().revision, deleted: receiptOf(token).deleted }
  }

  /** Archive the removed Projects' Project Sessions before finalizing; the call is idempotent on retry. */
  async function archiveRemovedProjectSessions(claim) {
    const ids = Array.isArray(claim.project_session_ids) ? claim.project_session_ids : []
    if (ids.length === 0) return
    const pss = projectSessionsCapability()
    if (typeof pss?.archive !== 'function') throw refusal(CODE.projectSessionUnavailable)
    let result
    let failure
    try { result = await pss.archive({ projectId: claim.id, projectSessionIds: [...ids], skipLost: true }) } catch (error) { failure = error }
    publishFrame()
    if (failure !== undefined) throw refusalFrom(failure, CODE.projectSessionUnavailable)
    if (!isRecord(result) || result.ok !== true) throw refusalFrom(result, CODE.projectSessionUnavailable)
  }

  /**
   * A failed Project-session archive releases the claim only when no task mutation has been recorded yet
   * (the archive runs before the first close). Once tasks/sessions are recorded, the claim must stay for
   * recovery so their outcomes and the old confirm token are not lost.
   */
  async function releaseDeletionClaim(claim) {
    await closes.enqueue(() => board.change((doc) => {
      if (doc.deletion?.operation_id !== claim.operation_id) return {}
      return { doc: deletionReleased(doc), operationId: claim.operation_id }
    }))
    // What a Project's turn ended as meanwhile was kept for now (board-context.js turnEnds).
    void scheduler.evaluate()
  }

  /**
   * Archive removed Project sessions, close every claimed task through the shared close, then finalize
   * in one commit. Each task's outcomes are recorded with its close, so a restart closes the rest and
   * reports an interrupted one's ended bindings as `unknown` rather than repeating a remote effect.
   * A Project-session archive failure before any close releases the claim and surfaces the refusal;
   * after a recorded task close/session outcome the claim stays for recovery and the refusal propagates.
   */
  async function finishDeletion() {
    const claim = board.read().deletion
    if (!claim) return undefined
    try {
      await archiveRemovedProjectSessions(claim)
    } catch (error) {
      const mutated = (claim.closed?.length ?? 0) > 0 || (claim.sessions?.length ?? 0) > 0
      if (!mutated) await releaseDeletionClaim(claim)
      throw error
    }
    const unhold = claim.task_ids.map((taskId) => scheduler.hold(taskId))
    try {
      for (const taskId of claim.task_ids) {
        if (board.read().deletion.closed.includes(taskId)) continue
        await closes.closeTask({
          taskId, operationId: claim.operation_id, reason: PROJECT.reason, endReason: END_REASON.dropped, noticePrefix: SCHEDULE.notice.close,
          source: CLOSE_SOURCE.projectDelete,
          check: () => {},
          change: (doc, at) => {
            const task = taskIn(doc, taskId)
            return { doc: task.status === STATUS.dropped ? doc : withStatus(doc, task, STATUS.dropped, at) }
          },
          record: (doc, { results, at }) => recordDeleted(doc, taskId, results, at),
          notice: () => undefined,
        })
      }
      return await board.write((doc, at) => finalizeDeletion(doc, at))
    } finally {
      for (const release of unhold) release()
    }
  }

  /** The board port's PS1 Project-session members (contracts FishballProjectSessionPort). */
  const portMethod = (work) => async (args) => {
    try {
      if (!isRecord(args)) invalid()
      return await work(args)
    } catch (error) { return refusalValue(error) }
  }

  const projectPort = Object.freeze({
    projectHandoffState(projectId) {
      if (!nonblank(projectId)) return null
      const project = board.read().projects.find((item) => item.id === projectId)
      return project === undefined ? null : projectHandoffStateOf(project)
    },
    bindProjectSession: portMethod(async ({ projectId, projectSessionId }) => {
      if (!nonblank(projectId)) invalid('projectId')
      if (!nonblank(projectSessionId)) invalid('projectSessionId')
      if (projectId === DEFAULT_PROJECT) throw refusal(CODE.defaultProject, 'projectId')
      const done = await board.write((doc) => {
        const project = doc.projects.find((item) => item.id === projectId)
        if (!project) throw refusal(CODE.projectNotFound, 'projectId')
        // A legacy/unbound Project has no reserved handoff pair to bind; a bound pair mismatch is invalid input.
        if (!nonblank(project.projectSessionId) || !project.projectHandoff || !project.brief) {
          throw refusal(CODE.projectSessionUnavailable, 'projectId')
        }
        if (project.projectSessionId !== projectSessionId) throw refusal(CODE.invalidInput, 'projectSessionId')
        if (doc.projects.some((item) => item.id !== project.id && item.projectSessionId === projectSessionId)) {
          throw refusal(CODE.invalidInput, 'projectSessionId')
        }
        const state = project.projectHandoff.state
        if (state === SESSION_STATE.bound || state === SESSION_STATE.queued || state === SESSION_STATE.admitted) return {}
        if (state !== SESSION_STATE.reserved && state !== SESSION_STATE.failed) throw refusal(CODE.projectSessionUnavailable, 'projectId')
        const next = { ...project, projectHandoff: withProjectHandoff(project.projectHandoff, SESSION_STATE.bound) }
        return { doc: { ...doc, projects: doc.projects.with(doc.projects.indexOf(project), next) } }
      })
      return { ok: true, revision: done.revision }
    }),
    projectBriefAdmitted: portMethod(async ({ projectId, sessionId, messageId }) => {
      if (!nonblank(projectId) || !nonblank(sessionId) || !nonblank(messageId)) invalid('messageId')
      const done = await board.write((doc) => {
        const project = doc.projects.find((item) => item.id === projectId)
        if (!project || project.projectSessionId !== sessionId || project.brief?.messageId !== messageId || !project.projectHandoff) {
          return { settled: false }
        }
        if (project.projectHandoff.state === SESSION_STATE.admitted && project.projectSessionStatus === SESSION_STATUS.active) {
          return { settled: false }
        }
        return { doc: withStarted(doc, project, SESSION_STATE.admitted), settled: true }
      })
      return { ok: true, revision: done.revision, settled: done.settled === true }
    }),
    /** Core holds something for this Project that its session cannot take: main hears once that it needs a start (project-start.js). */
    projectWaiting: portMethod(async ({ projectId }) => {
      await board.write((doc) => {
        projectById(doc, projectId, 'projectId')
        const next = tellNeedsStart(doc, projectId)
        return next === doc ? {} : { doc: next }
      })
      return { ok: true }
    }),
    projectSessionIdFor(projectId) {
      if (!nonblank(projectId)) return null
      if (projectId === DEFAULT_PROJECT) {
        try {
          const current = core()
          return current?.manager?.sessionId?.() ?? null
        } catch { return null }
      }
      const project = board.read().projects.find((item) => item.id === projectId)
      return project === undefined ? null : projectSessionIdOf(project)
    },
    projectIdForSession(projectSessionId) {
      if (!nonblank(projectSessionId)) return null
      const project = board.read().projects.find((item) => item.id !== DEFAULT_PROJECT && item.projectSessionId === projectSessionId)
      return project?.id ?? null
    },
    projectStanding(projectId) {
      if (!nonblank(projectId)) return null
      const project = board.read().projects.find((item) => item.id === projectId)
      if (!project) return null
      if (project.id === DEFAULT_PROJECT) {
        return {
          projectId: project.id,
          projectSessionId: projectPort.projectSessionIdFor(project.id),
          status: SESSION_STATUS.active,
          handoff: null,
        }
      }
      return {
        projectId: project.id,
        projectSessionId: projectSessionIdOf(project),
        status: project.projectSessionStatus ?? null,
        handoff: project.projectHandoff ? { ...project.projectHandoff } : null,
      }
    },
    /**
     * PS1 W10: the Project tree and Session bindings core's asks frame carries so a Project conversation
     * resolves its own-plus-descendants card scope (parent_project_id walks the tree; a reserved or bound
     * session id both identify its Project; Default Project is sessionless). Reads only.
     * PS1-WORKER (owner, 2026-12-20): also each Project's live display name and icon (legacy records resolve to the
     * default icon) and its session start status, so a card names its Project as a person reads it, never by its id,
     * and offers to open its Project session only once that session is active.
     */
    projects() {
      return board.read().projects.map((project) => ({
        id: project.id,
        parent_project_id: project.parent_project_id ?? null,
        projectSessionId: projectSessionIdOf(project),
        name: project.name,
        icon: projectIconOf(project),
        projectSessionStatus: project.projectSessionStatus ?? null,
      }))
    },
  })

  /**
   * Startup/refresh recovery hook used by index.js: recover Project handoffs first, then resume an
   * interrupted Project deletion. Recovery failures stay recorded on their Project record/claim as designed.
   */
  async function recoverDeletion() {
    try { await recoverProjects() } catch { /* each Project recorded its own failure */ }
    if (!board.read().deletion) return undefined
    try { return await deletions(finishDeletion) } catch { return undefined }
  }

  return Object.freeze({
    project,
    deleteProject: (body) => { checkFields(body, OWNER_DELETE_ARGS); return deleteProject(body, PROJECT.caller.owner) },
    setProjectIcon,
    setDrawnProjectIcon,
    renameProject: renameProjectRoute,
    archiveProject: async (body) => reclaim(archiveTarget(body, false)),
    decideArchive,
    unarchiveProject: unarchive,
    sessionArchived, sessionUnarchiving,
    startProjectRoute,
    projectSession,
    /** A deletion interrupted by a restart continues before anything else may touch its members. */
    recoverDeletion,
    recoverProjects,
    projectPort,
  })
}
