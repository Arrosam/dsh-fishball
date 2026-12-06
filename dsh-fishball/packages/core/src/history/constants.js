/**
 * History trim's vocabulary (docs/design/history-trim/ARCHITECTURE.md §1.2, §2; block B0). Every
 * name, file, state, event type and log code the history modules use lives here, so behaviour code
 * holds no bare value. Data only: no function of this module decides anything.
 *
 * Owner decisions (2026-12-06) this file encodes: content search is on (Q1, core's patch); the old
 * full log's folder is deleted directly once the switch, the successor's reopen and the old
 * session's retirement are verified (Q3); the switch waits for the first settled model attempt after
 * the compaction (Q4); trim is on by default in the fishball preset (`config.js`).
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
  reopened: 'reopened',
  rebound: 'rebound',
  retired: 'retired',
  complete: 'complete',
  cleaned: 'cleaned',
  // Terminal non-success states.
  rolledBack: 'rolled-back',
  paused: 'paused',
})

/**
 * What a failure in a state leads to (§2.3, §2.6). `rollBack`: nothing outside the owned set has
 * changed yet (before publication), so the owned objects are undone and the generation ends
 * rolled-back. `rollBackUnlessWritten`: after publication, the pointer goes back only while the
 * successor has accepted no write under the fence, otherwise the generation pauses with both logs
 * kept. `forward`: from `complete` on, recovery only finishes forward. `defer`: the fence's
 * preconditions (idle agent, no blockers, process lock, write lease, unchanged head) failed; nothing is
 * undone and the generation waits in its state for the next attempt (§2.3 "defers, never cancels").
 */
const ON_FAILURE = Object.freeze({ rollBack: 'roll-back', rollBackUnlessWritten: 'roll-back-unless-written', forward: 'forward', defer: 'defer' })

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
  [STATE.published]: Object.freeze({ action: 'reopen', next: STATE.reopened, onFailure: ON_FAILURE.rollBackUnlessWritten }),
  [STATE.reopened]: Object.freeze({ action: 'rebind', next: STATE.rebound, onFailure: ON_FAILURE.rollBackUnlessWritten }),
  [STATE.rebound]: Object.freeze({ action: 'retire', next: STATE.retired, onFailure: ON_FAILURE.rollBackUnlessWritten }),
  [STATE.retired]: Object.freeze({ action: 'markComplete', next: STATE.complete, onFailure: ON_FAILURE.rollBackUnlessWritten }),
  [STATE.complete]: Object.freeze({ action: 'cleanUp', next: STATE.cleaned, onFailure: ON_FAILURE.forward }),
})

/**
 * Startup recovery per journal state (§2.5), before any manager activation and whether trim is
 * enabled or not. `none`: nothing to do. `reuseArchives`: the pointer still names the old session;
 * verified archives are kept for reuse under the same plan digest, unverified staged ones removed.
 * `rollBack`: the old pointer stands; the staged successor goes, the old log is checked against the
 * backup, the old session resumes. `forward`: the pointer names the successor; finish every later
 * step idempotently. A pointer naming neither id fails closed (`LOG_CODE.pointerUnknown`).
 */
const RECOVERY = Object.freeze({
  none: Object.freeze([STATE.cleaned, STATE.rolledBack]),
  reuseArchives: Object.freeze([STATE.pending, STATE.planned, STATE.archived, STATE.archiveVerified]),
  rollBack: Object.freeze([STATE.fenced, STATE.backedUp, STATE.successorStaged]),
  forward: Object.freeze([STATE.published, STATE.reopened, STATE.rebound, STATE.retired, STATE.complete]),
  /** Kept as is: reconciliation after a paused generation is never automatic (§2.6). */
  hold: Object.freeze([STATE.paused]),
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
  /** SessionStore.remove refused a stored location that is not one session's own jsonl folder. */
  removeRefused: 'history-remove-refused',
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
  /**
   * T9 §2.8 layer 3: the old log accepted a write after the frozen head (a stale tab, a delivery by the old
   * id), so cleanup deletes nothing and the generation pauses with both logs kept.
   */
  lateWrite: 'history-late-write',
  /**
   * T9 §2.8: a roll back after publication was interrupted after it published the previous pointer (the
   * journal is past published while the pointer names the source). Fail closed; reconciled by hand.
   */
  rollbackInterrupted: 'history-rollback-interrupted',
  /** A session a removal found is not the one the journal says this generation staged: it is kept (review P1-7). */
  notOwned: 'history-not-owned',
})

/** Background log lines (printf format); codes and ids only, never a message. */
const LOG = Object.freeze({
  searchDisabled: 'history trim is idle: DSH content search is off (%s)',
  deferred: 'history trim deferred for %s: %s',
  failed: 'history trim generation %d failed at %s (%s)',
  paused: 'history trim paused at generation %d; both logs are kept (%s)',
  pointerUnknown: 'the manager pointer names neither generation %d session (%s); the manager is not activated',
  rollbackInterrupted: 'history trim generation %d was rolling back after its switch when the process stopped (journal state %s; the pointer names %s; previous session %s, successor %s). The manager is not started so that neither log is lost; both sessions are kept. Reconcile by hand as ARCHITECTURE.md §2.8 describes (journal %s)',
  rowAbsent: 'history trim starts nothing: the manager\'s preset has no %s row (an owner patch replaced its plugins)',
  recovered: 'history trim generation %d recovered from %s (%s)',
  jobFailed: 'history trim job failed (%s)',
  leaseRelease: 'history trim could not release the old session\'s write lease (%s)',
  kept: 'history trim kept session %s (%s)',
  stopped: 'history trim stopped in this process (%s); every copy is kept, the next start decides',
})

/**
 * The coordinator's own vocabulary (block B6): fence refusal reasons, the fault points a crash test
 * can cut at, and the stale-plan reason. Diagnostics only, never content.
 */
const ROTATION = Object.freeze({
  /** HistoryError.reason of a deferral (code LOG_CODE.deferred). */
  defer: Object.freeze({ busy: 'busy', notOwned: 'not-owned', lock: 'lock', lease: 'lease', head: 'head', blockersSeparator: ',' }),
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
    journal: 'journal:', stage: 'stage:', remove: 'remove:', backup: 'backup', seqMap: 'seqmap', manifest: 'manifest',
    pointer: 'pointer', rebind: 'rebind', retire: 'retire', backupRemoved: 'backup-removed', before: 'before', after: 'after',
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
    backup: 'backup',
    /** The process lock (fence.js): dsh-atomic-write's withFileLock appends its own '.lock'. */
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
  /** The persistence location kind whose folder SessionStore.remove may delete (dsh-session-persistence-jsonl). */
  removableLocation: 'jsonl',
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