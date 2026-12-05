/**
 * Procedures (docs/design/taskboard-procedure, approved 2026-12-04): reusable ordered stages, each of
 * one step or several parallel ones. The library lives on the board; a task that follows one holds its
 * own deep copy (`task.procedure`) whose steps it walks one stage at a time, each step with its own
 * newly attached session. Pure: the caller passes the board, ids and clocks; the service runs the
 * stops and releases of a step's sessions through the shared close (service.js closeTask).
 */
import { ID, LIMITS } from './constants/persistence.js'
import { PROCEDURE } from './constants/procedures.js'
import { BLOCKED_REASON, PROCEDURE_REASONS, SESSION_STATE, STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { checkFields, checkVersion, invalid, isRecord, refusal, revisedTask, taskText } from './board.js'
import { projectById, projectName } from './projects.js'

const STATE = PROCEDURE.state
const ENDED = Object.freeze([STATE.done, STATE.skipped])
/** Session states that supersede a step review: the step's own worker works (or waits) again. */
const REWORKING = Object.freeze([SESSION_STATE.running, SESSION_STATE.waiting])
const FIELD = Object.freeze({
  stage: Object.freeze(['steps']),
  step: Object.freeze(['name', 'instruction', 'review']),
  inline: Object.freeze(['name', 'stages']),
  [PROCEDURE.action.list]: Object.freeze(['action', 'project']),
  [PROCEDURE.action.create]: Object.freeze(['action', 'name', 'project_id', 'stages']),
  [PROCEDURE.action.update]: Object.freeze(['action', 'id', 'expectedVersion', 'name', 'stages']),
  [PROCEDURE.action.delete]: Object.freeze(['action', 'id']),
  stepArgs: Object.freeze({
    [PROCEDURE.stepAction.done]: Object.freeze(['taskId', 'stepId', 'action', 'expectedVersion', 'review']),
    [PROCEDURE.stepAction.skip]: Object.freeze(['taskId', 'stepId', 'action', 'expectedVersion']),
    [PROCEDURE.stepAction.redo]: Object.freeze(['taskId', 'stepId', 'action', 'expectedVersion']),
    [PROCEDURE.stepAction.revise]: Object.freeze(['taskId', 'action', 'stages', 'expectedVersion']),
  }),
})
const path = (field, index, key) => field + '[' + index + ']' + (key ? '.' + key : '')
const inRange = (list, bounds) => Array.isArray(list) && list.length >= bounds.min && list.length <= bounds.max

// ---- Library ------------------------------------------------------------------------------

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
export function procedureArgs(args) {
  if (!isRecord(args) || !Object.values(PROCEDURE.action).includes(args.action)) invalid('action')
  checkFields(args, FIELD[args.action])
  return args
}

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

// ---- A task's copy --------------------------------------------------------------------------

const runs = (stages, state, newId) => stages.map(({ steps }) => ({ steps: steps.map((step) => ({ id: newId(ID.step), ...step, state })) }))

/**
 * A task's own copy of a library procedure (by ID, available to its Project) or of an inline
 * temporary one (`{name, stages}`, source null). The first stage's steps are open, the others pending.
 */
export function snapshotOf(doc, projectId, value, newId, field) {
  let base
  if (typeof value === 'string') {
    const found = availableTo(doc, projectId).find((item) => item.id === value)
    if (!found) throw refusal(CODE.procedureNotFound, field)
    base = { source: { id: found.id, version: found.version, name: found.name, project_id: found.project_id }, name: found.name, stages: found.stages }
  } else {
    checkFields(value, FIELD.inline, field)
    base = { source: null, name: projectName(value.name, field + '.name'), stages: normalizeStages(value.stages, field + '.stages') }
  }
  const [first, ...rest] = base.stages
  return { source: base.source, name: base.name, stage: 0, stages: [...runs([first], STATE.open, newId), ...runs(rest, STATE.pending, newId)] }
}

export const isComplete = (procedure) => procedure.stage >= procedure.stages.length
export const currentSteps = (procedure) => procedure.stages[procedure.stage]?.steps ?? []
const isIncomplete = (procedure) => procedure !== undefined && !isComplete(procedure)

/** A step of the copy by id, or undefined. */
export const findStep = (procedure, stepId) => procedure?.stages.flatMap(({ steps }) => steps).find((step) => step.id === stepId)

function locate(procedure, stepId) {
  if (typeof stepId !== 'string') invalid('stepId')
  for (const [stage, { steps }] of procedure.stages.entries()) {
    const index = steps.findIndex((step) => step.id === stepId)
    if (index >= 0) return { stage, index, step: steps[index] }
  }
  throw refusal(CODE.stepNotFound, 'stepId')
}
/** A step of the current stage in one of `states`, or STEP_NOT_OPEN. */
function currentStep(procedure, stepId, states) {
  const found = locate(procedure, stepId)
  if (found.stage !== procedure.stage || !states.includes(found.step.state)) throw refusal(CODE.stepNotOpen, 'stepId')
  return found
}
const mapSteps = (procedure, fn) => ({ ...procedure, stages: procedure.stages.map((stage, index) => ({ steps: stage.steps.map((step) => fn(step, index)) })) })
const withoutRecord = ({ review_record: _record, endedAt: _ended, ...step }) => step
const reopened = (step) => ({ ...withoutRecord(step), state: STATE.open })

/** A completed current stage opens the next stage's steps in the same change. */
function advanced(procedure) {
  if (isComplete(procedure) || !currentSteps(procedure).every((step) => ENDED.includes(step.state))) return procedure
  const stage = procedure.stage + 1
  return { ...mapSteps(procedure, (step, index) => (index === stage ? { ...step, state: STATE.open } : step)), stage }
}

/**
 * The step a new binding works on (the design §2.5 "Attach"): while the procedure is incomplete, an
 * open step of the current stage with no live binding yet (one session per step, the owner's "each
 * with its own session"); none on a task without one or with a complete one (rework after Send back).
 */
export function claimStep(procedure, bindings, stepId) {
  const given = stepId !== undefined && stepId !== null
  if (!isIncomplete(procedure)) {
    if (given) throw refusal(procedure ? CODE.procedureComplete : CODE.noProcedure, 'stepId')
    return null
  }
  if (!given) throw refusal(CODE.stepRequired, 'stepId')
  currentStep(procedure, stepId, [STATE.open])
  if (bindings.some((binding) => binding.stepId === stepId)) throw refusal(CODE.stepAlreadyStaffed, 'stepId')
  return stepId
}

/** The open steps of the current stage that no live binding works on. */
export const unstaffed = (procedure, bindings) => (isIncomplete(procedure)
  ? currentSteps(procedure).filter((step) => step.state === STATE.open && !bindings.some((binding) => binding.stepId === step.id)).map((step) => step.id)
  : [])

/**
 * The block the procedure itself holds (contract rule 0b), or undefined: `next_step` while the
 * current stage has an open step and no live binding on any open step (the owner, Q4: the first
 * attach in a stage lifts it); `step_review` while no step is open and one waits on the owner.
 * `bindings`: the task's live bindings (or sessions), each with its `stepId`.
 */
export function procedureHold(procedure, bindings) {
  if (!isIncomplete(procedure)) return undefined
  const steps = currentSteps(procedure)
  const open = steps.filter((step) => step.state === STATE.open)
  if (open.length > 0) return open.some((step) => bindings.some((binding) => binding.stepId === step.id)) ? undefined : BLOCKED_REASON.nextStep
  return steps.some((step) => step.state === STATE.review) ? BLOCKED_REASON.stepReview : undefined
}

/**
 * The status move the procedure forces on a task whose (otherwise decided) status is `status`:
 * in_progress becomes blocked with the hold; a procedure block follows its hold (another reason, or
 * in_progress once it lifts). Todo, watching, an authored block and the closed statuses are left alone.
 */
export function procedureChange(task, bindings, status = task.status) {
  const hold = procedureHold(task.procedure, bindings)
  if (status === STATUS.inProgress) return hold && { status: STATUS.blocked, blockedReason: hold }
  if (status !== STATUS.blocked || !PROCEDURE_REASONS.includes(task.blockedReason)) return undefined
  if (hold === undefined) return { status: STATUS.inProgress }
  return hold === task.blockedReason ? undefined : { status: STATUS.blocked, blockedReason: hold }
}

/** A step review is superseded when that step's session runs or waits again: the step is open for rework. */
export function supersededReviews(procedure, sessions) {
  if (!isIncomplete(procedure)) return procedure
  const busy = new Set(sessions.filter((session) => REWORKING.includes(session.state)).map((session) => session.stepId))
  const changed = currentSteps(procedure).some((step) => step.state === STATE.review && busy.has(step.id))
  return changed ? mapSteps(procedure, (step) => (step.state === STATE.review && busy.has(step.id) ? reopened(step) : step)) : procedure
}

/** A closing task never keeps a stale step review (the design, §2.5 "Owner Drop / close"). */
export const withoutStepReviews = (procedure) => mapSteps(procedure, (step) => (step.state === STATE.review ? reopened(step) : step))

/** The current step whose review is `reviewId`, or undefined. */
export const stepReviewOf = (task, reviewId) => (isIncomplete(task?.procedure)
  ? currentSteps(task.procedure).find((step) => step.state === STATE.review && step.review_record?.id === reviewId)
  : undefined)
/** Every step review a task waits on. */
export const stepReviews = (task) => (isIncomplete(task.procedure) ? currentSteps(task.procedure).filter((step) => step.state === STATE.review && step.review_record) : [])

// ---- Step actions -----------------------------------------------------------------------------

/** taskboard_step's request checked against its action's keys. */
export function stepArgs(args) {
  if (!isRecord(args) || !Object.hasOwn(FIELD.stepArgs, args.action)) invalid('action')
  checkFields(args, FIELD.stepArgs[args.action])
  if (typeof args.taskId !== 'string') invalid('taskId')
  return args
}

/**
 * The procedure after one step change, and the steps whose sessions end with it (`closing`: stopped,
 * detached and released through the shared close). Refusals: NO_PROCEDURE, STEP_NOT_FOUND,
 * STEP_NOT_OPEN, PROCEDURE_COMPLETE. A review payload is the caller's (service.js).
 * @param change - {action, stepId?, stages?, review(): the step's normalized review record, asked for only by a review step's done}
 */
export function stepped(procedure, change, { at, newId }) {
  if (!procedure) throw refusal(CODE.noProcedure, 'taskId')
  const { action, stepId } = change
  if (action !== PROCEDURE.stepAction.redo && isComplete(procedure)) throw refusal(CODE.procedureComplete, 'taskId')
  const set = (state, extra) => (step) => (step.id === stepId ? { ...withoutRecord(step), state, ...extra } : step)
  switch (action) {
    case PROCEDURE.stepAction.done: {
      const { step } = currentStep(procedure, stepId, [STATE.open])
      if (step.review) return { procedure: mapSteps(procedure, set(STATE.review, { review_record: change.review() })), closing: [], step }
      return { procedure: advanced(mapSteps(procedure, set(STATE.done, { endedAt: at }))), closing: [stepId], step }
    }
    case PROCEDURE.stepAction.skip: {
      const { step } = currentStep(procedure, stepId, [STATE.open, STATE.review])
      return { procedure: advanced(mapSteps(procedure, set(STATE.skipped, { endedAt: at }))), closing: [stepId], step }
    }
    case PROCEDURE.stepAction.redo: {
      // Any step of the current or an earlier stage; an earlier one rewinds the procedure there and
      // every later step is pending again. Redo means a new session: the step's own ones end too.
      const { stage, step } = locate(procedure, stepId)
      if (stage > procedure.stage) throw refusal(CODE.stepNotOpen, 'stepId')
      // A complete procedure's rework bindings name no step (null): reopening it ends them too, so
      // every live binding of an incomplete procedure names a step again.
      const closing = [stepId, ...(isComplete(procedure) ? [null] : []),
        ...procedure.stages.slice(stage + 1).flatMap(({ steps }) => steps.filter((item) => !ENDED.includes(item.state) && item.state !== STATE.pending).map((item) => item.id))]
      const rewound = mapSteps(procedure, (item, index) => (item.id === stepId ? reopened(item) : index > stage ? { ...withoutRecord(item), state: STATE.pending } : item))
      return { procedure: { ...rewound, stage }, closing, step }
    }
    default: {
      // Only the stages after the current one change; done and current stages are kept as they are.
      const kept = procedure.stages.slice(0, procedure.stage + 1)
      const later = normalizeStages(change.stages, 'stages', { min: 0, max: PROCEDURE.stages.max - kept.length })
      return { procedure: { ...procedure, stages: [...kept, ...runs(later, STATE.pending, newId)] }, closing: [] }
    }
  }
}

/** The step that `approve` (the owner's) ends and the procedure after it, or STEP_NOT_OPEN. */
export function approvedStep(procedure, stepId, at) {
  currentStep(procedure, stepId, [STATE.review])
  return advanced(mapSteps(procedure, (step) => (step.id === stepId ? { ...withoutRecord(step), state: STATE.done, endedAt: at } : step)))
}
/** A step review sent back: the step is open again. */
export const sentBackStep = (procedure, stepId) => {
  currentStep(procedure, stepId, [STATE.review])
  return mapSteps(procedure, (step) => (step.id === stepId ? reopened(step) : step))
}

/** The read tool's and the UI's copy: each step names its live bindings. */
export const procedureView = (procedure, bindings) => ({
  source: procedure.source, name: procedure.name, stage: procedure.stage, complete: isComplete(procedure),
  stages: procedure.stages.map(({ steps }) => ({
    steps: steps.map((step) => ({ ...step, sessions: bindings.filter((binding) => binding.stepId === step.id).map((binding) => binding.bindingId) })),
  })),
})
