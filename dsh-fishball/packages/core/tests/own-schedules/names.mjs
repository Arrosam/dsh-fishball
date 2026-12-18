/** F06 world names, data only: shared by ../own-schedules.test.mjs (parent) and ./world.mjs (child). */
export const OWN = Object.freeze({
  /** The four restricted tools, the same names in both roles (the F06 contract). */
  tools: Object.freeze({ create: 'own_schedule_create', list: 'own_schedule_list', view: 'own_schedule_view', edit: 'own_schedule_edit' }),
  /** DSH's unrestricted stock tools (@deepseek-ai/dsh-tool-schedule) that both Fishball roots deny by exact name. */
  native: Object.freeze(['schedule_create', 'schedule_list', 'schedule_view', 'schedule_edit']),
  nativeModule: '@deepseek-ai/dsh-tool-schedule', nativeRuntime: 'dsh-tool-schedule', scheduleRuntime: 'dsh-schedule', llmRuntime: 'dsh-llm',
  /** The host-level row this world inserts so the stock tools are inherited by every scope. */
  hostNativeRow: 'fbtest-f06-native-schedule-tools',
  /** The stock tools' shared guidance section and its text (dsh-tool-schedule MANAGEMENT_AUTHORIZATION). */
  guidance: Object.freeze({ section: 'tool:schedule', text: "Only create or modify scheduled tasks at the user's explicit request" }),
  service: 'schedule',
  /** Core's ownership credential: storage domain, table, value {sessionId}. */
  storage: Object.freeze({ domain: 'fishball_core_schedules', table: 'owners' }),
  /** Host bookkeeping a schedule view never carries. */
  bookkeeping: Object.freeze(['involvedSessionIds', 'createdAt', 'executionActive', 'deliveryFloorEndsAt']),
  /** ctx.schedule methods the spy records (it only observes; every call goes on to the real service). */
  spied: Object.freeze(['create', 'list', 'catalog', 'view', 'edit']),
  writes: Object.freeze(['create', 'edit']),
  via: Object.freeze({ step: 'step', native: 'native', definition: 'definition' }),
  /** How the definition path builds exec: the caller's own Agent, or none at all. */
  exec: Object.freeze({ own: 'own', noAgent: 'no-agent' }),
  /** The board producer's package name: only its taskSessions.create makes a task Session (S03). */
  board: 'fishball-taskboard',
  callType: 'tool-call', toolResultEvent: 'tool/result', stackFrames: 80, listAll: 500,
  /** S04: the harness brief a create hands the new task (test data, one text block naming the task). */
  brief: (taskId) => [{ type: 'text', text: 'fbtest F06 harness brief for task ' + taskId }],
  /** DSH's turn-end event, and harness timing only for the brief's first turn. */
  turnEnd: 'turn/end',
  budget: Object.freeze({ turnMs: 60_000, pollMs: 50 }),
})
