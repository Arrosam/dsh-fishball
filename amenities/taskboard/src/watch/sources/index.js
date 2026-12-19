/**
 * Connected-source manifests and validation shared by the Watch tool root and finish tool.
 * Only sources with a vetted manifest and a configured MCP server in the profile can be
 * available; absent Slack/calendar servers stay unavailable and no tool names are invented.
 */
import { WATCH_FINISH_REFUSAL } from '../finish-contract.js'
import { WATCH_PROFILE_SOURCES, WATCH_SOURCE_HEALTH, WATCH_SOURCE_KINDS, WATCH_SOURCE_REF_PATTERN } from '../constants.js'
import { normalizeFinishResult } from '../finish-validation.js'
import { CODE } from '../../constants/transitions.js'
import { GMAIL_IMAP_MANIFEST } from './gmail-imap.js'
import { inputSchemaDigest } from './manifest.js'
export { GMAIL_IMAP_MANIFEST, GMAIL_IMAP_PIN, GMAIL_IMAP_SOURCE } from './gmail-imap.js'
export { WATCH_SOURCE_MANIFEST_VERSION, canonicalSchemaJson, createSourceManifest, inputSchemaDigest, mcpPublicToolName, readOnlyArgumentViolation } from './manifest.js'
export { readLiveSourceInventory } from './inventory.js'

const SOURCE_REF = new RegExp(WATCH_SOURCE_REF_PATTERN)
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** Static manifests available in this checkout. Slack/calendar have no server/manifest yet. */
export const WATCH_SOURCE_MANIFESTS = Object.freeze([GMAIL_IMAP_MANIFEST])

function manifestTools(manifests) {
  if (!Array.isArray(manifests)) return []
  return manifests.flatMap((manifest) => Array.isArray(manifest?.tools) ? manifest.tools : [])
}

/** Exactly the vetted read-only public tool names a preset root may offer. */
export function vettedReadOnlyToolEntries(manifests = WATCH_SOURCE_MANIFESTS) {
  return Object.freeze(manifestTools(manifests).filter((tool) => tool?.readOnly === true && typeof tool.publicName === 'string'))
}

export const WATCH_VETTED_READ_ONLY_TOOL_NAMES = Object.freeze([
  ...new Set(vettedReadOnlyToolEntries().map((tool) => tool.publicName)),
])

/** Find the manifest owning one source reference. */
export function watchSourceManifest(ref, manifests = WATCH_SOURCE_MANIFESTS) {
  return manifests.find((manifest) => manifest.id === ref)
}

/** Live inventory shape used by source health: connected MCP server keys + registered tool definitions. */
function registeredToolsOf(tools, toolNames) {
  const registered = new Map()
  for (const list of [tools, toolNames]) {
    if (!Array.isArray(list)) continue
    for (const item of list) {
      if (typeof item === 'string') { if (!registered.has(item)) registered.set(item, undefined); continue }
      if (isRecord(item) && typeof item.name === 'string') registered.set(item.name, item)
    }
  }
  return registered
}

/**
 * Health of one selected source reference under the live profile and registered tool definitions.
 * A source is available only when its MCP server is connected AND every vetted tool is currently
 * registered AND (when the manifest pins one) its input schema digest matches. Missing live
 * inventory data fails closed rather than assuming the static profile.
 */
export function sourceHealth(ref, { profile, manifests = WATCH_SOURCE_MANIFESTS, toolNames, tools, toolDefinitions } = {}) {
  if (typeof ref !== 'string' || !SOURCE_REF.test(ref)) return WATCH_SOURCE_HEALTH.unavailable
  const kind = ref.slice(0, ref.indexOf(':'))
  if (!Object.values(WATCH_SOURCE_KINDS).includes(kind)) return WATCH_SOURCE_HEALTH.unclassified
  const manifest = watchSourceManifest(ref, manifests)
  if (manifest !== undefined) {
    const connected = Array.isArray(profile?.connectedMcpServerKeys) ? profile.connectedMcpServerKeys : []
    if (!connected.includes(manifest.serverKey)) return WATCH_SOURCE_HEALTH.unavailable
    if (toolNames === undefined && tools === undefined && toolDefinitions === undefined) return WATCH_SOURCE_HEALTH.unavailable
    const registered = registeredToolsOf(tools ?? toolDefinitions, toolNames)
    for (const tool of manifest.tools) {
      if (!registered.has(tool.publicName)) return WATCH_SOURCE_HEALTH.missing
      if (tool.schemaDigest !== undefined) {
        const definition = registered.get(tool.publicName)
        if (!isRecord(definition) || definition.parameters === undefined || definition.parameters === null
          || typeof definition.parameters !== 'object' || Array.isArray(definition.parameters)) {
          return WATCH_SOURCE_HEALTH.unclassified
        }
        try {
          if (inputSchemaDigest(definition.parameters) !== tool.schemaDigest) return WATCH_SOURCE_HEALTH.unclassified
        } catch { return WATCH_SOURCE_HEALTH.unclassified }
      }
    }
    return WATCH_SOURCE_HEALTH.available
  }
  if ((profile?.absentSourceKinds ?? WATCH_PROFILE_SOURCES.absentSourceKinds).includes(kind)) return WATCH_SOURCE_HEALTH.unavailable
  if (manifests.some((candidate) => candidate.kind === kind)) return WATCH_SOURCE_HEALTH.missing
  return WATCH_SOURCE_HEALTH.unclassified
}

/** Source list for the read model: only real configured manifests, never invented Slack/calendar names. */
export function listWatchSources({ profile, manifests = WATCH_SOURCE_MANIFESTS, toolNames, tools, toolDefinitions } = {}) {
  return Object.freeze(manifests.map((manifest) => Object.freeze({
    id: manifest.id,
    kind: manifest.kind,
    label: manifest.label,
    health: sourceHealth(manifest.id, { profile, manifests, toolNames, tools, toolDefinitions }),
    selected: false,
  })))
}

function selectedList(selectedSources, manifests, options = {}) {
  const selected = []
  if (!Array.isArray(selectedSources)) return selected
  for (const item of selectedSources) {
    if (typeof item === 'string') {
      selected.push({ id: item, health: sourceHealth(item, { manifests, ...options }) })
      continue
    }
    if (!isRecord(item) || typeof item.id !== 'string' || item.selected === false) continue
    const health = typeof item.health === 'string'
      ? item.health : sourceHealth(item.id, { manifests, ...options })
    selected.push({ id: item.id, health })
  }
  return selected
}

/**
 * Validate a finish result against selected sources and their declared live health via the one
 * shared contract validator. Fail closed when any selected source is not available. Returns
 * `{ok:true}` or a WatchRefusal; it never contacts a connector or mutates anything.
 */
export function validateFinishResultSources(result, selectedSources, manifests = WATCH_SOURCE_MANIFESTS, options = {}) {
  if (!isRecord(result)) return { ok: false, code: WATCH_FINISH_REFUSAL.invalid, field: 'result' }
  const selected = selectedList(selectedSources, manifests, options)
  if (selected.length === 0) return { ok: false, code: WATCH_FINISH_REFUSAL.invalid, field: 'sources' }
  for (const source of selected) {
    if (source.health !== WATCH_SOURCE_HEALTH.available) {
      return { ok: false, code: WATCH_SOURCE_HEALTH.unavailable, field: source.id }
    }
  }
  try {
    normalizeFinishResult(result, { selectedSources: selected.map((source) => source.id) })
    return { ok: true }
  } catch (error) {
    const code = error?.code === CODE.sourceNotSelected ? WATCH_FINISH_REFUSAL.sourceNotSelected
      : error?.code === CODE.coverageIncomplete ? WATCH_FINISH_REFUSAL.coverageIncomplete
        : WATCH_FINISH_REFUSAL.invalid
    return { ok: false, code, ...(typeof error?.field === 'string' ? { field: error.field } : {}) }
  }
}
