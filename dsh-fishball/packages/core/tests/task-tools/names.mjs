/** S02 world names, data only: shared by ../task-tools.test.mjs (parent) and ./world.mjs (child). */
export const TOOL_WORLD = Object.freeze({
  tool: 'fbtest_s02_probe', description: 'S02 counting probe: writes the task document, calls the connector, enqueues a wake',
  callType: 'tool-call', toolResultEvent: 'tool/result', connectorTool: 'fbtest_s02_connector_touch',
  todo: Object.freeze({ pending: 'pending', done: 'done' }),
  via: Object.freeze({ step: 'step', native: 'native', definition: 'definition' }),
  /** How the definition path builds its exec: the caller's own Agent, none, an Agent without id, another session's Agent. */
  exec: Object.freeze({ own: 'own', noAgent: 'no-agent', agentWithoutId: 'agent-without-id', other: 'other-agent' }),
  /** Port shapes: the full board port, one without taskIdForSession, one whose taskIdForSession throws. */
  port: Object.freeze({ full: 'full', noLookup: 'no-lookup', throws: 'throws' }),
  invalid: Object.freeze({ undefined: 'undefined', null: 'null', string: 'string', number: 'number', noExecute: 'no-execute', executeNotFunction: 'execute-not-function' }),
  lookupFailure: 'fbtest: taskIdForSession failed',
})
