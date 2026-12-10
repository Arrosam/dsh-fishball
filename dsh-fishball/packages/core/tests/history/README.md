# fishball-core tests: history trim

The history-trim feature (`src/history/`, design [ARCHITECTURE.md](<../../../../../docs/design/history-trim/ARCHITECTURE.md>) §2,
plan [README.md](<../../../../../docs/design/history-trim/README.md>)). Entry file: [history.test.mjs](<../history.test.mjs>),
registered once on the current DSH. Each block adds one module here and one register call in the entry.

## Areas

| module | block | what it covers | case ids | cases |
|---|---|---|---|---|
| [contracts.mjs](<contracts.mjs>) | contracts (logic-free) | `constants.js` HISTORY, `config.js` Config and HISTORY_CONFIG, `schema.js`'s six schemas, `types.js` | HT-CON-* | 185 |
| [b4-durable.mjs](<b4-durable.mjs>) | B4 durable files | `durable.js`: DURABLE, HistoryError, createDurableFiles over a spy fs port (atomic fsynced JSON, reads, digests, copy, free space, remove) | HT-DUR-* | 42 |
| [b4-journal.mjs](<b4-journal.mjs>) | B4 journal, pointer | `journal.js`: legalTransition, generationOf, createJournalStore (pointer, journal, manifest, seqmap, generation folders, backup) | HT-JNL-* | 115 |
| [b2-archive-events.mjs](<b2-archive-events.mjs>) | B2 | `archive-events.js` archiveEvents: the importer-shaped log, judged by DSH's `Session.create` and stored-V4 check; HISTORY.archive | HT-AEV-* | 35 |
| [b2-store.mjs](<b2-store.mjs>) | B2 | `session-store.js` eventsDigest, HistoryStoreError, SessionStore stage / readCold / lease / stat / retire / remove over DSH's real persistence, query and workspace; HISTORY's store values | HT-STO-* | 41 |
| [b1-coverage.mjs](<b1-coverage.mjs>) | B1 | `coverage.js` coverage(events, previous, origin): completed boundary, settled attempt (Q4), covered originals through checkpoint ancestry, log-only pairs, `after` ranges, identity through the SeqMap | HT-COV-* | 45 |
| [b1-projection.mjs](<b1-projection.mjs>) | B1 | `projection.js` project(covered, origin): owner text, prose, direct replies, sent / legacy sends, verbatim blocks, turn splitting; `direct-reply.js` exports (smoke) | HT-PRJ-* | 66 |
| [b3-successor.mjs](<b3-successor.mjs>) (data and oracles: [b3-fixtures.mjs](<b3-fixtures.mjs>)) | B3 successor events | `successor-events.js` successorEvents (exact layout and SeqMap per scenario, judged by DSH's stored-V4 check, `Session.create`, `deriveMessages` parity and core's `installDirectReplies(existingOnly)`) and physicalSeqMap (with rebind.js successorSeqOf) | HT-SUC-* | 114 |
| [b5-registry.mjs](<b5-registry.mjs>), [b5-reminders.mjs](<b5-reminders.mjs>), [b5-questions.mjs](<b5-questions.mjs>), [b5-manager.mjs](<b5-manager.mjs>) (data: [b5-fixtures.mjs](<b5-fixtures.mjs>)) | B5 rebind participants and blockers | `rebind.js` REBIND, RebindError, successorSeqOf, createRebindRegistry; the participants of `reminders.js`, `asks/questions.js` and `service.js` (notices, mail-wake) | HT-RBD-* | 116 (55 + 17 + 26 + 18) |
| [b7-verify.mjs](<b7-verify.mjs>) (data and fakes: [b7-fixtures.mjs](<b7-fixtures.mjs>)) | B7 | `verify.js` verifyArchive over plain-object store/query fakes: tiling DT (gap, overlap, reversed, out of order, missing, empty ranges, zero turns), SourceRef dedupe DT, parity EP (one block, reorder, add/drop, not stored, unreadable, other cwd, digest), probe term EP (rarest, case-insensitive, tie → longest → first, digits, marks, CJK, Cyrillic), no-token segments (parity only, no search), session_search request shape and nextCursor paging BVA, search disabled, first-failure order DT/ST; three rows over the real SessionStore + jsonl persistence + sqlite search with T1 fixture turns; verifyContext DT (ids ignored, leading system excluded, content changes, projections, installDirectReplies dry run: cutover/marker/open-turn rejections, Session.create refusals → context) | HT-VER-* | 113 |
| [b6-fence.mjs](<b6-fence.mjs>) (rig and fakes: [b6-fixtures.mjs](<b6-fixtures.mjs>)) | B6 fence | `fence.js` createFence: refusals in order (lock, blockers, lease, head) → history-deferred with the documented reason, fn not run, nothing held; minHead BVA; held while fn runs, released on resolve and reject; dsh-atomic-write's default lock | HT-FEN-* | 14 |
| [b6-rotation.mjs](<b6-rotation.mjs>) | B6 coordinator | `rotation.js` createRotation over the B6 rig: observe trigger ST, notice collapse, job gating (enabled true / false / undefined, paused, no coverage, closed, started generation, search disabled), the full happy path (states, journal, pointer, archive, manifest, seqmap, successor, rebind change, write order, end state), stale plan under the fence, failure policy per state (roll-back of owned objects only, defer, roll-back-unless-written vs paused, forward) | HT-ROT-* | 49 |
| [b6-recovery.mjs](<b6-recovery.mjs>) | B6 recovery and crash points | `recovery.js` recover and the coordinator's recover()/resume(): every §2.7 recovery-table row through both entry points; a crash before and after every occurrence of every §2.7 fault point, then recovery and one cleaned generation | HT-REC-*, HT-CRASH-* | 100 (54 + 46) |
| [t9-integration.mjs](<t9-integration.mjs>) (rig: [t9-fixtures.mjs](<t9-fixtures.mjs>), child: [t9-child.mjs](<t9-child.mjs>)) | T9 integration | `session.js historyPort()` and the coordinator over a real in-process DSH (real compactNow trigger, SessionStore, sqlite search, fence, createRotation / createHistory); §2.8 layers 1–3 and the interrupted post-publication rollback; §5.2 HT-INT in core | HT-PORT-*, HT-T9-*, HT-INT-* | 32 |
| [t9-kill.mjs](<t9-kill.mjs>) | T9 real kill | a child process SIGKILLed at a faults barrier (pointer before / after its rename, the fence's lock + lease, the kept old lease), then a fresh process recovers | HT-KILL-* | 4 |
| [t9-faults.mjs](<t9-faults.mjs>) | T9 faults | disk full (free-space report, ENOSPC on the backup) and a corrupt staged archive / journal on the T9 rig | HT-ENOSPC-*, HT-CORRUPT-* | 4 |
| [t9-review.mjs](<t9-review.mjs>) | T9 review regressions | one case group per finding of the independent review (P1-1 … P3-12) on the T9 rig: an uncertain pointer, journal or ownership preserves both copies and stops; each written failing first (pre-fix 655bfe06) | HT-REV-* | 33 |
| [t9-flush.mjs](<t9-flush.mjs>) | T9 flake (§2.9 "Flush before a persistence read") | the live trigger's settled attempt not yet written by DSH when the job reads the manager's log (DSH's batching deadline and the manager's sessions.flush held, except the reader's own flush): a generation starts and is cleaned; SessionStore.readCold of a live session with a buffered tail; a 30-run stress loop of the scenarios that flaked. Failing first on 8b5fd76f | HT-FLUSH-*, HT-STRESS-* | 7 |
| [t9-mailguard.mjs](<t9-mailguard.mjs>) (child: [t9-mailguard-world.mjs](<t9-mailguard-world.mjs>)) | T9 owner decision (§2.9, mail guard) | the five session-query tools called by the manager of a booted DSH with core (../support/core-world.mjs, scripted model, tools offered directly): denied by core's mail guard, with no sessionQuery method executed, exactly while the manager's log holds a mail notice; across rotations (notice archived / carried in the tail) | HT-MAILGUARD-* | 25 |
| [t10-fuzz.mjs](<t10-fuzz.mjs>) (rig: [b6-fixtures.mjs](<b6-fixtures.mjs>)) | v2 fuzz (§2.10 "Expected end states", "Always") | 240 fixed seeds (mulberry32, no deps), 8 side by side: per seed 1–3 faults out of a crash at a random faults-port call, a pointer write error (before the rename / renamed then errored / read-back), a journal write renamed then errored, a damaged or missing manifest, a lease refused once, a competing pointer (in the CAS window after the temp's close, or at a random step), an owner message to the source, successor or an archive at a random step, and a post-publication step failure (reopen / rebind / retire); restarts (fresh coordinator: recover, activation, resume) until settled, at most 3. Oracle per seed (message prints the seed and the fault list with what each did): one activatable manager (recover refuses only after a deliberate pointer tamper, with a documented stop code; the pointer's session exists, reads, is not retired and is the keeper), no lost owner message (union of stored sessions), the unrelated session byte-identical, the latest generation settled, a competing pointer never overwritten (I3), only transparent faults (crash, renamed-then-errored, read-back) end cleaned (I3, I4), no orphan session and no backup outside a paused or unfinished generation. Fakes extended to the contract: publish(next, check) passes the I3 check to writePointer (types.js ManagerPort), remove(id, guard, held) runs the guard under the delete's lease and skips an absent session; owner writes need the lease; the manager re-adopts the disk pointer when a quiesce ends (I4); a process death releases every lease. 63/240 seeds fail on 8ca8ea3e, 0/240 on 825ad90c | HT-V2-FUZZ-ST | 240 |
| [t11-fuzz.mjs](<t11-fuzz.mjs>) (rig: [t9-fixtures.mjs](<t9-fixtures.mjs>)) | v3 fuzz (§2.10 "Expected end states", I1–I7, settle table, flip) | 300 fixed seeds (mulberry32, no deps), 8 side by side, on the real T9 rig (DSH JSONL persistence, workspace, sqlite search, agent loop; core's manager session and historyPort; history's SessionStore, journal, durable, fence, createRotation). Per seed one of four T1 fixtures as the manager, two unrelated sessions (manager cwd, other cwd), half the seeds a second real boundary (owner turns, compactNow, a settled turn) after the first generation settles, and 1–3 faults (the first one reached by a fault-free run): a crash at a faults-port point (journal:<state>, stage:<archive/successor>, backup, seqmap, manifest, pointer, rebind; journal:rolled-back/paused; before/after), a pointer switch error (EIO: aside rename refused / renamed then EIO / link refused / parent-directory fsync after the link), a journal write error (refused / renamed then EIO) at one state, a competing chat.json at the switch (before the aside rename, or in the aside→link gap: EEXIST; naming the same manager or the switch's target), a lease refused once (source / successor), an owner message (DSH resume + followup, or the live manager's turn) to the source / successor / an archive at a faults-port point, reopen or rebind failing once, a late write to the done generation's source. fs faults by intercepting node:fs/promises routed per home. Each fault records whether it was effective (thrown into a real operation, or a message durably accepted); a seed with none fails. Restarts (fresh process: recover in start, activation, resume) until settled, at most 3 after the last eventful process; then a fresh process (trim disabled) and the independent oracle: chat.json names the seeded manager or a generation's source or successor (never a fresh manager), exactly one live session = the activated manager = the pointer's, it loads (readSession); every session of the pointer's manifest lineage (archives, previous, recursively) loads; every ledger message (fixture owner text blocks + each unique test message, ledgered only after its user/message line was read back from the session's JSONL) is found by sessionQuery.searchSessions (manager cwd) in the archive chain ({pointer} ∪ lineage ∪ every session any generation's journal names, rolled-back and paused ones included: spec decision 2026-12-06) and readSession shows it as a user/message text block; both unrelated folders byte-identical; at every faults-port call, after each process and at the end, every file ever seen under sessions/ and every history backup still exists (backups identical, logs appended only, session.lock present). Failure messages print seed, fixture, faults (what each did) and the violations. HT-V3-FUZZ-CTL (4 fixtures): a fault-free run is done with no violation. HT-V3-FUZZ-NEG: truncating the pointed-to log, removing a required archive, replacing an owner event's text while it stays in metadata (inbox record, title) are each reported by the search/read part of the oracle and by the full oracle. Stats (faults drawn / effective per kind) are printed after the suite | HT-V3-FUZZ-ST, -CTL, -NEG | 300 + 4 + 3 |
| [t10-guards.mjs](<t10-guards.mjs>) | v2 guards (§2.10, re-review of 8ca8ea3e) | failing-first reproductions of review-2 items 1, 2, 3, 5, 7, 9, 11 against §2.10's invariants I1–I7, its settle table and its expected end states, each with an exact end state (journal state and failure code, durable pointer, stored sessions and their content, backup, participants' references, owner messages stored somewhere); T9 rig, plus the B6 rig for the fence's folders | HT-V2-* | 15 + the replay matrix (one subtest per cut) |
| [b8-row.mjs](<b8-row.mjs>) | B8 row | `row.js` loaded by DSH's cordis in a wrapper mount: exports, Config identity, config → frozen `{enabled}` service, scope (DSH `leakedServices`, root realm), two mounts, dispose. Not testable at row level: "a non-manager agent is ignored" (no manager logic in the row; the coordinator filters) | HT-ROW-* | 15 |
| [q6-archive-title.mjs](<q6-archive-title.mjs>) | owner Q6 (history title) | `archive-events.js` historyTitle and HISTORY.title: 'Fishball：' + the start as ISO 8601 UTC to the second (archive: first turn, zero turns: createdAt), time-zone independent, one session/title right after turn 1 | HT-ATT-* | 28 |
| [q11-successor-state.mjs](<q11-successor-state.mjs>) (data: [b3-fixtures.mjs](<b3-fixtures.mjs>)) | owner Q11 (successor state and title) | `successor-events.js`: turn 1 re-seeds every goal/change and the last todo/write, working-directory/change and permission/preset before the cut; the tail carries later ones; the title historyTitle(createdAt); DSH oracles and dsh-goal's foldGoal parity; one B6-rig rotation (title = stored header createdAt) | HT-SST-* | 121 |
| [b5-manager.mjs](<b5-manager.mjs>) (HT-V2-MAILWAKE) | v2 re-review (item 5 tail) | an owner-resumed Stop; a successor carrying the Stop turn (the source's log copied under a new id) published and reopened through core's history port; mail-wake.rebind in the same process or after a restart: the Stop stays unlocked on the successor, no rebind-mail-stop-locked. The restart row fails first on 8ca8ea3e | HT-V2-MAILWAKE-DT-01 | 2 |
| [t10-card.mjs](<t10-card.mjs>) (amenity provider: b5-questions' projectQuestions) | v2 re-review (§2.10 I3, item 8) | the T9 rig with core's real question cards composed on the process as main/index.js does (first rebind participant); an amenity question projected from a faults point: in the fenced span (backup, seqmap, just before the pointer write) → the pointer does not switch while unsettled, the source stays the manager, nothing rebound; answered → the next boundary rotates to cleaned. After publication (pointer after, rebind before) → cleaned, the question listed for the successor, answered once, in its log. DT-01 fails first on 8ca8ea3e (DT-02 passes there: a guard) | HT-V2-CARD-DT-01, DT-02 | 5 |
| [t10-occ.mjs](<t10-occ.mjs>) | v2 re-review (§2.10 I6) | one tool-call id reused by a compacted root call (split turn / wholly compacted turn) and a retained turn's root call: archive (coverage → project) holds only the compacted send, the successor carries exactly the retained root's dispatches (by SeqMap source seq), no compacted send, storable, verifyContext ok. Failing first on 8ca8ea3e | HT-V2-OCC-* | 2 |
| [t11-keep.mjs](<t11-keep.mjs>) (rigs: [t9-fixtures.mjs](<t9-fixtures.mjs>), b4's spy fs port) | v3 keep (§2.10 I1–I8, review-3 blockers) | failing-first regressions, one group per review-3 blocker (PUB, MOVED, OWN, AGREE, DUR, OCC, PAGE, LATE); each case asserts an exact end state: journal state and failure code, the durable chat.json, every session still stored (nothing deleted) and byte-identical where required, participants' references, owner messages stored | HT-V3-* | 47 |
| [b8-patch.mjs](<b8-patch.mjs>) | B8 patch + exports | core's patch through `DshPatchHelper`: `session-query-sqlite` restates DSH's shipped keys with `openAt: first-search`; `preset-fishball` rows `tool-session-query` (disabled per started bundles) and `history-trim` (once, after `compaction`, config `{}`); `package.json` exports and peer | HT-PAT-* | 20 |

[b2-fixtures.mjs](<b2-fixtures.mjs>) (no cases) holds B2's shared turns, `REQ` and DSH verdict helper.

Both B1 modules build their logs with [b1-log.mjs](<b1-log.mjs>), a tiny builder (contiguous seq, increasing time,
DSH surface rules kept) whose every log is first accepted by DSH's own `Session.create`.

## How it is observed

- **Level:** unit, black box. The modules are imported with `fishball-test-helpers/bind` (`importBound`), so
  `@deepseek-ai/schemastery` is the current DSH's; only exports are read, never the implementation source.
- **Oracle:** the requirements as restated in `contracts.mjs` (`REQ`). The step, assistant-message and
  settled-attempt event names and the block names belong to `direct-reply.js`'s `DIRECT` (a later block), so
  HISTORY carries only `event.compactionEnd`; EP-10 checks that the moved names are absent.

## Case index (HT-CON)

| ids | technique | covers |
|---|---|---|
| EP-01…03 | EP | HISTORY deep-frozen data; the 15 states; the 4 onFailure values |
| ST-01 | ST | transition keys are the 12 success-path non-terminal states; one row per terminal (cleaned, rolled-back, paused) without an entry |
| ST-02 (12 rows) | ST | each state's next edge and non-empty action |
| DT-01 (12 rows) | DT | each state's failure edge: defer for archive-verified (the fence), roll-back for the other states before published, roll-back-unless-written for published…retired, forward for complete |
| ST-03…05 | ST | walk from pending visits the success order once and stops at cleaned; next/onFailure in their domains; distinct actions |
| EP-04, EP-05, ST-06 (15 rows) | EP/ST | recovery groups, partition of all 15 states, each state's recovery class |
| EP-06…11, BVA-01 | EP/BVA | row, pointer field names, files, logCode (distinct `history-*`, three required codes), event.compactionEnd (DIRECT's names absent, no HISTORY.block), successor (with the Q11 reseed kinds; no title: HISTORY.title is HT-ATT's), checkpointSource, firstGeneration 0, journalVersion 1 |
| EP-12, DT-02 (10 rows), BVA-02 | EP/DT/BVA | HISTORY_CONFIG; Config for absent / true / false / malformed (no, 0, null, 'false', 1, object) values; Config(undefined) |
| EP-13, EP-14 | EP | types.js has no runtime export; schema.js exports six callables |
| EP-15, BVA-03 | EP/BVA | PointerSchema: old `{sessionId}` pointer; generation 0 / -1 / 1.5; empty sessionId or manifest |
| BVA-04, EP-16, BVA-05, EP-17 | BVA/EP | SourceRefSchema, CoverageSchema, SeqMapSchema (naturals at 0 / -1 / 1.5), ManifestSchema (each required field missing) |
| EP-18, BVA-06, EP-19, DT-03, EP-20, DT-04 | EP/BVA/DT | JournalSchema: required fields, truncated journal, version 0/1/2/'1', naturals, all 15 states and unknown ones, archive flags (intent/staged/verified exactly true, digest non-empty), absent optionals stay absent, present optional objects missing a field, failure code ∈ logCode and failure.at a state |

## Case index (HT-DUR)

The fs port is a spy around `node:fs/promises` (exported with the order check for HT-JNL): it logs each call
(FileHandle methods as `handle.<name>`), injects errors and can flip the first byte of a read made after the
rename onto the copy target (the re-read).

| ids | technique | covers |
|---|---|---|
| EP-01…03, EP-09 | EP | DURABLE deep-frozen with the spec's fields; HistoryError (from `errors.js`) an Error subclass thrown by the module, and not exported by `durable.js`; createDurableFiles() frozen with eight operations |
| EP-04, ST-01 | EP/ST | writeJson: JSON+newline, 0o600, parents 0o700, no temp left; order temp open → fsync → close → rename → folder open + fsync |
| DT-01 (8 rows) | DT | {ENOSPC on write, ENOSPC on fsync, EIO on fsync, EACCES on rename} × {old file, no file}: ENOSPC is history-no-space with the cause, temp removed, file unchanged |
| BVA-01 (9 rows), EP-05 | BVA/EP | readJson: absent → undefined; length maxChars / maxChars+1 (too-large); maxChars characters of 2-byte text; no limit; empty, truncated, non-JSON (not-json); EISDIR rethrown unchanged |
| ST-02, BVA-02 (3 rows) | ST/BVA | syncDirectory opens and fsyncs; digestOf for empty, one-byte and multi-byte files equals node:crypto sha256 |
| EP-06, ST-03, DT-02 (4 rows) | EP/ST/DT | copyWithDigest: copy and digest, durable order; flipped byte in the target or the source re-read → history-corrupt and no target; ENOSPC → history-no-space; missing source → ENOENT, no target |
| EP-07, BVA-03 (4 rows) | EP/BVA | freeBytes = bavail × bsize; ensureSpace at 0, F-1, F (equal is enough), F+1 (history-no-space) |
| EP-08 (3 rows) | EP | remove of a folder, a file, an absent path; parent fsynced |

## Case index (HT-JNL)

| ids | technique | covers |
|---|---|---|
| ST-01 (19 rows) | ST | legalTransition for every state × every state (plus unknown from/to states), oracle restated from §2.3/§2.5: same state, next, failure edges by phase, the retry to planned from pending…archive-verified; nothing leaves cleaned, rolled-back, paused |
| BVA-01 (4 rows) | BVA | generationOf: absent → 0, 0, 1, 12 |
| EP-01 (4 rows), EP-02 (3 rows) | EP | createJournalStore TypeError for relative or missing paths; paths, manifestRef, backupPath for generations 0, 1, 12; frozen store |
| DT-01 (20 rows) | DT/BVA | readPointer: absent; old `{sessionId}` (no generation, generationOf 0); new; 4096 vs 4097 characters; not-json; no usable sessionId → shape (array, null, string, missing / empty / numeric sessionId, empty sessionId with generation -1); a usable sessionId with generation -1 / 1.5 / '1' or an empty manifest → pointer-fields (owner 2026-12-06). The manager-level fail-closed case is HT-PTR-DT-01 in tests/manager/manager-session.mjs |
| DT-02 (3 rows), DT-03 (6 rows), BVA-02 | DT/BVA | writePointer: JSON+newline, 0o600/0o700, older cores read `sessionId`, 4096-character file; invalid or over-long pointers → history-publish-failed, stored pointer kept; a 4096-character JSON is refused or still readable |
| EP-03, EP-04 (7 rows) | EP | readJournal: absent → undefined; empty, truncated, non-JSON, `{}`, version 2, unknown state, array → history-corrupt (fail closed) |
| EP-05, ST-02, EP-06 | EP/ST | writeJournal: first pending write with updatedAt = now(); a first write in any other state refused (reason transition); schema failure refused; nothing written |
| ST-01, ST-03 (§2.10) | ST | paused is also a failure edge of pending, planned, archived, fenced, backed-up and successor-staged (archive-verified still only defers) |
| ST-03 (15 rows), DT-04 (3 rows) | ST/DT | writeJournal over each stored state × each next state matches the oracle, file unchanged on refusal; changing sourceSessionId or trigger is refused |
| DT-05 (4 rows), ST-04 (4 rows) | DT/ST | pointer, journal, manifest and seqmap go once through files.writeJson at their path, and are durable through the fs port (fsync order) |
| BVA-03 (2 rows), EP-07, DT-06 (6 rows) | BVA/DT | generations (none; 10, 2, 1 ascending; abc, 1a, -1, 1.5 ignored); latestJournal (highest with a journal, corrupt throws); nextGeneration per folders × pointer |
| EP-08…11 | EP | manifest and seqmap round-trip, invalid write and corrupt read → history-corrupt; removeBackup keeps the journal, absent is fine |

## Case index (HT-AEV)

| ids | technique | covers |
|---|---|---|
| EP-01 | EP | HISTORY.title {prefix 'Fishball：', isoChars 19, utc 'Z'} (Q6; no HISTORY.archive.title); HISTORY.archive: model source, roles, message id separator |
| BVA-01, BVA-02 (8 rows each) | BVA/EP | 0, 1 and 64 turns; owner-only, reply-only, three replies, several blocks, mixed: the log equals the requirement-derived importer shape (head turn and system node 0, dense turns and steps, appends, `<id><sep><seq>` ids, the Q6 title of the first turn's time to the second) and DSH accepts it |
| EP-02 (7 rows) | EP | empty, whitespace, padded, CRLF, Markdown, multilingual, emoji text byte-equal as `{type, text}` only |
| EP-03 | EP | sources and reply kinds are not written |
| BVA-03 (6 rows) | BVA/DT | turn times equal, rising, falling, dip then rise, first at createdAt; zero turns at createdAt |
| EP-04 | EP | deterministic and pure (deep-frozen input) |
| BVA-04 (3 rows) | BVA | segment split before the first, middle and last turn: each archive valid alone, numbered from 1, replies in order |

## Case index (HT-STO)

Each case boots its own in-process host on a throwaway home (DSH's `dsh-session`, `dsh-storage`(-json, -domain),
`dsh-session-persistence-jsonl`, `dsh-workspace`, `dsh-session-query`).

| ids | technique | covers |
|---|---|---|
| EP-01 | EP | HISTORY storedHeader, digest, leaseAccess, removableLocation, store log codes |
| BVA-01, EP-02 (8 rows) | BVA/EP | eventsDigest: hex sha256 of `[]` and a log; equal for a copy and reversed key order, different for one character, space, time, event fewer / more, swap |
| ST-01 (3 rows) | ST/BVA | stage of 0, 1, 64 turns: stored V4 header, readCold equal, listed, attached |
| DT-01 (2 rows) | DT | caller version / isSeeded / delegationDepth overridden; agentPreset kept |
| DT-02 (5 rows) | DT | seq gap, seqs from 1, unknown type, turns from 2, head before turn 1 → history-invalid-log, nothing stored |
| ST-02 (3 rows) | ST | re-stage: same, after detach (re-attaches), overridden fixed fields → resolves, log unchanged |
| DT-03 (6 rows), DT-04 (2 rows) | DT | existing id with other events, createdAt, cwd, agentPreset, or an unreadable log → history-id-conflict, stored log unchanged |
| ST-03 | ST | lease free → held (second refused) → released → held; release twice |
| ST-04 | ST | retire twice: archived, detached; other session untouched |
| ST-05, BVA-02, ST-06 | ST/BVA | remove twice; never-staged id; under a held lease (refused, then removes after release) |
| DT-05 (4 rows) | DT | remove by stat().location: not jsonl, folder named otherwise, log in the parent folder → history-remove-refused; own folder → deleted |

## Case index (HT-COV)

| ids | technique | covers |
|---|---|---|
| DT-01 (15 rows) | DT | bracket kind (completed, aborted, failed, failed after its checkpoint, foreign end) × settled message / settled attempt / not settled |
| DT-02 (5 rows) | DT | a completed compaction followed by a failed, aborted or foreign bracket stays the boundary; a later start without end (before or after the settled attempt) gives undefined |
| DT-03 (3 rows) | DT | previous.lastCompactionId equal (undefined), older or absent |
| BVA-01 | BVA | no compaction; settledSeq = endSeq + 1; the first settled event (attempt before message); answers only before the compaction |
| BVA-02 (5 rows), BVA-03 (2 rows) | BVA | literal after.sources: merging adjacent and overlapping ranges, a one-seq gap, another session sorting first, dropped refs and their pairs; previous covering every original → undefined |
| EP-01 (4 rows) | EP | SourceRefs through origin.seqMap: carried refs, dedupe by original ref (not by physical seq), sorting |
| ST-01…03 | ST | first trim after two compactions covers the originals behind the earlier checkpoint; second trim covers only new originals; nothing new → undefined |
| ST-04 (2 rows) | ST | pruned tool/result: replacement live → original not covered (its call is); replacement shadowed → original covered, never the copy |
| ST-05 | ST | turn split: owner message and turn brackets covered, the live step not |
| ST-06 | ST | cutover record, markers of covered assistants, dispatches under covered calls are pairs; markers and dispatches of live ones are not |

## Case index (HT-PRJ)

| ids | technique | covers |
|---|---|---|
| EP-01 (9 rows) | EP | user-message sources: owner → user; another principal, retry (empty), checkpoint, connector event, notice, mail, reminder → nothing; a head-only turn → no ArchiveTurn |
| EP-02 (13 rows) | EP | native send, nested program send, direct reply, legacy call, legacy program start, retracted legacy call, legacy call without cutover, post-cutover call without metadata, failed native / program send, blank text, replacement copy of a send, ordinary tool result |
| DT-01 (10 rows) | DT/BVA | direct-reply conditions: marker present and of the same turn, cutover present / same session / version 1, turn vs lastLegacyTurn (=, +1), seq vs afterSeq (=, +1) |
| BVA-01…04 | BVA | byte-equal whitespace / Markdown / multilingual / emoji blocks; image-only (alone, with answer); text beside an image; reasoning and tool-call blocks dropped; identical turns and identical sends kept twice |
| ST-01…05 | ST | steering after assistant entries and two owner messages in a row; entries in seq order; turn brackets; each content event outside a turn opens its own ArchiveTurn; a split turn; SourceRefs through origin.seqMap |
| EP-05 (10 rows) | EP/BVA | question-card answers: multi-card and older one-card envelopes stripped (readable lines kept); bad JSON, non-envelope JSON and a prefix without the blank line kept verbatim; envelope-only block dropped (alone → no user); only the last envelope occurrence counts (valid / invalid); a non-owner message with an envelope contributes nothing |
| EP-03, EP-04 (8 rows) | EP | direct-reply.js exports; ownerMessage(message) for owner, empty owner and every non-owner source |

## Case index (HT-SUC)

Source logs are built with [b3-fixtures.mjs](<b3-fixtures.mjs>)'s `SourceLog` (b1-log.mjs plus prelude, request header
and context, developer additions, inbox splices, compactions between turns, metered prunes, image offload, titles,
delivery markers, restarts). Each scenario states its successor as rows (head, moved header/context copies, relocated
checkpoint, carried copies, cutover, markers); `expectedSuccessor` turns them into exact events and a SeqMap. EP-02
checks that oracle itself: the requirement-derived successor passes DSH and its carried set equals `tailOracle` (the
contract's cut rule). Scenarios: split turn; whole turns with queued input; two inbox targets; tool pairs and a pruned
result; offloaded images; developer tool additions; legacy turns before the cutover; log-only records; no compaction;
direct-reply eligibility; second rotation.

| ids | technique | covers |
|---|---|---|
| EP-01 | EP | exports |
| EP-02 (11 rows) | EP | fixture check: source valid for DSH; requirement-derived successor storable, same model context, accepted by installDirectReplies; rows = tailOracle |
| ST-01, ST-02 (10 rows each) | ST/EP | exact events (synthetic events at the cut event's time, copies at their own, turns from 2, headerSeq / sourceEventSeqs remapped, projected appends, pruned result at its original's position) and SeqMap (refs through origin, turns) |
| ST-03…05, EP-03 (11 rows each) | ST | stored-V4 check + Session.create (unseeded header); deriveMessages parity without node 0; installDirectReplies(existingOnly) accepts, adds no marker, one fresh cutover; inbox fold equal |
| DT-01 | DT | two inbox targets pending at the cut: one `{target, start: 0, inserted}` seed each, before the tail (their order is open) |
| DT-02 (6 rows) | DT | policies: 3 sandbox modes × 2 approval policies are events 0 and 1; DSH accepts each |
| EP-04 (3 rows) | EP | model with / without reasoningEffort → model/selection after the head turn; absent → none |
| DT-03 (8 rows) | DT | no cutover, version 2, another session, the new id, origin naming another session, image/offload without its projection → HistoryError history-invalid-log; two controls |
| EP-05 (2 rows) | EP | deep-frozen input unchanged, same output twice |
| ST-06 | ST | second rotation: carried-twice events keep the original SourceRef, new ones name the frozen log |
| BVA-01…03 | BVA | physicalSeqMap on rotations 1 and 2 (physical seqs, turns, input unchanged); successorSeqOf over it maps every carried seq, first and last included; empty SeqMap |
| UC-01…03 (4 rows each) | UC | T1 generator (unit profile; compaction every turn, never, every 5): storable, model context, one cutover after carried legacy turns, markers = carried unsplit source markers, head copies of the header and context in force at the cut, then the Q11 re-seed (the generator's permission/preset), the title of the cut event's time after turn 1 (no createdAt), SeqMap = the carried tail, monotone, same type and time |

Q11 layout (owner, 2026-12-06): every scenario's head is the policies, turn 1 (system head, header and context copies,
then the re-seeded state of `reseedSeqs`), the title `titleData(createdAt ?? the cut event's time)` =
`{title: 'Fishball：<ISO 8601 UTC to the second>', messageSeqs: [], source: {kind: 'user'}}`, then the model; source titles stay not carried.

## Case index (HT-ATT)

| ids | technique | covers |
|---|---|---|
| EP-01 | EP | `historyTitle` exported; HISTORY.title = {prefix 'Fishball：' (U+FF1A), isoChars 19, utc 'Z'} |
| BVA-01 (16 rows) | BVA | historyTitle at the epoch and 1 ms before, the owner's example, .000 / .001 / .999 of a second, the last ms of a minute, 23:59:59.999Z / 00:00:00.000Z of a day, a year, a leap day and a non-leap century's Feb 28, 9999-12-31: literal 'Fishball：YYYY-MM-DDTHH:MM:SSZ' (milliseconds dropped) |
| EP-02 (5 rows) | EP | process TZ UTC, Pacific/Auckland, Pacific/Kiritimati, Pacific/Pago_Pago, America/St_Johns (set and restored synchronously): every BVA instant gives its UTC stamp; archiveEvents gives the same log as under UTC (a re-plan keeps its digest) |
| DT-01 (6 rows) | DT | zero turns (createdAt), first turn 1 ms after createdAt, turns across midnight, falling turn times, across a year, a later segment: one session/title right after turn 1's turn/end with the first turn's time; DSH accepts the log |

## Case index (HT-SST)

Source logs are b3-fixtures.mjs's split turn (cut = turn 3's start) with state events placed by hooks: `before` (turn 2),
`edge` (between turns 2 and 3, i.e. the event at the cut), `atCut` (turn 3, the tail's first turn), `tail` (after turn 4).
Goal changes are written as dsh-goal's strict fold accepts them (GOAL_CHANGE_VERSION from the host). Rows: no state; goal
create/edit/pause; goal create then clear; goal complete then a second goal; three todo lists; three working directories;
three permission presets; all kinds interleaved; state before the cut and in the tail's first turn; state only in the tail;
the last before the cut vs more at the cut between turns (BVA, no exact layout: its place relative to the checkpoint is open);
goal rounds in the tail only; source titles before and after the cut.

| ids | technique | covers |
|---|---|---|
| EP-01 (13 rows) | EP | fixture check: DSH accepts the source, dsh-goal folds it, the requirement-derived successor is storable |
| DT-01 (13 rows) | DT/BVA | turn 1 holds, after the header and context copies, exactly `reseedSeqs(source, cut)` (type and data, log order) |
| DT-02 (13 rows) | DT | exactly one session/title, right after turn 1's turn/end, data titleData(options.createdAt) (literal 'Fishball：2026-12-06T03:52:07Z' for .999 ms); no title request carried |
| DT-03 (13 rows) | DT/BVA | the SeqMap lists exactly the carried tail (re-seeds are not listed); every state event after turn 1 is a listed copy equal to its source |
| ST-01 (12 rows) | ST | exact events = the contract layout (expectedSuccessor over headRows with the re-seed) |
| EP-02…05 (13 rows each) | EP | stored-V4 check and Session.create; deriveMessages parity; installDirectReplies(existingOnly) accepts and adds nothing; foldGoal, todos, working directory and preset equal the source's |
| BVA-01 (4 rows) | BVA | options.createdAt .000, .999 of a second, last ms of a day → literal titles; absent → the cut event's time |
| ST-02 | ST | one rotation over the B6 rig ([b6-fixtures.mjs](<b6-fixtures.mjs>), used read-only): the cleaned successor's and archive's only titles are historyTitle of their stored header.createdAt |

## Case index (HT-RBD)

Level: the registry is a unit (recording stand-in participants); each participant runs in an in-process world: the
reminders and the manager service over [../manager/inproc.mjs](<../manager/inproc.mjs>) (the service composed as
main/index.js composes it), the question cards over a real dsh-storage-domain table with stand-in live agents.
Observed: the participants, the factories' public API, the session log and the documented files (reminders.json
`{tasks}`, notify-keys.jsonl, last record per key wins). Idempotence = the same change twice: same result, the file's
bytes, mtime and inode unchanged.

| ids | technique | covers |
|---|---|---|
| EP-01…03 | EP | REBIND deep-frozen (ids, codes incl. question-waiting, error.unmapped) and the same object as constants.js HISTORY.rebind; RebindError; successorSeqOf unmapped (no entry of from, empty) |
| BVA-01 (12 rows) | BVA | successorSeqOf at the first / last carried seq, ±1, a gap, far above, below every seq (successor - 1, also -1), foreign entries, reversed order |
| EP-04…07, BVA-02 | EP/BVA | registry shape; register TypeErrors (id missing / empty / number, members not functions, duplicate); blockers(managerId) invalid; rebind change: createdAt 0 / -1 / 1.5 / MAX_SAFE_INTEGER / +1 / string, from === to, empty ids, seqMap shapes |
| DT-01 (7 rows), ST-01, ST-02 | DT/ST | merged distinct codes in first-seen order, failing participant → rebind-participant-failed and the rest still run; unregister idempotent and re-register; rebind sequential, stops at the first rejection |
| EP-10, EP-11, BVA-10 | EP/BVA | reminders: absent / not-due / not JSON / wrong shape store; maxBytes / maxBytes + 1 |
| ST-10, ST-11, DT-10 | ST/DT | reminders: pending not handed → []; handed and held at pre-step → in-flight, then admitted / dropped → []; rebind moves only from's tasks (records unchanged, schedule_list follows), no write when nothing changes, absent store, unavailable store rejects, pending occurrence kept, idempotent |
| EP-20, DT-20, ST-20…22, EP-21 | EP/DT/ST | questions: open / partly answered / outbox / settled / withdrawn / other session's cards; ask → outbox → admitted; settled card follows to change.to (useApproval, ask_user_withdraw), open card stays, other session's card stays, idempotent |
| DT-21 (10 rows), ST-23 | DT/ST | questions: an amenity's projected question (waiting rows) → rebind-question-waiting only while pending for the shown, owned manager; not for another session, no shown manager, an unowned manager, no / no-questions provider, withdrawn, queued (then card-outbox) or admitted; pending → queued → admitted, onAnswer once |
| EP-30, EP-31, ST-31…35, DT-31…33 | EP/DT/ST | manager service: participants order; ordinary pending → delivered, held → injected; mail unresolved bound to the manager / to none / to another session, admitted (terminal); notices.rebind moves only from's non-terminal mail notices, durable across a restart, idempotent; owner Stop locked → resumed; a mail hand-off in flight (its turn held at the model call) → rebind-mail-handoff, settled → []; mail-wake.rebind of an unlocked Stop (seq exact / floor), locked, other session's, none, idempotent, read after a restart |

The service world calls `service.markReady()` after `start()` (main/index.js does at DSH's app ready); without it
every mail hand-off is held. Not covered: an admitted mail notice awaiting its flush as a separate state (the
hand-off row holds the turn, then flushes).

## Case index (HT-ROW, HT-PAT)

| ids | technique | covers |
|---|---|---|
| HT-ROW-EP-01, EP-02 | EP | `name` non-empty, `apply`; `Config` is config.js's very object |
| HT-ROW-DT-01 (10 rows) | DT | row config absent / `{}` / true / false / malformed (`'no'`, `'false'`, 0, 1, null, object) → one frozen `{enabled}` owned by the mount |
| HT-ROW-EP-03 | EP | DSH `leakedServices` names nothing; the root realm's key is not the service's |
| HT-ROW-ST-01, ST-02 | ST | two mounts each own their own service; disposing one removes only its service |
| HT-PAT-EP-01, DT-01 (2 rows) | EP/DT | `session-query-sqlite` is one top-level override; its config and the composed one equal DSH's shipped config with `openAt: first-search` |
| HT-PAT-EP-02…06 | EP | tool and history rows once in the preset plugins, names, config `{}`, after `compaction`, kept rows, history row never disabled |
| HT-PAT-DT-02 (8 rows) | DT/BVA | tool row `disabled` per profileContext: none, no startedBundles, empty, others, experimental (alone, among others), near-miss names |
| HT-PAT-EP-07…09 | EP | `./history-trim` export and file, `./main` unchanged, peer `@deepseek-ai/dsh-session-format-v3-to-v4` `*` |

## Case index (HT-B6: HT-FEN, HT-ROT, HT-REC, HT-CRASH)

The B6 rig ([b6-fixtures.mjs](<b6-fixtures.mjs>)) is one temp profile home that survives "process restarts": the real
`journal.js` store, `durable.js` files, `rebind.js` registry and `fence.js` (default lock) over it; fakes for the ports
§2.7 defines: `FakeSessions` (SessionStore in memory with one real jsonl file per session, so the backup copies bytes;
stage validates with DSH's checks), `FakeManager` (the session port: quiesce / publish with re-read / reopen; resuming a
staged log appends `session/end-seed`), recording participants, B7's `FakeQuery`, a recording logger. The manager log is
the T1 generator's unit profile (seed 1: four completed compactions). Each process starts as the app does: `recover()`,
activation, `resume()`; `resume()` runs a job itself (the §2.3 boundary scan), so injections are made before it. Jobs are
counted through `enabled(live)`. Waits are harness timing only (journal state, then no fake call for 250 ms).

| ids | technique | covers |
|---|---|---|
| HT-FEN-EP-01 | EP | exports; HISTORY.logCode deferred / stepFailed, HISTORY.files.lock |
| HT-FEN-DT-01 (6 rows), DT-02 | DT | lock refused, one / two participants' blockers (codes joined with ','), lease held elsewhere / rejecting, head below minHead → history-deferred + reason; later checks not consulted; nothing held. A real lock file held by a live process → lock |
| HT-FEN-BVA-01 (3 rows) | BVA | minHead = H, H − 1, 0: fn gets the frozen log, lock and lease held during fn, released after; fn's value |
| HT-FEN-ST-01…03 | ST | fn rejects → the same error, released; three holds in a row; default withFileLock's `<lockFile>.lock` during fn only |
| HT-ROT-EP-01 | EP | rotation.js / index.js / recovery.js exports; coordinator methods |
| HT-ROT-ST-01 (10 rows), ST-02 | ST | observe: end + message / attempt → 1 job; two settles → 1; failed end, end alone, settle alone, other session's settle or end → 0; two boundaries → 2; three notices during a job → one rerun |
| HT-ROT-DT-01 (5 rows), DT-02 | EP/DT | enabled false (silent); undefined (logged once over three jobs); no coverage; latest paused (no job); closed; a started generation continues with enabled false |
| HT-ROT-ST-03…11 | ST | happy path: table order pending…cleaned; journal fields (trigger, frozenHead, plannedDigest = eventsDigest([boundary, turns]), flags, stagedHead / digest, backup); pointer; archive header and events; manifest and seqmap; successor header and verifyContext; one rebind change per participant (createdAt = stored header, physicalSeqMap) between reopened and rebound; publish / retire / remove(old) order; backup present backed-up…complete only; end state; same boundary again → no generation |
| HT-ROT-ST-12 (2 rows) | ST | the log grows before the fence: a later completed compaction → stale, archives removed, back to planned, new plan at H; later turns only → no re-plan, successor and manifest at H |
| HT-ROT-DT-03 (20 rows) | DT | failure per state: archive stage rejects (host error, id conflict); probe misses; search disabled (stops later rotations, logged once); defer by blockers / busy / lease (then the same generation finishes, archives reused); no space; successor stage rejects (backup removed; after a change inside the source's frozen prefix → paused with the stage failure, every copy kept, §2.10); publish rejects; reopen rejects / answers another session, a participant rejects, retire rejects, the complete write rejects → rolled back to the old pointer, rebound back, source restored; a participant rejects after a successor write → paused; the rollback fence is refused → the intent (reverse) stays in published, the next notice finishes the roll back once the fence is free (§2.10); remove(old) rejects → stays complete (retry cleans); the successor changed below stagedHead → paused (§2.10 guard refusal, source kept). Every row: only journal-named objects removed, unrelated session and source bytes kept, no participant touched before publication, the same boundary not retried after a failure |
| HT-REC-DT-01 (27 rows × 2 entry points) | DT | §2.7 table: none (pointer / no pointer), cleaned, rolled-back, paused → nothing; pending, archive-verified → nothing; planned, archived → unverified archives removed, journal planned; fenced, backed-up, successor-staged, published + source → rolled-back without failure (a frozen-prefix change of the source → paused, every copy kept; §2.10); successor-staged + successor → published, then forward; published…complete + successor → resume() finishes cleaned; other pointer, no pointer, complete + source → history-pointer-unknown, nothing changed; corrupt journal → history-corrupt |
| HT-CRASH-<point>-<before/after> (23 points × 2) | ST | every occurrence of journal:<state> (13 states), stage:<archive>, backup, stage:<successor>, seqmap, manifest, pointer, rebind, retire, remove:<source>, backup-removed: resume() rejects with the crash itself, no failure policy, the coordinator is closed; backup kept backed-up…retired, old log kept before complete, participants untouched before reopened, the pointer names a resumable session; a fresh process recovers per the table, then resume() and the next boundary leave one cleaned generation, its pointer, no orphan or duplicate archive / successor, no backup |

`session.js historyPort()` and `createHistory` wiring are covered by T9 below.

## Case index (T9: HT-PORT, HT-T9, HT-INT, HT-KILL, HT-ENOSPC, HT-CORRUPT, HT-REV, HT-FLUSH, HT-STRESS)

The T9 rig ([t9-fixtures.mjs](<t9-fixtures.mjs>)) is one temp home and in-process DSH processes over it: the current
DSH's session, agent loop, JSONL persistence, workspace, sqlite search (openAt first-search), token meter and basic
compaction (auto off); core's real manager session and `historyPort()`; history's real SessionStore, journal,
durable files, rebind registry, fence and `createRotation` (or `createHistory`). Stand-ins: the model
(inproc.mjs `fakeModel`), recording participants (b6-fixtures), `enabled`, the faults port. A rotation is
triggered by a seeded T1 manager log (§8.1, scanned at `resume()`) or by DSH's `compactNow` and a settled turn
seen through the manager's `session/event` hook. [t9-child.mjs](<t9-child.mjs>) runs the rig in a second process
(lease holder, or a rotation held at a barrier for SIGKILL).

| ids | technique | covers |
|---|---|---|
| HT-PORT-DT-01 (2 rows) | DT | quiesce refuses a busy (turn running) or not-owned (resumed by another owner) manager: history-deferred busy / not-owned, fn not run, nothing changed |
| HT-PORT-ST-01…03, DT-02 | ST/DT | idle owned quiesce: disposed, X1 absent, fn gets the pointer id, a waiting activate() gets the reopened manager, fn's value / error; publish adopts the pointer, reopen() returns the successor, the replaced id resolves to it; an invalid pointer → history-publish-failed, nothing written |
| HT-T9-L1-BVA-01 (4 rows), L1-DT-01 (4 rows) | BVA/DT | §2.8 layer 1: from journal:published to the complete write a resume of the old id is refused (SessionAlreadyOwnedError) and its lease held; released after an undo, a crash, close(), paused |
| HT-T9-L2-DT-01 (4 rows) | DT | layer 2: resolveAgent(replaced id) after a restart before resume() → the manager; unrelated id, generation 0, unreadable manifest → next |
| HT-T9-L3-DT-01 (2 rows) | DT | layer 3: an owner message stored in the old log after frozenHead → complete → paused (history-late-write), both logs kept, trim stopped; end-seed only → cleaned |
| HT-T9-RB-DT-01 (2 rows), ST-02, DT-02, DT-03 | DT/ST | an undo cut before / after its pointer write with its intent journaled → before: a bare recovery.js recover() refuses (history-rollback-interrupted, nothing changed); after (pointer already on the source): it finishes the roll back (rolled-back with the failure, successor, archives and backup gone; §2.10); either way the app's start ends (§2.8 replay rule): rolled-back, the source resumes, no "damaged"; by hand (folder moved) the source resumes; a failure inside the undo → paused; published + source still rolls back |
| HT-INT-01, 03, 04 (2 rows), 05, 07 (2 rows) | ST/DT | compaction → settled turn → rotation → restart on the successor; a blocker defers, the next boundary continues the generation; createHistory without the row starts nothing but recovers an interrupted generation; enabled false; a second process holding the old lease defers (lease); duplicate or failed compaction/end → no job |
| HT-KILL-ST-01 (4 rows) | ST | SIGKILL at pointer before / after, backup before (lock + lease held), rebind before (old lease kept): one live writable manager, pointer stored, sessions = cleaned archives + successor, no backup left, nothing stuck |
| HT-ENOSPC-DT-01 (2 rows) | DT | free space short, ENOSPC on the backup copy → rolled-back, history-no-space at fenced, source events unchanged, still the manager, nothing left |
| HT-CORRUPT-ST-01, EP-01 | ST/EP | a changed byte in the staged archive → paused (history-verify-failed at archived), the archive kept, the source the manager, neither resume() nor the next boundary starts a generation (§2.10); a truncated journal fails closed at start (history-corrupt) |

| ids | technique | covers (HT-REV, review findings) |
|---|---|---|
| HT-REV-01 (3 rows) | DT | P1-1: the rename succeeded, then the published journal write or the read-back fails → no rolled-back journal over a published pointer, source, successor and backup kept, the successor is the manager after a restart; the disk pointer replaced while the port's cache is not → not overwritten, nothing deleted |
| HT-REV-02 (2 rows) | DT | P1-2: complete + pointer on the source (rollback-interrupted), retired + another pointer (pointer-unknown): after the refusal, activation, resume() and a notice change nothing (pointer, journal bytes, source, successor, backup) |
| HT-REV-03 (2 rows) | ST | P1-3: the live successor intact but its stored seed damaged after reopen → not cleaned, source and backup kept; an archive removed during a fence deferral → no cleaned generation without its stored archives |
| HT-REV-04 (2 rows) | ST | P1-4: a second writer (DSH agents.resume + an owner turn, as a stale tab) appends a unique message to the old log during reopen, and to the successor just before the undo removes it: an accepted message keeps a durable copy |
| HT-REV-05 (8 rows) | ST | P1-5: a crash at each reverse write of the post-publication undo (inverse rebind before / after, previous pointer before / after its rename, successor removal before / after, rolled-back journal) → after a restart one resumable manager on a stored session and every participant's last change names it; corrupt old bytes → the good successor stays the manager |
| HT-REV-07 (2 rows) | DT | P1-7: the archive intent collides with an unrelated stored session → stage refuses and the rollback leaves it untouched; an archived journal (shape-valid) listing the source as its archive → recovery after a restart leaves the source unchanged |
| HT-REV-06 | ST | P1-6: process A (child) suspended right after staging its archive; process B starts on the same home (recover, activation, resume): B neither removes A's archive nor rewrites A's journal |
| HT-REV-08 (2 rows) | ST | P1-8: on b5-questions' card world, a projected provider question pending before / arriving after the pre-check while X1 is absent → blockers(recorded manager id) holds rebind-question-waiting (HT-RBD-DT-21's "no manager shown" row changed to the same) |
| HT-REV-09 (2 rows) | ST | P2-9: seqmap.json persistence fails / retirement fails → rolled back without its archives or backup; after a reboot and the next real boundary: one cleaned generation, sessions = cleaned archives + successor, no backup left |
| HT-REV-10 | EP | P2-10: a turn split after a program step whose nested dispatches are a delivered send and a private read (b3 SourceLog): the archive holds the send once; the successor carries no dispatch of the compacted root call, no copy of the send, no private payload |
| HT-REV-11 (2 rows) | ST | P2-11: through b4's spy fs port, a fresh generation's first journal and a fresh backup folder's copy: every folder the mkdir created has its parent opened and fsynced before the file's committing rename |
| HT-REV-12 (6 rows) | DT | P3-12: assistant/message, assistant/attempt (settle) and tool/result, user/message, turn/end, step/start (near misses) right after a completed compaction/end: the live trigger (observe → notice, b6 rig) and the restart scan (coverage) agree, and match §2.2. Passes on 655bfe06 too (a divergence guard for the shared predicate) |

| ids | technique | covers (HT-FLUSH, HT-STRESS: the T9 flake, §2.9) |
|---|---|---|
| HT-FLUSH-ST-01 (2 rows) | ST | the first rotation of a new manager, and the next rotation of a successor manager: DSH's live-write batching deadline (dsh-session-persistence-jsonl, a setTimeout from that package) is held and, from the trigger turn's model request until the coordinator's first read of the manager's log settles, every sessions.flush of the manager waits (core's direct-reply flush included) except the one the read itself calls → a generation starts (bounded harness wait) and reaches cleaned, its source the manager |
| HT-FLUSH-EP-01 (2 rows) | EP | SessionStore.readCold of a live (non-manager) session whose tail is still buffered → every event 0 … seq-1, and the stored log now equals it; of a stored session no longer live → its stored log |
| HT-STRESS-ST-01 (3 rows) | ST | HT-CORRUPT-ST-01's scenario (now: paused, archive kept, trim stopped; §2.10) and both HT-REV-09 rows (shared functions corruptArchiveRun / leakRun), 30 fresh homes each, run back to back without sleep or retry; every run is executed and the case fails with the count of failed runs |

HT-CORRUPT-ST-01 and HT-REV-09 wait for the next rotation with `T9Home.untilAfter(generation, states)`: right after the
triggering turn the latest journal can still be the earlier, terminal one, so a plain `until` could judge it.

Not covered in T9: HT-INT-02 (live arrivals during the fence) beyond HT-PORT-ST-01's waiting activation; HT-INT-06
(cross-cwd session_event_read); ENOSPC on the successor's seqmap/manifest (written through the port's own journal
store, out of the rig's reach).

## Case index (HT-MAILGUARD)

One scenario (fishball-test-helpers dsh-world `scenario`) boots DSH with core once and walks the manager through the
states below in order. A mail notice is admitted as core's mail wake admits one (an allowing wake policy, then
`fishballInstance.manager.notify` of a `fishball-mail-triage` notice); a rotation is DSH's `compactNow`, one settled
turn and the journal followed to `cleaned`. In each state the scripted model calls each tool once (current session,
seq 0, or a search in the manager's cwd) while the child records every `sessionQuery` method call. Oracle: denied ⇔
an error result carrying "Sensitive tools are disabled in this manager conversation because it contains untrusted
mail notices." and no `sessionQuery` call; otherwise no denial and at least one call. Each state's precondition (the
notice's text in a user/message of the manager's stored log; a new manager session after a rotation) is checked.

| ids | technique | covers (one row per state × the five tools) |
|---|---|---|
| HT-MAILGUARD-EP-01 (15 rows) | EP | the manager's log holds no notice → not denied; an ordinary (non-mail) notice only → not denied; a mail notice → denied |
| HT-MAILGUARD-ST-01 (10 rows) | ST | mail notice → rotation whose compaction archived it → the successor is not denied; → a second mail notice left as the last surface node (its wake call failed, `compactNow` keeps only the last node) → rotation carrying it in the tail → denied |

## Case index (HT-V2: §2.10 invariants and guards)

Rig: t9-fixtures.mjs (real in-process DSH) except HT-V2-DIR (b6-fixtures.mjs). The coordinator's newId tags the successor, so a fault point's
session id is named by its role (`stage:<archive>`, `remove:<source>`, …). A pointer or journal write is observed on every route it can take:
the session port's publish (portWrap), the coordinator's journal store (filesWrap over a spied createDurableFiles) and its durable files
(durablePort). A job, resume() or close() that does not settle within 20 s counts as hung (a failure, never a wait).

| ids | technique | covers |
|---|---|---|
| HT-V2-PUB (2 rows) | DT | I3: a competing chat.json written after the forward / reverse switch's temp is fsynced and closed, before its rename → not overwritten; source, successor, archives, competitor and backup kept; forward stops at successor-staged (or paused, history-pointer-unknown); reverse keeps the step failure and `journal.reverse`; a restart changes neither the pointer nor the journal bytes |
| HT-V2-PUB (2 rows) | ST | I3/I4: the pointer read-back fails (EIO) after the forward rename → in process cleaned on the successor, `recorded()` and the live manager equal the disk; the 'published' journal renamed then EIO → never rolled back, after a restart the same generation is cleaned |
| HT-V2-DEL (4 rows) | DT | I1/I2: the pointer moved to the deletion's target right after journal 'complete', right before remove:<source>, right after the reverse switch, right before remove:<successor> → paused (history-pointer-unknown), pointer as moved, every copy and the backup kept |
| HT-V2-AGREE (2 rows) | DT | I2: a complete journal whose manifest lists one more (missing) archive; a complete journal whose sourceSessionId names an unrelated 12+-event session → after a restart paused with a guard code, nothing deleted, the unrelated session byte-for-byte unchanged |
| HT-V2-OWN (3 rows) | DT | I1: an owner message flushed to a staged archive (verification then fails) → the archive and the message kept, paused; an archived journal with the archive's digest missing / mismatched (staged:true) plus an owner message in it → a restart keeps it (paused, or the journal refused as corrupt and unchanged) |
| HT-V2-REPLAY forward / reverse (one subtest per cut) | ST | I5 and §2.10 "Expected end states": the fault points of a clean run (forward) and of a run whose post-publication rebind fails (reverse, from the first point that differs) are recorded; a crash at each (before and after, every occurrence), then a restart that runs recover() and resume() until idle. Forward before the rename: fenced…published rolled back without failure, previous pointer, source byte-identical, nothing of the generation left; then a new generation cleans the same boundary. After it: the same generation cleans. Reverse before the intent journal write: forward to cleaned; from it on: rolled-back with history-step-failed, previous pointer, the source's frozen prefix, no successor, archive or backup, participants on the source, the boundary not retried. Every row: exactly the expected stored sessions, every owner message stored somewhere, the activatable manager |
| HT-V2-DIR (2 rows) | ST | I7: the fence on a home without history/ (createFence with a spied `durable`; a lock stand-in that creates <file>.lock) creates the folder through the port and fsyncs its parent before the lock file; a full rotation creates history/<g> and its backup folder with their parents fsynced before their first file |

## Case index (HT-V3: §2.10 v3, nothing is ever deleted)

Failing first on the branch base cebbcb73 (v2 src); "v2" says how each group fails there.

| ids | technique | covers |
|---|---|---|
| HT-V3-PUB-DT-01 (2 rows) | DT | I2 on the T9 rig: a competing chat.json (another stored session) lands at the moment of the forward switch / the flip back (inside the CAS check, after the temp is synced, before the aside rename; route-agnostic: session port publish or journal writePointer) → chat.json keeps its bytes, the generation is rolled-back (history-publish-failed) or stopped (successor-staged / published), never done; source frozen prefix, archives, successor, backup and the competitor kept; forward: no participant rebound; a restart changes neither pointer nor a stopped journal. v2: the competitor is overwritten |
| HT-V3-PUB-ST-02 | ST | I2/I5: start() read no chat.json, then another writer writes one → the first manager's record never overwrites it, the activation opens the session it names. v2: record() overwrites it |
| HT-V3-PUB-DT-03 (4 rows) | DT | durable.swap over a spy fs: competitor before the aside rename, competitor between aside rename and link (EEXIST; the expected pointer stays in chat.json.prev), chat.json already another pointer, expected none but a file exists → history-publish-failed (pointer-moved), chat.json holds the other pointer. v2: no swap (not expressible) |
| HT-V3-PUB-ST-04, DT-05 (4 rows) | ST/DT | swap order (temp fsync → check → aside rename → link, never a rename onto chat.json → folder fsync); a rejecting check renames nothing; first record links; journal.writePointer(p, undefined) over a file refuses; repairPointer links chat.json.prev back. v2: no swap / writePointer overwrites / no repairPointer |
| HT-V3-MOVED-DT-01 (4 rows) | DT | I5: chat.json moved back to the source by something else after done (then the next activation / the next job), after the forward rebind (then the next activation), right after journal 'published' (the job finishes) → the live manager, X1 and every participant's reference on the source, the generation rolled-back (done: history-pointer-moved; earlier: the finishing step's failure, else pointer-moved), chat.json bytes as moved, nothing deleted (source frozen prefix, archives, successor, backup), and a later completed boundary starts no generation in that process. v2: no done (cleaned; harness), the activation keeps the successor, the archive is deleted |
| HT-V3-OWN-ST-01 (2 rows) | ST | I3, review-3 item 2 on the T9 rig: on the live manager, a checkpoint (replace over the latest owner message after the last completed compaction/end, source compact-checkpoint) whose compaction/end carries data.error, appended after archive verification / before the plan → rolled-back {history-owner-gap at backed-up}, chat.json {sessionId: source}, the source holds the owner text and is the manager, nothing deleted, no participant moved, resume() starts no generation. v2: cleaned (switched without the owner message) |
| HT-V3-OWN-DT-02 (10 rows) | DT | verifyOwners over a b1 Log source (three owner messages, one principal message never accounted for) and a b1 Log successor + SeqMap: archived / earlier coverage / carried combinations → ok; a gap first or last, archived or carried text changed by one character, carried but not named by the SeqMap, archived under another SourceRef → {ok: false, code history-owner-gap, reason owners}. v2: no verifyOwners (not expressible) |
| HT-V3-AGREE-DT-01 (4 rows) | DT | I4 on the T9 rig, a restart after one outside edit: published (crash after journal published) with journal.sourceSessionId / manifest.previous = an unrelated stored session (two owner turns, 12+ events); done with manifest.previous changed and chat.json moved back to the source; done with journal.sourceSessionId changed and chat.json moved to that session → no participant is asked to rebind at all, the unrelated session's bytes and workspace membership (attached, archived) unchanged, journal and chat.json bytes unchanged, every session kept, a history-corrupt refusal / stop logged. v2: participants rebound from the unrelated id; no done (harness) |
| HT-V3-DUR-ST-01 | ST | I2/I7 on the T9 rig (every coordinator route and the port's publish over one spy fs): EIO on chat.json's folder fsync after the successor's chat.json was linked into place → rolled-back (history-publish-failed), chat.json holds the old pointer's bytes, the source is the live manager, nothing deleted, no participant moved. v2: read-back accepted, cleaned |
| HT-V3-DUR-ST-02 | ST | I7: the 'published' journal renames, then reports EIO → the coordinator stops: journal published on disk, chat.json the successor's, no participant moved, another resume() writes nothing; a restart finishes done with every participant on the successor, nothing deleted. v2: carried on to cleaned in process |
| HT-V3-DUR-DT-03 (2 rows), ST-04 | DT/ST | durable.swap: EIO on the folder fsync after the link → rejects with chat.json holding the expected pointer again; the restore failing too → history-pointer-unknown. makeDirectory(<root>/history/7) retried after a failed parent fsync fsyncs <root>/history and <root> again. v2: no swap; the retry skips the existing folders |
| HT-V3-OCC-DT-01 (4 rows) | DT | I8 over a b1 Log (two owner turns, each a native message_user call before the direct-reply cutover): reused id, first delivered + second UNKNOWN_TOOL → only send #1; distinct ids (control) → #1; reused id, first UNKNOWN_TOOL + second delivered → only #2; reused id, both delivered (control) → #1 and #2; exact legacy-sent entries with their own call's SourceRef. v2: both reused-id rows drop every send (the two controls pass) |
| HT-V3-PAGE-ST-01 (2 rows) | ST | I5 on the T9 rig: X1 names the source before the job; a participant's forward rebind / the successor's reopen rejects (host error, successor unwritten) → the flip ends the job rolled-back (history-step-failed), chat.json {sessionId: source}, X1 and the live manager name the source right after the job without another activateAttached, every participant on the source, nothing deleted. v2: X1 absent until the page's next activateAttached |
| HT-V3-LATE-DT-01 (4 rows) | DT | I6 on the T9 rig: after done, a second writer (DSH agents.resume of the old id, as a stale tab's POST) stores an owner message in the old session; successor unwritten / written (an owner turn on the successor first) × detected by the next job in the process / a restart → unwritten: rolled-back (history-late-write), chat.json {sessionId: source}, the source holds the late message and is the manager, every participant names it; written: paused (history-late-write), chat.json the successor's, the successor the manager with its message, the late message still in the source; nothing deleted (source, archives, successor, backup). v2: no done (cleaned deletes the source; harness) |

## Run

```bash
node scripts/test.mjs fishball-core --file=history
```
