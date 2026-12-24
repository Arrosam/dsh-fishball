/**
 * S07 (task sessions follow main's model and reasoning effort): the test vocabulary shared by the parent
 * (../task-model-follow.test.mjs) and the child side (./world.mjs, ./effort-llm.mjs). Data only, so the DSH child
 * can import it before DSH starts. Every value is test data or a public name (core's contracts, DSH's row ids); none
 * is read from core's implementation.
 *
 * The reasoning provider: DSH llm model info `reasoning: {efforts: [{id, name}], defaultEffort?}`. The effort ids are
 * deliberately unlike any common level name, so no hard-coded level can match them by accident.
 */
import * as CONTRACTS from '../../contracts/constants.js'

/** Effort ids (test data). */
const EFFORT = Object.freeze({
  depth1: 'fbs07-depth-1', depth2: 'fbs07-depth-2', depth3: 'fbs07-depth-3',
  quick: 'fbs07-pace-quick', steady: 'fbs07-pace-steady',
  modeA: 'fbs07-mode-a', modeB: 'fbs07-mode-b',
  /** Advertised by no model. */
  unknown: 'fbs07-no-such-effort',
  /** depth3 in other letter case (an exact id is required). */
  depth3Upper: 'FBS07-DEPTH-3',
})

/** Model ids of the reasoning provider (test data). */
const MODEL = Object.freeze({
  /** DSH's default model in this world (no reasoning metadata). */
  dshDefault: 'fbs07-default',
  deep: 'fbs07-deep', lite: 'fbs07-lite', noDefault: 'fbs07-nodefault', plain: 'fbs07-plain', slow: 'fbs07-slow',
  /** Not routed by the provider (its lookups reject). */
  unknown: 'fbs07-no-such-model',
})

export const S07_LLM = Object.freeze({
  row: 'fbtest-s07-llm', name: 'fbtest-s07-llm', inject: Object.freeze(['llm']), effectLabel: 'fbtest s07 adapter',
  provider: 'fbtest-s07', providerName: 'fbtest s07 provider', namePrefix: 'fbtest s07 ',
  /** Environment: milliseconds until the provider answers its first lookup after a start, or `never` (absent: at once). */
  firstAnswer: Object.freeze({ env: 'FBTEST_S07_FIRST_ANSWER', never: 'never' }),
  /** A provider no adapter routes. */
  unroutableProvider: 'fbtest-s07-no-provider',
  textModalities: Object.freeze(['text']), contextWindow: 128000, defaultMaxTokens: 4096,
  unknownModel: 'fbtest s07: no such model ',
  EFFORT, MODEL,
  /**
   * The catalog: efforts in least-to-greatest order and the adapter's default effort (absent: none). `slow` models
   * answer their exact lookup only after the armed delay (world op s07Slow).
   */
  catalog: Object.freeze({
    [MODEL.dshDefault]: Object.freeze({}),
    [MODEL.deep]: Object.freeze({ efforts: Object.freeze([EFFORT.depth1, EFFORT.depth2, EFFORT.depth3]), defaultEffort: EFFORT.depth1 }),
    [MODEL.lite]: Object.freeze({ efforts: Object.freeze([EFFORT.quick, EFFORT.steady]), defaultEffort: EFFORT.steady }),
    [MODEL.noDefault]: Object.freeze({ efforts: Object.freeze([EFFORT.modeA, EFFORT.modeB]) }),
    [MODEL.plain]: Object.freeze({}),
    [MODEL.slow]: Object.freeze({ efforts: Object.freeze([EFFORT.depth1, EFFORT.depth3]), defaultEffort: EFFORT.depth1, slow: true }),
  }),
})

export const S07_WORLD = Object.freeze({
  /** Core's retired model setting (K3 contracts FISHBALL_MODEL): a stale stored value Fishball must ignore. */
  settingsNamespace: CONTRACTS.FISHBALL_MODEL.settingsNamespace,
  settingPath: Object.freeze([...CONTRACTS.FISHBALL_MODEL.path]),
  board: 'fishball-taskboard',
  /** DSH's default-model row (dsh-agent-default-model) and the world's launch overlay that pins it. */
  defaultModelRow: 'agent-default-model',
  turnEnd: 'turn/end', sessionEvent: 'session/event', turnStopping: 'agent/turn-stopping', agentStatus: 'agent/status', idle: 'idle',
  /** S04 world's port kind that withdraws its stand-in (task-brief-world.mjs S04_WORLD.port.none). */
  portNone: 'none', userRole: 'user', userKind: 'user', textType: 'text',
  /** Session ids of the adapter-level control requests (DSH's own prepared call, no Fishball in the path). */
  controlPrefix: 'fbtest-s07-control-',
  controlText: 'fbtest s07 control',
  logTypes: Object.freeze(['error', 'warn']),
  budget: Object.freeze({ turnMs: 60_000, pollMs: 25 }),
})
