/**
 * Parser for DSH 0.3.0-rc.2's delivered schedule message: host-rendered text lines inside a
 * `user/message` whose source is `{kind:'schedule'}`. There is no structured metadata property.
 * Format version 1 is the one-shot `[SCHEDULE REMINDER]` framing rendered by dsh-schedule;
 * recurring batch framing for reused sessions is rejected. Do not simply take the last user
 * message: runtime-context is another user-role message in a fresh Watch session.
 */
import { WatchContractError, WATCH_ERROR } from './errors.js'
import { canonicalOccurrenceAt, watchRunIdentity } from './identity.js'

export { WatchContractError }

export const WATCH_SCHEDULE_MESSAGE = Object.freeze({
  format: 'dsh-schedule-reminder-text-lines',
  version: 1,
  sourceKind: 'schedule',
  messageType: 'user/message',
  header: '[SCHEDULE REMINDER]',
  framing: 'This is a scheduled message from the user',
  batchHeader: '[SCHEDULE REMINDER BATCH]',
  lineKeys: Object.freeze({
    scheduleId: 'schedule_id_json',
    occurrenceAt: 'occurrence_at',
    reminderPrompt: 'reminder_prompt_json',
  }),
  lineOrder: Object.freeze(['schedule_id_json', 'occurrence_at', 'reminder_prompt_json']),
})

const FORMAT = Object.freeze({ name: WATCH_SCHEDULE_MESSAGE.format, version: WATCH_SCHEDULE_MESSAGE.version })

const fail = (code, field) => { throw new WatchContractError(code, field) }

function parseFieldLine(line, key, parse, field, errorCode) {
  const prefix = `${key}: `
  if (!line.startsWith(prefix)) fail(WATCH_ERROR.scheduleMessageInvalidFormat, field)
  const raw = line.slice(prefix.length)
  try {
    const value = parse(raw)
    if (typeof value !== 'string' || value.trim() === '') fail(errorCode, field)
    return value
  } catch (error) {
    if (error instanceof WatchContractError) throw error
    fail(errorCode, field)
  }
}

/** Parse the five-line host reminder text. Returns canonical identity plus the stored prompt. */
export function parseScheduleMessageText(text) {
  if (typeof text !== 'string') fail(WATCH_ERROR.scheduleMessageInvalidFormat, 'text')
  const normalized = text.replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  if (lines.at(-1) === '') lines.pop()
  const expected = 2 + WATCH_SCHEDULE_MESSAGE.lineOrder.length
  if (lines.length !== expected || lines[0] !== WATCH_SCHEDULE_MESSAGE.header || lines[1] !== WATCH_SCHEDULE_MESSAGE.framing) {
    fail(WATCH_ERROR.scheduleMessageInvalidFormat, 'text')
  }
  const [scheduleKey, occurrenceKey, promptKey] = WATCH_SCHEDULE_MESSAGE.lineOrder
  const scheduleId = parseFieldLine(lines[2], scheduleKey, JSON.parse, 'schedule_id_json', WATCH_ERROR.scheduleMessageInvalidIdentity)
  const occurrenceLine = lines[3]
  const occurrencePrefix = `${occurrenceKey}: `
  if (!occurrenceLine.startsWith(occurrencePrefix)) fail(WATCH_ERROR.scheduleMessageInvalidFormat, 'occurrence_at')
  const occurrenceAt = canonicalOccurrenceAt(occurrenceLine.slice(occurrencePrefix.length))
  const reminderPrompt = parseFieldLine(lines[4], promptKey, JSON.parse, 'reminder_prompt_json', WATCH_ERROR.scheduleMessageInvalidFormat)
  const identity = watchRunIdentity({ scheduleId, occurrenceAt })
  return Object.freeze({ format: FORMAT, scheduleId, occurrenceAt: identity.occurrenceAt, reminderPrompt, identity })
}

function messageText(content) {
  if (!Array.isArray(content)) fail(WATCH_ERROR.scheduleMessageInvalidFormat, 'content')
  const texts = content.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text)
  if (texts.length === 0) fail(WATCH_ERROR.scheduleMessageInvalidFormat, 'content')
  return texts.join('\n')
}

/** Parse one user/message event whose source is the host schedule source. */
export function parseScheduleMessageEvent(event) {
  if (event === null || typeof event !== 'object' || event.type !== WATCH_SCHEDULE_MESSAGE.messageType
    || event.data?.source?.kind !== WATCH_SCHEDULE_MESSAGE.sourceKind) {
    fail(WATCH_ERROR.scheduleMessageInvalidSource, 'event')
  }
  const messageId = event.data?.id
  if (typeof messageId !== 'string' || messageId.trim() === '') fail(WATCH_ERROR.scheduleMessageInvalidIdentity, 'messageId')
  return Object.freeze({ ...parseScheduleMessageText(messageText(event.data?.content)), messageId })
}

/** In a fresh Watch session there is exactly one schedule-sourced user message. */
export function readScheduleMessage(events) {
  if (!Array.isArray(events)) fail(WATCH_ERROR.scheduleMessageMissing, 'events')
  const matches = events.filter((event) => event?.type === WATCH_SCHEDULE_MESSAGE.messageType
    && event?.data?.source?.kind === WATCH_SCHEDULE_MESSAGE.sourceKind)
  if (matches.length === 0) fail(WATCH_ERROR.scheduleMessageMissing, 'events')
  if (matches.length > 1) fail(WATCH_ERROR.scheduleMessageAmbiguous, 'events')
  return parseScheduleMessageEvent(matches[0])
}
