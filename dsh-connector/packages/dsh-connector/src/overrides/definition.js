/**
 * The one validation of an override definition (docs/design/connector-tool-override "Definition").
 * Pure: no identity, no table. Unknown members are dropped, as K2's defineTool drops them.
 */
import { TOOLS } from '../../mcp-schema/index.js'
import { ToolContributionError } from '../../tools/index.js'
import { TOOL_STAGES } from '../mcp/tools/constants.js'
import { FAILURE_POLICY, HOOK, OVERRIDE_MODE, OVERRIDE_REFUSAL } from './constants.js'

const CORE_TOOLS = new Set(TOOLS.map((definition) => definition.name))
const POLICIES = Object.values(FAILURE_POLICY)
const NO_STAGES = Object.freeze([])

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const optionalFunction = (value) => value === undefined || typeof value === 'function'
const invalid = () => new ToolContributionError(OVERRIDE_REFUSAL.invalid)

/** The definition's `stages`, checked against what its tool offers; undefined when it has none. */
function stagesOf(tool, stages) {
  if (stages === undefined) return undefined
  if (!isRecord(stages)) throw invalid()
  const offered = TOOL_STAGES[tool] ?? NO_STAGES
  const names = Object.keys(stages)
  if (names.some((name) => !offered.includes(name) || typeof stages[name] !== 'function')) throw invalid()
  return names.length === 0 ? undefined : Object.freeze({ ...stages })
}

/**
 * @returns a frozen `{tool, mode, before?, after?, replace?, stages?, failure}`
 * @throws ToolContributionError `override-invalid`: not an object, not a K1 core tool, a hook that
 *   is not a function, `replace` beside `before`/`after`, a stage the tool does not offer, an
 *   unknown failure policy, or no hook at all
 */
export function defineOverride(definition) {
  if (!isRecord(definition)) throw invalid()
  const { tool, before, after, replace, failure = FAILURE_POLICY.open } = definition
  if (!CORE_TOOLS.has(tool) || !POLICIES.includes(failure)) throw invalid()
  if (![before, after, replace].every(optionalFunction)) throw invalid()
  // A replacement already owns the arguments and the answer it hands to and takes from `next`.
  if (replace !== undefined && (before !== undefined || after !== undefined)) throw invalid()
  const stages = stagesOf(tool, definition[HOOK.stages])
  if (before === undefined && after === undefined && replace === undefined && stages === undefined) throw invalid()
  return Object.freeze({
    tool, failure, stages, before, after, replace,
    mode: replace === undefined ? OVERRIDE_MODE.wrap : OVERRIDE_MODE.replace,
  })
}
