// Neutral test-only Watch source. No source ships in this package, so Watch tests build this one
// with the real createSourceManifest and inject it through the manifests/options parameters.
// Its tool names and schemas are invented fixtures, not a real connector.
import { createSourceManifest, inputSchemaDigest, mcpPublicToolName } from '../src/watch/sources/manifest.js'

export const FIXTURE_SOURCE = Object.freeze({
  id: 'slack:fixture',
  kind: 'slack',
  label: 'Slack (fixture)',
  serverKey: 'watch-fixture',
  account: 'fixture',
})
export const FIXTURE_SERVER_KEY = FIXTURE_SOURCE.serverKey
export const FIXTURE_PUBLIC_PREFIX = 'mcp__' + FIXTURE_SERVER_KEY + '__'
export const FIXTURE_ACCOUNT_ARGUMENTS = Object.freeze({ account_name: FIXTURE_SOURCE.account })
/** The one optional read-like switch the manifest pins to its safe value. */
export const FIXTURE_GUARDED_TOOL = 'get_items_content'
export const FIXTURE_GUARDED_ARGUMENTS = Object.freeze({ mark_seen: false })

const account = () => ({ description: 'The fixture account name.', maxLength: 256, title: 'Account Name', type: 'string' })
const accountScoped = (title, properties = {}, required = []) => ({
  properties: { account_name: account(), ...properties },
  required: ['account_name', ...required],
  title,
  type: 'object',
})
const noArguments = (title) => ({ properties: {}, title, type: 'object' })

/** Input schemas of every vetted read-only fixture tool, in manifest order. */
export const FIXTURE_TOOL_SCHEMAS = Object.freeze({
  list_accounts: noArguments('list_accountsArguments'),
  list_tags: accountScoped('list_tagsArguments'),
  list_items_metadata: accountScoped('list_items_metadataArguments', {
    page: { default: 1, minimum: 1, title: 'Page', type: 'integer' },
    since: { anyOf: [{ format: 'date-time', type: 'string' }, { type: 'null' }], default: null, title: 'Since' },
  }),
  get_items_content: accountScoped('get_items_contentArguments', {
    item_ids: { items: { type: 'string' }, minItems: 1, title: 'Item Ids', type: 'array' },
    mark_seen: { default: false, title: 'Mark Seen', type: 'boolean' },
  }, ['item_ids']),
  list_folders: accountScoped('list_foldersArguments', { pattern: { default: '*', title: 'Pattern', type: 'string' } }),
  list_allowed_readers: noArguments('list_allowed_readersArguments'),
  list_allowed_writers: noArguments('list_allowed_writersArguments'),
  get_attachment_content: accountScoped('get_attachment_contentArguments', {
    item_id: { title: 'Item Id', type: 'string' },
    attachment_name: { title: 'Attachment Name', type: 'string' },
  }, ['item_id', 'attachment_name']),
})
export const FIXTURE_RAW_READ_TOOLS = Object.freeze(Object.keys(FIXTURE_TOOL_SCHEMAS))
export const FIXTURE_NO_ARGUMENT_RAW = Object.freeze(['list_accounts', 'list_allowed_readers', 'list_allowed_writers'])
export const FIXTURE_ACCOUNT_SCOPED_RAW = Object.freeze(FIXTURE_RAW_READ_TOOLS.filter((raw) => !FIXTURE_NO_ARGUMENT_RAW.includes(raw)))
export const FIXTURE_PUBLIC_TOOLS = Object.freeze(FIXTURE_RAW_READ_TOOLS.map((raw) => mcpPublicToolName(FIXTURE_SERVER_KEY, raw)))
export const FIXTURE_SCHEMA_DIGESTS = Object.freeze(Object.fromEntries(
  FIXTURE_RAW_READ_TOOLS.map((raw) => [raw, inputSchemaDigest(FIXTURE_TOOL_SCHEMAS[raw])]),
))

export const FIXTURE_MANIFEST = createSourceManifest({
  ...FIXTURE_SOURCE,
  tools: FIXTURE_RAW_READ_TOOLS.map((rawName) => ({
    rawName,
    schemaDigest: FIXTURE_SCHEMA_DIGESTS[rawName],
    ...(FIXTURE_ACCOUNT_SCOPED_RAW.includes(rawName) ? { requiredArguments: FIXTURE_ACCOUNT_ARGUMENTS } : {}),
    ...(rawName === FIXTURE_GUARDED_TOOL ? { guardedArguments: FIXTURE_GUARDED_ARGUMENTS } : {}),
  })),
})
export const FIXTURE_MANIFESTS = Object.freeze([FIXTURE_MANIFEST])

/** A second account of the same fixture connector, for multi-source coverage. */
export const SECOND_FIXTURE_MANIFEST = Object.freeze({ ...FIXTURE_MANIFEST, id: 'slack:second', account: 'second', label: 'Slack (second)' })
export const TWO_FIXTURE_MANIFESTS = Object.freeze([FIXTURE_MANIFEST, SECOND_FIXTURE_MANIFEST])

export const CONNECTED_FIXTURE_PROFILE = Object.freeze({
  connectedMcpServerKeys: Object.freeze([FIXTURE_SERVER_KEY]),
  absentSourceKinds: Object.freeze(['slack', 'calendar']),
})

/** Live tool definitions (name + input schema) for the connected fixture source. */
export function fixtureLiveToolDefinitions({ omit = [], drift = [] } = {}) {
  const skipped = new Set(omit)
  const drifted = new Set(drift)
  return FIXTURE_RAW_READ_TOOLS
    .filter((raw) => !skipped.has(raw))
    .map((raw) => ({
      name: FIXTURE_PUBLIC_PREFIX + raw,
      parameters: drifted.has(raw)
        ? { ...structuredClone(FIXTURE_TOOL_SCHEMAS[raw]), type: 'object', drifted: true }
        : structuredClone(FIXTURE_TOOL_SCHEMAS[raw]),
    }))
}

/** Connected-state MCP manager stub for the coordinator live source inventory. */
export function fixtureMcpManager({ connected = true, serverName = FIXTURE_SERVER_KEY } = {}) {
  return {
    list: () => [{ name: serverName, status: { state: connected ? 'connected' : 'disconnected' } }],
  }
}
