# History trim: architecture

Status: implemented on `feat/history-trim-simple` (from `feat/history-trim-keep`), narrowed in review round 6 and simplified to one atomic attempt in round 8 (2026-12-07; §2.0 is the current state machine and overrides §2.3–§2.4, §2 the rest of the design, the status table in §6 the history). Builds on the owner-approved [plan](<README.md>). Host facts are from DSH 0.2.2-rc.3 sources (paths are relative to that version's `node_modules/@deepseek-ai/`).

## 0. Summary of decisions

| Topic | Decision |
| --- | --- |
| Package | Inside **fishball-core** (`src/history/`), no new package. Its trigger is a plugin row inside the `fishball` agent preset, so the feature is preset-only and on by default. |
| Archive sessions | Written cold, exactly as DSH's chat importer writes sessions: `Session.create` validation, then `sessionPersistence.create → append → flush → close`, then `workspace.attachSession` (`dsh-deepseek-chat-import/src/importer.ts:546-575`). |
| Successor | Staged cold with the **same** writer (header `isSeeded: false`), never as a live agent; resumed as the manager only after the pointer is published. No fork: `buildForkSeed` always copies the full prefix (`dsh-session/src/fork.ts:21-30`). |
| Fence | Two layers: Fishball's process lock (`withFileLock` from the `dsh-atomic-write` peer) and DSH's cross-process session write lease (`flock` on `session.lock`, `dsh-session-persistence-jsonl/src/lease.ts`), taken with `sessionPersistence.open(id, 'write')` after the live manager is disposed. |
| Pointer | `<home>/fishball/chat.json` keeps `sessionId` (older cores still read it) and gains `generation` and `manifest`. Published with an fsynced temp file, a same-directory rename and a directory fsync. |
| Retirement | **None (v3, §2.5 I1).** The owner decided that nothing is ever deleted: the old log is kept for ever (no copy is made) and users clean up by hand. The source is not retired either (no `archiveSession`/`detachSession`), so the pointer switch is the only mutation of existing state. |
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
    config.js           schemastery schema of the preset row's config + defaults
    row.js              preset plugin row: provides the scoped 'fishballHistoryTrim' service (config + enabled)
    coverage.js         pure: superseded originals since the last covered seq (checkpoint ancestry, pairs)
    projection.js       pure: covered events -> ArchiveTurn[] (owner text, assistant prose, sent replies)
    archive-events.js   pure: ArchiveTurn[] -> V4 events for one archive session (importer-shaped)
    successor-events.js pure: frozen log -> successor seed events + SeqMap
    session-store.js    host adapter: stage(header, events), readCold(id), lease(id), stat(id); nothing is removed
    durable.js          fsynced atomic JSON write, directory fsync, the pointer compare-and-swap, file digests
    journal.js          generation folders, journal/manifest/pointer read+write (uses durable.js)
    verify.js           cold parity, model-context equivalence, native discovery probe
    fence.js            process lock + idle preconditions + write lease; release on every exit path
    steps.js            (B6) one attempt's plan, record, commit and finish + the late-write log (§2.0, §2.5 I6); the durable writes with the test-only fault points (createWriter, Crash)
    rebind.js           RebindRegistry: blockers() and rebind(oldId, newId) across participants
    rotation.js         RotationCoordinator: one atomic attempt per job (§2.0), the backoff and the skip count
    recovery.js         settle: the one reconcile of every job and start-up (§2.0)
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

## 2.0 Atomic attempt (review round 8, owner-approved simplification; supersedes §2.3–§2.4 where they differ)

Rounds 7 and 8 kept finding one family of bugs: durable state left by an attempt that did not publish (each re-fence after the log grew staged an unrecorded successor; a stale re-plan overwrote the journal's `archives`; the trigger id went stale after a re-plan; a pre-publication journal refused start-up for ever once `chat.json` was deleted). The design now has one rule: **a rotation attempt is atomic-or-nothing until the single publish point.** Everything before the fence is in memory; everything durable is written inside one fence hold, after **one** journal write that names every id it will create; whatever does not end in the switch abandons the attempt, and a later attempt starts from scratch when the manager is quiet.

**Deleted.**

| Deleted | Replaced by |
| --- | --- |
| states `pending`, `planned`, `archived`, `archive-verified`, `fenced`, `successor-staged`, `rolled-back`; `HISTORY.recovery` groups; `failure.at` | `staging` and `abandoned` |
| archive staging and verification **before** the fence | both inside the fence hold, after the staging journal |
| the re-fence edge (`fenced`/`successor-staged` → `archive-verified`) and "keep the staged successor over the same bytes" | a deferral before the staging journal writes nothing; after it the attempt is `abandoned` |
| the stale-plan re-plan under the fence (`adopt`, `STALE`, `currentPlan` rebuilt from `frozenHead`), the per-generation memo and plan draft | the frozen head must equal the planned head (the log is append-only), else a deferral; the plan is one job's in-memory value |
| settle's refuse row for running states (`history-pointer-unknown` at start-up) | before publication only `staging` exists and it is abandoned whatever `chat.json` says |

**States.** Edges: (none) → `staging` | `abandoned`; `staging` → `published` | `abandoned`; `abandoned` → `staging` (only an abandoned attempt without failure, resumed in its own generation with every id and the frozen log unchanged); `published` → `done`. A journal's ids are written once and never change.

| State | Meaning | Written |
| --- | --- | --- |
| `staging` | the attempt's intent list: source, trigger, `frozen` {head, bytes, sha256}, `plannedDigest`, archive ids with digests, successor id with `createdAt`, `stagedHead` and digest, **all before any of them is created** | once, inside the fence, after the frozen log is checked to be the planned one and `chat.json` still names the source |
| `published` | the pointer switch happened (the commit point) | after the swap, or by settle when `chat.json` names the successor |
| `done` | the successor is the manager and every reference moved | finish |
| `abandoned` | the attempt ended before the switch; every id it lists stays recorded and stored (I1). With `failure` its boundary is not retried; without, a later attempt retries from scratch | in-process on a failure or deferral after `staging`; by settle; directly, without ids, when the in-memory plan declines |

**One job** (the process lock only around its durable sections, §2.5 Locks): settle the latest journal; `published` → finish. Else the gates (row enabled, `chat.json` = the live manager, the retry backoff, new coverage, the boundary has no recorded failure), then:
1. **Plan in memory:** `whenIdle`, cold read, coverage, projection, archive events, the successor built and checked (`verifyContext`, `verifyOwners`). A decline records one `abandoned` journal with its failure and no ids (P2-B: refused before any archive write); a deferral records nothing.
2. **Fence:** blockers, `quiesce`, `hold` (process lock, blockers, write lease, frozen read). The frozen head must be the planned head, `chat.json` the source and the latest journal the one this job settled (the lock was free since); else a deferral, nothing durable.
3. **Commit:** journal `staging`; stage the archive (idempotent, resumes its own torn write); `verifyArchive`; stage the successor; seqmap; manifest; the switch (blockers and the stored outputs re-checked right before the rename); journal `published`. Any failure or deferral here is settled by the table below under the lock, on the journal and `chat.json` as on disk (review round 9 P2): `chat.json` naming the successor (a switch that took effect, then an error such as the pointer lock's clean-up) → `published` and finish follows; else `abandoned` (with the failure unless a deferral); a busy lock or a crash leaves `staging` for the next settle.
4. **Finish:** the quiesce reopens the pointer's session; ownership (I4), rebind, `done`. Forward only: a failed finish stays `published` and the next job retries it.

**Abandoned artifacts are reused, never duplicated by a retry of the same boundary.** The next attempt over the same source takes the latest `abandoned` journal's archive id when its `plannedDigest` is equal (the archive is deterministic, so staging it again is a no-op or completes a torn write) and its successor id and `createdAt` when the planned head is that journal's frozen head (the same log builds the same successor). Otherwise it takes new ids; the earlier ones stay listed in the abandoned journal, which the newer journal for the same source supersedes. Honest limit: a superseded archive stays searchable beside the newer one (nothing is deleted). It exists only when an attempt failed after staging **and** a new compaction moved the boundary before the retry.

**Settle** (start-up, every job):

| Latest journal | `chat.json` | Result |
| --- | --- | --- |
| none, `abandoned` | any | nothing |
| `done` | any | nothing; only the late-write check (I6) |
| `staging` | names its successor | `published`; finish follows |
| `staging` | anything else: the source, absent, moved, damaged content | `abandoned` without failure; `session.js` then reads `chat.json` as at any start (absent → a new manager) |
| `published` | names its successor | keep; finish follows |
| `published` | anything else | `done`; nothing is rebound (the owner's pointer) |

An I/O error reading `chat.json` (not its content) throws, so the start decides again next time; no state refuses start-up because of what `chat.json` names. A busy process lock never refuses it either (review round 9 P1): start-up settle retries `HISTORY.rotation.recover.tries` times `backoffMs` apart, then the start goes on unsettled and the first job settles.

**Bounded retries and starvation.** After an attempt that deferred or was abandoned, no new attempt starts until `HISTORY.rotation.retry.backoffMs` passed; notices inside the window only end the job. Every attempt waits for `whenIdle` and any activity before the commit defers it. Consecutive skipped attempts are counted; every `HISTORY.rotation.retry.warnEvery`-th logs `LOG.starved` with the count, and publication resets it. There is no forced or mid-fence path.

**Why the earlier findings cannot recur.**

| Finding | By construction |
| --- | --- |
| R8 P1: each re-fence after source growth stages an unrecorded successor | no re-fence; the successor id is in the `staging` journal before it is staged; at most one successor per attempt, attempts after staging are rare (a failure past the checks) and spaced by the backoff, and an unchanged log reuses the id |
| R8 P2: a stale re-plan overwrites `archives` | no re-plan; a journal's ids are written once and only its state changes |
| R8 P2: `chat.json` deleted before publication → `history-pointer-unknown` for ever | settle abandons `staging` whatever the pointer says; there is no refuse row |
| R8 P3: the trigger id stale after a re-plan | the trigger is written once, from the plan the same journal records |
| R7 P1: a fenced-span deferral re-plans a new archive | a deferral before the commit writes nothing; after it the attempt is abandoned and the retry reuses the archive by `plannedDigest` |
| R7 P2-1: a torn archive write | `SessionStore.stage` resumes a stored strict prefix (kept) |
| R7 P2-2: coverage copied per manifest | kept: a manifest holds its own ranges; plans unite those of `published`/`done` generations (abandoned ones never count) |
| R7 P2-3: an oracle blind to orphans, duplicates and rebinds | kept, plus: every stored history session is listed by some journal, and no two published archives hold one original |

## 2. Design (narrowed, review round 6)

Round 6 narrowed the feature (owner decision, 2026-12-07): **after publication a generation only goes forward**, a late write to the old session is **only logged**, there is no legacy-journal or backup support (the feature never shipped), and the pointer switch has no aside copy, take-back or start-up repair. Earlier designs (backup, retire/remove, cleanup, flip back, pause) are in the git history of this file; nothing below depends on them.

### 2.1 Files and shapes

`schema.js` is the one statement of every file shape; `journal.js` reads and writes them (fsynced, validated, fail closed):

- `<home>/fishball/chat.json`: `{ sessionId, generation?, manifest? }`. `sessionId` alone is generation 0 (what older cores wrote and still read). A usable `sessionId` beside invalid history fields fails closed.
- `history/<g>/journal.json`: `{ version: 1, generation, state, sourceSessionId, trigger: { compactionId, endSeq }, frozenHead?, plannedDigest?, frozen?: { head, bytes, sha256 }, archives: [{ sessionId, intent, staged?, verified?, digest? }], successor?: { sessionId, stagedHead?, digest? }, failure?: { code, at }, updatedAt }`. Every id is journaled with its intended digest **before** the object it names is created. A journal outside its own folder or naming one session twice is `history-corrupt`; any unknown state (an earlier build's `backed-up`, v2's `cleaned`, `paused`) fails closed the same way.
- `history/<g>/manifest.json` (`previous`, `current`, `frozenHead`, archives with digests and message counts, `coverage`: only the `SourceRef` ranges this generation archived, never a copy of earlier ones; the coordinator unites every published generation's ranges, so a pointer moved back by hand to an older session archives nothing twice) and `seqmap.json` (carried events by original `SourceRef`, renumbered turns). A generation is write-once; the next attempt takes `nextGeneration()`.

### 2.2 Builders (pure)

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

### 2.3 States and steps

The state machine, its edges and the steps are §2.0 (round 8). `HISTORY.transitions` holds the edges as data and `journal.js` refuses any other write, including one that changes a recorded id.

**Trigger.** `observe` arms on a `compaction/end` without error and queues a job at the next settled model attempt of the same session (Q4). Every activation (X1 `onChange`) and app ready (`resume()`) also queue one, so a missed boundary is found. An attempt that did not publish re-arms `observe`, so the manager's next settled attempt after the backoff retries. A new attempt starts only when the row's service says `enabled: true`, the cold log has new coverage and the boundary has no recorded failure (the next boundary is tried).

**Deferrals** (`history-deferred`: busy, an open turn at the plan, not owned, lock, blockers, lease, the frozen head not the planned one, chat.json moved, the coordinator closing, blockers that do not answer within `HISTORY.rotation.defer.blockersMs`) before the staging journal write nothing; at the switch's check they abandon the attempt without a failure.

### 2.4 Settle

§2.0's table. A crash (the test-only faults port, an uncertain journal write, an uncertain pointer switch, a failed ownership check) stops the coordinator for the rest of the process; the next start decides from disk. Only a corrupt journal or an I/O error reading `chat.json` makes `recover()` throw (`session.start()` then keeps the manager unactivated).

### 2.5 Invariants

| | Invariant | Held by |
| --- | --- | --- |
| I1 | **Nothing is ever deleted.** No code path unlinks, truncates or rewrites a session log or another generation's files; a failed generation's archives and successor stay as unreferenced orphans. Only history's own temps are unlinked. | no remove API in session-store.js, durable.js, journal.js |
| I2 | **The pointer switch is the only mutation of existing state, and it is a compare-and-swap.** Every pointer writer in any process holds one lock on `chat.json` (`withFileLock`). The switch fills its own uniquely named temp, runs `check()`, reads `chat.json` and compares it with the expected pointer (already holding the new value is the switch done), then renames the temp over it (the first manager's record links it: create-if-absent, `EEXIST` = moved) and fsyncs the folder. A mismatch or a failed rename is `history-publish-failed` with nothing changed (the attempt is abandoned; a transient `EIO` does not stop the coordinator). A failed folder fsync after the rename is `history-pointer-unknown`: the coordinator stops and the next start decides from disk. A writer that takes no lock (an older core's first record, a hand edit) can be overwritten only inside the read-to-rename window. | durable.js `swap`, journal.js |
| I3 | **Owner-visible conservation and equivalence before the switch.** Every owner message and assistant reply or send of the frozen source is, by occurrence and in order, in this generation's archive turns, in the successor's own projection (through its SeqMap) with the same blocks, or in an earlier generation's coverage, and nothing else (`history-owner-gap`). The successor's model context and its native operational state (the folded units of DSH's session projection registry for `HISTORY.successor.state`: goal, plan, permissions, todos, inbox, worktree) equal the source's; without the registry equivalence is unproven and the rotation is declined (`history-verify-failed`). Checked at plan (in memory) and under the fence; right before the switch the stored archives, successor, seqmap and manifest are re-read and must be exactly what was verified. | verify.js, steps.js |
| I4 | **Ownership before references move.** The manifest agrees with the journal, the source's first `frozen.bytes` bytes hash to `frozen.sha256` (unless the owner removed the source by hand) and the successor holds its staged digest; else a crash (`history-corrupt`): a source changed by hand halts every start, fail closed. | steps.js `owned` |
| I5 | **The disk pointer is the authority.** Every decision reads `chat.json` from disk. `session.js` re-reads it at every activation and when a quiesce ends; a pointer moved back to the replaced session is followed (references to either id resolve to the manager), one moved anywhere else keeps the manager unactivated until a restart. | session.js `followDisk`, recovery.js |
| I6 | **A late write to the old session is kept and logged, never re-delivered (Q12).** The fence records the source log file's bytes and sha256. While the latest generation is `done`, every job compares DSH's stat size of the source with `frozen.bytes`; a larger log is read once per new size and an accepted write after `frozen.head` (any event but `session/end-seed`) is logged (`HISTORY.log.lateWrite`). The write stays in the old session, which the manifest names as `previous` and the search tools read; nothing pauses, rolls back or waits, and new rotations continue. A source that cannot be stat'ed or read (removed by hand) is no finding. | steps.js `late` |
| I7 | **Durability is fsync, not read-back.** Every new history folder and its ancestors up to `<home>/fishball` are fsynced on each write; a journal write that reports an error is a stop. | durable.js, steps.js `createWriter` |
| I8 | **Occurrence identity.** A nested tool dispatch travels with its root call's own event; an `UNKNOWN_TOOL` retraction drops only the send whose call occurrence it answers. | coverage.js, projection.js, successor-events.js |

**Locks.** `fence.exclusive` (the process lock, `<home>/fishball/history/rotation`) is held only for durable sections: a settle (start-up and each job's first step), the fence `hold()` from the frozen read through the `staging` journal, the commit and the `published` journal (an attempt's own settle after its commit failed included, so no other coordinator settles that `staging` first), a decline's `abandoned` journal, and finish's rebind and `done` journal. Never across `whenIdle`, the plan or the reopen (review round 9 P1: a job parked in `whenIdle` of a core being reloaded held it, and the new core's start-up timed out and refused the manager). A lock not taken within `withFileLock`'s timeout is a deferral (`lock`): the job ends and the next settled attempt notices again; a file-system refusal (an errno code) is no contention and fails as before. It is re-entrant only within the holder's own async call chain (`AsyncLocalStorage`), so any other caller waits as another process would. The source's write lease is kept from the fence to the end of the job, so no stale tab or delivery by the old id resumes it while the successor is reopened and the references move; `session.js` resolves the replaced id to the manager.

### 2.6 Successor and verification

**Successor events** (`successor-events.js`, G0-2: turns renumbered from 1, the system head inside turn 1): the policies (DSH's `setSandboxMode`, `setApprovalPolicy`); turn 1 with an empty system head, then, in source order, the request header copies and route context in force at the cut and the session state from before the cut (`HISTORY.successor.reseed`: every `goal/change` and `plan/mode`, the last `todo/write`, `working-directory/change` and `permission/preset`; owner Q11: only the context is slimmed); the title `Fishball：<creation time>` (Q6); the model selection; the pending inbox; the mail-exposure mark when the frozen log held an admitted mail notice or the mark (SEC M-1, core's mail guard keys on it); the tail (current surface nodes as appends of their projected messages, the checkpoint before the turn holding the next kept node); a fresh direct-reply cutover and markers. A turn the compaction split loses its direct-reply bubble until a later rotation archives it. A state that cannot be carried (e.g. a goal round's `user/message` compacted away, a pending `/plan` command) makes the operational-state check decline the rotation at plan, before anything is written.

**Owner decision after G0-3 (2026-12-06):** archives are ordinary DSH sessions found **only** through the manager's search tools (`dsh-tool-session-query` in the fishball preset, §8.2), because the Fishball page has no session browser or content search. The probe therefore follows that tool's `session_search` request, not the sidebar route.

**B7 contract (`verify.js`).** Both functions report failed checks as a Verdict and never throw for them: `{ ok: true }` or `{ ok: false, code, reason }`, where `code` is `HISTORY.logCode.verifyFailed` (or `searchDisabled`, below) and `reason` names the failed check (`segments`, `identity`, `parity`, `probe`, `context`, `replies`; diagnostics only, never content).

- `verifyArchive(plan, { store, query, cwd })`: `store` is a `SessionStore` (`stat`, `readCold`), `query` DSH's `sessionQuery` service and `cwd` the manager's `header.cwd`. Checks run in this order and the first failure is returned:
  1. `segments`: `turnRange` is half-open, `[from, to)` = `plan.turns.slice(from, to)`. The segments, in plan order, must tile `[0, turns.length)` exactly; a gap, an overlap, a reversed range or a missing segment fails. An empty range is allowed (`archiveEvents` still writes the head turn).
  2. `identity`: archives store no `SourceRef` or `proseKind` (they hold plain text only), so identities come from the plan: every `SourceRef` (each `user.source` and every assistant entry's `sources`) appears at most once across the plan (identity dedupe; equal text under two identities is fine).
  3. per segment, in order, `parity` then `probe`. `parity`: `store.stat(id)` exists and its `header.cwd` equals `cwd`; `store.readCold(id)` equals `archiveEvents(turns.slice(from, to), { id, cwd, createdAt })` built with the stored header (compared by `eventsDigest`), and that digest equals `segment.digest`. A missing or unreadable session, a changed, reordered, added or dropped block or message, or another cwd fails. `probe`: the term is the segment's rarest word-like token (a maximal run of Unicode letters, digits and marks) over all its text blocks, user and assistant, counted case-insensitively; ties go to the longest, then to the first occurrence. It calls `query.searchSessions({ query: term, sessionFilters: [{ kind: 'cwd', values: [cwd] }] })` without event filters (the `session_search` tool's request) and follows `nextCursor` until a hit's `header.id` is the archive; no such hit fails. A segment without a token (no turns, or whitespace and punctuation only) verifies by parity only. A `SESSION_QUERY_SEARCH_DISABLED` error gives `{ ok: false, code: 'history-search-disabled', reason: 'probe' }`.
- `verifyContext(sourceFrozen, { id, events }, projections = [])` → `Promise<Verdict>` (asynchronous, because `installDirectReplies` is): `sourceFrozen` is the source log's bare event array at the frozen head (from seq 0), the second argument the staged successor's id and events; `projections` are the host's message projections (`sessions.messageProjections`), applied to both logs. `context`: `Session.create` of each log, then `deriveMessages()` without a leading `system` message must be deeply equal, each message's `id` ignored (the successor may give carried messages fresh ids). `replies`: `installDirectReplies(..., { existingOnly: true })` on a detached `Session` of the successor (`id`) must accept it (dry run: nothing is flushed or subscribed). A log `Session.create` refuses fails as `context`.

**Decisions kept.** Search tools stay blocked in mail-notice conversations (core's mail guard; HT-MAILGUARD). `SessionStore.readCold` flushes a live session first (`sessions.flush`), so the coordinator always plans from a log that holds its trigger. `verifyArchive` failures other than `history-search-disabled` abandon the attempt with the failure; search disabled stops new rotations in this process.

**What is kept and manual clean-up.** Every rotation leaves, for ever: the source session (the full old log, still a member of the manager's workspace), the archive, the successor and `history/<g>/*.json`. A user who wants the space back stops Fishball and removes by hand a generation's source session folder (`manifest.previous`) only when it is neither the session `chat.json` names nor the `current` of the latest manifest; archives hold the searchable history and should be kept.

**Expected end states (the fuzz oracle, 60 seeds + fixed scenarios).** After faults (crashes at every faults-port point, pointer rename/fsync errors, a competitor between read and rename, `chat.json` deleted or moved between processes, journal write errors, refused leases, owner messages into any session, reopen/rebind failures, late writes) and restarts: the latest generation is terminal or start-up refuses with a documented stop; one live manager equal to the pointer's session, which loads; every ledger message is found by the manager's search tools in the archive chain and read back as a genuine owner message; the main-line ledger is a subsequence of the chain's owner messages (order and multiplicity); every stored archive or successor named by a journal, no archive named by two publications and no text archived by the published archives more often than accepted (an abandoned attempt's archive no publication reused is the documented orphan); on an unbroken main line every seeded assistant reply in the chain, in order; every done generation moved each participant; unrelated sessions byte-identical; nothing deleted.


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
| direct-reply cutover and markers | in the log, bound to `live.id` | written fresh in the successor (§2.6) |
| task board (tasks, memos, procedures, watches) | not keyed by the manager's ID | unchanged; the board stays authoritative. The memo reminder's "pending after compaction" state is preserved by Q4 (cutover only after it was consumed) |
| heartbeat | focus store; dedupe `sessionId:turnEndSeq` | unchanged; its setup re-runs on the successor through `registerSetup` |
| X2 setups (bridge, reminders' tools, questions, pending requests, Skills, members) | composed per agent | `reopen()` composes the successor exactly as a resume does |
| page and open clients | X1 `sessionId()` and `onChange` | during cutover X1 reads absent, as for a failed attach, and the page waits or retries; after `reopen`, `announce()` sends the new ID once. A stale tab posting to the old ID is refused on the lease, which is kept from the fence until the job ends (§2.5); DSH's archived gate alone would not refuse it (it blocks model steps, not the stored message) |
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

- **HT-CRASH-<state>-{before,after}:** for every durable write (each journal state, each archive stage, successor stage, seqmap, manifest, pointer rename, rebind), the test throws before and after the write and reruns `recover()`.
- **Assertions:** exactly one writable manager, the pointer names a resumable session, no lost or duplicated acknowledged notices, reminders or cards, no duplicate archives (same plan digest reused), nothing deleted.
- **Real-kill variant (HT-KILL):** the same cut points in a `dsh-world` child, using `process.kill` at a fault-port barrier, for pointer publication and the lease.
- **Disk-full (HT-ENOSPC):** a free-space port reports insufficient space; an `ENOSPC` on an archive or successor write leaves the source untouched.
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
  - active, archive and kept-old-log disk usage, each separately.
- **Acceptance** follows the plan: unchanged live behaviour, full transcript parity, no reads of replaced logs or archives on a normal cold open, and reproducibly faster usable chat.

## 6. Work breakdown

| Block | Owner-sized unit (days) | Files owned exclusively | Depends on |
| --- | --- | --- | --- |
| **G0** spike: host gates G0-1…G0-6 (§7) in an isolated profile | 1.5–2 | `dsh-fishball/spikes/history-trim/*` (removed in review round 7; in git at 88e26e4d) | — |
| **B0** contracts: constants, types, config schema, journal schema, port stubs | 0.5 | `src/history/{constants,types,config}.js` | — (with G0) |
| **B1** coverage + projection; reply-rule exports | 1.5 | `coverage.js`, `projection.js`, export lines in `direct-reply.js` | B0 |
| **B2** archive events + SessionStore | 1.5 | `archive-events.js`, `session-store.js` | B0, G0-1/G0-5 |
| **B3** successor events | 1.5–2 | `successor-events.js` | B0, B1 exports, G0-2 |
| **B4** durable files, journal, pointer | 1 | `durable.js`, `journal.js`, the `record`/`readRecord` part of `session.js` | B0 |
| **B5** rebind participants and blockers | 1.5 | `rebind.js`, `service.js`, `reminders.js`, `mail-wake.js`, `asks/questions.js` (participant code only) | B0 |
| **B6** fence, coordinator, recovery, session port, wiring | 2 | `fence.js`, `steps.js` (writer.js folded in, round 7), `rotation.js`, `recovery.js`, `index.js`, the remaining `session.js` edits, `main/index.js`, `DESIGN.md` | B1–B5, B7 |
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
| v3 review round 6 (narrowed) | — | owner-approved narrowing: forward only after publication (no flip, no paused, a failed finish is retried), a late write only logged (Q12), no legacy journals or backup, the pointer switch a locked read-compare-rename (no .prev/.taken/repair; a transient EIO rolls back, a failed fsync stops), fence.exclusive re-entrant by call chain, types.js and superseded §2.1–§2.10 removed (§2 rewritten); P2-A (chat.json deleted after done → a new manager, nothing rebound) and P2-B (plan mode carried; the successor checked in memory at plan, before any archive) fixed failing first; history 974/974 incl. 300-seed fuzz (real dsh-goal/dsh-plan-mode units on the T9 rig; chat.json deleted/moved and retrieval-crash faults), manager 287/287 (+1 skipped), members 21/21, wire 128/128, mail-wake 8/8, heavy e2e 8/8 (cold open 855 → 81 ms, manager ready 2343 → 1607 ms, N=3); src/history 2881 → 2243 lines, history tests 11,944 → 9,386 (+ README 398 → 100) |
| v3 review round 7 | — | P1 a fenced-span deferral or crash fences again in the same generation (archive-verified edge; an unchanged frozen log keeps the staged successor); P2-1 staging resumes its own torn write; P2-2 a manifest stores only its generation's coverage, plans unite every published one (P3: a pointer moved back archives nothing twice); P3 published + chat.json deleted ends as done, a source removed by hand passes I4, the successor built once when the frozen head is the planned one; P2-3 the fuzz checks copies, orphans and rebinds (dedupe, rebind and verifyOwners mutations each fail it), 60 seeds + 2 fixed plans; spike removed, writer.js folded into steps.js; history 725/725, manager 287/287 (+1 skipped), members 21/21, wire 128/128, mail-wake 8/8, heavy e2e 8/8 (cold open 867 → 81 ms, manager ready 2377 → 1568 ms, N=3); src/history 2243 → 2241, history tests 9,386 → 9,381, session-fixture tests 854 → 689 |
| round 8 simplified (atomic attempt) | — | on `feat/history-trim-simple` (owner: redo simpler instead of patching): §2.0, states staging/published/done/abandoned, the plan in memory until the fence, one staging journal naming every id before anything is created, ids write-once (journal.js), no re-fence / re-plan / adopt, no start-up refusal for what chat.json names, abandoned ids reused by the retry, a retry backoff re-armed by the next settled attempt, skipped attempts counted (LOG.starved); R8 P1/P2/P2/P3 failing first on 148dbe5b (HT-ROT-ST-20/21/22, HT-JNL-DT-04, HT-REC-ST-03 and the staging rows of HT-REC-DT-01); a crash at every faults-port point (HT-CRASH-ST-01); fuzz oracle + assistant replies, mutations M1 (dedupe off: SC duplicate), M3 (no rebind: 59 cases), M5 (verifyOwners OK: SC + 7 seeds, order) still fail it; history 720/720, manager 287/287 (+1 skipped), members 21/21, wire 128/128, mail-wake 8/8, heavy e2e 8/8 (cold open 814 → 78 ms, manager ready 2222 → 1500 ms, N=3; pause staging → done 2935 ms; peak heap 891 MB polled); src/history 2241 → 2164, history tests 9,381 → 9,328 |
| round 9 (lock split) | — | P1 the process lock only around durable sections (settle, the fence hold staging → published with a failed commit's own settle, a decline, finish's rebind + done), never across whenIdle / plan / reopen; a lock timeout is a deferral, recover() retries `HISTORY.rotation.recover` then lets the first job settle (no start-up refusal); the fence re-checks the settled latest journal; P2 a failed commit is settled by the §2.0 table (a switch that took effect publishes and finishes); edge table abandoned → staging; failing first on 7317c1ac: HT-ROT-DT-04 (2), HT-ROT-ST-23, HT-REC-BVA-01 (2), HT-INT-08, HT-ROT-DT-05 (2); HT-V2-CARD-DT-01 no longer races the answer's own retry; history 732/732, manager 287/287 (+1 skipped), members 21/21, wire 128/128, mail-wake 8/8, heavy e2e 8/8 (cold open 862 → 81 ms, manager ready 2350 → 1560 ms, N=3; staging → done 2980 ms; peak heap 891 MB) |

Integration fix: `session-store.js` throws `errors.js`'s `HistoryError` (exported as B2's `HistoryStoreError` too) and `durable.js` reads its digest from `HISTORY.digest`, so history has one error type and one digest constant.

**Estimate:** about 13–16 owner-days of work. With 4–5 parallel owners, wall time stays within the plan's 8–13 engineering days.

## 7. Open questions (recommended answer in bold)

1. **Q1: Turn on DSH content search for the profile.** The sidebar cannot find archive text with `openAt: never`. **Yes: core's patch row `session-query-sqlite {path: ':memory:', openAt: first-search}`, restating every shipped key.** No durable index, so Fishball owns none; the owner's profile patch can still override it. This goes beyond "preset-only", so it needs owner approval.
2. **Q2: Give the manager the agent search tools.** **Yes**, as a preset row (§8). Reads are scoped by `header.cwd`, so the manager sees only its own archives.
3. **Q3: Deleting the old log** (DSH has no delete API). **Retire with the supported `detachSession` + `archiveSession`, then remove the session directory through `SessionStore.remove` under the write lease, after `complete`. Report the missing host contract upstream.** If G0-5 shows that `list()` or the query index misbehaves, keep retired logs archived instead (no disk saving) until DSH ships removal. **Superseded (owner, v3, §2.5 I1): nothing is deleted; old logs and backups are kept for ever and users clean up by hand.**
4. **Q4: Timing against taskboard's memo reminder.** **Cut over only after the first settled model attempt following the compaction.** The memo is consumed by then, so taskboard needs no change and stays independent of core.
5. **Q5: Archive flag on archive sessions.** **Set it only if G0-3 proves archived sessions remain in sidebar search and openable;** otherwise leave them unflagged. They are never pointed to, so they never become the manager. Typing into one makes it an ordinary session, which is DSH's normal behaviour.
6. **Q6: Archive title. Decided (owner, 2026-12-06, refined):** every history session gets a `session/title` `Fishball：<start>`: the literal `Fishball：` (fullwidth colon) and the session's start as an ISO 8601 UTC timestamp to the second, `YYYY-MM-DDTHH:MM:SSZ`. An archive's start is its first archived turn's time (so a re-planned archive keeps its digest); the successor's is its creation (its header's `createdAt`). Consecutive titles therefore delimit each segment: the next title's time is the previous segment's end. One constant (`HISTORY.title`) and one formatter (`archive-events.js historyTitle`), a clock read, never model-written; no new UI.
7. **Q7: Size threshold for rotation.** ~~**None:** every completed compaction with new coverage rotates, as the plan says.~~ **Superseded (owner, 2026-12-09):** a completed compaction rotates only while the manager's stored log (`sessionPersistence.stat` `sizeBytes`, the `.jsonl.zstd` artifact on disk) is larger than core's setting `historyTrim.thresholdMB` (default 50 MB, decimal, minimum 1; core's settings page, General → History). Below it the manager stays as it is and the next completed compaction asks again. The size is read in the attempt after the live session is flushed and before the log is read (below the threshold the log is not decoded); a size DSH does not report (absent) counts as not larger, and a failing `stat` stops the coordinator like any host read. During a rotation the page's session read (`GET /api/fishball/session`) waits for the quiesce to reopen the manager, so the page follows the successor and never reads "no manager" mid-switch.
8. **Q8: Turn numbering in the successor** (G0-2). **Keep the original turn numbers if DSH accepts a first turn greater than 1; otherwise renumber from 1 and map `lastLegacyTurn` and markers through the SeqMap.**
9. **Q9: Deleting the logical conversation.** Core has no such flow today. **Out of scope until one exists; `createHistory` exposes `removeAll()` (archives, journal, backup), to be called by that future flow.**
10. **Q10: Reading the frozen log.** `snapshotEvents` is deprecated for new calls. **Plan reads use the live snapshot that core already reads; the frozen read under the fence uses `sessionQuery.readSession` (cold).**

11. **Q11 (B6): state outside §2.4 at the cut. Decided (owner, 2026-12-06):** everything carries over and only the context is slimmed: turn 1 re-seeds every `goal/change`, the last `todo/write` and the last `working-directory/change` from before the cut (§2.6); the successor's title is `Fishball：<its creation time>` (Q6's formatter) and the source's title is neither carried nor derived.
12. **Q12 (T9): a message that reached the old session after the switch** (§2.5 I6). **Decided (owner, 2026-12-06): kept, not re-delivered.** The message stays in the old session (kept, searchable) and is only logged (§2.5 I6); nothing pauses or rolls back.

**Host gates in G0** (each one is a stop condition from the plan):
- G0-1: staging a cold session and resuming it as a live agent;
- G0-2: the successor's derived context and turn numbering;
- G0-3: sidebar search and open for archived and unarchived archive sessions;
- G0-4: calling the search route server-side;
- G0-5: removing a directory, then `list()` and the SQLite reconcile;
- G0-6: the lease keeps out a second process and a stale tab.

**G0 results (2026-12-06, spike README, removed in review round 7, in git at `88e26e4d`).** Owner decisions: Q1 and Q2 yes, Q3 delete the old log folder directly after verified switch, reopen and retirement, Q4 as recommended, trim on by default. G0-1, G0-2, G0-4, G0-5 and G0-6 pass; G0-2 settles Q8 (renumber turns from 1) and adds pre-write stored-V4 validation to `SessionStore.stage`. **G0-3 fails**: the Fishball child shadows DSH's session browser and search, so the "existing DSH sidebar" path does not exist there. Implementation is stopped until the owner chooses how archives are found.

## 8. Cold-archive check and the session_search question

### 8.1 "Find and open a cold archive in an isolated profile"

Uses the [local test environments skill](<../../../.agents/skills/local-test-envs/SKILL.md>) and BrowserSkill only, never the real DSH.

1. Refresh a dev slot with this branch's core. Stop it and place the §5.4 fixture as the manager's log, with a matching `chat.json`. The fixture already ends with a completed compaction and a settled attempt.
2. Start the slot. Recovery and the boundary scan queue a rotation. Wait for the journal state `done`.
3. **Stop the process** (cold) and start it again. Check in the logs that no archive or replaced log was read during the manager's cold open.
4. In the user's Chrome through BrowserSkill (sign-in through `<admission-link>`): search the sidebar for a planted probe phrase. The hit must name the archive ID (not the manager). Open it: the reader shows the exact prose, including Markdown, multilingual text and a sent reply. No composer action is taken, and the archive starts no turn.
5. Agent path, in an automated test with the fake LLM: in the manager's cwd, `session_search` returns the archive and `session_event_read` returns the verbatim block. From a session in another cwd, the read is refused.
6. Negative checks: the old ID is still stored and searchable (kept, §2.5 I1), no second manager exists, and the reminders and board are unchanged. Evidence (screenshots and log excerpts with no message content) goes to the slot's evidence folder.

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