/**
 * Exact-name Watch preset root and prompt isolation. The preset revision shares one static
 * allowlist across its Watch Sessions: preset-scoped watch_finish plus the union of vetted
 * read-only MCP tools from source manifests. Everything else registered in a visible scope is
 * hidden at both declaration (getAll) and dispatch (get); absent/invalid manifests fail closed to
 * watch_finish only. Each manifest tool also pins its inspected input-schema digest and required
 * source-binding arguments; a runtime definition whose schema drifted is hidden at the root too.
 *
 * DSH registers MCP server instructions as global `mcp:<server>` system-prompt sections and the
 * deployment may register other global prompt content. A preset-scoped system-prompt/assemble
 * waterfall (DSH's scope-filtered supported mechanism) removes every system-prompt section for
 * Watch Sessions: the compiled Watch prompt is the schedule user message, so no MCP/global section
 * may leak into a fresh Watch run. Standard runtime-context user messages remain (design §3.5).
 */
import { NativeToolRegistry } from '@deepseek-ai/dsh-tool-registry-native'
import { WATCH_PLUGIN, WATCH_TOOL } from './constants.js'
import { inputSchemaDigest, readOnlyArgumentViolation, vettedReadOnlyToolEntries } from './sources/index.js'

export const name = WATCH_PLUGIN.toolRoot
export const inject = ['tools']

/** The Watch preset owns no system-prompt sections; all global/MCP sections are unvetted here. */
export const WATCH_PROMPT_ALLOWED_SECTIONS = Object.freeze([])

const TEXT = Object.freeze({
  guardDenied: (toolName, argument) => `watch tool ${toolName} is read-only; argument ${argument} is pinned to its vetted value`,
  schemaDrift: 'watch tool input schema does not match the pinned source manifest',
})

function buildEntries(manifests) {
  const entries = new Map()
  for (const tool of vettedReadOnlyToolEntries(manifests)) entries.set(tool.publicName, tool)
  entries.set(WATCH_TOOL.finish, null)
  return entries
}

function schemaMatches(entry, definition) {
  if (!entry || entry.schemaDigest === undefined) return true
  const parameters = definition?.parameters
  if (parameters === null || typeof parameters !== 'object' || Array.isArray(parameters)) return false
  try { return inputSchemaDigest(parameters) === entry.schemaDigest } catch { return false }
}

/** NativeToolRegistry root filtering exact public names, pinned schemas and read-like argument guards. */
export class WatchToolRootRegistry extends NativeToolRegistry {
  #entries
  #guarded = new WeakMap()

  constructor(manifests) {
    super('fishball-watch-tool-root')
    this.#entries = buildEntries(manifests)
  }

  #allowedDefinition(toolName, scope) {
    const entry = this.#entries.get(toolName)
    if (entry === undefined) return undefined
    if (entry === null) return { entry: null, definition: super.get(toolName, scope) }
    const definition = super.get(toolName, scope)
    if (definition === undefined || !schemaMatches(entry, definition)) return undefined
    return { entry, definition }
  }

  #definition(entry, original) {
    if (entry === null || entry === undefined) return original
    if (entry.guardedArguments === undefined && entry.requiredArguments === undefined) return original
    const cached = this.#guarded.get(original)
    if (cached?.entry === entry) return cached.definition
    const guarded = {
      ...original,
      async execute(args, exec) {
        const violation = readOnlyArgumentViolation(entry, args)
        if (violation !== undefined) throw new Error(TEXT.guardDenied(original.name, violation))
        return original.execute.call(original, args, exec)
      },
    }
    this.#guarded.set(original, { entry, definition: guarded })
    return guarded
  }

  getAll(scope) {
    const result = []
    for (const tool of super.getAll(scope)) {
      const entry = this.#entries.get(tool.name)
      if (entry === undefined) continue
      if (entry === null) { result.push(tool); continue }
      if (!schemaMatches(entry, tool)) continue
      result.push(this.#definition(entry, tool))
    }
    return result
  }

  get(toolName, scope) {
    if (!this.#entries.has(toolName)) return undefined
    const found = this.#allowedDefinition(toolName, scope)
    if (found === undefined || found.definition === undefined) return undefined
    return this.#definition(found.entry, found.definition)
  }
}

/** One preset root per preset revision; manifests omitted/invalid leave only watch_finish. */
export function createWatchToolRoot(manifests) {
  return new WatchToolRootRegistry(manifests)
}

/**
 * Presentation waterfall filter for Watch Sessions (receives only assemblies scoped to this
 * preset generation). Keeps only explicitly vetted sections (none in this preset) and leaves
 * contexts and variables untouched so DSH's standard runtime-context snapshot still applies.
 */
export async function filterWatchPromptAssembly(_assembly, _context, next) {
  const result = await next()
  if (result === null || typeof result !== 'object' || !Array.isArray(result.sections)) return result
  const sections = result.sections.filter((section) => (
    typeof section?.name === 'string' && WATCH_PROMPT_ALLOWED_SECTIONS.includes(section.name)
  ))
  return { ...result, sections }
}

export function apply(ctx) {
  ctx.tools.setRoot(createWatchToolRoot())
  ctx.on('system-prompt/assemble', filterWatchPromptAssembly)
}

export { TEXT as WATCH_TOOL_ROOT_TEXT }
