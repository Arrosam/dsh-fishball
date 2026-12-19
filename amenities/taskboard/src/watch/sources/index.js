/**
 * Connected-source manifests and validation shared by the Watch tool root and finish tool.
 * Only sources with a vetted manifest and a configured MCP server in the profile can be
 * available; absent Slack/calendar servers stay unavailable and no tool names are invented.
 */
import { WATCH_FINISH_REFUSAL } from '../finish-contract.js'
import { WATCH_PROFILE_SOURCES, WATCH_SOURCE_HEALTH, WATCH_SOURCE_KINDS, WATCH_SOURCE_REF_PATTERN } from '../constants.js'
import { GMAIL_IMAP_MANIFEST } from './gmail-imap.js'
export { GMAIL_IMAP_MANIFEST, GMAIL_IMAP_SOURCE } from './gmail-imap.js'
export { WATCH_SOURCE_MANIFEST_VERSION, createSourceManifest, mcpPublicToolName, readOnlyArgumentViolation } from './manifest.js'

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

/** Health of one selected source reference under the current profile and optional live tool list. */
export function sourceHealth(ref, { profile = WATCH_PROFILE_SOURCES, manifests = WATCH_SOURCE_MANIFESTS, toolNames } = {}) {
  if (typeof ref !== 'string' || !SOURCE_REF.test(ref)) return WATCH_SOURCE_HEALTH.unavailable
  const kind = ref.slice(0, ref.indexOf(':'))
  if (!Object.values(WATCH_SOURCE_KINDS).includes(kind)) return WATCH_SOURCE_HEALTH.unclassified
  const manifest = watchSourceManifest(ref, manifests)
  if (manifest !== undefined) {
    if (!(profile?.connectedMcpServerKeys ?? []).includes(manifest.serverKey)) return WATCH_SOURCE_HEALTH.unavailable
    if (toolNames !== undefined) {
      const registered = new Set([...toolNames].map((item) => typeof item === 'string' ? item : item?.name))
      if (manifest.tools.some((tool) => !registered.has(tool.publicName))) return WATCH_SOURCE_HEALTH.missing
    }
    return WATCH_SOURCE_HEALTH.available
  }
  if ((profile?.absentSourceKinds ?? []).includes(kind)) return WATCH_SOURCE_HEALTH.unavailable
  if (manifests.some((candidate) => candidate.kind === kind)) return WATCH_SOURCE_HEALTH.missing
  return WATCH_SOURCE_HEALTH.unclassified
}

/** Source list for the read model: only real configured manifests, never invented Slack/calendar names. */
export function listWatchSources({ profile = WATCH_PROFILE_SOURCES, manifests = WATCH_SOURCE_MANIFESTS, toolNames } = {}) {
  return Object.freeze(manifests.map((manifest) => Object.freeze({
    id: manifest.id,
    kind: manifest.kind,
    label: manifest.label,
    health: sourceHealth(manifest.id, { profile, manifests, toolNames }),
    selected: false,
  })))
}

function selectedList(selectedSources, manifests) {
  const selected = []
  if (!Array.isArray(selectedSources)) return selected
  for (const item of selectedSources) {
    if (typeof item === 'string') {
      selected.push({ id: item, health: sourceHealth(item, { manifests }) })
      continue
    }
    if (!isRecord(item) || typeof item.id !== 'string' || item.selected === false) continue
    const knownHealth = sourceHealth(item.id, { manifests })
    const declaredHealth = typeof item.health === 'string' ? item.health : knownHealth
    // A selected source is available only when both its view and our manifest registry agree.
    const health = declaredHealth === WATCH_SOURCE_HEALTH.available ? knownHealth : declaredHealth
    selected.push({ id: item.id, health })
  }
  return selected
}

/**
 * Validate a schema-valid finish result against the Watch's selected sources and their health.
 * Fail closed when any selected source is missing/unclassified/unavailable. Returns `{ok:true}`
 * or a WatchRefusal; it never contacts a connector or mutates anything.
 */
export function validateFinishResultSources(result, selectedSources, manifests = WATCH_SOURCE_MANIFESTS) {
  if (!isRecord(result)) return { ok: false, code: WATCH_FINISH_REFUSAL.invalid, field: 'result' }
  const selected = selectedList(selectedSources, manifests)
  if (selected.length === 0) return { ok: false, code: WATCH_FINISH_REFUSAL.invalid, field: 'sources' }
  for (const source of selected) {
    if (source.health !== WATCH_SOURCE_HEALTH.available) {
      return { ok: false, code: WATCH_SOURCE_HEALTH.unavailable, field: source.id }
    }
  }
  const selectedIds = new Set(selected.map((source) => source.id))
  if (result.status === 'found') {
    const source = result.reply?.source
    return typeof source === 'string' && selectedIds.has(source)
      ? { ok: true }
      : { ok: false, code: WATCH_FINISH_REFUSAL.sourceNotSelected, field: 'reply.source' }
  }
  if (result.status === 'none') {
    if (!Array.isArray(result.coverage)) return { ok: false, code: WATCH_FINISH_REFUSAL.invalid, field: 'coverage' }
    if (result.coverage.some((source) => !selectedIds.has(source))) {
      return { ok: false, code: WATCH_FINISH_REFUSAL.sourceNotSelected, field: 'coverage' }
    }
    const covered = new Set(result.coverage)
    if (selected.some((source) => !covered.has(source.id))) {
      return { ok: false, code: WATCH_FINISH_REFUSAL.coverageIncomplete, field: 'coverage' }
    }
    return { ok: true }
  }
  if (result.status === 'unavailable') {
    if (!Array.isArray(result.unavailable)) return { ok: false, code: WATCH_FINISH_REFUSAL.invalid, field: 'unavailable' }
    return result.unavailable.some((source) => !selectedIds.has(source))
      ? { ok: false, code: WATCH_FINISH_REFUSAL.sourceNotSelected, field: 'unavailable' }
      : { ok: true }
  }
  return { ok: false, code: WATCH_FINISH_REFUSAL.invalid, field: 'status' }
}
