/**
 * Domain validation for Watch v2 input and watch_finish results. Pure checks run at the tool /
 * coordinator boundary before any board or Host write; normalized records are the only shape stored.
 */
import {
  WATCH_CADENCES, WATCH_LIMITS, WATCH_PROFILE_SOURCES,
  WATCH_SOURCE_REF_PATTERN, WATCH_SCHEMA_VERSION,
} from './constants.js'
import { normalizeFinishResult } from './finish-validation.js'
import { sourceHealth as manifestSourceHealth } from './sources/index.js'
import { CODE } from '../constants/transitions.js'
import { isClosed, isWatching } from '../constants/statuses.js'
import { codePoints, extraKey, isRecord, nonblank, refusal } from '../input.js'
import { compileCadence, hasFutureOccurrence } from './cadence.js'
import { compileWatchPrompt } from './prompt.js'
import { isCalendarDate, isValidTimeZone, localDate } from './time.js'

const F = Object.freeze({ prefix: 'watch', schedule: 'schedule', stop: 'stop', lookIn: 'lookIn' })
const SOURCE_REF = new RegExp(WATCH_SOURCE_REF_PATTERN)
const TASK_ID = /^t_[A-Za-z0-9-]+$/
const invalidWatch = (field, hint, code = CODE.invalidInput, details) => refusal(code, field, undefined, {
  ...(hint === undefined ? {} : { hint }), ...(details === undefined ? {} : details),
})
const checkRecord = (value, field, allowed, required = allowed, hint) => {
  if (!isRecord(value)) throw invalidWatch(field, hint)
  const extra = extraKey(value, allowed)
  if (extra !== undefined) throw invalidWatch(`${field}.${extra}`, hint)
  for (const key of required) if (!Object.hasOwn(value, key)) throw invalidWatch(`${field}.${key}`, hint)
}
const boundedText = (value, field, max, hint) => {
  if (typeof value !== 'string') throw invalidWatch(field, hint)
  const text = value.trim()
  if (text === '' || codePoints(text) > max) throw invalidWatch(field, hint)
  return text
}

/** Source health from an optional resolver, else slice B's manifest/profile resolver. */
export function sourceHealthOf(source, options = {}) {
  if (typeof options.sourceHealth === 'function') {
    const resolved = options.sourceHealth(source)
    if (typeof resolved === 'string') return resolved
    if (isRecord(resolved) && typeof resolved.health === 'string') return resolved.health
  }
  if (typeof source !== 'string' || !SOURCE_REF.test(source)) return 'unclassified'
  const profile = options.profile ?? {
    // No static snapshot default: callers must supply live connected servers; absent evidence is fail-closed.
    connectedMcpServerKeys: options.connectedMcpServerKeys ?? [],
    absentSourceKinds: options.absentSourceKinds ?? WATCH_PROFILE_SOURCES.absentSourceKinds,
  }
  return manifestSourceHealth(source, {
    profile,
    ...(options.manifests === undefined ? {} : { manifests: options.manifests }),
    ...(options.toolNames === undefined ? {} : { toolNames: options.toolNames }),
    ...(options.tools === undefined ? {} : { tools: options.tools }),
    ...(options.toolDefinitions === undefined ? {} : { toolDefinitions: options.toolDefinitions }),
  })
}

const KIND_LABEL = Object.freeze({ gmail: 'Gmail', slack: 'Slack', calendar: 'Calendar' })
export function sourceLabelOf(source) {
  const index = source.indexOf(':')
  if (index < 0) return source
  const kind = source.slice(0, index)
  const ref = source.slice(index + 1)
  return `${KIND_LABEL[kind] ?? kind} (${ref})`
}

/** Validate one selected source ref and return its health; throws a typed refusal when unusable. */
export function checkSource(source, field, options = {}) {
  if (typeof source !== 'string' || !SOURCE_REF.test(source)) throw invalidWatch(field, 'Use a stable source reference such as gmail:personal.')
  const health = sourceHealthOf(source, options)
  if (health !== 'available') {
    throw invalidWatch(field, 'Select a connected read-only source whose tools are available in this profile.', CODE.watchSourceUnavailable, { source, health })
  }
  return source
}

function normalizeSchedule(schedule, field) {
  checkRecord(schedule, field, ['frequency', 'window', 'timeZone'], ['frequency', 'window', 'timeZone'],
    'Give schedule {frequency:{everyMinutes}, window:{start,end}, timeZone}.')
  const frequencyField = `${field}.frequency`
  checkRecord(schedule.frequency, frequencyField, ['everyMinutes'], ['everyMinutes'],
    `frequency.everyMinutes must be one of ${WATCH_CADENCES.join(', ')}.`)
  const everyMinutes = schedule.frequency.everyMinutes
  if (!Number.isSafeInteger(everyMinutes) || !WATCH_CADENCES.includes(everyMinutes)) {
    throw invalidWatch(`${frequencyField}.everyMinutes`, `Choose one of ${WATCH_CADENCES.join(', ')} minutes.`)
  }
  const windowField = `${field}.window`
  checkRecord(schedule.window, windowField, ['start', 'end'], ['start', 'end'], 'Give window {start:"HH:00", end:"HH:00"} with start < end.')
  if (typeof schedule.window.start !== 'string' || !/^(?:[01][0-9]|2[0-3]):00$/.test(schedule.window.start)) throw invalidWatch(`${windowField}.start`, 'Use a whole local hour HH:00.')
  if (typeof schedule.window.end !== 'string' || !/^(?:[01][0-9]|2[0-3]):00$/.test(schedule.window.end)) throw invalidWatch(`${windowField}.end`, 'Use a whole local hour HH:00.')
  if (!(schedule.window.start < schedule.window.end)) throw invalidWatch(windowField, 'The local window must start before it ends (end is exclusive).')
  const zoneField = `${field}.timeZone`
  if (typeof schedule.timeZone !== 'string' || !isValidTimeZone(schedule.timeZone)) throw invalidWatch(zoneField, 'Use an explicit IANA time zone such as Pacific/Auckland.')
  const timeZone = schedule.timeZone
  const normalized = { frequency: { everyMinutes }, window: { start: schedule.window.start, end: schedule.window.end }, timeZone }
  try { compileCadence(normalized) } catch {
    throw invalidWatch(frequencyField, 'The cadence must fit a whole number of steps in the local window starting at window.start.')
  }
  return normalized
}

function normalizeStop(stop, { field, task, doc, nowMs, mode }) {
  if (!isRecord(stop)) throw invalidWatch(field, 'Give at least one stop condition.')
  const extra = extraKey(stop, ['whenReplyReceived', 'whenTaskClosed', 'notAfter'])
  if (extra !== undefined) throw invalidWatch(`${field}.${extra}`)
  const keys = Object.keys(stop).filter((key) => stop[key] !== undefined)
  if (keys.length === 0) throw invalidWatch(field, 'Give at least one of whenReplyReceived, whenTaskClosed or notAfter.')
  const normalized = {}
  if (Object.hasOwn(stop, 'whenReplyReceived') && stop.whenReplyReceived !== undefined) {
    if (stop.whenReplyReceived !== true) throw invalidWatch(`${field}.whenReplyReceived`, 'whenReplyReceived may only be true (omit it to turn it off).')
    normalized.whenReplyReceived = true
  }
  if (Object.hasOwn(stop, 'whenTaskClosed') && stop.whenTaskClosed !== undefined) {
    const targetId = stop.whenTaskClosed
    if (typeof targetId !== 'string' || !TASK_ID.test(targetId)) throw invalidWatch(`${field}.whenTaskClosed`, 'Name another work task id (t_…).')
    if (task?.id !== undefined && targetId === task.id) throw invalidWatch(`${field}.whenTaskClosed`, 'A Watch cannot stop on its own task closing.')
    const target = doc?.tasks?.find((item) => item.id === targetId)
    if (target === undefined) throw invalidWatch(`${field}.whenTaskClosed`, 'Name an existing work task.')
    if (isWatching(target)) throw invalidWatch(`${field}.whenTaskClosed`, 'Name a work task, not a watching task.')
    if (isClosed(target)) {
      const conversionOnlyClosedStop = mode === 'convert' && keys.length === 1 && keys[0] === 'whenTaskClosed'
      if (!conversionOnlyClosedStop) throw invalidWatch(`${field}.whenTaskClosed`, 'The named task is already closed; choose an open work task.')
    }
    normalized.whenTaskClosed = targetId
  }
  if (Object.hasOwn(stop, 'notAfter') && stop.notAfter !== undefined) {
    const dateField = `${field}.notAfter`
    checkRecord(stop.notAfter, dateField, ['date'], ['date'], 'Give notAfter {date:"YYYY-MM-DD"} in the Watch time zone.')
    if (!isCalendarDate(stop.notAfter.date)) throw invalidWatch(`${dateField}.date`, 'Use a real calendar date YYYY-MM-DD.')
    normalized.notAfter = { date: stop.notAfter.date }
  }
  return normalized
}

/**
 * Validate and normalize a Watch v2 input object. Does not touch the board or Host.
 * @returns {object} normalized definition {schema:2, schedule, waitFor, lookIn, replyCriteria, stop}
 */
export function validateWatchInput(input, context = {}) {
  const prefix = context.fieldPrefix ?? F.prefix
  checkRecord(input, prefix,
    ['schema', 'schedule', 'waitFor', 'lookIn', 'replyCriteria', 'stop'],
    ['schema', 'schedule', 'waitFor', 'lookIn', 'replyCriteria', 'stop'],
    'A scheduled Watch needs schema:2 plus schedule, waitFor, lookIn, replyCriteria and stop (a legacy arm cannot be combined with v2 fields).')
  if (input.schema !== WATCH_SCHEMA_VERSION) throw invalidWatch(`${prefix}.schema`, `Only schema ${WATCH_SCHEMA_VERSION} scheduled Watches are accepted; convert a legacy Watch explicitly.`)
  const schedule = normalizeSchedule(input.schedule, `${prefix}.schedule`)
  const waitFor = boundedText(input.waitFor, `${prefix}.waitFor`, WATCH_LIMITS.instructionChars, 'Describe who and what event to wait for.')
  const replyCriteria = boundedText(input.replyCriteria, `${prefix}.replyCriteria`, WATCH_LIMITS.instructionChars, 'Describe what counts as a reply.')
  const lookField = `${prefix}.lookIn`
  checkRecord(input.lookIn, lookField, ['sources', 'guidance'], ['sources'], 'Give lookIn {sources:[...], guidance?}.')
  if (!Array.isArray(input.lookIn.sources) || input.lookIn.sources.length === 0) throw invalidWatch(`${lookField}.sources`, 'Select at least one connected read-only source.')
  const seen = new Set()
  const sources = input.lookIn.sources.map((source, index) => {
    const field = `${lookField}.sources[${index}]`
    if (typeof source !== 'string' || !SOURCE_REF.test(source)) throw invalidWatch(field, 'Use a stable source reference such as gmail:personal.')
    if (seen.has(source)) throw invalidWatch(field, 'Each source may be selected once.')
    seen.add(source)
    return checkSource(source, field, context)
  })
  const guidance = input.lookIn.guidance === undefined ? undefined
    : boundedText(input.lookIn.guidance, `${lookField}.guidance`, WATCH_LIMITS.instructionChars, 'Keep search guidance nonblank and under the limit.')
  const nowMs = Number.isFinite(context.now) ? context.now : Date.now()
  const stop = normalizeStop(input.stop, {
    field: `${prefix}.stop`, task: context.task, doc: context.doc, nowMs, mode: context.mode ?? 'create',
    timeZone: schedule.timeZone,
  })
  if (stop.notAfter !== undefined) {
    const today = localDate(nowMs, schedule.timeZone)
    if (stop.notAfter.date < today) throw invalidWatch(`${prefix}.stop.notAfter.date`, `Choose today or a future date in ${schedule.timeZone}.`)
  }
  // DSH schedule.create requires a strictly future occurrence; precheck before any board/Host write.
  if (!hasFutureOccurrence(schedule, { now: nowMs, notAfter: stop.notAfter?.date })) {
    throw invalidWatch(`${prefix}.schedule`, 'No future check time remains in this cadence/window before notAfter; widen the window or choose a later date.')
  }
  const definition = {
    schema: WATCH_SCHEMA_VERSION, schedule, waitFor,
    lookIn: { sources, ...(guidance === undefined ? {} : { guidance }) },
    replyCriteria, stop,
  }
  const watchId = context.watchId ?? context.task?.watch?.id ?? 'w_preview'
  const title = typeof context.task?.title === 'string' ? context.task.title : ''
  const note = typeof context.task?.note === 'string' ? context.task.note : ''
  const prompt = compileWatchPrompt({ title, note }, { ...definition, id: watchId })
  if (Buffer.byteLength(prompt, 'utf8') > WATCH_LIMITS.promptBytes) {
    const withoutNote = compileWatchPrompt({ title, note: '' }, { ...definition, id: watchId })
    const noteCaused = note !== '' && Buffer.byteLength(withoutNote, 'utf8') <= WATCH_LIMITS.promptBytes
    throw refusal(CODE.limitReached, noteCaused ? (context.noteField ?? 'note') : prefix, undefined, {
      hint: `The compiled Watch prompt must be at most ${WATCH_LIMITS.promptBytes} UTF-8 bytes; shorten the note or instructions.`,
    })
  }
  return definition
}

/** Validate a watch_finish result through the one shared contract validator. */
export function validateFinishResult(rawResult, options = {}) {
  return normalizeFinishResult(rawResult, options)
}
export const validateWatch = validateWatchInput
export const normalizeWatchInput = validateWatchInput
export const validateWatchFinishResult = validateFinishResult
