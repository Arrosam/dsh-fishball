/**
 * The board's input boundary, shared by every writer: refusals as thrown values, key checks, bounded
 * text, explicit instants and versioned records. It imports no board rule.
 */
import { CODE } from './constants/transitions.js'

/** A refusal; `details` are extra answer fields (a near match, the status or session a decision met). */
export const refusal = (code, field, cause, details) => Object.assign(new Error(code, { cause }), {
  code, ...(field === undefined ? {} : { field }), ...(details === undefined ? {} : { details }),
})
export const invalid = (field) => { throw refusal(CODE.invalidInput, field) }
export const transitionError = (value) => Object.assign(new Error(value.code), { code: value.code, transition: value })
export function refusalValue(error) {
  if (error?.transition) return error.transition
  if (!Object.values(CODE).includes(error?.code)) return { ok: false, code: CODE.unavailable }
  return { ok: false, code: error.code, ...(error.field === undefined ? {} : { field: error.field }), ...error.details }
}

export const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
export const nonblank = (value) => typeof value === 'string' && value.trim() !== ''
export const extraKey = (record, keys) => Object.keys(record).find((key) => !keys.includes(key))

/** A record with only `keys`; a stray key is refused by name (under `field` when given) before any value is read. */
export function checkFields(record, keys, field) {
  if (!isRecord(record)) invalid(field)
  const extra = extraKey(record, keys)
  if (extra !== undefined) invalid(field ? field + '.' + extra : extra)
}

/** A request `{action, ...}` checked against its feature's action → keys map; an unknown action names `action`. */
export function actionArgs(args, keysByAction) {
  if (!isRecord(args) || !Object.hasOwn(keysByAction, args.action)) invalid('action')
  checkFields(args, keysByAction[args.action])
  return args
}

// Bounds count Unicode code points, not UTF-16 units.
export const codePoints = (text) => [...text].length
export function trimmedText(value, field) {
  if (typeof value !== 'string') invalid(field)
  return value.trim()
}
export function taskText(value, bounds, field) {
  const trimmed = trimmedText(value, field)
  const length = codePoints(trimmed)
  // A bound may omit `max`: card answers have no per-field cap, only overall transport/storage bounds.
  if (length < bounds.min || (bounds.max !== undefined && length > bounds.max)) invalid(field)
  return trimmed
}

/** A stale `expected` (when given) refuses at `expectedVersion`: one version check for every versioned record. */
export const checkVersion = (record, expected) => {
  if (expected !== undefined && expected !== record.version) throw refusal(CODE.stale, 'expectedVersion')
}

export function revisedTask(record, changes, at) {
  if (Object.entries(changes).every(([name, value]) => record[name] === value)) return record
  return { ...record, ...changes, version: record.version + 1, updatedAt: at }
}

/** The owner's IANA zone is a display preference, not a wake gate. */
export function isTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || timeZone === '') return false
  try { new Intl.DateTimeFormat(undefined, { timeZone }); return true } catch { return false }
}

const EXPLICIT_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/
export function explicitInstant(value) {
  if (typeof value === 'string') {
    if (!EXPLICIT_ISO.test(value)) return NaN
    // Date.parse normalizes some nonexistent dates; reject those and ISO's special end-of-day hour.
    const [year, month, day] = value.slice(0, 10).split('-').map(Number)
    const normalized = new Date(0)
    normalized.setUTCFullYear(year, month - 1, day)
    if (normalized.getUTCMonth() !== month - 1 || normalized.getUTCDate() !== day || Number(value.slice(11, 13)) > 23) return NaN
    value = Date.parse(value)
  }
  return Number.isSafeInteger(value) && Number.isFinite(new Date(value).getTime()) ? value : NaN
}
