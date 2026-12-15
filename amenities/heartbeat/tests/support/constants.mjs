/**
 * Oracle values of the fishball-heartbeat suites, taken only from the requirements the lead relayed
 * (the user's words plus the derived row contract, the refinements of 2026-11-21/22 and the review
 * fixes of 2026-12-05): a turn that entered no step is neutral; plain setTimeout; remaining <= 0 is
 * overdue; work messages (user, fishball-event, schedule) make a turn real; D4 of the wake prompt optimization (the
 * lead, 2026-12-08): a turn that admitted another plugin's notice (task board wake, undecided-request reminder) but
 * no work message and made no tool call does not reset the count (+1 when it also admitted a heartbeat notice, else
 * unchanged) and still moves the anchor to its end; such a turn with a tool call, or any work turn, resets it;
 * focus is an optional untyped field; a timer firing more than 5000 ms late is dropped with a
 * warning; the armed delay is capped at the interval. The package's modules are imported only
 * through their exported contracts (index.js, src/focus.js, src/turns.js, src/live-settings.js).
 */
import path from 'node:path'

/** This package's folder (tests/support/ is two levels below it). */
const PACKAGE_DIR = path.join(import.meta.dirname, '..', '..')
const src = (file) => path.join(PACKAGE_DIR, 'src', file)

/** Freezes `value` and everything reachable from it: every vocabulary below is read-only data. */
function frozen(value) {
  if (value !== null && typeof value === 'object') for (const child of Object.values(value)) frozen(child)
  return Object.freeze(value)
}

/**
 * The current DSH's packages the worlds are built from (read only, through fishball-test-helpers/dsh
 * importDsh: they are the host, not packages of this repository), and their vocabulary.
 */
export const DSH = frozen({
  cordis: 'cordis',
  loader: 'cordis-plugin-loader',
  session: 'dsh-session',
  store: 'dsh-session-store',
  data: 'dsh-session-data',
  llm: 'dsh-llm',
  schemastery: 'schemastery',
  /** The atomic writer the focus store uses by default (writeFileAtomic). */
  atomicWrite: 'dsh-atomic-write',
  /** A loader row naming a built-in plugin. */
  builtinPrefix: 'cordis:',
  /** cordis LoggerLevel.DEBUG: the exporter takes every level, so no line is missed. */
  allLevels: 3,
  /** cordis FiberState.ACTIVE (the enum is not exported). */
  fiberActive: 2,
  warn: 'warn',
  /** Logger types a failure may be logged at. */
  problemLevels: ['warn', 'error'],
  services: { tools: 'tools', profileContext: 'profileContext', instance: 'fishballInstance', appReady: 'appReady' },
  event: { turnStart: 'turn/start', stepStart: 'step/start', stepEnd: 'step/end', userMessage: 'user/message', toolCall: 'tool/call', turnEnd: 'turn/end', inboxSpliced: 'agent/inbox/spliced' },
  /** dsh-agent-loop's pending-input lists: inject/steer splice into next-step, followup into next-turn. */
  inbox: { nextStep: 'next-step', nextTurn: 'next-turn' },
  /** Surface placement every user/message append needs (dsh-session SurfaceIntent). */
  surface: { surfaceOp: 'append' },
  textBlock: 'text',
  /** TurnEndReason values; the contract says the reason never matters. */
  endReason: {
    completed: { kind: 'completed' },
    aborted: { kind: 'aborted', reason: { kind: 'legacy' } },
  },
})

const PLUGIN_ID = 'fishball-heartbeat'

/** The row's public contract. */
export const HEARTBEAT = frozen({
  name: PLUGIN_ID,
  /** Its own package since the amenities split (the user, 2026-11-21). */
  entry: path.join(PACKAGE_DIR, 'index.js'),
  /** The exported modules the suites read directly. */
  module: { focus: src('focus.js'), turns: src('turns.js'), liveSettings: src('live-settings.js') },
  /** fishballInstance.apiVersion the row attaches to; any other reads as missing. */
  apiVersion: 2,
  olderApiVersion: 1,
  coreMissing: 'fishball-core-missing',
  /** <home>/fishball-heartbeat/focus.json holds the saved focus as JSON {v: 1, focus: string}. */
  storeDir: PLUGIN_ID,
  storeFile: 'focus.json',
  storeVersion: 1,
  /** The heartbeat text without a focus, and the log line of an unreadable focus file (the lead's wording). */
  noFocusText: 'No focus was set',
  focusUnreadableLog: 'heartbeat focus could not be read (',
  tool: 'heartbeat_focus',
  argument: 'focus',
  code: { notManager: 'not-manager', invalidInput: 'invalid-input', focusUnavailable: 'focus-unavailable' },
  config: { interval: 'intervalSeconds', max: 'maxConsecutive' },
  /** intervalSeconds 1 … 2147483 (setTimeout's limit in seconds); maxConsecutive >= 1. */
  limit: { intervalMin: 1, intervalMax: 2_147_483, maxMin: 1, focusCodePoints: 2000 },
  /** A heartbeat whose timer fires more than this after (turn end + interval) is dropped. */
  lateToleranceMs: 5000,
  /** dsh-tools' defineTool refusal of non-object arguments, thrown before execute runs. */
  argsErrorCode: 'INVALID_ARGS',
  notice: { pluginId: PLUGIN_ID, wake: true },
})

/**
 * R2/R3 of the amenities' settings pages (the lead, 2026-11-22): the heartbeat's two settings are
 * volatile and keep their type, bounds and descriptions; a live change re-applies the row without
 * remounting it.
 */
export const LIVE = frozen({
  fields: [
    { name: 'intervalSeconds', type: 'number', step: 1, min: 1, max: 2_147_483, absent: ['default'], description: 'Seconds without any Fishball turn before a heartbeat turn is sent. Set it below your model\'s cache lifetime. Leave empty to turn heartbeats off.' },
    { name: 'maxConsecutive', type: 'number', step: 1, min: 1, absent: ['default', 'max'], description: 'Heartbeat turns allowed in a row with no other turn between them; after that the cache is left to cool until the next real turn. Leave empty to turn heartbeats off.' },
  ],
  /** The compaction threshold: in the schema, not one of the two timer fields. */
  optionalField: 'compactThresholdTokens',
})

/** user/message sources (decision-table conditions). */
export const SOURCE = frozen({
  user: { kind: 'user' },
  heartbeat: { kind: 'fishball-notice', form: 'plugin', pluginId: PLUGIN_ID },
  /** Another plugin's notice: not a heartbeat. */
  otherPlugin: { kind: 'fishball-notice', form: 'plugin', pluginId: 'fbtest-other-plugin' },
  /** fishball-core's undecided-request reminder (another plugin's notice, D4). */
  pendingReminder: { kind: 'fishball-notice', form: 'plugin', pluginId: 'fishball-core-pending-requests' },
  /** core's event batch (one Fishball turn per batch; packages/core/contracts FISHBALL_EVENT sourceKind). */
  fishballEvent: { kind: 'fishball-event', events: [{ key: 'fbtest-key-1', eventId: 'fbtest-event-1', type: 'fbtest.event', targetId: 'fbtest-target' }] },
  /** core's reminders. */
  schedule: { kind: 'schedule' },
  /** fishball-taskboard's reminder, which it injects right after every compaction/end (the incident of 2026-11-22). */
  taskboard: { kind: 'fishball-notice', form: 'plugin', pluginId: 'fishball-taskboard' },
  /** meow-memory's own turn (its 'dream'): no work kind, so a step admitting only it is real. */
  meowDream: { kind: 'plugin:meow-memory' },
  /** Injected contexts: they decide nothing. */
  runtimeContext: { kind: 'runtime-context' },
  timeContext: { kind: 'time-context' },
})

/** Turn shapes: the sources a turn admits inside its step; `empty` enters no step (neutral). */
export const TURN = frozen({
  real: [SOURCE.user],
  heartbeat: [SOURCE.heartbeat],
  mixed: [SOURCE.heartbeat, SOURCE.user],
  fishballEvent: [SOURCE.fishballEvent],
  heartbeatAndOther: [SOURCE.heartbeat, SOURCE.otherPlugin],
  heartbeatAndEvent: [SOURCE.heartbeat, SOURCE.fishballEvent],
  heartbeatAndSchedule: [SOURCE.heartbeat, SOURCE.schedule],
  heartbeatAndContexts: [SOURCE.runtimeContext, SOURCE.heartbeat, SOURCE.timeContext],
  /** D4: other plugins' notices with no heartbeat notice and no work message. */
  boardWake: [SOURCE.taskboard],
  reminderOnly: [SOURCE.pendingReminder],
  boardAndReminder: [SOURCE.taskboard, SOURCE.pendingReminder],
  boardAndContexts: [SOURCE.runtimeContext, SOURCE.taskboard, SOURCE.timeContext],
  /** D4: another plugin's notice beside a work message. */
  boardAndUser: [SOURCE.taskboard, SOURCE.user],
  boardAndEvent: [SOURCE.taskboard, SOURCE.fishballEvent],
  reminderAndSchedule: [SOURCE.pendingReminder, SOURCE.schedule],
  /** D4: a heartbeat notice beside another plugin's notice. */
  heartbeatAndBoard: [SOURCE.heartbeat, SOURCE.taskboard],
  meowDream: [SOURCE.meowDream],
  /** A step with no user/message at all: "neither", so real. */
  stepOnly: [],
  empty: null,
})

export const TIME = frozen({
  secondMs: 1000,
  /** A fixed start for the fake clock (2026-11-20T00:00:00Z). */
  epochMs: Date.UTC(2026, 10, 20),
  /** The interval most cases use, and how long "silence" is watched (many intervals). */
  intervalSeconds: 60,
  silenceIntervals: 10,
})

/** Fixture data; every value is a test value, not a product one. */
export const FIXTURE = frozen({
  tempPrefix: 'fbtest-heartbeat-',
  homeDir: 'dsh-home',
  profileName: 'fishball',
  callIdPrefix: 'fbtest-call-',
  /** D4: the one tool call a turn under test makes (a board tool Fishball calls), and its raw arguments. */
  toolName: 'taskboard_update',
  toolArguments: '{}',
  rejectMessage: 'fbtest notify refused',
  writeRejectMessage: 'fbtest focus write refused',
  /** Two focus writes racing for one file, and a third for another home. */
  olderFocus: 'fbtest-focus-old',
  newerFocus: 'fbtest-focus-new',
  otherHome: 'fbtest-other-home',
  focus: 'fbtest-focus: check managed sessions A and B',
  otherFocus: 'fbtest-focus-2: review the board',
  padded: '  fbtest-padded focus \n',
  blank: ' \n\t ',
  /** One astral code point (two UTF-16 units): lengths count code points. */
  astral: '\u{1F41F}',
  ascii: 'x',
  /** Object arguments the tool itself must refuse with a returned invalid-input. */
  invalidArgs: [
    { label: 'no focus', args: {} },
    { label: 'numeric focus', args: { focus: 5 } },
    { label: 'null focus', args: { focus: null } },
    { label: 'array focus', args: { focus: ['a'] } },
    { label: 'extra intervalSeconds', args: { focus: 'a', intervalSeconds: 1 } },
    { label: 'extra maxConsecutive', args: { focus: 'a', maxConsecutive: 99 } },
    { label: 'extra unknown key', args: { focus: 'a', fbtest: true } },
  ],
  /** Non-object arguments: defineTool may throw ToolArgsError before the tool runs (accepted), or the tool returns invalid-input. */
  nonObjectArgs: [
    { label: 'null arguments', args: null },
    { label: 'array arguments', args: ['a'] },
    { label: 'string arguments', args: 'a' },
  ],
  /** A non-turn record in the manager log: an event core holds but has not delivered yet. */
  pendingRecord: 'plugin:fbtest/event-pending',
  meterMessage: 'fbtest token meter failure',
  meterCode: 'FBTEST_METER',
  compactionMessage: 'fbtest compaction failure',
  shadowedTokens: 100,
  /** The compaction/summary and checkpoint message the fake engine writes, as dsh-compaction-basic does. */
  compactionProvider: 'fbtest-provider',
  compactionModel: 'fbtest-model',
  checkpointText: 'fbtest compaction summary',
  /** The command id /compact records on its compaction (sourceCommandId). */
  commandId: 'fbtest-command-compact',
  /** Suffix of a compactionId no start in the log carries. */
  otherCompactionId: 'unmatched',
})

/**
 * Compaction on cooling (the user's requirement of 2026-11-21, relayed by the lead): when the
 * heartbeat gives up warming the cache it measures Fishball's context (tokenMeter.measure(session)
 * .totalTokens) and, strictly above compactThresholdTokens (a natural number, default 256000, row
 * config only), compacts it once per cooling through compactNow(agent, signal) of the engine read
 * as agentPresets.serviceFor(agent, 'compaction'), else the host-plane 'compaction' service.
 */
export const COMPACT = frozen({
  config: 'compactThresholdTokens',
  defaultThreshold: 256_000,
  services: { tokenMeter: 'tokenMeter', compaction: 'compaction', agentPresets: 'agentPresets' },
  meter: { present: 'present', absent: 'absent', throws: 'throws' },
  /** What the fake compactNow does: commit a compaction, find nothing, reject, throw at once, or wait for abort. */
  result: { compacted: 'compacted', nothing: 'nothing', reject: 'reject', throws: 'throws', hang: 'hang' },
  provider: { preset: 'preset', host: 'host' },
  /** dsh-compaction ManualCompactionError and one of its codes. */
  errorName: 'ManualCompactionError',
  errorCode: 'summary',
  baselineKind: 'estimated',
  event: { start: 'compaction/start', summary: 'compaction/summary', end: 'compaction/end' },
  /** dsh-compaction's checkpoint message source kind (COMPACT_CHECKPOINT_MARKER). */
  checkpointKind: 'compact-checkpoint',
  idPrefix: 'fbtest-compaction-',
})

/**
 * The live-settings fixture row (R1, relayed by the lead on 2026-11-22, and DSH's own Loader
 * contract: a volatile-only config change commits into the running references and emits
 * 'loader/volatile-update'): one bounded volatile number, one volatile string, one ordinary string.
 */
export const LIVE_ROW = frozen({
  name: 'fbtest-live-row',
  other: 'fbtest-live-other',
  min: 1,
  max: 10,
  initial: 3,
  next: 7,
  label: 'fbtest-label',
  ordinary: 'fbtest-ordinary',
  ordinaryDefault: 'fbtest-default',
  failMarker: 9,
  asyncFailure: 'fbtest async first run',
  rerunFailure: 'fbtest async re-run failure',
})

export const WAIT = frozen({
  testMs: 60_000,
  /** Real time given to the row's async work before "nothing happened" is concluded. */
  settleMs: 60,
  untilMs: 5_000,
  /** The live-settings fixture row: spin rounds, and real time for an async body. */
  settleRounds: 40,
  asyncBodyMs: 20,
})
