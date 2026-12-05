/**
 * TBP3 procedures (docs/design/taskboard-procedure/README.md, the owner's answers Q1–Q11, the lead's names of
 * 2026-12-05).
 */
/**
 * TBP3: the approved design docs/design/taskboard-procedure/README.md (§n) with the owner's answers to
 * OPEN-QUESTIONS.md (Q1–Q11, binding) and the lead's fixed names of 2026-12-05 (tools, owner route, codes, ID prefixes,
 * blockedReason values, the TaskView / board view members, wake.state next-step, the delete answer):
 * - the two tools' actions, the owner route, the step states and the library bounds (Q9);
 * - the refusal codes and fields; the delete answer's keys;
 * - the fixed wake instructions and the per-step wake line (§2.6, verbatim).
 */
export const PROCEDURE = Object.freeze({
  idPrefix: 'pr_', stepPrefix: 'ps_',
  route: '/api/fishball-taskboard/procedure',
  action: Object.freeze({ list: 'list', create: 'create', update: 'update', delete: 'delete' }),
  step: Object.freeze({ done: 'done', skip: 'skip', redo: 'redo', revise: 'revise' }),
  state: Object.freeze({ pending: 'pending', open: 'open', review: 'review', done: 'done', skipped: 'skipped' }),
  /** Q9: 1–20 stages, 1–5 steps per stage, names 1–200 code points, instruction 0–2000, 100 procedures per board. */
  limit: Object.freeze({ stages: 20, steps: 5, name: 200, instruction: 2000, perBoard: 100 }),
  code: Object.freeze({
    noProcedure: 'NO_PROCEDURE', stepNotFound: 'STEP_NOT_FOUND', stepNotOpen: 'STEP_NOT_OPEN', stepRequired: 'STEP_REQUIRED',
    alreadyStaffed: 'STEP_ALREADY_STAFFED', reviewRequired: 'REVIEW_REQUIRED', reviewBusy: 'REVIEW_SESSION_BUSY',
    reviewUnavailable: 'REVIEW_UNAVAILABLE', complete: 'PROCEDURE_COMPLETE', incomplete: 'PROCEDURE_INCOMPLETE',
    started: 'PROCEDURE_STARTED', notFound: 'PROCEDURE_NOT_FOUND', nameTaken: 'PROCEDURE_NAME_TAKEN',
    invalidInput: 'invalid-input', limitReached: 'limit-reached', stale: 'stale',
  }),
  field: Object.freeze({ name: 'name', stages: 'stages' }),
  /** §1 per-task snapshot / the lead: TaskView.procedure's members and a step view's (review_record only in review). */
  viewKeys: Object.freeze(['complete', 'name', 'source', 'stage', 'stages']),
  stepKeys: Object.freeze(['id', 'instruction', 'name', 'review', 'sessions', 'state']),
  sourceKeys: Object.freeze(['id', 'name', 'project_id', 'version']),
  /** The lead: delete answers {deleted: id, tasks_using: n}; list entries carry scope and tasks_using. */
  deleted: 'deleted', tasksUsing: 'tasks_using', scope: 'scope',
  wakeState: 'next-step',
  wakeText: Object.freeze({
    nextStep: 'A procedure step has no session. Attach a new managed session to each listed step (taskboard_attach with stepId), or skip or redo it with taskboard_step.',
    procedureComplete: 'Every procedure step is done. File the review: status awaiting_review with a review payload.',
  }),
  /** §2.6: a wake entry's line per current step, here the unstaffed form. */
  noSessionLine: (stepId, name, state) => '· step ' + stepId + ' ' + JSON.stringify(name) + ' (' + state + '): no session',
})
