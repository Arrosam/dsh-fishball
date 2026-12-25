/**
 * Projects (docs/design/taskboard-v3, docs/design/project-session): nested board folders; every task lives
 * in exactly one. One projection per snapshot answers paths and counts for the tools, the board and the
 * deletion preview alike, so they never disagree. Pure: the caller passes ids and clocks.
 *
 * PS1 Project records also carry their built-in icon, reserved Project Session id/status, immutable brief
 * and single handoff record (validated here and in project-handoff.js). Default Project is sessionless.
 */
import { createHash } from 'node:crypto'
import { ID, LIMITS } from './constants/persistence.js'
import { PROJECT } from './constants/projects.js'
import { STATUSES } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { VISIBLE, looksLike, withoutUnseen } from './constants/unseen.js'
import { activeBindings, sessionKey } from './tasks.js'
import { actionArgs, invalid, isRecord, nonblank, refusal, taskText } from './input.js'
import {
  boundProjectSessionId, buildProjectBrief, isHidden, projectIconId, projectIconOf, projectSessionArchived,
  projectSessionRunning, validProjectBrief, validProjectHandoff, validSessionStatus,
} from './project-handoff.js'
import { drawnFieldsOf, validDrawnFields, withoutDrawnIcon } from './project-icon.js'

const zero = () => Object.fromEntries(STATUSES.map((status) => [status, 0]))
const add = (into, counts) => { for (const status of STATUSES) into[status] += counts[status] }
const corrupt = () => { throw refusal(CODE.unavailable) }

/**
 * The snapshot's forest (null = Home), built once; counts fold up in reversed preorder, so no recursion or depth limit.
 * `counted(projectId)`: whose tasks the counts hold; all unless given.
 */
export function projection(doc, counted = () => true) {
  const byId = new Map(doc.projects.map((project) => [project.id, project]))
  const children = new Map([[null, []]])
  for (const project of doc.projects) {
    children.set(project.id, children.get(project.id) ?? [])
    const siblings = children.get(project.parent_project_id) ?? []
    children.set(project.parent_project_id, siblings)
    siblings.push(project)
  }
  const direct = new Map(doc.projects.map((project) => [project.id, zero()]))
  for (const task of doc.tasks) if (counted(task.project_id)) direct.get(task.project_id)[task.status] += 1
  const order = []
  const paths = new Map()
  for (const stack = [...children.get(null)].reverse(); stack.length > 0;) {
    const project = stack.pop()
    order.push(project)
    const parent = paths.get(project.parent_project_id)
    paths.set(project.id, parent === undefined ? project.name : parent + PROJECT.separator + project.name)
    stack.push(...[...children.get(project.id)].reverse())
  }
  const subtree = new Map(order.map((project) => [project.id, { ...direct.get(project.id) }]))
  for (const project of order.toReversed()) if (project.parent_project_id !== null) add(subtree.get(project.parent_project_id), subtree.get(project.id))
  const home = zero()
  for (const project of children.get(null)) add(home, subtree.get(project.id))
  const descendants = (id) => {
    const ids = []
    for (const stack = [id]; stack.length > 0;) {
      const current = stack.pop()
      ids.push(current)
      stack.push(...children.get(current).map((child) => child.id).reverse())
    }
    return ids
  }
  /** One Project entry for the board/frame and Project answers: live icon/session/archive/running state. */
  const entry = (project) => {
    const sessionless = project.id === PROJECT.defaultId
    return {
      id: project.id, name: project.name, parent_project_id: project.parent_project_id, project_path: paths.get(project.id),
      icon: projectIconOf(project),
      // The self-drawn icon (docs/project-icon.md) beside the built-in one, which stays for older readers.
      ...drawnFieldsOf(project),
      projectSessionId: sessionless ? null : (project.projectSessionId ?? null),
      projectSessionStatus: sessionless ? null : (project.projectSessionStatus ?? null),
      // Why its start or its first turn failed (project-start.js): a code, for the page beside Retry start.
      ...(project.projectSessionStatus === PROJECT.session.status.startFailed && project.projectHandoff?.lastError !== undefined ? { startError: project.projectHandoff.lastError } : {}),
      archived: projectSessionArchived(project),
      running: projectSessionRunning(project),
      direct: direct.get(project.id), subtree: subtree.get(project.id),
    }
  }
  return Object.freeze({
    byId, children: (id) => children.get(id) ?? [], path: (id) => paths.get(id), descendants, home,
    order, entry, entries: () => order.map(entry),
    ref: (id) => ({ id, project_path: paths.get(id) }),
  })
}

/** The Projects Home shows: neither archived themselves nor under an archived one (`view`: their projection; `archived`: the test of one). */
export function visibleProjectIds(view, archived = projectSessionArchived) {
  const shown = new Set()
  // Preorder: a parent is decided before its children.
  for (const project of view.order) {
    if ((project.parent_project_id === null || shown.has(project.parent_project_id)) && !archived(project)) shown.add(project.id)
  }
  return shown
}

/**
 * Structural integrity at every write: Default at Home, unique IDs, existing parents, no cycle (unreachable),
 * every task in a live Project, and valid optional PS1 Project fields (legacy records without them stay valid).
 */
export function assertForest(doc) {
  if (!doc.projects.every((project) => isRecord(project) && typeof project.id === 'string' && typeof project.name === 'string'
    && (project.parent_project_id === null || typeof project.parent_project_id === 'string'))) corrupt()
  const ids = new Set(doc.projects.map((project) => project.id))
  if (ids.size !== doc.projects.length || doc.projects.find((project) => project.id === PROJECT.defaultId)?.parent_project_id !== null) corrupt()
  if (doc.projects.some((project) => project.parent_project_id !== null && !ids.has(project.parent_project_id))) corrupt()
  if (doc.tasks.some((task) => !ids.has(task.project_id))) corrupt()
  const sessions = new Set()
  for (const project of doc.projects) {
    if (project.icon != null && (typeof project.icon !== 'string' || !PROJECT.icons.includes(project.icon))) corrupt()
    if (!validDrawnFields(project)) corrupt()
    if (project.archiveRequest !== undefined && !(isRecord(project.archiveRequest) && nonblank(project.archiveRequest.id) && Number.isFinite(project.archiveRequest.at))) corrupt()
    if (project.id === PROJECT.defaultId) {
      // Default Project never stores a separate Project session, brief or handoff (main is its root session).
      if (project.projectSessionId != null || project.projectSessionStatus != null
        || project.brief != null || project.projectHandoff != null) corrupt()
      continue
    }
    if (project.projectSessionId == null) {
      // A legacy non-default Project has no session group; a partial/corrupt group is refused.
      if (project.projectSessionStatus != null || project.brief != null || project.projectHandoff != null) corrupt()
      continue
    }
    if (!nonblank(project.projectSessionId) || !project.projectSessionId.startsWith(PROJECT.session.prefix)) corrupt()
    if (sessions.has(project.projectSessionId)) corrupt()
    sessions.add(project.projectSessionId)
    if (!validSessionStatus(project.projectSessionStatus)) corrupt()
    if (!validProjectHandoff(project.projectHandoff)) corrupt()
    if (!validProjectBrief(project, project.brief)) corrupt()
  }
  if (projection(doc).order.length !== doc.projects.length) corrupt()
}

/** A Project name: trimmed NFC text in the title's bounds, one path segment, not an ID spelling. */
export function projectName(value, field) {
  const name = taskText(typeof value === 'string' ? value.normalize(PROJECT.normalForm) : value, LIMITS.titleChars, field)
  if (name.includes(PROJECT.separator) || PROJECT.dotSegments.includes(name) || PROJECT.idSpelling.test(name)) invalid(field)
  return name
}

/** A name being given now, unlike one a Project already has: it shows something, and holds nothing that nobody sees (bidi, zero-width, tags) and that does not belong. A refusal says which. */
function newName(name) {
  const hint = !VISIBLE.test(name) ? PROJECT.nameHint.blank : withoutUnseen(name) !== name ? PROJECT.nameHint.unseen : undefined
  if (hint !== undefined) throw refusal(CODE.invalidInput, 'name', undefined, { hint })
  return name
}

const notFound = (field, details) => refusal(CODE.projectNotFound, field, undefined, details)
export function projectById(doc, id, field) {
  if (typeof id !== 'string') invalid(field)
  const project = doc.projects.find((item) => item.id === id)
  if (!project) throw notFound(field)
  return project
}

/** A Project by ID or exact path from Home (after NFC); a miss suggests the children of the longest matching prefix. */
export function resolveProject(doc, value, field, view = projection(doc)) {
  if (typeof value !== 'string' || value === '') invalid(field)
  if (view.byId.has(value)) return view.byId.get(value)
  const segments = value.normalize(PROJECT.normalForm).split(PROJECT.separator)
  if (segments.some((segment) => segment === '' || PROJECT.dotSegments.includes(segment))) invalid(field)
  let parent = null
  for (const segment of segments) {
    const next = view.children(parent).find((project) => project.name === segment)
    if (!next) throw notFound(field, { near_matches: view.children(parent).map((project) => view.ref(project.id)) })
    parent = next.id
  }
  return view.byId.get(parent)
}

/** `project` as one a tool of `own`'s session sees (isHidden); an archived one is not found, with a hint that says why. */
export function requireSeen(doc, project, field, own, archived) {
  if (isHidden(doc, project, own, archived)) throw notFound(field, { hint: PROJECT.archivedHint })
  return project
}
/** The Project such a tool names by ID or exact path; an archived one of the same path never stands in the way. `inArchive`: only an archived one is meant. */
export function seenProject(doc, value, field, own, archived, inArchive = false) {
  const view = projection(doc)
  const meant = (project) => isHidden(doc, project, own, archived) === inArchive
  const named = typeof value === 'string' ? value.normalize(PROJECT.normalForm) : undefined
  const found = view.order.find((project) => project.id === value && meant(project)) ?? view.order.find((project) => view.path(project.id) === named && meant(project))
  if (found !== undefined) return found
  const children = (id) => view.children(id).filter(meant)
  const project = view.order.find((item) => item.id === value || view.path(item.id) === named)
  if (project !== undefined && !inArchive) requireSeen(doc, project, field, own, archived)
  if (project !== undefined) throw notFound(field)
  return resolveProject(doc, value, field, { ...view, children })
}
/** `task` as one a tool of `own`'s session sees: a task of an archived Project is not found either. */
export function requireSeenTask(doc, taskId, field, own, archived) {
  const task = doc.tasks.find(({ id }) => id === taskId)
  if (task !== undefined && isHidden(doc, doc.projects.find(({ id }) => id === task.project_id), own, archived)) throw refusal(CODE.notFound, field, undefined, { hint: PROJECT.archivedHint })
}

/** The name is taken by a sibling that is not archived: an archived one keeps its name and gives way when it is restored (withFreeNames). */
const takenUnder = (doc, parent, name, except, archived = projectSessionArchived) => doc.projects
  .some((project) => project.parent_project_id === parent && looksLike(project.name) === looksLike(name) && project.id !== except && !archived(project))
/** `doc` with each of `restored`, coming out of the archive, under another name where a Project beside it took its own meanwhile. */
export const withFreeNames = (doc, restored, archived) => restored.reduce((next, { id }) => {
  const project = next.projects.find((item) => item.id === id)
  if (project === undefined || !takenUnder(next, project.parent_project_id, project.name, id, archived)) return next
  const named = (count) => {
    const tail = [...PROJECT.restoredName('', count)]
    return [...project.name].slice(0, LIMITS.titleChars.max - tail.length).join('').trimEnd() + tail.join('')
  }
  let count = 2
  while (takenUnder(next, project.parent_project_id, named(count), id, archived)) count += 1
  return { ...next, projects: next.projects.with(next.projects.indexOf(project), { ...project, name: named(count) }) }
}, doc)
const ARGS = Object.freeze({
  [PROJECT.action.create]: Object.freeze(['action', 'name', 'parent_project_id', 'icon', 'goal', 'criteria', 'background']),
  [PROJECT.action.start]: Object.freeze(['action', 'id', 'icon', 'goal', 'criteria', 'background']),
  [PROJECT.action.rename]: Object.freeze(['action', 'id', 'name']),
  [PROJECT.action.list]: Object.freeze(['action']),
  [PROJECT.action.delete]: Object.freeze(['action', 'id', 'confirm_token']),
  [PROJECT.action.archive]: Object.freeze(['action', 'id']),
})
export const projectArgs = (args) => actionArgs(args, ARGS)
/** What a create takes; a Project session's refusal-only entry still declares them (project-tools.js). */
export const CREATE_ARGS = ARGS[PROJECT.action.create]
/** The refusal of a create by anyone but main, with what the session does instead. */
export const createMainOnly = () => refusal(CODE.projectCreateMainOnly, undefined, undefined, { hint: PROJECT.createHint })

/** Refuses a new Project under `parent` (null: Home) deeper than PROJECT.maxDepth. Archived ancestors count: they are still there. */
function checkDepth(doc, parent) {
  let attemptedDepth = PROJECT.rootDepth + 1
  for (let id = parent; id !== null && id !== PROJECT.defaultId; id = projectById(doc, id, PROJECT.parentField).parent_project_id) attemptedDepth += 1
  if (attemptedDepth > PROJECT.maxDepth) throw refusal(CODE.projectDepthLimit, PROJECT.parentField, undefined, { maxDepth: PROJECT.maxDepth, attemptedDepth, hint: PROJECT.depthHint })
}

/**
 * Create one Project record atomically with its reserved Project Session id, immutable brief and single
 * handoff record. `options.reserve` is core's pure reserve called only after forest/icon/brief validation
 * passes; `options.sessionId` is accepted for direct callers. No Session is created or brief sent here.
 */
export function createProject(doc, args, newId, options = {}) {
  const { at = Date.now(), ownerWords = [], attachments, requestId: givenRequestId, reserve, sessionId: givenSessionId } = options
  const name = newName(projectName(args.name, 'name'))
  const parent = args.parent_project_id ?? null
  if (parent !== null) projectById(doc, parent, PROJECT.parentField)
  checkDepth(doc, parent)
  if (takenUnder(doc, parent, name, undefined, options.archived)) throw refusal(CODE.projectNameTaken, 'name')
  const icon = args.icon === undefined ? PROJECT.defaultIcon : projectIconId(args.icon, 'icon')
  const id = newId(ID.project)
  // Validates all three brief fields atomically before any reservation or write.
  const brief = buildProjectBrief(args, { projectId: id, at, ownerWords, attachments })
  const requestId = nonblank(givenRequestId) ? givenRequestId : newId(ID.handoffRequest)
  let sessionId = givenSessionId
  if (sessionId === undefined) {
    if (typeof reserve !== 'function') throw refusal(CODE.projectSessionUnavailable)
    const reserved = reserve({ requestId, position: PROJECT.session.position })
    sessionId = isRecord(reserved) ? reserved.sessionId : undefined
  }
  if (!nonblank(sessionId) || !sessionId.startsWith(PROJECT.session.prefix)) throw refusal(CODE.projectSessionUnavailable)
  const project = {
    id, name, parent_project_id: parent, icon,
    projectSessionId: sessionId,
    projectSessionStatus: PROJECT.session.status.starting,
    brief,
    projectHandoff: { requestId, state: PROJECT.session.handoff.reserved },
    firstTurn: PROJECT.firstTurn.awaited,
  }
  return { doc: { ...doc, projects: [...doc.projects, project] }, id: project.id, project }
}

export function renameProject(doc, args, field = 'id', archived = undefined) {
  const project = projectById(doc, args.id, field)
  const name = projectName(args.name, 'name')
  if (project.name === name) return { doc, id: project.id }
  newName(name)
  if (takenUnder(doc, project.parent_project_id, name, project.id, archived)) throw refusal(CODE.projectNameTaken, 'name')
  return { doc: { ...doc, projects: doc.projects.with(doc.projects.indexOf(project), { ...project, name }) }, id: project.id }
}

/**
 * Choose a Project's built-in icon (the caller checks deletion claim/project existence first). Choosing one also
 * clears a self-drawn icon and its colour (owner decision, docs/project-icon.md), even when the built-in id is unchanged.
 */
export function changeProjectIcon(doc, id, icon, field = 'projectId') {
  const project = projectById(doc, id, field)
  const next = withBuiltInIcon(project, icon)
  if (next === project) return { doc, id: project.id }
  return { doc: { ...doc, projects: doc.projects.with(doc.projects.indexOf(project), next) }, id: project.id }
}

/** `project` on built-in `icon` with any self-drawn icon and colour cleared (changeProjectIcon), or `project` itself when nothing changes. */
export function withBuiltInIcon(project, icon) {
  const nextIcon = projectIconId(icon, 'icon')
  if (projectIconOf(project) === nextIcon && project.drawnIcon == null && project.iconColor == null) return project
  return { ...withoutDrawnIcon(project), icon: nextIcon }
}

/** The deletion's exact scope; its confirm token binds the caller and every member and Project session, so a changed scope is stale even at equal counts. */
export function deletionScope(doc, id, caller) {
  if (id === PROJECT.defaultId) throw refusal(CODE.defaultProject, 'id')
  projectById(doc, id, 'id')
  const view = projection(doc)
  const projectIds = view.descendants(id)
  const inside = new Set(projectIds)
  const tasks = doc.tasks.filter((task) => inside.has(task.project_id))
  const taskIds = new Set(tasks.map((task) => task.id))
  const bindings = activeBindings(doc).filter((binding) => taskIds.has(binding.taskId))
  const sessions = new Set(bindings.map(sessionKey))
  // PS1: removed Projects' bound Project Sessions are archived before finalizing; snapshot their ids in the claim.
  const projectSessionIds = projectIds.map((projectId) => boundProjectSessionId(view.byId.get(projectId))).filter((sessionId) => sessionId !== null)
  // The subtree's own procedures go with it; tasks keep their copies (docs/design/taskboard-procedure §2.6).
  const procedureIds = doc.procedures.filter((item) => inside.has(item.project_id)).map((item) => item.id)
  const path = view.path(id)
  // Every member's path is reviewed in the preview, so a renamed descendant is a changed scope too.
  const token = createHash(PROJECT.token.algorithm).update(JSON.stringify([
    caller, id, projectIds.map((projectId) => [projectId, view.path(projectId)]), tasks.map((task) => [task.id, task.version]), bindings.map((binding) => binding.bindingId), procedureIds, projectSessionIds,
  ])).digest(PROJECT.token.encoding)
  return {
    id, project_path: path, project_ids: projectIds, projects: projectIds.length, task_ids: [...taskIds], tasks: taskIds.size,
    procedure_ids: procedureIds, procedures: procedureIds.length,
    project_session_ids: projectSessionIds, project_sessions: projectSessionIds.length,
    sessions: sessions.size, destination: view.ref(PROJECT.defaultId), confirm_token: token,
  }
}

/**
 * Main's identity icon: Default Project's self-drawn icon with its colour and revision; after a clear, the clear
 * with its revision (`drawnIcon` and `iconColor` null), so a replay of the cleared drawing is stale downstream;
 * null when main never had a drawing.
 */
export function mainIconOf(doc) {
  const project = doc.projects.find((item) => item.id === PROJECT.defaultId)
  if (project?.drawnIcon == null && project?.iconRevision == null) return null
  const { drawnIcon, iconColor, iconRevision } = drawnFieldsOf(project)
  return { drawnIcon, iconColor, iconRevision }
}

export const claimOf = (doc) => doc.deletion && { projects: new Set(doc.deletion.project_ids), tasks: new Set(doc.deletion.task_ids) }

/**
 * The store's fence while a deletion is claimed: no write but the deletion's own may touch a claimed
 * folder, procedure or task, move a task in, or attach/detach a claimed task's binding. Bookkeeping
 * (activity, wakes, outbox, reports) stays free.
 */
export function fenceDeletion(before, proposed, operationId) {
  const claim = claimOf(before)
  if (!claim || operationId === before.deletion.operation_id) return
  const refuse = () => { throw refusal(CODE.projectDeleting) }
  if (proposed.deletion !== before.deletion) refuse()
  if (proposed.projects !== before.projects) {
    const prior = new Map(before.projects.map((project) => [project.id, project]))
    const next = new Map(proposed.projects.map((project) => [project.id, project]))
    if ([...claim.projects].some((id) => next.get(id) !== prior.get(id))) refuse()
    if (proposed.projects.some((project) => prior.get(project.id) !== project && claim.projects.has(project.parent_project_id))) refuse()
  }
  if (proposed.procedures !== before.procedures) {
    // Both membership sets count: a claimed folder's record removed (a competing delete) changes it as
    // much as one added or edited, and the deletion's own commit is the one that removes them.
    const claimed = (doc) => new Map(doc.procedures.filter((item) => claim.projects.has(item.project_id)).map((item) => [item.id, item]))
    const prior = claimed(before)
    const next = claimed(proposed)
    if (prior.size !== next.size || [...next].some(([id, item]) => prior.get(id) !== item)) refuse()
  }
  if (proposed.tasks !== before.tasks) {
    const prior = new Map(before.tasks.map((task) => [task.id, task]))
    for (const task of proposed.tasks) {
      if (prior.get(task.id) === task) continue
      if (claim.tasks.has(task.id) || claim.projects.has(task.project_id)) refuse()
    }
  }
  if (proposed.bindings !== before.bindings) {
    // Only live membership is fenced: a report on a binding or pruning old history is bookkeeping.
    const live = (doc) => activeBindings(doc).filter((binding) => claim.tasks.has(binding.taskId)).map((binding) => binding.bindingId)
    const prior = new Set(live(before))
    const next = live(proposed)
    if (prior.size !== next.length || next.some((id) => !prior.has(id))) refuse()
  }
}
