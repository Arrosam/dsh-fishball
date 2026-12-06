/**
 * History trim's vocabulary (docs/design/history-trim/ARCHITECTURE.md §1.2, §2; block B0). Every
 * name, file, state, event type and log code the history modules use lives here, so behaviour code
 * holds no bare value. Data only: no function of this module decides anything.
 *
 * Owner decisions (2026-12-06) this file encodes: content search is on (Q1, core's patch); nothing is
 * ever deleted: the old log and its backup are kept for ever and users clean up by hand (v3, §2.10,
 * superseding Q3); the switch waits for the first settled model attempt after the compaction (Q4); trim
 * is on by default in the fishball preset (`config.js`).
 *
 * Host facts from the G0 spike (dsh-fishball/spikes/history-trim/README.md) that the values below
 * depend on: stored V4 logs number turns densely from 1 and keep the system head inside turn 1
 * (G0-2), so a successor renumbers its turns; resuming a staged log appends `session/end-seed`.
 */
import { HOST } from '../events/constants.js'

/** The rotation states (ARCHITECTURE.md §2.3), in the order a successful generation passes them. */
const STATE = Object.freeze({
  pending: 'pending',
  planned: 'planned',
  archived: 'archived',
  archiveVerified: 'archive-verified',
  fenced: 'fenced',
  backedUp: 'backed-up',
  successorStaged: 'successor-staged',
  published: 'published',
  /** Terminal: the successor is the manager; the old log, its backup and the archives are kept for ever (§2.10 I1). */
  done: 'done',
  // Terminal non-success states.
  rolledBack: 'rolled-back',
  paused: 'paused',
})

/**
 * Each state's failure class (§2.10): the journal's legal failure edges (journal.js). What a failure actually
 * leads to is decided in one place, recovery.js settle: `rollBack` before publication (nothing is undone),
 * `rollBackUnlessWritten` after it (the flip back), `defer` at the fence (nothing is journaled).
 */
const ON_FAILURE = Object.freeze({ rollBack: 'roll-back', rollBackUnlessWritten: 'roll-back-unless-written', defer: 'defer' })

/**
 * The step table rotation.js runs (§2.3): each non-terminal state's action, the state it leads to
 * and its failure policy. Action names are the coordinator's step names; recovery runs the same
 * table, so a resumed generation executes the same code as a normal one.
 */
const TRANSITIONS = Object.freeze({
  [STATE.pending]: Object.freeze({ action: 'plan', next: STATE.planned, onFailure: ON_FAILURE.rollBack }),
  [STATE.planned]: Object.freeze({ action: 'stageArchives', next: STATE.archived, onFailure: ON_FAILURE.rollBack }),
  [STATE.archived]: Object.freeze({ action: 'verifyArchives', next: STATE.archiveVerified, onFailure: ON_FAILURE.rollBack }),
  [STATE.archiveVerified]: Object.freeze({ action: 'fence', next: STATE.fenced, onFailure: ON_FAILURE.defer }),
  [STATE.fenced]: Object.freeze({ action: 'backUp', next: STATE.backedUp, onFailure: ON_FAILURE.rollBack }),
  [STATE.backedUp]: Object.freeze({ action: 'stageSuccessor', next: STATE.successorStaged, onFailure: ON_FAILURE.rollBack }),
  [STATE.successorStaged]: Object.freeze({ action: 'publish', next: STATE.published, onFailure: ON_FAILURE.rollBack }),
  [STATE.published]: Object.freeze({ action: 'finish', next: STATE.done, onFailure: ON_FAILURE.rollBackUnlessWritten }),
})

/**
 * The state groups of recovery.js settle's table (§2.10): `reuseArchives` before the fence (the table continues
 * after a crash; a staged archive is re-staged idempotently), `fenced` the span a crash rolls back (its frozen
 * read is gone); `terminal` states settle nothing (`done` alone is still watched, I5/I6).
 */
const RECOVERY = Object.freeze({
  reuseArchives: Object.freeze([STATE.pending, STATE.planned, STATE.archived, STATE.archiveVerified]),
  fenced: Object.freeze([STATE.fenced, STATE.backedUp, STATE.successorStaged]),
  terminal: Object.freeze([STATE.done, STATE.rolledBack, STATE.paused]),
})

/** Log and failure codes (journal `failure.code`, diagnostics). Never message content. */
const LOG_CODE = Object.freeze({
  /** Content search is off (an owner overlay switched it off): no switch, logged once, coordinator idle. */
  searchDisabled: 'history-search-disabled',
  /** A staged id already holds another log (SessionStore.stage). */
  idConflict: 'history-id-conflict',
  /** The pointer names neither the journal's source nor its successor: fail closed, no activation. */
  pointerUnknown: 'history-pointer-unknown',
  /** Not enough free space for the backup and the successor, or ENOSPC on a write. */
  noSpace: 'history-no-space',
  /** A read-back or backup digest differs (bad checksum, flipped byte). */
  corrupt: 'history-corrupt',
  /** The frozen log holds a required event type this DSH does not know. */
  unknownEvent: 'history-unknown-event',
  /** A built log fails DSH's stored-V4 validation before it is written (G0-2). */
  invalidLog: 'history-invalid-log',
  /** Cold parity, model-context equivalence or the discovery probe failed. */
  verifyFailed: 'history-verify-failed',
  /** The pointer could not be published or re-read as intended. */
  publishFailed: 'history-publish-failed',
  /** The successor could not be reopened as the manager. */
  reopenFailed: 'history-reopen-failed',
  /** A fence precondition failed (busy, not owned, lock, blockers, lease, head): the step waits; never journaled. */
  deferred: 'history-deferred',
  /** A step failed with an error that carries no history code (a host error, a participant's RebindError). */
  stepFailed: 'history-step-failed',
  /** A session accepted a write after its frozen head (§2.10 I6): the flip back, or a pause when the successor was written. */
  lateWrite: 'history-late-write',
  /** An owner message of the frozen source is neither archived nor carried by the successor (§2.10 I3): no switch. */
  ownerGap: 'history-owner-gap',
  /** An owner message of the frozen source is neither archived nor carried by the successor (§2.10 I3): no switch. */
  ownerGap: 'history-owner-gap',
  /** An owner message of the frozen source is neither archived nor carried by the successor (§2.10 I3): no switch. */
  ownerGap: 'history-owner-gap',
  /** The pointer was moved by something else than this rotation (§2.10 I5): everything follows the disk, no new rotation here. */
  pointerMoved: 'history-pointer-moved',
})

/** Background log lines (printf format); codes and ids only, never a message. */
const LOG = Object.freeze({
  searchDisabled: 'history trim is idle: DSH content search is off (%s)',
  deferred: 'history trim deferred for %s: %s',
  failed: 'history trim generation %d failed at %s (%s)',
  paused: 'history trim paused at generation %d; both logs are kept (%s)',
  pointerUnknown: 'the manager pointer names neither generation %d session (%s); the manager is not activated',
  rowAbsent: 'history trim starts nothing: the manager\'s preset has no %s row (an owner patch replaced its plugins)',
  recovered: 'history trim generation %d recovered from %s (%s)',
  jobFailed: 'history trim job failed (%s)',
  leaseRelease: 'history trim could not release the old session\'s write lease (%s)',
  stopped: 'history trim stopped in this process (%s); every copy is kept, the next start decides',
})

/**
 * The coordinator's own vocabulary (block B6): fence refusal reasons, the fault points a crash test
 * can cut at, and the stale-plan reason. Diagnostics only, never content.
 */
const ROTATION = Object.freeze({
  /** HistoryError.reason of a deferral (code LOG_CODE.deferred). */
  defer: Object.freeze({ busy: 'busy', notOwned: 'not-owned', lock: 'lock', lease: 'lease', head: 'head', blockersSeparator: ',' }),
  /** HistoryError.reason of a manifest or session that disagrees with its journal before a rebind (code LOG_CODE.corrupt, §2.10 I4). */
  ownership: 'ownership',
  /** HistoryError.reason of a plan that no longer matches the log (code LOG_CODE.verifyFailed). */
  stale: 'stale-plan',
  /** HistoryError.reason of a publish whose pointer no longer names the source (code LOG_CODE.publishFailed). */
  moved: 'pointer-moved',
  /**
   * Free space the backup step requires, in copies of the old log: the backup and the successor, which
   * carries only the source's tail (§2.4 "enough free space for backup + successor").
   */
  spaceCopies: 2,
  /** Fault points (test-only port): awaited with {point, phase} around each durable write. */
  fault: Object.freeze({
    journal: 'journal:', stage: 'stage:', backup: 'backup', seqMap: 'seqmap', manifest: 'manifest', pointer: 'pointer', rebind: 'rebind',
    before: 'before', after: 'after',
  }),
})

/**
 * rebind.js's vocabulary (block B5): participant ids, blocker codes and errors. Blocker codes are
 * deferral diagnostics, never message content.
 */
const REBIND = Object.freeze({
  /** Participant ids, in the order core registers them. */
  participant: Object.freeze({ notices: 'notices', mailWake: 'mail-wake', reminders: 'reminders', questions: 'questions' }),
  /** Blocker codes (deferral diagnostics; never message content). */
  blocker: Object.freeze({
    /** An ordinary notice is not yet accepted into the manager's queue. */
    noticePending: 'rebind-notice-pending',
    /** An accepted notice waits for the next turn's start to be injected. */
    noticeHeld: 'rebind-notice-held',
    /** A mail notice bound to the manager has no outcome its log can settle; moving it would make it pending again. */
    mailUnresolved: 'rebind-mail-unresolved',
    /** The owner's Stop holds mail wakes. */
    mailStopLocked: 'rebind-mail-stop-locked',
    /** A mail hand-off is in flight or its admission waits for a flush. */
    mailHandoff: 'rebind-mail-handoff',
    /** A reminder occurrence was handed over and is not settled. */
    reminderInFlight: 'rebind-reminder-in-flight',
    /** The reminder store cannot be read whole, so its references cannot be moved. */
    reminderStoreUnavailable: 'rebind-reminder-store-unavailable',
    /** A question card of the manager is not settled. */
    cardOpen: 'rebind-card-open',
    /** A question card of the manager has a reply that is not yet admitted. */
    cardOutbox: 'rebind-card-outbox',
    /** An amenity's question projected to the manager still waits for an answer (the owner, 2026-12-06: losing it is worse than delaying rotation). */
    questionWaiting: 'rebind-question-waiting',
    /** A participant's own check failed. */
    participantFailed: 'rebind-participant-failed',
  }),
  error: Object.freeze({
    participant: 'a rebind participant needs a unique non-empty id, blockers() and rebind()',
    managerId: 'blockers() needs the manager session id',
    sameSession: 'a rebind moves references between two different sessions',
    /** The SeqMap carries no event of the source session, so a source seq has no successor seq. */
    unmapped: 'rebind-seq-unmapped',
  }),
})

export const HISTORY = Object.freeze({
  /** The preset row (core's patch, inside `preset-fishball.config.plugins`) and the scoped service it provides. */
  row: Object.freeze({ id: 'history-trim', name: 'fishball-core/history-trim', service: 'fishballHistoryTrim' }),
  /** The agent-scope lookup the coordinator reads the row through (as heartbeat reads its compaction engine). */
  services: Object.freeze({ agentPresets: 'agentPresets', sessionPersistence: 'sessionPersistence', sessionQuery: 'sessionQuery', sessionController: 'sessionController', workspaceRegistry: 'workspaceRegistry', projectionCache: 'sessionProjectionCache', sessions: 'sessions' }),
  state: STATE,
  onFailure: ON_FAILURE,
  transitions: TRANSITIONS,
  recovery: RECOVERY,
  /** Generation of a pointer without `generation` (never rotated), as older cores wrote it. */
  firstGeneration: 0,
  /** Files under `<home>/fishball/` (the manager record's own folder, session.js). */
  files: Object.freeze({
    directory: 'history',
    journal: 'journal.json',
    manifest: 'manifest.json',
    seqMap: 'seqmap.json',
    /** The pointer a switch replaced (durable.js swap, §2.10 I2): kept, and linked back after a crash in the switch. */
    asideSuffix: '.prev',
    backup: 'backup',
    /** The process lock (fence.js): dsh-atomic-write's withFileLock appends its own '.lock'. */
    /** The pointer a switch replaced (durable.js swap, §2.10 I2): kept, and linked back after a crash in the switch. */
    asideSuffix: '.prev',
    lock: 'rotation',
    tempSuffix: '.tmp',
    encoding: 'utf8',
  }),
  /** `chat.json` fields: `sessionId` is the one older cores read; the other two are added by history trim. */
  pointer: Object.freeze({ sessionId: 'sessionId', generation: 'generation', manifest: 'manifest' }),
  journalVersion: 1,
  /** Archive session ids: the manager's prefix family, so an archive is recognisable beside the manager. */
  archiveIdPrefix: 'session-fishball-history-',
  /**
   * Every history session's title (owner, Q6/Q11, 2026-12-06): the prefix (with a fullwidth colon) and the
   * session's start as an ISO 8601 UTC timestamp to the second, `YYYY-MM-DDTHH:MM:SSZ` (archive-events.js
   * historyTitle). An archive starts at its first archived turn, the successor at its creation, so consecutive
   * titles delimit each segment (the next title's time is the previous segment's end). A clock read, never
   * model-written; UTC keeps a re-planned archive byte-equal whatever the host's time zone.
   */
  title: Object.freeze({ prefix: 'Fishball：', isoChars: 19, utc: 'Z' }),
  /** One archive session's own vocabulary (archive-events.js, block B2). */
  archive: Object.freeze({
    /**
     * The source of every archived assistant message. Like DSH's chat importer (IMPORTED_MODEL_SOURCE), the
     * archive names itself instead of a model: the prose is copied history, not a response of this session.
     */
    modelSource: Object.freeze({ kind: 'model', provider: 'fishball-history-archive', model: 'fishball-history-archive' }),
    role: Object.freeze({ system: 'system', user: 'user', assistant: 'assistant' }),
    /**
     * Message ids are `<archive id><separator><seq>`: deterministic, so building the same plan twice yields
     * the same log and digest (SessionStore.stage accepts a re-stage only with an equal digest).
     */
    messageIdSeparator: '#',
  }),
  /** The fixed fields of every header SessionStore.stage writes: a stored-V4 root session (unseeded, not delegated). */
  storedHeader: Object.freeze({ isSeeded: false, delegationDepth: 0 }),
  /** A staged log's content digest (SessionStore.stage idempotence, journal and manifest digests). */
  digest: Object.freeze({ algorithm: 'sha256', encoding: 'hex' }),
  /** DSH error names SessionStore maps to log codes (dsh-session-persistence errors.ts). */
  hostError: Object.freeze({ exists: 'SessionAlreadyExistsError' }),
  /** The persistence access of SessionStore.lease: single-writer ownership (dsh-session-persistence `open`). */
  leaseAccess: 'write',
  /** The persistence access of SessionStore.readCold: a reader beside any writer (dsh-session-persistence `open`). */
  readAccess: 'read',
  /**
   * DSH vocabulary the history modules read (dsh-session, dsh-compaction-basic; checked on 0.2.2-rc.3).
   * Step, assistant, attempt and text-block names are direct-reply.js's DIRECT, which B1 exports; Q4's
   * settled attempt is DIRECT.assistant or DIRECT.attempt (taskboard's memo reminder uses the same pair).
   */
  event: Object.freeze({
    sessionEvent: HOST.sessionEvent,
    turnStart: HOST.turnStart,
    turnEnd: HOST.turnEnd,
    userMessage: HOST.userMessage,
    systemMessage: 'system/message',
    toolCall: 'tool/call',
    toolResult: 'tool/result',
    compactionStart: 'compaction/start',
    compactionSummary: 'compaction/summary',
    compactionEnd: 'compaction/end',
    sessionTitle: 'session/title',
    /** Appended by DSH when a staged log is resumed (G0-1); not a write the successor accepted. */
    endSeed: 'session/end-seed',
  }),
  /** Surface operations and the checkpoint's source kind (dsh-session surface, dsh-compaction-basic). */
  surface: Object.freeze({ append: 'append', replace: 'replace' }),
  checkpointSource: 'compact-checkpoint',
  /** The kinds of assistant prose an archive turn carries (types.js ArchiveTurn). */
  proseKind: Object.freeze({ prose: 'prose', directReply: 'direct-reply', sent: 'sent', legacySent: 'legacy-sent' }),
  /**
   * The successor's first turn holds only an empty system head (G0-2: stored V4 logs need the head
   * inside an open turn and step, numbered from 1); carried turns are renumbered from the next one.
   */
  successor: Object.freeze({
    headTurn: 1, headStep: 1, systemSource: 'system-prompt',
    /**
     * Session state re-seeded in turn 1 from before the cut (owner, Q11, 2026-12-06: everything but the context
     * carries over). `all`: every event of the type, in order (DSH's goal fold replays each change strictly);
     * `latest`: the last one is the whole state (todo list, working directory). Events of these types from the
     * cut on travel with the tail.
     */
    // permission/preset too: without it DSH's permission plugin pins one on the successor's first resume,
    // which would count as an accepted write and turn every roll back after publication into a pause.
    reseed: Object.freeze({ all: Object.freeze(['goal/change']), latest: Object.freeze(['todo/write', 'working-directory/change', 'permission/preset']) }),
  }),
  /**
   * The sidebar's search filters (dsh-api-session-controller list.ts), the fallback for the discovery
   * probe if the controller route cannot be called server-side (G0-4 showed it can).
   */
  searchFilters: Object.freeze({ types: Object.freeze(['user/message', 'assistant/message']), surface: 'current' }),
  logCode: LOG_CODE,
  log: LOG,
  rebind: REBIND,
  rotation: ROTATION,
  logger: 'fishball-history-trim',
})
