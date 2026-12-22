/** PS1-WORKER world names, data only: shared by ../ps1-worker-*.test.mjs (parent, through ./fixture.mjs) and ./world.mjs (child). */
export const PS1W_WORLD = Object.freeze({
  /** The package whose traced row may call fishballInstance.projectSessions / taskSessions (the board producer only). */
  board: 'fishball-taskboard',
  defaultProject: 'p_default',
  /** The board stand-in's methods core calls; every call is logged in order with its arguments and time. */
  method: Object.freeze({
    check: 'check', attach: 'attach', workSession: 'workSession', workOwner: 'workOwner', lastWork: 'lastWork', ownerContinued: 'ownerContinued', projectWaiting: 'projectWaiting',
    projectIdForSession: 'projectIdForSession', taskProjectId: 'taskProjectId', taskStanding: 'taskStanding', lookup: 'taskIdForSession',
  }),
  /** The port calls that are work (a refusal must come before any of them). */
  work: Object.freeze(['check', 'attach', 'workSession']),
  /** Core's acceptance ledger table (contracts LEDGER). */
  ledger: Object.freeze({ domain: 'fishball_core_events', table: 'acceptance' }),
  stopped: 'TASK_STOPPED',
  notBound: 'WORK_SESSION_NOT_BOUND', field: Object.freeze({ taskId: 'taskId', sessionId: 'sessionId', stepId: 'stepId' }),
  bindingPrefix: 'fbtest-ps1w-binding-',
  failure: 'fbtest-ps1w: board read failed',
  /** The stand-in's Project record (contracts PROJECT_SESSION / PROJECT_BRIEF values restated). */
  project: Object.freeze({
    briefPrefix: 'fb_project_brief_',
    status: Object.freeze({ starting: 'starting', active: 'active' }),
    handoff: Object.freeze({ reserved: 'reserved', bound: 'bound', admitted: 'admitted' }),
  }),
  /** Test data: a Project's first brief (three text blocks naming it). */
  brief: (projectId) => [
    { type: 'text', text: 'Goal: fbtest PS1-WORKER goal of ' + projectId },
    { type: 'text', text: 'Criteria: fbtest PS1-WORKER criteria' },
    { type: 'text', text: 'Background: fbtest PS1-WORKER background' },
  ],
  turnEnd: 'turn/end',
  briefTurn: Object.freeze({ turnMs: 60_000, pollMs: 50 }),
})
