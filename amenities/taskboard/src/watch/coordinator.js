/**
 * Watch coordinator (slice A): owns the board/Host schedule intent for scheduled Watches, silent
 * schedule calls, preset precheck, marker reconciliation, receipt-bound finishes, dedupe,
 * notifications, stop rules, and owner pause/resume/convert flows.
 *
 * All Host schedule mutations omit actorSessionId so manager chats receive no SCHEDULE CHANGE
 * notices. Every operation runs on one serial queue so overlapping finishes, schedule events and
 * owner actions observe each other's commits in order.
 */
import { randomUUID } from 'node:crypto'
import { HOST } from '../constants/host.js'
import { ID, LIMITS } from '../constants/persistence.js'
import { PROJECT } from '../constants/projects.js'
import { CODE } from '../constants/transitions.js'
import { isClosed, STATUS } from '../constants/statuses.js'
import { checkVersion, codePoints, invalid, isRecord, nonblank, refusal, revisedTask, taskText, trimmedText } from '../input.js'
import { serialQueue } from '../store.js'
import { projection } from '../projects.js'
import { taskInScope } from '../board.js'
import { WATCH_LIFECYCLE, WATCH_LIMITS, WATCH_OUTCOME, WATCH_PRESET, WATCH_PROFILE_SOURCES, WATCH_RUN_STATE, WATCH_SCHEMA_VERSION } from './constants.js'
import { WATCH_FINISH_REFUSAL } from './finish-contract.js'
import { canonicalOccurrenceAt, matchesWatchReceipt, parseWatchPromptMarker, watchPromptMarker, watchRunIdentity } from './identity.js'
import { compileCadence } from './cadence.js'
import { compileWatchPrompt } from './prompt.js'
import { isScheduledWatch } from './classification.js'
import { evaluateStop, STOP_REASON } from './stop.js'
import { fingerprintReply, isDuplicateFingerprint, notifyFingerprint, runForFingerprint } from './dedupe.js'
import { buildReplyReport, buildReportEvent, enqueueManagerReport } from './notification.js'
import { sourceHealthOf, validateFinishResult, validateWatchInput } from './validation.js'
import { listWatchSources, sourceHealth as resolveSourceHealth } from './sources/index.js'
import { buildWatchDetailView } from './read-model-builder.js'
import { localDate } from './time.js'

const SCHEDULE_TITLE_MAX = 120
const DEFAULTS = Object.freeze({
  receiptAttempts: 6,
  receiptDelayMs: 10,
  receiptMaxDelayMs: 160,
  runDeadlineMs: 10 * 60_000,
  sweepMs: 60_000,
})
const RECEIPT = Object.freeze({ historyLimit: 10, historyReconcileLimit: 20 })
const WATCH_RUN_REASONS = Object.freeze({
  duplicate: 'duplicate', overlap: 'overlap', interrupted: 'interrupted', sourceUnavailable: 'source_unavailable',
  noResult: 'no_result',
})
const finishRefusal = (code, field, retryable = false) => ({
  ok: false, code, ...(field === undefined ? {} : { field }), ...(retryable ? { retryable: true } : {}),
})
const isStopped = (watch) => watch?.lifecycle?.state === WATCH_LIFECYCLE.states.stopped
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason ?? new Error('aborted'))
  const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve() }, ms)
  const onAbort = () => { clearTimeout(timer); reject(signal.reason ?? new Error('aborted')) }
  signal?.addEventListener('abort', onAbort, { once: true })
})

export function createWatchCoordinator(input = {}) {
  const { ctx, store, service, current = () => true, manager, now = Date.now, logger, notifyChanged } = input
  const issue = input.newId ?? ((prefix) => prefix + randomUUID())
  const enqueueForProject = input.enqueueForProject
  const sourceProfile = Object.freeze({
    connectedMcpServerKeys: input.connectedMcpServerKeys ?? WATCH_PROFILE_SOURCES.connectedMcpServerKeys,
    absentSourceKinds: input.absentSourceKinds ?? WATCH_PROFILE_SOURCES.absentSourceKinds,
  })
  const sourceOptions = () => ({
    sourceHealth: input.sourceHealth ?? ((source) => resolveSourceHealth(source, { profile: sourceProfile })),
    extraSources: input.extraSources ?? listWatchSources({ profile: sourceProfile }).map((source) => source.id),
    ...(input.connectedMcpServerKeys === undefined ? {} : { connectedMcpServerKeys: input.connectedMcpServerKeys }),
    ...(input.absentSourceKinds === undefined ? {} : { absentSourceKinds: input.absentSourceKinds }),
  })
  const lookup = (name) => {
    try { return typeof ctx?.get === 'function' ? ctx.get(name) : ctx?.[name] } catch { return undefined }
  }
  const scheduleService = () => input.schedule ?? lookup(HOST.schedule)
  const presetsService = () => input.agentPresets ?? lookup(HOST.agentPresets)
  const warn = (error, label = 'watch') => {
    try { logger?.warn?.(`Task Board watch ${label} failed (%s)`, error?.code ?? error?.message ?? error?.name) } catch { /* logging never fails an operation */ }
  }
  const serial = serialQueue()
  const scheduleCache = new Map()
  const scheduleByScheduleId = new Map()
  let disposed = false
  let unwatchStore
  let sweepTimer

  const taskById = (taskId) => store.read().tasks.find((task) => task.id === taskId)
  const scheduledTaskById = (taskId) => {
    const task = taskById(taskId)
    return isScheduledWatch(task) ? task : undefined
  }
  const taskOut = (taskId) => {
    try {
      const view = service?.view?.({ taskIds: [taskId] })
      if (view?.tasks?.[0]) return view.tasks[0]
    } catch { /* fall back to the stored card */ }
    return store.read().tasks.find((task) => task.id === taskId)
  }
  const cacheSchedule = (taskId, entry) => {
    if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string') return
    scheduleCache.set(taskId, entry)
    scheduleByScheduleId.set(entry.id, entry)
  }
  const scheduleSnapshot = (task) => scheduleCache.get(task?.id)
    ?? (task?.watch?.hostSchedule?.scheduleId ? scheduleByScheduleId.get(task.watch.hostSchedule.scheduleId) : undefined)

  const cwd = () => {
    if (typeof input.cwd === 'string' && input.cwd !== '') return input.cwd
    const directory = lookup(HOST.workingDirectory)?.defaultDirectory
    return typeof directory === 'string' && directory !== '' ? directory : process.cwd()
  }
  const projectPathOf = (doc, task) => {
    try { return projection(doc).path(task.project_id) } catch { return task.project_id ?? PROJECT.defaultId }
  }

  /** Pre-resolve the Watch preset; schedule.create does not validate it (spike correction 4). */
  async function precheckPreset() {
    const presets = presetsService()
    if (!presets || typeof presets.resolve !== 'function') throw refusal(CODE.watchPresetUnavailable, 'watch')
    let resolved
    try { resolved = await presets.resolve(WATCH_PRESET) } catch (error) { throw refusal(CODE.watchPresetUnavailable, 'watch', error) }
    if (resolved === false || resolved?.broken !== undefined && resolved.broken !== null
      || (typeof resolved?.id === 'string' && resolved.id !== WATCH_PRESET)) {
      throw refusal(CODE.watchPresetUnavailable, 'watch')
    }
    return resolved
  }

  function buildCreateRequest(task, watch, at) {
    const prompt = compileWatchPrompt(task, watch)
    const rrule = compileCadence(watch, { now: at })
    const title = [...task.title].slice(0, SCHEDULE_TITLE_MAX).join('') || 'Fishball Watch'
    return {
      title, prompt, timing: { kind: 'rrule', rrule },
      target: { kind: 'new', create: { cwd: cwd(), agentPreset: WATCH_PRESET } },
    }
  }

  async function catalogEntries() {
    const schedule = scheduleService()
    if (!schedule || typeof schedule.catalog !== 'function') return []
    try {
      const entries = await schedule.catalog()
      return Array.isArray(entries) ? entries : []
    } catch (error) { warn(error, 'catalog'); return [] }
  }

  async function findOrCreateSchedule(task, watch, at) {
    const schedule = scheduleService()
    if (!schedule || typeof schedule.create !== 'function') throw refusal(CODE.watchScheduleFailed, 'watch')
    const matches = (await catalogEntries()).filter((entry) => parseWatchPromptMarker(entry?.prompt) === watch.id)
    if (matches.length > 1) throw refusal(CODE.watchScheduleFailed, 'watch')
    if (matches.length === 1) return { entry: matches[0], adopted: true }
    let entry
    try { entry = await schedule.create(buildCreateRequest(task, watch, at)) } catch (error) {
      throw refusal(CODE.watchScheduleFailed, 'watch', error)
    }
    if (!isRecord(entry) || typeof entry.id !== 'string' || entry.id === '') throw refusal(CODE.watchScheduleFailed, 'watch')
    return { entry, adopted: false }
  }

  async function viewSchedule(id) {
    const schedule = scheduleService()
    if (!schedule || typeof schedule.view !== 'function') return { unavailable: true }
    try { return { result: await schedule.view({ id }) } } catch (error) { return { error } }
  }

  async function editSchedule(request) {
    const schedule = scheduleService()
    if (!schedule || typeof schedule.edit !== 'function') throw refusal(CODE.watchScheduleFailed, 'watch')
    try { return await schedule.edit(request) } catch (error) { throw refusal(CODE.watchScheduleFailed, 'watch', error) }
  }

  /** Update only the stored Watch record (bookkeeping: lifecycle/runs/pending), never task.version. */
  async function updateWatchRaw(taskId, mutator, at = now()) {
    let watchOut
    let changed = false
    const { after } = await store.change((doc) => {
      const index = doc.tasks.findIndex((task) => task.id === taskId)
      if (index < 0) return {}
      const task = doc.tasks[index]
      if (!isScheduledWatch(task)) return {}
      const nextWatch = mutator(task.watch, task, doc, at)
      if (nextWatch === undefined || nextWatch === null || nextWatch === task.watch) return {}
      changed = true
      watchOut = nextWatch
      return { doc: { ...doc, tasks: doc.tasks.with(index, { ...task, watch: nextWatch }) } }
    })
    if (changed) { try { notifyChanged?.() } catch { /* listeners are contained */ } }
    return { changed, watch: watchOut, doc: after }
  }

  const pausePending = (watch) => watch?.pending?.pause
  const notificationPending = (watch) => watch?.pending?.notification
  const withPendingPart = (watch, key, value) => {
    const pending = { ...(watch.pending ?? {}) }
    if (value === undefined) delete pending[key]
    else pending[key] = value
    return { ...watch, pending }
  }

  async function recordWatchError(taskId, reason, at = now()) {
    await updateWatchRaw(taskId, (watch) => (
      watch.lifecycle?.state === WATCH_LIFECYCLE.states.error && watch.lifecycle?.reason === reason
        ? watch
        : { ...watch, lifecycle: { state: WATCH_LIFECYCLE.states.error, reason, changedAt: at } }
    ), at)
  }

  /**
   * Drive pending intents in order: notification first, then Host pause, then clear intents and
   * set the stopped lifecycle. Each step is idempotent across retries/restarts; failures stay pending.
   */
  async function settlePendingRaw(taskId, at = now()) {
    for (let guard = 0; guard < 4; guard += 1) {
      const task = scheduledTaskById(taskId)
      if (!task) return
      const watch = task.watch
      const notification = notificationPending(watch)
      if (notification) {
        // Owner Stop holds manager delivery; keep the durable pending report until it lifts.
        if (store.read().paused) return
        const run = runForFingerprint(watch, notification.fingerprint) ?? watch.lastRun
        if (!run?.reply) {
          await updateWatchRaw(taskId, (current) => (
            notificationPending(current)?.reportId === notification.reportId
              ? withPendingPart(current, 'notification', undefined) : current
          ), at)
          continue
        }
        const stopReason = pausePending(watch)?.reason
          ?? evaluateStop(watch, { now: at, doc: store.read(), replyAccepted: true }).reason
          ?? (isStopped(watch) ? watch.lifecycle?.reason : undefined)
        const docNow = store.read()
        const text = buildReplyReport({
          task, watch, reply: run.reply, projectPath: projectPathOf(docNow, task), stopReason,
        })
        const event = buildReportEvent({ task, reportId: notification.reportId, text })
        try {
          await enqueueManagerReport({ task, event, enqueueForProject, manager })
        } catch (error) { warn(error, 'notification'); return }
        await updateWatchRaw(taskId, (current) => {
          if (notificationPending(current)?.reportId !== notification.reportId) return current
          const entry = { fingerprint: notification.fingerprint, runId: run.runId ?? '', at }
          const next = withPendingPart(current, 'notification', undefined)
          return { ...next, notified: notifyFingerprint(current.notified, entry, WATCH_LIMITS.notifiedFingerprints) }
        }, at)
        continue
      }
      const pause = pausePending(watch)
      if (!pause) return
      const reason = pause.reason
      let acknowledged = false
      const schedule = scheduleService()
      const scheduleId = watch.hostSchedule?.scheduleId
      if (!scheduleId) acknowledged = true
      else if (!schedule || typeof schedule.edit !== 'function') acknowledged = reason === STOP_REASON.dateReached && watch.stop?.notAfter?.date !== undefined
        && localDate(at, watch.schedule.timeZone) > watch.stop.notAfter.date
      else {
        const viewed = await viewSchedule(scheduleId)
        if (viewed.unavailable) return
        if (viewed.error) return
        const entry = viewed.result
        if (entry?.code === 'schedule_not_found') acknowledged = true
        else if (entry?.status === 'ended' || entry?.status === 'paused') {
          acknowledged = true
          cacheSchedule(taskId, entry)
        } else if (entry?.id !== undefined) {
          let updated
          try {
            updated = await schedule.edit({
              id: scheduleId, action: 'update', patch: { active: false },
              expectedUpdatedAt: entry.updatedAt ?? null,
            })
          } catch (error) { warn(error, 'pause'); updated = undefined }
          if (updated?.code === 'schedule_conflict') { acknowledged = false }
          else if (updated?.code === 'schedule_not_found') acknowledged = true
          else if (updated?.id !== undefined) { acknowledged = true; cacheSchedule(taskId, updated) }
        }
      }
      if (!acknowledged) return
      await updateWatchRaw(taskId, (current) => {
        const pendingPause = pausePending(current)
        if (!pendingPause || pendingPause.reason !== reason) return current
        const next = withPendingPart(current, 'pause', undefined)
        if (isStopped(current) && current.lifecycle?.reason === reason) return next
        return { ...next, lifecycle: { state: WATCH_LIFECYCLE.states.stopped, reason, changedAt: at } }
      }, at)
    }
  }

  /** Queue one stop pause intent (silent) and try to settle it. */
  async function requestStopRaw(taskId, reason, at = now()) {
    await updateWatchRaw(taskId, (watch) => {
      const existing = pausePending(watch)
      if (existing?.reason === reason) return watch
      return withPendingPart(watch, 'pause', { reason, at })
    }, at)
    await settlePendingRaw(taskId, at)
  }

  async function activateStartingWatchRaw(taskId) {
    const task = scheduledTaskById(taskId)
    if (!task) return { ok: false, code: CODE.notFound }
    if (task.watch.hostSchedule?.scheduleId) return { ok: true, scheduleId: task.watch.hostSchedule.scheduleId }
    const at = now()
    try {
      await precheckPreset()
      const { entry } = await findOrCreateSchedule(task, task.watch, at)
      cacheSchedule(taskId, entry)
      await updateWatchRaw(taskId, (watch) => {
        if (watch.hostSchedule?.scheduleId) return watch
        return {
          ...watch,
          hostSchedule: { scheduleId: entry.id },
          lifecycle: {
            state: watch.lifecycle?.state === WATCH_LIFECYCLE.states.stopped
              ? watch.lifecycle.state : WATCH_LIFECYCLE.states.active,
            reason: watch.lifecycle?.state === WATCH_LIFECYCLE.states.stopped
              ? watch.lifecycle.reason : WATCH_LIFECYCLE.reasons.created,
            changedAt: at,
          },
        }
      }, at)
      return { ok: true, scheduleId: entry.id }
    } catch (error) {
      await recordWatchError(taskId, WATCH_LIFECYCLE.reasons.scheduleCreateFailed, at)
      warn(error, 'create')
      return { ok: false, code: error?.code ?? CODE.watchScheduleFailed }
    }
  }

  /** Public: after taskboard_add committed starting scheduled Watch cards, create their Host schedules. */
  async function activateCreated(taskIds) {
    return serial(async () => {
      const results = []
      for (const taskId of taskIds ?? []) results.push(await activateStartingWatchRaw(taskId))
      return results
    })
  }

  function runRecord({ runId, occurrenceAt, deliveredAt, sessionId, completedAt, state, outcome, reason, reply }) {
    return {
      runId, occurrenceAt, deliveredAt: Number.isFinite(deliveredAt) ? deliveredAt : null,
      sessionId: sessionId ?? null, completedAt: Number.isFinite(completedAt) ? completedAt : null,
      state, outcome, reason: reason ?? null, ...(reply === undefined ? {} : { reply }),
    }
  }

  function withRunRecord(watch, run) {
    return {
      ...watch, lastRun: run,
      runs: [run, ...(Array.isArray(watch.runs) ? watch.runs : [])].slice(0, WATCH_LIMITS.recentRuns),
    }
  }

  function replyRecord(normalizedReply, fingerprint) {
    return {
      fingerprint, source: normalizedReply.source, conversation: normalizedReply.conversation,
      sender: normalizedReply.sender, receivedAt: normalizedReply.receivedAt ?? '',
      excerpt: normalizedReply.excerpt, evidence: normalizedReply.evidence,
    }
  }

  async function waitForReceipt(identity, request) {
    if (request.receiptVerified === true) return { receipt: null, records: [] }
    const schedule = scheduleService()
    if (!schedule || typeof schedule.history !== 'function') return { receipt: null, records: [] }
    const attempts = input.receiptAttempts ?? DEFAULTS.receiptAttempts
    const baseDelay = input.receiptDelayMs ?? DEFAULTS.receiptDelayMs
    const maxDelay = input.receiptMaxDelayMs ?? DEFAULTS.receiptMaxDelayMs
    let delay = baseDelay
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (request.signal?.aborted) return false
      try {
        const page = await schedule.history({ id: identity.scheduleId, limit: RECEIPT.historyLimit })
        const records = Array.isArray(page?.records) ? page.records : []
        const receipt = records.find((item) => matchesWatchReceipt(item, {
          sessionId: request.sessionId, messageId: request.messageId, occurrenceAt: identity.occurrenceAt,
        }))
        if (receipt) return { receipt, records }
        // A durable receipt for this occurrence with another session/message can never become ours: reject invalid.
        const sameOccurrence = records.some((item) => {
          try { return canonicalOccurrenceAt(item?.scheduledAt) === identity.occurrenceAt } catch { return false }
        })
        if (sameOccurrence) return { mismatch: true }
      } catch { /* receipt may not be flushed yet */ }
      if (attempt + 1 >= attempts) break
      try { await sleep(delay, request.signal) } catch { return false }
      delay = Math.min(maxDelay, delay * 2)
    }
    return false
  }

  function scheduleIdOfWatch(watch) {
    return typeof watch?.hostSchedule?.scheduleId === 'string' && watch.hostSchedule.scheduleId !== ''
      ? watch.hostSchedule.scheduleId : undefined
  }

  function findBinding(rawScheduleId, rawOccurrenceAt, request, doc) {
    let identity
    try { identity = watchRunIdentity({ scheduleId: rawScheduleId, occurrenceAt: rawOccurrenceAt }) } catch { return { refusal: finishRefusal(WATCH_FINISH_REFUSAL.invalid) } }
    const direct = doc.tasks.find((task) => isScheduledWatch(task) && scheduleIdOfWatch(task.watch) === identity.scheduleId)
    if (direct) return { identity, task: direct }
    return { identity, task: undefined }
  }

  function staleOverlap(watch, occurrenceMs) {
    const runs = Array.isArray(watch.runs) ? watch.runs : []
    return runs.some((run) => Number.isFinite(run.occurrenceAt) && run.occurrenceAt > occurrenceMs
      && run.state === WATCH_RUN_STATE.succeeded)
  }

  /**
   * Whether this receipt was delivered while an earlier occurrence of the same Watch was still
   * running (an earlier delivered receipt with no finished run yet). The later run is ignored.
   */
  function overlapsEarlierRun(records, watch, occurrenceMs, deliveredAtMs) {
    if (!Number.isFinite(deliveredAtMs)) return false
    const deadline = input.runDeadlineMs ?? DEFAULTS.runDeadlineMs
    const finished = new Set([...(watch.runs ?? []), ...(watch.lastRun ? [watch.lastRun] : [])].map((run) => run.occurrenceAt))
    return records.some((record) => {
      if (!isRecord(record)) return false
      let otherMs
      try { otherMs = Date.parse(canonicalOccurrenceAt(record.scheduledAt)) } catch { return false }
      if (!Number.isFinite(otherMs) || otherMs >= occurrenceMs || finished.has(otherMs)) return false
      const otherDelivered = Date.parse(record.deliveredAt ?? '')
      if (!Number.isFinite(otherDelivered)) return false
      if (deliveredAtMs - otherDelivered > deadline) return false
      return true
    })
  }

  function stopRefusalIfMet(task, watch, at) {
    const stop = evaluateStop(watch, { now: at, doc: store.read(), replyAccepted: false })
    if (!stop.met) return undefined
    if (stop.reason === STOP_REASON.replyReceived && watch.pending?.pause?.reason === STOP_REASON.replyReceived) return finishRefusal(WATCH_FINISH_REFUSAL.stopped)
    return finishRefusal(WATCH_FINISH_REFUSAL.stopped)
  }

  /**
   * Host port finish boundary: trusted identity from the schedule message and receipt bind the
   * run; model result is validated only for shape/source/coverage. Never throws for refusals.
   */
  async function finishRaw(request) {
    if (!isRecord(request)) return finishRefusal(WATCH_FINISH_REFUSAL.invalid)
    const identityInput = request.identity
    if (!isRecord(identityInput) || typeof request.sessionId !== 'string' || request.sessionId.trim() === ''
      || typeof request.messageId !== 'string' || request.messageId.trim() === '') {
      return finishRefusal(WATCH_FINISH_REFUSAL.invalid)
    }
    let identity
    try { identity = watchRunIdentity(identityInput) } catch { return finishRefusal(WATCH_FINISH_REFUSAL.invalid) }
    const occurrenceMs = Date.parse(identity.occurrenceAt)
    if (!Number.isFinite(occurrenceMs)) return finishRefusal(WATCH_FINISH_REFUSAL.invalid)
    let doc = store.read()
    let resolved = findBinding(identity.scheduleId, identity.occurrenceAt, request, doc)
    if (resolved.refusal) return resolved.refusal
    // A starting intent may not have committed its schedule id yet; bind by the catalog's prompt marker.
    if (!resolved.task) {
      const entries = await catalogEntries()
      const entry = entries.find((candidate) => candidate?.id === identity.scheduleId)
      const markerId = parseWatchPromptMarker(entry?.prompt)
      if (markerId !== null) {
        const byMarker = doc.tasks.find((task) => isScheduledWatch(task) && task.watch.id === markerId)
        if (byMarker) {
          await updateWatchRaw(byMarker.id, (watch) => (watch.hostSchedule?.scheduleId
            ? watch : { ...watch, hostSchedule: { scheduleId: identity.scheduleId } }), now())
          doc = store.read()
          resolved = { identity, task: scheduledTaskById(byMarker.id) }
        }
      }
    }
    const task = resolved.task
    if (!task) return finishRefusal(WATCH_FINISH_REFUSAL.unknownWatch)
    let watch = task.watch
    if (watch.lifecycle?.state === WATCH_LIFECYCLE.states.paused) return finishRefusal(WATCH_FINISH_REFUSAL.paused)
    if (watch.lifecycle?.state === WATCH_LIFECYCLE.states.stopped) return finishRefusal(WATCH_FINISH_REFUSAL.stopped)
    if (watch.lifecycle?.state === WATCH_LIFECYCLE.states.error) return finishRefusal(WATCH_FINISH_REFUSAL.invalid)
    const existing = (Array.isArray(watch.runs) ? watch.runs : []).find((run) => run.occurrenceAt === occurrenceMs)
      ?? (watch.lastRun?.occurrenceAt === occurrenceMs ? watch.lastRun : undefined)
    if (existing) return finishRefusal(WATCH_FINISH_REFUSAL.duplicate)
    const stopped = stopRefusalIfMet(task, watch, now())
    if (stopped) return stopped
    let result
    try {
      const selectedSources = Array.isArray(watch.lookIn?.sources) ? watch.lookIn.sources : []
      result = validateFinishResult(request.result, { selectedSources })
    } catch (error) {
      const code = error?.code === CODE.sourceNotSelected ? WATCH_FINISH_REFUSAL.sourceNotSelected
        : error?.code === CODE.coverageIncomplete ? WATCH_FINISH_REFUSAL.coverageIncomplete
          : WATCH_FINISH_REFUSAL.invalid
      return finishRefusal(code, error?.field)
    }
    const verifiedReceipt = await waitForReceipt(identity, request)
    if (verifiedReceipt === false) return finishRefusal(WATCH_FINISH_REFUSAL.receiptPending, undefined, true)
    if (verifiedReceipt?.mismatch === true) return finishRefusal(WATCH_FINISH_REFUSAL.invalid)
    // Re-read after the bounded receipt wait; another finish/schedule event may have committed.
    doc = store.read()
    resolved = findBinding(identity.scheduleId, identity.occurrenceAt, request, doc)
    if (resolved.refusal) return resolved.refusal
    const liveTask = resolved.task
    if (!liveTask) return finishRefusal(WATCH_FINISH_REFUSAL.unknownWatch)
    watch = liveTask.watch
    if (watch.lifecycle?.state === WATCH_LIFECYCLE.states.paused) return finishRefusal(WATCH_FINISH_REFUSAL.paused)
    if (watch.lifecycle?.state === WATCH_LIFECYCLE.states.stopped) return finishRefusal(WATCH_FINISH_REFUSAL.stopped)
    if (watch.lifecycle?.state === WATCH_LIFECYCLE.states.error) return finishRefusal(WATCH_FINISH_REFUSAL.invalid)
    const duplicateRun = (Array.isArray(watch.runs) ? watch.runs : []).find((run) => run.occurrenceAt === occurrenceMs)
      ?? (watch.lastRun?.occurrenceAt === occurrenceMs ? watch.lastRun : undefined)
    if (duplicateRun) return finishRefusal(WATCH_FINISH_REFUSAL.duplicate)

    const at = now()
    const runId = issue(ID.watchRun)
    const matchedReceipt = verifiedReceipt && typeof verifiedReceipt === 'object' && verifiedReceipt.receipt
      ? verifiedReceipt.receipt : null
    const receiptDeliveredAt = matchedReceipt && typeof matchedReceipt.deliveredAt === 'string'
      ? Date.parse(matchedReceipt.deliveredAt) : null
    const receiptRecords = Array.isArray(verifiedReceipt?.records) ? verifiedReceipt.records : []
    const overlapped = overlapsEarlierRun(receiptRecords, watch, occurrenceMs, receiptDeliveredAt)
    const base = { runId, occurrenceAt: occurrenceMs, deliveredAt: receiptDeliveredAt, sessionId: request.sessionId, completedAt: at }
    let outcome
    let run
    let stopInfo = null
    const unhealthySelected = (Array.isArray(watch.lookIn?.sources) ? watch.lookIn.sources : [])
      .filter((source) => sourceHealthOf(source, sourceOptions()) !== 'available')
    const failedRun = (reason, extra = {}) => runRecord({
      ...base, state: WATCH_RUN_STATE.error, outcome: WATCH_OUTCOME.error, reason, ...extra,
    })
    if (result.status === 'unavailable' || unhealthySelected.length > 0) {
      outcome = WATCH_OUTCOME.error
      run = failedRun(overlapped ? WATCH_RUN_REASONS.overlap : WATCH_RUN_REASONS.sourceUnavailable)
      await updateWatchRaw(liveTask.id, (current) => withRunRecord(current, run), at)
      await maybeStopAfterSilentRun(liveTask.id, at)
    } else if (result.status === 'none') {
      if (overlapped) {
        outcome = WATCH_OUTCOME.error
        run = failedRun(WATCH_RUN_REASONS.overlap)
      } else {
        outcome = WATCH_OUTCOME.none
        run = runRecord({ ...base, state: WATCH_RUN_STATE.succeeded, outcome, reason: null })
      }
      await updateWatchRaw(liveTask.id, (current) => withRunRecord(current, run), at)
      await maybeStopAfterSilentRun(liveTask.id, at)
    } else {
      const fingerprint = fingerprintReply(result.reply)
      const record = replyRecord(result.reply, fingerprint)
      const duplicate = isDuplicateFingerprint(watch, fingerprint)
      if (overlapped || staleOverlap(watch, occurrenceMs)) {
        if (duplicate) {
          outcome = WATCH_OUTCOME.duplicate
          run = runRecord({ ...base, state: WATCH_RUN_STATE.succeeded, outcome, reason: WATCH_RUN_REASONS.duplicate, reply: record })
        } else {
          outcome = WATCH_OUTCOME.error
          run = failedRun(WATCH_RUN_REASONS.overlap, { reply: record })
        }
        await updateWatchRaw(liveTask.id, (current) => withRunRecord(current, run), at)
        await maybeStopAfterSilentRun(liveTask.id, at)
      } else if (duplicate) {
        outcome = WATCH_OUTCOME.duplicate
        run = runRecord({ ...base, state: WATCH_RUN_STATE.succeeded, outcome, reason: WATCH_RUN_REASONS.duplicate, reply: record })
        await updateWatchRaw(liveTask.id, (current) => withRunRecord(current, run), at)
        await settlePendingRaw(liveTask.id, at)
      } else {
        outcome = WATCH_OUTCOME.found
        run = runRecord({ ...base, state: WATCH_RUN_STATE.succeeded, outcome, reason: null, reply: record })
        const reportId = issue(ID.watchReport)
        await updateWatchRaw(liveTask.id, (current) => {
          const next = withRunRecord(current, run)
          const firstReplyAt = current.firstReplyAt ?? at
          const evaluated = evaluateStop({ ...next, firstReplyAt }, { now: at, doc: store.read(), replyAccepted: true })
          const stopReason = evaluated.met ? evaluated.reason : undefined
          const pending = { ...(current.pending ?? {}) }
          pending.notification = { reportId, fingerprint, at }
          if (stopReason && pending.pause?.reason !== stopReason) pending.pause = { reason: stopReason, at }
          return { ...next, firstReplyAt, pending }
        }, at)
        await settlePendingRaw(liveTask.id, at)
      }
    }
    const after = scheduledTaskById(liveTask.id)
    const finalWatch = after?.watch ?? watch
    if (isStopped(finalWatch)) stopInfo = { state: finalWatch.lifecycle.state, reason: finalWatch.lifecycle.reason }
    return {
      ok: true, watchId: finalWatch.id, taskId: liveTask.id, runId, identity, outcome, stop: stopInfo,
    }
  }

  async function maybeStopAfterSilentRun(taskId, at) {
    const task = scheduledTaskById(taskId)
    if (!task) return
    const stop = evaluateStop(task.watch, { now: at, doc: store.read(), replyAccepted: false })
    if (stop.met && stop.reason !== STOP_REASON.replyReceived) await requestStopRaw(taskId, stop.reason, at)
    else if (task.watch.pending?.pause || task.watch.pending?.notification) await settlePendingRaw(taskId, at)
  }

  function finish(rawRequest) {
    return serial(async () => {
      try { return await finishRaw(rawRequest) } catch (error) {
        warn(error, 'finish')
        return finishRefusal(WATCH_FINISH_REFUSAL.invalid)
      }
    })
  }

  /** Read-only inspect by task id, watch id or Host schedule id. Never writes/settles. */
  async function inspect(query = {}) {
    if (!isRecord(query)) return { ok: false, code: WATCH_FINISH_REFUSAL.invalid }
    const doc = store.read()
    let task
    if (typeof query.taskId === 'string') task = doc.tasks.find((item) => item.id === query.taskId)
    else if (typeof query.watchId === 'string') task = doc.tasks.find((item) => item.kind === 'watching' && item.watch?.id === query.watchId)
    else if (typeof query.scheduleId === 'string') {
      task = doc.tasks.find((item) => isScheduledWatch(item) && scheduleIdOfWatch(item.watch) === query.scheduleId)
      // A delivery can race the board commit of hostSchedule.scheduleId; resolve the starting Watch by its catalog marker.
      if (!task) {
        const entry = (await catalogEntries()).find((candidate) => candidate?.id === query.scheduleId)
        const markerId = parseWatchPromptMarker(entry?.prompt)
        if (markerId !== null) task = doc.tasks.find((item) => isScheduledWatch(item) && item.watch.id === markerId)
      }
    } else return { ok: true, detail: null }
    if (!task || task.kind !== 'watching') return { ok: true, detail: null }
    let schedule = scheduleSnapshot(task)
    const scheduleId = isScheduledWatch(task) ? scheduleIdOfWatch(task.watch) : undefined
    if (scheduleId) {
      const viewed = await viewSchedule(scheduleId)
      if (!viewed.unavailable && !viewed.error && viewed.result && viewed.result.code === undefined) {
        schedule = viewed.result
        cacheSchedule(task.id, viewed.result)
      }
    }
    const detail = buildWatchDetailView(task, { now: now(), doc, schedule, ...sourceOptions() })
    return { ok: true, detail }
  }

  async function recordInterruptedReceipts(task, watch, nowMs) {
    const schedule = scheduleService()
    const scheduleId = scheduleIdOfWatch(watch)
    if (!schedule || typeof schedule.history !== 'function' || !scheduleId) return
    let page
    try { page = await schedule.history({ id: scheduleId, limit: RECEIPT.historyReconcileLimit }) } catch { return }
    if (!Array.isArray(page?.records)) return
    const deadline = input.runDeadlineMs ?? DEFAULTS.runDeadlineMs
    const known = new Set([...(watch.runs ?? []), ...(watch.lastRun ? [watch.lastRun] : [])].map((run) => run.occurrenceAt))
    const interrupted = []
    for (const receipt of page.records) {
      if (!isRecord(receipt)) continue
      let occurrence
      try { occurrence = canonicalOccurrenceAt(receipt.scheduledAt) } catch { continue }
      const occurrenceMs = Date.parse(occurrence)
      if (!Number.isFinite(occurrenceMs) || known.has(occurrenceMs)) continue
      const deliveredMs = Date.parse(receipt.deliveredAt ?? '')
      if (!Number.isFinite(deliveredMs) || nowMs - deliveredMs < deadline) continue
      known.add(occurrenceMs)
      interrupted.push({
        occurrenceAt: occurrenceMs, deliveredAt: deliveredMs, sessionId: receipt.targetSessionId ?? null,
      })
    }
    if (interrupted.length === 0) return
    interrupted.sort((a, b) => b.occurrenceAt - a.occurrenceAt)
    const runs = interrupted.map((item) => runRecord({
      runId: issue(ID.watchRun), occurrenceAt: item.occurrenceAt, deliveredAt: item.deliveredAt,
      sessionId: item.sessionId, completedAt: nowMs, state: WATCH_RUN_STATE.error,
      outcome: WATCH_OUTCOME.error, reason: WATCH_RUN_REASONS.interrupted,
    }))
    await updateWatchRaw(task.id, (current) => {
      const existing = new Set([...(current.runs ?? []), ...(current.lastRun ? [current.lastRun] : [])].map((run) => run.occurrenceAt))
      const added = runs.filter((run) => !existing.has(run.occurrenceAt))
      if (added.length === 0) return current
      const merged = [...added, ...(Array.isArray(current.runs) ? current.runs : [])]
        .sort((a, b) => (b.occurrenceAt ?? 0) - (a.occurrenceAt ?? 0)).slice(0, WATCH_LIMITS.recentRuns)
      return { ...current, runs: merged, lastRun: merged[0] }
    }, nowMs)
  }

  async function reconcileRaw(request = {}) {
    const at = Number.isFinite(request.now) ? request.now : now()
    const entries = await catalogEntries()
    let doc = store.read()
    let candidates = doc.tasks.filter((task) => isScheduledWatch(task))
    if (typeof request.taskId === 'string') candidates = candidates.filter((task) => task.id === request.taskId)
    if (typeof request.watchId === 'string') candidates = candidates.filter((task) => task.watch.id === request.watchId)
    if (typeof request.scheduleId === 'string') {
      const requested = entries.find((entry) => entry?.id === request.scheduleId)
      const requestedMarker = parseWatchPromptMarker(requested?.prompt)
      candidates = candidates.filter((task) => scheduleIdOfWatch(task.watch) === request.scheduleId
        || (!scheduleIdOfWatch(task.watch) && requestedMarker !== null && task.watch.id === requestedMarker))
    }
    let checked = 0
    for (const candidate of candidates) {
      const taskId = candidate.id
      checked += 1
      let task = scheduledTaskById(taskId)
      if (!task) continue
      let watch = task.watch
      // Bind an orphaned schedule by its prompt marker / retry a crashed create before anything else.
      if (!scheduleIdOfWatch(watch) && watch.lifecycle?.state !== WATCH_LIFECYCLE.states.stopped) {
        const matches = entries.filter((entry) => parseWatchPromptMarker(entry?.prompt) === watch.id)
        if (matches.length === 1) {
          const entry = matches[0]
          cacheSchedule(taskId, entry)
          await updateWatchRaw(taskId, (current) => ({
            ...current, hostSchedule: { scheduleId: entry.id },
            lifecycle: current.lifecycle?.state === WATCH_LIFECYCLE.states.paused
              ? current.lifecycle
              : { state: WATCH_LIFECYCLE.states.active, reason: WATCH_LIFECYCLE.reasons.created, changedAt: at },
          }), at)
        } else if (matches.length > 1) {
          await recordWatchError(taskId, WATCH_LIFECYCLE.reasons.scheduleCreateFailed, at)
        } else if (watch.lifecycle?.state === WATCH_LIFECYCLE.states.starting
          || (watch.lifecycle?.state === WATCH_LIFECYCLE.states.error && watch.lifecycle?.reason === WATCH_LIFECYCLE.reasons.scheduleCreateFailed)) {
          await activateStartingWatchRaw(taskId)
        } else if (watch.lifecycle?.state === WATCH_LIFECYCLE.states.active) {
          await recordWatchError(taskId, WATCH_LIFECYCLE.reasons.scheduleLost, at)
        }
      }
      task = scheduledTaskById(taskId)
      if (!task) continue
      watch = task.watch
      doc = store.read()
      const scheduleId = scheduleIdOfWatch(watch)
      let entry
      if (scheduleId) {
        const viewed = await viewSchedule(scheduleId)
        if (!viewed.unavailable && !viewed.error) {
          if (viewed.result?.code === 'schedule_not_found') entry = { miss: true }
          else if (viewed.result?.id !== undefined) { entry = viewed.result; cacheSchedule(taskId, entry) }
        }
      }
      // Stop rules evaluated from stored rules and Host state (task closed / local date reached).
      if (!isStopped(watch)) {
        const stop = evaluateStop(watch, { now: at, doc, replyAccepted: false })
        if (stop.met && stop.reason !== STOP_REASON.replyReceived) {
          await requestStopRaw(taskId, stop.reason, at)
          task = scheduledTaskById(taskId)
          if (!task) continue
          watch = task.watch
          if (scheduleId) {
            const refreshed = await viewSchedule(scheduleId)
            if (!refreshed.unavailable && !refreshed.error) {
              if (refreshed.result?.code === 'schedule_not_found') entry = { miss: true }
              else if (refreshed.result?.id !== undefined) { entry = refreshed.result; cacheSchedule(taskId, entry) }
            }
          }
        }
      }
      if (entry?.miss) {
        if (!isStopped(watch) || watch.pending?.pause) {
          if (isStopped(watch)) {
            await updateWatchRaw(taskId, (current) => withPendingPart(current, 'pause', undefined), at)
          } else {
            const lost = { state: WATCH_LIFECYCLE.states.error, reason: WATCH_LIFECYCLE.reasons.scheduleLost, changedAt: at }
            await updateWatchRaw(taskId, (current) => withPendingPart({
              ...current, lifecycle: lost,
            }, 'pause', undefined), at)
          }
        }
      } else if (entry?.id !== undefined) {
        const state = watch.lifecycle?.state
        if (state === WATCH_LIFECYCLE.states.active) {
          if (entry.status === 'ended') {
            if (watch.stop?.notAfter?.date) {
              await updateWatchRaw(taskId, (current) => ({
                ...withPendingPart(current, 'pause', undefined),
                lifecycle: { state: WATCH_LIFECYCLE.states.stopped, reason: STOP_REASON.dateReached, changedAt: at },
              }), at)
            } else {
              await recordWatchError(taskId, WATCH_LIFECYCLE.reasons.scheduleLost, at)
            }
          } else if (entry.status === 'paused') {
            if (watch.pending?.pause) await settlePendingRaw(taskId, at)
            else await updateWatchRaw(taskId, (current) => ({
              ...current, lifecycle: { state: WATCH_LIFECYCLE.states.paused, reason: WATCH_LIFECYCLE.reasons.owner, changedAt: at },
            }), at)
          } else if (!isStopped(watch) && watch.pending?.pause) {
            await settlePendingRaw(taskId, at)
          }
        } else if (state === WATCH_LIFECYCLE.states.paused) {
          if (entry.status === 'ended') {
            if (watch.stop?.notAfter?.date) {
              await updateWatchRaw(taskId, (current) => ({
                ...current, lifecycle: { state: WATCH_LIFECYCLE.states.stopped, reason: STOP_REASON.dateReached, changedAt: at },
              }), at)
            } else {
              await recordWatchError(taskId, WATCH_LIFECYCLE.reasons.scheduleLost, at)
            }
          } else if (entry.status === 'active') {
            // The Host is authoritative for active/paused/ended; mirror an external resume into the lifecycle.
            await updateWatchRaw(taskId, (current) => ({
              ...current, lifecycle: { state: WATCH_LIFECYCLE.states.active, reason: WATCH_LIFECYCLE.reasons.owner, changedAt: at },
            }), at)
          }
        } else if (state === WATCH_LIFECYCLE.states.stopped) {
          if (entry.status === 'active' && !watch.pending?.pause && watch.lifecycle?.reason !== WATCH_LIFECYCLE.reasons.scheduleLost) {
            await requestStopRaw(taskId, watch.lifecycle.reason, at)
          }
        } else if (state === WATCH_LIFECYCLE.states.starting) {
          if (entry.status === 'active' || entry.status === 'paused') {
            await updateWatchRaw(taskId, (current) => ({
              ...current,
              lifecycle: entry.status === 'active'
                ? { state: WATCH_LIFECYCLE.states.active, reason: WATCH_LIFECYCLE.reasons.created, changedAt: at }
                : { state: WATCH_LIFECYCLE.states.paused, reason: WATCH_LIFECYCLE.reasons.owner, changedAt: at },
            }), at)
          }
        } else if (state === WATCH_LIFECYCLE.states.error && (watch.lifecycle?.reason === WATCH_LIFECYCLE.reasons.scheduleLost
          || watch.lifecycle?.reason === WATCH_LIFECYCLE.reasons.scheduleCreateFailed)) {
          if (entry.status === 'active' || entry.status === 'paused') {
            await updateWatchRaw(taskId, (current) => ({
              ...current,
              lifecycle: entry.status === 'active'
                ? { state: WATCH_LIFECYCLE.states.active, reason: WATCH_LIFECYCLE.reasons.created, changedAt: at }
                : { state: WATCH_LIFECYCLE.states.paused, reason: WATCH_LIFECYCLE.reasons.owner, changedAt: at },
            }), at)
          }
        }
      }
      // Delivery receipts without a finish result become interrupted errors after the run deadline.
      const currentTask = scheduledTaskById(taskId)
      if (currentTask) await recordInterruptedReceipts(currentTask, currentTask.watch, at)
      // Retry any still-pending notification/pause intents (also when the Host service is unavailable).
      if (scheduledTaskById(taskId)) await settlePendingRaw(taskId, at)
    }
    if (typeof request.scheduleId !== 'string' && typeof request.taskId !== 'string' && typeof request.watchId !== 'string') {
      // Also settle a found reply whose task did not pass the filter? All scheduled tasks are candidates.
    }
    return { ok: true, checked }
  }

  function reconcile(request) {
    return serial(async () => {
      try { return await reconcileRaw(isRecord(request) ? request : {}) } catch (error) {
        warn(error, 'reconcile')
        return { ok: false, code: WATCH_FINISH_REFUSAL.invalid }
      }
    })
  }

  function resolveBodyId(body) {
    if (!isRecord(body)) invalid('id')
    const id = body.id ?? body.taskId
    if (typeof id !== 'string' || id === '') invalid('id')
    return id
  }

  function checkTargetScope(doc, taskId, scope) {
    if (scope !== undefined) taskInScope(doc, taskId, 'id', scope)
  }

  /** Owner pause: active:false on the Host schedule, then lifecycle paused(owner). */
  async function pause(body, { scope } = {}) {
    return serial(async () => {
      const id = resolveBodyId(body)
      const doc = store.read()
      checkTargetScope(doc, id, scope)
      const task = doc.tasks.find((item) => item.id === id)
      if (!task) throw refusal(CODE.notFound, 'id')
      if (!isScheduledWatch(task)) throw refusal(CODE.watchNotScheduled, 'id')
      if (body.expectedVersion !== undefined) checkVersion(task, body.expectedVersion)
      if (isClosed(task)) throw refusal(CODE.taskClosed, 'id')
      if (task.watch.pending?.pause) throw refusal(CODE.watchStateConflict, 'id')
      if (task.watch.lifecycle?.state === WATCH_LIFECYCLE.states.paused && task.watch.lifecycle?.reason === WATCH_LIFECYCLE.reasons.owner) {
        return { ok: true, revision: doc.revision, task: taskOut(id) }
      }
      if (task.watch.lifecycle?.state === WATCH_LIFECYCLE.states.stopped || task.watch.lifecycle?.state === WATCH_LIFECYCLE.states.error) {
        throw refusal(CODE.watchStateConflict, 'id')
      }
      const scheduleId = scheduleIdOfWatch(task.watch)
      if (!scheduleId) throw refusal(CODE.watchScheduleNotFound, 'watch')
      const viewed = await viewSchedule(scheduleId)
      if (viewed.unavailable) throw refusal(CODE.watchScheduleFailed, 'watch')
      if (viewed.error) throw refusal(CODE.watchScheduleFailed, 'watch', viewed.error)
      const entry = viewed.result
      if (entry?.code === 'schedule_not_found') throw refusal(CODE.watchScheduleNotFound, 'watch')
      if (entry?.status === 'ended') throw refusal(CODE.watchStateConflict, 'id')
      const result = await editSchedule({
        id: scheduleId, action: 'update', patch: { active: false }, expectedUpdatedAt: entry.updatedAt ?? null,
      })
      if (result?.code === 'schedule_conflict') throw refusal(CODE.watchScheduleConflict, 'watch')
      if (result?.code === 'schedule_not_found') throw refusal(CODE.watchScheduleNotFound, 'watch')
      if (result?.id === undefined) throw refusal(CODE.watchScheduleFailed, 'watch')
      cacheSchedule(id, result)
      const at = now()
      const { doc: after } = await updateWatchRaw(id, (watch) => ({
        ...watch, lifecycle: { state: WATCH_LIFECYCLE.states.paused, reason: WATCH_LIFECYCLE.reasons.owner, changedAt: at },
      }), at)
      return { ok: true, revision: after.revision, task: taskOut(id) }
    })
  }

  /** Owner resume: refuse met stops/dropped tasks; active:true (or recreate a lost schedule) then active(owner). */
  async function resume(body, { scope } = {}) {
    return serial(async () => {
      const id = resolveBodyId(body)
      const doc = store.read()
      checkTargetScope(doc, id, scope)
      const task = doc.tasks.find((item) => item.id === id)
      if (!task) throw refusal(CODE.notFound, 'id')
      if (!isScheduledWatch(task)) throw refusal(CODE.watchNotScheduled, 'id')
      if (body.expectedVersion !== undefined) checkVersion(task, body.expectedVersion)
      if (isClosed(task)) throw refusal(CODE.taskClosed, 'id')
      const watch = task.watch
      const stop = evaluateStop(watch, { now: now(), doc, replyAccepted: false })
      if (stop.met) throw refusal(CODE.watchStopMet, 'id', undefined, { reason: stop.reason })
      if (watch.lifecycle?.state === WATCH_LIFECYCLE.states.active && watch.lifecycle?.reason === WATCH_LIFECYCLE.reasons.owner) {
        return { ok: true, revision: doc.revision, task: taskOut(id) }
      }
      const at = now()
      const scheduleId = scheduleIdOfWatch(watch)
      if (scheduleId) {
        const viewed = await viewSchedule(scheduleId)
        if (viewed.unavailable) throw refusal(CODE.watchScheduleFailed, 'watch')
        if (viewed.error) throw refusal(CODE.watchScheduleFailed, 'watch', viewed.error)
        const entry = viewed.result
        if (entry?.id !== undefined && entry.status !== 'ended') {
          const result = await editSchedule({
            id: scheduleId, action: 'update', patch: { active: true }, expectedUpdatedAt: entry.updatedAt ?? null,
          })
          if (result?.code === 'schedule_conflict') throw refusal(CODE.watchScheduleConflict, 'watch')
          if (result?.code === 'schedule_not_found') {
            // fall through to recreate below
          } else if (result?.id !== undefined) {
            cacheSchedule(id, result)
            const { doc: after } = await updateWatchRaw(id, (current) => ({
              ...withPendingPart(current, 'pause', undefined),
              lifecycle: { state: WATCH_LIFECYCLE.states.active, reason: WATCH_LIFECYCLE.reasons.owner, changedAt: at },
            }), at)
            return { ok: true, revision: after.revision, task: taskOut(id) }
          } else throw refusal(CODE.watchScheduleFailed, 'watch')
        } else if (entry?.status === 'ended' && !entry?.code) {
          throw refusal(CODE.watchStateConflict, 'id')
        }
      }
      // A dropped/reopened Watch whose Host schedule vanished is recreated only through this explicit Resume.
      await precheckPreset()
      const { entry } = await findOrCreateSchedule(task, watch, at)
      cacheSchedule(id, entry)
      const { doc: after } = await updateWatchRaw(id, (current) => ({
        ...withPendingPart(current, 'pause', undefined),
        hostSchedule: { scheduleId: entry.id },
        lifecycle: { state: WATCH_LIFECYCLE.states.active, reason: WATCH_LIFECYCLE.reasons.owner, changedAt: at },
      }), at)
      return { ok: true, revision: after.revision, task: taskOut(id) }
    })
  }

  const definitionFields = ['schema', 'schedule', 'waitFor', 'lookIn', 'replyCriteria', 'stop']
  const pickDefinition = (watch) => Object.fromEntries(definitionFields.map((key) => [key, watch[key]]))
  const sameTimingInput = (a, b) => JSON.stringify([a.schedule, a.stop?.notAfter?.date]) === JSON.stringify([b.schedule, b.stop?.notAfter?.date])

  function convertBody(args) {
    if (!isRecord(args)) invalid('id')
    const extra = Object.keys(args).find((key) => !['id', 'taskId', 'watch', 'expectedVersion', 'title', 'note', 'status'].includes(key))
    if (extra !== undefined) invalid(extra)
    if (args.status !== undefined && args.status !== STATUS.watching) invalid('status')
    return args
  }

  /** Explicit conversion of a legacy watching task to a scheduled v2 Watch; failures leave legacy untouched. */
  async function convert(args, { scope } = {}) {
    return serial(async () => {
      const body = convertBody(args)
      const id = resolveBodyId(body)
      const doc = store.read()
      checkTargetScope(doc, id, scope)
      const task = doc.tasks.find((item) => item.id === id)
      if (!task) throw refusal(CODE.notFound, 'id')
      if (task.kind !== 'watching' || isScheduledWatch(task)) throw refusal(CODE.invalidInput, 'id', undefined, { hint: 'Only a legacy watching task can be converted.' })
      if (body.expectedVersion !== undefined) checkVersion(task, body.expectedVersion)
      if (isClosed(task)) throw refusal(CODE.taskClosed, 'id')
      const at = now()
      const title = Object.hasOwn(body, 'title') ? taskText(body.title, LIMITS.titleChars, 'title') : task.title
      const note = Object.hasOwn(body, 'note') ? trimmedText(body.note, 'note') : (task.note ?? '')
      const watchId = issue(ID.watch)
      const definition = validateWatchInput(body.watch, {
        fieldPrefix: 'watch', task: { id: task.id, title, note }, doc, now: at, mode: 'convert',
        watchId, noteField: 'note', ...sourceOptions(),
      })
      const stopKeys = Object.keys(definition.stop)
      let immediateClosed = stopKeys.length === 1 && stopKeys[0] === 'whenTaskClosed'
      if (immediateClosed) {
        const target = doc.tasks.find((item) => item.id === definition.stop.whenTaskClosed)
        immediateClosed = target !== undefined && isClosed(target)
      }
      let entry
      if (!immediateClosed) {
        await precheckPreset()
        const tempWatch = {
          ...definition, id: watchId,
          lifecycle: { state: WATCH_LIFECYCLE.states.starting, reason: WATCH_LIFECYCLE.reasons.created, changedAt: at },
          runs: [], notified: [], pending: {},
        }
        const created = await findOrCreateSchedule({ ...task, title, note }, tempWatch, at)
        entry = created.entry
      }
      const legacyArm = task.watch && !isScheduledWatch(task) ? task.watch : undefined
      const legacyHookId = legacyArm?.hookId
      const legacyNoticeId = legacyArm?.id ? 'watch:' + legacyArm.id : undefined
      const nextWatch = {
        ...definition, id: watchId,
        ...(entry === undefined ? {} : { hostSchedule: { scheduleId: entry.id } }),
        lifecycle: immediateClosed
          ? { state: WATCH_LIFECYCLE.states.stopped, reason: STOP_REASON.taskClosed, changedAt: at }
          : { state: WATCH_LIFECYCLE.states.active, reason: WATCH_LIFECYCLE.reasons.created, changedAt: at },
        runs: [], notified: [], pending: {},
      }
      let committed
      try {
        committed = await store.change((current) => {
          const index = current.tasks.findIndex((item) => item.id === id)
          if (index < 0) throw refusal(CODE.notFound, 'id')
          const live = current.tasks[index]
          if (live.kind !== 'watching' || isScheduledWatch(live)) throw refusal(CODE.stale, 'id')
          if (body.expectedVersion !== undefined && live.version !== body.expectedVersion) throw refusal(CODE.stale, 'expectedVersion')
          const nextTask = revisedTask(live, { title, note, watch: nextWatch }, at)
          let nextDoc = { ...current, tasks: current.tasks.with(index, nextTask) }
          // Clear the converted legacy hook when no other task references it.
          if (legacyHookId !== undefined) {
            const stillUsed = nextDoc.tasks.some((item) => item.watch?.hookId === legacyHookId && item.id !== id)
            if (!stillUsed) nextDoc = { ...nextDoc, watchHooks: (nextDoc.watchHooks ?? []).filter((hook) => hook.id !== legacyHookId) }
          }
          // Withdraw an obsolete fired watch notice/fact of the old arm.
          if (legacyNoticeId !== undefined) {
            if (Array.isArray(nextDoc.outbox)) nextDoc = { ...nextDoc, outbox: nextDoc.outbox.filter((item) => item.noticeId !== legacyNoticeId && item.watchId !== legacyArm.id) }
            if (isRecord(nextDoc.facts)) {
              const facts = Object.fromEntries(Object.entries(nextDoc.facts).filter(([key, fact]) => key !== legacyNoticeId && fact?.watchId !== legacyArm.id))
              nextDoc = { ...nextDoc, facts }
            }
            if (isRecord(nextDoc.wakes) && isRecord(nextDoc.wakes[id])) {
              const { edge, latest, pendingKey, recipient, ...restWake } = nextDoc.wakes[id]
              void edge; void latest; void pendingKey; void recipient
              const wakes = { ...nextDoc.wakes }
              if (Object.keys(restWake).length === 0) delete wakes[id]
              else wakes[id] = restWake
              nextDoc = { ...nextDoc, wakes }
            }
          }
          return { doc: nextDoc }
        })
      } catch (error) {
        if (entry?.id !== undefined) {
          try {
            const schedule = scheduleService()
            if (schedule?.edit) await schedule.edit({ id: entry.id, action: 'delete' })
          } catch { /* the orphaned marker is reconcilable */ }
        }
        throw error
      }
      if (entry !== undefined) cacheSchedule(id, entry)
      try { notifyChanged?.() } catch { /* listeners are contained */ }
      return { ok: true, revision: committed.after.revision, task: taskOut(id) }
    })
  }

  /** Edit title/note/watch of an existing scheduled Watch, updating the Host schedule first. */
  async function editScheduled(args, { scope } = {}) {
    return serial(async () => {
      if (!isRecord(args)) invalid('id')
      const id = args.id ?? args.taskId
      if (typeof id !== 'string' || id === '') invalid('id')
      const doc = store.read()
      checkTargetScope(doc, id, scope)
      const task = doc.tasks.find((item) => item.id === id)
      if (!task) throw refusal(CODE.notFound, 'id')
      if (!isScheduledWatch(task)) throw refusal(CODE.watchNotScheduled, 'id')
      if (args.expectedVersion !== undefined) checkVersion(task, args.expectedVersion)
      if (isClosed(task)) throw refusal(CODE.taskClosed, 'id')
      const allowed = ['id', 'taskId', 'title', 'note', 'watch', 'expectedVersion', 'status']
      const extra = Object.keys(args).find((key) => !allowed.includes(key))
      if (extra !== undefined) invalid(extra)
      if (args.status !== undefined && args.status !== STATUS.watching) invalid('status')
      const changes = {}
      const at = now()
      const title = Object.hasOwn(args, 'title') ? taskText(args.title, LIMITS.titleChars, 'title') : task.title
      const note = Object.hasOwn(args, 'note') ? trimmedText(args.note, 'note') : (task.note ?? '')
      if (title !== task.title) changes.title = title
      if (note !== task.note) changes.note = note
      let definition
      let watchInputChanged = false
      if (Object.hasOwn(args, 'watch')) {
        watchInputChanged = true
        definition = validateWatchInput(args.watch, {
          fieldPrefix: 'watch', task: { id: task.id, title, note, watch: task.watch }, doc, now: at, mode: 'edit',
          watchId: task.watch.id, noteField: 'note', ...sourceOptions(),
        })
      } else {
        definition = pickDefinition(task.watch)
        if (changes.title !== undefined || changes.note !== undefined) {
          const prompt = compileWatchPrompt({ title, note }, task.watch)
          if (Buffer.byteLength(prompt, 'utf8') > WATCH_LIMITS.promptBytes) {
            throw refusal(CODE.limitReached, 'note', undefined, { hint: `Keep the compiled Watch prompt within ${WATCH_LIMITS.promptBytes} UTF-8 bytes.` })
          }
        }
      }
      if (!watchInputChanged && changes.title === undefined && changes.note === undefined) {
        return { ok: true, revision: doc.revision, task: taskOut(id) }
      }
      const scheduleId = scheduleIdOfWatch(task.watch)
      if (!scheduleId) throw refusal(CODE.watchScheduleNotFound, 'watch')
      await precheckPreset()
      const viewed = await viewSchedule(scheduleId)
      if (viewed.unavailable) throw refusal(CODE.watchScheduleFailed, 'watch')
      if (viewed.error) throw refusal(CODE.watchScheduleFailed, 'watch', viewed.error)
      const entry = viewed.result
      if (entry?.code === 'schedule_not_found') throw refusal(CODE.watchScheduleNotFound, 'watch')
      if (entry?.id === undefined) throw refusal(CODE.watchScheduleFailed, 'watch')
      const nextWatch = { ...task.watch, ...definition }
      const prompt = compileWatchPrompt({ title, note }, nextWatch)
      const timingChanged = watchInputChanged && !sameTimingInput(task.watch, nextWatch)
      const patch = { title: [...title].slice(0, SCHEDULE_TITLE_MAX).join('') || 'Fishball Watch', prompt }
      if (timingChanged) patch.timing = { kind: 'rrule', rrule: compileCadence(nextWatch, { now: at }) }
      const result = await editSchedule({
        id: scheduleId, action: 'update', patch, expectedUpdatedAt: entry.updatedAt ?? null,
      })
      if (result?.code === 'schedule_conflict') throw refusal(CODE.watchScheduleConflict, 'watch')
      if (result?.code === 'schedule_not_found') throw refusal(CODE.watchScheduleNotFound, 'watch')
      if (result?.id === undefined) throw refusal(CODE.watchScheduleFailed, 'watch')
      cacheSchedule(id, result)
      let committed
      try {
        committed = await store.change((current) => {
          const index = current.tasks.findIndex((item) => item.id === id)
          if (index < 0) throw refusal(CODE.notFound, 'id')
          const live = current.tasks[index]
          if (!isScheduledWatch(live)) throw refusal(CODE.stale, 'id')
          if (args.expectedVersion !== undefined && live.version !== args.expectedVersion) throw refusal(CODE.stale, 'expectedVersion')
          const nextTask = revisedTask(live, {
            ...(changes.title === undefined ? {} : { title: changes.title }),
            ...(changes.note === undefined ? {} : { note: changes.note }),
            ...(watchInputChanged ? { watch: { ...live.watch, ...definition } } : {}),
          }, at)
          return { doc: { ...current, tasks: current.tasks.with(index, nextTask) } }
        })
      } catch (error) {
        // Best-effort Host rollback so the schedule does not run ahead of the committed board definition.
        try {
          const rollback = { title: entry.title, prompt: entry.prompt }
          if (timingChanged) rollback.timing = { kind: 'rrule', rrule: entry.rrule }
          await editSchedule({ id: scheduleId, action: 'update', patch: rollback, expectedUpdatedAt: result.updatedAt ?? null })
        } catch { /* reconcile surfaces any mismatch */ }
        throw error
      }
      try { notifyChanged?.() } catch { /* listeners are contained */ }
      return { ok: true, revision: committed.after.revision, task: taskOut(id) }
    })
  }

  /** Handle task transitions: a dropped scheduled Watch pauses its Host schedule; closed targets stop dependent Watches. */
  async function onTaskChangedRaw(taskId, { action } = {}) {
    let doc = store.read()
    let task = doc.tasks.find((item) => item.id === taskId)
    if (!task) return { ok: true }
    const at = now()
    if (isScheduledWatch(task) && (task.status === STATUS.dropped || action === 'drop')) {
      const scheduleId = scheduleIdOfWatch(task.watch)
      await updateWatchRaw(taskId, (watch) => {
        if (watch.lifecycle?.state === WATCH_LIFECYCLE.states.stopped && watch.lifecycle?.reason === WATCH_LIFECYCLE.reasons.dropped
          && !watch.pending?.notification) return watch
        let next = withPendingPart(watch, 'notification', undefined)
        next = { ...next, lifecycle: { state: WATCH_LIFECYCLE.states.stopped, reason: WATCH_LIFECYCLE.reasons.dropped, changedAt: at } }
        if (scheduleId && !(next.pending?.pause?.reason === WATCH_LIFECYCLE.reasons.dropped)) {
          next = withPendingPart(next, 'pause', { reason: WATCH_LIFECYCLE.reasons.dropped, at })
        }
        return next
      }, at)
      await settlePendingRaw(taskId, at)
      return { ok: true }
    }
    if (isClosed(task) || task.status === STATUS.done || task.status === STATUS.dropped) {
      doc = store.read()
      const dependents = doc.tasks.filter((item) => isScheduledWatch(item) && item.watch.stop?.whenTaskClosed === taskId)
      for (const dependent of dependents) {
        const current = scheduledTaskById(dependent.id)
        if (!current || isStopped(current.watch) || current.watch.pending?.pause?.reason === STOP_REASON.taskClosed) continue
        await requestStopRaw(dependent.id, STOP_REASON.taskClosed, at)
      }
    }
    return { ok: true }
  }

  function onTaskChanged(taskId, options = {}) {
    return serial(async () => {
      try { return await onTaskChangedRaw(taskId, options) } catch (error) { warn(error, 'task-change'); return { ok: false } }
    })
  }

  function onScheduleChanged() {
    return reconcile()
  }

  const coordinator = {
    precheckPreset,
    activateCreated,
    finish,
    inspect,
    reconcile,
    onTaskChanged,
    onScheduleChanged,
    pause,
    resume,
    convert,
    edit: editScheduled,
    sourceOptions,
    scheduleSnapshot,
    taskOut,
    get schedule() { return scheduleService() },
    dispose() {
      disposed = true
      if (typeof unwatchStore === 'function') unwatchStore()
      if (sweepTimer) clearInterval(sweepTimer)
      sweepTimer = undefined
    },
  }

  // Fallback observer: owner/Project deletion closes and drops that bypass a direct service callback
  // still reach the Watch coordinator; transitions only, so coordinator writes never retrigger it.
  unwatchStore = store.onChange?.((after, before) => {
    if (disposed) return
    const previous = new Map(before.tasks.map((task) => [task.id, task]))
    const dropped = after.tasks.find((task) => isScheduledWatch(task) && task.status === STATUS.dropped
      && previous.get(task.id)?.status !== STATUS.dropped
      && !(task.watch.lifecycle?.state === WATCH_LIFECYCLE.states.stopped && task.watch.lifecycle?.reason === WATCH_LIFECYCLE.reasons.dropped))
    const closedTargets = after.tasks.filter((task) => isClosed(task) && previous.get(task.id)?.status !== task.status
      && after.tasks.some((watchTask) => isScheduledWatch(watchTask) && watchTask.watch.stop?.whenTaskClosed === task.id
        && !isStopped(watchTask.watch) && watchTask.watch.pending?.pause?.reason !== STOP_REASON.taskClosed))
    const pendingAfterUnpause = before.paused && !after.paused
      && after.tasks.some((task) => isScheduledWatch(task) && (task.watch.pending?.notification || task.watch.pending?.pause))
    const work = []
    if (dropped) work.push(() => onTaskChangedRaw(dropped.id, { action: 'drop' }))
    for (const closed of closedTargets) work.push(() => onTaskChangedRaw(closed.id, { action: 'close' }))
    if (pendingAfterUnpause) work.push(() => reconcileRaw())
    if (work.length === 0) return
    void serial(async () => { for (const run of work) await run() }).catch((error) => warn(error, 'observer'))
  })
  if ((input.sweepMs ?? DEFAULTS.sweepMs) > 0) {
    sweepTimer = setInterval(() => {
      if (disposed || !current()) return
      void reconcile().catch((error) => warn(error, 'sweep'))
    }, input.sweepMs ?? DEFAULTS.sweepMs)
    sweepTimer.unref?.()
  }
  return coordinator
}
