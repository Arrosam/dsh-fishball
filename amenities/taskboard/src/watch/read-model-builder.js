/**
 * Builds the UI read model (summary/detail per src/watch/read-model.js) from the stored board task
 * and the latest Host schedule snapshot. Legacy arms are never exposed raw: legacy watches read
 * model:'legacy' with their old hook summary only.
 */
import {
  WATCH_CHECK_OUTCOME, WATCH_READ_MODEL, WATCH_RECENT_CHECKS_LIMIT, WATCH_STATUS_CHIP,
} from './read-model.js'
import { WATCH_SCHEMA_VERSION } from './constants.js'
import { WATCH_STATE } from '../constants/statuses.js'
import { cadenceLabel } from './cadence.js'
import { stopRulesView } from './stop.js'
import { sourceHealthOf, sourceLabelOf } from './validation.js'
import { isScheduledWatch } from './classification.js'
import { pendingNotifications } from './dedupe.js'

export const READ_MODEL_LABELS = Object.freeze({
  legacy: 'Legacy watch',
  stopReply: 'A reply is received',
})

const isScheduled = isScheduledWatch

function outcomeOf(run) {
  const value = run?.outcome
  if (value === undefined || value === null) return WATCH_CHECK_OUTCOME.error
  return Object.values(WATCH_CHECK_OUTCOME).includes(value) ? value : WATCH_CHECK_OUTCOME.error
}

function replyView(reply) {
  if (!reply || typeof reply !== 'object') return null
  return {
    source: reply.source ?? '', conversation: reply.conversation ?? '', sender: reply.sender ?? '',
    receivedAt: reply.receivedAt ?? '', excerpt: reply.excerpt ?? '', evidence: reply.evidence ?? '',
  }
}

function checkAt(run) {
  return run?.completedAt ?? run?.deliveredAt ?? run?.occurrenceAt ?? null
}

function lastCheckOf(run) {
  if (!run || typeof run !== 'object') return null
  return {
    at: checkAt(run), outcome: outcomeOf(run), state: run.state ?? 'error', reason: run.reason ?? null,
  }
}

/** Safe pending-intent summary for card/panel: ids, timestamps and sanitized reasons only, never provider text. */
function pendingOf(watch) {
  const notifications = pendingNotifications(watch).map((item) => ({
    reportId: typeof item?.reportId === 'string' ? item.reportId : '',
    at: Number.isFinite(item?.at) ? item.at : null,
  }))
  const pause = watch?.pending?.pause
  return {
    notifications,
    pause: pause && typeof pause === 'object'
      ? { reason: typeof pause.reason === 'string' ? pause.reason : '', at: Number.isFinite(pause.at) ? pause.at : null }
      : null,
    deliveryHeld: notifications.length > 0,
  }
}

function occurrenceIso(run) {
  if (typeof run?.occurrenceAt === 'string') return run.occurrenceAt
  if (Number.isFinite(run?.occurrenceAt)) return new Date(run.occurrenceAt).toISOString()
  return ''
}

function recentChecksOf(watch) {
  const runs = Array.isArray(watch?.runs) ? watch.runs.slice(0, WATCH_RECENT_CHECKS_LIMIT) : []
  return runs.map((run) => ({
    runId: run.runId ?? '', occurrenceAt: occurrenceIso(run), checkedAt: checkAt(run), state: run.state ?? 'error',
    outcome: outcomeOf(run), reason: run.reason ?? null, reply: replyView(run.reply),
  }))
}

function nextCheckAtOf(watch, schedule) {
  if (watch?.lifecycle?.state !== 'active') return null
  if (schedule === undefined || schedule === null) {
    const fallback = watch?.hostSchedule?.nextCheckAt
    return Number.isFinite(fallback) ? fallback : null
  }
  if (schedule.code === 'schedule_not_found') return null
  if (schedule.status !== undefined && schedule.status !== 'active') return null
  const at = typeof schedule.scheduledAt === 'string' ? Date.parse(schedule.scheduledAt) : schedule.scheduledAt
  return Number.isFinite(at) ? at : null
}

const kindOf = (source) => (typeof source === 'string' && source.includes(':') ? source.slice(0, source.indexOf(':')) : '')

function sourcesOf(watch, options) {
  const selected = Array.isArray(watch?.lookIn?.sources) ? watch.lookIn.sources : []
  const list = selected.map((id) => ({
    id, kind: kindOf(id), label: sourceLabelOf(id), health: sourceHealthOf(id, options), selected: true,
  }))
  const extra = Array.isArray(options.extraSources) ? options.extraSources : []
  for (const id of extra) {
    if (list.some((item) => item.id === id) || typeof id !== 'string' || !id.includes(':')) continue
    list.push({ id, kind: kindOf(id), label: sourceLabelOf(id), health: sourceHealthOf(id, options), selected: false })
  }
  return list
}

function scheduledSummary(watch, options) {
  const state = watch?.lifecycle?.state
  const chip = Object.values(WATCH_STATUS_CHIP).includes(state) ? state : WATCH_STATUS_CHIP.error
  const schedule = watch?.schedule ?? {}
  const everyMinutes = schedule.frequency?.everyMinutes
  return {
    model: WATCH_READ_MODEL.models.scheduled,
    watchId: watch?.id ?? null,
    statusChip: chip,
    statusReason: watch?.lifecycle?.reason ?? null,
    cadence: {
      label: cadenceLabel(everyMinutes),
      everyMinutes,
      window: { start: schedule.window?.start ?? '', end: schedule.window?.end ?? '' },
      timeZone: schedule.timeZone ?? '',
      nextCheckAt: nextCheckAtOf(watch, options.schedule ?? options.scheduleInfo ?? options.hostSchedule),
    },
    lastCheck: lastCheckOf(watch?.lastRun),
    pending: pendingOf(watch),
  }
}

const legacyArmOf = (task) => (task?.watch && typeof task.watch === 'object' && task.watch.schema !== WATCH_SCHEMA_VERSION ? task.watch : undefined)

function legacyView(task) {
  const arm = legacyArmOf(task)
  return {
    hookTitle: typeof arm?.title === 'string' ? arm.title : '',
    hookKind: typeof arm?.kind === 'string' ? arm.kind : null,
    state: Object.hasOwn(WATCH_STATE, arm?.state ?? '') ? arm.state : 'none',
    dueAt: Number.isFinite(arm?.dueAt) ? arm.dueAt : null,
    firedAt: Number.isFinite(arm?.firedAt) ? arm.firedAt : null,
  }
}

function legacySummary(task) {
  const legacy = legacyView(task)
  const arm = legacyArmOf(task)
  // Legacy engine consumers/tests still read the old arm fields from TaskView; keep them beside the
  // read-model summary for stored schema-less arms only (new scheduled Watches never expose them).
  const armFields = arm === undefined ? {} : {
    id: arm.id, ...(arm.hookId === undefined ? {} : { hookId: arm.hookId }), title: arm.title, kind: arm.kind, state: arm.state,
    ...(arm.dueAt === undefined ? {} : { dueAt: arm.dueAt }), ...(arm.firedAt === undefined ? {} : { firedAt: arm.firedAt }),
    ...(arm.armedAt === undefined ? {} : { armedAt: arm.armedAt }), ...(arm.taskId === undefined ? {} : { taskId: arm.taskId }),
    ...(arm.evidence === undefined ? {} : { evidence: arm.evidence }), ...(arm.retiredAt === undefined ? {} : { retiredAt: arm.retiredAt }),
  }
  return {
    ...armFields,
    model: WATCH_READ_MODEL.models.legacy,
    watchId: task?.watch?.id ?? null,
    statusChip: arm?.state === WATCH_STATE.retired ? WATCH_STATUS_CHIP.retired : WATCH_STATUS_CHIP.legacy,
    statusReason: null,
    cadence: null,
    lastCheck: null,
    pending: null,
  }
}

/** Summary read model for one task; null for a non-watching task. */
export function buildWatchSummaryView(task, options = {}) {
  if (task?.kind !== 'watching') return null
  if (isScheduled(task)) return scheduledSummary(task.watch, options)
  return legacySummary(task)
}

/** Detail read model for one task; null for a non-watching task. */
export function buildWatchDetailView(task, options = {}) {
  if (task?.kind !== 'watching') return null
  const summary = buildWatchSummaryView(task, options)
  if (!isScheduled(task)) {
    return {
      ...summary,
      instructions: { waitFor: '', lookIn: { sources: [], guidance: '' }, replyCriteria: '', note: task?.note ?? '' },
      stopRules: [], sources: [], recentChecks: [], legacy: legacyView(task),
    }
  }
  const watch = task.watch
  const rules = stopRulesView(watch, { now: options.now, doc: options.doc, taskById: options.taskById })
  return {
    ...summary,
    instructions: {
      waitFor: watch.waitFor ?? '',
      lookIn: { sources: [...(watch.lookIn?.sources ?? [])], guidance: watch.lookIn?.guidance ?? '' },
      replyCriteria: watch.replyCriteria ?? '',
      note: task?.note ?? '',
    },
    stopRules: rules.map(({ kind, detail, met }) => ({ kind, detail, met })),
    sources: sourcesOf(watch, options),
    recentChecks: recentChecksOf(watch),
    legacy: null,
  }
}

export const buildWatchReadModel = buildWatchDetailView