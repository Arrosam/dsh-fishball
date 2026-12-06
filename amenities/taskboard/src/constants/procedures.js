/** Procedures (docs/design/taskboard-procedure; the owner's limits, Q9); names follow the Project name grammar. */
export const PROCEDURE = Object.freeze({
  stages: Object.freeze({ min: 1, max: 20 }),
  steps: Object.freeze({ min: 1, max: 5 }),
  stepNameChars: Object.freeze({ min: 1, max: 200 }),
  instructionChars: Object.freeze({ min: 0, max: 2000 }),
  /** The owner's auto-judge instructions for the step judge (OPEN-QUESTIONS Q1) and a redo's note to the next session (Q2). */
  autoJudgeChars: Object.freeze({ min: 0, max: 1000 }),
  noteChars: Object.freeze({ min: 0, max: 1000 }),
  /** A step's run count before it is ever reopened (information only, Q3). */
  firstRun: 1,
  perBoard: 100,
  action: Object.freeze({ list: 'list', create: 'create', update: 'update', delete: 'delete' }),
  stepAction: Object.freeze({ done: 'done', skip: 'skip', redo: 'redo', revise: 'revise', block: 'block' }),
  /** A step's own statuses beyond the task's (the owner, m06860: a step is an internal task): not created yet, and skipped. */
  status: Object.freeze({ pending: 'pending', skipped: 'skipped' }),
  /** The owner's last decision on a step's review, kept in its history. */
  decision: Object.freeze({ approved: 'approved', sentBack: 'sent_back' }),
  /** Why the connector is told a step's session is stopped and given back. */
  reason: 'The procedure step this session worked on ended.',
  activity: (action, step) => (step ? action + ' ' + step.id + ' ' + JSON.stringify(step.name) : action),
})
