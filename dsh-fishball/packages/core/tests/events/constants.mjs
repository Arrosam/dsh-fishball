/**
 * Vocabulary for the F-INTERCEPT cases (v3-tasks.md row F-INTERCEPT; .runtime/reports/v3-remaining-plan.md
 * W2): EVT-UC-02, EVT-UC-03, EVT-EP-03, EVT-EP-05, EVT-DT-02, EVT-DT-03, EVT-DT-04, EVT-ST-02.
 *
 * Every product value comes from a frozen contract module, never from an implementation:
 * - K1 `dsh-agent-connector/mcp-schema` (event types, tool names, offer ids, the events resource);
 * - K2 `dsh-agent-connector/tools` (the contributed-type prefix, through K1's re-export);
 * - K3 `packages/core/contracts/events.d.ts` (types only, so its three values are read from the
 *   declaration text: the default priority, the `fenced` code and the `disconnected` code).
 * - K3 `packages/core/contracts/constants.js`, for the values the user's decisions of 2026-11-14 name
 *   (`PRESENT_RETRY`, `TEXT.presentGivenUp`, `REASON.presentGivenUp`, `STATE`, `MESSAGE.idPrefix`); read,
 *   never re-typed (see CORE). K1's values above live in K1 `mcp-schema/constants.js`.
 * DSH's own vocabulary (session-log event kinds, the cancel causes) is the installed SDK's. The rest is
 * fixture data (plugin ids, markers) and harness timing, which are not product values.
 */
import fs from 'node:fs'
import path from 'node:path'
import { CONTRIBUTED_TYPE_PREFIX, EVENT_TYPE, LINK_REFUSAL, TOOL } from 'fishball-test-helpers/connector-contract/mcp-schema'
// A namespace import: a value the product has not exported yet fails the cases that use it, with a
// reason, instead of failing this whole file at module link time (test-first).
import * as EVENTS_CONSTANTS from '../../contracts/constants.js'
import { SOURCE, eventMessageId, keyOf } from '../support/targets-oracle.mjs'

export { CONTRIBUTED_TYPE_PREFIX, EVENT_TYPE, LINK_REFUSAL, SOURCE, TOOL, keyOf }

/** fishball-core's folder (tests/events/ is two levels below it). */
const PACKAGE_DIR = path.join(import.meta.dirname, '..', '..')

/** The F-INTERCEPT "Owns" folder. FBTEST_F_INTERCEPT_ENTRY moves the entry (another checkout). */
export const SUBJECT = Object.freeze({
  dir: path.join(PACKAGE_DIR, 'src', 'events'),
  entry: process.env.FBTEST_F_INTERCEPT_ENTRY ?? path.join(PACKAGE_DIR, 'src', 'events', 'index.js'),
  /** A factory export found by meaning when the module has more than one function export. */
  factoryName: /^create.*(?:event|intercept)/i,
})

/** K3's declaration file for the interception service. */
const EVENTS_DTS = path.join(PACKAGE_DIR, 'contracts', 'events.d.ts')
const read = () => fs.readFileSync(EVENTS_DTS, 'utf8')
const pick = (pattern, what) => {
  const m = pattern.exec(read())
  if (!m) throw new Error(`K3 events.d.ts states no ${what}`)
  return m[1]
}
/**
 * The three K3 values the cases need: "`priority` … (default 0)", the `fenced` literal of
 * `CommitResult`, and the `disconnected` code a rejected `send` resolves to.
 */
export const K3 = Object.freeze({
  get defaultPriority() { return Number(pick(/`priority`[^()]*\(default (-?\d+)\)/, 'default priority')) },
  get fenced() { return pick(/type CommitResult\s*=[^\n]*code:\s*'([^']+)'/, 'fenced code') },
  get disconnected() { return pick(/rejected `send` resolves `\{ok: false, code: '([^']+)'\}`/, 'disconnected code') },
  /** R-INT-01: the controller's members, exactly (K3 "It has exactly these three members"). */
  controller: Object.freeze(['accept', 'commit', 'release']),
})

/** One named export of the events module's constants.js, or a clear failure when it is missing. */
const coreValue = (name) => {
  const value = EVENTS_CONSTANTS[name]
  if (value === undefined) throw new Error(`packages/core/contracts/constants.js exports no ${name} (decision 2026-11-14)`)
  return value
}
/**
 * The user's decisions 2026-11-14 3 and 4 name these values in the events module's constants.js:
 * the presenter retry schedule, the give-up notice and its log reason, and the ledger's admitted state.
 */
export const CORE = Object.freeze({
  /** `{attempts, backoffMs, backoffFactor}` (decision 3). */
  get presentRetry() { return coreValue('PRESENT_RETRY') },
  /** The notice text Fishball gets for a given-up event (decision 3). */
  presentGivenUp: (eventId, type) => coreValue('TEXT').presentGivenUp(eventId, type),
  get presentGivenUpReason() { return coreValue('REASON').presentGivenUp },
  /** The acceptance ledger's state of an admitted event (decision 4). */
  get admitted() { return coreValue('STATE').admitted },
  /** The ledger's discarded state and the user-stopped reason (R-FIX-CORE F11: neither may appear). */
  get discarded() { return coreValue('STATE').discarded },
  get userStopped() { return coreValue('REASON').userStopped },
  /** REASON.sendNotDelivered: a commit that never reached the connector goes to Fishball (R-FIX-CORE F14). */
  get sendNotDelivered() { return coreValue('REASON').sendNotDelivered },
  /** The acceptance ledger's state of an interceptor record whose commit began (K3 `committing`). */
  get committing() { return coreValue('STATE').committing },
  /** Every acceptance-ledger state, to read a record's state without knowing its field (decision 4). */
  get states() { return Object.values(coreValue('STATE')) },
  /**
   * The id of the DSH inbox message core hands Fishball for `eventId` of `source` (decision 4, row
   * 11e). MULTI-0 (`TARGETS.key`, README "Local keys") replaced `fbe_<eventId>` with `fbe_` +
   * base64url of the event tuple, so two targets' equal ids never dedupe (wire/targets-oracle.mjs).
   */
  messageId: (eventId, source = SOURCE.a) => eventMessageId(source, eventId),
  /** `{domain, table}`: where the acceptance ledger lives in dsh-storage-domain, to read a record (row 11e). */
  get ledger() { return coreValue('LEDGER') },
})

/** DSH's own session-log vocabulary (installed SDK; observed through its public persistence). */
export const DSH = Object.freeze({
  userMessage: 'user/message',
  turnStart: 'turn/start',
  /** dsh-llm's message source kind of the user's own message (core's messages carry another). */
  userSource: 'user',
  /** The source kind of core's event messages (MESSAGE.sourceKind at the base; relayed 2026-11-21 for batches). */
  eventSource: 'fishball-event',
  turnEnd: 'turn/end',
  preStep: 'agent/pre-step',
  /** dsh-agent `PreStepDecision` kind of a step that enters with its (possibly replaced) messages. */
  enterStep: 'enter',
  /** dsh-agent's live notice of an agent's status change (`idle` ⇄ `running`). */
  agentStatus: 'agent/status',
  running: 'running',
  /** dsh-agent's live notice that a turn took a pending message, `{agent, message, turn}`. */
  inboxClaimed: 'agent/inbox/claimed',
  /** Each appended session event, `(session, event)`, on the agent's context. */
  sessionEvent: 'session/event',
  /** dsh-agent's durable inbox mutation (`data.inserted` holds the messages it queued). */
  inboxSpliced: 'agent/inbox/spliced',
  /** The closer resume appends for a turn a crash interrupted (DSH's crash notice). */
  interrupted: 'interrupted',
  userCancel: Object.freeze({ kind: 'user' }),
  /** dsh-session `AgentCancelCause` variants other than the user's Stop. */
  parentCancel: Object.freeze({ kind: 'parent' }),
  hookCancel: Object.freeze({ kind: 'hook', reason: 'fbtest-hook' }),
  disposedCancel: Object.freeze({ kind: 'disposed' }),
  /** dsh-agent `PreStepDecision` that rejects the step: the turn ends `blocked`. */
  rejectStep: Object.freeze({ kind: 'reject' }),
  /** `turn/end` reason kinds (dsh-session `TurnEndReasonMap`). */
  ended: Object.freeze({ aborted: 'aborted', error: 'error', blocked: 'blocked' }),
  idle: 'idle',
  /** cordis's logger type of a warning. */
  warn: 'warn',
  sdkPlugins: Object.freeze([
    'dsh-session-data-persisted', 'dsh-session-store', 'dsh-session-projection', 'dsh-agent',
    'dsh-system-prompt', 'dsh-tools', 'dsh-llm', 'dsh-storage',
  ]),
  executor: 'dsh-tool-registry-native',
  storageJson: 'dsh-storage-json',
  storageDomain: 'dsh-storage-domain',
  persistence: 'dsh-session-persistence-jsonl',
  checkpoint: 'dsh-session-checkpoint-policy',
  agentLoop: 'dsh-agent-loop',
  cordis: 'cordis',
  llm: 'dsh-llm',
  /** cordis LoggerLevel.DEBUG: the exporter takes every level, so nothing core logs is missed. */
  allLevels: 3,
})

/**
 * How the turn that claimed an event ended before admitting it (decision 2026-11-14 1): the
 * dsh-session `turn/end` reason DSH writes for each way a row ends that turn.
 */
export const CLAIM_END_REASON = Object.freeze({
  stop: Object.freeze({ kind: DSH.ended.aborted, reason: DSH.userCancel }),
  parent: Object.freeze({ kind: DSH.ended.aborted, reason: DSH.parentCancel }),
  hook: Object.freeze({ kind: DSH.ended.aborted, reason: DSH.hookCancel }),
  disposed: Object.freeze({ kind: DSH.ended.aborted, reason: DSH.disposedCancel }),
  error: Object.freeze({ kind: DSH.ended.error }),
  blocked: Object.freeze({ kind: DSH.ended.blocked }),
})

/** Fixture data: not product values. */
export const FIXTURE = Object.freeze({
  pluginX: 'fbtest-x',
  pluginY: 'fbtest-y',
  fishballSession: 'fbtest-fishball',
  /** The session the Fishball agent moves to when its session is replaced (decision 2026-11-14 4). */
  replacementSession: 'fbtest-fishball-2',
  otherSession: 'fbtest-other',
  watchedSession: 'fbtest-s1',
  provider: 'fbtest-fake',
  model: 'fbtest-fake',
  /** EVT-UC-02's own example type, `contributed:demo.ping`. */
  contributed: 'demo.ping',
  namespace: 'demo',
  contributedEvent: 'ping',
  generation: 'fbtest-gen-1',
  marker: 'FBTEST-EVT-',
  secret: 'FBTEST-SECRET-',
  busyId: 'fbtest-busy',
  busyText: 'FBTEST-BUSY long user task',
  laterId: 'fbtest-later',
  laterText: 'FBTEST-LATER next user turn',
  /** The user's ordinary message that wakes Fishball right after a restart (row 11e). */
  userId: 'fbtest-user',
  userText: 'FBTEST-USER ordinary message after the restart',
  otherText: 'FBTEST-OTHER side session turn',
  answer: 'fbtest-answer',
  modelText: 'fbtest ok',
  fault: 'fbtest: injected fault',
  logSuffix: '.jsonl',
  files: Object.freeze({ connector: 'connector.json', connectorB: 'connector-b.json', retired: 'retired-cut.json', model: 'model.jsonl', interceptor: 'interceptor.jsonl', window: 'window.json', created: 'created', domain: 'domain', sessions: 'sessions' }),
  tempPrefix: 'fbtest-f-intercept-',
  /** The fake link's answer to an ack core sent for another target's source (MULTI-1 harness word). */
  misroutedAck: 'fbtest-misrouted-ack',
  /** WAKE-BATCH payload data (K1 vocabularies: SETTLEMENT_OUTCOME, SETTLED_BY, RETIREMENT_REASON; requirement 7's outcome words). */
  outcome: Object.freeze({ completed: 'completed', stopped: 'stopped' }),
  settled: Object.freeze({ outcome: 'allowed', by: 'user' }),
  retired: 'withdrawn',
})

/**
 * WAKE-BATCH (the user-approved design relayed 2026-11-21): core's `WAKE` contract value
 * (`packages/core/contracts/constants.js`), read when a case runs so a missing export fails that case.
 * `{class: {wake, silent}, defaults: {quietWindowSeconds, maxBatch, classes}, setting: {…}}`.
 */
export const WAKE_CONTRACT = Object.freeze({
  get value() { return coreValue('WAKE') },
  /** The warning a max-batch flush carries (`TEXT.batchLimit(n)`, contains n). */
  batchLimit: (n) => coreValue('TEXT').batchLimit(n),
  /** `createEvents`'s `batching` for the pre-batching suites: the defaults with a 0 s window. Undefined before WAKE exists. */
  get immediate() { const wake = EVENTS_CONSTANTS.WAKE; return wake === undefined ? undefined : { ...wake.defaults, classes: { ...wake.defaults.classes }, quietWindowSeconds: 0 } },
  /**
   * A mutable wake config for a row (`batching()` returns this one object, read at each event, so a
   * row may change it live): the required defaults (WAKE_REQUIRED) unless overridden.
   */
  config(overrides = {}) {
    const { wake, silent } = coreValue('WAKE').class
    const classes = Object.fromEntries([...[...WAKE_REQUIRED.wake, WAKE_REQUIRED.drift].map((type) => [type, wake]), ...WAKE_REQUIRED.silent.map((type) => [type, silent])])
    return { quietWindowSeconds: WAKE_REQUIRED.quietWindowSeconds, maxBatch: WAKE_REQUIRED.maxBatch, classes, ...overrides }
  },
})

/** Harness waits only; never a product oracle. */
export const WAIT = Object.freeze({
  settleMs: 20000, quietMs: 800, pollMs: 25, childMs: 90000, testMs: 180000,
  /** Event-loop turns (setImmediate) given to a settled handler's tail before an unhandled rejection is ruled out. */
  immediateTurns: 5,
})

/**
 * WAKE-BATCH requirement values (the user-approved design, items 1–4), restated here as the
 * oracle the product's `WAKE.defaults` must equal; the event-type words are K1's.
 */
export const WAKE_REQUIRED = Object.freeze({
  quietWindowSeconds: 10,
  maxBatch: 20,
  /** Item 1: the watchdog's contributed drift event, a WAKE type by default. */
  drift: CONTRIBUTED_TYPE_PREFIX + 'dsh-connector-watchdog.drift',
  wake: Object.freeze([EVENT_TYPE.permission, EVENT_TYPE.question, EVENT_TYPE.planReview, EVENT_TYPE.turnFinished, EVENT_TYPE.handover, EVENT_TYPE.takeback, EVENT_TYPE.message, EVENT_TYPE.notice, EVENT_TYPE.ask]),
  silent: Object.freeze([EVENT_TYPE.state, EVENT_TYPE.settlement, EVENT_TYPE.retirement]),
  /** Item 4: the settings' bounds (whole numbers). */
  minQuietWindowSeconds: 0,
  minMaxBatch: 1,
  msPerSecond: 1000,
})
/** `seconds` of the quiet window in milliseconds (the fake clock's unit). */
export const wakeMs = (seconds) => seconds * WAKE_REQUIRED.msPerSecond

/** Node's process events a case listens to. */
export const PROCESS_EVENT = Object.freeze({ unhandledRejection: 'unhandledRejection' })
