/**
 * History trim's vocabulary (docs/design/history-trim/ARCHITECTURE.md §1.2, §2), so behaviour code holds
 * no bare value. Data only. Owner decisions encoded: content search is on (Q1); nothing is ever deleted
 * (§2.5 I1); the switch waits for the first settled model attempt after the compaction (Q4).
 * Host facts (G0 spike, removed from the branch; its README is in git at 88e26e4d): stored V4 logs number turns densely
 * from 1 with the system head inside turn 1 (G0-2); resuming a staged log appends `session/end-seed`.
 */
import { HOST } from '../events/constants.js'

const STATE = Object.freeze({
  /** One attempt's intent list, written once inside the fence before any id it names is created (§2.0). */
  staging: 'staging',
  /** The pointer switch happened: from here a generation only goes forward. */
  published: 'published',
  /** Terminal: the successor is the manager and every reference moved; every log is kept (§2.5 I1). */
  done: 'done',
  /** The attempt ended before the switch; every id it lists stays recorded and stored. With a failure its boundary is not retried. */
  abandoned: 'abandoned',
})

/**
 * The journal's edges (§2.0). `start`: a new generation's first state (abandoned: an in-memory plan declined). An
 * abandoned attempt without failure is resumed as staging only with every id and the frozen log unchanged (journal.js).
 */
const TRANSITIONS = Object.freeze({
  start: Object.freeze([STATE.staging, STATE.abandoned]),
  from: Object.freeze({
    [STATE.staging]: Object.freeze([STATE.published, STATE.abandoned]),
    [STATE.abandoned]: Object.freeze([STATE.staging]),
    [STATE.published]: Object.freeze([STATE.done]),
  }),
})

/** Log and failure codes (journal `failure.code`, diagnostics). Never message content. */
const LOG_CODE = Object.freeze({
  searchDisabled: 'history-search-disabled', // content search is off: no switch, logged once, coordinator idle
  idConflict: 'history-id-conflict', // a staged id already holds another log
  pointerUnknown: 'history-pointer-unknown', // the switch's folder fsync failed: the coordinator stops, the next start reads the disk
  noSpace: 'history-no-space', // ENOSPC
  corrupt: 'history-corrupt', // a stored file or log differs from its journaled digest
  unknownEvent: 'history-unknown-event', // the frozen log holds a required event type this DSH does not know
  invalidLog: 'history-invalid-log', // a built log fails DSH's stored-V4 validation before it is written
  verifyFailed: 'history-verify-failed',
  publishFailed: 'history-publish-failed',
  reopenFailed: 'history-reopen-failed',
  deferred: 'history-deferred', // a precondition failed: the attempt waits (journaled only as an abandoned attempt without failure)
  stepFailed: 'history-step-failed', // an error without a history code (a host error, a RebindError)
  ownerGap: 'history-owner-gap', // §2.5 I3
})

/** Background log lines (printf format); codes and ids only, never a message. */
const LOG = Object.freeze({
  searchDisabled: 'history trim is idle: DSH content search is off (%s)',
  deferred: 'history trim deferred for %s: %s',
  failed: 'history trim generation %d abandoned (%s)',
  lateWrite: 'history trim generation %d: the replaced session %s accepted a write after the switch; it stays there',
  rowAbsent: 'history trim starts nothing: the manager\'s preset has no %s row (an owner patch replaced its plugins)',
  recovered: 'history trim generation %d: %s → %s at settle',
  starved: 'history trim skipped %d attempts in a row; it retries from scratch when the manager is quiet',
  jobFailed: 'history trim job failed (%s)',
  leaseRelease: 'history trim could not release the old session\'s write lease (%s)',
  stopped: 'history trim stopped in this process (%s); every copy is kept, the next start decides',
  recoverBusy: 'history trim start-up settle skipped: the process lock stayed busy for %d tries; the first job settles',
})

/** The coordinator's vocabulary: deferral and failure reasons, crash-test fault points. Diagnostics only. */
const ROTATION = Object.freeze({
  defer: Object.freeze({
    busy: 'busy', notOwned: 'not-owned', lock: 'lock', lease: 'lease', head: 'head', closed: 'closed', blockersSeparator: ',',
    /** The latest journal changed between the job's settle and its fence (another coordinator wrote one meanwhile). */
    journal: 'journal',
    /** fence.js admit: blockers that do not answer within blockersMs defer (a participant queue waiting on the quiesce). */
    blockersLate: 'blockers-late', blockersMs: 10_000,
  }),
  moved: 'pointer-moved', // the pointer no longer names the source (a deferral before the commit, publishFailed at the switch)
  ownership: 'ownership', // §2.5 I4 (corrupt)
  /**
   * §2.0 bounded retries: after an attempt that did not publish, none starts before backoffMs (notices inside the window
   * end their job); every warnEvery-th consecutive skipped attempt is logged with the count (LOG.starved).
   */
  retry: Object.freeze({ backoffMs: 60_000, warnEvery: 10 }),
  /**
   * Start-up settle (recover) against a busy process lock (a closing coordinator's commit in this process, another
   * process): up to `tries` lock attempts (each waits withFileLock's own timeout) with backoffMs between them, then the
   * start goes on unsettled (LOG.recoverBusy) and the first job settles. A busy lock never refuses the manager.
   */
  recover: Object.freeze({ tries: 5, backoffMs: 1_000 }),
  /** Fault points (test-only port): awaited with {point, phase} around each durable write. */
  fault: Object.freeze({
    journal: 'journal:', stage: 'stage:', seqMap: 'seqmap', manifest: 'manifest', pointer: 'pointer', rebind: 'rebind',
    before: 'before', after: 'after',
  }),
})

/** rebind.js's vocabulary. Blocker codes are deferral diagnostics, never message content. */
const REBIND = Object.freeze({
  /** Participant ids, in the order core registers them. */
  participant: Object.freeze({ notices: 'notices', mailWake: 'mail-wake', reminders: 'reminders', questions: 'questions' }),
  blocker: Object.freeze({
    noticePending: 'rebind-notice-pending', // an ordinary notice is not yet in the manager's queue
    noticeHeld: 'rebind-notice-held', // an accepted notice waits for the next turn's start
    /** A mail notice bound to the manager has no outcome its log can settle; moving it would make it pending again. */
    mailUnresolved: 'rebind-mail-unresolved',
    mailStopLocked: 'rebind-mail-stop-locked', // the owner's Stop holds mail wakes
    mailHandoff: 'rebind-mail-handoff', // a hand-off is in flight or its admission waits for a flush
    reminderInFlight: 'rebind-reminder-in-flight', // an occurrence was handed over and is not settled
    reminderStoreUnavailable: 'rebind-reminder-store-unavailable', // the store cannot be read whole
    cardOpen: 'rebind-card-open', // a manager question card is not settled
    cardOutbox: 'rebind-card-outbox', // a manager card reply is not yet admitted
    /** An amenity's question to the manager still waits for an answer (owner, 2026-12-06: losing it is worse than delaying rotation). */
    questionWaiting: 'rebind-question-waiting',
    participantFailed: 'rebind-participant-failed',
  }),
  error: Object.freeze({
    participant: 'a rebind participant needs a unique non-empty id, blockers() and rebind()',
    managerId: 'blockers() needs the manager session id',
    sameSession: 'a rebind moves references between two different sessions',
    unmapped: 'rebind-seq-unmapped', // the SeqMap carries no event of the source session
  }),
})

export const HISTORY = Object.freeze({
  /** The preset row (core's patch, inside `preset-fishball.config.plugins`) and the scoped service it provides. */
  row: Object.freeze({ id: 'history-trim', name: 'fishball-core/history-trim', service: 'fishballHistoryTrim' }),
  /** Host service names, read per call through `ctx.get`. */
  services: Object.freeze({ agentPresets: 'agentPresets', sessionPersistence: 'sessionPersistence', sessionQuery: 'sessionQuery', workspaceRegistry: 'workspaceRegistry', projectionCache: 'sessionProjectionCache', sessions: 'sessions', sessionProjections: 'sessionProjections' }),
  state: STATE,
  transitions: TRANSITIONS,
  firstGeneration: 0, // a pointer without `generation` (never rotated), as older cores wrote it
  files: Object.freeze({
    directory: 'history',
    journal: 'journal.json',
    manifest: 'manifest.json',
    seqMap: 'seqmap.json',
    lock: 'rotation', // fence.js; withFileLock appends its own '.lock'
    tempSuffix: '.tmp',
    encoding: 'utf8',
  }),
  /** `chat.json` fields: `sessionId` is the one older cores read; the other two are added by history trim. */
  pointer: Object.freeze({ sessionId: 'sessionId', generation: 'generation', manifest: 'manifest' }),
  journalVersion: 1,
  archiveIdPrefix: 'session-fishball-history-', // the manager's prefix family, so an archive is recognisable beside it
  /**
   * Every history session's title (owner Q6/Q11): the prefix and the session's start as `YYYY-MM-DDTHH:MM:SSZ`.
   * An archive starts at its first archived turn, the successor at its creation, so consecutive titles delimit the
   * segments. A clock read, never model-written; UTC keeps a re-planned archive byte-equal in any time zone.
   */
  title: Object.freeze({ prefix: 'Fishball：', isoChars: 19, utc: 'Z' }),
  archive: Object.freeze({
    /** Like DSH's chat importer (IMPORTED_MODEL_SOURCE), an archive names itself, not a model: its prose is copied history. */
    modelSource: Object.freeze({ kind: 'model', provider: 'fishball-history-archive', model: 'fishball-history-archive' }),
    role: Object.freeze({ system: 'system', user: 'user', assistant: 'assistant' }),
    /** Message ids `<archive id>#<seq>` are deterministic: SessionStore.stage accepts a re-stage only with an equal digest. */
    messageIdSeparator: '#',
  }),
  /** Every header SessionStore.stage writes is a stored-V4 root session (unseeded, not delegated). */
  storedHeader: Object.freeze({ isSeeded: false, delegationDepth: 0 }),
  digest: Object.freeze({ algorithm: 'sha256', encoding: 'hex' }),
  hostError: Object.freeze({ exists: 'SessionAlreadyExistsError' }),
  leaseAccess: 'write', // SessionStore.lease: single-writer ownership (dsh-session-persistence `open`)
  readAccess: 'read', // SessionStore.readCold: a reader beside any writer
  /**
   * DSH event types (dsh-session, dsh-compaction-basic; checked on 0.2.2-rc.3). Step, assistant, attempt and text-block
   * names are direct-reply.js's DIRECT; Q4's settled attempt is DIRECT.assistant or DIRECT.attempt.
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
    endSeed: 'session/end-seed', // appended by DSH when a staged log is resumed (G0-1); not an accepted write
  }),
  surface: Object.freeze({ append: 'append', replace: 'replace' }),
  checkpointSource: 'compact-checkpoint',
  proseKind: Object.freeze({ prose: 'prose', directReply: 'direct-reply', sent: 'sent', legacySent: 'legacy-sent' }),
  /** Turn 1 holds only an empty system head (G0-2: the head must sit inside an open turn and step); carried turns follow. */
  successor: Object.freeze({
    headTurn: 1, headStep: 1, systemSource: 'system-prompt',
    /**
     * State re-seeded in turn 1 from before the cut (owner Q11: everything but the context carries over). `all`: every
     * event, in order (DSH's goal fold replays each change; plan mode's `entered` stays true once any plan/mode was
     * active); `latest`: the last one is the whole state. permission/preset: else DSH's permission plugin pins one on
     * the first resume. Later events travel with the tail.
     */
    reseed: Object.freeze({ all: Object.freeze(['goal/change', 'plan/mode']), latest: Object.freeze(['todo/write', 'working-directory/change', 'permission/preset']) }),
    /** Projection units that drive the agent (I3): the successor's must equal the source's; statistics, usage, title differ. */
    state: Object.freeze(['goal', 'plan', 'permissions', 'todos', 'inbox', 'worktree']),
  }),
  logCode: LOG_CODE,
  log: LOG,
  rebind: REBIND,
  rotation: ROTATION,
  logger: 'fishball-history-trim',
})