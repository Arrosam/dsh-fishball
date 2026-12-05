/**
 * Vocabulary of the connector tool-override cases (docs/design/connector-tool-override/README.md, the
 * requirement; the owner's decision 方案 B). Product values come from the frozen contract modules:
 * K1 `mcp-schema` (tool names, schemas, refusal codes, scopes) and K2 `tools` (the hook timeout
 * default, the namespace rule, ToolContributionError). The override service's own words (its codes,
 * modes and states, the id grammar) are the design note's, restated here as the oracle. The rest is
 * fixture data and harness timing.
 */
import path from 'node:path'
import * as K1 from '../../mcp-schema/index.js'
import * as K2 from '../../tools/index.js'
import { REPO } from 'dsh-connector-test-helpers/legacy'

export { K1, K2 }

const SRC = path.join(REPO, 'packages', 'dsh-connector', 'src')

/** The modules under test (relayed seam: createToolOverrides and createCoreTools' `overrides` port). */
export const SUBJECT = Object.freeze({
  overrides: path.join(SRC, 'overrides', 'index.js'),
  overridesFactory: 'createToolOverrides',
  overridesApi: 'OVERRIDES_API',
  coreTools: path.join(SRC, 'mcp', 'tools', 'index.js'),
  coreToolsFactory: 'createCoreTools',
})

/** The design note's service contract. */
export const OVERRIDE = Object.freeze({
  api: Object.freeze({ version: 1, service: 'dshConnectorToolOverrides' }),
  members: Object.freeze(['apiVersion', 'override']),
  code: Object.freeze({
    invalid: 'override-invalid',
    exists: 'override-exists',
    unidentified: K2.REGISTER_REFUSAL.contributorUnidentified,
    closed: K2.REGISTER_REFUSAL.registryClosed,
  }),
  errorName: K2.ToolContributionError.name,
  failure: Object.freeze({ open: 'open', closed: 'closed' }),
  mode: Object.freeze({ wrap: 'wrap', replace: 'replace' }),
  state: Object.freeze({ active: 'active', shadowed: 'shadowed', disabled: 'disabled' }),
  stage: Object.freeze({ afterManaged: 'afterManaged' }),
  idSeparator: ':',
  listKeys: Object.freeze(['id', 'mode', 'namespace', 'plugin', 'state', 'tool', 'version']),
  /** K2's ceiling: the hook timeout when none is passed. */
  defaultTimeoutMs: K2.TOOL_LIMITS.ceiling.timeoutMs,
})

/** The MCP methods the core tools answer on a caller's server. */
export const METHOD = Object.freeze({ list: 'tools/list', call: 'tools/call' })

const { TOOL } = K1

/** Fixture data: not product values. */
export const FIXTURE = Object.freeze({
  hookKey: 'fbtest.overrides.worlds',
  tempPrefix: 'fbtest-overrides-',
  pluginsDir: 'plugins',
  connectorRow: 'fbtest-connector',
  epochMs: 1_800_000_000_000,
  version: '2.3.4',
  /** Contributor packages; `order` loads in reverse of its namespaces' code-point order. */
  pkg: Object.freeze({
    alpha: 'alpha-hooks', beta: 'beta-hooks', gamma: 'gamma-hooks', acme: '@acme/tools',
    order: Object.freeze(['zeta-hooks', 'alpha2', 'alpha-2']),
  }),
  /** Code-point order of `pkg.order`'s namespaces (not load order, not locale order). */
  orderedNamespaces: Object.freeze(['alpha-2', 'alpha2', 'zeta-hooks']),
  /** `@acme/tools` derives this namespace (K2 namespaceOf). */
  acmeNamespace: 'acme-tools',
  /** A disabled id no plugin holds. */
  ghost: Object.freeze({ namespace: 'fbtest-ghost', tool: TOOL.setName }),
  pairs: Object.freeze({
    p: Object.freeze({ principalKey: 'fbtest-pk-p', entryKey: 'fbtest-entry-p', clientId: 'fbtest-client-p', name: 'Ops' }),
    q: Object.freeze({ principalKey: 'fbtest-pk-q', entryKey: 'fbtest-entry-q', clientId: 'fbtest-client-q', name: 'Board' }),
  }),
  generation: 1,
  /** The hooked tools: set_name (pairs.setName), session_start (sessions.start) and workspaces_list. */
  tool: Object.freeze({ named: TOOL.setName, start: TOOL.sessionStart, listed: TOOL.workspacesList }),
  name: 'fbtest-name',
  inner: 'fbtest-inner',
  start: Object.freeze({ folder: '/fbtest/work', title: 'Fix login', message: 'Find and fix the login bug', attachments: Object.freeze([]) }),
  sessionPrefix: 'fbtest-session-',
  workspace: Object.freeze({ workspaceId: 'fbtest-ws', title: 'Work', path: '/fbtest/work', available: true }),
  /** Markers that must never reach a log line (arguments, answers, thrown text). */
  secret: 'FBTEST-SECRET-do-not-log',
  /** A contributed tool the fake C-EXT pipeline answers. */
  contributed: Object.freeze({ name: 'board-helper.lookup', value: 'fbtest-contributed' }),
  /** Separators the scripted hooks append to set_name's name, so the order shows in the text. */
  mark: Object.freeze({ before: '>', after: '<', replaced: '#' }),
  /** One argument object over K1's tool-input element limit (ENDPOINT_LIMITS.maxToolInputElements). */
  overLimitItems: K1.ENDPOINT_LIMITS.maxToolInputElements + 1,
})

/** Harness timing (not product values). */
export const WAIT = Object.freeze({
  testMs: 60_000,
  /** The per-hook timeout the world passes (the default is K2's 30 s ceiling). */
  hookTimeoutMs: 300,
  /** A slow hook that still answers well inside hookTimeoutMs. */
  quickHookMs: 30,
  /** A stage that holds the start a little, to show the first message waits for it. */
  stageHoldMs: 50,
  settleMs: 5_000,
  pollMs: 10,
})
