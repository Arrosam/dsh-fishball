/**
 * The booted world's harness: the fake core's names and vocabulary (CORE), the fake targets, DSH's vocabulary, unique
 * test data and harness timing. Test data and timing only; never an oracle of the board.
 */

/** CORE: the fake core's names (its row, service, apiVersion) and the K1/K3 vocabulary it serves. */
export const FAKE_CORE = Object.freeze({
  row: 'fbtest-fake-core', service: 'fishballInstance', apiVersion: 2, apiVersionEnv: 'FBTEST_CORE_API_VERSION', stateKey: '__fbtestTaskScopesCore',
  managerEnv: 'FBTEST_FAKE_CORE_MANAGER',
  admitted: 'admitted', discarded: 'discarded', separator: '\n',
  receipt: Object.freeze({ queued: 'queued', held: 'held', duplicate: 'duplicate' }),
  noticeSource: Object.freeze({ kind: 'fishball-notice', form: 'plugin' }),
  sessionsList: 'sessions_list', unknownTarget: 'unknown-target', disconnected: 'disconnected',
  /** C §4 Drop: the per-target bridge operations the host calls, in this order, and the fake's answers (test data). */
  sessionStop: 'session_stop', sessionRelease: 'session_release',
  sessionOps: Object.freeze(['session_stop', 'session_release']),
  opAnswer: Object.freeze({ ok: 'ok', refuse: 'refuse', throw: 'throw', hold: 'hold' }),
  /** A failed inventory read of a connected target (test data, ext.mjs coreListFail): sessions_list throws or answers ok false. */
  listFail: Object.freeze({ throw: 'throw', refuse: 'refuse' }), listThrown: 'fbtest sessions_list threw', listRefused: 'fbtest-list-refused',
  opRefused: 'fbtest-op-refused', opThrown: 'fbtest bridge threw on ',
  targetsVersion: 1, turnFinished: 'turn-finished', outcome: Object.freeze({ completed: 'completed', stopped: 'stopped' }),
  workPurpose: 'work', textBlock: 'text', topic: 'fishball-taskboard',
  /** ext.mjs coreWatch: which provider's onChange calls are counted. */
  watch: Object.freeze({ waiting: 'waiting', topic: 'topic' }),
  targetState: Object.freeze({ connected: 'connected', failed: 'failed' }),
  /** Test data the fake fills an event with; "fishball" names core's ordinary delivery. */
  /** CORE manager/service.js ExtensionError code a closed notice path throws. */
  refused: 'closed',
  mailbox: 'mbx-fbtest', assignment: 'asg-fbtest', digest: 'digest-fbtest', fishball: 'fishball', frameUrl: 'http://127.0.0.1/api/fishball/page/events',
  /**
   * CORE manager.ownerInputBlocks (T04): how the fake answers (ext.mjs coreOwnerInput). `contract` restates the
   * contract over the session's real events; `answer` resolves the case's blocks (a stand-in for core admitting a card
   * answer with attachments); `throw` throws synchronously; `reject` answers a rejected promise. `noMemberEnv` set
   * boots a core without the member at all. Test data and harness switches only.
   */
  ownerInput: Object.freeze({ contract: 'contract', answer: 'answer', throw: 'throw', reject: 'reject' }),
  ownerInputThrown: 'fbtest ownerInputBlocks failed', ownerInputNoMemberEnv: 'FBTEST_FAKE_CORE_NO_OWNER_INPUT',
  /**
   * CORE S02/S03 (contracts/index.d.ts SessionIdentity, taskTools, taskPort): the setup roles, and the switch that boots
   * a core offering registerTaskSetup, taskTools and taskPort (unset: a core without them). Harness switch only.
   */
  role: Object.freeze({ main: 'main', task: 'task', project: 'project' }), taskRolesEnv: 'FBTEST_FAKE_CORE_TASK_ROLES', portHeld: 'fbtest a task port is already held',
  /** CORE L02 boardQueue.enqueueForTask: its WakeRefusal codes (contracts WAKE_REFUSAL) and the task lane's target kind (Q03). */
  wake: Object.freeze({ invalid: 'wake-invalid', unavailable: 'wake-unavailable', taskLane: 'task' }),
})
/** Test data: the targets and remote sessions the fake connector reports. */
export const TARGET = Object.freeze({
  a: Object.freeze({ targetId: 't-fbtestaaaaaaaaaaaa', endpointEpoch: 'e-fbtestaaaaaaaaaaaa', name: 'fbtest-dsh-a' }),
  b: Object.freeze({ targetId: 't-fbtestbbbbbbbbbbbb', endpointEpoch: 'e-fbtestbbbbbbbbbbbb', name: 'fbtest-dsh-b' }),
})
/** DSH: the world's scripted provider/model (fishball-test-helpers/fake-llm FAKE) and DSH's user cancel. */
export const MODEL = Object.freeze({ provider: 'fishball-test', model: 'test-model' })
export const DSH = Object.freeze({ sessionEvent: 'session/event', turnStart: 'turn/start', userKind: 'user', textBlock: 'text', turnEnd: 'turn/end', userMessage: 'user/message', toolCall: 'tool/call', toolResult: 'tool/result', storagesDir: 'storages', json: '.json' })
/** Test data. */
let counter = 0
/** A per-process unique suffix of test data (owner.mjs and judge.mjs build their own data with it). */
export const unique = () => Date.now().toString(36) + '-' + (++counter)
export const FIXTURE = Object.freeze({
  title: (label) => 'fbtest ' + label + ' ' + unique(),
  remoteSession: () => 'session-fbtest-remote-' + unique(),
  remoteTitle: 'fbtest worker',
  reportText: (label) => 'fbtest report ' + label + ' ' + unique(),
  emptyText: '', prose: 'fbtest not json',
  eventId: () => 'evt-fbtest-' + unique(),
  turnId: () => 'turn-fbtest-' + unique(),
  /** CORE ask-card.d.ts: an open managed question card of the manager. */
  questionCard: (sessionId) => ({ kind: 'question', cardId: 'fbtest-card-' + unique(), handle: 'fbtest-handle-' + unique(), sessionId, questions: [], askedAt: Date.now(), state: 'open' }),
  tz: 'Pacific/Auckland', badTz: 'Not/AZone',
  /** A well-formed task id no board holds (unknown-task rows). */
  oldId: (n) => 't_00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  memo: 'fbtest memo',
  /** V3: a unique Project name (no '/'). */
  name: (label) => 'fbtest ' + label + ' ' + unique(),
})
/** Harness timing only; never an oracle. */
export const WAIT = Object.freeze({ pollMs: 100, quietMs: 1500, untilMs: 20000, testMs: 240000, expiryMarginMs: 1500, gapMarginMs: 2000 })
