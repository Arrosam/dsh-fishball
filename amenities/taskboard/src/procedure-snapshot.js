/**
 * A task's own copy of a procedure (docs/design/taskboard-procedure): its stages walked one at a time,
 * each step with its own newly attached session, and what the copy means for the task (the step gate,
 * step reviews, the procedure's hold). The step actions that change it are procedure-transitions.js.
 * Pure: the caller passes the board, ids and clocks.
 */
import { ID } from './constants/persistence.js'
import { PROCEDURE } from './constants/procedures.js'
import { BLOCKED_REASON, PROCEDURE_REASONS, SESSION_STATE, STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { checkFields, invalid, refusal } from './input.js'
import { projectName } from './projects.js'
import { availableTo, normalizeStages } from './procedure-library.js'

export const STATE = PROCEDURE.state
/** The step states that end a step (its stage may then advance). */
export const ENDED = Object.freeze([STATE.done, STATE.skipped])
/** Session states that supersede a step review: the step's own worker works (or waits) again. */
const REWORKING = Object.freeze([SESSION_STATE.running, SESSION_STATE.waiting])
/** A temporary procedure given inline to one task. */
const INLINE = Object.freeze(['name', 'stages'])

/** Steps as a copy holds them, each with a new ID, all in `state`. */
export const runs = (stages, state, newId) => stages.map(({ steps }) => ({ steps: steps.map((step) => ({ id: newId(ID.step), ...step, state })) }))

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
    checkFields(value, INLINE, field)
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

/** The located step, else STEP_NOT_FOUND. */
export function locate(procedure, stepId) {
  if (typeof stepId !== 'string') invalid('stepId')
  for (const [stage, { steps }] of procedure.stages.entries()) {
    const index = steps.findIndex((step) => step.id === stepId)
    if (index >= 0) return { stage, index, step: steps[index] }
  }
  throw refusal(CODE.stepNotFound, 'stepId')
}
/** A step of the current stage in one of `states`, or STEP_NOT_OPEN. */
export function currentStep(procedure, stepId, states) {
  const found = locate(procedure, stepId)
  if (found.stage !== procedure.stage || !states.includes(found.step.state)) throw refusal(CODE.stepNotOpen, 'stepId')
  return found
}
export const mapSteps = (procedure, fn) => ({ ...procedure, stages: procedure.stages.map((stage, index) => ({ steps: stage.steps.map((step) => fn(step, index)) })) })
export const withoutRecord = ({ review_record: _record, endedAt: _ended, ...step }) => step
export const reopened = (step) => ({ ...withoutRecord(step), state: STATE.open })
/** The copy with step `stepId` (its review record and end cleared) in `state`, plus `extra`. */
export const withStepState = (procedure, stepId, state, extra) => mapSteps(procedure, (step) => (step.id === stepId ? { ...withoutRecord(step), state, ...extra } : step))

/** A completed current stage opens the next stage's steps in the same change. */
export function advanced(procedure) {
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

/** The read tool's and the UI's copy: each step names its live bindings. */
export const procedureView = (procedure, bindings) => ({
  source: procedure.source, name: procedure.name, stage: procedure.stage, complete: isComplete(procedure),
  stages: procedure.stages.map(({ steps }) => ({
    steps: steps.map((step) => ({ ...step, sessions: bindings.filter((binding) => binding.stepId === step.id).map((binding) => binding.bindingId) })),
  })),
})
