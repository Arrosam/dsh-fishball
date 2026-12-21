// Neutral fixture-source read-tool schemas and digests for the Watch slice B tests, with an
// independent canonical-JSON digest oracle (it does not reuse the manifest's digest helper).
import { createHash } from 'node:crypto'
import {
  CONNECTED_FIXTURE_PROFILE, FIXTURE_ACCOUNT_SCOPED_RAW, FIXTURE_NO_ARGUMENT_RAW, FIXTURE_PUBLIC_PREFIX,
  FIXTURE_PUBLIC_TOOLS, FIXTURE_RAW_READ_TOOLS, FIXTURE_SCHEMA_DIGESTS, FIXTURE_SERVER_KEY, FIXTURE_TOOL_SCHEMAS,
} from './watch-source-fixture.mjs'

export {
  CONNECTED_FIXTURE_PROFILE, FIXTURE_ACCOUNT_SCOPED_RAW, FIXTURE_NO_ARGUMENT_RAW, FIXTURE_PUBLIC_PREFIX,
  FIXTURE_PUBLIC_TOOLS, FIXTURE_RAW_READ_TOOLS, FIXTURE_SERVER_KEY,
}
export const PINNED_FIXTURE_SCHEMAS = FIXTURE_TOOL_SCHEMAS
export const PINNED_FIXTURE_DIGESTS = FIXTURE_SCHEMA_DIGESTS

const canonicalize = (value) => {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => [key, canonicalize(value[key])]))
  }
  return value
}
export const canonicalSchemaJson = (schema) => JSON.stringify(canonicalize(schema))
export const schemaDigest = (schema) => createHash('sha256').update(canonicalSchemaJson(schema), 'utf8').digest('hex')

/** Real DSH ToolDefinition-shaped fake with the pinned fixture-source parameters. */
export function pinnedFixtureDefinition(rawName, { calls = [], marker = 'fixture-' + rawName } = {}) {
  if (!Object.hasOwn(PINNED_FIXTURE_SCHEMAS, rawName)) throw new Error('unknown pinned fixture tool ' + rawName)
  const name = FIXTURE_PUBLIC_PREFIX + rawName
  return {
    name,
    description: 'pinned fake fixture tool ' + rawName,
    parameters: structuredClone(PINNED_FIXTURE_SCHEMAS[rawName]),
    output: Object.freeze({
      schema: Object.freeze({ type: 'json' }),
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    }),
    async execute(args) {
      calls.push({ marker, name, args });
      return { marker, name, args };
    },
  }
}

export function pinnedFixtureDefinitions({ calls = [] } = {}) {
  return FIXTURE_RAW_READ_TOOLS.map((rawName) => pinnedFixtureDefinition(rawName, { calls }))
}

export function pinnedToolDefinition(name, calls, marker = 'fake-' + name) {
  return {
    name,
    description: 'fake tool ' + name + ' (' + marker + ')',
    parameters: { type: 'object', properties: {} },
    output: Object.freeze({
      schema: Object.freeze({ type: 'json' }),
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    }),
    async execute(args) {
      calls.push({ marker, name, args });
      return { marker, name, args };
    },
  }
}
export function fakeToolSource(definitions) {
  return {
    getAll: () => definitions,
    get: (name) => definitions.find((definition) => definition.name === name),
  }
}
