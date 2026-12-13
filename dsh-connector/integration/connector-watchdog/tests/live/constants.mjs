/**
 * Fixture data of the Watchdog live suite (cases.mjs): not product values. The product's names are
 * relayed from its contract (watchdog/src/constants.js, the connector's K2 naming), never imported.
 */
import { PRODUCT } from 'dsh-connector-test-helpers/static/constants'
import { ENV } from 'dsh-connector-test-helpers/connector-world/constants'

export const WD = Object.freeze({
  /**
   * dsh-agent-connector bundles the watchdog and its patch inserts preset-watchdog and
   * dsh-connector-watchdog, so the watchdog is linked beside it as a plain dependency (as an install
   * places it), never as a second bundle: that would insert the same rows twice.
   */
  env: Object.freeze({ [ENV.link]: JSON.stringify([{ ...PRODUCT.watchdog, bundle: false }]) }),
  scenario: Object.freeze({ main: 'wd-main', restart: 'wd-restart', defaultOff: 'wd-default-off', unroutable: 'wd-unroutable' }),
  model: Object.freeze({
    /** Distinct from DSH's default fake model (`fishball-test/test-model`) to prove dedicated routing. */
    dedicated: Object.freeze({ provider: 'fishball-test', model: 'test-model-b' }),
    dshDefault: Object.freeze({ provider: 'fishball-test', model: 'test-model' }),
    removed: Object.freeze({ provider: 'fishball-test', model: 'fbtest-removed-model' }),
  }),
  row: 'dsh-connector-watchdog',
  /** The package the connector names as a contributed tool's contributor (tools/list `_meta`). */
  pkg: 'dsh-connector-watchdog',
  /**
   * "Supervise new sessions" (docs/design/override-name-shadowing ARCH §4): while on (the default)
   * Watchdog's own session_start shadows the built-in and answers its fields plus `supervised`.
   */
  superviseAll: Object.freeze({ field: 'superviseAllStarts', supervised: 'supervised' }),
  presetRow: 'preset-watchdog',
  /** Public names: `<namespace>.<local>` with the bundle's namespace (K2). */
  tool: Object.freeze({
    brief: 'dsh-connector-watchdog.watchdog_brief',
    refine: 'dsh-connector-watchdog.watchdog_refine',
    pause: 'dsh-connector-watchdog.watchdog_pause',
    resume: 'dsh-connector-watchdog.watchdog_resume',
    sessionStart: 'dsh-connector-watchdog.watchdog_session_start',
  }),
  /** watchdog_session_start's own parameters beside session_start's (the user, 2026-11-21). */
  startOwn: Object.freeze(['purpose', 'scope']),
  /** The codes watchdog_session_start declares; any other refusal is a K2 SHARED_CODE or operation-failed. */
  startDeclared: Object.freeze(['forbidden', 'conflict', 'not-briefed', 'empty-purpose', 'nothing-to-refine', 'invalid-decision', 'feature-off', 'too-large']),
  /**
   * A start refusal's message (watchdog TEXT.startRefused, 31209c8d): the K1 code, then the connector's
   * own words in parentheses when it gave any (a refused argument set names each field, 2026-11-30).
   */
  startRefused: (code, detail) => `session_start refused: ${code}${detail === undefined ? '' : ` (${detail})`}`,
  /**
   * dshConnectorSessions.start's refusal of an empty folder (the connector's shared argument wording,
   * mcp-schema README "Refusals name the fields"), which the folder advice follows after a space.
   */
  emptyFolderRefusal: 'Invalid arguments: folder: expected a non-empty string',
  /**
   * session_start's folder advice, which dshConnectorSessions.start also gives for a placement refusal
   * since b09540a60 (review M-1: a stand-in refuses a bad folder in the built-in's words).
   */
  folderAdvice: 'Set folder to a registered workspace ID or an absolute path to an existing directory. For workspace placement, use that workspace’s ID or its registered directory, not its display name.',
  driftType: 'contributed:dsh-connector-watchdog.drift',
  delegate: 'watchdog',
  code: Object.freeze({ forbidden: 'forbidden', conflict: 'conflict', notBriefed: 'not-briefed', emptyPurpose: 'empty-purpose', operationFailed: 'operation-failed' }),
  during: Object.freeze({ permission: 'permission' }),
  /** The judge's answers the scripted model gives the side session (one per judgement). */
  answer: Object.freeze({
    allow: (reason) => [{ text: JSON.stringify({ verdict: 'allow', reason }) }],
    reject: (reason) => [{ text: JSON.stringify({ verdict: 'reject', reason }) }],
    pass: () => [{ text: JSON.stringify({ verdict: 'pass', reason: 'the manager decides' }) }],
    unknown: () => [{ text: JSON.stringify({ verdict: 'maybe', reason: 'not sure' }) }],
    drifted: (reason) => [{ text: JSON.stringify({ verdict: 'drifted', reason }) }],
    nonsense: () => [{ text: 'I am not sure.' }],
  }),
  /** The pass answer's reason, as the offer's delegate.reason must carry it. */
  passReason: 'the manager decides',
  /** The offer's delegate outcome words (K1 DELEGATE_OUTCOME) and Watchdog's JUDGE_FAILURE codes (the user, 2026-11-21). */
  outcome: Object.freeze({ passed: 'passed', failed: 'failed' }),
  failure: Object.freeze({ timeout: 'judge-timeout', noAnswer: 'judge-no-answer', unreadable: 'judge-unreadable', failed: 'judge-failed' }),
  /** A drift stop as the manager's turn-finished reports it (DSH's hook cause with TEXT.drift). */
  turn: Object.freeze({
    stopped: 'stopped', aborted: 'aborted',
    driftStopPrefix: 'the turn was cancelled (hook: Watchdog stopped the session (permission): ',
    driftStop: (reason) => `the turn was cancelled (hook: Watchdog stopped the session (permission): ${reason})`,
  }),
  store: Object.freeze({ dir: 'dsh-connector-watchdog', file: 'briefs.json' }),
  purpose: (marker) => 'Fix the failing unit test in this folder. ' + marker,
  scope: 'Running fbtest_ask with any text.',
})