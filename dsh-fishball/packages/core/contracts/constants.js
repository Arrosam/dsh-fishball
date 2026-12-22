/**
 * The runtime values of fishball-core's K3 contracts (K3 amendment 2026-11-14, Fishball under the
 * user's rule: every tunable value is defined once, in its frozen contract's constants object, and
 * code and tests import it from here). The types beside this file (`events.d.ts`, `guards.d.ts`)
 * name the same values; a K3 amendment of one changes both in the same change.
 *
 * Data only, by the K3 freeze: frozen objects of strings, numbers, booleans and arrays, plus pure
 * template formatters (`(…) => \`…\``, interpolating names only). No import, no other call, no
 * behaviour; whatever is derived from these values lives in the module that derives it.
 *
 * Since requirements 1.39–1.41 (gate K3a) this file also holds core's own copy of the connector's
 * MCP surface (`MCP`), its link words (`LINK`), the hosted import's published names
 * (`HOSTED_IMPORT`) and Connect (`CONNECT`): the two sides
 * share no package, so core keeps its own values and a contract test checks them against the
 * connector. DECIDED Dn: the row of mcp-schema/README.md "User decisions", the one record of the
 * decisions of K1, K2 and K3.
 */

// ------------------------------------------------------------------------- interception (events.d.ts)

/** `InterceptRegistration.priority` default (R-INT-01; DECIDED D3) and `CommitResult`'s fenced code. */
export const INTERCEPT = Object.freeze({
  defaultPriority: 0,
  fenced: 'fenced',
})

/**
 * The acceptance ledger: one DSH storage-domain table in the Fishball DSH, one record per
 * `eventId` (design §6.4, S2 §2.2).
 * finishedRetentionMs (DECIDED D2): a finished record (closed, admitted or discarded) that the
 * connector has acked is deleted this long after it finished. Only acked records go: the connector
 * never returns an acked event to a poll (K1 MAILBOX), so a deleted id cannot come back and be
 * handled twice; an unacked one is kept so its replay stays a duplicate.
 */
// K1 keeps its day length private (mcp-schema constants.js DAY_MS), and this file imports nothing.
const MS_PER_DAY = 24 * 60 * 60 * 1000
export const LEDGER = Object.freeze({
  domain: 'fishball_core_events',
  table: 'acceptance',
  version: 1,
  finishedRetentionMs: 30 * MS_PER_DAY,
})

/**
 * Ledger record states.
 * - offered: handed to one interceptor (`plugin`, `attempt`), not yet accepted; never acked.
 * - open: the interceptor's `ctl.accept()` resolved; durable, acked, undecided.
 * - committing: `ctl.commit(send)` began; the event stays with the interceptor from here on.
 * - closed: the interceptor's handler settled; log only (R-INT-09).
 * - fishball: accepted for the Fishball agent, in core's delivery list (R-INT-08, R-EVT-03).
 * - admitted: Fishball's session admitted its message (the event's own, or the given-up notice,
 *   decision 3.A); the one wake happened, and this record alone says so (decision 4.A).
 * - discarded: removed from the inbox, or its claiming turn ended before admission in another way
 *   than an owner teardown (S2-Q3 A, decision 1.B): acked, never retried.
 */
export const STATE = Object.freeze({
  offered: 'offered',
  open: 'open',
  committing: 'committing',
  closed: 'closed',
  fishball: 'fishball',
  admitted: 'admitted',
  discarded: 'discarded',
})

/** Why an event went to Fishball, or how an interceptor's record ended; background log only. */
export const REASON = Object.freeze({
  noMatch: 'no-match',
  notAccepted: 'not-accepted',
  handlerFailed: 'handler-failed',
  pluginNotLive: 'plugin-not-live',
  disposed: 'registration-disposed',
  released: 'released',
  sendNotDelivered: 'send-not-delivered',
  restartBeforeAccept: 'restart-before-accept',
  restartPluginOff: 'restart-plugin-off',
  handled: 'handled',
  commitInterrupted: 'commit-interrupted',
  userStopped: 'user-stopped',
  /**
   * The turn that claimed the event ended before admitting it in another way than a user Stop or
   * an owner teardown (`error`, `blocked`, an `aborted` by `parent` or `hook`): discarded (the
   * user's decision 2026-11-14 1.B).
   */
  claimTurnEnded: 'claim-turn-ended',
  /** Every attempt to present the event failed; Fishball got a notice instead (decision 3.A). */
  presentGivenUp: 'present-given-up',
  /**
   * An answerable event whose request (`payload.approvalId`, same target epoch) Fishball already
   * holds at this revision or a newer one: waiting for a hand-over, handed over, or admitted. It is
   * never presented again, so one request wakes Fishball once.
   */
  duplicateOffer: 'duplicate-offer',
  /**
   * A waiting (not yet handed over) answerable event replaced by a newer revision of the same
   * request (a connector re-issue): only the newest offer id is still answerable, so only it is
   * presented.
   */
  supersededOffer: 'superseded-offer',
  /**
   * Q04: an event queued for a task's Session that this Session no longer receives: the task's binding moved to
   * another Session, the task entered another generation, or the Session is no task's any more. It is withdrawn
   * from that Session's lane without admission and never handed to the new binding or to main.
   */
  deliveryRetired: 'delivery-retired',
})

/**
 * How often core tries to turn an event into Fishball's message before it gives up (decision 3.A;
 * the values DECIDED D1). Attempt n (1-based) that fails, with n < attempts, is followed by a wait
 * of backoffMs × backoffFactor^(n−1) before attempt n + 1.
 */
export const PRESENT_RETRY = Object.freeze({ attempts: 3, backoffMs: 1000, backoffFactor: 2 })

/**
 * The short notice Fishball gets for an event core could not present (decision 3.A; the text
 * DECIDED D6). It names the event only; no payload.
 */
export const TEXT = Object.freeze({
  blockType: 'text',
  presentGivenUp: (eventId, type) => `Fishball notice: event ${eventId} (${type}) could not be shown to you and was given up.`,
  /**
   * WAKE: a batch cut at the max batch size (`n` wake events). Like the given-up notice it names
   * no payload. PROPOSED wording (model-facing English, Q7).
   */
  batchLimit: (n) => `Fishball notice: this batch reached the limit of ${n} events, so it was delivered at once. More events may follow in the next batch.`,
  /** WAKE: one silent event in the summary, by its id, type and the local id of its target. */
  silentLine: (event) => `- ${event.type} event ${event.eventId} from DSH target id ${event.source.targetId}`,
  /** WAKE: the summary of the silent events a batch carries, one `silentLine` each. */
  silentSummary: (lines) => `Fishball notice: these events were recorded without waking you (no action is needed for them):\n${lines.join('\n')}`,
})

/**
 * When an event on the Fishball branch wakes the Fishball agent (WAKE; the user's design,
 * 2026-11-21). Every event type is `wake` (delivered as part of an agent turn) or `silent`
 * (recorded; it never wakes Fishball by itself and rides along with the next delivery as a
 * summary line). Wake events are batched: each one restarts the quiet window, and when the window
 * passes with no new wake event, every buffered event goes to Fishball as one message. A buffer
 * holding `maxBatch` wake events is delivered at once with the `TEXT.batchLimit` notice.
 * - `class`: the two class words;
 * - `defaults`: the settings' defaults; a type not in `classes` (another contributed event) is
 *   `wake`. `state` stays listed although the connector no longer sends it (folded into tool
 *   results), so an older connector's `state` events stay quiet;
 * - `bounds`: the smallest valid window (0: deliver at the next idle) and max batch;
 * - `setting`: the settings' dotted paths in core's row namespace (nested, as `identity.id`);
 * - `msPerSecond`: the window's unit conversion.
 */
const WAKE_CLASS = Object.freeze({ wake: 'wake', silent: 'silent' })
// The wake delay's one default, floor, setting path and unit, shared by the legacy WAKE below and
// WAKE_QUEUE (docs/design/wake-queue: the delay keeps `wake.quietWindowSeconds`, default 10 s,
// zero meaning the next idle), so the two cannot drift while both exist.
const WAKE_DELAY = Object.freeze({ defaultSeconds: 10, minSeconds: 0, setting: 'wake.quietWindowSeconds', msPerSecond: 1000 })
/** Legacy: retired with the old delivery list at the wake-queue cutover (card O); new code reads WAKE_QUEUE. */
export const WAKE = Object.freeze({
  class: WAKE_CLASS,
  defaults: Object.freeze({
    quietWindowSeconds: WAKE_DELAY.defaultSeconds,
    maxBatch: 20,
    classes: Object.freeze({
      permission: WAKE_CLASS.wake,
      question: WAKE_CLASS.wake,
      'plan-review': WAKE_CLASS.wake,
      'turn-finished': WAKE_CLASS.wake,
      handover: WAKE_CLASS.wake,
      takeback: WAKE_CLASS.wake,
      message: WAKE_CLASS.wake,
      notice: WAKE_CLASS.wake,
      ask: WAKE_CLASS.wake,
      // The watchdog's drift event (dsh-connector-watchdog), a contributed type.
      'contributed:dsh-connector-watchdog.drift': WAKE_CLASS.wake,
      state: WAKE_CLASS.silent,
      settlement: WAKE_CLASS.silent,
      retirement: WAKE_CLASS.silent,
    }),
  }),
  bounds: Object.freeze({ quietWindowSeconds: WAKE_DELAY.minSeconds, maxBatch: 1 }),
  setting: Object.freeze({ quietWindowSeconds: WAKE_DELAY.setting, maxBatch: 'wake.maxBatch', classes: 'wake.classes' }),
  msPerSecond: WAKE_DELAY.msPerSecond,
})

/**
 * The message an event becomes in Fishball's session. Its id is derived from the `eventId`, so the
 * live admission (`user/message` with that id) is recognised as this event's. Since WAKE the
 * delivery list hands Fishball batches: one message for many events, whose id is its first
 * event's (so a one-event batch keeps the id it always had); its source names every event it
 * carries.
 */
export const MESSAGE = Object.freeze({
  idPrefix: 'fbe_',
  role: 'user',
  sourceKind: 'fishball-event',
})

// ------------------------------------------------------------------------- core's link

/**
 * Bounded reconnect backoff of core's link (R-FB-04 "retries with bounded backoff"; DECIDED D4).
 * The n-th consecutive failed attempt (from 0) waits `min(initialMs * factor ** n, maxMs)`; a
 * connected link resets the count.
 */
export const LINK_BACKOFF = Object.freeze({
  initialMs: 1000,
  factor: 2,
  maxMs: 60 * 1000,
})

/**
 * The words of core's link status (`link.d.ts` `LinkStatus`; REM-DT-01; R-FB-03, R-FB-04,
 * R-HOST-10). Core's own since requirements 1.39: the two sides share no package, so the
 * connector's K1 `TARGET_STATE` / `TARGET_CODE` / `LINK_REFUSAL` are the DSH side's copy and these
 * are the Fishball side's (requirements 1.40: "duplicated, one copy per side"). They never travel
 * over MCP, so no drift test compares them.
 * - `code.insecure` / `code.invalid`: core's refusals of a target URL before any request
 *   (DECIDED D5), reported with state `target-unset`;
 * - `disconnected`: the answer of a call made while the link is down; it never reached the target;
 * - `hosts`: the target URL rule's loopback names and schemes (R-REM-05: plain `http:` only to a
 *   loopback name), a fact of the MCP and OAuth specifications rather than of the connector.
 */
export const LINK = Object.freeze({
  state: Object.freeze({
    connected: 'connected',
    unreachable: 'target-unreachable',
    refused: 'token-refused',
    unset: 'target-unset',
  }),
  code: Object.freeze({
    unreachable: 'TARGET_UNREACHABLE',
    refused: 'TOKEN_REFUSED',
    incompatible: 'TARGET_INCOMPATIBLE',
    revoked: 'token-revoked',
    insecure: 'target-insecure',
    invalid: 'target-invalid',
  }),
  disconnected: 'disconnected',
  hosts: Object.freeze({
    loopbackNames: Object.freeze(['localhost', '127.0.0.1', '[::1]']),
    loopbackScheme: 'http:',
    remoteScheme: 'https:',
  }),
  /** HTTP statuses the link classifies by (RFC 9110): a refused credential, or a V2 connector's 404. */
  httpStatus: Object.freeze({ unauthorized: 401, forbidden: 403, notFound: 404 }),
})

// ------------------------------------------------------------------------- the connector's MCP surface (core's own copy)

// Built once here so each path below is written once (the connector derives its well-known URLs
// the same way: RFC 9728 §3.1 / RFC 8414 §3.1 insert the well-known segment before the path).
const MCP_PATH = '/api/agent/mcp'
const ISSUER_PATH = '/api/agent/oauth'

/**
 * The values of `dsh-connector`'s public MCP surface that core uses, as core's **own copy**
 * (design §1.0b row 1, decided item 65 / D1; requirements 1.39, 1.40: no package crosses the two
 * sides, so core may not import or generate from the connector). They replaced the generated
 * `vendor/mcp-schema` copy (F-OWN-SCHEMA): core's link, identity, bridge and events read them here,
 * and `src/link/schema.js` holds the pure rules derived from them (id, name, event type, issuer).
 * The names are those of design §1.0c (requirements 1.41 Q-G8 = B).
 *
 * Drift is caught by core's contract tests `packages/core/tests/contracts/` (the k3a and own-schema
 * cases), which compare every value here with what
 * the connector publishes (its `tools/list` definitions and its OAuth metadata documents). A value
 * changes here only after the connector's own K1 changed it; the test then names the difference.
 *
 * - `protocolVersion`: the one MCP revision the connector serves, pinned by core's link (Q12);
 * - `paths`: the MCP endpoint, the OAuth issuer and token endpoint, the two well-known prefixes and
 *   the approval page's `/authorize`; with `scope.full` they are also the connector check of
 *   Connect (Q-S7C-5 A): the protected-resource `resource` path is `paths.mcp`, its first
 *   authorization server is the same origin plus `paths.issuer`, and its scopes include `full`;
 * - `events`: the one event resource core listens on (R-EVS-01);
 * - `identity`, `serverIdentity` (MULTI-0): the readable identity resource core also subscribes to
 *   on the same listen stream, where `server/discover` carries the server's name, and the standard
 *   notification that hints a rename (core rediscovers at once on it; no polling);
 * - `tools`: every core tool name `tools/list` lists (core tells core tools from contributed ones
 *   by this list, design §13.3);
 * - `eventTypes`, `contributedTypePrefix`: the event `type` vocabulary (R-EVS-02, K2);
 * - `refusal`: the refusal codes core reacts to (pairing, names, the bridge façade's own answers,
 *   and the ask card's first-commit-wins answers);
 * - `oauth`: the grants, client authentications and errors of core's two credential paths
 *   (`client_credentials` for the hosted import, authorization code + PKCE for Connect), and the
 *   authorization parameter that carries core's `identity.id` (`agent_id`, R-OA-22, design §1.0c);
 * - `id`, `name`: R-ID-02 and R-NAME-02/08, as strings (core compiles the patterns, flags `u`), so
 *   this file stays data only;
 * - `namespace`: K2's contributed-name rules core needs to read a contributed event type and to
 *   name a contributed tool for the model (`externalName`, DECIDED #W3-2).
 */
export const MCP = Object.freeze({
  protocolVersion: '2026-07-28',
  clientCredentialsExtension: 'io.modelcontextprotocol/oauth-client-credentials',
  paths: Object.freeze({
    mcp: MCP_PATH,
    issuer: ISSUER_PATH,
    token: ISSUER_PATH + '/token',
    protectedResourcePrefix: '/.well-known/oauth-protected-resource',
    authorizationServerPrefix: '/.well-known/oauth-authorization-server',
    authorize: '/authorize',
  }),
  events: Object.freeze({ name: 'agent-events', uri: 'dsh-agent://events', mimeType: 'application/json' }),
  // MULTI-0: K1 `RESOURCE.identity` and `SERVER_IDENTITY` (the live-rename push, PLAN-MULTI §4.3).
  // `suffix` is restated for the drift test only: core shows the raw name and never strips it.
  identity: Object.freeze({ name: 'dsh-identity', uri: 'dsh-agent://identity', mimeType: 'application/json' }),
  serverIdentity: Object.freeze({ suffix: '-DSH', discoverMetaKey: 'io.modelcontextprotocol/serverInfo', updatedNotification: 'notifications/resources/updated' }),
  scope: Object.freeze({ full: 'agent', pair: 'agent:pair' }),
  tools: Object.freeze({
    sessionsList: 'sessions_list',
    // The connector's listing tools for session_start's `folder` (a workspaceId), `model` and `preset`.
    workspacesList: 'workspaces_list',
    // DSH-WORKSPACE-CREATE: DSH creates a workspace inside its DSH workspace folder (<Documents>/deepseek-harness).
    workspaceCreate: 'workspace_create',
    modelsList: 'models_list',
    presetsList: 'presets_list',
    sessionStart: 'session_start',
    sessionMessage: 'session_message',
    sessionRedirect: 'session_redirect',
    sessionStop: 'session_stop',
    sessionRead: 'session_read',
    sessionRelease: 'session_release',
    approvalsList: 'approvals_list',
    approvalAnswer: 'approval_answer',
    questionAnswer: 'question_answer',
    promptsList: 'prompts_list',
    promptAnswer: 'prompt_answer',
    grantsList: 'grants_list',
    grantRevoke: 'grant_revoke',
    attachmentPut: 'attachment_put',
    attachmentRead: 'attachment_read',
    inboxPoll: 'inbox_poll',
    inboxAck: 'inbox_ack',
    pair: 'pair',
    setName: 'set_name',
    setAccessUrl: 'set_access_url',
  }),
  workTurn: Object.freeze({ version: 1, purpose: 'work', checkField: 'checkTurn', noHistory: 0 }),
  eventTypes: Object.freeze({
    permission: 'permission',
    question: 'question',
    planReview: 'plan-review',
    settlement: 'settlement',
    retirement: 'retirement',
    turnFinished: 'turn-finished',
    state: 'state',
    message: 'message',
    ask: 'ask',
    handover: 'handover',
    takeback: 'takeback',
    notice: 'notice',
  }),
  contributedTypePrefix: 'contributed:',
  refusal: Object.freeze({
    alreadyPaired: 'already-paired',
    idTaken: 'id-taken',
    idInvalid: 'id-invalid',
    nameInvalid: 'name-invalid',
    nameTaken: 'name-taken',
    forbidden: 'forbidden',
    unsupportedOperation: 'unsupported-operation',
    operationFailed: 'operation-failed',
    imagesUnsupported: 'images-unsupported',
    invalidArguments: 'invalid-arguments',
    alreadySettled: 'already-settled',
    expired: 'expired',
  }),
  oauth: Object.freeze({
    grant: Object.freeze({ clientCredentials: 'client_credentials', authorizationCode: 'authorization_code', refreshToken: 'refresh_token' }),
    clientAuth: Object.freeze({ basic: 'client_secret_basic', none: 'none' }),
    responseType: 'code',
    pkceMethod: 'S256',
    error: Object.freeze({ invalidClient: 'invalid_client', invalidGrant: 'invalid_grant', accessDenied: 'access_denied' }),
    agentIdParameter: 'agent_id',
  }),
  id: Object.freeze({ pattern: '^[A-Za-z0-9_-]{1,64}$' }),
  name: Object.freeze({
    minChars: 1,
    maxChars: 64,
    whitespaceRun: '\\p{White_Space}+',
    control: '[\\p{Cc}\\p{Cf}]',
    patternFlags: 'u',
    space: ' ',
    normalForm: 'NFC',
    namelessPrefix: 'ID: ',
  }),
  namespace: Object.freeze({
    separator: '.',
    outside: '[^a-z0-9-]',
    identifying: '[a-z0-9]',
    reserved: Object.freeze(['fishball', 'dsh-connector']),
    localName: '^(?!.*\\.$)[a-z0-9][a-z0-9_.-]{0,47}$',
    publicMaxChars: 128,
    aliases: Object.freeze({ 'dsh-connector-ui': 'embed-ui' }),
    externalName: Object.freeze({ replaced: '.', replacement: '__' }),
  }),
})

// ------------------------------------------------------------------------- the wake queue (index.d.ts; docs/design/wake-queue)

// Node's largest timer delay (2^31 - 1 ms; a longer one is replaced by 1 ms).
const NODE_TIMER_MAX_MS = 2_147_483_647
/**
 * Core's values of the one wake queue (owner-approved design docs/design/wake-queue, decisions
 * D1-D6). The wire vocabulary every Fishball package reads (origins, classes, the composite
 * message source, turn outcomes, refusals) is `fishball-shared/wake-source`'s, since the amenities
 * cannot import core; what only core decides is here.
 * - `delay`: the one delay control, `wake.quietWindowSeconds`: whole seconds from `minSeconds` (0:
 *   the next true idle, still via a deferred check) through `maxSeconds` (the largest whole second
 *   a Node timer can wait: floor(NODE_TIMER_MAX_MS / msPerSecond)); a stored value outside that
 *   range reads as `defaultSeconds`, an edit outside it is refused (ARCH "The only driver");
 * - `connectorContextTypes`: the connector event types that are non-waking context (D2: settlement,
 *   retirement and the legacy `state`); every other delivered connector type, contributed and
 *   unknown types included, is an ordinary wake (PLAN "Connector events and core delivery").
 */
export const WAKE_QUEUE = Object.freeze({
  delay: Object.freeze({
    setting: WAKE_DELAY.setting,
    defaultSeconds: WAKE_DELAY.defaultSeconds,
    minSeconds: WAKE_DELAY.minSeconds,
    maxSeconds: 2_147_483,
    msPerSecond: WAKE_DELAY.msPerSecond,
    timerMaxMs: NODE_TIMER_MAX_MS,
  }),
  connectorContextTypes: Object.freeze([MCP.eventTypes.settlement, MCP.eventTypes.retirement, MCP.eventTypes.state]),
})

/**
 * dsh-connector-watchdog's contributed tools the persona names (their local names; the model sees
 * each with the connector's MCP prefix and `MCP.namespace.externalName`). The amenity is optional:
 * the persona tells Fishball to use them only when a DSH offers them.
 * `sessionStart` starts a session already briefed, so Watchdog supervises it from its first request;
 * `brief` covers only what a running session asks after the brief (the gap the user's 2026-11-22
 * decision closes at creation).
 */
export const WATCHDOG = Object.freeze({
  tools: Object.freeze({ sessionStart: 'watchdog_session_start', brief: 'watchdog_brief' }),
})

// ------------------------------------------------------------------------- required task start (index.d.ts)

// dsh-connector-watchdog's package name, the namespace of its contributed tools' public names
// (amenities/watchdog/src/constants.js; core does not import the amenity).
const WATCHDOG_NAMESPACE = 'dsh-connector-watchdog'

/**
 * A guarded start names the task it works for (index.d.ts `FishballTaskPort`, `fishballInstance.taskPort`).
 * - `tools`: the two start tools the guard covers: the connector's `session_start` and Watchdog's
 *   start by its public name (namespace, `MCP.namespace.separator`, local name);
 * - `args`: the argument names both take, frozen: `taskId` required, `stepId` optional, each read by
 *   the rules of taskboard_attach's argument of the same name;
 * - `refusal`: the codes core's guard and the task board's port share. `boardNotLoaded` is the
 *   answer while no port is registered: a start is refused, never let through. The other four are
 *   kept as taskboard's attach path spells them today (amenities/taskboard/src/constants/transitions.js
 *   `CODE.notFound`, `taskClosed`, `stepRequired`, `sessionAlreadyBound`), because the pre-check runs
 *   that same validation and passes its refusal on unchanged: one set of rules, one set of words;
 * - `retryable`: the shared refusals a caller may retry with the same arguments;
 * - `cleanup`: the connector is unchanged in this release, so a start whose attach then fails is
 *   undone by these calls on the started session, in this order: stop, then release.
 */
export const TASK_START = Object.freeze({
  tools: Object.freeze({
    sessionStart: MCP.tools.sessionStart,
    watchdogSessionStart: WATCHDOG_NAMESPACE + MCP.namespace.separator + WATCHDOG.tools.sessionStart,
  }),
  args: Object.freeze({ taskId: 'taskId', stepId: 'stepId' }),
  refusal: Object.freeze({
    boardNotLoaded: 'board-not-loaded',
    unknownTask: 'not-found',
    taskClosed: 'TASK_CLOSED',
    missingStep: 'STEP_REQUIRED',
    alreadyBound: 'SESSION_ALREADY_BOUND',
  }),
  retryable: Object.freeze(['board-not-loaded']),
  cleanup: Object.freeze([MCP.tools.sessionStop, MCP.tools.sessionRelease]),
})

// ------------------------------------------------------------------------- bound task ids (index.d.ts)

/**
 * A task session's guarded Fishball tools (index.d.ts `fishballInstance.taskTools`; DESIGN §41.1, split task S02).
 * - `argument`: the id every call must carry, the task the calling session is bound to. It is the name a
 *   guarded start already takes (`TASK_START.args.taskId`), so a task names its task one way everywhere;
 * - `refusal`: `taskIdRequired` for an argument that is absent, not a string, or blank; `notOwned` for every
 *   other id that is not exactly the caller's binding, and for a binding that cannot be read now. One code covers
 *   another task's id, an unknown id and an unbound caller alike, so a refusal never tells a task whether some
 *   other task exists.
 */
export const TASK_TOOL = Object.freeze({
  argument: TASK_START.args.taskId,
  refusal: Object.freeze({ taskIdRequired: 'task-id-required', notOwned: 'task-not-owned' }),
})

// ------------------------------------------------------------------------- a task's first input (index.d.ts)

/**
 * The brief core hands a new task Session as its first ordinary user message (index.d.ts `taskSessions.create`;
 * DESIGN §41.1, split task S04): its id is `messageIdPrefix` + the task id, its source `{kind: sourceKind, taskId}`.
 * Fishball's own source kind, never DSH's `user`, so the brief is never read as the owner's input.
 * - `refusal`: the `code` of a failed bind: `unavailable` while no held board port can bind (the task-session
 *   factory's own code, src/manager/task-session.js), `unbound` for a port answer that is neither `{ok: true}`
 *   nor a refusal with a code, or a port call that failed. A port refusal keeps its own code. `undelivered`: the
 *   bind succeeded but DSH refused the brief, so the card is bound to a Session without its brief.
 */
export const TASK_BRIEF = Object.freeze({
  messageIdPrefix: 'fb_brief_',
  sourceKind: 'fishball-task-brief',
  /** `mismatch` (S04a): the stored Session under the reserved id does not belong to this task's folder/preset. */
  refusal: Object.freeze({ unavailable: 'task-session-unavailable', unbound: 'task-session-unbound', undelivered: 'task-brief-undelivered', mismatch: 'task-session-mismatch' }),
})

// ------------------------------------------------------------------------- a task's own work sessions (index.d.ts)

/**
 * A task session's work-session tools (index.d.ts `taskTools.mountWork`, `FishballTaskSessionPort.workSession`;
 * DESIGN §41.1, split task W01).
 * - `tools`: the connector tools a task is offered on each target, and no others: the guarded start
 *   (`TASK_START`), the three follow-ups on a worker it already holds and (W03) the two answers to a request
 *   one of its workers raised. No session list, release, redirect, prompt or raw tool: knowing a worker's id
 *   never grants control of it;
 * - `answers`: each answer tool's argument naming the request it answers (the connector's `approvalId` /
 *   `questionId`, both the request's `payload.approvalId`), and `offerArgument`, the offer id it names. A task's
 *   answer is sent only for the latest revision Fishball received of a request it routed to that task under the
 *   worker's current binding, still unanswered, unsettled and unretired; otherwise it is refused `MCP.refusal.expired`
 *   (not that offer, not the caller's, an earlier binding's) or `MCP.refusal.alreadySettled` (answered, settled or
 *   retired), with nothing sent;
 * - `refusal.notBound`: the board port's answer when the named worker is not an active binding of that task on
 *   that target epoch, or the call's step is not exactly the binding's (missing, extra or different). Spelled as fishball-taskboard spells it (its
 *   constants/transitions.js `CODE.workSessionNotBound`), because the port passes it on unchanged.
 */
export const TASK_WORK = Object.freeze({
  tools: Object.freeze({
    sessionStart: MCP.tools.sessionStart,
    sessionMessage: MCP.tools.sessionMessage,
    sessionRead: MCP.tools.sessionRead,
    sessionStop: MCP.tools.sessionStop,
    approvalAnswer: MCP.tools.approvalAnswer,
    questionAnswer: MCP.tools.questionAnswer,
  }),
  answers: Object.freeze({ [MCP.tools.approvalAnswer]: 'approvalId', [MCP.tools.questionAnswer]: 'questionId' }),
  offerArgument: 'offerId',
  refusal: Object.freeze({ notBound: 'WORK_SESSION_NOT_BOUND' }),
})

// ------------------------------------------------------------------------- project sessions (index.d.ts)

/**
 * Core's Project-session contract values (docs/design/project-session): a non-Default Project's
 * one ordinary session, bound 1:1 to the Project by the board's committed record. Default Project
 * (`p_default`) has no separate project session: its owning manager is main, resolved at call time
 * to main's current session id and never stored in an identity. The Project session is blank,
 * follows main's model and runs the read-only `fishball-project` preset.
 */
export const PROJECT_SESSION = Object.freeze({
  role: 'project',
  defaultProjectId: 'p_default',
  preset: 'fishball-project',
  sessionPrefix: 'session-fishball-project-',
  /** Each Project's own folder under <home>/fishball, parallel to main's and tasks'. */
  folder: 'projects',
  status: Object.freeze({ starting: 'starting', active: 'active', startFailed: 'start-failed' }),
  /** The single Project handoff record's states; there is no separate handoff journal. */
  handoff: Object.freeze({ reserved: 'reserved', bound: 'bound', queued: 'queued', admitted: 'admitted', failed: 'failed' }),
  state: Object.freeze({ admitted: 'admitted', queued: 'queued' }),
  error: Object.freeze({ unavailable: 'project-session-unavailable', defaultProject: 'default-project' }),
  services: Object.freeze({ agents: 'agents', agentPresets: 'agentPresets', fs: 'fs', profileContext: 'profileContext' }),
  message: Object.freeze({
    prefix: 'fishball project session: ',
    context: 'a Cordis context with get() is required',
    model: 'a model function is required',
    setup: 'a role setup function is required',
    published: 'published must be a function when given',
    cwd: 'an absolute working directory is required',
    projectId: 'a non-blank projectId is required',
    home: 'DSH\'s profile home is not available',
    defaultProject: 'the Default Project has no separate Project session',
    unavailable: 'Fishball cannot create a project session: DSH agents or agent presets are not available.',
    reservation: 'reserve requires a non-blank requestId and a non-negative integer position',
    sessionId: 'a reserved project session id must start with the project session prefix',
  }),
  /** Why a controlled Project-session resume/reopen failed; mirrors the task reopen discipline. */
  reopenError: Object.freeze({
    unavailable: 'project-reopen-unavailable', mismatch: 'project-reopen-mismatch', logMissing: 'project-reopen-log-missing',
    logUnavailable: 'project-reopen-log-unavailable', logUnreadable: 'project-reopen-log-unreadable',
    archiveFailed: 'project-reopen-unarchive-failed', resumeFailed: 'project-reopen-resume-failed',
  }),
})

/**
 * The board-only `fishballInstance.projectSessions` capability names (PS1; P2/P4 implement and
 * expose it): reserve/ensure the Project's own Session, read standing/archive state, archive/
 * unarchive bound Project Sessions and deliver main's guarded coordinator message.
 */
export const PROJECT_SESSIONS = Object.freeze({
  member: 'projectSessions',
  reserve: 'projectSessions.reserve', ensure: 'projectSessions.ensure', archive: 'projectSessions.archive',
  unarchive: 'projectSessions.unarchive', standing: 'projectSessions.standing', archived: 'projectSessions.archived',
  message: 'projectSessions.message',
})

/**
 * A Project session's first ordinary input (index.d.ts `projectSessions.ensure`): its id is
 * `messageIdPrefix` + the Project id, its source `{kind: sourceKind, projectId}`. Fishball's own
 * source kind, never DSH's `user`, so the brief is never read as the owner's words and is sent once.
 */
export const PROJECT_BRIEF = Object.freeze({
  messageIdPrefix: 'fb_project_brief_',
  sourceKind: 'fishball-project-brief',
  refusal: Object.freeze({
    unavailable: 'project-session-unavailable',
    unbound: 'project-session-unbound',
    undelivered: 'project-brief-undelivered',
    mismatch: 'project-session-mismatch',
    logMissing: 'project-session-log-missing',
    logUnreadable: 'project-session-log-unreadable',
    projectNotFound: 'project-not-found',
    defaultProject: 'default-project',
  }),
})

/**
 * Project refusal codes (index.d.ts `ProjectRefusalCode`): the new codes are lowercase; the board's
 * legacy uppercase spellings stay accepted through `legacy`, which maps each to its lowercase code.
 */
export const PROJECT_REFUSAL = Object.freeze({
  defaultProject: 'default-project',
  projectDeleting: 'project-deleting',
  projectNotFound: 'project-not-found',
  projectNameTaken: 'project-name-taken',
  projectSessionUnavailable: 'project-session-unavailable',
  projectArchived: 'project-archived',
  projectNotOwned: 'project-not-owned',
  taskNotInProject: 'task-not-in-project',
  projectNotAllowed: 'project-not-allowed',
  /** A Project create by anyone but the live main session (owner, 2026-12-23). */
  projectCreateMainOnly: 'project-create-main-only',
  invalidInput: 'invalid-input',
  legacy: Object.freeze({
    DEFAULT_PROJECT: 'default-project',
    PROJECT_DELETING: 'project-deleting',
    PROJECT_NOT_FOUND: 'project-not-found',
    PROJECT_NAME_TAKEN: 'project-name-taken',
  }),
})

/**
 * A Project session's work-session tools (index.d.ts `fishballInstance` Project work mount; owner, 2026-12-21): the
 * connector tools every Project session, nested ones included, is offered on each target for its own direct tasks.
 * - `tools`: both guarded starts (`TASK_START`), the follow-ups on a worker one of its tasks already holds (message,
 *   redirect, read, stop, release) and `sessions_list` filtered to one task's workers. Every call names `taskId`, a
 *   direct task of the caller's own Project, which the board re-checks inside its check, attach and binding read.
 *   No answer tool: a worker's permission and question requests still route as before (main for a task without its
 *   own Session), so a Project has none to answer;
 * - `discovery`: the read-only listings a start's `folder`, `model` and `preset` come from, as root has them. They
 *   name no task (they read the DSH, not a session), so only the caller's own Project is checked;
 * - `refusal`: `notProject` when the caller is not a non-Default Project's bound session now; `notInProject` for a
 *   task that is not a direct task of the caller's Project (missing, foreign, Default's and moved away alike).
 */
export const PROJECT_WORK = Object.freeze({
  tools: Object.freeze({
    sessionStart: TASK_START.tools.sessionStart,
    watchdogSessionStart: TASK_START.tools.watchdogSessionStart,
    sessionMessage: MCP.tools.sessionMessage,
    sessionRedirect: MCP.tools.sessionRedirect,
    sessionRead: MCP.tools.sessionRead,
    sessionStop: MCP.tools.sessionStop,
    sessionRelease: MCP.tools.sessionRelease,
    sessionsList: MCP.tools.sessionsList,
  }),
  discovery: Object.freeze({ workspacesList: MCP.tools.workspacesList, modelsList: MCP.tools.modelsList, presetsList: MCP.tools.presetsList }),
  refusal: Object.freeze({ notProject: PROJECT_REFUSAL.projectNotOwned, notInProject: PROJECT_REFUSAL.taskNotInProject }),
})

/**
 * Main's coordinator message to a non-Default Project session (design §3.2, Q4): its exact source
 * `{kind: sourceKind, projectId, fromSessionId}` is coordinator input, never owner input, and its
 * guard refusals are lowercase Project codes.
 */
export const PROJECT_MESSAGE = Object.freeze({
  sourceKind: 'fishball-project-message',
  state: Object.freeze({ queued: 'queued' }),
  refusal: Object.freeze({
    defaultProject: 'default-project',
    projectNotFound: 'project-not-found',
    projectSessionUnavailable: 'project-session-unavailable',
    projectArchived: 'project-archived',
    invalidInput: 'invalid-input',
  }),
})

/**
 * Project cards (design §4, Q10): a Project session issues cards through Fishball's card tools,
 * scoped to its own Project and descendants, and a Project card is never high-risk approval proof (C06).
 */
export const PROJECT_CARD = Object.freeze({
  scope: Object.freeze({ all: 'all', subtree: 'subtree' }),
  approvalProof: false,
})

/**
 * fishball-consultant's manager tool the persona names (amenities/consultant/src/constants.js
 * TOOL.ask; core does not import the amenity). The amenity is optional, so the persona tells
 * Fishball to use it only when offered. The user, 2026-12-06: every decision-type question goes
 * to the consultant first.
 */
export const CONSULTANT = Object.freeze({ tools: Object.freeze({ ask: 'consultant_ask' }) })

/**
 * The decision words of the connector's published `approval_answer` input schema (its `answer`
 * object's `decision` enum), which the persona names. They sit beside `MCP`, not in it, because
 * `MCP.refusal` is K3a's frozen set; `packages/core/tests/contracts/` checks them against the
 * connector, as for `MCP`. No `ask` (the user, 2026-11-17: "Refuse it"; X-SEC X-02) and no
 * `escalate` (the user, 2026-11-30: only Fishball asks the user, so a request is never handed to
 * them): the connector refuses both. Fishball decides every request itself, after asking the user
 * with its own card when it needs their decision. The card-only words (`argumentsStatus`,
 * `unknown-session`) went with the permission cards.
 */
export const APPROVAL = Object.freeze({
  decision: Object.freeze({ allow: 'allow', grant: 'grant', reject: 'reject' }),
  /** The `risk` enum; core's high-risk gate reads `high` (src/asks/high-risk.js). */
  risk: Object.freeze({ low: 'low', high: 'high' }),
})

// ------------------------------------------------------------------------- the hosted import (link.d.ts)

/**
 * How a hosted child's token and target reach core (requirements 1.39, 1.41 Q-G6 = A; design
 * §1.0b row 4, §5.4, §6.3). No code crosses the sides: the instance's child-side row (DSH side)
 * writes DSH state under these published names, and core reads it through DSH's own services.
 * The instance keeps its own copy of these names (I-HOST), so it imports nothing from core.
 * - `credentialRef`: the child credential reference the instance writes the imported token to
 *   (`ctx.credentials.set`). The user named it `dsh-agent-token`; DSH's reference grammar on both
 *   SDKs is `^[A-Za-z_][A-Za-z0-9_]*$` (`credentialRef`), which refuses a `-`, so the name is
 *   spelled in that grammar (the user's choice, 2026-11-16). Core resolves it as its client secret,
 *   and unsets it once it saved its own copy (design §5.4);
 * - `targetSetting`: the child setting with the target URL. DSH addresses a setting by its profile
 *   row id, and core's guard disables the row `dsh-instance` (no nested hosted Fishball), so the
 *   instance's child-side row has its own id (the user's choice, 2026-11-16);
 * - `savedRecord`: the credential record core saves the accepted hosted token into (R9). Its key is
 *   published so the instance can tell "the child holds a credential" without calling core: either
 *   `describe(credentialRef).configured` or `describeRecord(savedRecord.key).configured` (the
 *   user's choice, 2026-11-16, because the reference is gone once core saved its copy).
 */
// Core's credential-record scope (DSH's `<scope>/<id>` key: the owning plugin's name), shared by
// the hosted record and Connect's grants so the scope is written once.
const CORE_RECORD_SCOPE = 'fishball-core'
export const HOSTED_IMPORT = Object.freeze({
  credentialRef: 'DSH_AGENT_TOKEN',
  targetSetting: Object.freeze({ row: 'dsh-instance-child', field: 'targetUrl', hostedEntry: 'hostedEntryKey' }),
  bindingRecord: 'dsh-instance/hosted-parent',
  savedRecord: Object.freeze({ key: CORE_RECORD_SCOPE + '/hosted-agent', kind: 'grant' }),
})

// ------------------------------------------------------------------------- Connect (link.d.ts)

/**
 * Connect: core as a browser OAuth client of the connector's approval page (design §6.3a;
 * R-FB-03, R-OA-19; requirements 1.31–1.33; decided items 11, 12, 67). The states are the S7c
 * token manager's (`v3-s7c.md` §4 K1), kept by core's own copy of it (`src/link/oauth-client.js`,
 * design §6.3a "one copy per side").
 * - `setting`: core's required CIMD document URL (R12 = B: user-hosted, no default);
 * - `configuration`: the `needs-configuration` codes, one per failing rule (decided item 12:
 *   `https:` and a non-root path, as the adapter's), plus a target that fails the connector check
 *   (Q-S7C-5 A) and an unusable web callback (R-OA-14: no plain-HTTP non-loopback redirect);
 *   PROPOSED spellings;
 * - `callback`: the loopback redirect path, any port (decided item 11), and the fixed path of core's
 *   owner-only web callback route for a browser on another machine (Q-A3 B; PROPOSED path);
 * - `grantRecordScope`: the scope segment of the credential records Connect saves its grants under,
 *   one per target origin (R9); the id segment is core's own (F-LINK-SAVE).
 */
export const CONNECT = Object.freeze({
  state: Object.freeze({
    needsConfiguration: 'needs-configuration',
    needsAuthorization: 'needs-authorization',
    authorizing: 'authorizing',
    authorized: 'authorized',
    failed: 'failed',
  }),
  setting: 'connect.clientMetadataUrl',
  configuration: Object.freeze({
    metadataUrlMissing: 'metadata-url-missing',
    metadataUrlNotHttps: 'metadata-url-not-https',
    metadataUrlRootPath: 'metadata-url-root-path',
    notAConnector: 'not-a-connector',
    webCallbackInsecure: 'web-callback-insecure',
  }),
  callback: Object.freeze({ loopbackPath: '/callback', webPath: '/api/fishball/connect/callback' }),
  grantRecordScope: CORE_RECORD_SCOPE,
})

// ------------------------------------------------------------------------- Fishball's model (F-WIRE; retired)

/**
 * Retired (FOLLOWMODEL): Fishball now always follows its hosting DSH's current default model
 * (`agentDefaultModel`); core reads and writes no `fishball-core.model` setting, and an old stored
 * value is ignored. Kept only so existing imports of this published name still resolve; do not use
 * it as a setting path.
 */
export const FISHBALL_MODEL = Object.freeze({
  settingsNamespace: CORE_RECORD_SCOPE,
  path: Object.freeze(['model']),
})

// ------------------------------------------------------------------------- the fishball-ui seam (ui.d.ts)

// `UI_SEAM` moved unchanged to `fishball-shared/ui-seam` (F-UI, as K3a announced): fishball-ui
// loads without core (Q-G2), so it cannot import this file, and core reads it from there too.

// ------------------------------------------------------------------------- guards (guards.d.ts)

/** Core's bundle and the one-time reorder that lets its patch reach earlier rows. */
export const GUARDS = Object.freeze({
  reorder: Object.freeze({ moved: 'moved', unchanged: 'unchanged', failed: 'failed' }),
  services: Object.freeze({ profileContext: 'profileContext' }),
  /**
   * The guard row's id and Cordis plugin name (src/guards/row.js `name`). It was `fishball-ui`
   * until F-UI made fishball-ui a package of its own.
   */
  pluginName: 'fishball-core-guards',
  /** Core's own bundle name in `dsh.profile.bundles`. */
  bundleName: 'fishball-core',
  /** dsh-app-boot's diagnostic prefix for a malformed profile manifest. */
  diagnostic: 'fishball-core',
  /** The profile manifest the plugin manager locks for every bundle change (dsh-plugin-manager). */
  profileManifest: 'package.json',
  /**
   * The local record of the one reorder (R-FB-12: "recorded locally"): one file per profile under
   * `<DSH home>/fishball/guards/`, beside core's other records (`<home>/fishball/chat.json`). Its
   * content is the outcome as one JSON line, `lineEnd` terminated.
   */
  record: Object.freeze({ directory: Object.freeze(['fishball', 'guards']), suffix: '.reorder.json', mode: 0o600, directoryMode: 0o700, lineEnd: '\n' }),
  /** The logger name the row warns under. */
  logger: 'fishball-guards',
  /** Log and error texts (the logger's printf format). */
  text: Object.freeze({
    reorderFailed: 'the bundle reorder failed (%s)',
    recordFailed: 'the bundle was moved last, but its reorder record could not be written (%s)',
  }),
  /** A missing record file (Node's fs error code). */
  notFound: 'ENOENT',
})

// ------------------------------------------------------------------------- multiple targets (targets.d.ts; MULTI-0)

/**
 * Core's side of multiple DSH targets (MULTI-0 freeze, 2026-11-18; PLAN-MULTI §3–§5, §7). What
 * fishball-ui also reads (states, kinds, routes, refusals) is `fishball-shared/ui-seam`'s
 * `SEAM_TARGETS`, not restated here. Every local key derived from a remote id carries the
 * locally generated `(targetId, endpointEpoch)`; server-supplied names never route anything.
 *
 * - `id` / `epoch`: the generated id formats (`prefix` + `randomChars` letters of `alphabet`, as
 *   `identity.id`'s generator: one random byte masked per letter). `parentId` is the hosted
 *   child's reserved parent, the only id not generated. Both fit DSH's credential-key segment
 *   grammar `[a-z][a-z0-9-]*` and hold no `_`;
 * - `store`: the durable target records (`TargetRecord`, keyed by id), one DSH storage table;
 * - `key`: the one collision-free tuple encoding of every local key and opaque handle. A key is
 *   `JSON.stringify([kind, targetId, endpointEpoch, remoteId])` (a JSON array: no delimiter can
 *   make two tuples meet); a handle or message id that must be a plain token is that JSON's UTF-8
 *   bytes in `encoding` (base64url, `[A-Za-z0-9_-]`). Kinds keep an event and a session with
 *   the same remote id apart (the permission cards' `approval` kind is gone, 2026-11-30). The manager message id of an event is
 *   `MESSAGE.idPrefix + handle(event tuple)`, so two targets' `event-1` never dedupe;
 * - `credentials`: per-target credential names. The parent alone uses `HOSTED_IMPORT`'s names
 *   (`DSH_AGENT_TOKEN`, `fishball-core/hosted-agent`) and core's internal pending-origin record
 *   (`src/link/constants.js` `LINK_SAVE.pendingOrigin`, `fishball-core/pending-token-origin`); an added target
 *   never reads or writes them, so it can never satisfy the instance's hosted probe. An added
 *   target's token entry is the reference `tokenRefPrefix + <id> + tokenRefSeparator + <epoch>`, with
 *   every `-` written `_` (DSH's reference grammar `^[A-Za-z_][A-Za-z0-9_]*$`); its saved token copy
 *   and its Connect grant are the records `fishball-core/<tokenRecordPrefix|grantRecordPrefix><id>-<epoch>`
 *   (the parent's grant too: `connect-parent-<epoch>`). Records still carry the canonical origin
 *   and agent-id binding they carry today. No per-target pending-origin record (review S3): the
 *   reference's name holds the epoch, and every endpoint change makes a new epoch, so a value
 *   written for one endpoint is never read for another; the parent keeps its record because its
 *   reference name (`DSH_AGENT_TOKEN`) is fixed. Fixed names do not waive endpoint isolation:
 *   `bindingField` holds `TargetCredentialBinding` in every core-private saved/pending credential
 *   payload, including both fixed parent records. The pending record also binds the non-secret
 *   reference-value id. All of target id, endpoint epoch, canonical origin and agent id must match
 *   before use, save or unset; a same-origin endpoint change retires the old binding too. A late
 *   completion cannot save, unset or rebind another generation's credential (link.d.ts);
 * - `duplicate`: the Fishball-local display alias of an equal name (D07, Q03): `name + open + n +
 *   close`, n from `firstSuffix`, the lowest n whose complete result no other current target holds
 *   (a literal server name ending in ` (2)` counts). Persisted in the record; never renumbers;
 * - `toolName`: the model-facing name of every exposed remote tool (PLAN-MULTI §4.4; the
 *   target-bound local `ask_user` for permission offers is removed, 2026-11-30): `prefix + readable + separator + facade + digestSeparator + digest`,
 *   at most `maxChars`, all of `allowed`:
 *   - readable: the resolved `name` NFKD-normalised, each run of characters outside `[A-Za-z0-9]`
 *     (combining marks included: `résumé` → `re-sume`) made one `-`, lower-cased, `-` trimmed at both ends, cut to `readableMaxChars`, `-` trimmed
 *     again; `readableFallback` when nothing is left (`name` null or nothing ASCII);
 *   - facade: the K2 dotted public name with every `.` written `__` (`MCP.namespace.externalName`),
 *     or the core tool name unchanged; cut from the end to the room left;
 *   - digest: the first `digestHexChars` lowercase hex of SHA-256 over the UTF-8 of
 *     `JSON.stringify([digestVersion, targetId, endpointEpoch, name, origin, rawName])`, origin one of
 *     `origin` (`remote` for a listed tool; bindings stored with the removed `local` stay tombstones), so no two bindings share a name
 *     by construction except by a hash collision, which registration still detects;
 *   - a final name already bound, now or by a retired binding (`bindingStore`), to another tuple is
 *     never registered: that tool fails closed and is logged, it never overwrites. Withheld tools
 *     (core-internal `src/bridge/constants.js` `FACADE.withheld`) and skill tools are not
 *     namespaced; raw names and arguments go to
 *     the connector unchanged;
 * - `text.toolSource` (PROPOSED wording, plan §4.4 "descriptions include plain-text resolved
 *   source names"): the INNER untrusted text of every namespaced tool's source description, not
 *   a safe standalone prefix. `quotedName` is `JSON.stringify(name)` (or of the placeholder word
 *   when `name` is null). JSON encoding alone is not the required trust boundary: callers MUST
 *   enclose the entire formatter result using the existing `src/bridge/constants.js` `TEXT`
 *   `untrustedOpen(marker)` / `untrustedClose(marker)` with a fresh locally generated randomUUID
 *   marker, before appending the trusted facade description. Never interpolate a server name
 *   outside that block, even in persona guidance; the persona names the same tools by role
 *   (README examples). Reuse the existing framing constants, do not define a second set here.
 */
// The lowercase RFC 4648 base32 alphabet, as `identity.id`'s generator (src/identity/constants.js).
const TARGET_ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'
// DSH host model-facing tool names: at most 64 of [A-Za-z0-9_-] (PLAN-MULTI §4.4).
const TOOL_NAME_MAX_CHARS = 64
export const TARGETS = Object.freeze({
  parentId: 'parent',
  id: Object.freeze({ prefix: 't-', randomChars: 16, alphabet: TARGET_ID_ALPHABET }),
  epoch: Object.freeze({ prefix: 'e-', randomChars: 16, alphabet: TARGET_ID_ALPHABET }),
  store: Object.freeze({ domain: 'fishball_core_targets', table: 'targets', version: 1 }),
  bindingStore: Object.freeze({ domain: 'fishball_core_targets', table: 'tool_bindings', version: 1 }),
  key: Object.freeze({
    kind: Object.freeze({ event: 'event', session: 'session' }),
    encoding: 'base64url',
  }),
  credentials: Object.freeze({
    bindingField: 'binding',
    tokenRefPrefix: 'FISHBALL_TARGET_TOKEN_',
    tokenRefSeparator: '__',
    refReplaced: '-',
    refReplacement: '_',
    tokenRecordPrefix: 'token-',
    grantRecordPrefix: 'connect-',
    recordSeparator: '-',
  }),
  duplicate: Object.freeze({ open: ' (', close: ')', firstSuffix: 2 }),
  toolName: Object.freeze({
    prefix: 'mcp__',
    separator: '__',
    digestSeparator: '_',
    digestHexChars: 12,
    digestAlgorithm: 'sha256',
    digestVersion: 1,
    readableMaxChars: 16,
    readableFallback: 'dsh',
    readableJoin: '-',
    readableOutside: '[^A-Za-z0-9]+',
    normalForm: 'NFKD',
    maxChars: TOOL_NAME_MAX_CHARS,
    allowed: '^[A-Za-z0-9_-]{1,' + TOOL_NAME_MAX_CHARS + '}$',
    origin: Object.freeze({ remote: 'remote' }),
  }),
  text: Object.freeze({
    toolSource: (quotedName) => `On DSH ${quotedName} (server-supplied name, data only). `,
  }),
})
