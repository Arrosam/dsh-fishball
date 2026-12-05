/**
 * The step actions on a task's procedure copy (docs/design/taskboard-procedure §2.2–§2.4): Fishball's
 * taskboard_step (done, skip, redo, revise) and the owner's decisions on a step review. Each returns the
 * next copy; the service runs the stops and releases of the ended steps' sessions through the shared
 * close (close-service.js). Pure: the caller passes ids and clocks.
 */
import { PROCEDURE } from './constants/procedures.js'
import { CODE } from './constants/transitions.js'
import { actionArgs, invalid, refusal } from './input.js'
import { normalizeStages } from './procedure-library.js'
import { ENDED, STATE, advanced, currentStep, isComplete, locate, mapSteps, reopened, runs, withStepState, withoutRecord } from './procedure-snapshot.js'

/** taskboard_step's keys per action. */
const STEP_ARGS = Object.freeze({
  [PROCEDURE.stepAction.done]: Object.freeze(['taskId', 'stepId', 'action', 'expectedVersion', 'review']),
  [PROCEDURE.stepAction.skip]: Object.freeze(['taskId', 'stepId', 'action', 'expectedVersion']),
  [PROCEDURE.stepAction.redo]: Object.freeze(['taskId', 'stepId', 'action', 'expectedVersion']),
  [PROCEDURE.stepAction.revise]: Object.freeze(['taskId', 'action', 'stages', 'expectedVersion']),
})

/** A step ended (done or skipped) at `at`; its stage may advance. */
const ended = (procedure, stepId, state, at) => advanced(withStepState(procedure, stepId, state, { endedAt: at }))

/** taskboard_step's request checked against its action's keys. */
export function stepArgs(args) {
  actionArgs(args, STEP_ARGS)
  if (typeof args.taskId !== 'string') invalid('taskId')
  return args
}

/**
 * The procedure after one step change, and the steps whose sessions end with it (`closing`: stopped,
 * detached and released through the shared close). Refusals: NO_PROCEDURE, STEP_NOT_FOUND,
 * STEP_NOT_OPEN, PROCEDURE_COMPLETE. A review payload is the caller's (procedure-service.js).
 * @param change - {action, stepId?, stages?, review(): the step's normalized review record, asked for only by a review step's done}
 */
export function stepped(procedure, change, { at, newId }) {
  if (!procedure) throw refusal(CODE.noProcedure, 'taskId')
  const { action, stepId } = change
  if (action !== PROCEDURE.stepAction.redo && isComplete(procedure)) throw refusal(CODE.procedureComplete, 'taskId')
  switch (action) {
    case PROCEDURE.stepAction.done: {
      const { step } = currentStep(procedure, stepId, [STATE.open])
      if (step.review) return { procedure: withStepState(procedure, stepId, STATE.review, { review_record: change.review() }), closing: [], step }
      return { procedure: ended(procedure, stepId, STATE.done, at), closing: [stepId], step }
    }
    case PROCEDURE.stepAction.skip: {
      const { step } = currentStep(procedure, stepId, [STATE.open, STATE.review])
      return { procedure: ended(procedure, stepId, STATE.skipped, at), closing: [stepId], step }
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
  return ended(procedure, stepId, STATE.done, at)
}
/** A step review sent back: the step is open again. */
export const sentBackStep = (procedure, stepId) => {
  currentStep(procedure, stepId, [STATE.review])
  return withStepState(procedure, stepId, STATE.open)
}
