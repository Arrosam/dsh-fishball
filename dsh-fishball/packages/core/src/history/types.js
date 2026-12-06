/**
 * History trim's data types and ports (ARCHITECTURE.md §2.1, §2.2; block B0), as JSDoc typedefs for
 * the modules of blocks B1–B8. No runtime code: the enums are HISTORY's (constants.js) and the file
 * shapes are validated by schema.js.
 *
 * G0 spike facts folded in (dsh-fishball/spikes/history-trim/README.md):
 * - DSH's stored-V4 reader is stricter than `Session.create`: it requires turns numbered densely from 1,
 *   the system head inside an open turn and step, every message inside its turn and step. A log that
 *   passes `Session.create` but not the stored reader is written fine and then breaks EVERY content
 *   search of the profile (`SESSION_QUERY_PERSISTENCE_FAILED`), so SessionStore.stage validates
 *   with DSH's own stored-V4 rules before `persistence.create`.
 * - A compaction can split a turn (it shadowed a turn's user message and kept its reply), so a
 *   successor carries whole turn envelopes with their live nodes only.
 * - Resuming a staged log appends `session/end-seed`; that is not a write the successor accepted.
 *
 * @module
 */

/** @typedef {string} SessionId */
/** @typedef {number} Seq a session event's `seq` (contiguous from 0) */

/**
 * One original event, stable across generations.
 * @typedef {{sessionId: SessionId, seq: Seq}} SourceRef
 */

/**
 * `<home>/fishball/chat.json`. `sessionId` is the physical id and the only field older cores read.
 * @typedef {{sessionId: SessionId, generation?: number, manifest?: string}} Pointer
 * `generation` absent = HISTORY.firstGeneration (never rotated); `manifest` is `history/<g>/manifest.json`.
 */

/**
 * What earlier generations already archived.
 * @typedef {{sources: {sessionId: SessionId, fromSeq: Seq, toSeq: Seq}[], lastCompactionId?: string}} Coverage
 */

/** @typedef {{type: 'text', text: string}} ArchiveBlock verbatim; never trimmed, joined or summarized */

/**
 * One archive turn: the genuine owner message (never a checkpoint, inbox echo or injected notice) and
 * the assistant prose in order, each entry tagged with its HISTORY.proseKind and its source events.
 * @typedef {{
 *   user?: {blocks: ArchiveBlock[], source: SourceRef},
 *   assistant: {blocks: ArchiveBlock[], sources: SourceRef[], kind: 'prose'|'direct-reply'|'sent'|'legacy-sent'}[],
 *   time: number,
 * }} ArchiveTurn  `time` is the original event time
 */

/**
 * @typedef {{
 *   generation: number, sourceSessionId: SessionId, frozenHead: Seq,
 *   boundary: {compactionId: string, endSeq: Seq, settledSeq: Seq},
 *   turns: ArchiveTurn[],
 *   segments: {sessionId: SessionId, turnRange: [number, number], digest: string}[],
 *   coverageAfter: Coverage,
 * }} ArchivePlan  `boundary.settledSeq` is the first settled attempt after the compaction (Q4)
 */

/** @typedef {{successorSeq: Seq, source: SourceRef}} SeqMapEntry one carried event */
/** @typedef {{sourceTurn: number, successorTurn: number}} TurnMapEntry one renumbered turn (G0-2) */
/**
 * `history/<g>/seqmap.json`: a bijection on carried events (synthetic successor events, such as the
 * empty system head of turn 1, have no source and are not listed) and the turn renumbering, which
 * maps `lastLegacyTurn` and direct-reply markers (B3).
 * @typedef {{seqs: SeqMapEntry[], turns: TurnMapEntry[]}} SeqMap
 */

/**
 * `history/<g>/manifest.json`.
 * @typedef {{
 *   generation: number, previous: SessionId, current: SessionId, frozenHead: Seq,
 *   archives: {sessionId: SessionId, digest: string, messages: number}[],
 *   seqMap: string, coverage: Coverage, createdAt: number,
 * }} Manifest  `seqMap` is the seqmap file's name
 */

/**
 * One of HISTORY.state's values; `rolled-back` and `paused` are the terminal non-success states.
 * @typedef {'pending'|'planned'|'archived'|'archive-verified'|'fenced'|'backed-up'|'successor-staged'
 *   |'published'|'reopened'|'rebound'|'retired'|'complete'|'cleaned'|'rolled-back'|'paused'} RotationState
 */

/**
 * `history/<g>/journal.json`. Every id is written here before the object it names exists.
 * `failure.code` is one of HISTORY.logCode, never message content.
 * @typedef {{
 *   version: 1, generation: number, state: RotationState, sourceSessionId: SessionId,
 *   trigger: {compactionId: string, endSeq: Seq},
 *   frozenHead?: Seq, plannedDigest?: string,
 *   archives: {sessionId: SessionId, intent: true, staged?: true, verified?: true, digest?: string}[],
 *   successor?: {sessionId: SessionId, stagedHead?: Seq, digest?: string},
 *   backup?: {path: string, bytes: number, sha256: string},
 *   frozen?: {head: Seq, digest: string}, reverse?: true,
 *   failure?: {code: string, at: RotationState},
 *   updatedAt: number,
 * }} Journal  `frozen`: the source at the fence; `reverse`: the roll back intent (ARCHITECTURE.md §2.10)
 */

/**
 * The row's service in the agent's preset scope (HISTORY.row.service), read with
 * `agentPresets.serviceFor(live, HISTORY.row.service)`. Absent (another preset, an older profile,
 * the row disabled) means no new rotation starts; recovery still runs.
 * @typedef {{enabled: boolean}} HistoryTrimService
 */

/**
 * session-store.js (B2): the only module that touches DSH persistence and workspace for history.
 * - `stage`: DSH's stored-V4 validation (G0-2) and `Session.create`, then
 *   `persistence.create → append → flush → close`, the projection cache's cold snapshot and
 *   `workspace.attachSession` (the chat importer's writer). Idempotent: an existing complete session
 *   with the same digest is accepted; any other existing one fails with HISTORY.logCode.idConflict.
 * - `readCold`: `sessionQuery.readSession` (no live agent).
 * - `lease`: `persistence.open(id, 'write')`; refused with SessionAlreadyOwnedError while another
 *   writer, a resume or another process holds it (G0-6).
 * - `retire`: `detachSession` + `archiveSession`; idempotent.
 * - `remove`: Q3 (owner: delete directly): removes `stat().location`'s folder under the lease, only
 *   after `complete`; `list()`, `stat()` and content search then no longer name it (G0-5).
 * @typedef {{
 *   stage(header: {id: SessionId, cwd: string, createdAt: number}, events: object[]): Promise<void>,
 *   readCold(id: SessionId): Promise<object[]>,
 *   lease(id: SessionId): Promise<{release(): Promise<void>}>,
 *   stat(id: SessionId): Promise<object|undefined>,
 *   retire(id: SessionId): Promise<void>,
 *   remove(id: SessionId, guard?: () => Promise<void>, held?: object): Promise<void>,
 *   restore(id: SessionId): Promise<void>,
 * }} SessionStore  `restore` (B6) undoes `retire`: unarchiveSession, then the cwd's workspace membership
 */

/**
 * The pure builders (B1–B3).
 * - coverage.js `coverage(events, previous, origin)`: the superseded originals since `previous` with
 *   their log-only pairs, the boundary and the Coverage after them, or undefined when nothing new is
 *   eligible. `origin` names the log: a SeqMap-carried event keeps its original SourceRef.
 * - projection.js `project(covered, origin)`: ArchiveTurn[] by the reply rules exported from direct-reply.js.
 * - archive-events.js `archiveEvents(turns, header)`: one archive session's importer-shaped events
 *   (node 0 an empty system head inside turn 1, unshadowed appends only).
 * - successor-events.js `successorEvents(frozen, {sessionId, policies, model})`: the seed and its
 *   SeqMap: the non-surface prelude, turn 1 with an empty system head, the checkpoint as an ordinary
 *   append, then whole carried turns renumbered from 2 (G0-2).
 * @typedef {{sessionId: SessionId, seqMap?: SeqMap}} LogOrigin  the log's id; seqMap only for a successor log
 * @typedef {(events: object[], previous: Coverage, origin: LogOrigin) => ({covered: object[], boundary: ArchivePlan['boundary'], after: Coverage}|undefined)} CoverageFn
 * @typedef {(covered: object[], origin: LogOrigin) => ArchiveTurn[]} ProjectFn
 * @typedef {(turns: ArchiveTurn[], header: {id: SessionId, cwd: string, createdAt: number}) => object[]} ArchiveEventsFn
 * @typedef {(frozen: object[], options: {sessionId: SessionId, origin: LogOrigin, policies: {sandbox: string, approval: string}, model?: object, projections?: object[]}) => {events: object[], seqMap: SeqMap}} SuccessorEventsFn
 */

/**
 * verify.js (B7). The discovery probe follows the manager's `session_search` request (owner decision
 * after G0-3), then the archive is compared cold.
 * @typedef {{ok: true}|{ok: false, code: string, reason: string}} Verdict `code` is one of HISTORY.logCode
 * @typedef {(plan: ArchivePlan, ports: {store: SessionStore, query: object, cwd: string}) => Promise<Verdict>} VerifyArchiveFn
 * @typedef {(sourceFrozen: object[], successor: {id: SessionId, events: object[]}, projections?: object[]) => Promise<Verdict>} VerifyContextFn
 */

/**
 * rebind.js (B5). A holder of the manager's physical id.
 * @typedef {{
 *   id: string,
 *   blockers(managerId: SessionId): Promise<string[]>,
 *   rebind(change: {from: SessionId, to: SessionId, createdAt: number, seqMap: SeqMap}): Promise<void>,
 * }} RebindParticipant  `blockers`: codes, empty = may rotate now; `rebind` is idempotent
 */

/**
 * rotation.js (B6).
 * @typedef {{
 *   observe(live: object, event: object): void,
 *   notice(trigger?: {sessionId: SessionId, compactionId: string, endSeq: Seq}): void,
 *   recover(): Promise<unknown>,
 *   resume(): Promise<void>,
 *   close(): Promise<void>,
 * }} RotationCoordinator  `observe`/`notice` only queue; `recover` runs before any manager activation,
 *   `resume` at app ready (ARCHITECTURE.md §2.7)
 */

/**
 * The narrow port session.js gives the coordinator (B6). `quiesce` shares the single-flight
 * activation slot with `prepare()`, so activation and rotation never interleave.
 * @typedef {{
 *   live(): object|undefined,
 *   quiesce(fn: (frozen: {id: SessionId}) => Promise<any>): Promise<any>,
 *   publish(next: Pointer, check?: () => Promise<void>): Promise<void>,
 *   reopen(): Promise<object>,
 *   recorded(): Pointer|undefined,
 *   files: object,
 *   policy: {sandbox: string, approval: string},
 * }} ManagerPort  `files` is journal.js's store over `<home>/fishball`; the fence reads the frozen head
 */

export {}