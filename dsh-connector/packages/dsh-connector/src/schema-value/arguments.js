/**
 * What a refused tool argument set is missing or got wrong, as words for the caller (the user,
 * 2026-11-30: "the refusal must name each missing or invalid field and say what's expected"). The
 * one shared step behind every `invalid-arguments` the connector answers for a schema check: core
 * tools (mcp/tools/dispatch.js), contributed tools (contrib/calls.js) and the host start
 * (wire/domain.js `dshConnectorSessions.start`), so no tool words its own.
 *
 * - `argumentProblems(schema, value)` → one line per violation DSH's validator reports (the same
 *   check as `validateValue`, all violations instead of the first), in its walk order:
 *   `<field>: required <expected>`, `<field>: expected <expected>`, `<field>: not a declared argument`.
 *   `<expected>` is read from the SCHEMA at that path (its type, items, enum or const, and its
 *   description), never from the value, so no argument value is ever echoed; only a field name is,
 *   and an undeclared name is cut to `ARGUMENT_TEXT.maxPathChars`. A required array adds
 *   `pass [] if none`. Paths read `title`, `answers[0].id`, `checkTurn.turnSeq`; the arguments
 *   object itself is `arguments`. "pass [] if none" is added only for the required arrays the caller
 *   names as allowed empty (the schema subset has no minItems: K1 `attachments` may be empty, but
 *   `attachment_put`'s `chunks` may not).
 * - `argumentsMessage(problems)` → the refusal's `message`: at most `ARGUMENT_TEXT.maxProblems`
 *   lines, then how many more, cut to K2's `TOOL_LIMITS.messageChars`; undefined for none.
 * Only DSH's three violation forms matter here (missing, undeclared, any other at a path), the
 * ones `./index.js` PATH_FORMS parses; any other wording still yields `<path>: expected …`.
 */
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools'
import { TOOL_LIMITS } from '../../tools/index.js'
import { PATH_FORMS, ROOT_PATH } from './index.js'

export const ARGUMENT_TEXT = Object.freeze({
  rootName: 'arguments',
  /** A path step: `.key` or `[index]`. */
  step: Object.freeze(/\.([^.[\]]+)|\[(\d+)\]/g),
  required: (path, expected, emptyAllowed) => `${path}: required ${expected}${emptyAllowed ? ', pass [] if none' : ''}`,
  expected: (path, expected) => `${path}: expected ${expected}`,
  notDeclared: (path) => `${path}: not a declared argument`,
  /** A node with no type of its own (DSH's "any"). */
  anyValue: 'any JSON value',
  /** A node the path does not reach (a changed schema): still named, with no expectation. */
  unknownShape: 'a valid value',
  arrayOf: (items) => `array of ${items}`,
  oneOf: (branches) => branches.join(' or '),
  oneOfEnum: (type, values) => `${type}, one of ${JSON.stringify(values)}`,
  constant: (type, value) => `${type} ${JSON.stringify(value)}`,
  described: (expected, description) => `${expected} (${description})`,
  heading: 'Invalid arguments: ',
  separator: '; ',
  more: (count) => `… and ${count} more`,
  maxProblems: 10,
  maxPathChars: 80,
  ellipsis: '…',
})

/** The schema node at a validator path (`$.a.b[2]`), or undefined where the path leaves the schema. */
function nodeAt(schema, path) {
  let node = schema
  for (const [, key, index] of path.slice(ROOT_PATH.length).matchAll(ARGUMENT_TEXT.step)) {
    if (node === undefined) return undefined
    node = key !== undefined ? node.properties?.[key] : index !== undefined ? node.items : undefined
  }
  return node
}

/** Whether the caller named this required array as one `[]` is valid for (the schema cannot say it). */
const emptyAllowed = (path, emptyArrays) => emptyArrays.has(shownPath(path))

/** A node's shape in words: its type (array items, oneOf branches, enum, const), without its description. */
function shapeOf(node) {
  if (node === undefined) return ARGUMENT_TEXT.unknownShape
  if (Array.isArray(node.oneOf)) return ARGUMENT_TEXT.oneOf(node.oneOf.map(shapeOf))
  if (node.type === undefined) return ARGUMENT_TEXT.anyValue
  // The JSON type first, so every expectation names one; the allowed values follow.
  if (Object.hasOwn(node, 'const')) return ARGUMENT_TEXT.constant(node.type, node.const)
  if (Array.isArray(node.enum)) return ARGUMENT_TEXT.oneOfEnum(node.type, node.enum)
  return node.type === 'array' && node.items !== undefined ? ARGUMENT_TEXT.arrayOf(shapeOf(node.items)) : node.type
}

/** A node's expectation: its shape and, when it has one, its description. */
const expectationOf = (node) => (typeof node?.description === 'string' && node.description !== ''
  ? ARGUMENT_TEXT.described(shapeOf(node), node.description) : shapeOf(node))

/** A validator path as the caller reads it: `$.a[0]` → `a[0]`, `$` → `arguments`; cut when long. */
function shownPath(path) {
  const shown = path === ROOT_PATH ? ARGUMENT_TEXT.rootName : path.slice(ROOT_PATH.length + 1)
  const points = [...shown]
  return points.length <= ARGUMENT_TEXT.maxPathChars ? shown : points.slice(0, ARGUMENT_TEXT.maxPathChars).join('') + ARGUMENT_TEXT.ellipsis
}

/** One violation of DSH's validator as the caller's line (module header). */
function problemOf(schema, violation, emptyArrays) {
  const missing = PATH_FORMS.missing.exec(violation)
  if (missing) {
    const node = nodeAt(schema, missing[1])
    return ARGUMENT_TEXT.required(shownPath(missing[1]), expectationOf(node), node?.type === 'array' && emptyAllowed(missing[1], emptyArrays))
  }
  const undeclared = PATH_FORMS.undeclared.exec(violation)
  if (undeclared) return ARGUMENT_TEXT.notDeclared(shownPath(undeclared[1]))
  const path = PATH_FORMS.atPath.exec(violation)?.[1] ?? ROOT_PATH
  return ARGUMENT_TEXT.expected(shownPath(path), expectationOf(nodeAt(schema, path)))
}

const NO_EMPTY_ARRAYS = Object.freeze(new Set())

/**
 * @param {object} schema - a schema accepted by DSH's `assertSupportedJsonSchema`
 * @param {unknown} value - the arguments
 * @param {ReadonlySet<string>} [emptyArrays] - the shown paths of required arrays that may be `[]`
 *   (their line adds "pass [] if none"); none by default, as the schema cannot say it
 * @returns {string[]} one line per violation, none when the value is valid
 */
export function argumentProblems(schema, value, emptyArrays = NO_EMPTY_ARRAYS) {
  // The same validator and root label as `validateValue`, so both agree on every value.
  const problems = validateJsonSchemaValue(schema, value, ROOT_PATH).map((violation) => problemOf(schema, violation, emptyArrays))
  return [...new Set(problems)]
}

/**
 * `text` cut to `maxChars` code points, by default K2's refusal message bound
 * (TOOL_LIMITS.messageChars, the bound a contributed tool's own refusal message is cut to), so no
 * refusal of either kind is longer; a cut one ends in the ellipsis.
 */
export function bounded(text, maxChars = TOOL_LIMITS.messageChars) {
  const points = [...text]
  return points.length <= maxChars ? text
    : points.slice(0, Math.max(0, maxChars - [...ARGUMENT_TEXT.ellipsis].length)).join('') + ARGUMENT_TEXT.ellipsis
}

/** The refusal message for `problems` (module header), bounded, or undefined for none. */
export function argumentsMessage(problems) {
  if (problems.length === 0) return undefined
  const shown = problems.slice(0, ARGUMENT_TEXT.maxProblems)
  const rest = problems.length - shown.length
  return bounded(ARGUMENT_TEXT.heading + [...shown, ...(rest > 0 ? [ARGUMENT_TEXT.more(rest)] : [])].join(ARGUMENT_TEXT.separator))
}

/** A payload rule's line for `field`: `<field>: expected <expectation>` (the schema check's form). */
export const expectedLine = (field, expectation) => ARGUMENT_TEXT.expected(field, expectation)