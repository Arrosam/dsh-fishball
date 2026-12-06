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
| Retirement | **None (v3, §2.10).** The owner decided that nothing is ever deleted: the old log and its backup are kept for ever and users clean up by hand. The source is not retired either (no `archiveSession`/`detachSession`), so the pointer switch is the only mutation of existing state. |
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
 published ──reopen successor (attached), ownership check,
        RebindRegistry.rebind(old→new)─────────────▶ done   (old log, backup, archives kept for ever, §2.10)

 failure before 'published'         ──▶ rolled-back (nothing undone, orphans kept) ──▶ idle; retried on the next boundary
 failure after 'published', successor
   accepted no write (head = stagedHead) ──▶ flip: rebind back, pointer switched back (CAS) under fence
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
| done | the live manager, participants' own files | the agent resumes on the successor (persona, preset, policies and model equal the source's) and is attached; ownership (§2.10 I4) before each participant's rebind; nothing is retired or removed |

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

> **Superseded by §2.10 (v3) wherever they disagree:** nothing is removed, retired or restored any more; the settle table, the flip and the invariants of §2.10 are authoritative. Kept as the record of earlier decisions.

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

> **Superseded by §2.10 (v3) wherever they disagree:** nothing is removed, retired or restored any more; the settle table, the flip and the invariants of §2.10 are authoritative. Kept as the record of earlier decisions.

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
- **Steps** follow §2.4 in table order. `stageArchives` marks each archive `staged` with its digest; `verifyArchives` runs `verifyArchive` and marks `verified`. `fence` (`archive-verified → fenced`) runs `fenced → backed-up → successor-staged → published` inside `manager.quiesce` and `fence.hold(source, frozenHead)`. Under the fence, when the frozen log (H ≥ H0) yields a different boundary than the plan (a later completed compaction, or one in progress), the plan is **stale**: the fence is released, the staged archives are removed, and the generation goes back to `planned` with a new plan at H (the retry edge). `backUp` checks free space for twice the old log's bytes (backup + a successor never larger than the source), copies `stat(old).location.path` to `history/<g>/backup/<file name>` with `copyWithDigest` and journals `backup`. `stageSuccessor` journals the successor id first, builds `successorEvents(frozen at H, { sessionId, origin, policies: manager.policy, model: the last model/selection or request-header selection of the frozen log, projections })`, rejects unless `verifyContext` is ok, stages it with header `{ id, cwd, createdAt: now(), agentPreset: the old header's }`, writes `seqmap.json` and `manifest.json` (`previous`, `current`, `frozenHead` = H, `archives` with `messages` = owner messages + assistant entries, `seqMap: 'seqmap.json'`, `coverage` = the plan's `coverageAfter`) and journals `stagedHead` and `digest`. `publish` requires the recorded pointer to still name the source, then `manager.publish({ sessionId: successor, generation: g, manifest: 'history/<g>/manifest.json' })`. After the fence: `reopen` (`manager.reopen()` must return the successor, else `history-reopen-failed`), `rebind` (`registry.rebind({ from, to, createdAt: the successor's stored header.createdAt, seqMap: physicalSeqMap(seqMap, origin) })`), `retire` (`store.retire(old)`), `markComplete`, `cleanUp` (only when the successor's cold read up to `stagedHead` has the journaled digest: `store.remove(old)` and the backup folder, then `cleaned`).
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

> **Superseded by §2.10 (v3) wherever they disagree:** nothing is removed, retired or restored any more; the settle table, the flip and the invariants of §2.10 are authoritative. Kept as the record of earlier decisions.

**Host fact (0.2.2-rc.5, `dsh-api-session-controller`).** A message POSTed to a session that is not live resumes it (`agents.resume`) and stores the owner's message. DSH's `ArchivedSessionGate` rejects only model **steps** (`agent/pre-step`): an archived session still stores the message, and its turn ends `blocked`. Before T9 the old log could therefore accept a stale tab's message, or a reminder keyed by the old id before `rebind`, between publication and `cleanUp`, which then deleted it. T9 closes this in three layers; none of them re-delivers anything.

1. **The old lease is kept until cleanup.** `fence.hold(id, minHead, fn)` calls `fn({ events, keep })`. `keep()` hands the held write lease to the caller and returns `{ release() }`; `hold` then releases only the process lock. The coordinator keeps the source's lease when the fenced span ends `published`. It hands the lease to `remove(old)` in `cleanUp` (so no resume fits between the guard and the delete), releases it inside the post-publication undo just before the previous pointer is published (the source resumes as the manager then), and when a job ends without reaching `cleaned` (halt, `paused`, a crash, `close()`; a refused release is logged, never thrown). While the lease is held, DSH refuses every resume of the old id (`SessionAlreadyOwnedError`): a stale tab's POST or DSH's default reminder delegation fails visibly, and nothing is stored that could be lost. After a process restart the lease is not taken again; layers 2 and 3 cover that window.
2. **The replaced id resolves to the manager.** `session.js` remembers the session id that the current pointer replaced: in `publish(next)`, the id recorded before; at `start()`, the current pointer's `manifest.previous` (none for generation 0 or an unreadable manifest). `resolveAgent(id, next)` activates the manager for that id as for its own. A reminder or delivery still keyed by the old id (before `rebind`, or at start-up before `resume()`) therefore reaches the successor instead of resuming the old log.
3. **Late-write guard before deletion.** `SessionStore.remove(id, guard?, held?)` awaits `guard()` under the write lease (`held`, the caller's kept lease, else its own), before anything is detached or deleted; a rejection leaves the session untouched. `cleanUp` passes a guard that cold-reads the old log: an **accepted write** after the manifest's `frozenHead` (any event other than `session/end-seed`, the rule the post-publication rollback uses) rejects with `HistoryError('history-late-write')`. That failure is not retried: the generation goes `complete → paused` (a new failure edge of the `forward` policy, for this code only; other cleanup failures stay `complete` and retry). Both logs are kept, trim stops (`LOG.paused`), and the late message stays readable in the old session, in the manager's cwd, through the search tools. Re-delivering it into the successor would be new product behaviour, so it is not done (open: Q12).

**Rollback after publication: durable intent, replayed (review P1-5, supersedes the earlier fail-closed rule).** The post-publication undo first writes the journal's `failure` in the same state: that is the **roll back intent**. Then, under the fence over the successor, it checks that the successor accepted no write and that the source still has the backup's bytes. Only then does it rebind the participants back, restore the source, release the source's kept lease, publish the previous pointer and remove the generation's objects (`rollBack`, ownership-checked). Any non-crash failure, a written successor or a changed source ends the generation `paused` with both logs kept. A crash anywhere inside leaves an unfinished journal past `published` that carries a `failure`. Recovery **replays** the same idempotent undo, at start-up (quiescing nothing, before any activation) and at the start of every job, whichever side of the pointer write it stopped on. Recovery fails closed in two cases only. With `history-pointer-unknown` when the pointer names neither session. With `history-rollback-interrupted` when no replay is available (a bare `recovery.js recover()`) or the journal is past `published` with the pointer on the source and no intent (nothing writes that). Both log `LOG.pointerUnknown` / `LOG.rollbackInterrupted` with the generation, state, the pointer's id, both sessions and the journal path. `session.start()` logs any recovery refusal as `history trim recovery keeps the manager unactivated (<code>)`, never as a "damaged record".

### 2.9 T9 review fixes (independent review of B6, 2026-12-06)

> **Superseded by §2.10 (v3) wherever they disagree:** nothing is removed, retired or restored any more; the settle table, the flip and the invariants of §2.10 are authoritative. Kept as the record of earlier decisions.

**Principle.** When the pointer on disk, the journal or an object's ownership is uncertain, every copy is kept and the coordinator stops. Nothing is deleted on a cached or in-memory belief.

| Rule | Where |
| --- | --- |
| **One process-lock owner per job.** Each job holds `<home>/fishball/history/rotation` from start to end, and so does recovery. Every job starts with recovery's table (§2.5, §2.7) against the pointer on disk, so a continuation never relies on the manager's cached pointer, and another process can never recover a generation this one is advancing. A `fence.hold` inside a job reuses the held lock. (P1-6) | rotation.js `job`, fence.js `exclusive` |
| **Stop latch.** A recovery refusal stops the coordinator for the rest of the process: no notice and no app-ready `resume()` can advance it. So do an escaped job failure and an undo before publication whose disk pointer does not name the source. (P1-2) | rotation.js `stop` |
| **The commit point is the disk pointer.** `publish` requires the pointer on disk to name the source. A failure in the published span is handled on the journal as stored, never the stale in-memory one. Its pre-publication undo runs only while the disk pointer still names the source; a renamed pointer (read-back or journal write failed after the rename) stops instead, and the next start's recovery goes forward (`successor-staged` + successor → `published`). (P1-1, P2-9) | steps.js `publish`, rotation.js `fail` |
| **Persistence-only verification.** `SessionStore.readCold` reads persistence (`open(id, 'read')`), never a live session's memory. Before the source and its backup go, `cleanUp` re-reads the stored successor prefix and every journaled archive; a mismatch is `history-corrupt` and the generation stays `complete` with every copy kept. (P1-3) | session-store.js, steps.js `cleanUp` |
| **Same-lease verify and delete.** Every removal runs its check under the write lease of the delete itself (`remove(id, guard, held?)`). Forward: the source's kept lease goes into `remove` with the late-write guard. Reverse: the successor's removal checks "no accepted write after its staged head" under its own lease. A divergence keeps the session. (P1-4) | session-store.js `remove`, recovery.js `removeOwned` |
| **Ownership.** An archive id is journaled with its intended digest at planning time, and the successor id with its `stagedHead` and digest before it is staged. `removeOwned` deletes a session only while its stored log has that digest (and the successor accepted no later write); anything else is kept and logged (`history-not-owned`). A journal outside its own generation folder, or naming one session twice (e.g. the source as an archive), is `history-corrupt`, so nothing is removed on its word. (P1-7) | recovery.js `removeOwned`, journal.js |
| **Post-publication rollback** removes the archives and the backup too (the backup only when the source still has its bytes), so no duplicate prose stays searchable. (P2-9) | recovery.js `rollBack` |
| **The card check uses the recorded manager id.** Projected (amenity) questions are matched against the id `blockers(id)` receives, not the page's manager id, which is absent while the manager is quiesced. (P1-8) | asks/questions.js |
| **Nested dispatches follow their root.** A tool dispatch (`rootCallId`) travels into the successor only with its carried root result. (P2-10) | successor-events.js |
| **Durable directories.** A new generation or backup folder, and every missing parent, is fsynced in its parent before the first file in it. (P2-11) | durable.js |
| **One eligibility rule.** `coverage.js settles(event)` is the Q4 predicate of both the restart scan and the live trigger. (P3-12) | coverage.js, rotation.js |
| **Activation scan.** Every activation of the manager (X1 `onChange` to an id) queues a job, so a boundary that a restart missed is found even when app ready had no live manager. | main/index.js |
| **close()** stops the job after its current step. | rotation.js `drive` |

**Owner decisions (2026-12-06, after T9).**
- **Search tools stay blocked in mail-notice conversations.** Core's mail guard (`manager/mail-guard.js`) denies every tool except the two mail-triage rule tools once the manager's log holds a mail notice, and the five session-query tools are no exception: untrusted mail content in context must not get broad history search. History trim changes nothing here. A successor whose carried tail still holds a notice is guarded the same way; one whose notices were all archived starts unguarded, as any new manager does. Covered by HT-MAILGUARD.
- **Q12 accepted:** a message that reaches the old session after the switch stays there (§2.8 layer 3: the generation pauses, both logs are kept) and is not re-delivered.

**Flush before a persistence read (T9 flake, fixed).** The intermittent HT-CORRUPT-ST-01 / HT-REV-09 failures had two parts. Product: the live trigger (the settled attempt) fires before DSH has written that event, so the persistence-only read (P1-3) could see no settled attempt; `coverage` was undefined and the notice was spent, so no generation started. `SessionStore.readCold` now first calls DSH's `sessions.flush(session)` for a live session of that id, DSH's documented path for consumers that read storage. The coordinator therefore always plans from a log that holds its trigger: no wait and no retry. HT-FLUSH holds DSH's flush checkpoint and fails without the fix. Test: the two cases sampled the latest journal after a quiet period and could read the earlier rolled-back generation before the new one began; they now wait for a later generation. HT-STRESS runs each scenario 30 times in fresh worlds, 30/30.

The fixed temp file name stays. Every rotation write now runs under the process lock. The only other pointer writer, the first manager's record, runs only while no pointer exists, so it never races a rotation.

### 2.10 Nothing is ever deleted (v3, owner decision 2026-12-06)

**Owner decision (after the consultant's advice, via card):** "旧日志和备份一直留存，不做删除了，就这样堆积着吧，等大了用户自己清理去" and "改，不只是留存 7 天，而是一直留存": the old logs and their backups are kept for ever; nothing is deleted; users clean up old logs by hand when they grow. A rotation is therefore **add and switch only**: it writes new archive session(s), a new successor session and the generation's own history files, and switches the durable manager pointer to the successor. It never removes, truncates or rewrites anything that existed before it. This section supersedes §2.3–§2.9 (and v2's guards: `guardedRemove`, the reverse intent, `retire`/`restore`, `cleaned`) wherever they disagree; §2.1's `RotationState` and `Journal` change as below. **Second owner decision (2026-12-06, later):** drop the backup copy of the old log; record the old log's byte length and content hash at rotation time instead (tamper and late-write detection). Backups made by earlier builds are kept as they are; nothing deletes them.

**Invariants.**

| | Invariant | Held by |
| --- | --- | --- |
| I1 | **Nothing is ever deleted.** No history code path unlinks, removes, truncates or rewrites a session log or folder, a backup an earlier build made, or another generation's files, whether rotating, failing, rolling back or recovering. Objects of a failed or rolled-back generation (archives, a successor) stay as harmless orphans: they are never pointed to. The only names history ever unlinks are its own temp files (`*.tmp`) after they were renamed or linked into place. | no remove API in `session-store.js`, `durable.js`, `journal.js` |
| I2 | **The pointer switch is the only mutation of existing state.** Existing session logs, earlier builds' backups and earlier generations' files are never written; participants' references (§4) move only after the switch (rebind) and back with a roll back. The switch (`durable.swap`) is a compare-and-swap that never overwrites a pointer it did not expect: the synced temp is written, the current `chat.json` is renamed aside to `chat.json.prev` (taking exactly the file present now), the aside copy must equal the expected pointer (else it is linked back and the switch fails `history-publish-failed`/`pointer-moved`), then the temp is **hard-linked** to `chat.json` (`EEXIST` = a competing writer created one in the gap: theirs stays, ours fails), then the parent directory is fsynced. Any error after the aside rename (link, fsync) restores the expected pointer (`chat.json.prev` renamed back) and fails; when the restore itself fails, the state is uncertain and the coordinator stops (a crash: the next start decides). Every pointer writer, in any process, holds one lock on `chat.json` (`journal.js`), and every write fills its own uniquely named temp. The first manager's record is create-if-absent (`recordPointer`: a usable pointer is never overwritten; a file readRecord ignored is replaced only while it still holds the same bytes: readRecord classifies the bytes of its one read, and under the lock the record reads chat.json once and classifies, compares and expects those same bytes, so a read error or any pointer, a damaged one too, is never replaced). After a failed folder fsync the installed file is taken back only while it is ours; another writer's stays and the coordinator stops. Putting a pointer back links it and drops the other name, so two names never share one file. A failed fsync's take-back moves the installed file to the fixed name `chat.json.taken` and drops it only once it is known to be ours; repair puts `.taken` back before `.prev` (never `.prev` while a taken copy exists), and every switch and repair first drops a name left aliasing `chat.json` (a crash between a put-back's link and unlink). A pointer that already holds the switch's own target (someone wrote the same switch) counts as the switch done, never as a competitor. The expected pointer of the forward switch is the one read under the fence (so a pointer an older core rewrote without history's fields still matches). A crash between the aside rename and the link leaves no `chat.json` beside `chat.json.prev`: recovery of a running or done generation links `chat.json.prev` back before anything reads the pointer (never for a terminal one, so a pointer removed by hand later is not resurrected). | durable.js `swap`, journal.js `writePointer`/`repairPointer` |
| I3 | **Owner-message conservation.** Before the switch, every owner-visible occurrence of the frozen source (each owner message and each assistant reply or send, as `projection.js` reads the page's rules, by SourceRef) is accounted for by occurrence and in order: in this generation's archive turns or in the successor's own projection (through its SeqMap) with the same blocks, each list in the source's order, or in an earlier generation's coverage, and the two lists hold nothing else (no extra entry, no SourceRef twice). Right before the switch (the compare-and-swap's check, with the blockers) the written outputs are re-read: every archive and the successor must still have their journaled event digests and the seqmap and manifest must be exactly as written, and the successor's native operational state (the folded unit states of DSH's session projection registry, `checkpoint(session)`, for `HISTORY.successor.state`: goal rounds, plan mode with its `entered`, todos, permissions, inbox, worktree; not the client views) must equal the source's, and without the registry equivalence is unproven (a unit this DSH does not register drives nothing here); otherwise the rotation is declined (`history-verify-failed`). A gap (e.g. an owner message shadowed by a checkpoint whose compaction then failed) refuses the switch: the generation ends `rolled-back` with `history-owner-gap`, the source stays the manager with every message, and that boundary is not retried; the next completed compaction is (it covers the shadowed original). | verify.js `verifyOwners`, steps.js `stageSuccessor` |
| I4 | **Ownership before any mutation of references.** Rebind in either direction runs only after the generation's manifest agrees with its journal (generation, `previous` = source, `current` = successor, frozen head, archive ids and digests) and both sessions hold their journaled prefixes (the source: the first `frozen.bytes` bytes of its log file hash to `frozen.sha256`, or for an earlier build's journal its `backup`'s bytes and sha256; the successor: its staged event digest; later writes allowed). One field disagreement stops the coordinator (`history-corrupt`, fail closed at start-up) before any participant or session is touched. | steps.js `owned` |
| I5 | **The disk pointer is the authority.** Every decision reads `chat.json` from disk, never a cache; a write that reports an error is never assumed done or undone by read-back (I7). The live manager follows the disk: `session.js` re-reads the pointer at every activation (`prepare`) and when a quiesce ends; a pointer that differs from the one it last adopted (moved by something else) disposes the live manager and opens the session the disk names, and notifies history, which moves participants to that side (`published`/`done` + source: rebind back, `rolled-back` with `history-pointer-moved`) and starts no new rotation in this process. | session.js `prepare`/`quiesce`, recovery.js `settle` |
| I6 | **Late writes to the old session are detected, never lost.** The fence records the source log file's byte length and sha256 in `frozen` (no copy is made). While the latest generation is `done` and the pointer names its successor, every job (and start-up) compares the source's size as DSH's stat reports it (`sizeBytes`; a size it cannot give is read through) with `frozen.bytes` (an earlier build's journal: `backup.bytes`); a larger log is cold-read, and an accepted write after `frozen.head` (any event but `session/end-seed`) is a late write. Simplest safe handling: if the successor accepted no write after its staged head, the pointer is **switched back** to the source (flip, below; `rolled-back` with `history-late-write`), so the late message is in the pointed-to session and the next boundary rotates again; otherwise the generation ends `paused` (`history-late-write`): both sessions are kept, trim stops, and the late message stays in the source, which the manifest names as `previous` and the manager's search tools read. It is not re-delivered (Q12). A size check whose host query fails (any error of the stat or the read; a source removed by hand has no stat) makes the job wait instead of counting as no growth, and so does a switch back that has to wait (a busy manager defers the flip): no new generation starts while a late write is unsettled. Only the latest generation is watched: once a newer generation starts, a late write to an older source stays there (kept, in the chain, searchable) without being surfaced. | recovery.js `settle` |
| I7 | **Durability is fsync, not read-back.** Every new history directory and every existing ancestor up to `<home>/fishball` is fsynced in its parent on each write (a retry never skips a directory because it already exists). A journal write that reports an error is a stop (the coordinator halts as on a crash; the next start decides from disk); a pointer write error restores the old pointer (I2). | durable.js `makeDirectory`, writer.js `journal` |
| I8 | **Occurrence identity.** A nested tool dispatch travels with its root by the root call's own event, and an `UNKNOWN_TOOL` retraction drops only the legacy send whose call occurrence it answers (the nearest preceding call with that id), never another call that reuses the id. | coverage.js `callRoots`, projection.js, successor-events.js |

**States.** `pending → planned → archived → archive-verified → fenced → successor-staged → published → done`. Terminal: `done`, `rolled-back`, `paused`; `done` alone keeps two edges: to `rolled-back` (I5 pointer moved back, I6 flip back) and to `paused` (I6). The table (`HISTORY.transitions`): An earlier build's `backed-up` journal stays readable (`HISTORY.legacyStates`): a running one rolls back like the fenced span, a terminal one is left as it is, and its backup is never touched. A v2 journal (its terminal `cleaned`) is deliberately not read (review round 5): history trim has never been on staging, in a tag or in a release (v2 lived on feature branches and lab homes only), so no installation upgrades from v2; like any unknown state it fails closed (`history-corrupt`, the manager not activated) and a lab home that ran v2 is reset instead of migrated.

| State | Action | Next | Failure |
| --- | --- | --- | --- |
| `pending` | plan | `planned` | `rolled-back` |
| `planned` | stage archives | `archived` | `rolled-back` |
| `archived` | verify archives (parity + probe) | `archive-verified` | `rolled-back` |
| `archive-verified` | fence: quiesce, process lock, blockers, source lease, frozen read; journal `frozen` (head, the log file's bytes and sha256; an earlier build's event digest is still read, never written) | `fenced` | defer (nothing journaled) |
| `fenced` | successor: build, `verifyContext`, `verifyOwners` (I3), journal its id/head/digest, stage, seqmap, manifest | `successor-staged` | `rolled-back` |
| `successor-staged` | publish: `swap` (I2) with the rebind blockers re-checked before the aside rename | `published` | `rolled-back` (old pointer kept or restored) |
| `published` | finish: reopen the successor (attached, so the page shows it), check ownership (I4), rebind | `done` | flip back; if the successor was written or the switch fails, stay `published` (the next job rebinds forward) |

**Failure handling** (one function, recovery.js `settle`, for a failure in process, the start of every job and start-up recovery; always on the durable journal and pointer):

| Journal | Disk pointer | Failure | Action |
| --- | --- | --- | --- |
| none, `rolled-back`, `paused` | any | — | nothing |
| `done` | successor | — | I6 late-write check |
| `done` | source | — | I5: an empty quiesce (the live manager follows the disk; a busy one defers), then rebind back (after I4), `rolled-back` `history-pointer-moved`; no new rotation in this process |
| `done` | neither | — | nothing (the owner's pointer is followed) |
| running | neither / unreadable | any | stop: `history-pointer-unknown`; at start-up the manager is not activated |
| any | any | `history-deferred` | nothing journaled; the next notice retries |
| `pending` … `archive-verified` | source | none (a crash or a continuation) | keep: the table continues (a staged archive is re-staged idempotently) |
| `pending` … `successor-staged` | source | a failure | `rolled-back` with it (nothing is undone; orphans stay) |
| `fenced` … `successor-staged` | source | none (a crash) | `rolled-back` without failure: the same boundary retries at once |
| `fenced` | successor | any | stop: `history-pointer-unknown` |
| `successor-staged` | successor | any | the swap happened: journal `published`, then finish |
| `published` | successor | none / a failure | keep (finish continues; idempotent) / flip |
| `published` | source | any | the flip's swap happened, or the pointer was moved back: rebind back (I4), `rolled-back` (its failure, else `history-pointer-moved`) |

**The flip** (back to the source; only from `published` or `done`): under the manager's quiesce and `fence.hold(successor, stagedHead)`: the successor must hold no accepted write after its staged head (else `paused`, the pointer stays on the successor and the manager keeps running there); ownership (I4); the source's kept lease released; `swap` from this generation's pointer to the previous one (CAS, I2). Only then, outside the quiesce (a participant's own queue may be waiting on an activation the quiesce holds), participants are rebound back (from successor to source, the source's `createdAt`, the inverted physical SeqMap) and the generation ends `rolled-back` with the failure. A successor that accepted a write is never left: after publication the forward rebind is retried by the next jobs until every participant follows the pointer. From `published`, a written successor, a refused fence or a failed switch leave the generation `published` with the pointer on the successor, and the next job rebinds forward by the disk pointer until every participant agrees (never `paused` with the references split); from `done` (every reference already on the successor) a written successor or a failed switch pauses; one that meets a competitor's pointer stops the coordinator at `published`. Rebind blockers asked inside a quiesce (the fence, the forward switch's check) that do not answer within `HISTORY.rotation.defer.blockersMs` defer, which breaks a wait on the quiesce's own activation slot. A deferral inside the fenced span (the switch's blocker re-check) ends the job; the next job rolls the generation back and fences, freezes and checks again, so nothing is published without the fence. A failure inside the fenced span never flips there (it would wait on its own quiesce): a switch that reported an error yet left this generation's pointer on disk simply continues to `finish`. A refused fence is a deferral (retried; meanwhile finish is retried forward, which is equally safe). Every step is idempotent, so a crash anywhere in it resumes either forward (pointer still on the successor) or as the `published` + source row above; no intent is journaled.

**What is kept.** Every rotation leaves, for ever: the source session (the full old log, still a member of the manager's workspace, readable by the search tools in the manager's cwd), the archive session(s), the successor and `history/<g>/{journal,manifest,seqmap}.json`. A failed generation's objects stay too (unreferenced). Rotation no longer retires (`archiveSession`/`detachSession`) the source, because that would mutate an existing session's registry state (I2); a message sent to the old id directly is stored there and handled by I6, while Fishball's own deliveries by the replaced id still resolve to the manager (§2.8 layer 2). The old source's write lease is held from the fence to the end of the job (§2.8 layer 1).

**Disk growth and manual clean-up.** Each rotation keeps the old manager log (no copy is made any more) and adds the archive and the successor; nothing ever shrinks automatically. A user who wants the space back stops Fishball and removes by hand, for each generation `g` they no longer want: a `<home>/fishball/history/<g>/backup/` folder an earlier build left, and the source session's folder (`manifest.previous` of `history/<g>/manifest.json`; DSH's sessions folder) **only when** it is neither the session `chat.json` names nor a `current` of the latest manifest. Archive sessions (`manifest.archives`) hold the searchable history and should be kept. History trim never does this itself, has no setting for it and never reads a missing backup or source of a finished generation as an error.

**Who can still write a rotated-out log (verified against DSH 0.2.2-rc.3 and core).** Nothing in Fishball opens a rotated-out session for writing: every append (`session.append`, `appendPluginRecord` in direct-reply, mail-wake, notices) goes to the live manager; `session.js` resumes only the pointer's session (the replaced id resolves to the manager); reminders resolve other ids with a `next()` that resumes nothing; `SessionStore` opens other sessions read-only, except the fence's write lease, which never appends; compaction (heartbeat, DSH) acts on the live manager; the session-query tools only read. In DSH, `dsh-session-persistence-jsonl` changes an existing log only while a writer appends to it: the torn-tail repair truncates incomplete trailing bytes before its first append, and a failed append rolls back its own bytes (neither touches an accepted event, so a recorded prefix is unaffected); a historical-format log is migrated into a new generation file on read (not the case for current v4 logs). So the only way a rotated-out log changes is a native resume of its id (a stale tab, the DSH API): I6's late write, detected by its length.

**Expected end states (the fuzz oracle, ≥300 seeds).** An independent ledger outside the implementation records each owner message occurrence a session durably accepted. After each fault, a restart and recovery, every stored session is reopened from disk through a fresh activation, and: exactly one live manager; the pointed-to session exists and loads; every ledger message is in the pointed-to session or in its archive chain, read through the manager's search tools: the pointer's manifest lineage (each generation's archives and `previous` session, which must load) and, because nothing is ever deleted and every history object lives in the manager's cwd, every session any generation's journal names (archives, successor, source; rolled-back and paused generations included: e.g. a message typed into a staged archive or successor that then rolled back stays there, searchable, but is not on the manager's page); no unrelated session changed (byte hash); nothing deleted (every session folder that existed before is present and byte-identical, except appends by the faults' own writers). Each seed must inject at least one effective fault. Negative controls (truncating the pointed-to log, removing a required archive, dropping an owner event but leaving its text in metadata) must each be reported as a violation.

## 3. Reuse (SOLID and DRY)

| Need | Reused | Not duplicated |
| --- | --- | --- |
| Reply rules (owner text, direct replies, sends, legacy sends, retracted ones) | `direct-reply.js` exports and `message-tools.js` `MESSAGE_TOOL` | projection.js imports them; the page client's Definition stays browser-side (a flat chunk cannot import modules). A shared fixture set checks parity (§5.3) instead of a second implementation |
| Session validation and writing | DSH `Session.create`, `sessionPersistence`, `workspace.attachSession` (the importer's pattern) | one `SessionStore.stage` serves both archives and the successor |
| Projected and derived messages | DSH `foldSurface` / `deriveEventMessage` / `deriveMessages` | no Fishball surface logic |
| Plugin records | DSH `appendPluginRecord` / `pluginRecordOf` (already used by direct-reply.js) | — |
| Policies | `setSandboxMode`, `setApprovalPolicy` (as session.js `configure`) | — |
| Atomic and locked files | `dsh-atomic-write` `withFileLock` (peer already); `durable.js` adds only fsync and directory sync, which `writeFileAtomic` leaves out | session.js `record()` switches to `durable.js`, so there is one pointer writer |
| Idle and maintenance | `agent.runMaintenance` / `whenIdle` (as the heartbeat compactor and handover.js) | — |
| Agent-scope service lookup | `agentPresets.serviceFor` (as heartbeat) | — |
| Constants | `HISTORY` in `constants.js`; config in `config.js` | no bare strings or numbers in behaviour code |

SOLID mapping:
- Each module has one reason to change (builders are pure, `SessionStore` is the only host adapter, `journal.js` is the only file format).
- Participants are open for extension: a new reference type adds a `RebindParticipant`, and the coordinator does not change.
- Builders depend on event arrays, never on live agents.
- The coordinator depends on ports (`SessionStore`, `Journal`, the manager port, `RebindRegistry`), so tests swap them.
- The step table removes the long if/else chains that recovery would otherwise duplicate.

**Test-side boundaries:**
- `fishball-test-helpers` gains `./session-fixture` (a deterministic V4 log generator, §5.4). It is used by core's tests and the integration packages only.
- It is Fishball-side because no connector or instance package needs it. Connector-side packages keep depending only on their own helpers and `dsh-test-support`; nothing new on that side depends on `fishball-test-helpers`. The runner's independence check enforces this.

## 4. Manager handoff: tasks, reminders and cards stay intact

| Holder of a physical ID | Today | Handling |
| --- | --- | --- |
| `chat.json` | `{sessionId}` | published pointer (§2.3) |
| reminders (`task.sessionId`, `resolveAgent`) | [reminders.js](<../../../dsh-fishball/packages/core/src/manager/reminders.js#L321-L330>) | participant rewrites `sessionId` in its store under its own writer; an occurrence in flight is a blocker. Schedules are never recreated, so an overdue reminder fires once, on the successor |
| notify queue (`notify-keys.jsonl`) | entries carry `sessionId`, `sessionCreatedAt` | pending or held entries are blockers; accepted entries keep their dedupe key, and dedupe is by key, so no duplicate notice is possible |
| mail wake | `stop {sessionId, createdAt, seq, locked}`; entries for another session are `unresolved` | a locked stop or an awaiting flush blocks; an unlocked stop is remapped through the SeqMap |
| ask cards | `record.sessionId`, `ownsSession`, `live.id === record.sessionId` | any unsettled card or outbox blocks: cards are never orphaned or redirected |
| direct-reply cutover and markers | in the log, bound to `live.id` | written fresh in the successor (§2.4 item 5) |
| task board (tasks, memos, procedures, watches) | not keyed by the manager's ID | unchanged; the board stays authoritative. The memo reminder's "pending after compaction" state is preserved by Q4 (cutover only after it was consumed) |
| heartbeat | focus store; dedupe `sessionId:turnEndSeq` | unchanged; its setup re-runs on the successor through `registerSetup` |
| X2 setups (bridge, reminders' tools, questions, pending requests, Skills, members) | composed per agent | `reopen()` composes the successor exactly as a resume does |
| page and open clients | X1 `sessionId()` and `onChange` | during cutover X1 reads absent, as for a failed attach, and the page waits or retries; after `reopen`, `announce()` sends the new ID once. A stale tab posting to the old ID is refused on the lease, which is kept from the fence until cleanup (§2.8); DSH's archived gate alone would not refuse it (it blocks model steps, not the stored message) |
| managed sessions on targets | keyed by target sessions, not the manager | unchanged; a running task continues on its own session |

**Ordering:** participants run only after `reopened`. Until then, every holder still names a resumable old session, so a crash leaves a consistent system.

## 5. Test plan

The tests are written by a separate test subagent from this document and the plan, in parallel with each block, as AGENTS.md requires. Case IDs use the prefix `HT-`.

- One core entry file, `tests/history.test.mjs`, registers the areas below. Each area is one module under `tests/history/` with its own README row.
- Shared fixtures live in `tests/history/fixtures.mjs`, which uses `fishball-test-helpers/session-fixture`. No area builds logs by hand.

### 5.1 Unit tests (with each block)

| Area (file) | Block | Techniques and key cases |
| --- | --- | --- |
| `coverage.mjs` HT-COV | B1 | decision table: completed, aborted, error, foreign or already-covered compaction × settled attempt yes/no; repeated compactions; first trim covering earlier compactions; replacement ancestry; pairs split across the boundary; empty coverage → undefined |
| `projection.mjs` HT-PRJ | B1 | equivalence partitions per source kind (owner, retry, checkpoint, inbox echo, injected notice, mail, reminder); direct and nested `message_user`, legacy, retracted and failed sends; identical text twice is kept twice (identity dedupe); whitespace, Markdown and multilingual blocks byte-equal; image-only → no text; text beside an image survives |
| `archive-events.mjs` HT-AEV | B2 | output passes DSH `Session.create`; node 0; contiguous seq; unshadowed appends; boundary values: 0, 1 and max turns per segment; segment split |
| `successor.mjs` HT-SUC | B3 | `deriveMessages` equality for tails with tool pairs, pruned and offloaded results, developer tool additions with `headerSeq`; policies and model carried; cutover and markers accepted by `installDirectReplies(existingOnly)`; SeqMap is a bijection on carried events |
| `store.mjs` HT-STO | B2 | stage is idempotent, an id conflict is refused, retire is idempotent, `remove` requires a lease; runs over an in-process host with DSH's real persistence (temp home) |
| `journal.mjs` HT-JNL | B4 | state-transition coverage of the table (every state → its next state and its failure edge); fsync order (spy port); a truncated or corrupt journal fails closed; an old `{sessionId}`-only pointer is read as generation 0, and older cores can read the new pointer |
| `rebind.mjs` HT-RBD | B5 | per participant: blocker partitions; rebind is idempotent (run twice); the SeqMap boundary (first and last carried seq) |
| `verify.mjs` HT-VER | B7 | one-block mismatch, reorder and missing segment are each detected; whitespace-only segment; search disabled → no switch |
| `row.mjs` HT-ROW | B8 | config defaults and opt-out; the service is visible only in the preset scope; a non-manager agent is ignored |
| `patch.mjs` HT-PAT | B8 | with `DshPatchHelper`: the preset row exists, and the session-query row restates every shipped key except `openAt`; when the experimental session-search bundle is present the tool row is off (§8) |

### 5.2 Integration tests

- **Core**, in a real booted DSH (`dsh-world`) with the fake LLM:
  - **HT-INT-01:** compaction, then a settled turn, then rotation, then restart. The manager resumes on the successor, and the next reply and reminder behave as before.
  - **HT-INT-02:** live arrivals during the fence (notice, page POST, reminder due) are deferred or queued, and none is lost or duplicated.
  - **HT-INT-03:** an open card blocks; answering it lets rotation run at the next boundary.
  - **HT-INT-04:** another preset, or `enabled: false`, performs no rotation, but an interrupted generation still recovers.
  - **HT-INT-05:** a second process holding the old lease makes rotation defer.
  - **HT-INT-06:** cross-cwd `session_event_read` of an archive is refused.
  - **HT-INT-07:** a duplicate or failed `compaction/end` creates no job.
- **Members**, in `integration-release` (release-only, because it needs core with the real heartbeat and taskboard):
  - **HT-MEM-01:** heartbeat's compaction triggers rotation.
  - **HT-MEM-02:** the memo reminder fires exactly once across a rotation.
  - **HT-MEM-03:** board tasks, routines and an overdue routine are unchanged and fire once.
- **Page parity**, in `integration-page-stream`:
  - **HT-PAGE-01:** for the shared reply fixtures, the page Definition's visible replies equal the archive's assistant blocks.
  - **HT-PAGE-02:** after cutover the open page follows X1 to the successor without a duplicate welcome.

### 5.3 Crash-point tests

`rotation.js` takes an injected `faults` port (test-only constructor option, never configuration). Production uses a no-op.

- **HT-CRASH-<state>-{before,after}:** for every durable write in §2.4 (journal intent, each archive stage, backup, successor stage, pointer rename, directory fsync, each participant, retire, complete, each removal), the test throws before and after the write and reruns `recover()`.
- **Assertions:** exactly one writable manager, the pointer names a resumable session, no lost or duplicated acknowledged notices, reminders or cards, no duplicate archives (same plan digest reused), and the backup survives until `complete`.
- **Real-kill variant (HT-KILL):** the same cut points in a `dsh-world` child, using `process.kill` at a fault-port barrier, for pointer publication and the lease.
- **Disk-full (HT-ENOSPC):** a free-space port reports insufficient space; an `ENOSPC` on the backup or successor write leaves the source untouched.
- **Corrupt archive (HT-CORRUPT):** a flipped byte in a staged archive frame fails verification and the segment is restaged.

### 5.4 One e2e plan on a large, real-sized fixture

- **Fixture:** `session-fixture.generate({seed, profile: 'manager-28mb'})` produces a synthetic log with the measured mix:
  - ≈46.5 k rows, ≈18.5 k Zstd frames, ≈82.8 MB decoded and ≈28.7 MB compressed;
  - stream records ≈20.8 MB raw, ≈1.66 MB assistant text, ≈61.9 kB of nested reply text and ≈57 kB of images/files;
  - several completed compactions and multilingual prose with planted unique probe phrases.
- **Privacy:** it is generated, never copied from a real profile (the repository is public).
- **Where it runs:** a release-only `integration-release` case, and the isolated lab check of §8.1.
- **Measures:**
  - cold-process start before and after (N runs): decoded frames and bytes, manager-ready time and time to first usable chat, as median and range;
  - first-search latency;
  - trim pause (fence duration);
  - active, archive and backup disk usage, each separately.
- **Acceptance** follows the plan: unchanged live behaviour, full transcript parity, no reads of retired logs or archives on a normal cold open, and reproducibly faster usable chat.

## 6. Work breakdown

| Block | Owner-sized unit (days) | Files owned exclusively | Depends on |
| --- | --- | --- | --- |
| **G0** spike: host gates G0-1…G0-6 (§7) in an isolated profile | 1.5–2 | `dsh-fishball/spikes/history-trim/*` | — |
| **B0** contracts: constants, types, config schema, journal schema, port stubs | 0.5 | `src/history/{constants,types,config}.js` | — (with G0) |
| **B1** coverage + projection; reply-rule exports | 1.5 | `coverage.js`, `projection.js`, export lines in `direct-reply.js` | B0 |
| **B2** archive events + SessionStore | 1.5 | `archive-events.js`, `session-store.js` | B0, G0-1/G0-5 |
| **B3** successor events | 1.5–2 | `successor-events.js` | B0, B1 exports, G0-2 |
| **B4** durable files, journal, pointer | 1 | `durable.js`, `journal.js`, the `record`/`readRecord` part of `session.js` | B0 |
| **B5** rebind participants and blockers | 1.5 | `rebind.js`, `service.js`, `reminders.js`, `mail-wake.js`, `asks/questions.js` (participant code only) | B0 |
| **B6** fence, coordinator, recovery, session port, wiring | 2 | `fence.js`, `writer.js`, `steps.js`, `rotation.js`, `recovery.js`, `index.js`, the remaining `session.js` edits, `main/index.js`, `DESIGN.md` | B1–B5, B7 |
| **B7** verify | 1 | `verify.js` | B2, G0-4 |
| **B8** preset row + patch + exports | 0.5 | `row.js`, `cordis.patch.yml`, `package.json` | B0, Q1/Q2 |
| **T1** fixture generator | 1 | `test-helpers/session-fixture.mjs` + README row | — |
| **T2…T8** unit areas (one test agent per block, in parallel) | with each block | `tests/history/<area>.mjs` | its block's spec |
| **T9** integration, crash and e2e; lab check | 2–3 | `tests/history/{integration,crash}.mjs`, `integration-*/tests/history-*` | B6, T1 |
| **R** independent review + fixes + commit per block | 1 | — | each block |

**Order:**
1. G0 ∥ B0 ∥ T1.
2. B1, B2, B4, B5 and B8 in parallel; then B3 (needs B1's exports) and B7 (needs B2).
3. B6.
4. T9, then review.

**Merge conflicts:**
- `session.js` is split by function: B4 owns `record`/`readRecord`; B6 owns everything else and lands after B4.
- `direct-reply.js` changes in B1 only.
- `main/index.js` and `cordis.patch.yml` each have one owner.

**Integration status** (branch `feat/history-trim`, merged one at a time with `--no-ff`, 2026-12-06):

| Block branch | Tip merged | State on `feat/history-trim` |
| --- | --- | --- |
| `feat/history-trim-b4` | `23536bea` | merged |
| `feat/history-trim-b2` | `41098fbb` | merged (its `DIRECT` import resolves once B1 is in) |
| `feat/history-trim-b1` | `5d6248f4` | merged |
| `feat/history-trim-b5` | `d033199f` | merged (blocker codes in `HISTORY.rebind`) |
| `feat/history-trim-b8` | `53ae0fdf` | merged |
| `feat/history-trim-t1` | `df8e8ee5` | merged |
| `feat/history-trim-b3` | `83bf3495` | merged |
| `feat/history-trim-b7` | `2dc0e941` | merged (907 history cases green after both) |
| `feat/history-trim-b6` | `a87c1816` | merged (1070 history cases green; DESIGN.md sections the B6 edit dropped restored) |
| T9 | — | on `feat/history-trim-t9` (staging merged at 7144b0f0; DESIGN section renumbered §38): §2.8/§2.9 fixes, owner Q6/Q11/Q12 and mail-guard decisions, T9 tests (history 1330/1330); v2 (§2.10 invariants, one guard/switch/settle; history 1658/1658 incl. 240-seed fuzz, heavy e2e 8/8, dev-2 lab 20261206T065152Z) |
| v3 keep | — | on `feat/history-trim-keep` (owner: nothing is ever deleted, §2.10): destructive machinery removed (no remove/retire/restore, no cleanup, no reverse intent; states …→published→done); review-3 blockers a–h fixed failing-first (HT-V3, 47 cases), review-4 findings fixed failing-first (HT-V3-R4, 12 cases), independent 300-seed fuzz (HT-V3-FUZZ, ledger + search-and-read oracle, 3 negative controls reported); history 1703/1703, manager 287/287 (+1 skipped), members 21/21, wire 128/128, mail-wake 8/8, integration-core-ui 82/84 (the 2 failures also on 560fee3c: consultant preset, settings-kit chunk), heavy e2e 8/8 (cold open 879 → 85 ms, manager ready 2554 → 1797 ms, N=3; first content search slower because the kept old log is searched too); dev-2 lab evidence `/Volumes/SSD1/DSH-TestLab/evidence/dev-2/20261206T080529Z-history-trim-keep/` |
| v3 no backup | — | owner: no backup copy; the fence records the old log file's bytes and sha256 (I4 prefix, I6 size); HT-V3-NB failing-first (5 items, 24 cases); history 1696/1696 incl. 300-seed fuzz, manager 287/287 (+1 skipped), members 21/21, wire 128/128, mail-wake 8/8, heavy e2e 8/8 (no backup at any time; growth = successor + archives 1.61 MB; cold open 873 → 83 ms); src/history 2897 lines |
| v3 review round 4 | — | pointer lock + unique temps + create-if-absent record, deferral exits both drives, native operational state and owner-visible parity on stored outputs before publication, forward-only retry after an accepted write, alias-free repair, legacy backed-up journals, late-size I/O defers, per-job memory; each failing first (HT-V3-R5); history 1634/1634 incl. 300-seed fuzz with settlement/authorship/multiplicity/order oracle, manager 287/287 (+1 skipped), members 21/21, wire 128/128, mail-wake 8/8, heavy e2e 8/8; src/history 2888 lines |
| v3 review round 5 | — | take-back under chat.json.taken + alias-free repair, the first record classifies/compares one read, written outputs re-checked at the switch and verifyOwners exact (no extra copy), native projection state (no registry = declined), forward retry instead of a split pause, a deferred switch back waits, the late check's whole host query deferrable, no frozen events digest; v2 journals not migrated (never released); each failing first (HT-V3-R6 and amended rows); history 1647/1647 incl. 300-seed fuzz (oracle counts copies, 2 new negative controls, real 'target' competitor), manager 287/287 (+1 skipped), members 21/21, wire 128/128, mail-wake 8/8, heavy e2e 8/8; src/history 2881 lines, history tests 12008 |

Integration fix: `session-store.js` throws `errors.js`'s `HistoryError` (exported as B2's `HistoryStoreError` too) and `durable.js` reads its digest from `HISTORY.digest`, so history has one error type and one digest constant.

**Estimate:** about 13–16 owner-days of work. With 4–5 parallel owners, wall time stays within the plan's 8–13 engineering days.

## 7. Open questions (recommended answer in bold)

1. **Q1: Turn on DSH content search for the profile.** The sidebar cannot find archive text with `openAt: never`. **Yes: core's patch row `session-query-sqlite {path: ':memory:', openAt: first-search}`, restating every shipped key.** No durable index, so Fishball owns none; the owner's profile patch can still override it. This goes beyond "preset-only", so it needs owner approval.
2. **Q2: Give the manager the agent search tools.** **Yes**, as a preset row (§8). Reads are scoped by `header.cwd`, so the manager sees only its own archives.
3. **Q3: Deleting the old log** (DSH has no delete API). **Retire with the supported `detachSession` + `archiveSession`, then remove the session directory through `SessionStore.remove` under the write lease, after `complete`. Report the missing host contract upstream.** If G0-5 shows that `list()` or the query index misbehaves, keep retired logs archived instead (no disk saving) until DSH ships removal. **Superseded (owner, v3, §2.10): nothing is deleted; old logs and backups are kept for ever and users clean up by hand.**
4. **Q4: Timing against taskboard's memo reminder.** **Cut over only after the first settled model attempt following the compaction.** The memo is consumed by then, so taskboard needs no change and stays independent of core.
5. **Q5: Archive flag on archive sessions.** **Set it only if G0-3 proves archived sessions remain in sidebar search and openable;** otherwise leave them unflagged. They are never pointed to, so they never become the manager. Typing into one makes it an ordinary session, which is DSH's normal behaviour.
6. **Q6: Archive title. Decided (owner, 2026-12-06, refined):** every history session gets a `session/title` `Fishball：<start>`: the literal `Fishball：` (fullwidth colon) and the session's start as an ISO 8601 UTC timestamp to the second, `YYYY-MM-DDTHH:MM:SSZ`. An archive's start is its first archived turn's time (so a re-planned archive keeps its digest); the successor's is its creation (its header's `createdAt`). Consecutive titles therefore delimit each segment: the next title's time is the previous segment's end. One constant (`HISTORY.title`) and one formatter (`archive-events.js historyTitle`), a clock read, never model-written; no new UI.
7. **Q7: Size threshold for rotation.** **None:** every completed compaction with new coverage rotates, as the plan says. A threshold would be invented behaviour.
8. **Q8: Turn numbering in the successor** (G0-2). **Keep the original turn numbers if DSH accepts a first turn greater than 1; otherwise renumber from 1 and map `lastLegacyTurn` and markers through the SeqMap.**
9. **Q9: Deleting the logical conversation.** Core has no such flow today. **Out of scope until one exists; `createHistory` exposes `removeAll()` (archives, journal, backup), to be called by that future flow.**
10. **Q10: Reading the frozen log.** `snapshotEvents` is deprecated for new calls. **Plan reads use the live snapshot that core already reads; the frozen read under the fence uses `sessionQuery.readSession` (cold).**

11. **Q11 (B6): state outside §2.4 at the cut. Decided (owner, 2026-12-06):** everything carries over and only the context is slimmed: turn 1 re-seeds every `goal/change`, the last `todo/write` and the last `working-directory/change` from before the cut (§2.7 decisions); the successor's title is `Fishball：<its creation time>` (Q6's formatter) and the source's title is neither carried nor derived.
12. **Q12 (T9): a message that reached the old session after the switch** (§2.8 layer 3). **Decided (owner, 2026-12-06): kept, not re-delivered.** The generation pauses and the message stays in the old session.

**Host gates in G0** (each one is a stop condition from the plan):
- G0-1: staging a cold session and resuming it as a live agent;
- G0-2: the successor's derived context and turn numbering;
- G0-3: sidebar search and open for archived and unarchived archive sessions;
- G0-4: calling the search route server-side;
- G0-5: removing a directory, then `list()` and the SQLite reconcile;
- G0-6: the lease keeps out a second process and a stale tab.

**G0 results (2026-12-06, [spike README](<../../../dsh-fishball/spikes/history-trim/README.md>)).** Owner decisions: Q1 and Q2 yes, Q3 delete the old log folder directly after verified switch, reopen and retirement, Q4 as recommended, trim on by default. G0-1, G0-2, G0-4, G0-5 and G0-6 pass; G0-2 settles Q8 (renumber turns from 1) and adds pre-write stored-V4 validation to `SessionStore.stage`. **G0-3 fails**: the Fishball child shadows DSH's session browser and search, so the "existing DSH sidebar" path does not exist there. Implementation is stopped until the owner chooses how archives are found.

## 8. Cold-archive check and the session_search question

### 8.1 "Find and open a cold archive in an isolated profile"

Uses the [local test environments skill](<../../../.agents/skills/local-test-envs/SKILL.md>) and BrowserSkill only, never the real DSH.

1. Refresh a dev slot with this branch's core. Stop it and place the §5.4 fixture as the manager's log, with a matching `chat.json`. The fixture already ends with a completed compaction and a settled attempt.
2. Start the slot. Recovery and the boundary scan queue a rotation. Wait for the journal state `complete`, then `cleaned`.
3. **Stop the process** (cold) and start it again. Check in the logs that no archive or retired log was read during the manager's cold open.
4. In the user's Chrome through BrowserSkill (sign-in through `<admission-link>`): search the sidebar for a planted probe phrase. The hit must name the archive ID (not the manager). Open it: the reader shows the exact prose, including Markdown, multilingual text and a sent reply. No composer action is taken, and the archive starts no turn.
5. Agent path, in an automated test with the fake LLM: in the manager's cwd, `session_search` returns the archive and `session_event_read` returns the verbatim block. From a session in another cwd, the read is refused.
6. Negative checks: the old ID is gone from search and `list()`, no second manager exists, and the reminders and board are unchanged. Evidence (screenshots and log excerpts with no message content) goes to the slot's evidence folder.

### 8.2 Should the Fishball preset enable DSH's session search, and how?

**Yes, in two parts, both owned by core's patch:**

1. **Search backend (profile row, Q1).** DSH documents this override (`dsh-base/cordis.patch.yml:149-161`):
   ```yaml
   - id: session-query-sqlite
     config: { path: ':memory:', openAt: first-search }
   ```
   A patch's `config` replaces the whole config, so HT-PAT checks that the row restates every key DSH ships.
2. **Agent tools (preset row, Q2).** Inside `preset-fishball.config.plugins`:
   ```yaml
   - id: tool-session-query
     name: '@deepseek-ai/dsh-tool-session-query'
     disabled: <true when the profile's bundles include dsh-experimental-session-search>
   ```
   - The `disabled` expression uses the same `profileContext` test as the `*with-ui` rows. It avoids registering `session_search` twice when the user also enables DSH's experimental bundle, which inserts a global, isolated copy (`optional-session-search`).
   - The tool is scoped by cwd (`workspace-access.ts:81-97`), and its prompt section comes from DSH.
   - **Not** recommended: installing or depending on `dsh-experimental-session-search`. It is experimental, `listedByDefault: false`, and a bundle that core cannot make active (only direct dependencies become bundles).

**Gate:** whether a preset-scoped `dsh-tool-session-query` resolves the profile's `sessionQuery` and whether its names collide (G0-4). If preset scoping fails, the fallback is the experimental bundle's own pattern (a global isolated group) in core's patch. That would expose the tools to every agent in Fishball's DSH, so the owner must decide.
