/**
 * Vocabulary for the C-TOOLS cases (v3-tasks.md row C-TOOLS; .runtime/reports/v3-w3-briefs.md
 * "C-TOOLS test brief"): PLAT-UC-02, PLAT-EP-02 (rows 1–6, 4a), PLAT-ST-01 (11-platform.md),
 * WATCH-UC-03, and the rows moved here from C-ROUTE (O8, Q-15): WATCH-UC-01 E1 and WATCH-ST-01
 * rows 7 and 8 (06-watch.md).
 *
 * Every product value is K1's (`dsh-agent-connector/mcp-schema`: TOOLS, TOOL, REFUSAL, PAIR_ONLY,
 * MAILBOX, …) or the V2 contract vocabulary K1 reuses (`dsh-connector/contract`). The MCP
 * error code of an unknown tool comes from the SDK under test (subject.mjs). The rest is fixture
 * data (ids, names, session ids) or the requirement words for the removed V2 tools.
 */
import path from 'node:path'
// K1 owns these vocabularies since C-WIRE-2 (the V2 ./contract export is gone).
import { ANSWER_DECISIONS, APPROVAL_DECISION as DECISION, RISK } from '../../mcp-schema/index.js'
import {
  EVENT_TYPE, MAILBOX, MANAGED_REFUSAL, PAIR_ADVICE, PAIR_ONLY, PROTOCOL, REFUSAL, RESOURCE, SCOPE, TOOL, TOOL_NAMES, TOOLS, formatOfferId,
  oauthUrls, toolDefinition,
} from '../../mcp-schema/index.js'
import { REPO } from 'dsh-connector-test-helpers/legacy'

export {
  DECISION, EVENT_TYPE, MAILBOX, MANAGED_REFUSAL, PAIR_ADVICE, PAIR_ONLY, PROTOCOL, REFUSAL, RESOURCE, RISK, SCOPE, TOOL, TOOL_NAMES, TOOLS,
  formatOfferId, oauthUrls, toolDefinition,
}

/**
 * C-TOOLS' "Owns" folder and entry, and C-HTTP's entry (the endpoint the tools are mounted on).
 * FBTEST_C_TOOLS_ENTRY / FBTEST_C_HTTP_ENTRY move them (another checkout).
 */
export const SUBJECT = Object.freeze({
  entry: process.env.FBTEST_C_TOOLS_ENTRY ?? path.join(REPO, 'packages', 'dsh-connector', 'src', 'mcp', 'tools', 'index.js'),
  /** The one factory that returns `populate(server, caller)` (subject.mjs states the assumed shape). */
  factory: /^create\w*Tools$/,
  httpEntry: process.env.FBTEST_C_HTTP_ENTRY ?? path.join(REPO, 'packages', 'dsh-connector', 'src', 'mcp', 'http', 'index.js'),
  gateFactory: 'createRequestGate',
  endpointFactory: 'createMcpEndpoint',
})

/** R-WATCH-03: the V2 watch tools that no longer exist, and the argument that is gone. */
export const REMOVED = Object.freeze({
  watchTools: Object.freeze(['session_watch', 'session_unwatch', 'watches_list']),
  watchWord: /watch/,
  notifyArgument: 'notifyWhenFinished',
  /** R-EXT-13: the attention signal is embed-UI's contributed tool, never a core one. */
  attentionWord: /attention/,
})

/** The session-control tools of PLAT-EP-02 row 1 (R-CON-02: list, start, message, redirect, stop, read, release). */
export const SESSION_CONTROL = Object.freeze([
  TOOL.sessionsList, TOOL.sessionStart, TOOL.sessionMessage, TOOL.sessionRedirect, TOOL.sessionStop, TOOL.sessionRead, TOOL.sessionRelease,
])

/** MCP wire facts the cases rely on [spec: MCP 2026-07-28 tools § Tool Result]. */
export const MCP_RESULT = Object.freeze({ textType: 'text', textBlocks: 1 })

/** Fixture data: not product values. */
export const FIXTURE = Object.freeze({
  /** The fake clock's reference instant (README "clock"). */
  t0: Date.UTC(2026, 10, 14),
  loopback: '127.0.0.1',
  urlBase: 'http://fbtest.invalid',
  clientInfo: Object.freeze({ name: 'fbtest-c-tools', version: '0.0.0' }),
  generation: 1,
  entry: (id) => `fbtest-entry-${id}`,
  /**
   * The bearer value is built from a token-safe label of the id (base64url, RFC 6750 token68), not
   * the raw id: the F6 row's invalid id has spaces, and C-HTTP's FakeVerifier splits the
   * Authorization header on a space, so a raw id would 401 before the tools are reached. The raw
   * id still goes to the verifier's caller and to PairStore.pair (subject.mjs `issue`).
   */
  accessToken: (id) => `fbtest-at-${Buffer.from(id).toString('base64url')}`,
  /** P manages S1; Q is another principal (README fixtures). */
  idP: 'agent-p',
  idQ: 'agent-q',
  nameP: 'Agent P',
  nameQ: 'Agent Q',
  /** A name that is blank after normalisation (name-invalid, R-NAME-02). */
  blankName: '   ',
  /** An id outside `^[A-Za-z0-9_-]{1,64}$` (R-ID-02): the F6 row's client id. */
  invalidId: 'fbtest bad id!',
  /** A root session id of the main DSH. */
  s1: 'fbtest-session-s1',
  folder: '/fbtest-folder',
  title: 'fbtest title',
  message: 'fbtest message',
  reason: 'fbtest reason',
  requestId: 'fbtest-request-1',
  /** session_read bounds (any whole numbers; the domain caps them). */
  maxMessages: 1,
  maxBytes: 1024,
  /** A receipt naming no event of the caller's mailbox (EVT-EP-02 row 4). */
  unknownEventId: 'fbtest-event-unknown',
  zeroDigest: '0'.repeat(64),
  /** An event the world commits to a mailbox, to see `inbox_poll` succeed. */
  messagePayload: Object.freeze({ text: 'fbtest hello', images: Object.freeze([]) }),
})

/**
 * DISCOVERY-TOOLS rows (discovery-cases.mjs): fixture answers of the fake domain port's
 * `models.list()` / `workspaces.list()`, shaped as the requirement's success fields. Product words
 * (tool names, refusal codes) stay K1's; everything here is fixture data.
 */
export const DISCOVERY = Object.freeze({
  /** The closed, empty input schema both tools publish (the requirement, verbatim). */
  emptyInput: Object.freeze({ type: 'object', properties: Object.freeze({}), additionalProperties: false }),
  /** A model with reasoning metadata and a catalog default effort. */
  effortModel: Object.freeze({
    model: 'fbtest-provider/fbtest-effort-model', provider: 'fbtest-provider', providerName: 'Fbtest Provider', name: 'Fbtest Effort Model',
    reasoningEfforts: Object.freeze(['low', 'medium', 'high']), defaultReasoningEffort: 'medium',
  }),
  /** A model without reasoning metadata: no efforts, no default. */
  plainModel: Object.freeze({ model: 'fbtest-provider/fbtest-plain-model', provider: 'fbtest-provider', providerName: 'Fbtest Provider', name: 'Fbtest Plain Model', reasoningEfforts: Object.freeze([]) }),
  /** A model of a second provider with efforts but no catalog default. */
  noDefaultModel: Object.freeze({ model: 'fbtest-other/fbtest-nodefault', provider: 'fbtest-other', providerName: 'Fbtest Other', name: 'Fbtest No Default', reasoningEfforts: Object.freeze(['fast']) }),
  defaultWithEffort: Object.freeze({ model: 'fbtest-provider/fbtest-effort-model', reasoningEffort: 'high' }),
  defaultWithoutEffort: Object.freeze({ model: 'fbtest-provider/fbtest-plain-model' }),
  unavailable: Object.freeze({ provider: 'fbtest-broken', providerName: 'Fbtest Broken' }),
  /** Two registry rows with one title (allowed) and distinct ids, one of them gone from disk. */
  workspaces: Object.freeze([
    Object.freeze({ workspaceId: 'fbtest-ws-1', title: 'fbtest same title', path: '/fbtest/ws-one', available: true }),
    Object.freeze({ workspaceId: 'fbtest-ws-2', title: 'fbtest same title', path: '/fbtest/ws-two', available: false }),
  ]),
  /**
   * SESSION-PRESETS: the mapped answers of the fake port's `presets.list()` ({id, name?, description?, default,
   * usable, plugins}): a named default with plugins, a bare one (no name, no description, no plugins), an unusable one.
   */
  presets: Object.freeze([
    Object.freeze({ id: 'fbtest-preset-main', name: 'Fbtest Main', description: 'The fbtest default preset.', default: true, usable: true, plugins: Object.freeze(['@fbtest/persona', 'fbtest-tools']) }),
    Object.freeze({ id: 'fbtest-preset-bare', default: false, usable: true, plugins: Object.freeze([]) }),
    Object.freeze({ id: 'fbtest-preset-broken', name: 'Fbtest Broken', default: false, usable: false, plugins: Object.freeze([]) }),
  ]),
  /** Undeclared arguments, one per partition: foreign word, another tool's argument, a would-be filter, falsy values. */
  extraArguments: Object.freeze([
    Object.freeze({ fbtestExtra: true }), Object.freeze({ limit: 1 }), Object.freeze({ workspaceId: 'fbtest-ws-1' }),
    Object.freeze({ model: 'fbtest-provider/fbtest-plain-model' }), Object.freeze({ provider: null }), Object.freeze({ '': '' }),
    Object.freeze({ preset: 'fbtest-preset-main' }),
  ]),
  /** Error text a failing port carries; it must never reach the caller. */
  secret: 'fbtest-discovery-secret-failure-text',
})

/**
 * SESSION-PRESETS tool-layer rows (presets-cases.mjs): session_start's optional preset. The two message
 * parts are the requirement's words ("same style as model/reasoningEffort"); the rest is fixture data.
 */
export const PRESETS = Object.freeze({
  emptyMessage: 'preset: expected a non-empty string',
  typeMessage: 'preset: expected string',
  wrongTypes: Object.freeze([5, null, true, Object.freeze(['fbtest-preset-main'])]),
  id: 'fbtest-preset-main',
  shortest: 'x',
  model: 'fbtest-provider/fbtest-effort-model',
  effort: 'high',
})

/** Text that must never appear in a tool result (README common oracle: no stack, no path). */
export const LEAK = Object.freeze({
  stackFrame: /\n\s+at\s/,
  repo: REPO,
})

/** Harness timing only. */
export const WAIT = Object.freeze({ ackMs: 10000 })

/** Owners of the rows C-TOOLS cannot run alone (Fishball's answer to Q2, 2026-11-14). */
export const LATER = Object.freeze({
  // C-WIRE-2: these rows need a real DSH domain, which this suite's tripwire domain deliberately is not; they
  // run on a real DSH in packages/dsh-connector/tests/interactions (suite dsh-connector.interactions) and wire/.
  firstCommit: 'covered by C-WIRE-2 on a real DSH: dsh-connector.interactions APR-01/04/06/07/08/10 (approvals), FLW-02/03/05 (questions); this suite keeps a tripwire domain (unit level)',
  domain: 'covered by C-WIRE-2 / C-WIRE on a real DSH: dsh-connector.wire PLAT-EP-02 4a, RDR-07 / PLAT-EP-02 5, dsh-connector.interactions MSG-09; this suite keeps a tripwire domain (unit level)',
  attention: 'U-ATTN (embed-ui.attention.* contributed through C-EXT when embed-UI is present)',
  settings: 'C-WIRE (the connector settings schema: no setting stops delegated items)',
})

/** X-SEC X-02 (C-WIRE-2): approval_answer admits K1 ANSWER_DECISIONS only, and no `question`. */
export const XSEC = Object.freeze({ id: 'X-SEC X-02', decisions: ANSWER_DECISIONS, ask: DECISION.ask, questionMember: 'question' })

/**
 * R-FIX-CONNECTOR review rows (review-x-cases.mjs, finding F02 of
 * .runtime/reports/review-x-dsh-connector.md: "an agent can operate only on sessions it manages").
 * Fixture data only; product words are K1's.
 */
export const REVIEW_X = Object.freeze({
  /** The awaited lookups a row can hold (the fake domain's gate names). */
  gate: Object.freeze({ describe: 'describe', deliver: 'deliver', stop: 'stop', read: 'read', attachment: 'attachment', prompts: 'prompts' }),
  /** What the fake domain records as executed. */
  effect: Object.freeze({ message: 'message', redirect: 'redirect', stop: 'stop', read: 'read', attachment: 'attachment', prompt: 'prompt' }),
  /** The management change while the lookup is held. */
  change: Object.freeze({ takeBack: 'take back', handOver: 'take back, then hand over to Q' }),
  /** RUNNING-SUBAGENTS amendment: the summary's direct subagents running now (none in these rows). */
  runningSubagents: 0,
  promptId: 'prm_fbtest_rx',
  attachmentId: 'fbtest-rx-attachment',
  mediaType: 'image/png',
  chunk: 'iVBORw0KGgo=',
  sha256: '0'.repeat(64),
  toolName: 'bash',
  /** A summary row's fields (K1 sessionSummary) for the fake describe. */
  title: 'fbtest rx title',
})
