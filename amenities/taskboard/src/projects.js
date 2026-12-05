/**
 * Projects (docs/design/taskboard-v3 "Stored facts and invariants"): nested board folders. Every task
 * lives in exactly one Project; a Project owns no status, worker, review or count of its own. One
 * projection per snapshot answers paths, direct and subtree counts for the tools, the owner's board
 * and the deletion preview alike, so they can never disagree. Pure: the caller passes ids and clocks.
 */
import { createHash } from 'node:crypto'
import { ID, LIMITS } from './constants/persistence.js'
import { PROJECT } from './constants/projects.js'
import { STATUSES } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { activeBindings } from './tasks.js'
import { extraKey, invalid, isRecord, refusal, taskText } from './board.js'

const zero = () => Object.fromEntries(STATUSES.map((status) => [status, 0]))
const add = (into, counts) => { for (const status of STATUSES) into[status] += counts[status] }
const corrupt = () => { throw refusal(CODE.unavailable) }

/**
 * The snapshot's forest, built once: children by parent (null = Home), direct tasks by Project,
 * preorder, paths and counts. Counts fold up the forest in reversed preorder (children before their
 * parent), so no recursion and no depth limit: O(Projects + tasks).
 */
export function projection(doc) {
  const byId = new Map(doc.projects.map((project) => [project.id, project]))
  const children = new Map([[null, []]])
  for (const project of doc.projects) {
    children.set(project.id, children.get(project.id) ?? [])
    const siblings = children.get(project.parent_project_id) ?? []
    children.set(project.parent_project_id, siblings)
    siblings.push(project)
  }
  const direct = new Map(doc.projects.map((project) => [project.id, zero()]))
  for (const task of doc.tasks) direct.get(task.project_id)[task.status] += 1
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
  /** This Project and every descendant, preorder. */
  const descendants = (id) => {
    const ids = []
    for (const stack = [id]; stack.length > 0;) {
      const current = stack.pop()
      ids.push(current)
      stack.push(...children.get(current).map((child) => child.id).reverse())
    }
    return ids
  }
  const entry = (project) => ({
    id: project.id, name: project.name, parent_project_id: project.parent_project_id, project_path: paths.get(project.id),
    direct: direct.get(project.id), subtree: subtree.get(project.id),
  })
  return Object.freeze({
    byId, children: (id) => children.get(id) ?? [], path: (id) => paths.get(id), descendants, home,
    order, entry, entries: () => order.map(entry),
    /** The Project and its path as results name it. */
    ref: (id) => ({ id, project_path: paths.get(id) }),
  })
}

/**
 * Structural integrity at open and at every write: the Default Project at Home, unique IDs, existing
 * parents, no cycle (an unreachable Project is in a cycle) and every task in a live Project. A
 * corrupt board is refused, never repaired into a plausible tree.
 */
export function assertForest(doc) {
  if (!doc.projects.every((project) => isRecord(project) && typeof project.id === 'string' && typeof project.name === 'string'
    && (project.parent_project_id === null || typeof project.parent_project_id === 'string'))) corrupt()
  const ids = new Set(doc.projects.map((project) => project.id))
  if (ids.size !== doc.projects.length || doc.projects.find((project) => project.id === PROJECT.defaultId)?.parent_project_id !== null) corrupt()
  if (doc.projects.some((project) => project.parent_project_id !== null && !ids.has(project.parent_project_id))) corrupt()
  if (doc.tasks.some((task) => !ids.has(task.project_id))) corrupt()
  if (projection(doc).order.length !== doc.projects.length) corrupt()
}

/** A Project name: trimmed NFC text in the title's bounds, one path segment, not an ID spelling. */
export function projectName(value, field) {
  const name = taskText(typeof value === 'string' ? value.normalize(PROJECT.normalForm) : value, LIMITS.titleChars, field)
  if (name.includes(PROJECT.separator) || PROJECT.dotSegments.includes(name) || PROJECT.idSpelling.test(name)) invalid(field)
  return name
}

const notFound = (field, details) => refusal(CODE.projectNotFound, field, undefined, details)

/** An existing Project by ID, or PROJECT_NOT_FOUND at `field` (IDs only: a path is not an ID). */
export function projectById(doc, id, field) {
  if (typeof id !== 'string') invalid(field)
  const project = doc.projects.find((item) => item.id === id)
  if (!project) throw notFound(field)
  return project
}

/**
 * A Project by ID or by exact path from Home (case-sensitive after NFC). A miss suggests the
 * children of the longest exactly matching prefix, and never creates anything (the caller must not
 * retry by creating the suggestion).
 */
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

const checkArgs = (args, keys) => {
  if (!isRecord(args)) invalid()
  const extra = extraKey(args, keys)
  if (extra !== undefined) invalid(extra)
}
const takenUnder = (doc, parent, name, except) => doc.projects.some((project) => project.parent_project_id === parent && project.name === name && project.id !== except)
const ARGS = Object.freeze({
  [PROJECT.action.create]: Object.freeze(['action', 'name', 'parent_project_id']),
  [PROJECT.action.rename]: Object.freeze(['action', 'id', 'name']),
  [PROJECT.action.list]: Object.freeze(['action']),
  [PROJECT.action.delete]: Object.freeze(['action', 'id', 'confirm_token']),
})
/** The tool's request checked against its action's keys (an unknown action names `action`). */
export function projectArgs(args) {
  if (!isRecord(args) || !Object.hasOwn(ARGS, args.action)) invalid('action')
  checkArgs(args, ARGS[args.action])
  return args
}

/** Create one folder under an existing Project or at Home; only create ever sets a parent. */
export function createProject(doc, args, newId) {
  const name = projectName(args.name, 'name')
  const parent = args.parent_project_id ?? null
  if (parent !== null) projectById(doc, parent, 'parent_project_id')
  if (takenUnder(doc, parent, name)) throw refusal(CODE.projectNameTaken, 'name')
  const project = { id: newId(ID.project), name, parent_project_id: parent }
  return { doc: { ...doc, projects: [...doc.projects, project] }, id: project.id }
}

/** Rename changes only that Project's name; its descendants' paths follow at once (no alias kept). */
export function renameProject(doc, args) {
  const project = projectById(doc, args.id, 'id')
  const name = projectName(args.name, 'name')
  if (project.name === name) return { doc, id: project.id }
  if (takenUnder(doc, project.parent_project_id, name, project.id)) throw refusal(CODE.projectNameTaken, 'name')
  return { doc: { ...doc, projects: doc.projects.with(doc.projects.indexOf(project), { ...project, name }) }, id: project.id }
}

/**
 * The deletion's exact scope by ID: the subtree's Projects, its tasks (with their versions), the
 * active bindings on them and the distinct sessions to stop and release. The confirm token binds the
 * caller, target, path and all of these, so a confirm against a changed scope is stale even when the
 * counts happen to match.
 */
export function deletionScope(doc, id, caller) {
  if (id === PROJECT.defaultId) throw refusal(CODE.defaultProject, 'id')
  projectById(doc, id, 'id')
  const view = projection(doc)
  const projectIds = view.descendants(id)
  const inside = new Set(projectIds)
  const tasks = doc.tasks.filter((task) => inside.has(task.project_id))
  const taskIds = new Set(tasks.map((task) => task.id))
  const bindings = activeBindings(doc).filter((binding) => taskIds.has(binding.taskId))
  const sessions = new Set(bindings.map((binding) => JSON.stringify([binding.targetId, binding.endpointEpoch, binding.sessionId])))
  // The subtree's own procedures go with it; tasks keep their copies (docs/design/taskboard-procedure §2.6).
  const procedureIds = doc.procedures.filter((item) => inside.has(item.project_id)).map((item) => item.id)
  const path = view.path(id)
  // Every member's path is reviewed in the preview, so a renamed descendant is a changed scope too.
  const token = createHash(PROJECT.token.algorithm).update(JSON.stringify([
    caller, id, projectIds.map((projectId) => [projectId, view.path(projectId)]), tasks.map((task) => [task.id, task.version]), bindings.map((binding) => binding.bindingId), procedureIds,
  ])).digest(PROJECT.token.encoding)
  return {
    id, project_path: path, project_ids: projectIds, projects: projectIds.length, task_ids: [...taskIds], tasks: taskIds.size,
    procedure_ids: procedureIds, procedures: procedureIds.length,
    sessions: sessions.size, destination: view.ref(PROJECT.defaultId), confirm_token: token,
  }
}

/** A deletion's claimed members, or undefined when no deletion is in flight. */
export const claimOf = (doc) => doc.deletion && { projects: new Set(doc.deletion.project_ids), tasks: new Set(doc.deletion.task_ids) }

/**
 * The store's fence while a deletion is claimed: no write but the deletion's own may touch a claimed
 * folder (rename, a child), a claimed task (any edit), move a task in, or attach/detach a claimed
 * task's binding. Bookkeeping (activity, wakes, outbox, reports) stays free. Applied to the writer's
 * proposal before dependency latching, which only records resolution evidence.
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
