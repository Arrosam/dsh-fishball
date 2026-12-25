/**
 * Procedures (docs/design/taskboard-procedure): the library of reusable ordered stages of parallel
 * steps, and a task's own copy, walked one stage at a time with a new session per step. Library
 * records and copies never share state. Pure: the caller passes the board, ids and clocks.
 */
import { ID, LIMITS } from './constants/persistence.js'
import { PROCEDURE } from './constants/procedures.js'
import { STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { actionArgs, checkFields, checkVersion, invalid, refusal, revisedTask, taskText } from './input.js'
import { isHidden } from './project-handoff.js'
import { projectById, projectName } from './projects.js'

const { pending: PENDING, skipped: SKIPPED } = PROCEDURE.status
const ENDED = Object.freeze([STATUS.done, SKIPPED])
/** A current step's statuses that work may still change (attach, done, block); awaiting_review waits on the owner. */
const WORKING = Object.freeze([STATUS.inProgress, STATUS.blocked])
const UNFINISHED = Object.freeze([...WORKING, STATUS.awaitingReview])
const FIELD = Object.freeze({
  stage: Object.freeze(['steps']),
  step: Object.freeze(['name', 'instruction', 'review', 'autoJudge']),
  inline: Object.freeze(['name', 'stages']),
})
const LIBRARY_ARGS = Object.freeze({
  [PROCEDURE.action.list]: Object.freeze(['action', 'project']),
  [PROCEDURE.action.create]: Object.freeze(['action', 'name', 'project_id', 'stages']),
  [PROCEDURE.action.update]: Object.freeze(['action', 'id', 'expectedVersion', 'name', 'stages']),
  [PROCEDURE.action.delete]: Object.freeze(['action', 'id']),
})
const STEP_ARGS = Object.freeze({
  [PROCEDURE.stepAction.done]: Object.freeze(['taskId', 'stepId', 'action', 'expectedVersion', 'review']),
  [PROCEDURE.stepAction.skip]: Object.freeze(['taskId', 'stepId', 'action', 'expectedVersion']),
  [PROCEDURE.stepAction.redo]: Object.freeze(['taskId', 'stepId', 'action', 'expectedVersion', 'note']),
  [PROCEDURE.stepAction.revise]: Object.freeze(['taskId', 'action', 'stages', 'expectedVersion']),
  [PROCEDURE.stepAction.block]: Object.freeze(['taskId', 'stepId', 'action', 'expectedVersion', 'block']),
})
/** Omitted is '', any non-string (null too) is refused. */
const optionalText = (value, bounds, field) => taskText(value === undefined ? '' : value, bounds, field)
const path = (field, index, key) => field + '[' + index + ']' + (key ? '.' + key : '')
const inRange = (list, bounds) => Array.isArray(list) && list.length >= bounds.min && list.length <= bounds.max
function normalizeStep(step, field) {
  checkFields(step, FIELD.step, field)
  if (step.review !== undefined && typeof step.review !== 'boolean') invalid(field + '.review')
  return {
    name: taskText(step.name, PROCEDURE.stepNameChars, field + '.name'),
    instruction: taskText(step.instruction ?? '', PROCEDURE.instructionChars, field + '.instruction'),
    review: step.review === true,
    autoJudge: optionalText(step.autoJudge, PROCEDURE.autoJudgeChars, field + '.autoJudge'),
  }
}

function normalizeStages(value, field, bounds = PROCEDURE.stages) {
  if (!inRange(value, bounds)) invalid(field)
  return value.map((stage, index) => {
    checkFields(stage, FIELD.stage, path(field, index))
    if (!inRange(stage.steps, PROCEDURE.steps)) invalid(path(field, index, 'steps'))
    return { steps: stage.steps.map((step, at) => normalizeStep(step, path(path(field, index, 'steps'), at))) }
  })
}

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

const tasksUsing = (doc, id) => doc.tasks.filter((task) => task.procedure?.source?.id === id).length
export function deleteProcedure(doc, args) {
  const index = indexOf(doc, args.id)
  return { doc: { ...doc, procedures: doc.procedures.toSpliced(index, 1) }, deleted: args.id, tasks_using: tasksUsing(doc, args.id) }
}

/** The procedures a task in `projectId` may use (the owner, Q2: subprojects inherit): its Project's, each ancestor's nearest first but an archived one's, the global ones. */
export function availableTo(doc, projectId) {
  const byId = new Map(doc.projects.map((project) => [project.id, project]))
  const scopes = []
  for (let project = byId.get(projectId); project; project = byId.get(project.parent_project_id)) if (!isHidden(doc, project, projectId)) scopes.push(project.id)
  scopes.push(null)
  return scopes.flatMap((scope) => doc.procedures.filter((item) => item.project_id === scope))
}

export const libraryEntry = (doc, projects, procedure) => ({
  ...procedure, scope: procedure.project_id === null ? null : { project_id: procedure.project_id, project_path: projects.path(procedure.project_id) },
  tasks_using: tasksUsing(doc, procedure.id),
})

const runs = (stages, status, newId) => stages.map(({ steps }) => ({ steps: steps.map((step) => ({ id: newId(ID.step), ...step, status })) }))

/**
 * A task's copy of an available library procedure (by ID) or an inline `{name, stages}`. `open`: its first stage
 * opens now (its steps in_progress with no session); otherwise it stays unopened (every step pending) until an
 * attach to a first-stage step, or a watching task's fire, opens it (Task Board v4 §3).
 */
export function snapshotOf(doc, projectId, value, newId, field, open = true) {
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
  // Only the current stage's steps exist as tasks (in_progress); later ones are created when their stage opens.
  return { source: base.source, name: base.name, stage: 0, stages: [...runs([first], open ? STATUS.inProgress : PENDING, newId), ...runs(rest, PENDING, newId)] }
}

export const isComplete = (procedure) => procedure.stage >= procedure.stages.length
export const currentSteps = (procedure) => procedure.stages[procedure.stage]?.steps ?? []
export const isEnded = (step) => ENDED.includes(step.status)
/** A procedure held before its first stage (every current step pending): its task acts as a plain task until it opens. */
export const isUnopened = (procedure) => !isComplete(procedure) && currentSteps(procedure).every((step) => step.status === PENDING)
export const isIncomplete = (procedure) => procedure !== undefined && !isComplete(procedure)
/** The current stage's steps not yet done or skipped. */
export const unendedSteps = (procedure) => currentSteps(procedure).filter((step) => !isEnded(step))
function locate(procedure, stepId) {
  if (typeof stepId !== 'string') invalid('stepId')
  for (const [stage, { steps }] of procedure.stages.entries()) {
    const index = steps.findIndex((step) => step.id === stepId)
    if (index >= 0) return { stage, index, step: steps[index] }
  }
  throw refusal(CODE.stepNotFound, 'stepId')
}
function currentStep(procedure, stepId, statuses) {
  const found = locate(procedure, stepId)
  if (found.stage !== procedure.stage || !statuses.includes(found.step.status)) throw refusal(CODE.stepNotOpen, 'stepId')
  return found
}
const mapSteps = (procedure, fn) => ({ ...procedure, stages: procedure.stages.map((stage, index) => ({ steps: stage.steps.map((step) => fn(step, index)) })) })
/** `procedure` with step `stepId` replaced by `fn(step)`. */
export const withStep = (procedure, stepId, fn) => mapSteps(procedure, (step) => (step.id === stepId ? fn(step) : step))
/** A step moved to another status leaves its block, reason, review and step-judge handoff behind (as tasks.js withTasks does); its history stays. */
export const changedStep = ({ block: _block, blockedReason: _reason, review_record: _record, endedAt: _ended, handoff: _handoff, ...step }, changes) => ({ ...step, ...changes })
/** A rewound step forgets its last run's redo note and the owner's decision on it (a stale approval must not stand). */
const rewound = ({ note: _note, decision: _decision, ...step }) => step
/** Whether a redo of `stepId` reopens an owner-review step or rewinds a step the owner approved (only Fishball may, the owner 2026-12-07). */
export function redoesReview(procedure, stepId) {
  const { stage, step } = locate(procedure, stepId)
  return step.review || procedure.stages.slice(stage + 1).some(({ steps }) => steps.some((item) => item.decision === PROCEDURE.decision.approved))
}
/** Times a step was opened (Q3): stored, else 0 while pending and 1 for one stored before runs were counted; reopening adds one. */
export const runOf = (step) => step.run ?? (step.status === PENDING ? 0 : PROCEDURE.firstRun)
const runField = (step) => (runOf(step) ? { run: runOf(step) } : {})
const reopened = (step, note) => changedStep(rewound(step), { status: STATUS.inProgress, run: runOf(step) + 1, ...(note ? { note } : {}) })
const ended = (procedure, stepId, status, at, extra) => withStep(procedure, stepId, (step) => changedStep(step, { status, endedAt: at, ...extra }))

/** An unopened procedure's first stage opened (its steps in_progress with no session); the same procedure otherwise. */
export const opened = (procedure) => (isUnopened(procedure) ? mapSteps(procedure, (step, index) => (index === procedure.stage ? reopened(step) : step)) : procedure)

/**
 * A watching task's procedure (its reaction) made ready for the next fire on a re-arm, and again at the fire (one that
 * finished after the re-arm, watches.js fire): a finished or unopened one is unopened again from its first stage (an
 * unopened one already is); one still in flight continues (the owner, 2026-12-09; design README).
 */
export const rearmed = (procedure) => (procedure !== undefined && isComplete(procedure)
  ? { ...mapSteps(procedure, (step) => changedStep(rewound(step), { status: PENDING })), stage: 0 } : procedure)

/** The next stage opened once every current step is done or skipped (its steps created as in_progress); the same procedure otherwise. */
export function advanced(procedure) {
  if (isComplete(procedure) || !currentSteps(procedure).every(isEnded)) return procedure
  const stage = procedure.stage + 1
  return { ...mapSteps(procedure, (step, index) => (index === stage ? reopened(step) : step)), stage }
}

/** The step a new binding works on: an unstaffed working step of the current stage; none for a complete procedure (rework after Send back). */
export function claimStep(procedure, bindings, stepId) {
  const given = stepId !== undefined && stepId !== null
  if (!isIncomplete(procedure)) {
    if (given) throw refusal(procedure ? CODE.procedureComplete : CODE.noProcedure, 'stepId')
    return null
  }
  if (!given) throw refusal(CODE.stepRequired, 'stepId')
  currentStep(procedure, stepId, WORKING)
  if (bindings.some((binding) => binding.stepId === stepId)) throw refusal(CODE.stepAlreadyStaffed, 'stepId')
  return stepId
}

/** A closed task's unfinished current steps start again from in_progress: their sessions are gone and their reviews void. */
export const resetSteps = (procedure) => mapSteps(procedure, (step, index) => (
  index === procedure.stage && UNFINISHED.includes(step.status) && step.status !== STATUS.inProgress ? changedStep(step, { status: STATUS.inProgress }) : step))
const reviewing = (step) => step.status === STATUS.awaitingReview && step.review_record
export const stepReviews = (task) => (isIncomplete(task.procedure) ? currentSteps(task.procedure).filter(reviewing) : [])
export const stepReviewOf = (task, reviewId) => (task ? stepReviews(task).find((step) => step.review_record.id === reviewId) : undefined)
/** A procedure as the board shows it; each unfinished step of the current stage carries its own wake (`wakeOf(step)`). */
export const procedureView = (procedure, bindings, wakeOf) => ({
  source: procedure.source, name: procedure.name, stage: procedure.stage, complete: isComplete(procedure),
  stages: procedure.stages.map(({ steps }, index) => ({
    steps: steps.map((step) => ({
      autoJudge: '', ...step, ...runField(step), sessions: bindings.filter((binding) => binding.stepId === step.id).map((binding) => binding.bindingId),
      ...(index === procedure.stage && !isEnded(step) ? { wake: wakeOf(step) } : {}),
    })),
  })),
})

export function stepArgs(args) {
  actionArgs(args, STEP_ARGS)
  if (typeof args.taskId !== 'string') invalid('taskId')
  return args
}

/** One taskboard_step change and the steps whose sessions end (`closing`); the stage advances as the task settles (tasks.js). */
export function stepped(procedure, change, { at, newId }) {
  if (!procedure) throw refusal(CODE.noProcedure, 'taskId')
  const { action, stepId } = change
  if (action !== PROCEDURE.stepAction.redo && isComplete(procedure)) throw refusal(CODE.procedureComplete, 'taskId')
  switch (action) {
    case PROCEDURE.stepAction.done: {
      const { step } = currentStep(procedure, stepId, WORKING)
      // Only a step flagged for the owner's review waits for it (m06865); any other is done at once.
      if (step.review) return { procedure: withStep(procedure, stepId, (item) => changedStep(item, { status: STATUS.awaitingReview, review_record: change.review() })), closing: [], step }
      return { procedure: ended(procedure, stepId, STATUS.done, at), closing: [stepId], step }
    }
    case PROCEDURE.stepAction.skip: {
      const { step } = currentStep(procedure, stepId, UNFINISHED)
      return { procedure: ended(procedure, stepId, SKIPPED, at), closing: [stepId], step }
    }
    case PROCEDURE.stepAction.block: {
      const { step } = currentStep(procedure, stepId, WORKING)
      // Blocked again replaces the hook as a task's does, keeping the block's reason (a wait stays a wait).
      return { procedure: withStep(procedure, stepId, (item) => (item.status === STATUS.blocked ? { ...item, ...change.block(item) } : changedStep(item, change.block(item)))), closing: [], step }
    }
    case PROCEDURE.stepAction.redo: {
      // Any step of the current or an earlier stage; an earlier one rewinds the procedure there and
      // every later step is pending again. Redo means a new session: the step's own ones end too.
      const { stage, step } = locate(procedure, stepId)
      if (stage > procedure.stage) throw refusal(CODE.stepNotOpen, 'stepId')
      const note = optionalText(change.note, PROCEDURE.noteChars, 'note')
      // A complete procedure's rework bindings name no step (null): reopening it ends them too, so
      // every live binding of an incomplete procedure names a step again.
      const closing = [stepId, ...(isComplete(procedure) ? [null] : []),
        ...procedure.stages.slice(stage + 1).flatMap(({ steps }) => steps.filter((item) => item.status !== PENDING && !isEnded(item)).map((item) => item.id))]
      const steps = mapSteps(procedure, (item, index) => (item.id === stepId ? reopened(item, note)
        : index > stage ? changedStep(rewound(item), { status: PENDING, ...runField(item) }) : item))
      return { procedure: { ...steps, stage }, closing, step }
    }
    default: {
      // Only the stages after the current one change; done and current stages are kept as they are.
      const kept = procedure.stages.slice(0, procedure.stage + 1)
      const later = normalizeStages(change.stages, 'stages', { min: 0, max: PROCEDURE.stages.max - kept.length })
      return { procedure: { ...procedure, stages: [...kept, ...runs(later, PENDING, newId)] }, closing: [] }
    }
  }
}

const reviewed = (procedure, stepId) => currentStep(procedure, stepId, [STATUS.awaitingReview])
export function approvedStep(procedure, stepId, at) {
  reviewed(procedure, stepId)
  return ended(procedure, stepId, STATUS.done, at, { decision: PROCEDURE.decision.approved })
}
export const sentBackStep = (procedure, stepId) => {
  reviewed(procedure, stepId)
  return withStep(procedure, stepId, (step) => changedStep(step, { status: STATUS.inProgress, decision: PROCEDURE.decision.sentBack }))
}
