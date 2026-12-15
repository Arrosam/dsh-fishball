/**
 * Fishball's reminders: the manager's own durable tasks and its four schedule tools.
 *
 * Lives in core's manager folder since V3 F-WIRE (the user's decision 2026-11-16: keep reminders,
 * move them into V3 core unchanged, minus the earlier page routes). It does not mount DSH's
 * `schedule` service:
 * - 0.2.1-rc.3/rc.5 hard-inject `sessionController`, which only the Web bundle provides, so the
 *   service cannot be relied on in every composition core runs in;
 * - the service and tool contracts differ between rc.3/rc.5 (`list`/`update`/`delete`) and
 *   0.2.2-rc.1 (`list`/`view`/`edit`). A stub service would have to shadow a Web-owned DSH
 *   service and branch on the installed version in the tools.
 * Instead this module keeps its own durable tasks under the profile home and delivers them as
 * ordinary events of core's wake queue (docs/design/wake-queue, card F):
 * - `reminder-schedule.js` owns the timing rules and the store schema (after / at / every /
 *   daily / weekly / cron), so the delivered task's shape and the schedule tool's semantics stay
 *   the same on every supported DSH version;
 * - every task is written to `<profile home>/fishball/reminders.json` before it is acknowledged,
 *   so a restart loses nothing. On startup a missed one-shot fires once and a missed recurring
 *   task fires once for its latest occurrence, then keeps its cadence. The store is bounded
 *   (`STORE.maxBytes`): a change that would outgrow it is refused, and a store that cannot be read
 *   whole makes the tools unavailable rather than being read as empty and overwritten (R-FIX F07).
 *   A create, or an update that grows the store, may fill only `STORE.editShare` of it; the rest
 *   is kept for delivery's bookkeeping, so a due reminder normally still fires in a store the
 *   tools have filled (R-FIX-CORE-2; the extreme cases are the README's known limits);
 * - a reminder whose last occurrence was delivered is removed at once, so ended reminders never
 *   pile up (the user's decision 2026-11-18, "响过立刻删");
 * - delivery (R-FIX F08; ARCH "Source contracts"): every due occurrence, of every task, is first
 *   recorded durably as its task's `pending` occurrence with a fixed id, then enqueued (`enqueueWake`,
 *   `REMINDER_WAKE`) as an ordinary wake keyed by its session and that id. The queue alone decides
 *   when Fishball sees it and mixes it with other work; nothing here reads idleness or sends to DSH.
 *   The calendar still collapses missed occurrences, and a task has at most one occurrence pending,
 *   so its next one is armed only once that one settled. The queue hands each occurrence back
 *   (`wakeSource`, its `registerSource` view): `isCurrent` before rendering it (an occurrence of a deleted or retimed reminder
 *   is no longer current and is not presented; a message already handed over is not retracted), and
 *   `settle` with its outcome, the existing rule applied to that occurrence only: admitted by the
 *   session records the delivery; dismissed (a user Stop of the turn that claimed it, or a removal)
 *   or discarded does not (the user's decision 2026-11-18: "如果被停止了就丢掉"); either way a one-shot reminder is
 *   removed and a recurring one moves on. A retryable end (owner teardown) is the queue's: the event
 *   stays queued, with no callback. A restart enqueues every pending occurrence again under the same
 *   key (an idempotent replay), and the queue replays outcomes it could not apply (the tool's
 *   "Delivery can repeat after a crash");
 * - gated startup (card O cutover, defect O-02): with `deferStart` nothing is dispatched until
 *   `start(migration)`. `start` first imports the store's pending occurrences through the queue's
 *   import coordinator (wake-queue/migration.js), so legacy occurrences share the persisted upgrade
 *   window instead of being replayed with an ordinary delay, and only then enables the dispatch loop;
 * - `wakeSource.ownsOccurrence` tells the inbox restore check which occurrence ids this producer
 *   still holds pending for a session;
 * - the agent gets `schedule_create`, `schedule_list`, `schedule_update` and `schedule_delete`
 *   with the schedule tool's names and parameters, so the persona and the model's habits carry
 *   over from the main DSH. They are registered only into the scope the caller passes to
 *   `registerTools` (the manager's own agent scope), never globally.
 */
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { mkdir, open, rename, writeFile } from 'node:fs/promises'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { WAKE_REFUSAL } from 'fishball-shared/wake-source'
import { renderJson } from '../tool-output.js'
import { WAKE_STORE } from '../wake-queue/store.js'
import { REMINDER_OCCURRENCE, REMINDER_WAKE, TOOL } from './reminder-tools.js'
import {
  advance,
  decodeRecord,
  KIND,
  MIN_EVERY_SECONDS,
  normalizePrompt,
  normalizeTitle,
  recordFor,
  RULE_ERROR,
  ScheduleRuleError,
  TIMING_FIELDS,
  TITLE_MAX_CHARS,
} from './reminder-schedule.js'

const LOGGER = 'fishball-native-reminders'
/**
 * The boundary failures the tools return as data: the durable store could not be read, or a change
 * would make it larger than it may be (`STORE.maxBytes`; `EDIT_LIMIT_BYTES` for a create or a
 * growing update).
 */
const ERROR = Object.freeze({ unavailable: 'schedule-unavailable', full: 'schedule-store-full' })

/** Stable result codes this module returns as data, mirroring the schedule service's own. */
const CODE = Object.freeze({
  notFound: 'schedule_not_found',
  subagent: 'subagent_session',
  internal: 'internal_error',
})

const MESSAGE = Object.freeze({
  // Model-facing (a tool result), so the wording is kept as it was.
  unavailable: 'The child reminder store is unavailable.',
  full: 'The reminder store is full. Delete reminders that are no longer needed, then try again.',
  toolFailed: 'The schedule operation failed.',
  subagent: 'A delegated subagent cannot use scheduled tasks.',
  // Log-only (a delivery's failure code is the error's name).
  noQueue: 'no wake queue is configured',
  outcome: 'a reminder occurrence settles only with a wake-queue outcome',
  toolSelector: 'the tool selector is malformed.',
  id: 'the reminder id must be a non-empty trimmed string.',
  createSelector: 'schedule_create accepts exactly one of after_seconds, at, every_seconds, daily, weekly, or cron.',
  updateSelector: 'schedule_update accepts at most one of at, every_seconds, daily, weekly, or cron.',
  updateNeeds: 'schedule_update needs a new title, prompt, or one of at, every_seconds, daily, weekly, or cron.',
})

/**
 * Stored task states; `schedule_list` reports them as each reminder's `status`. Nothing sets
 * `paused` since the V2 page API went (F-WIRE), nor `ended` since a delivered last occurrence
 * removes its reminder (R-FIX F07); both stay valid stored states so an older store still loads
 * (a `paused` task is listed, an `ended` one is dropped on load).
 */
const TASK_STATUS = Object.freeze({ active: 'active', paused: 'paused', ended: 'ended' })

/** The two delivery states the schedule tool reports; a stale target reads `overdue`. */
const TOOL_STATE = Object.freeze({ scheduled: 'scheduled', overdue: 'overdue' })

/** One durable store in Fishball's private directory under the profile home, its own file. */
const STORE = Object.freeze({
  directory: 'fishball',
  file: 'reminders.json',
  version: 1,
  directoryMode: 0o700,
  fileMode: 0o600,
  tempSuffix: '.tmp',
  // The largest store a load reads; a write that would exceed it is refused (R-FIX F07).
  maxBytes: 4_194_304,
  // The share of `maxBytes` a create, or an update that grows the store, may fill (R-FIX-CORE-2,
  // Fishball's numeric decision under the user's "改个数值的事…你自己决定"). The space above it is
  // reserved for delivery bookkeeping (a pending occurrence, a settlement), which may use all of
  // `maxBytes`, so tool edits alone cannot leave a due reminder without room to fire. An update
  // that does not grow the store is never refused for space (the user, R-FIX-CORE-2): bookkeeping
  // can push the store past this share, and a rename or a timing change must still work there.
  editShare: 0.9,
  encoding: 'utf8',
  missingFile: 'ENOENT',
})

/** The largest store a create or a growing update may leave; the rest of `STORE.maxBytes` is delivery's. */
const EDIT_LIMIT_BYTES = STORE.maxBytes * STORE.editShare

/**
 * Node timers clamp above `maxDelayMs`; a longer wait is re-armed when the timer fires.
 * `retryMs`: a step of delivery that failed (the queue refused or could not record it, a store write
 * failed) is tried again this long after, so a transient failure never leaves a due occurrence
 * waiting for an unrelated event (R-FIX F08; the user, 2026-11-18: an occurrence is dropped only by
 * a Stop or by deleting its reminder).
 */
const TIMER = Object.freeze({ maxDelayMs: 2_147_483_647, retryMs: 5_000 })

/** The model-facing frame the schedule service uses: the queue event's summary. */
const DELIVERY = Object.freeze({
  mode: 'host',
  heading: '[SCHEDULE REMINDER]',
  origin: 'This is a scheduled message from the user',
  idField: 'schedule_id_json',
  occurrenceField: 'occurrence_at',
  promptField: 'reminder_prompt_json',
})

/** Background log lines of the store and delivery (printf format); never a prompt or a title. */
const LOG = Object.freeze({
  unreadable: 'the reminder store could not be read (%s); the reminder tools are unavailable',
  tooLarge: 'the reminder store is too large; the reminder tools are unavailable until it is fixed',
  notJson: 'the reminder store is not JSON; the reminder tools are unavailable until it is fixed',
  badShape: 'the reminder store has an unexpected shape; the reminder tools are unavailable until it is fixed',
  ended: '%d ended reminder(s) were removed from the store',
  notDelivered: 'reminder %s was not delivered (%s)',
  settleFailed: 'reminder %s: its delivery could not be recorded (%s)',
  notQueued: 'reminder %s could not be queued (%s)',
  malformed: '%d stored reminder(s) were ignored as malformed',
  dispatchStopped: 'the reminder dispatch stopped (%s)',
  noSpace: '%d due reminder(s) wait for space in the reminder store (%s)',
  importSkipped: 'the reminder store is unavailable; its occurrences were not imported into the wake queue',
})

/**
 * The deferred start (card O cutover). `source` is this producer's stable name in the queue's
 * migration record (wake-queue/migration.js importSource), beside 'notice-journal' and 'mail-wakes'.
 */
const MIGRATION = Object.freeze({ source: 'schedule-occurrences' })
const START_ERROR = Object.freeze({
  notDeferred: 'fishball-native-reminders: start() applies only to reminders created with deferStart',
  closed: 'fishball-native-reminders: the reminders were closed before start()',
  noMigration: 'fishball-native-reminders: start() needs a migration coordinator with importSource()',
})

/** Fields a reminder view keeps; target ids and Host bookkeeping never leave this module. */
const VIEW_FIELDS = Object.freeze(['id', 'title', 'prompt', 'kind', 'scheduledAt'])
/** A receipt keeps only what a list row can show, not the message id or target Session. */
const RECEIPT_FIELDS = Object.freeze(['scheduledAt', 'deliveredAt'])

/** The four tool names and parameters the DSH schedule tool publishes. */
// The persona reads the names without loading DSH's host packages via reminder-tools.js.
export { TOOL } from './reminder-tools.js'
const TOOL_SELECTOR = Object.freeze({
  after: 'after_seconds',
  at: 'at',
  every: 'every_seconds',
  daily: 'daily',
  weekly: 'weekly',
  cron: 'cron',
})
const CREATE_SELECTORS = Object.freeze(Object.values(TOOL_SELECTOR))
const UPDATE_SELECTORS = Object.freeze([TOOL_SELECTOR.at, TOOL_SELECTOR.every, TOOL_SELECTOR.daily, TOOL_SELECTOR.weekly, TOOL_SELECTOR.cron])
const STRING = Object.freeze({ type: 'string' })
const NUMBER = Object.freeze({ type: 'number' })
const OUTPUT = Object.freeze({
  schema: { type: 'json' },
  render: renderJson,
})

/** Model-facing copy, taken from the schedule tool so the persona's habits keep working. */
const TEXT = Object.freeze({
  create: 'Create a reminder in the current session that delivers prompt when it becomes due. Supply exactly one timing parameter: after_seconds, at, every_seconds, daily, weekly, or cron. Local times that do not exist in the zone are skipped; repeated local times fire once, at the earlier instant. After downtime, a recurring reminder delivers only its latest missed occurrence. Delivery can repeat after a crash.',
  list: 'List the reminders in the current session, active first. This lookup can be batched with independent calls; check the returned ids before updating or deleting.',
  update: 'Change a reminder in place, keeping its id. Supply a new title, prompt, or at most one timing parameter; omitted fields keep their stored values. To change a relative delay, create a new reminder.',
  delete: 'Delete a reminder in the current session, active or inactive. Deletion does not retract a reminder message that is already queued.',
  title: `Concise task name in the user's language, at most ${TITLE_MAX_CHARS} characters. Name only the core action and subject; keep essential target identifiers such as PR numbers and branch names. Do not include execution frequency (e.g. daily, hourly), scheduled dates/times, time zones, task status, or configuration and execution details (e.g. read-only mode, profile-tag filters), even when embedded in the requested or existing title. Do not append parenthetical notes. Put scheduling information in the timing parameters and execution instructions in prompt.`,
  prompt: 'Reminder content to present when the target becomes due.',
  afterSeconds: 'Delay in whole seconds.',
  everySeconds: `Fixed-rate interval in whole seconds, at least ${MIN_EVERY_SECONDS}, aligned to the creation time; changing it with schedule_update re-aligns it to the save time.`,
  daily: 'Every day at a local time.',
  weekly: 'On the given weekdays at a local time.',
  cron: 'Five-field Vixie cron expression in a time zone.',
  at: 'Absolute target: an RFC 3339 date-time with offset, or a local date, time, and IANA time_zone.',
  time: 'HH:mm:ss with optional 1-3 fractional digits, for example 23:00:00.',
  zone: 'UTC or IANA Area/Location, for example Asia/Shanghai.',
  weekdays: 'ISO weekdays, Monday 1 through Sunday 7, without repetitions.',
  cronExpression: 'minute hour day-of-month month day-of-week, for example "*/15 9-17 * * 1-5". When both day fields are restricted, a date matches if either one matches.',
  id: 'Reminder id returned by schedule_list.',
  exactId: 'Exact reminder id.',
  date: 'Four-digit ISO calendar date, for example 2026-11-06.',
})

/** The zone of every zoned selector, and the local time of daily, weekly and a local `at`. */
const TIME_ZONE = Object.freeze({ time_zone: Object.freeze({ ...STRING, required: true, description: TEXT.zone }) })
const LOCAL_TIME = Object.freeze({ time: Object.freeze({ ...STRING, required: true, description: TEXT.time }), ...TIME_ZONE })
/**
 * The schedule tool's selector parameters, shared by create and update. DSH's generated catalog
 * states the same order and wording; one definition here keeps two tools from drifting apart.
 */
const SELECTOR_PARAMETERS = Object.freeze({
  every_seconds: Object.freeze({ ...NUMBER, description: TEXT.everySeconds }),
  daily: Object.freeze({
    type: 'object',
    additionalProperties: false,
    description: TEXT.daily,
    properties: LOCAL_TIME,
  }),
  weekly: Object.freeze({
    type: 'object',
    additionalProperties: false,
    description: TEXT.weekly,
    properties: Object.freeze({
      ...LOCAL_TIME,
      weekdays: Object.freeze({ type: 'array', required: true, description: TEXT.weekdays, items: Object.freeze({ type: 'integer' }) }),
    }),
  }),
  cron: Object.freeze({
    type: 'object',
    additionalProperties: false,
    description: TEXT.cron,
    properties: Object.freeze({
      expression: Object.freeze({ ...STRING, required: true, description: TEXT.cronExpression }),
      ...TIME_ZONE,
    }),
  }),
  at: Object.freeze({
    description: TEXT.at,
    oneOf: Object.freeze([
      STRING,
      Object.freeze({
        type: 'object',
        additionalProperties: false,
        properties: Object.freeze({
          date: Object.freeze({ ...STRING, required: true, description: TEXT.date }),
          ...LOCAL_TIME,
        }),
      }),
    ]),
  }),
})

/** A typed boundary refusal; a tool returns `code` and `message` unchanged. */
class ReminderStoreError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'ReminderStoreError'
    this.code = code
  }
}

function unavailable() { throw new ReminderStoreError(ERROR.unavailable, MESSAGE.unavailable) }

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const codeOf = (error) => String(error?.code ?? error?.name ?? error)

function copyDefined(source, target, field) {
  if (source[field] !== undefined) target[field] = source[field]
}

/** One stored task as a reminder view model; unknown future fields never leak out. */
function viewOf(task) {
  const reminder = { status: task.status }
  for (const field of VIEW_FIELDS) copyDefined(task.record, reminder, field)
  for (const field of TIMING_FIELDS[task.record.kind] ?? []) copyDefined(task.record, reminder, field)
  copyDefined(task, reminder, 'createdAt')
  copyDefined(task, reminder, 'updatedAt')
  if (task.lastDelivery !== undefined) {
    const receipt = {}
    for (const field of RECEIPT_FIELDS) copyDefined(task.lastDelivery, receipt, field)
    reminder.lastDelivery = receipt
  }
  return reminder
}

/** The agent tool's view: the schedule view adds the delivery state and its one mode. */
function toolView(task, now) {
  return Object.freeze({
    ...viewOf(task),
    state: Date.parse(task.record.scheduledAt) <= now ? TOOL_STATE.overdue : TOOL_STATE.scheduled,
    deliveryMode: DELIVERY.mode,
  })
}

/** Active tasks first, then by target; a stable id breaks ties so a page never reshuffles. */
function compareTasks(left, right) {
  const active = Number(right.status === TASK_STATUS.active) - Number(left.status === TASK_STATUS.active)
  if (active !== 0) return active
  return Date.parse(left.record.scheduledAt) - Date.parse(right.record.scheduledAt) || left.record.id.localeCompare(right.record.id)
}

/** An object with exactly the named keys, or undefined when its shape differs. */
function exactRecord(value, fields) {
  if (!isRecord(value)) return undefined
  const keys = Object.keys(value)
  if (keys.length !== fields.length || keys.some((key) => !fields.includes(key))) return undefined
  return value
}

/** Decode one stored task; any damaged part drops only that task. */
function decodeTask(value) {
  if (!isRecord(value)) return undefined
  const { sessionId, status, createdAt, updatedAt, lastDelivery, pending } = value
  if (typeof sessionId !== 'string' || sessionId === '') return undefined
  if (!Object.hasOwn(TASK_STATUS, status)) return undefined
  if (typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) return undefined
  if (typeof updatedAt !== 'string' || !Number.isFinite(Date.parse(updatedAt))) return undefined
  const record = decodeRecord(value.record)
  if (record === undefined) return undefined
  const task = { sessionId, record, status, createdAt, updatedAt }
  if (lastDelivery !== undefined) {
    if (!isRecord(lastDelivery)) return undefined
    const receipt = {}
    for (const field of RECEIPT_FIELDS) {
      if (typeof lastDelivery[field] !== 'string' || !Number.isFinite(Date.parse(lastDelivery[field]))) return undefined
      receipt[field] = lastDelivery[field]
    }
    task.lastDelivery = receipt
  }
  if (pending !== undefined) {
    const occurrence = decodePending(pending)
    if (occurrence === undefined) return undefined
    task.pending = occurrence
  }
  return Object.freeze(task)
}

const isInstantText = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value))

/** The occurrence a task has queued and not yet settled, `{messageId, occurrenceAt, nextScheduledAt?}`. */
function decodePending(value) {
  if (!isRecord(value) || typeof value.messageId !== 'string' || value.messageId === '' || !isInstantText(value.occurrenceAt)) return undefined
  if (value.nextScheduledAt !== undefined && !isInstantText(value.nextScheduledAt)) return undefined
  return Object.freeze({ messageId: value.messageId, occurrenceAt: value.occurrenceAt, ...(value.nextScheduledAt === undefined ? {} : { nextScheduledAt: value.nextScheduledAt }) })
}

/** `task` without its pending occurrence. */
function withoutPending(task) {
  const { pending: _pending, ...rest } = task
  return rest
}

function renderFraming(record, occurrenceAt) {
  return [
    DELIVERY.heading,
    DELIVERY.origin,
    `${DELIVERY.idField}: ${JSON.stringify(record.id)}`,
    `${DELIVERY.occurrenceField}: ${occurrenceAt}`,
    `${DELIVERY.promptField}: ${JSON.stringify(record.prompt)}`,
  ].join('\n')
}

/**
 * The file's bytes when it holds at most `maxBytes`, else undefined. It reads no more than
 * `maxBytes + 1` bytes, so a damaged, oversized (or endless) store cannot exhaust memory before it
 * is reported; a size check before reading would not bound a file that grows meanwhile.
 */
async function readBounded(file, maxBytes) {
  const handle = await open(file)
  try {
    const buffer = Buffer.alloc(maxBytes + 1)
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, null)
      if (bytesRead === 0) break
      length += bytesRead
    }
    return length > maxBytes ? undefined : buffer.subarray(0, length)
  } finally {
    await handle.close()
  }
}

/**
 * Create the reminder store and its delivery over a row's Cordis context.
 *
 * @param {object} ctx - the owning row's context; it must have `get` and `on`.
 *   `profileContext.home` names the private store, and `effect` (when present) stops the timer
 *   with the row.
 * @param {object} [options]
 * @param {(sessionId: string, next: () => Promise<object|undefined>) => Promise<object|undefined>}
 *   [options.resolveAgent] - the caller's activation owner. `schedule_create` refuses a Session it
 *   does not own (a target it delegates to `next()` with an `undefined` answer: no live Agent).
 * @param {(event: object) => Promise<void>} [options.enqueueWake] - core's own wake-queue port
 *   (`CoreWakeInput`; resolves once durably recorded). Without it no occurrence can be delivered.
 * @param {boolean} [options.deferStart=false] - suppress all dispatch until `start(migration)`
 *   (card O cutover). False keeps today's behavior: dispatch starts once the store loaded.
 * @returns {{ registerTools: (tools: {register(definition: object): () => void}) => () => void,
 *   wakeSource: {origin: string, ready: Promise<void>, isCurrent(item: object): boolean, settle(item: object, outcome: string): Promise<void>,
 *     ownsOccurrence(sessionId: string, occurrenceId: string): boolean},
 *   start: (migration: {importSource: Function}) => Promise<void>,
 *   close: () => void }}
 *   `registerTools` registers the four schedule tools into the given DSH `tools` service (an agent
 *   scope's) and returns one disposer that removes all four; `wakeSource` is this producer's view for
 *   the queue (the module header; `WAKE_STORE.outcome`); `close` stops delivery and the timer
 *   (idempotent; the row's effect calls it too).
 */
export function createReminders(ctx, options = {}) {
  if (!ctx || typeof ctx.get !== 'function' || typeof ctx.on !== 'function') {
    throw new TypeError('fishball-native-reminders: a Cordis context with get() and on() is required')
  }
  const { resolveAgent, enqueueWake, deferStart = false } = options ?? {}
  if (resolveAgent !== undefined && typeof resolveAgent !== 'function') {
    throw new TypeError('fishball-native-reminders: resolveAgent must be a function')
  }
  if (enqueueWake !== undefined && typeof enqueueWake !== 'function') {
    throw new TypeError('fishball-native-reminders: enqueueWake must be a function')
  }
  if (typeof deferStart !== 'boolean') {
    throw new TypeError('fishball-native-reminders: deferStart must be a boolean')
  }
  const profile = ctx.get('profileContext')
  if (typeof profile?.home !== 'string' || !path.isAbsolute(profile.home)) {
    throw new TypeError('fishball-native-reminders: the profile home is required')
  }
  const logger = typeof ctx.logger === 'function' ? ctx.logger(LOGGER) : undefined
  const directory = path.join(profile.home, STORE.directory)
  const file = path.join(directory, STORE.file)
  let tasks = []
  // The byte size of the store file as last read or written (0 while there is none), so an update
  // can tell whether it grows the store (`STORE.editShare`).
  let storedBytes = 0
  let storeClosed = false
  let closed = false
  let timer
  let chain = Promise.resolve()
  let driving = false
  let requested = false
  let failed = new Set()
  // The occurrence ids the queue durably recorded in this process; a restart starts empty, so every
  // pending occurrence is enqueued again under its same key (an idempotent replay, module header).
  const queued = new Set()
  // The dispatch gate: open from the outset unless `deferStart`, then opened once by `start`.
  // While shut, a drive request is only remembered (`requested`), so nothing is marked or enqueued.
  let started = !deferStart
  // The in-flight or fulfilled `start`; cleared when it rejects, so the cutover may retry it.
  let starting

  const ready = load()

  /** One durable write at a time, so a delivery and a tool edit never overwrite each other. */
  function mutate(work) {
    const run = chain.then(work)
    chain = run.then(() => undefined, () => undefined)
    return run
  }

  /**
   * Reads the store. A missing file is an empty store. A store that exists but cannot be read
   * whole (unreadable, too large, not JSON, another shape) closes the store (`storeClosed`): the
   * tools answer `schedule-unavailable` and nothing is written over it, so no acknowledged reminder
   * is lost by a later write (R-FIX F07). Ended reminders of an older store are dropped.
   */
  async function load() {
    let stored
    try {
      stored = await readBounded(file, STORE.maxBytes)
    } catch (error) {
      if (error?.code !== STORE.missingFile) closeStore(LOG.unreadable, codeOf(error))
      return
    }
    if (stored === undefined) return closeStore(LOG.tooLarge)
    let parsed
    try {
      parsed = JSON.parse(stored.toString(STORE.encoding))
    } catch {
      return closeStore(LOG.notJson)
    }
    if (!isRecord(parsed) || parsed.version !== STORE.version || !Array.isArray(parsed.tasks)) return closeStore(LOG.badShape)
    const loaded = []
    let ignored = 0
    let ended = 0
    for (const value of parsed.tasks) {
      const task = decodeTask(value)
      if (task === undefined) ignored += 1
      else if (task.status === TASK_STATUS.ended) ended += 1
      else loaded.push(task)
    }
    if (ignored > 0) logger?.warn(LOG.malformed, ignored)
    if (ended > 0) logger?.info?.(LOG.ended, ended)
    tasks = loaded
    storedBytes = stored.length
  }

  /** The store cannot be read whole: it stays closed (`storeClosed`) and untouched in this process. */
  function closeStore(line, ...values) {
    storeClosed = true
    logger?.warn(line, ...values)
  }

  async function persist(text) {
    await mkdir(directory, { recursive: true, mode: STORE.directoryMode })
    const temporary = file + STORE.tempSuffix
    await writeFile(temporary, text, { mode: STORE.fileMode })
    await rename(temporary, file)
  }

  /**
   * Durability before visibility: a failed write leaves the previous tasks in place. A closed store
   * is never written, and a store larger than `limitBytes` is refused before writing. The default
   * is what a load reads; a create passes `EDIT_LIMIT_BYTES`, an update `updateLimitBytes()` (see
   * `STORE.editShare`).
   */
  async function commit(next, limitBytes = STORE.maxBytes) {
    if (storeClosed) unavailable()
    const text = JSON.stringify({ version: STORE.version, tasks: next }) + '\n'
    const bytes = Buffer.byteLength(text, STORE.encoding)
    if (bytes > limitBytes) throw new ReminderStoreError(ERROR.full, MESSAGE.full)
    await persist(text)
    tasks = next
    storedBytes = bytes
  }

  /** An update is refused only when it grows the store past `EDIT_LIMIT_BYTES`. */
  const updateLimitBytes = () => Math.max(EDIT_LIMIT_BYTES, storedBytes)

  async function requireStore() {
    await ready
    if (storeClosed) unavailable()
  }

  async function createTask({ sessionId, title, prompt, timing, now }) {
    return mutate(async () => {
      const record = recordFor({ id: randomUUID(), title, prompt, timing, now })
      const stamp = new Date(now).toISOString()
      const task = Object.freeze({ sessionId, record, status: TASK_STATUS.active, createdAt: stamp, updatedAt: stamp })
      await commit([...tasks, task], EDIT_LIMIT_BYTES)
      return task
    })
  }

  /**
   * Apply one update to the task's content or timing, for the calling Session's tasks only. A
   * timing change re-arms the task from the update time and makes it active again.
   */
  async function updateTask(id, patch, now, sessionId) {
    return mutate(async () => {
      const index = tasks.findIndex((task) => task.record.id === id && task.sessionId === sessionId)
      if (index === -1) return { result: { id, updated: false, code: CODE.notFound } }
      const current = tasks[index]
      const title = patch.title ?? current.record.title
      const prompt = patch.prompt ?? current.record.prompt
      let record = current.record
      let status = current.status
      let base = current
      if (patch.timing !== undefined) {
        record = recordFor({ id, title, prompt, timing: patch.timing, now })
        status = TASK_STATUS.active
        // The pending occurrence belonged to the old timing: it is no longer current, so the queue
        // does not present it; one already handed over is not retracted (as on delete), and its
        // outcome no longer moves this reminder.
        base = withoutPending(current)
      } else if (patch.title !== undefined || patch.prompt !== undefined) {
        record = Object.freeze({ ...record, title: normalizeTitle(title), prompt: normalizePrompt(prompt) })
      }
      if (record === current.record && status === current.status) return { task: current }
      const updated = Object.freeze({ ...base, record, status, updatedAt: new Date(now).toISOString() })
      const next = [...tasks]
      next[index] = updated
      await commit(next, updateLimitBytes())
      return { task: updated }
    })
  }

  async function cancelTask(id, sessionId) {
    return mutate(async () => {
      const next = tasks.filter((task) => task.record.id !== id || task.sessionId !== sessionId)
      if (next.length === tasks.length) return { result: { id, code: CODE.notFound } }
      await commit(next)
      return { result: { id, deleted: true } }
    })
  }

  // ── delivery ─────────────────────────────────────────────────────────────────────────────────

  const isDue = (task, now) => task.status === TASK_STATUS.active && task.pending === undefined && Date.parse(task.record.scheduledAt) <= now

  /** Records the due occurrence of `task` as pending, with the occurrence id it is queued under. */
  async function markPending(task, now) {
    const occurrence = advance(task.record, now)
    const pending = Object.freeze({
      messageId: REMINDER_OCCURRENCE.messageIdPrefix + randomUUID(),
      occurrenceAt: occurrence.occurrenceAt,
      ...(occurrence.nextScheduledAt === undefined ? {} : { nextScheduledAt: occurrence.nextScheduledAt }),
    })
    const index = tasks.findIndex((candidate) => candidate.record.id === task.record.id)
    if (index === -1) return
    const next = [...tasks]
    next[index] = Object.freeze({ ...task, pending })
    await commit(next)
  }

  /** A task's pending occurrence as a queue event (`REMINDER_WAKE`): the same key and text every time it is enqueued. */
  const wakeOf = (task) => Object.freeze({
    origin: REMINDER_WAKE.origin,
    source: REMINDER_WAKE.source,
    key: REMINDER_WAKE.key(task.sessionId, task.pending.messageId),
    wake: true,
    summary: renderFraming(task.record, task.pending.occurrenceAt),
    payloadRef: REMINDER_WAKE.ref(task.record.id, task.pending.messageId),
  })

  /**
   * The tasks with a pending occurrence that `accept` keeps, oldest occurrence first. The sort is
   * stable, so equal instants keep the store's persisted order: the same order on every call.
   */
  const pendingOldestFirst = (accept) => tasks
    .filter((task) => task.pending !== undefined && accept(task))
    .sort((left, right) => Date.parse(left.pending.occurrenceAt) - Date.parse(right.pending.occurrenceAt))

  /** The task whose pending occurrence a queue record names, by its key and payloadRef (undefined: no longer current). */
  const taskOfItem = (record) => tasks.find((task) => task.record.id === record?.payloadRef?.reminderId
    && task.pending?.messageId === record.payloadRef.occurrenceId && REMINDER_WAKE.key(task.sessionId, task.pending.messageId) === record.key)

  /**
   * Enqueues each pending occurrence the queue has not recorded in this process, oldest first, one
   * at a time so one refusal cannot block another task's occurrence. A `wake-conflict` means its key
   * is already recorded with the text it had then (a title or prompt edited since, before a
   * restart): the record stands. Any other failure is transient: the task is left out of the rest of
   * this pass and retried after `TIMER.retryMs`. Runs outside the store writer: the queue may settle
   * an occurrence (through that writer) while this waits for its storage.
   */
  async function enqueuePending() {
    const waiting = pendingOldestFirst((task) => !queued.has(task.pending.messageId) && !failed.has(task.record.id))
    for (const task of waiting) {
      if (closed) return
      try {
        if (typeof enqueueWake !== 'function') throw new Error(MESSAGE.noQueue)
        await enqueueWake(wakeOf(task)).catch((error) => { if (error?.code !== WAKE_REFUSAL.conflict) throw error })
        queued.add(task.pending.messageId)
      } catch (error) {
        failed.add(task.record.id)
        logger?.warn(LOG.notQueued, task.record.id, codeOf(error))
      }
    }
  }

  /**
   * The queue's outcome of one occurrence (wake-queue/store.js `WAKE_STORE.outcome`): admitted
   * records its receipt; dismissed (a Stop of its claiming turn, a removal) and discarded (withdrawn
   * or obsolete before handoff) do not; either way a one-shot reminder is removed and a recurring one
   * moves on to its next occurrence, since the queue holds a settled key as terminal and would never
   * hand it over again. Idempotent: an occurrence positively absent from the loaded store (settled
   * before, or its reminder changed or deleted meanwhile) is left alone. Rejects when the store could
   * not record it, and when it cannot say: a store that could not be read (`storeClosed`) or a
   * closed producer proves no absence, so the queue keeps the outcome and replays it.
   */
  function settle(item, outcome) {
    if (!Object.values(WAKE_STORE.outcome).includes(outcome)) return Promise.reject(new TypeError(MESSAGE.outcome))
    return mutate(async () => {
      // A replayed outcome can come before the store loaded: read it first, never settle against an empty list.
      await ready
      if (closed || storeClosed) unavailable()
      const task = taskOfItem(item)
      if (task === undefined) return
      const index = tasks.indexOf(task)
      const { pending } = task
      const settledAt = new Date().toISOString()
      const next = [...tasks]
      if (pending.nextScheduledAt === undefined) next.splice(index, 1)
      else {
        next[index] = Object.freeze({
          ...withoutPending(task),
          record: Object.freeze({ ...task.record, scheduledAt: pending.nextScheduledAt }),
          ...(outcome === WAKE_STORE.outcome.admitted ? { lastDelivery: { scheduledAt: pending.occurrenceAt, deliveredAt: settledAt } } : {}),
          updatedAt: settledAt,
        })
      }
      try { await commit(next) } catch (error) {
        logger?.warn(LOG.settleFailed, task.record.id, codeOf(error))
        throw error
      }
      queued.delete(pending.messageId)
    }).finally(() => requestDrive())
  }

  /**
   * Every due task becomes a pending occurrence, durably. A failed step is transient: the task stays
   * due, it is left out of the rest of this pass only, and `scheduleNext` tries again after
   * `TIMER.retryMs`. A store with no room left for a pending occurrence leaves every remaining due
   * task for the next pass, with one log line: trying each would serialise the whole store once per
   * task for the same refusal.
   */
  async function markDue() {
    const due = tasks
      .filter((task) => isDue(task, Date.now()))
      .sort((left, right) => Date.parse(left.record.scheduledAt) - Date.parse(right.record.scheduledAt))
    for (const [index, task] of due.entries()) {
      if (closed) return
      try { await markPending(task, Date.now()) } catch (error) {
        if (error?.code === ERROR.full) {
          const waiting = due.slice(index)
          for (const rest of waiting) failed.add(rest.record.id)
          logger?.warn(LOG.noSpace, waiting.length, codeOf(error))
          break
        }
        failed.add(task.record.id)
        logger?.warn(LOG.notDelivered, task.record.id, codeOf(error))
      }
    }
  }

  function clearTimer() {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
  }

  function scheduleNext() {
    clearTimer()
    if (closed) return
    let next
    for (const task of tasks) {
      if (task.status !== TASK_STATUS.active || task.pending !== undefined || failed.has(task.record.id)) continue
      const at = Date.parse(task.record.scheduledAt)
      if (next === undefined || at < next) next = at
    }
    // A failed step of this pass is retried after the backoff (see markDue and enqueuePending).
    if (failed.size > 0) next = Math.min(next ?? Infinity, Date.now() + TIMER.retryMs)
    if (next === undefined) return
    timer = setTimeout(() => {
      timer = undefined
      requestDrive()
    }, Math.max(0, Math.min(next - Date.now(), TIMER.maxDelayMs)))
    timer.unref?.()
  }

  /** One dispatch loop; a request arriving while it runs is folded into another pass. */
  function requestDrive() {
    if (closed) return
    requested = true
    if (!started || driving) return
    driving = true
    void (async () => {
      try {
        await ready
        while (requested && !closed) {
          requested = false
          failed = new Set()
          await mutate(markDue)
          await enqueuePending()
        }
      } catch (error) {
        logger?.warn(LOG.dispatchStopped, codeOf(error))
      } finally {
        driving = false
        scheduleNext()
      }
    })()
  }

  /**
   * The deferred start (`deferStart`; card O cutover, defect O-02). One-shot: a call while one is in
   * flight, or after one succeeded, answers that same promise and imports nothing again. A rejected
   * start leaves the gate shut and may be called again; the coordinator records a source once, so a
   * retry never imports twice.
   *
   * Pre-existing cutoff: an occurrence is pre-existing exactly when it is recorded as its task's
   * `pending` occurrence in the store when `start` collects (after the load). While the gate is shut
   * no occurrence becomes pending (only the dispatch loop marks one), so this is the set the load
   * found, less any settled, retimed or deleted since. Those are imported, oldest first, through the
   * coordinator's one upgrade window, then marked as queued so the ordinary loop never enqueues them
   * again (`cleanup` runs at every start, also when the source was recorded by an earlier process).
   * Everything without a pending occurrence (a task due at load or falling due before `start`, one
   * created or retimed between load and `start`) is left to the ordinary loop, which marks it and
   * enqueues it with the ordinary delay. The two sets are disjoint, so no occurrence takes both paths.
   *
   * A store that could not be read is not imported (an empty import would be recorded for good and
   * its occurrences never imported once it is fixed); the store stays untouched and closed, and
   * `start` opens the gate over it, which delivers nothing.
   */
  function start(migration) {
    starting ??= openGate(migration).catch((error) => {
      starting = undefined
      throw error
    })
    return starting
  }

  async function openGate(migration) {
    if (!deferStart) throw new Error(START_ERROR.notDeferred)
    if (typeof migration?.importSource !== 'function') throw new TypeError(START_ERROR.noMigration)
    await ready
    if (closed) throw new Error(START_ERROR.closed)
    if (storeClosed) logger?.warn(LOG.importSkipped)
    else {
      await migration.importSource({
        name: MIGRATION.source,
        collect: () => ({ events: pendingOldestFirst(() => true).map((task) => ({ legacyId: task.pending.messageId, event: wakeOf(task) })) }),
        cleanup: ({ mapping }) => { for (const { legacyId } of mapping) queued.add(legacyId) },
      })
    }
    if (closed) throw new Error(START_ERROR.closed)
    started = true
    requestDrive()
  }

  function close() {
    if (closed) return
    closed = true
    clearTimer()
  }

  // ── agent tools ─────────────────────────────────────────────────────────────────────────────

  function toolFailure(error) {
    if (error instanceof ScheduleRuleError) return { code: error.code, message: error.message }
    if (error instanceof ReminderStoreError) return { code: error.code, message: error.message }
    return { code: CODE.internal, message: MESSAGE.toolFailed }
  }

  function toolIdOf(value) {
    if (typeof value !== 'string' || value === '' || value.trim() !== value) throw new ScheduleRuleError(RULE_ERROR.rule, MESSAGE.id)
    return value
  }

  function toolRecord(value, fields) {
    const record = exactRecord(value, fields)
    if (record === undefined) throw new ScheduleRuleError(RULE_ERROR.rule, MESSAGE.toolSelector)
    return record
  }

  /** Map one tool selector (the schedule tool's snake_case spelling) to the normalized timing. */
  function toolTiming(args, name) {
    if (name === TOOL_SELECTOR.after) return { kind: KIND.after, afterSeconds: args.after_seconds }
    if (name === TOOL_SELECTOR.at) {
      const at = args.at
      if (typeof at === 'string') return { kind: KIND.at, at }
      const local = toolRecord(at, ['date', 'time', 'time_zone'])
      return { kind: KIND.at, at: { date: local.date, time: local.time, timeZone: local.time_zone } }
    }
    if (name === TOOL_SELECTOR.every) return { kind: KIND.every, everySeconds: args.every_seconds }
    if (name === TOOL_SELECTOR.daily) {
      const daily = toolRecord(args.daily, ['time', 'time_zone'])
      return { kind: KIND.daily, time: daily.time, timeZone: daily.time_zone }
    }
    if (name === TOOL_SELECTOR.weekly) {
      const weekly = toolRecord(args.weekly, ['time', 'time_zone', 'weekdays'])
      return { kind: KIND.weekly, time: weekly.time, timeZone: weekly.time_zone, weekdays: weekly.weekdays }
    }
    const cron = toolRecord(args.cron, ['expression', 'time_zone'])
    return { kind: KIND.cron, expression: cron.expression, timeZone: cron.time_zone }
  }

  function toolSelector(args, selectors, message) {
    const present = selectors.filter((field) => args[field] !== undefined)
    if (present.length > 1) throw new ScheduleRuleError(RULE_ERROR.selector, message)
    return present[0]
  }

  /** Run one tool call for the calling Agent's own Session; a subagent target is refused. */
  async function withAgent(exec, work) {
    const agent = exec?.agent
    if (agent === undefined) return { code: CODE.internal, message: MESSAGE.toolFailed }
    try {
      await requireStore()
      return await work(String(agent.session.id))
    } catch (error) {
      return toolFailure(error)
    }
  }

  function toolDefinitions() {
    return [
      {
        name: TOOL.create,
        description: TEXT.create,
        parameters: {
          prompt: { ...STRING, required: true, description: TEXT.prompt },
          title: { ...STRING, required: true, description: TEXT.title },
          after_seconds: { ...NUMBER, description: TEXT.afterSeconds },
          ...SELECTOR_PARAMETERS,
        },
        output: OUTPUT,
        async execute(args, exec) {
          return withAgent(exec, async (sessionId) => {
            const field = toolSelector(args, CREATE_SELECTORS, MESSAGE.createSelector)
            if (field === undefined) throw new ScheduleRuleError(RULE_ERROR.selector, MESSAGE.createSelector)
            // Only the chat's own Session can receive a reminder: the resolver delegates any
            // other Session and reports no live Agent, which would leave a task undeliverable.
            const live = await resolveAgent(sessionId, async () => undefined)
            if (live === undefined) return { code: CODE.subagent, message: MESSAGE.subagent }
            const now = Date.now()
            const task = await createTask({ sessionId, title: args.title, prompt: args.prompt, timing: toolTiming(args, field), now })
            requestDrive()
            return toolView(task, now)
          })
        },
      },
      {
        name: TOOL.list,
        description: TEXT.list,
        parameters: {},
        output: OUTPUT,
        async execute(_args, exec) {
          return withAgent(exec, async (sessionId) => {
            const now = Date.now()
            return tasks.filter((task) => task.sessionId === sessionId).sort(compareTasks).map((task) => toolView(task, now))
          })
        },
      },
      {
        name: TOOL.update,
        description: TEXT.update,
        parameters: {
          id: { ...STRING, required: true, description: TEXT.id },
          title: { ...STRING, description: TEXT.title },
          prompt: { ...STRING, description: TEXT.prompt },
          ...SELECTOR_PARAMETERS,
        },
        output: OUTPUT,
        async execute(args, exec) {
          return withAgent(exec, async (sessionId) => {
            const field = toolSelector(args, UPDATE_SELECTORS, MESSAGE.updateSelector)
            if (field === undefined && args.title === undefined && args.prompt === undefined) {
              throw new ScheduleRuleError(RULE_ERROR.selector, MESSAGE.updateNeeds)
            }
            const patch = {}
            if (args.title !== undefined) patch.title = args.title
            if (args.prompt !== undefined) patch.prompt = args.prompt
            if (field !== undefined) patch.timing = toolTiming(args, field)
            const now = Date.now()
            const outcome = await updateTask(toolIdOf(args.id), patch, now, sessionId)
            if (!('task' in outcome)) return outcome.result
            requestDrive()
            return toolView(outcome.task, now)
          })
        },
      },
      {
        name: TOOL.delete,
        description: TEXT.delete,
        parameters: { id: { ...STRING, required: true, description: TEXT.exactId } },
        output: OUTPUT,
        async execute(args, exec) {
          return withAgent(exec, async (sessionId) => {
            const result = (await cancelTask(toolIdOf(args.id), sessionId)).result
            return 'deleted' in result ? result : { ...result, deleted: false }
          })
        },
      },
    ]
  }

  /**
   * Register the four tools into one scope's tools service. Not global: the caller passes the
   * manager's own agent scope, so no other agent gets them. Tool state (the store, the timer)
   * stays here, so registering in a later manager generation sees the same tasks.
   */
  function registerTools(tools) {
    if (typeof tools?.register !== 'function') throw new TypeError('fishball-native-reminders: a tools service with register() is required')
    const removers = toolDefinitions().map((definition) => tools.register(defineTool(definition)))
    return () => { for (const remove of removers) remove() }
  }

  if (typeof ctx.effect === 'function') ctx.effect(() => () => close())

  void ready.then(() => requestDrive())

  /**
   * This producer's view for the queue (wake-queue/queue.js `registerSource`; module header).
   * `isCurrent` is synchronous (no read, no await) and reads the loaded store: before `ready` settles
   * it answers false for every record, which only holds them back, so the composition awaits `ready`
   * (it never rejects) before it registers the view and replays outcomes.
   */
  const wakeSource = Object.freeze({
    origin: REMINDER_WAKE.origin,
    ready,
    isCurrent: (item) => !closed && taskOfItem(item) !== undefined,
    settle,
    // The inbox restore check: true while `occurrenceId` is the pending occurrence of a task of
    // `sessionId` in the loaded store (false before the load, after close, or once it settled).
    ownsOccurrence: (sessionId, occurrenceId) => !closed
      && tasks.some((task) => task.sessionId === sessionId && task.pending?.messageId === occurrenceId),
  })

  return Object.freeze({ registerTools, wakeSource, start, close })
}
