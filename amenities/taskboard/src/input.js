/**
 * The board's input boundary, shared by every writer (tasks, memos, Projects, procedures, reviews,
 * blocks, watches, the owner's routes): refusals as thrown values, record and key checks, bounded
 * text, and the dispatch of an `action` request to its feature-owned key list. It imports no board
 * rule, so the feature modules that use it never import one another for validation.
 */
import { CODE } from './constants/transitions.js'

/** A refusal; `details` are extra answer fields (a near match, the status or session a decision met). */
export const refusal = (code, field, cause, details) => Object.assign(new Error(code, { cause }), {
  code, ...(field === undefined ? {} : { field }), ...(details === undefined ? {} : { details }),
})
export const invalid = (field) => { throw refusal(CODE.invalidInput, field) }
/** A transition refusal (rules.js) as a thrown error that keeps its whole value. */
export const transitionError = (value) => Object.assign(new Error(value.code), { code: value.code, transition: value })

/** A refusal value as the tools and routes answer it; anything uncoded is a storage failure. */
export function refusalValue(error) {
  if (error?.transition) return error.transition
  if (!Object.values(CODE).includes(error?.code)) return { ok: false, code: CODE.unavailable }
  return { ok: false, code: error.code, ...(error.field === undefined ? {} : { field: error.field }), ...error.details }
}

export const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
export const extraKey = (record, keys) => Object.keys(record).find((key) => !keys.includes(key))

/** A record with only `keys`; a stray key is refused by name (under `field` when given) before any value is read. */
export function checkFields(record, keys, field) {
  if (!isRecord(record)) invalid(field)
  const extra = extraKey(record, keys)
  if (extra !== undefined) invalid(field ? field + '.' + extra : extra)
}

/**
 * A request `{action, ...}` checked against its action's keys (`keysByAction`: the feature's own
 * action → keys map); an unknown action names `action`.
 */
export function actionArgs(args, keysByAction) {
  if (!isRecord(args) || !Object.hasOwn(keysByAction, args.action)) invalid('action')
  checkFields(args, keysByAction[args.action])
  return args
}

// Bounds count Unicode code points, not UTF-16 units.
export const codePoints = (text) => [...text].length

/** Trimmed text whose code-point length lies in `bounds` ({min, max}), else invalid at `field`. */
export function taskText(value, bounds, field) {
  if (typeof value !== 'string') invalid(field)
  const trimmed = value.trim()
  const length = codePoints(trimmed)
  if (length < bounds.min || length > bounds.max) invalid(field)
  return trimmed
}
