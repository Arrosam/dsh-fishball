/**
 * The `invalid-arguments` refusal of one tool's arguments, with its message naming each field
 * (./arguments.js), shared by core tools (mcp/tools/dispatch.js), contributed tools
 * (contrib/calls.js) and the host start (wire/domain.js) so all three answer it in the same words.
 *
 * `argumentsRefusal(schema, args, options)` → `{code, message}` when the schema refuses the arguments
 * (every violation named), else the payload rule's refusal (`rule(args)`: `{code, problem?}` from
 * payload-rules.js; its `problem` becomes the message), else undefined. `advice` (optional) is
 * fixed text appended to the message: session_start's folder advice; room is kept for it, so only
 * the problem list is ever cut to the bound. `emptyArrays` (optional): the required arrays that may
 * be `[]` (arguments.js).
 */
import { TOOL_LIMITS } from '../../tools/index.js'
import { argumentProblems, argumentsMessage, bounded } from './arguments.js'

const ADVICE = Object.freeze({ separator: ' ' })

/** The message: the problems, cut to leave room for the advice, then the advice; undefined for neither. */
function messageOf(problems, advice) {
  if (advice === undefined) return problems
  if (problems === undefined) return advice
  const room = TOOL_LIMITS.messageChars - [...ADVICE.separator + advice].length
  return bounded(problems, room) + ADVICE.separator + advice
}

/**
 * @param {object} schema - the tool's input schema
 * @param {unknown} args - the arguments
 * @param {{rule?: (args: object) => ({code: string, problem?: string} | undefined), invalidCode: string, advice?: (args: unknown) => string | undefined, emptyArrays?: ReadonlySet<string>}} options
 * @returns {{code: string, message?: string} | undefined}
 */
export function argumentsRefusal(schema, args, { rule, invalidCode, advice, emptyArrays }) {
  const problems = argumentProblems(schema, args, emptyArrays)
  const refused = problems.length > 0 ? { code: invalidCode, message: argumentsMessage(problems) } : rule?.(args)
  if (refused === undefined) return undefined
  const message = messageOf(refused.message ?? argumentsMessage(refused.problem === undefined ? [] : [refused.problem]), advice?.(args))
  return message === undefined ? { code: refused.code } : { code: refused.code, message }
}
