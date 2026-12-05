/**
 * Procedures (docs/design/taskboard-procedure; the owner's limits, Q9): ordered stages of one or more
 * parallel steps. A task copies one at use; library records and task copies never share state.
 * Names follow the Project name grammar (projects.js projectName).
 */
export const PROCEDURE = Object.freeze({
  stages: Object.freeze({ min: 1, max: 20 }),
  steps: Object.freeze({ min: 1, max: 5 }),
  stepNameChars: Object.freeze({ min: 1, max: 200 }),
  instructionChars: Object.freeze({ min: 0, max: 2000 }),
  perBoard: 100,
  action: Object.freeze({ list: 'list', create: 'create', update: 'update', delete: 'delete' }),
  stepAction: Object.freeze({ done: 'done', skip: 'skip', redo: 'redo', revise: 'revise' }),
  state: Object.freeze({ pending: 'pending', open: 'open', review: 'review', done: 'done', skipped: 'skipped' }),
  /** Why the connector is told a step's session is stopped and given back. */
  reason: 'The procedure step this session worked on ended.',
  activity: (action, step) => (step ? action + ' ' + step.id + ' ' + JSON.stringify(step.name) : action),
})
