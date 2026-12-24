/**
 * Fishball's one board (contract §2): one global value, each change one atomic write through one queue;
 * a write whose result is unknown stops all later writes until a restart. `revision` counts CONTENT changes only.
 */
import { rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { HOST } from './constants/host.js'
import { STORE } from './constants/persistence.js'
import { CLOSING, TASK_ARCHIVE } from './constants/closes.js'
import { PROJECT } from './constants/projects.js'
import { CODE } from './constants/transitions.js'
import { isRecord, nonblank, refusal } from './input.js'
import { KIND_STATUSES, taskKind } from './constants/statuses.js'
import { SUGGESTION } from './constants/suggestions.js'
import { latchDependencyChanges } from './blocks.js'
import { assertForest, fenceDeletion } from './projects.js'
import { pruneClosedTasks } from './prune.js'
import { defaultLimits } from './limits.js'
import { WATCH_CADENCES, WATCH_LIFECYCLE, WATCH_SCHEMA_VERSION } from './watch/constants.js'
import { WATCH_ID_PATTERN } from './watch/identity.js'

const CONTENT = Object.freeze(['projects', 'procedures', 'tasks', 'memos', 'bindings', 'watchHooks', 'watchConversions'])
const CONVERSION_INTENT = Object.freeze({
  keys: Object.freeze(['watchId', 'taskId', 'title', 'note', 'definition', 'at', 'scheduleId']),
  requiredKeys: Object.freeze(['watchId', 'taskId', 'title', 'note', 'definition', 'at']),
  definitionKeys: Object.freeze(['schema', 'schedule', 'waitFor', 'lookIn', 'replyCriteria', 'stop']),
})
const LISTS = Object.freeze(['projects', 'procedures', 'tasks', 'memos', 'bindings', 'receipts', 'watchHooks', 'deletions'])
const MAPS = Object.freeze(['wakes', 'activity'])
const broken = () => { throw refusal(CODE.unavailable) }
/** A schema object in zod's shape (defineDomain probes `safeParse(null)` on a global). */
const schemaOf = (parse) => ({ parse, safeParse: (value) => { try { return { success: true, data: parse(value) } } catch (error) { return { success: false, error } } } })
export const emptyDoc = () => ({
  revision: STORE.emptyRevision, projects: [{ id: PROJECT.defaultId, name: PROJECT.defaultName, parent_project_id: null }],
  procedures: [], tasks: [], memos: [], bindings: [], wakes: {}, activity: {}, watchHooks: [], receipts: [], outbox: [],
  paused: null, updater: { model: null }, timeZone: null, deletion: null, closing: null, deletions: [], reset: null,
  /** Durable Watch conversion intents keyed by stable watch id (content field counted in revision; cleaned on commit/reconcile/prune). */
  watchConversions: {},
  /** The one-time v3.2 → v4 migration's stamp (migration.js); null until the first v4 start settles it. */
  migration: null,
})
/** A task the v4 reader accepts: a known kind in one of that kind's statuses (no todo, no watching work task). */
/** L09: one close journal (early marker or effective journal) or a displaced one in `closings`. */
const validClosing = (closing) => isRecord(closing) && Array.isArray(closing.sessions)
  && (closing.phase === undefined || Object.values(CLOSING.phase).includes(closing.phase))
  && (closing.taskSessionId === undefined || closing.taskSessionId === null || typeof closing.taskSessionId === 'string')
  && (closing.generation === undefined || Number.isSafeInteger(closing.generation))
  && (closing.archive === undefined || (isRecord(closing.archive) && typeof closing.archive.sessionId === 'string'
    && Object.values(TASK_ARCHIVE.outcome).includes(closing.archive.outcome)))
const validTask = (task) => isRecord(task) && typeof task.id === 'string' && Number.isSafeInteger(task.version)
  && Object.hasOwn(KIND_STATUSES, taskKind(task)) && KIND_STATUSES[taskKind(task)].includes(task.status)
  && validScheduledWatch(task)
const validScheduledWatch = (task) => {
  const watch = task?.watch
  if (!isRecord(watch) || watch.schema !== WATCH_SCHEMA_VERSION) return true
  if (task.kind !== 'watching' || typeof watch.id !== 'string' || !/^w_[A-Za-z0-9-]+$/.test(watch.id)) return false
  if (!isRecord(watch.schedule) || !isRecord(watch.lifecycle)) return false
  if (!Object.values(WATCH_LIFECYCLE.states).includes(watch.lifecycle.state)) return false
  if (watch.runs !== undefined && !Array.isArray(watch.runs)) return false
  if (watch.notified !== undefined && !Array.isArray(watch.notified)) return false
  if (watch.pending !== undefined && !isRecord(watch.pending)) return false
  return true
}

const validConversionSchedule = (schedule) => isRecord(schedule)
  && isRecord(schedule.frequency) && WATCH_CADENCES.includes(schedule.frequency.everyMinutes)
  && isRecord(schedule.window) && nonblank(schedule.window.start) && nonblank(schedule.window.end)
  && nonblank(schedule.timeZone)
const validConversionLookIn = (lookIn) => isRecord(lookIn)
  && Array.isArray(lookIn.sources) && lookIn.sources.length > 0 && lookIn.sources.every(nonblank)
  && (lookIn.guidance === undefined || nonblank(lookIn.guidance))
const validConversionStop = (stop) => isRecord(stop)
  && (stop.whenReplyReceived === true || nonblank(stop.whenTaskClosed)
    || (isRecord(stop.notAfter) && nonblank(stop.notAfter.date)))
const validConversionDefinition = (definition) => isRecord(definition)
  && CONVERSION_INTENT.definitionKeys.every((key) => Object.hasOwn(definition, key))
  && Object.keys(definition).every((key) => CONVERSION_INTENT.definitionKeys.includes(key))
  && definition.schema === WATCH_SCHEMA_VERSION
  && validConversionSchedule(definition.schedule) && nonblank(definition.waitFor)
  && validConversionLookIn(definition.lookIn) && nonblank(definition.replyCriteria)
  && validConversionStop(definition.stop)

const validConversionIntent = (watchId, intent) => WATCH_ID_PATTERN.test(watchId)
  && isRecord(intent)
  && CONVERSION_INTENT.requiredKeys.every((key) => Object.hasOwn(intent, key))
  && Object.keys(intent).every((key) => CONVERSION_INTENT.keys.includes(key))
  && intent.watchId === watchId
  && nonblank(intent.taskId)
  && typeof intent.title === 'string' && typeof intent.note === 'string'
  && validConversionDefinition(intent.definition)
  && typeof intent.at === 'number' && Number.isFinite(intent.at)
  && (intent.scheduleId === undefined || nonblank(intent.scheduleId))

/** One record of next-step suggestions, the board's or one Project's: its round, its phase and, once ready, the picks (src/suggestions.js). */
const validSuggestions = (value) => isRecord(value) && Number.isSafeInteger(value.epoch) && SUGGESTION.phases.includes(value.phase)
  && (value.picks === undefined || (Array.isArray(value.picks) && value.picks.every((pick) => isRecord(pick) && nonblank(pick.title) && nonblank(pick.sourceId))))

/** Structural checks only, so corrupt data is refused (never repaired) and a later, smaller field bound never makes a board unreadable. */
function assertDoc(value) {
  if (!isRecord(value) || !Number.isSafeInteger(value.revision)) broken()
  if (!LISTS.every((name) => Array.isArray(value[name])) || !MAPS.every((name) => isRecord(value[name]))) broken()
  // The old board remains readable until its notices are durably imported. Never run both formats.
  if (value.facts === undefined) {
    if (!Array.isArray(value.outbox)) broken()
  } else if (value.outbox !== undefined || !isRecord(value.facts) || !Object.entries(value.facts).every(([key, item]) =>
    isRecord(item) && key === item.noticeId && key.length && typeof item.wake === 'boolean' && Array.isArray(item.taskIds)
    && (typeof item.text === 'string' || Array.isArray(item.units)))) broken()
  // Ownership lookups must never resolve an ambiguous ID by array order, even on a cold read.
  const taskIds = new Set()
  const taskSessions = new Set()
  for (const task of value.tasks) {
    if (!validTask(task) || taskIds.has(task.id)) broken()
    taskIds.add(task.id)
    if (task.taskSessionId == null) continue
    if (!nonblank(task.taskSessionId) || taskSessions.has(task.taskSessionId)) broken()
    taskSessions.add(task.taskSessionId)
  }
  if (!isRecord(value.updater) || !(value.paused === null || isRecord(value.paused)) || !(value.deletion === null || isRecord(value.deletion))) broken()
  // Handoff journal (S04a) is optional: a board saved before it has none, and it holds no content revision.
  if (value.handoffs !== undefined) {
    if (!Array.isArray(value.handoffs)) broken()
    const requests = new Set()
    for (const record of value.handoffs) {
      if (!isRecord(record) || !nonblank(record.requestId) || requests.has(record.requestId) || !Array.isArray(record.items) || !Array.isArray(record.created)) broken()
      requests.add(record.requestId)
      const positions = new Set()
      for (const item of record.items) {
        if (!isRecord(item) || !Number.isSafeInteger(item.position) || item.position < 0 || positions.has(item.position)) broken()
        if (!nonblank(item.taskId) || !nonblank(item.sessionId) || !nonblank(item.messageId) || !Array.isArray(item.brief) || !nonblank(item.state)) broken()
        positions.add(item.position)
      }
    }
  }
  // U13a: owner first-message reopen receipts are optional for boards saved before them. Each is keyed by its
  // submission id and names the closed task/session/version it opened; a replay answers without reopening.
  if (value.ownerReopens !== undefined) {
    if (!Array.isArray(value.ownerReopens)) broken()
    const submissions = new Set()
    for (const record of value.ownerReopens) {
      if (!isRecord(record) || !nonblank(record.submissionId) || submissions.has(record.submissionId)
        || !nonblank(record.taskId) || !nonblank(record.sessionId) || !Number.isSafeInteger(record.expectedVersion)
        || typeof record.instruction !== 'string' || !nonblank(record.noticeId)) broken()
      submissions.add(record.submissionId)
    }
  }
  // Watch conversion intents are optional on boards saved before the watch v2 code/migration and are
  // always a map keyed by the intent's stable watch id; corrupt bookkeeping is refused, never repaired.
  if (value.watchConversions !== undefined) {
    if (!isRecord(value.watchConversions)) broken()
    for (const [watchId, intent] of Object.entries(value.watchConversions)) {
      if (!validConversionIntent(watchId, intent)) broken()
    }
  }
  // A board saved before the close journal existed has no `closing` (undefined): no close in flight. An L00 early marker
  // names its phase, the covered binding and generation; a journal (phase absent) only needs its sessions. L09 displaced
  // unfinished journals live in the optional `closings` list with the same shape.
  if (!(value.closing == null || validClosing(value.closing))) broken()
  if (value.closings !== undefined && !(Array.isArray(value.closings) && value.closings.every(validClosing))) broken()
  // Optional on boards saved before suggestions existed; a board without them never emptied under this version.
  if (value.suggestions !== undefined && !validSuggestions(value.suggestions)) broken()
  // Each other Project's own record, by Project id; absent until one of them has had an open task or suggestions.
  if (value.projectSuggestions !== undefined && !(isRecord(value.projectSuggestions) && Object.values(value.projectSuggestions).every(validSuggestions))) broken()
  assertForest(value)
  // A procedure belongs to the board (null) or to a live Project; a Project deletion removes its own.
  const projects = new Set(value.projects.map((project) => project.id))
  if (!value.procedures.every((item) => isRecord(item) && typeof item.id === 'string' && (item.project_id === null || projects.has(item.project_id)))) broken()
  return value
}

/**
 * A queue that runs async work one at a time, each item after the previous one settled: a failure is
 * the caller's, never the next item's (the store's writer, the close queue, Project deletions).
 * @returns {(work: () => Promise<T>) => Promise<T>}
 */
export function serialQueue() {
  let tail = Promise.resolve()
  return (work) => {
    const run = tail.then(work)
    tail = run.catch(() => {})
    return run
  }
}

const SPEC = Object.freeze({
  name: STORE.domain, version: STORE.version, compatibleVersions: STORE.compatibleVersions, tables: {},
  global: { schema: schemaOf(assertDoc), initial: emptyDoc() },
})

/** `limits()`: the board's caps now (limits.js boardLimits); the closed-task cap is applied to every write. */
export async function openStore(ctx, { defineDomain, limits = defaultLimits }) {
  const domain = await ctx.storage.domain.open(defineDomain(SPEC))
  const listeners = new Set()
  const queue = serialQueue()
  let writesUncertain = false
  let deriveFacts
  let trackClearing

  // Like the dependency latch: record edges in the SAME commit, including direct updater/close
  // writes that bypass boardStore. Only the current binding can supply worker observations.
  function bindFacts(derive) {
    if (deriveFacts || !domain.global.get().facts) broken()
    deriveFacts = derive
    return () => { if (deriveFacts === derive) deriveFacts = undefined }
  }

  /**
   * `track(doc)` keeps the records of the board and its Projects emptying (src/suggestions.js) in the SAME commit as whatever emptied or
   * filled it, so no close, drop, move or deletion can pass it by. It holds no content: the revision stays.
   */
  function bindClearing(track) {
    if (trackClearing) broken()
    trackClearing = track
    return () => { if (trackClearing === track) trackClearing = undefined }
  }

  /**
   * Run `fn(doc)` in the queue; it returns `{doc?, ...result}` (an omitted or identical `doc` writes
   * nothing). Provenance, never saved: `ownerApprovedTaskId` (the owner's Approve, told to listeners)
   * and `operationId` (the Project deletion this commit belongs to; projects.js fenceDeletion).
   */
  function change(fn) {
    return queue(async () => {
      if (writesUncertain) throw refusal(CODE.unavailable)
      const before = domain.global.get()
      const { doc: changed = before, ownerApprovedTaskId, operationId, ...rest } = await fn(before)
      if (changed !== before) fenceDeletion(before, changed, operationId)
      const latched = latchDependencyChanges(before, changed)
      const sourced = deriveFacts && (latched.tasks !== before.tasks || latched.bindings !== before.bindings)
        ? deriveFacts(latched) : latched
      // A new approval must already protect its task by the time pruning runs.
      const pruned = sourced === before ? before : pruneClosedTasks(sourced, limits().closedTasks, before)
      const proposed = trackClearing ? trackClearing(pruned) : pruned
      const content = CONTENT.some((name) => proposed[name] !== before[name])
      const after = proposed === before ? before : { ...proposed, revision: before.revision + (content ? 1 : 0) }
      if (after !== before) {
        try { await domain.global.set(assertDoc(after)) } catch (error) {
          // A JSON backend may publish a rename and then fail fsync: never write another snapshot
          // from a state that may not be the durable one.
          writesUncertain = true
          throw refusal(CODE.unavailable, undefined, error)
        }
        for (const listener of listeners) { try { listener(after, before, { ownerApprovedTaskId }) } catch { /* a listener never fails a commit */ } }
      }
      return { before, after, result: rest }
    })
  }

  /** Rewrite the current document under the current domain version without content changes (watch v2 restamp). */
  function restamp() {
    return queue(async () => {
      if (writesUncertain) throw refusal(CODE.unavailable)
      const current = domain.global.get()
      try { await domain.global.set(assertDoc(current)) } catch (error) {
        writesUncertain = true
        throw refusal(CODE.unavailable, undefined, error)
      }
      return current
    })
  }

  return Object.freeze({
    read: () => domain.global.get(),
    change, restamp, bindFacts, bindClearing,
    canWrite: () => !writesUncertain,
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
    close: () => domain.close(),
  })
}

/**
 * The destructive alpha cutover (docs/design/taskboard-v3): the first start deletes earlier boards'
 * domains (STORE.retired) by name and imports nothing, before anything can use the board. A failure
 * leaves the board unavailable (fail closed); the reset stamp makes a restart no wipe.
 */
export async function resetRetiredBoards(ctx, store, now) {
  if (store.read().reset !== null) return
  const home = ctx.get(HOST.profileContext)?.home
  if (typeof home !== 'string' || !path.isAbsolute(home)) throw refusal(CODE.unavailable)
  // The JSON backend's root must exist (the v3 store just opened there); otherwise the units live
  // elsewhere and nothing could be positively removed. `force` ignores only a missing file; a
  // directory or any other failure stops the cutover, and the stamp is not written.
  const root = path.join(home, STORE.directory)
  if (!(await stat(root)).isDirectory()) throw refusal(CODE.unavailable)
  for (const name of STORE.retired) await rm(path.join(root, name + STORE.extension), { force: true })
  await store.change((doc) => ({ doc: { ...doc, reset: { at: now() } } }))
}
