# History trim: architecture

Status: architecture for review (2026-12-06). Builds on the owner-approved [plan](<README.md>); nothing here is implemented. Host facts are from DSH 0.2.2-rc.3 sources (paths are relative to that version's `node_modules/@deepseek-ai/`). Statements marked **gate** must be proved in the architecture spike (G0) before the dependent block is merged.

## 0. Summary of decisions

| Topic | Decision |
| --- | --- |
| Package | Inside **fishball-core** (`src/history/`), no new package. Its trigger is a plugin row inside the `fishball` agent preset, so the feature is preset-only and on by default. |
| Archive sessions | Written cold, exactly as DSH's chat importer writes sessions: `Session.create` validation, then `sessionPersistence.create → append → flush → close`, then `workspace.attachSession` (`dsh-deepseek-chat-import/src/importer.ts:546-575`). |
| Successor | Staged cold with the **same** writer (header `isSeeded: false`), never as a live agent; resumed as the manager only after the pointer is published. No fork: `buildForkSeed` always copies the full prefix (`dsh-session/src/fork.ts:21-30`). |
| Fence | Two layers: Fishball's process lock (`withFileLock` from the `dsh-atomic-write` peer) and DSH's cross-process session write lease (`flock` on `session.lock`, `dsh-session-persistence-jsonl/src/lease.ts`), taken with `sessionPersistence.open(id, 'write')` after the live manager is disposed. |
| Pointer | `<home>/fishball/chat.json` keeps `sessionId` (older cores still read it) and gains `generation` and `manifest`. Published with an fsynced temp file, a same-directory rename and a directory fsync. |
| Retirement | Supported APIs first: `workspace.detachSession` and `workspaceRegistry.archiveSession` (its `ArchivedSessionGate` blocks model steps). DSH has **no** delete API, so removing the old log goes through one adapter (`session-store.js#remove`) after cutover is complete. This is open question Q3. |
| Search | Enable DSH's content search in core's patch (`session-query-sqlite`, `openAt: first-search`), which is DSH's documented override (`dsh-base/cordis.patch.yml:149-161`). Add `dsh-tool-session-query` to the Fishball preset. See §8. |
| Shared code | No new `fishball-shared` module: every new runtime module has one user (core). The reply rules are **exported** from `manager/direct-reply.js`, not copied. Tests get one new Fishball-side helper (`fishball-test-helpers/session-fixture`). The connector side and `dsh-test-support` are untouched. |

## 1. Module and file layout

### 1.1 Why fishball-core and not a new package

1. Recovery must run **before** any manager activation, even with trim disabled ([plan](<README.md>), "UI and lifecycle"). Only [session.js](<../../../dsh-fishball/packages/core/src/manager/session.js>) owns activation, and it already owns `chat.json`.
2. Every physical-ID reference to rebind belongs to core: reminders, the notify queue, mail wake, ask cards and direct-reply markers.
3. The packaging rules say that no amenity imports core and core imports no amenity ([package layout](<../../../dsh-fishball/docs/package-layout.md>), [packaging-bundle](<../packaging-bundle/README.md>)). A separate `fishball-history-trim` package would need a wide new `fishballInstance` seam (fence, pointer, rebind, recovery), version coupling, a fourth bundled member row and a recovery path that still lives in core. **Rejected.**
4. R-ARCH-08 (strict): a module with a single user lives in that user, so nothing goes to `fishball-shared`.

### 1.2 Files

New, all owned by fishball-core:

```
dsh-fishball/packages/core/
  src/history/
    constants.js        HISTORY: states, file names, event types, log codes, limits (no bare values elsewhere)
    types.js            JSDoc typedefs of §2 (no runtime code besides frozen enums from constants)
    config.js           schemastery schema of the preset row's config + defaults
    row.js              preset plugin row: provides the scoped 'fishballHistoryTrim' service (config + enabled)
    coverage.js         pure: superseded originals since the last covered seq (checkpoint ancestry, pairs)
    projection.js       pure: covered events -> ArchiveTurn[] (owner text, assistant prose, sent replies)
    archive-events.js   pure: ArchiveTurn[] -> V4 events for one archive session (importer-shaped)
    successor-events.js pure: frozen log -> successor seed events + SeqMap
    session-store.js    host adapter: stage(header, events), readCold(id), stat, retire(id), remove(id)
    durable.js          fsynced atomic JSON write, directory fsync, copy-with-digest, free-space check
    journal.js          generation folders, journal/manifest/pointer read+write (uses durable.js)
    verify.js           cold parity, model-context equivalence, native discovery probe
    fence.js            process lock + idle preconditions + write lease; release on every exit path
    writer.js           (B6) durable writes with the test-only fault points; journal writes by state
    steps.js            (B6) one function per table action + the two undo paths of §2.6
    rebind.js           RebindRegistry: blockers() and rebind(oldId, newId) across participants
    rotation.js         RotationCoordinator: the state machine of §2.3 (one job at a time)
    recovery.js         startup recovery per journal state (§2.5)
    index.js            createHistory(ctx, deps): wires the above; the only import main/index.js uses
  tests/history.test.mjs + tests/history/      (§5)
```

Changed (surgical):

| File | Change |
| --- | --- |
| `core/cordis.patch.yml` | adds the `history-trim` row to `preset-fishball.config.plugins`, the `tool-session-query` preset row (§8) and the `session-query-sqlite` profile row (§8, Q1) |
| `core/package.json` | exports `./history-trim` → `./src/history/row.js` (a path row inside the package would be a second client source; same rule as `./main`) |
| `src/manager/session.js` | reads and writes the extended pointer through `history/journal.js`; `start()` awaits `history.recover()` before `readRecord`; new internal `swap(generation)` (dispose, then reopen on the published id) serialized with `prepare()`; exposes `quiesce()` / `resumeAfter()` to the coordinator only |
| `src/manager/direct-reply.js` | **exports** `turnReducer`, `ownerMessage`, `deliveredMessage`, `hasReply` and `DIRECT` (no behaviour change) for projection.js and successor-events.js |
| `src/manager/service.js` | rebind participant: pending/held notices block; `sessionId`/`sessionCreatedAt` of non-terminal entries are rewritten |
| `src/manager/reminders.js` | rebind participant: `task.sessionId` rewritten under its own store writer; a delivery in flight blocks |
| `src/manager/mail-wake.js` | blocker while a stop record is locked or a handoff awaits flush; participant rewrites the unlocked stop record (`sessionId`, `createdAt`, `seq` mapped through the SeqMap) |
| `src/asks/questions.js` | blocker while any card of the manager is unsettled or has an outbox |
| `src/main/index.js` | creates `createHistory` after the session and service, registers the participants, starts the coordinator after `events.recover()` |
| `dsh-fishball/DESIGN.md` | one section linking this file (done with B6, as AGENTS.md asks) |

Untouched: fishball-ui (no new UI; the page already follows X1 `onChange`), heartbeat, taskboard, consultant (§4), the connector side, `fishball-shared`, the root bundle and `SMART-PROMPT.md`.

### 1.3 Preset row (preset-only, on by default)

```yaml
# inside preset-fishball.config.plugins, after the compaction group
- id: history-trim
  name: 'fishball-core/history-trim'
  config: {}            # defaults in src/history/config.js; { enabled: false } opts out
```

The row provides `fishballHistoryTrim` in the agent's preset scope. The coordinator reads it with `agentPresets.serviceFor(live, 'fishballHistoryTrim')`, the same way heartbeat reads its compaction engine ([compactor.js](<../../../amenities/heartbeat/src/compactor.js#L47-L48>)). If the service is absent (another preset, an older profile or the row disabled), no **new** rotation starts. Recovery of a started one still runs. Agents that are not the manager also get the row, because `fishball` is the default preset, but the coordinator only asks for the manager.

## 2. Interfaces, data types and the rotation state machine

### 2.1 Data types (`types.js`)

```ts
type SessionId = string
type Seq = number
interface SourceRef { sessionId: SessionId; seq: Seq }          // original identity, stable across generations

interface Pointer {                                              // <home>/fishball/chat.json
  sessionId: SessionId                                           // physical id; the only field older cores read
  generation?: number                                            // absent = generation 0 (never rotated)
  manifest?: string                                              // 'history/<generation>/manifest.json'
}

interface Coverage {                                             // what earlier generations already archived
  sources: SourceRef[] /* compacted to ranges */; lastCompactionId?: string
}

interface ArchiveBlock { type: 'text'; text: string }            // verbatim, never trimmed or joined
interface ArchiveTurn {
  user?: { blocks: ArchiveBlock[]; source: SourceRef }           // genuine owner messages only
  assistant: { blocks: ArchiveBlock[]; sources: SourceRef[]; kind: 'prose' | 'direct-reply' | 'sent' | 'legacy-sent' }[]
  time: number                                                   // the original event time
}

interface ArchivePlan {
  generation: number; sourceSessionId: SessionId; frozenHead: Seq
  boundary: { compactionId: string; endSeq: Seq; settledSeq: Seq }    // Q4
  turns: ArchiveTurn[]; segments: { sessionId: SessionId; turnRange: [number, number]; digest: string }[]
  coverageAfter: Coverage
}

interface SeqMap { successorSeq: Seq; source: SourceRef }[]      // carried events (journal file, not prose)

interface Manifest {                                             // history/<generation>/manifest.json
  generation: number; previous: SessionId; current: SessionId
  frozenHead: Seq; archives: { sessionId: SessionId; digest: string; messages: number }[]
  seqMap: string /* file name */; coverage: Coverage; createdAt: number
}

type RotationState =
  | 'pending' | 'planned' | 'archived' | 'archive-verified' | 'fenced' | 'backed-up'
  | 'successor-staged' | 'published' | 'reopened' | 'rebound' | 'retired' | 'complete' | 'cleaned'
  | 'rolled-back' | 'paused'                                     // terminal non-success states

interface Journal {                                              // history/<generation>/journal.json
  version: 1; generation: number; state: RotationState; sourceSessionId: SessionId
  trigger: { compactionId: string; endSeq: Seq }
  frozenHead?: Seq; plannedDigest?: string
  archives: { sessionId: SessionId; intent: true; staged?: true; verified?: true; digest?: string }[]
  successor?: { sessionId: SessionId; stagedHead?: Seq; digest?: string }
  backup?: { path: string; bytes: number; sha256: string }
  failure?: { code: string; at: RotationState }                  // never message content
  updatedAt: number
}
```

All IDs are written to the journal **before** the object they name is created, as session.js already does for the manager ("record before create", [session.js](<../../../dsh-fishball/packages/core/src/manager/session.js#L343-L353>)). A crash then leaves a named orphan that recovery can find, never an unnamed one.

### 2.2 Interfaces

```ts
// session-store.js: the only module that touches DSH persistence and workspace for history
interface SessionStore {
  stage(header: { id; cwd; createdAt; agentPreset? }, events: SessionEvent[]): Promise<void>   // the archive title is an event of archiveEvents
      // Session.create(id, events, header) validation, then persistence.create/append/flush/close
      // and workspace.attachSession. Idempotent: an existing complete session with the same digest
      // is accepted; any other existing one fails with 'history-id-conflict'.
  readCold(id): Promise<SessionEvent[]>                         // sessionQuery.readSession (no live agent)
  lease(id): Promise<{ release(): Promise<void> }>              // persistence.open(id,'write'), then close
  stat(id): Promise<SessionPersistenceSnapshot | undefined>
  retire(id): Promise<void>                                     // detachSession + archiveSession; idempotent
  remove(id): Promise<void>                                     // Q3: removes stat().location's directory under a lease
  restore(id): Promise<void>                                    // B6: undo retire (unarchiveSession, then attach to its cwd's workspace); idempotent
}

// pure builders
coverage(events, previous: Coverage, origin): { covered: SessionEvent[]; boundary; after: Coverage } | undefined   // undefined = nothing new
project(covered, origin): ArchiveTurn[]                        // reply rules imported from direct-reply.js
archiveEvents(turns, header): SessionEvent[]                    // importer shape, node 0 empty system/message
successorEvents(frozen, { sessionId, origin, policies: { sandbox, approval }, model?, projections? }): { events: SessionEvent[]; seqMap: SeqMap }
physicalSeqMap(seqMap, origin): SeqMap                          // refs rewritten to the frozen log's own seqs; what rebind gets

// verify.js (B7 contract below)
verifyArchive(plan, { store, query, cwd }): Promise<Verdict>                      // cold read parity + discovery probe
verifyContext(sourceFrozen, { id, events }, projections?): Promise<Verdict>      // deriveMessages() equality (§2.4)

// rebind.js
interface RebindParticipant {
  id: string
  blockers(managerId: SessionId): Promise<string[]>             // codes; empty = may rotate now
  rebind(change: { from: SessionId; to: SessionId; createdAt: number; seqMap: SeqMap }): Promise<void> // idempotent
}

// rotation.js (B6 contract, §2.7)
interface RotationCoordinator {
  observe(live: Agent, event: SessionEvent): void               // the manager's session/event hook; queues only
  notice(trigger: { sessionId; compactionId; endSeq }): void    // queue only; never awaits the writer
  recover(): Promise<void>                                      // called by session.start() before activation (§2.5)
  resume(): Promise<void>                                       // at app ready: continue the latest started generation
  close(): Promise<void>
}
```

**B1 builders (`coverage.js`, `projection.js`).** Both are pure over one log's events (contiguous `seq`, as read).

- **Identity.** `origin = { sessionId, seqMap? }` names the log: an event the SeqMap lists keeps its original `SourceRef` (`seqMap.seqs[].source`), any other event is `{ sessionId, seq }`. Generation 0 has no SeqMap.
- **Completed compaction:** `compaction/start`, then its checkpoint (a `user/message` with a `replace` surfaceOp and `source { kind: 'compact-checkpoint', compactionId }`), then a `compaction/end` with the same `compactionId` and no `data.error`. Failed ends, aborted brackets (no checkpoint) and foreign ends (no start and checkpoint in this log) are never boundaries, and a later failed compaction does not hide an earlier completed one.
- **`boundary`** = the latest completed compaction `{ compactionId, endSeq, settledSeq }`; `settledSeq` is the first `assistant/message` or `assistant/attempt` after `endSeq` (Q4).
- **`coverage` returns `undefined`** when there is no completed compaction, no settled attempt after it yet, a later `compaction/start` still lacks its `compaction/end` (in progress or crashed), its `compactionId` equals `previous.lastCompactionId`, or no new original is covered.
- **Covered originals:** every append-surface event reached from a checkpoint still on the surface at `endSeq` (a crashed close's checkpoint included; a failed end never has one) through the replacement chain. A replacement (an earlier checkpoint, a pruned `tool/result`) shadowed by a checkpoint contributes the originals it replaced; this covers every earlier compaction on a first trim. Nodes still on the surface, and originals whose replacement is still on the surface, are not covered. Originals whose `SourceRef` lies in `previous.sources` are dropped (identity dedupe).
- **`covered`** = those originals plus their log-only pairs, in seq order: `turn/start`/`turn/end` of each turn holding one (a `user/message` belongs to the turn opened before it); every log-only event carrying the turn and step of a covered `assistant/message` (`tool/call`, `assistant/attempt`, step brackets); `tool/ptc-dispatch-start`/`tool/ptc-dispatch` whose `rootCallId` is a covered call's `callId`; `plugin:fishball/direct-reply` records whose `assistantSeq` is covered; the `plugin:fishball/direct-reply-cutover` record.
- **`after`** = `{ sources, lastCompactionId: boundary.compactionId }`, where `sources` is `previous.sources` plus the covered originals' refs as inclusive ranges, sorted by `sessionId` then `fromSeq`, overlapping or adjacent ranges merged.
- **`project`** walks `covered` in order. `turn/start` opens an ArchiveTurn and `turn/end` closes it; each content event outside an open turn opens its own. Only a genuine owner message (`ownerMessage`: source kind `user`, no `principal`, non-empty content) becomes `user`. A second owner message, or one after assistant entries, opens a new ArchiveTurn (steering). Checkpoints, retries, connector events, notices, mail and reminder inputs contribute nothing. A question-card answer (an owner message) keeps only its readable lines ("Answered: <question> → <answer>" / "Skipped: <question>"): a trailing `\n\nFishball question card answer: ` + JSON envelope (`{cards: [{cardId, answers}]}` or an older one-card `{cardId, answers}`) is dropped, as the page hides it; a suffix that does not parse as an envelope stays verbatim, and a block left empty is dropped.
- **Blocks:** an event's `{ type: 'text', text }` blocks in order, verbatim. Images, reasoning and tool-call blocks are dropped. An event with no text block contributes nothing, and an ArchiveTurn with no content is not emitted. `time` is the first contributing event's time; each entry's `sources` is the ref of the event its text came from.
- **Assistant entries, in seq order (the page's reply rules, `client.js` `messageDefinition`):**
  - `direct-reply`: an `assistant/message` named by a covered direct-reply record (same `assistantSeq` and `turn`) under a valid cutover (version 1, `sessionId = origin.sessionId`), with `turn > lastLegacyTurn` and `seq > afterSeq`. Any other `assistant/message` is `prose`.
  - `sent`: `deliveredMessage`, i.e. an append `tool/result` that is not `isError`, or a `tool/ptc-dispatch` of `message_user` with `isError: false`, whose `meta.fishballMessage` is a nonblank string (that text, verbatim).
  - `legacy-sent`: a `tool/call` (JSON-string arguments) or `tool/ptc-dispatch-start` (object arguments) of `message_user`, with `seq <= cutover.afterSeq` and a nonblank `arguments.message`. It is dropped only when a covered `tool/result` for its `callId` is `isError` with `error.code 'UNKNOWN_TOOL'` (retracted); other failures stay, as on the page. Without a cutover there are no legacy sends.

The manager session gives the coordinator a narrow port and nothing more:

```ts
{ live(): Agent | undefined;
  quiesce(fn: (frozen: { id }) => Promise<T>): Promise<T>;   // idle, disposed, prepare() held; the fence reads the head
  publish(next: Pointer): Promise<void>;
  reopen(): Promise<Agent>;
  recorded(): Pointer | undefined;
  files: JournalStore;                                       // journal.js over <home>/fishball (one pointer writer)
  policy: { sandbox; approval } }                            // the manager's fixed policies (session.js)
```

`quiesce` shares the single-flight `activation` slot with `prepare()`. Activation and rotation can therefore never interleave, and a page POST during cutover waits on that same promise.

### 2.3 State machine

```
            notice / recovered boundary (manager, completed compaction/end, new coverage)
 idle ──────────────────────────────────────────────▶ pending
 pending ──plan (live, read at frozen head H0)─────▶ planned          [no fence: archives are new IDs]
 planned ──stage archive segments──────────────────▶ archived
 archived ──cold parity + discovery probe──────────▶ archive-verified
 archive-verified ──quiesce: idle, blockers=[],
        process lock, dispose, lease(old)───────────▶ fenced          [head H ≥ H0; H > H0 → re-plan tail only]
 fenced ──space check, copy log, sha256 re-read────▶ backed-up
 backed-up ──successorEvents(H), stage, verifyContext▶ successor-staged
 successor-staged ──journal fsync, pointer publish─▶ published        ◀── COMMIT POINT
 published ──release lease(old), reopen successor,
        compose, reply reconstruction check────────▶ reopened
 reopened ──RebindRegistry.rebind(old→new)─────────▶ rebound
 rebound ──retire(old)─────────────────────────────▶ retired
 retired ──journal 'complete' (fsync)──────────────▶ complete         [recover forward only from here]
 complete ──remove(old), delete backup─────────────▶ cleaned ──▶ idle (journal kept as a small tombstone)

 failure before 'published'         ──▶ rolled-back (§2.6) ──▶ idle; retried on the next boundary
 failure after 'published', successor
   accepted no write (head = stagedHead) ──▶ rollback to old pointer under fence
 failure after successor accepted a write ──▶ paused (both generations kept, trim stops, diagnostics)
```

The whole step table is data: `HISTORY.transitions` in `constants.js` maps each state to its action, its next state and whether a failure there allows rollback. `rotation.js` runs the table in a loop, so recovery and normal runs execute the same code.

**Trigger** (`row.js` → coordinator): `agentCtx.on('session/event')` for the manager's live session only. A `compaction/end` with no `error` and a compactionId not yet covered by `Coverage` queues a job keyed `sourceId + endSeq`, using the same "completed" rule as [taskboard's reminder](<../../../amenities/taskboard/src/reminder.js#L30-L38>). The job becomes **eligible** only once a model attempt has settled after that end (Q4). At safe activation, recovery also scans the durable log for the latest completed boundary, which covers notifications missed by a crash or restart. Aborted, failed, foreign and already-covered boundaries do nothing.

**Preconditions at `fenced`** (all re-checked under the fence; any failure **defers**, never cancels):
- the agent is idle (`runMaintenance`), no turn is open and there are no unresolved tool calls or approvals;
- `RebindRegistry.blockers()` is empty;
- the process lock is held, `persistence.open(old,'write')` succeeded (no other process or stale tab holds it) and `stat(old).revision` matches the frozen head.

### 2.4 What each step writes

| Step | Writes (all rotation-owned) | Verifies |
| --- | --- | --- |
| plan | `journal.json` (intent IDs) | coverage is non-empty and the boundary is completed and settled |
| archived | archive session(s) through `SessionStore.stage` | `Session.create` validation |
| archive-verified | journal flags | cold read: ordered identities, counts and verbatim blocks equal the plan; discovery probe (below) |
| backed-up | `history/<g>/backup/<file>` | byte length and sha256 of a re-read; enough free space for backup + successor (archives already exist) |
| successor-staged | the successor session, `seqmap.json` | `verifyContext`: `deriveMessages()` of the staged successor equals the source's at H (system node 0 and request headers excluded); `installDirectReplies(..., {existingOnly:true})` accepts it in a dry run |
| published | `chat.json` | re-read equals the intent; the old pointer was still current under the fence |
| reopened | the live manager | the agent resumes on the successor; persona, preset, policies and model equal the source's |
| rebound | participants' own files | each participant's re-read |
| retired | workspace registry (archive flag), membership | `agents.resume(old)` is refused (archived gate), and old is not in the manager pointer |
| cleaned | removes the old log directory and the backup | `persistence.list()` and sessionQuery no longer name old |

**Discovery probe.** The probe term is the rarest word-like token in the segment's prose; it is computed and never stored as prose. The probe calls the same session-controller `search` route the sidebar uses, on the server side (types `user/message`/`assistant/message`, surface `current`, `list.ts:202-240`). It requires a hit that names the archive ID, then calls `readSession(archiveId)` and compares the prose. Calling the route, rather than re-filtering `sessionQuery` ourselves, keeps the sidebar's rules in one place. **Gate G0-4:** confirm that the route can be called server-side. If it cannot, the fallback is `sessionQuery.searchSessions` with the filter values taken from the controller's exported constants. A whitespace-only segment verifies the projection only, as the plan says. Content search disabled (Q1 declined, or an owner overlay switching it off) means no switch: the coordinator logs `history-search-disabled` once and stays idle.

**Owner decision after G0-3 (2026-12-06):** archives are ordinary DSH sessions found **only** through the manager's search tools (`dsh-tool-session-query` in the fishball preset, §8.2), because the Fishball page has no session browser or content search. The probe therefore follows that tool's `session_search` request, not the sidebar route.

**B7 contract (`verify.js`).** Both functions report failed checks as a Verdict and never throw for them: `{ ok: true }` or `{ ok: false, code, reason }`, where `code` is `HISTORY.logCode.verifyFailed` (or `searchDisabled`, below) and `reason` names the failed check (`segments`, `identity`, `parity`, `probe`, `context`, `replies`; diagnostics only, never content).

- `verifyArchive(plan, { store, query, cwd })`: `store` is a `SessionStore` (`stat`, `readCold`), `query` DSH's `sessionQuery` service and `cwd` the manager's `header.cwd`. Checks run in this order and the first failure is returned:
  1. `segments`: `turnRange` is half-open, `[from, to)` = `plan.turns.slice(from, to)`. The segments, in plan order, must tile `[0, turns.length)` exactly; a gap, an overlap, a reversed range or a missing segment fails. An empty range is allowed (`archiveEvents` still writes the head turn).
  2. `identity`: archives store no `SourceRef` or `proseKind` (they hold plain text only), so identities come from the plan: every `SourceRef` (each `user.source` and every assistant entry's `sources`) appears at most once across the plan (identity dedupe; equal text under two identities is fine).
  3. per segment, in order, `parity` then `probe`. `parity`: `store.stat(id)` exists and its `header.cwd` equals `cwd`; `store.readCold(id)` equals `archiveEvents(turns.slice(from, to), { id, cwd, createdAt })` built with the stored header (compared by `eventsDigest`), and that digest equals `segment.digest`. A missing or unreadable session, a changed, reordered, added or dropped block or message, or another cwd fails. `probe`: the term is the segment's rarest word-like token (a maximal run of Unicode letters, digits and marks) over all its text blocks, user and assistant, counted case-insensitively; ties go to the longest, then to the first occurrence. It calls `query.searchSessions({ query: term, sessionFilters: [{ kind: 'cwd', values: [cwd] }] })` without event filters (the `session_search` tool's request) and follows `nextCursor` until a hit's `header.id` is the archive; no such hit fails. A segment without a token (no turns, or whitespace and punctuation only) verifies by parity only. A `SESSION_QUERY_SEARCH_DISABLED` error gives `{ ok: false, code: 'history-search-disabled', reason: 'probe' }`.
- `verifyContext(sourceFrozen, { id, events }, projections = [])` → `Promise<Verdict>` (asynchronous, because `installDirectReplies` is): `sourceFrozen` is the source log's bare event array at the frozen head (from seq 0), the second argument the staged successor's id and events; `projections` are the host's message projections (`sessions.messageProjections`), applied to both logs. `context`: `Session.create` of each log, then `deriveMessages()` without a leading `system` message must be deeply equal, each message's `id` ignored (the successor may give carried messages fresh ids). `replies`: `installDirectReplies(..., { existingOnly: true })` on a detached `Session` of the successor (`id`) must accept it (dry run: nothing is flushed or subscribed). A log `Session.create` refuses fails as `context`.

**Successor events** (from the host facts):
1. an empty `system/message` as node 0;
2. the policy events (`setSandboxMode`, `setApprovalPolicy` called on the staging `Session`, i.e. DSH's own functions, as session.js `configure` does) and the latest model selection or request header, so that `recordedSelection` still works; the session state from before the cut (Q11: every `goal/change`, the last `todo/write`, the last `working-directory/change`) inside turn 1, and its title `Fishball：<creation time>` after it;
3. the checkpoint `user/message` with identical framed content and `source {kind:'compact-checkpoint', …}`, appended with `surfaceOp: 'append'`;
4. every current tail node in order as its **projected** message (pruner and image offload applied), with tool calls paired with their results, re-cited `tool/call`s and remapped `headerSeq`. Turn and step brackets are closed (gate G0-2: turn numbering);
5. a fresh `plugin:fishball/direct-reply-cutover` for the new id, with `afterSeq` equal to its own seq and `lastLegacyTurn` mapped, plus remapped `direct-reply` markers for tail turns. This uses the exported `DIRECT` constants, so the marker shapes have a single source.

### 2.5 Crash recovery (`recovery.js`)

`session.start()` awaits `history.recover()` before `readRecord()`. It always runs, whether trim is enabled or not.

| Journal state found | Pointer names | Action |
| --- | --- | --- |
| none / `cleaned` / `rolled-back` | any | nothing |
| `pending` … `archive-verified` | old | keep verified archives for reuse (same plan digest), discard unverified staged archives (`remove`), retry from `planned` at the next boundary |
| `fenced` … `successor-staged` | old | **roll back**: remove the staged successor, keep backup until the old log's sha256 equals it, release, resume old |
| `published` (or later) | new | recover **forward**: `reopened → rebound → retired → complete → cleaned`; every step is idempotent |
| `published` | old (rename lost) | impossible after a directory fsync; treated as `successor-staged` (rollback) |
| `complete` | new | finish cleanup only |
| any | neither id | fail closed: `history-pointer-unknown`; manager not activated; diagnostics only |

**Generations and retries (B4, owner 2026-12-06).** Each rotation attempt takes a new generation (`journal.js` `nextGeneration()`: one above both the published pointer's generation and every `history/<g>/` folder); a rolled-back attempt keeps its folder as a tombstone and is never reused. The journal admits only edges of `HISTORY.transitions` (same state, next state, the failure policy's `rolled-back`/`paused`) plus recovery's retry edge: from any `reuseArchives` state back to `planned`, so verified archives are reused under the same plan digest. A `chat.json` whose `sessionId` is valid but whose `generation` or `manifest` is invalid fails closed with a `HistoryError`; no new manager is created over it.

### 2.6 Rollback is limited to rotation-owned changes

- **Owned** objects are those the journal names: staged archive and successor sessions, the backup, `seqmap.json`, the pointer (only while it still holds our value) and the archive flag set by `retire`.
- **Before publication** nothing outside the owned set has changed. Participants rebind only after `reopened`. Rollback therefore never touches board, card, reminder or delivery state.
- **After publication**, if the successor has accepted no write (its head still equals `stagedHead` under the fence), the pointer is restored to the old ID and the old session is unarchived if we archived it. Otherwise the state is `paused`: both generations are kept, trim is paused (journal flag) and `failure` is logged. Rollback then needs reconciliation, which is never automatic.
- Disk-full, a bad checksum or an unknown required event (one that is not in `KNOWN_SESSION_EVENT_TYPES` and not ignorable) stop the step and leave source and backup intact. The only verified copy is never deleted: `remove(old)` requires `complete` **and** a verified cold read of the successor.

### 2.7 B6 contract (fence, coordinator, recovery, session port, wiring)

Modules: `fence.js` (process lock + blockers + write lease), `steps.js` (one function per action of `HISTORY.transitions`, plus the undo of §2.6), `rotation.js` (queue, step loop, failure policy), `recovery.js` (§2.5 at startup), `index.js` (`createHistory`, the only import of `main/index.js`). Every failure the coordinator records is a `HistoryError` whose `code` is one of `HISTORY.logCode`; an error without such a code (a host error, a participant's `RebindError`) is recorded as `history-step-failed`. B6 adds two codes: `deferred: 'history-deferred'` (fence preconditions; never written to the journal) and `stepFailed: 'history-step-failed'`.

**`createFence({ lockFile, store, registry, lock })` → `{ hold(id, minHead, fn) }`.** `lock` defaults to `dsh-atomic-write`'s `withFileLock`; `lockFile` is `<home>/fishball/history/rotation` (`HISTORY.files.lock`). `hold` runs, in order, and **every** refusal rejects with `HistoryError('history-deferred', reason)` before `fn` runs and leaves nothing held:
1. `lock(lockFile, op)`: a lock that cannot be taken → reason `lock`;
2. `registry.blockers(id)` non-empty → reason = the codes joined with `,`;
3. `store.lease(id)` refused → reason `lease`;
4. `store.readCold(id)`: a log whose last seq is below `minHead` → reason `head`.
Then `fn({ events })` runs with the frozen log (seq 0 … H). The lease is released and the lock dropped when `fn` settles, whatever its outcome; `hold` resolves or rejects with `fn`'s outcome.

**Session port (`session.js historyPort()`).** `quiesce(fn)` waits for an activation in flight, then holds the activation slot: if a manager is live it must be idle **now** (`runMaintenance` admits it) and owned by this module (it holds the `AgentHandle`), else `HistoryError('history-deferred', 'busy' | 'not-owned')` and nothing changes; an idle owned manager is disposed and X1 reads absent. Then `fn({ id })` runs (`id` = the recorded pointer's session). When `fn` settles the slot opens the session the pointer names (create never: a quiesced pointer always names a stored log), so page and notice activations waiting on `prepare()` get the reopened manager; `quiesce` itself settles with `fn`'s outcome. `publish(next)` writes `chat.json` through `files.writePointer`, re-reads it and rejects with `history-publish-failed` unless the re-read equals `next`; it then becomes the recorded pointer. `reopen()` is the background activation. The coordinator waits for the manager's `whenIdle()` **before** `quiesce`, so the slot is never held while a turn runs; the fence never waits on an approval or a card.

**Coordinator: `createRotation(deps)`.** `deps`: `files` (journal store), `durable` (`createDurableFiles`), `store` (SessionStore), `manager` (the port), `registry` (RebindRegistry), `fence`, `query` (`sessionQuery`), `projections()` (`sessions.messageProjections`), `enabled(live)` → `true | false | undefined` (the row's service; `undefined` = no row), `newId(prefix?)` (session ids: called with `HISTORY.archiveIdPrefix` for an archive and without a prefix for the successor; default prefix + UUID, the successor's prefix `session-fishball-`), `now()`, `logger`, `faults` (test only).
- **Trigger.** `observe(live, event)`: a `compaction/end` without `data.error` arms `{ sessionId: live.id, compactionId, endSeq: event.seq }`; the next `assistant/message` or `assistant/attempt` of the same session calls `notice(armed)` and disarms (Q4: switch after the first model request following the compaction). A failed end arms nothing. `notice` only queues: one job runs at a time, notices during a job collapse into one rerun.
- **A job.** No job starts while the latest generation is `paused`, the coordinator is closed, or search was found disabled in this process. If the latest generation is started and not terminal, the job continues it. A boundary whose generation ended `rolled-back` **with** a `failure` is not retried (the next boundary is; a crash's rollback has no `failure` and retries at once). Otherwise a **new** generation starts only when `enabled(live)` is `true` (`false`: silent; `undefined`: logged once, the owner's patch dropped the row) and `coverage(log, previous, origin)` of the manager's cold log is not `undefined`; its journal is first written `pending` with `archives: []`. `previous` and `origin` come from the manifest and seqmap of the generation whose `manifest.current` is the manager (none: generation 0, no SeqMap).
- **Plan** (`pending → planned`): the cold log up to its last seq H0 = `frozenHead`; one archive segment per generation, `turnRange [0, turns.length)`, archive header `{ id, cwd: manager header.cwd, createdAt: first turn's time, else the boundary end's time }`; `plannedDigest` = `eventsDigest([boundary, turns])`. Archive ids are journaled (`intent`) before anything is staged. A plan rebuilt later from the same log at `frozenHead` must have the same `plannedDigest`, else `history-verify-failed`.
- **Steps** follow §2.4 in table order. `stageArchives` marks each archive `staged` with its digest; `verifyArchives` runs `verifyArchive` and marks `verified`. `fence` (`archive-verified → fenced`) runs `fenced → backed-up → successor-staged → published` inside `manager.quiesce` and `fence.hold(source, frozenHead)`. Under the fence, when the frozen log (H ≥ H0) yields a different boundary than the plan (a later completed compaction, or one in progress), the plan is **stale**: the fence is released, the staged archives are removed, and the generation goes back to `planned` with a new plan at H (the retry edge). `backUp` checks free space for twice the old log's bytes (backup + a successor never larger than the source), copies `stat(old).location.path` to `history/<g>/backup/<file name>` with `copyWithDigest` and journals `backup`. `stageSuccessor` journals the successor id first, builds `successorEvents(frozen at H, { sessionId, origin, policies: manager.policy, model: the last model/selection or request-header selection of the frozen log, projections })`, rejects unless `verifyContext` is ok, stages it with header `{ id, cwd, createdAt: now(), agentPreset: the old header's }`, writes `seqmap.json` and `manifest.json` (`previous`, `current`, `frozenHead` = H, `archives` with `messages` = owner messages + assistant entries, `seqMap: 'seqmap.json'`, `coverage` = the plan's `coverageAfter`) and journals `stagedHead` and `digest`. `publish` requires the recorded pointer to still name the source, then `manager.publish({ sessionId: successor, generation: g, manifest: 'history/<g>/manifest.json' })`. After the fence: `reopen` (`manager.reopen()` must return the successor, else `history-reopen-failed`), `rebind` (`registry.rebind({ from, to, createdAt: the successor's stored header.createdAt, seqMap: physicalSeqMap(seqMap, origin) })`), `retire` (`store.retire(old)`), `markComplete`, `cleanUp` (only when the successor's cold read up to `stagedHead` has the journaled digest:... (line truncated to 2000 chars)
- **Failure policy** (`HISTORY.transitions[state].onFailure`; the journal's `failure` = `{ code, at: state }`):
  - `defer`: nothing is written; logged (`LOG.deferred` with the reason); the next notice retries.
  - `roll-back`: the owned objects go (staged successor, every archive of the generation, a journaled backup only when the old log's sha256 equals it, else it is kept and `failure.code` is `history-corrupt`; a backup not yet journaled is removed), then `rolled-back`. A `history-search-disabled` verdict also stops new rotations in this process (`LOG.searchDisabled`, once).
  - `roll-back-unless-written`: under `quiesce` and `fence.hold(successor, stagedHead)`: if every successor event after `stagedHead` is `session/end-seed` (no accepted write), participants are rebound back (`from` successor, `to` source, the source's `createdAt`, the inverted physical SeqMap), the source is `restore`d, the previous pointer (its generation and manifest, none for generation 0) is published, the successor removed, and the journal ends `rolled-back`; otherwise `paused` (`LOG.paused`), both logs kept. A refused fence also pauses.
  - `forward`: `complete` stays `complete`; the next job retries cleanup.
- **Faults (test only).** `faults(point)` is awaited before and after each durable write: `journal:<state>` (each journal write, named by the state written), `stage:<id>`, `backup`, `seqmap`, `manifest`, `pointer`, `rebind`, `retire`, `remove:<id>`, `backup-removed`; the point is passed as `{ point, phase: 'before' | 'after' }`. An error thrown by `faults` is a **crash**: it propagates out of the job unchanged (`resume()` and `recover()` reject with it), no failure policy runs, and the coordinator closes. Production passes none.

**Recovery: `recover()`** (also `recovery.js recover({ files, store, durable })`), before any activation, enabled or not, under the same process lock. It reads the latest journal (a corrupt one fails closed: `history-corrupt`) and the pointer, then by §2.5:

| Latest journal | Pointer names | Result |
| --- | --- | --- |
| none, `cleaned`, `rolled-back`, `paused` | anything | nothing |
| `pending`, `archive-verified` | source | nothing (the next job continues) |
| `planned`, `archived` | source | every archive not `verified` is removed and loses `staged`; journal `planned` |
| `fenced`, `backed-up` | source | roll back as above (staged successor, archives, backup rule); `rolled-back` without `failure` unless the backup mismatched |
| `successor-staged` | source | same roll back |
| `successor-staged` | successor | the rename was durable: journal `published`, then forward |
| `published` | source | the rename was lost: roll back (successor removed), `rolled-back` |
| `published` … `complete` | successor | forward: `resume()` finishes `reopened → … → cleaned`, each step idempotent |
| any other pairing, or no pointer | — | fail closed: `HistoryError('history-pointer-unknown')`; session.js activates no manager |

**Wiring (`main/index.js`).** `createHistory(ctx, { session: session.historyPort(), participants, logger })` after the reminders; participants in `HISTORY.rebind.participant` order: `service.participants` (notices, mail-wake), `reminders.participant`, `questions.participant`. `session.start({ recover: history.recover })` awaits recovery before reading the record; a recovery refusal keeps the manager unactivated like a damaged pointer. The manager-only X2 setup `fishball-core-history` hooks `session/event` to `observe`. At app ready `history.resume()` runs; the row's disposer closes the coordinator (a running job finishes its current step; nothing new starts).

**Decisions recorded with B6.**
- **Owner decision Q11 (2026-12-06): everything but the context carries over.** Besides the policies, the model selection, the request header and context copies and the pending inbox, turn 1 re-seeds the session state from before the cut (`HISTORY.successor.reseed`): every `goal/change` in order (DSH's goal fold replays each change strictly), the last `todo/write`, the last `working-directory/change` and the last `permission/preset` (without it DSH's permission plugin pins one on the first resume, an accepted write that would turn every post-publication roll back into a pause); events of those kinds from the cut on travel with the tail. Only the context is slimmed. The source's titles are never carried or derived: right after turn 1 the successor gets the title `historyTitle(createdAt)` (`Fishball：<its creation time>`, Q6), from the same clock read as its header's `createdAt`. The successor's header keeps the source's cwd. A goal whose admitted rounds were compacted away no longer folds to the same counters; DSH then refuses the successor at reopen and the generation rolls back (§2.6), so a goal is never silently reset.
- A turn the compaction split loses its direct-reply bubble in the successor until a later rotation archives it (B3 hand-off): its owner message was compacted away, so the reply reducer no longer selects it. Accepted; the archive keeps the text.
- `verifyArchive` failures other than `history-search-disabled` (a search error included) are verification failures: the generation rolls back.
- The integration-core-ui `NATIVE_MANAGER_TOOLS` list (the five session-query tools, a T9 item from B8) is T9's, not B6's.

### 2.8 T9 contract: writes that reach the old session, and an interrupted rollback after publication

**Host fact (0.2.2-rc.5, `dsh-api-session-controller`).** A message POSTed to a session that is not live resumes it (`agents.resume`) and stores the owner's message. DSH's `ArchivedSessionGate` rejects only model **steps** (`agent/pre-step`): an archived session still stores the message, and its turn ends `blocked`. Before T9 the old log could therefore accept a stale tab's message, or a reminder keyed by the old id before `rebind`, between publication and `cleanUp`, which then deleted it. T9 closes this in three layers; none of them re-delivers anything.

1. **The old lease is kept until cleanup.** `fence.hold(id, minHead, fn)` calls `fn({ events, keep })`. `keep()` hands the held write lease to the caller and returns `{ release() }`; `hold` then releases only the process lock. The coordinator keeps the source's lease when the fenced span ends `published`. It hands the lease to `remove(old)` in `cleanUp` (so no resume fits between the guard and the delete), releases it inside the post-publication undo just before the previous pointer is published (the source resumes as the manager then), and when a job ends without reaching `cleaned` (halt, `paused`, a crash, `close()`; a refused release is logged, never thrown). While the lease is held, DSH refuses every resume of the old id (`SessionAlreadyOwnedError`): a stale tab's POST or DSH's default reminder delegation fails visibly, and nothing is stored that could be lost. After a process restart the lease is not taken again; layers 2 and 3 cover that window.
2. **The replaced id resolves to the manager.** `session.js` remembers the session id that the current pointer replaced: in `publish(next)`, the id recorded before; at `start()`, the current pointer's `manifest.previous` (none for generation 0 or an unreadable manifest). `resolveAgent(id, next)` activates the manager for that id as for its own. A reminder or delivery still keyed by the old id (before `rebind`, or at start-up before `resume()`) therefore reaches the successor instead of resuming the old log.
3. **Late-write guard before deletion.** `SessionStore.remove(id, guard?, held?)` awaits `guard()` under the write lease (`held`, the caller's kept lease, else its own), before anything is detached or deleted; a rejection leaves the session untouched. `cleanUp` passes a guard that cold-reads the old log: an **accepted write** after the manifest's `frozenHead` (any event other than `session/end-seed`, the rule the post-publication rollback uses) rejects with `HistoryError('history-late-write')`. That failure is not retried: the generation goes `complete → paused` (a new failure edge of the `forward` policy, for this code only; other cleanup failures stay `complete` and retry). Both logs are kept, trim stops (`LOG.paused`), and the late message stays readable in the old session, in the manager's cwd, through the search tools. Re-delivering it into the successor would be new product behaviour, so it is not done (open: Q12).

**Rollback after publication: durable intent, replayed (review P1-5, supersedes the earlier fail-closed rule).** The post-publication undo first writes the journal's `failure` in the same state: that is the **roll back intent**. Then, under the fence over the successor, it checks that the successor accepted no write and that the source still has the backup's bytes. Only then does it rebind the participants back, restore the source, release the source's kept lease, publish the previous pointer and remove the generation's objects (`rollBack`, ownership-checked). Any non-crash failure, a written successor or a changed source ends the generation `paused` with both logs kept. A crash anywhere inside leaves an unfinished journal past `published` that carries a `failure`. Recovery **replays** the same idempotent undo, at start-up (quiescing nothing, before any activation) and at the start of every job, whichever side of the pointer write it stopped on. Recovery fails closed in two cases only. With `history-pointer-unknown` when the pointer names neither session. With `history-rollback-interrupted` when no replay is available (a bare `recovery.js recover()`) or the journal is past `published` with the pointer on the source and no intent (nothing writes that). Both log `LOG.pointerUnknown` / `LOG.rollbackInterrupted` with the generation, state, the pointer's id, both sessions and the journal path. `session.start()` logs any recovery refusal as `history trim recovery keeps the manager unactivated (<code>)`, never as a "damaged record".

### 2.9 T9 review fixes (independent review of B6, 2026-12-06)

**Principle.** When the pointer on disk, the journal or an object's ownership is uncertain, every copy is kept and the coordinator stops. Nothing is deleted on a cached or in-memory belief.

| Rule | Where |
| --- | --- |
### 2.10 Invariants and the guards that hold them (v2, re-review of 8ca8ea3e)

The re-review reproduced data loss because pointer and deletion decisions were taken in several places (forward steps, the failure policy, recovery's replay), each patched for its own case. v2 states the invariants once and routes every decision through three functions. Where §2.5–§2.9 disagree with this section, this section wins.

**Terms.** *Durable* = read from disk now, never a cached or in-memory value. The *frozen content* of an object is what the journal says it must hold: the **source**: `journal.frozen = { head: H, digest }` (the source log seq 0…H at the fence, journaled with `fenced`); the **successor**: `{ stagedHead, digest }`; an **archive**: `digest` of its whole log; the **backup**: `backup.sha256`. A session *holds* its frozen content when it is readable, the digest of its prefix 0…head (the whole log for an archive) equals the journaled digest and it accepted no write after head (any event but `session/end-seed`). The *keeper* of a direction is the session the pointer must name: forward → the successor (with generation g), reverse → the source.

| | Invariant | Held by |
| --- | --- | --- |
| I1 | Nothing the durable pointer names is deleted, and no session that does not hold its frozen content (a later owner message, a changed or unreadable log) is deleted. | `guardedRemove` |
| I2 | Every destructive step (source, successor, each archive, backup) runs through **one** guard. Under the delete's own write lease (a session) or the process lock (the backup) it re-reads the durable pointer, journal and manifest and requires: the durable journal equals the journal acted on (ignoring `updatedAt`); the manifest, when present (required forward), names the journal's generation, source (`previous`), successor (`current`), frozen head and exactly the journal's archive ids and digests; the pointer names the keeper and not the target; the target holds its frozen content; the keeper's copies hold theirs (forward: the successor and every archive; reverse: the source's frozen prefix, later writes allowed). Any refusal removes nothing more and ends the generation `paused` (failure `history-pointer-unknown`, `history-corrupt`, `history-not-owned` or `history-late-write`). | recovery.js `guardedRemove` |
| I3 | Pointer publication is one function for both directions, `switchPointer(from, to)`: the temp file is written and fsynced, then **immediately before the rename** the durable pointer must equal `from` (compare-and-swap; forward also re-checks the rebind blockers there, so a card admitted during the fenced span refuses the switch). After any error the durable pointer decides: `to` → published, `from` → not published, anything else → uncertain: stop. | steps.js `switchPointer`, durable.js `commit(check)` |
| I4 | A durable write that reports an error is reconciled by reading the durable state, never assumed: a journal whose durable copy equals the intended one was written. The manager's cached pointer is re-adopted from disk when a quiesce ends, before the manager reopens. | writer.js `journal`, session.js `quiesce` |
| I5 | Rollback is intent-journalled and runs one way. A failure (or a refused switch) from the fence on writes `reverse: true` (with `failure` when there is one) in the same state **before** any compensation, then halts; nothing runs forward from a journal with `reverse`. The reverse body is the same in process and after any number of restarts: if the durable pointer names the successor, flip back under the fence over the successor (only while it accepted no write after `stagedHead` and the source holds its frozen prefix; else `paused`), moving participants back and restoring the source as far as the forward steps got; then `guardedRemove` the successor, every archive and the backup, each skipped when already absent; then `rolled-back`. | recovery.js `settle`, steps.js `flip` |
| I6 | A nested tool dispatch travels with its root by **occurrence** (the root call's own event), never by a log-wide tool-call id. | coverage.js, successor-events.js |
| I7 | Every history directory is created through `durable.makeDirectory`, which fsyncs each new directory's parent, in the production path too (the process-lock folder first). | durable.js, fence.js |

**One reconcile (`settle(journal, failure?)`).** Recovery at start-up, the start of every job, and the failure handler all call it with the durable journal; it decides from (reverse intent, durable pointer side, state, failure):

| Journal | Pointer | failure | Action |
| --- | --- | --- | --- |
| terminal | any | — | nothing |
| `reverse` set | source or successor | any | reverse body (I5) |
| any | neither / unreadable | any | stop: `history-pointer-unknown`, no activation |
| any | any | `history-deferred` before the fence | halt; nothing journaled |
| `pending`, `archive-verified` | source | none | keep (the table continues) |
| `planned`, `archived` | source | none | re-plan: unverified archives `guardedRemove`d |
| `pending` … `archived` | source | yes | intent, reverse body |
| `fenced` … `published` | source | any or crash | intent (`failure` unless crash or deferral), reverse body |
| past `published` | source | — | stop: `history-rollback-interrupted` (nothing writes this) |
| before `successor-staged` | successor | — | stop: `history-pointer-unknown` |
| `successor-staged` | successor | any | the switch happened: journal `published`, forward |
| `published` … `retired` | successor | none / yes | keep / intent, reverse body |
| `complete` | successor | none / a guard refusal / other | keep / `paused` / keep `complete`, the next job retries |

In process the failure handler only journals the decision and halts; the reverse body runs from the job's own `settle` outside any quiesce, so an undo never waits on the quiesce it runs in.

**Expected end states (the oracle of the replay matrix and the fuzz test).** A crash is cut after (or before) each durable write; then a fresh process runs `recover()` and `resume()` until idle.
- *Forward, cut before the pointer rename:* `recover()` leaves pending/archive-verified as they are, re-plans planned/archived, and rolls fenced…published back: latest generation `rolled-back` without `failure`, pointer = the previous pointer, source byte-identical, its successor, archives and backup absent. `resume()` then rotates the same boundary in a new generation to `cleaned`.
- *Forward, cut after the rename:* the same generation ends `cleaned`: pointer = its successor (generation g), source and backup absent, successor and archives readable and holding their frozen content.
- *Reverse (a post-publication failure, then a cut at each reverse write):* the generation ends `rolled-back` with the induced `failure`; pointer = the previous pointer; source holds its frozen prefix; successor, archives and backup absent; participants reference the source; `resume()` does not retry that boundary.
- *Always:* exactly one manager is activatable and the pointer's session exists and reads; every owner message durably accepted by any session is in some stored session; sessions outside the generation are unchanged; the only leftovers are a `paused` generation's objects and rolled-back generations' journal/manifest/seqmap tombstones (no backup).


| **One process-lock owner per job.** Each job holds `<home>/fishball/history/rotation` from start to end, and so does recovery. Every job starts with recovery's table (§2.5, §2.7) against the pointer on disk, so a continuation never relies on the manager's cached pointer, and another process can never recover a generation this one is advancing. A `fence.hold` inside a job reuses the held lock. (P1-6) | rotation.js `job`, fence.js `exclusive` |
