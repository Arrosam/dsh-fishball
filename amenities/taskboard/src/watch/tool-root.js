/**
 * Exact-name Watch preset root. The preset revision shares one static allowlist across its Watch
 * Sessions: preset-scoped watch_finish plus the union of vetted read-only MCP tools from source
 * manifests. Everything else registered in a visible scope is hidden at both declaration
 * (getAll) and dispatch (get); absent/invalid manifests fail closed to watch_finish only.
 */
import { NativeToolRegistry } from '@deepseek-ai/dsh-tool-registry-native'
import { WATCH_PLUGIN, WATCH_TOOL } from './constants.js'
import { readOnlyArgumentViolation, vettedReadOnlyToolEntries } from './sources/index.js'

export const name = WATCH_PLUGIN.toolRoot
export const inject = ['tools']

const TEXT = Object.freeze({
  guardDenied: (toolName, argument) => `watch tool ${toolName} is read-only; argument ${argument} cannot change remote state`,
})

function buildEntries(manifests) {
  const entries = new Map()
  for (const tool of vettedReadOnlyToolEntries(manifests)) entries.set(tool.publicName, tool)
  entries.set(WATCH_TOOL.finish, null)
  return entries
}

/** NativeToolRegistry root filtering exact public names and guarding read-like mutating switches. */
export class WatchToolRootRegistry extends NativeToolRegistry {
  #entries
  #guarded = new WeakMap()

  constructor(manifests) {
    super('fishball-watch-tool-root')
    this.#entries = buildEntries(manifests)
  }

  #definition(definition) {
    const entry = this.#entries.get(definition.name)
    if (entry === undefined || entry === null || entry.guardedArguments === undefined) return definition
    const cached = this.#guarded.get(definition)
    if (cached?.entry === entry) return cached.definition
    const original = definition
    const guarded = {
      ...definition,
      async execute(args, exec) {
        const violation = readOnlyArgumentViolation(entry, args)
        if (violation !== undefined) throw new Error(TEXT.guardDenied(original.name, violation))
        return original.execute.call(original, args, exec)
      },
    }
    this.#guarded.set(definition, { entry, definition: guarded })
    return guarded
  }

  getAll(scope) {
    return super.getAll(scope).filter((tool) => this.#entries.has(tool.name)).map((tool) => this.#definition(tool))
  }

  get(toolName, scope) {
    if (!this.#entries.has(toolName)) return undefined
    const definition = super.get(toolName, scope)
    return definition === undefined ? undefined : this.#definition(definition)
  }
}

/** One preset root per preset revision; manifests omitted/invalid leave only watch_finish. */
export function createWatchToolRoot(manifests) {
  return new WatchToolRootRegistry(manifests)
}

export function apply(ctx) {
  ctx.tools.setRoot(createWatchToolRoot())
}

export { TEXT as WATCH_TOOL_ROOT_TEXT }
