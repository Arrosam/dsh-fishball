/**
 * Fishball's own schedules (DESIGN §41.3, split task F06): main and every task manage only the schedules
 * their own session created, over DSH's one Host scheduler. No second clock or store: each tool is a thin
 * call of DSH's `ctx.schedule` (create, catalog, view, edit), on its native rrule timing.
 *
 * DSH's stock tools (dsh-tool-schedule) read and change any Host schedule by id and may target new sessions,
 * so both Fishball tool roots deny them (src/tool-registry.js) and these replace them:
 * - the operator and the target are the calling Agent's own session, never an argument. Any argument a tool
 *   does not declare (a target, a session, an operator) is refused, not ignored, so there is no way to pick
 *   a new or another session on create or edit;
 * - ownership is the credential a successful create here stores (store.js), never knowing the id, a matching
 *   target or DSH's involvedSessionIds. View and every edit recheck the credential, the record's current
 *   target and the caller first; list and its counts include only schedules that pass the same test.
 *
 * Refusals are thrown (ScheduleRefusal), like the S02 guard's, so they fit any output and reach no schedule
 * read or write. DSH's own input errors come back as values `{code, message}` with DSH's code, as its stock
 * tools return them, because they describe the request (a bad rrule, a past time) rather than the caller.
 */
import { DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT, MAX_TITLE_LENGTH, ScheduleInputError, formatScheduleLocalTime } from '@deepseek-ai/dsh-schedule'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { ToolRefusal } from '../refusal.js'
import { renderJson } from '../tool-output.js'
import { OWN_SCHEDULE } from './constants.js'

const { tool: TOOL, refusal: REFUSAL, native: NATIVE } = OWN_SCHEDULE

/** Model-facing texts. */
const TEXT = Object.freeze({
  create: 'Create a schedule for this session: at each occurrence of rrule, prompt is delivered to this same session as a scheduled message. '
    + 'It always delivers here; no other or new session can be chosen. Returns the schedule with its id and next occurrence.',
  list: 'List the schedules this session created with own_schedule_create. Schedules of other sessions are never shown or counted.',
  view: 'View one schedule this session created, by id.',
  edit: 'Update (title, prompt, rrule, or active: false pauses, true resumes) or delete one schedule this session created, by id. '
    + 'Its destination cannot change. Deleting does not retract a message already queued.',
  title: `Short name of the schedule, at most ${MAX_TITLE_LENGTH} characters: action plus object, without timing.`,
  prompt: 'Instruction delivered at each occurrence.',
  rrule: 'DSH\'s rrule: one DTSTART line, a newline, and one RRULE line, e.g. "DTSTART;TZID=Asia/Singapore:20260901T080000\\nRRULE:FREQ=DAILY;COUNT=1" for one delivery.',
  id: 'Schedule id returned by own_schedule_create or own_schedule_list.',
  action: 'update applies the given fields, at least one; delete removes the schedule and accepts none of them.',
  active: 'false pauses the schedule; true resumes it if its timing has a future occurrence.',
  activeFilter: 'true for active schedules only; false for paused and ended ones; omitted for all.',
  limit: `Page size from 1 to ${MAX_LIST_LIMIT}; defaults to ${DEFAULT_LIST_LIMIT}.`,
  offset: 'Number of schedules to skip; defaults to 0.',
  expectedUpdatedAt: 'updatedAt from the latest result for this schedule; if it changed since, the result is schedule_conflict and nothing changes.',
  argument: 'Only the declared arguments are accepted; a schedule always delivers to the session that created it. Nothing was done.',
  notOwned: 'No schedule with this id belongs to this session: it does not exist, was deleted, or is not yours. Nothing was read or changed.',
  noCaller: 'No calling session: a schedule belongs to the session that runs the call. Nothing was done.',
  unavailable: 'DSH\'s scheduler is not available here. Nothing was done.',
  page: `limit must be 1-${MAX_LIST_LIMIT} and offset a non-negative integer.`,
  updateFields: 'update requires at least one of title, prompt, rrule or active.',
  deleteFields: 'delete accepts only id, action and expectedUpdatedAt.',
  /** Log only, never model-facing. */
  orphaned: 'own schedule %s has no saved credential and could not be deleted again; it may still deliver (%s)',
})

const STRING = Object.freeze({ type: 'string' })
const BOOLEAN = Object.freeze({ type: 'boolean' })
const INTEGER = Object.freeze({ type: 'integer' })
const JSON_OUTPUT = Object.freeze({ schema: { type: 'json' }, render: renderJson })
/** The edit fields of an update, in DSH's patch shape; delete takes none of them. */
const PATCH = Object.freeze({
  title: (title) => ({ title }),
  prompt: (prompt) => ({ prompt }),
  rrule: (rrule) => ({ timing: { kind: NATIVE.timing, rrule } }),
  active: (active) => ({ active }),
})

/** A refused call (`code`: one of OWN_SCHEDULE.refusal), thrown before any schedule read or write. */
export class ScheduleRefusal extends ToolRefusal {}

const refuse = (code, message) => { throw new ScheduleRefusal(code, message) }

/**
 * A schedule as the model reads it: DSH's record, destination and state, with the local time of its next
 * occurrence, and without Host bookkeeping (as DSH's stock tools show it).
 */
function viewOf(entry) {
  const { involvedSessionIds: _involved, createdAt: _created, executionActive: _execution, deliveryFloorEndsAt: _floor, lastDelivery, ...record } = entry
  return {
    ...record,
    scheduledAtLocal: formatScheduleLocalTime(entry, entry.scheduledAt),
    ...(lastDelivery === undefined ? {} : {
      lastDelivery: { scheduledAt: lastDelivery.scheduledAt, deliveredAt: lastDelivery.deliveredAt, targetSessionId: lastDelivery.targetSessionId },
    }),
  }
}

/**
 * @param {object} options
 * @param {{creatorOf(id: string): string|undefined, record(id: string, sessionId: string): Promise<void>, forget(id: string): Promise<void>}} options.owners
 *   the ownership credentials (store.js `openScheduleOwners`).
 * @param {() => object|undefined} options.schedule - DSH's Host schedule service, read on every call.
 * @param {(tools: object, definition: object) => () => void} options.guard - the S02 task-tool registration
 *   (`fishballInstance.taskTools.register`).
 * @param {string} options.taskArgument - the argument that guard adds (TASK_TOOL.argument).
 * @param {{warn(format: string, ...values: unknown[]): void}} options.logger - reports a schedule left without a
 *   credential that could not be taken back.
 * @returns {Readonly<{mountMain(tools: object): () => void, mountTask(tools: object): () => void}>} each registers
 *   the four tools into one scope's DSH `tools` service and returns their disposer: `mountMain` as they are,
 *   `mountTask` through the guard, so a task call must also carry its own bound taskId.
 */
export function createOwnSchedules({ owners, schedule, guard, taskArgument, logger }) {
  /** Whether `entry` still delivers to `caller`'s own session alone. */
  const targets = (entry, caller) => entry.target.kind === NATIVE.target && entry.target.sessionId === caller
  const owns = (entry, caller) => owners.creatorOf(entry.id) === caller && targets(entry, caller)

  /** The schedule `id` when `caller` owns it now (credential, current target), else a refusal. */
  async function ownedEntry(service, id, caller) {
    // The credential first: a foreign or unknown id never reaches DSH, so nothing about it is read.
    if (owners.creatorOf(id) !== caller) refuse(REFUSAL.notOwned, TEXT.notOwned)
    const found = await service.view({ id })
    if (!(NATIVE.recordMember in found) || !owns(found, caller)) refuse(REFUSAL.notOwned, TEXT.notOwned)
    return found
  }

  async function create(service, { title, prompt, rrule }, caller, signal) {
    const entry = await service.create({
      title, prompt, timing: { kind: NATIVE.timing, rrule }, target: { kind: NATIVE.target, sessionId: caller },
    }, caller, signal)
    try {
      await owners.record(entry.id, caller)
    } catch (error) {
      // Without its credential no one could manage the schedule, yet it would still deliver: take it back. If that
      // fails too (DSH stopping), only the log can name the schedule the owner must remove by hand.
      await service.edit({ id: entry.id, action: NATIVE.delete }, caller)
        .catch((cause) => { logger.warn(TEXT.orphaned, entry.id, String(cause)) })
      throw error
    }
    return viewOf(entry)
  }

  async function list(service, { active, limit = DEFAULT_LIST_LIMIT, offset = NATIVE.page.firstOffset }, caller) {
    if (!Number.isSafeInteger(limit) || limit < NATIVE.page.minLimit || limit > MAX_LIST_LIMIT
      || !Number.isSafeInteger(offset) || offset < NATIVE.page.firstOffset) {
      throw new ScheduleInputError(NATIVE.invalidPage, TEXT.page)
    }
    // Filtered before paging, so the page and its total count only the caller's own schedules.
    const items = (await service.catalog())
      .filter((entry) => owns(entry, caller) && (active === undefined || (entry.status === NATIVE.active) === active))
    const page = items.slice(offset, offset + limit)
    return { items: page.map(viewOf), shown: page.length, total: items.length, limit, offset }
  }

  async function view(service, { id }, caller) {
    return viewOf(await ownedEntry(service, id, caller))
  }

  async function edit(service, args, caller, signal) {
    const { id, action, expectedUpdatedAt } = args
    const patch = Object.assign({}, ...Object.keys(PATCH).filter((key) => args[key] !== undefined).map((key) => PATCH[key](args[key])))
    const empty = Object.keys(patch).length === 0
    if (action === NATIVE.delete && !empty) throw new ScheduleInputError(NATIVE.invalidSelector, TEXT.deleteFields)
    if (action === NATIVE.update && empty) throw new ScheduleInputError(NATIVE.invalidSelector, TEXT.updateFields)
    const current = await ownedEntry(service, id, caller)
    if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== current.updatedAt) return { id, code: NATIVE.conflict }
    // Pin the revision just checked: if the schedule changes before DSH applies this edit (an owner retarget
    // included), DSH answers schedule_conflict instead of editing what was not checked.
    const pinned = current.updatedAt === undefined ? {} : { expectedUpdatedAt: current.updatedAt }
    const result = await service.edit(action === NATIVE.delete ? { id, action, ...pinned } : { id, action, patch, ...pinned }, caller, signal)
    if (result.deleted === true) await owners.forget(id)
    return NATIVE.recordMember in result ? viewOf(result) : result
  }

  /** The shared boundary of every tool: declared arguments only, the calling session, DSH's service. */
  function tool(name, description, parameters, run, accepted) {
    return defineTool({
      name,
      description,
      parameters,
      output: JSON_OUTPUT,
      async execute(args, exec) {
        if (Object.keys(args ?? {}).some((key) => !Object.hasOwn(parameters, key) && !accepted.includes(key))) refuse(REFUSAL.argument, TEXT.argument)
        const caller = exec?.agent?.session?.id
        if (typeof caller !== 'string') refuse(REFUSAL.noCaller, TEXT.noCaller)
        const service = schedule()
        if (service === undefined) refuse(REFUSAL.unavailable, TEXT.unavailable)
        try {
          return await run(service, args, caller, exec.signal)
        } catch (error) {
          if (error instanceof ScheduleInputError) return { code: error.code, message: error.message }
          throw error
        }
      },
    })
  }

  const idParameter = { id: { ...STRING, required: true, description: TEXT.id } }
  /** The four definitions; `accepted` names arguments a wrapping guard adds (the task's taskId). */
  const definitions = (accepted) => [
    tool(TOOL.create, TEXT.create, {
      title: { ...STRING, required: true, description: TEXT.title },
      prompt: { ...STRING, required: true, description: TEXT.prompt },
      rrule: { ...STRING, required: true, description: TEXT.rrule },
    }, create, accepted),
    tool(TOOL.list, TEXT.list, {
      active: { ...BOOLEAN, description: TEXT.activeFilter },
      limit: { ...INTEGER, description: TEXT.limit },
      offset: { ...INTEGER, description: TEXT.offset },
    }, list, accepted),
    tool(TOOL.view, TEXT.view, idParameter, view, accepted),
    tool(TOOL.edit, TEXT.edit, {
      ...idParameter,
      action: { ...STRING, required: true, enum: [NATIVE.update, NATIVE.delete], description: TEXT.action },
      title: { ...STRING, description: TEXT.title },
      prompt: { ...STRING, description: TEXT.prompt },
      rrule: { ...STRING, description: TEXT.rrule },
      active: { ...BOOLEAN, description: TEXT.active },
      expectedUpdatedAt: { ...STRING, description: TEXT.expectedUpdatedAt },
    }, edit, accepted),
  ]

  /** Register every definition with `register`; a failure withdraws those already registered. */
  function mount(definitionsOf, register) {
    const disposers = []
    const dispose = () => { for (const disposer of disposers.splice(0)) disposer() }
    try {
      for (const definition of definitionsOf) disposers.push(register(definition))
    } catch (error) { dispose(); throw error }
    return dispose
  }

  return Object.freeze({
    mountMain: (tools) => mount(definitions([]), (definition) => tools.register(definition)),
    mountTask: (tools) => mount(definitions([taskArgument]), (definition) => guard(tools, definition)),
  })
}
