/**
 * TBP3 procedures: the approved design docs/design/taskboard-procedure/README.md (§n), the owner's answers Q1–Q11 and the
 * lead's fixed names of 2026-12-05: the tools' actions, the owner route, the step states, the Q9 bounds, the refusal
 * codes and fields, the view and delete-answer keys, and the fixed wake texts (§2.6, verbatim).
 */
export const PROCEDURE = Object.freeze({
  idPrefix: 'pr_', stepPrefix: 'ps_',
  route: '/api/fishball-taskboard/procedure',
  action: Object.freeze({ list: 'list', create: 'create', update: 'update', delete: 'delete' }),
  step: Object.freeze({ done: 'done', skip: 'skip', redo: 'redo', revise: 'revise', block: 'block' }),
  /** §0 (the owner, m06828–m06870): a step is a task-like unit with a task status, or pending (a later stage) or skipped. */
  status: Object.freeze({ pending: 'pending', todo: 'todo', inProgress: 'in_progress', blocked: 'blocked', awaitingReview: 'awaiting_review', done: 'done', skipped: 'skipped' }),
  /** §0: reviews carry their kind; an ended step keeps the owner's last decision. */
  reviewKind: Object.freeze({ step: 'step', final: 'final' }),
  decision: Object.freeze({ approved: 'approved', sentBack: 'sent_back' }),
  /** §0: a current step still unstaffed after this many todo wakes is blocked by the host (SCHEDULE.stepTodoWakes). */
  stepTodoWakes: 3,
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
  /** §1 per-task snapshot / the lead: TaskView.procedure's members and a step view's (§0: status replaces state). */
  viewKeys: Object.freeze(['complete', 'name', 'source', 'stage', 'stages']),
  stepKeys: Object.freeze(['id', 'instruction', 'name', 'review', 'sessions', 'status']),
  /** The lead: delete answers {deleted: id, tasks_using: n}; list entries carry scope and tasks_using. */
  deleted: 'deleted', tasksUsing: 'tasks_using', scope: 'scope',
  wakeText: Object.freeze({
    procedureComplete: 'Every procedure step is done. File the review: status awaiting_review with a review payload.',
  }),
  /** §0 UI (the lead's copy of 2026-12-06): a step review's label, the final review's Approve, the procedure line. */
  copy: Object.freeze({
    reviewStage: (n, of, step) => 'Review stage ' + n + '/' + of + ': ' + step,
    accept: 'Accept',
    stage: (n, of) => 'Stage ' + n + '/' + of,
    staffing: (n, of) => 'Stage ' + n + '/' + of + ' · staffing',
  }),
})