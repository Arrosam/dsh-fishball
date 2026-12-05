/**
 * The procedure library (docs/design/taskboard-procedure, approved 2026-12-04): reusable ordered
 * stages, each of one step or several parallel ones, on the board. A task copies one at use
 * (procedure-snapshot.js); library records and task copies never share state. Pure: the caller
 * passes the board, ids and clocks.
 */
import { ID, LIMITS } from './constants/persistence.js'
import { PROCEDURE } from './constants/procedures.js'
import { CODE } from './constants/transitions.js'
import { actionArgs, checkFields, invalid, refusal, taskText } from './input.js'
import { checkVersion, revisedTask } from './revision.js'
import { projectById, projectName } from './projects.js'

const FIELD = Object.freeze({
  stage: Object.freeze(['steps']),
  step: Object.freeze(['name', 'instruction', 'review']),
})
/** taskboard_procedure's (and the owner route's) keys per action. */
const LIBRARY_ARGS = Object.freeze({
  [PROCEDURE.action.list]: Object.freeze(['action', 'project']),
  [PROCEDURE.action.create]: Object.freeze(['action', 'name', 'project_id', 'stages']),
  [PROCEDURE.action.update]: Object.freeze(['action', 'id', 'expectedVersion', 'name', 'stages']),
  [PROCEDURE.action.delete]: Object.freeze(['action', 'id']),
})
const path = (field, index, key) => field + '[' + index + ']' + (key ? '.' + key : '')
const inRange = (list, bounds) => Array.isArray(list) && list.length >= bounds.min && list.length <= bounds.max

function normalizeStep(step, field) {
  checkFields(step, FIELD.step, field)
  if (step.review !== undefined && typeof step.review !== 'boolean') invalid(field + '.review')
  return {
    name: taskText(step.name, PROCEDURE.stepNameChars, field + '.name'),
    instruction: taskText(step.instruction ?? '', PROCEDURE.instructionChars, field + '.instruction'),
    review: step.review === true,
  }
}

/** Stages as the library stores them: `bounds` stages (default 1–20) of 1–5 checked steps each. */

export function normalizeStages(value, field, bounds = PROCEDURE.stages) {
  if (!inRange(value, bounds)) invalid(field)
  return value.map((stage, index) => {
    checkFields(stage, FIELD.stage, path(field, index))
    if (!inRange(stage.steps, PROCEDURE.steps)) invalid(path(field, index, 'steps'))
    return { steps: stage.steps.map((step, at) => normalizeStep(step, path(path(field, index, 'steps'), at))) }
  })
}

/** The tool's (and the owner route's) request checked against its action's keys. */
export const procedureArgs = (args) => actionArgs(args, LIBRARY_ARGS)

const indexOf = (doc, id) => {
  if (typeof id !== 'string') invalid('id')
  const index = doc.procedures.findIndex((item) => item.id === id)
  if (index < 0) throw refusal(CODE.procedureNotFound, 'id')
  return index
}
const checkName = (doc, scope, value, except) => {
  const name = projectName(value, 'name')
  // Unique within one scope only: Fishball and the UI always refer to IDs.
  if (doc.procedures.some((item) => item.project_id === scope && item.name === name && item.id !== except)) throw refusal(CODE.procedureNameTaken, 'name')
  return name
}

export function createProcedure(doc, args, at, newId) {
  const scope = args.project_id ?? null
  if (scope !== null) projectById(doc, scope, 'project_id')
  const name = checkName(doc, scope, args.name)
  const stages = normalizeStages(args.stages, 'stages')
  if (doc.procedures.length >= PROCEDURE.perBoard) throw refusal(CODE.limitReached, 'procedures')
  const procedure = { id: newId(ID.procedure), project_id: scope, name, stages, version: LIMITS.firstVersion, createdAt: at, updatedAt: at }
  return { doc: { ...doc, procedures: [...doc.procedures, procedure] }, id: procedure.id }
}

/** A new name and/or whole stages under the version Fishball or the owner read; the scope never changes. */
export function updateProcedure(doc, args, at) {
  const index = indexOf(doc, args.id)
  const previous = doc.procedures[index]
  if (!Number.isSafeInteger(args.expectedVersion)) invalid('expectedVersion')
  checkVersion(previous, args.expectedVersion)
  if (args.name === undefined && args.stages === undefined) invalid('name|stages')
  const changes = {
    ...(args.name === undefined ? {} : { name: checkName(doc, previous.project_id, args.name, previous.id) }),
    ...(args.stages === undefined ? {} : { stages: normalizeStages(args.stages, 'stages') }),
  }
  const procedure = revisedTask(previous, changes, at)
  return { doc: procedure === previous ? doc : { ...doc, procedures: doc.procedures.with(index, procedure) }, id: previous.id }
}

export const tasksUsing = (doc, id) => doc.tasks.filter((task) => task.procedure?.source?.id === id).length

/** Tasks keep their copies, so a deletion changes no task and needs no preview. */
export function deleteProcedure(doc, args) {
  const index = indexOf(doc, args.id)
  return { doc: { ...doc, procedures: doc.procedures.toSpliced(index, 1) }, deleted: args.id, tasks_using: tasksUsing(doc, args.id) }
}

/**
 * The procedures a task in `projectId` may use (the owner, Q2: subprojects inherit): that Project's,
 * then each ancestor's nearest first, then the global ones.
 */
export function availableTo(doc, projectId) {
  const byId = new Map(doc.projects.map((project) => [project.id, project]))
  const scopes = []
  for (let project = byId.get(projectId); project; project = byId.get(project.parent_project_id)) scopes.push(project.id)
  scopes.push(null)
  return scopes.flatMap((scope) => doc.procedures.filter((item) => item.project_id === scope))
}

/** A library record as the tools and the UI list it: its scope's path, and how many tasks copied it. */
export const libraryEntry = (doc, projects, procedure) => ({
  ...procedure, scope: procedure.project_id === null ? null : { project_id: procedure.project_id, project_path: projects.path(procedure.project_id) },
  tasks_using: tasksUsing(doc, procedure.id),
})
