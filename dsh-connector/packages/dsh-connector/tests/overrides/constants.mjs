/**
 * Vocabulary of the connector name-shadowing cases (docs/design/override-name-shadowing PLAN.md, ARCH.md §2–§3,
 * host-services/overrides.d.ts v2; the owner's spec of 2026-12-10). Product values come from the frozen contract
 * modules: K1 `mcp-schema` (tool names and definitions, PAIR_ONLY, SCOPE, REFUSAL) and K2 `tools` (limits,
 * quarantine, codes, the contributor `_meta` key). The shadow service's own words (its apiVersion, member and the
 * owner view's states) are the design's, restated here as the oracle. The rest is fixture data and harness timing.
 */
import path from 'node:path'
import * as K1 from '../../mcp-schema/index.js'
import * as K2 from '../../tools/index.js'
import { REPO } from 'dsh-connector-test-helpers/legacy'

export { K1, K2 }

const SRC = path.join(REPO, 'packages', 'dsh-connector', 'src')

/** The modules under test (ARCH §2.6 / §3: createContributions' `shadows`, createToolOverrides, createCoreTools). */
export const SUBJECT = Object.freeze({
  contributions: path.join(SRC, 'contrib', 'index.js'),
  contributionsFactory: 'createContributions',
  overrides: path.join(SRC, 'overrides', 'index.js'),
  overridesFactory: 'createToolOverrides',
  coreTools: path.join(SRC, 'mcp', 'tools', 'index.js'),
  coreToolsFactory: 'createCoreTools',
})

/** host-services/overrides.d.ts v2 and ARCH §2.5 / §2.7. */
export const SHADOWING = Object.freeze({
  service: 'dshConnectorToolOverrides',
  apiVersion: 2,
  members: Object.freeze(['apiVersion', 'register']),
  errorName: K2.ToolContributionError.name,
  /** ARCH §2.5: every K1 core tool but the pair-only ones. */
  names: Object.freeze(K1.TOOLS.map((tool) => tool.name).filter((name) => !K1.PAIR_ONLY.tools.includes(name))),
  /** UI.md §2.2 / ARCH §2.7. */
  state: Object.freeze({ active: 'active', shadowed: 'shadowed', quarantined: 'quarantined' }),
  /** ARCH §3.3: the connector's own codes, never a plugin's to answer. */
  connectorOnly: Object.freeze([K2.CALL_CODE.contributorFailed, K2.CALL_CODE.toolWithdrawn]),
})

/** The 5th failure among the last 10 counted outcomes quarantines (K2 QUARANTINE). */
export const QUARANTINING_FAILURES = K2.QUARANTINE.moreThanFailures + 1

/** The MCP methods the core tools answer on a caller's server. */
export const METHOD = Object.freeze({ list: 'tools/list', call: 'tools/call' })

const { TOOL } = K1

/** Fixture data: not product values. */
export const FIXTURE = Object.freeze({
  hookKey: 'fbtest.shadows.worlds',
  tempPrefix: 'fbtest-shadows-',
  pluginsDir: 'plugins',
  connectorRow: 'fbtest-connector',
  epochMs: 1_800_000_000_000,
  version: '2.3.4',
  newerVersion: '3.0.0',
  pkg: Object.freeze({ alpha: 'alpha-tools', beta: 'beta-tools', gamma: 'gamma-tools', reserved: K2.NAMESPACE.reserved[0] }),
  pairs: Object.freeze({
    p: Object.freeze({ principalKey: 'fbtest-pk-p', entryKey: 'fbtest-entry-p', clientId: 'fbtest-client-p', name: 'Ops' }),
  }),
  generation: 1,
  /** The shadowed tools of the cases: set_name (pairs.setName), session_start (sessions.start) and the pair-only pair. */
  tool: Object.freeze({ named: TOOL.setName, start: TOOL.sessionStart, pair: TOOL.pair }),
  name: 'fbtest-name',
  start: Object.freeze({ folder: '/fbtest/work', title: 'Fix login', message: 'Find and fix the login bug', attachments: Object.freeze([]) }),
  sessionPrefix: 'fbtest-session-',
  workspace: Object.freeze({ workspaceId: 'fbtest-ws', title: 'Work', path: '/fbtest/work', available: true }),
  /** A bare name no K1 tool has, and a namespaced one. */
  bareName: 'fbtest_tool',
  namespacedName: 'fbtest.session_start',
  /** The local name of a K2 tool of the same package. */
  local: 'lookup',
  description: 'A plugin tool standing in for a built-in.',
  inputSchema: Object.freeze({ type: 'object' }),
  /** A shadow's arguments padded to an exact JSON size. */
  padKey: 'pad',
  padChar: 'a',
  declaredCode: 'fbtest-declared',
  undeclaredCode: 'fbtest-weird',
  /** A refusal message a shadow passes; short, with nothing to redact. */
  message: 'fbtest refusal text',
  /** What a shadow answers, so an answer shows which tool ran. */
  served: 'served-by',
  marker: 'FBTEST-SHADOW-',
  /** A result K2 counts as a failure: `data` that is not a plain object. */
  badResult: Object.freeze({ ok: true, data: Object.freeze([1]) }),
  /** The K1 codes a shadow's refusal is checked with: one of K2's own vocabulary and two of K1's domain. */
  k1Codes: Object.freeze([K1.REFUSAL.invalidArguments, K1.REFUSAL.featureOff, K1.REFUSAL.tooLarge]),
  sharedCode: K2.SHARED_CODES[1],
})

/** Harness timing (not product values). */
export const WAIT = Object.freeze({
  testMs: 60_000,
  /** The 30 s ceiling cases advance a mocked timer inside this budget. */
  ceilingTestMs: 90_000,
  tickMs: 1,
  settleMs: 5_000,
  pollMs: 10,
})
