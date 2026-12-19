/**
 * Source manifest helpers shared by the Watch preset root, live source health and finish
 * validation. A source manifest is the vetted, exact-name read-only allowlist for one connected MCP
 * source; unlisted tools are never exposed. MCP tool public names follow DSH's deterministic
 * server-qualified naming rule. Tool schema digests pin the inspected connector revision so a server
 * schema drift fails closed instead of silently changing a read-only tool's contract.
 */
import { createHash } from 'node:crypto'
import { WATCH_SOURCE_KINDS, WATCH_SOURCE_REF_PATTERN } from '../constants.js'

const MCP_NAME = Object.freeze({
  prefix: 'mcp__',
  separator: '__',
  maxLength: 64,
  invalidChars: /[^A-Za-z0-9_-]/g,
  hashLength: 12,
})
const SOURCE_REF = new RegExp(WATCH_SOURCE_REF_PATTERN)
const KINDS = new Set(Object.values(WATCH_SOURCE_KINDS))
const SOURCE_MANIFEST = Object.freeze({ schemaVersion: 1 })
export const WATCH_SOURCE_MANIFEST_VERSION = SOURCE_MANIFEST.schemaVersion

/** DSH MCP client's model-facing name for (serverKey, rawName), including its lossy-name hash. */
export function mcpPublicToolName(serverKey, rawName) {
  const joined = `${MCP_NAME.prefix}${serverKey}${MCP_NAME.separator}${rawName}`
  const normalized = joined.replace(MCP_NAME.invalidChars, '_')
  if (normalized === joined && normalized.length <= MCP_NAME.maxLength) return normalized
  const hash = createHash('sha256').update(`${serverKey}\0${rawName}`).digest('hex').slice(0, MCP_NAME.hashLength)
  return `${normalized.slice(0, MCP_NAME.maxLength - MCP_NAME.hashLength - 1)}_${hash}`
}

function nonblank(value) { return typeof value === 'string' && value.trim() !== '' }

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value !== null && typeof value === 'object') {
    const sorted = {}
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) sorted[key] = canonicalize(value[key])
    }
    return sorted
  }
  return value
}

/** Canonical JSON (sorted object keys) of a tool's JSON schema, independent of transport key order. */
export const canonicalSchemaJson = (schema) => JSON.stringify(canonicalize(schema))

/** Stable SHA-256 digest of one tool input schema as pinned from the connector source inspection. */
export const inputSchemaDigest = (schema) => createHash('sha256').update(canonicalSchemaJson(schema), 'utf8').digest('hex')

/**
 * One vetted read-only MCP tool. `requiredArguments` pins source-binding selectors such as the
 * account name (missing or any other value is refused); `guardedArguments` pins optional read-like
 * switches to safe values; `schemaDigest` pins the inspected input schema.
 */
function readOnlyTool(serverKey, spec) {
  if (!spec || typeof spec !== 'object' || !nonblank(spec.rawName)) throw new Error('watch source manifest tool requires rawName')
  const publicName = mcpPublicToolName(serverKey, spec.rawName)
  const guardedArguments = spec.guardedArguments === undefined ? undefined : Object.freeze({ ...spec.guardedArguments })
  const requiredArguments = spec.requiredArguments === undefined ? undefined : Object.freeze({ ...spec.requiredArguments })
  if (spec.schemaDigest !== undefined && (typeof spec.schemaDigest !== 'string' || !/^[a-f0-9]{64}$/.test(spec.schemaDigest))) {
    throw new Error('watch source manifest tool schemaDigest must be a sha256 hex digest')
  }
  return Object.freeze({
    rawName: spec.rawName,
    publicName,
    readOnly: true,
    ...(guardedArguments === undefined ? {} : { guardedArguments }),
    ...(requiredArguments === undefined ? {} : { requiredArguments }),
    ...(spec.schemaDigest === undefined ? {} : { schemaDigest: spec.schemaDigest }),
  })
}

/** Build one immutable source manifest whose tools are the complete vetted read-only set. */
export function createSourceManifest({ id, kind, label, serverKey, account, tools }) {
  if (typeof id !== 'string' || !SOURCE_REF.test(id) || id.slice(0, id.indexOf(':')) !== kind) throw new Error('watch source manifest requires kind:id')
  if (!KINDS.has(kind)) throw new Error('watch source manifest has unsupported kind')
  if (!nonblank(label) || !nonblank(serverKey)) throw new Error('watch source manifest requires label and serverKey')
  if (!Array.isArray(tools) || tools.length === 0) throw new Error('watch source manifest requires read-only tools')
  const entries = tools.map((tool) => readOnlyTool(serverKey, tool))
  if (new Set(entries.map((tool) => tool.publicName)).size !== entries.length) throw new Error('watch source manifest has duplicate public tools')
  return Object.freeze({
    schema: SOURCE_MANIFEST.schemaVersion,
    id, kind, label, serverKey,
    ...(account === undefined ? {} : { account }),
    tools: Object.freeze(entries),
  })
}

/**
 * Whether the call's arguments keep a read-only tool's source binding and optional safe switches.
 * Required binding arguments must be present with exactly the pinned value; guarded switches may
 * be absent, but any present value must equal the safe value.
 */
export function readOnlyArgumentViolation(entry, args) {
  const required = entry?.requiredArguments
  const guard = entry?.guardedArguments
  if (required === undefined && guard === undefined) return undefined
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    return Object.keys(required ?? guard)[0]
  }
  for (const [key, expected] of Object.entries(required ?? {})) {
    if (!Object.hasOwn(args, key) || args[key] !== expected) return key
  }
  for (const [key, safeValue] of Object.entries(guard ?? {})) {
    if (Object.hasOwn(args, key) && args[key] !== safeValue) return key
  }
  return undefined
}
