/**
 * Names of Fishball's own schedules (DESIGN §41.3, split task F06): the four tools main and a task
 * use instead of DSH's Host-wide schedule tools, the ownership store, and the refusal codes. Data only.
 */
export const OWN_SCHEDULE = Object.freeze({
  /** The tools, the same in both roles; a task's copies also require its bound taskId (S02). */
  tool: Object.freeze({ create: 'own_schedule_create', list: 'own_schedule_list', view: 'own_schedule_view', edit: 'own_schedule_edit' }),
  /** DSH's Host schedule service (dsh-schedule `ctx.schedule`), read on use: Fishball runs without it. */
  service: 'schedule',
  /** The manager setup id main's copies register under (manager/service.js `coreSetup`). */
  setupId: 'fishball-core-own-schedules',
  /** The `fishballInstance` member the task preset's entry mounts through (task-entry.js). */
  member: 'taskSchedules',
  /**
   * Thrown refusals (ScheduleRefusal `code`). `notOwned` covers an unknown id, another session's schedule, one
   * made outside these tools, a deleted one and one retargeted away alike, so a refusal never tells whether an
   * id exists.
   */
  refusal: Object.freeze({
    argument: 'schedule-argument-refused',
    notOwned: 'schedule-not-owned',
    noCaller: 'schedule-no-caller',
    unavailable: 'schedule-unavailable',
  }),
  /** Core's own storage domain: schedule id -> `{sessionId}` of the session that created it here. */
  store: Object.freeze({
    domain: 'fishball_core_schedules',
    table: 'owners',
    version: 1,
    malformed: 'fishball-core: malformed schedule owner record',
  }),
  /** dsh-schedule's request and result words (rc.2) this wrapper sends or reads. */
  native: Object.freeze({
    target: 'session',
    timing: 'rrule',
    update: 'update',
    delete: 'delete',
    active: 'active',
    conflict: 'schedule_conflict',
    invalidSelector: 'invalid_selector',
    invalidPage: 'invalid_rule',
    /** DSH's page bounds beside its exported DEFAULT_LIST_LIMIT and MAX_LIST_LIMIT. */
    page: Object.freeze({ minLimit: 1, firstOffset: 0 }),
    /** Present on a schedule record, absent on a miss, conflict or deletion result. */
    recordMember: 'kind',
  }),
})
