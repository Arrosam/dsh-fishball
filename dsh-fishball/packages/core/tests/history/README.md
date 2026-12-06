# fishball-core tests: history trim

The history-trim feature (`src/history/`, design [ARCHITECTURE.md](<../../../../../docs/design/history-trim/ARCHITECTURE.md>) §2;
v3, §2.10 "Nothing is ever deleted", supersedes §2.3–§2.9 where they disagree and every case below follows it,
plan [README.md](<../../../../../docs/design/history-trim/README.md>)). Entry file: [history.test.mjs](<../history.test.mjs>),
registered once on the current DSH. Each block adds one module here and one register call in the entry.

## Areas

| module | block | what it covers | case ids | cases |
|---|---|---|---|---|
| [contracts.mjs](<contracts.mjs>) | contracts (logic-free) | `constants.js` HISTORY (v3 without a backup: 10 states, 7 transitions, recovery groups, log codes), `config.js` Config and HISTORY_CONFIG, `schema.js`'s six schemas (the journal's frozen bytes / sha256, a legacy backup still readable), `types.js` | HT-CON-* | 169 |
| [b4-durable.mjs](<b4-durable.mjs>) | B4 durable files | `durable.js`: DURABLE, HistoryError, createDurableFiles over a spy fs port (atomic fsynced JSON, reads, digests, makeDirectory up to the root, the pointer `swap`; no remove, no copy or free-space check since the backup was dropped) | HT-DUR-* | 36 |
| [b4-journal.mjs](<b4-journal.mjs>) | B4 journal, pointer | `journal.js`: legalTransition, generationOf, createJournalStore (pointer through swap with the expected pointer, repairPointer, journal, manifest, seqmap, generation folders; no backup path, no removeBackup) | HT-JNL-* | 118 |
| [b2-archive-events.mjs](<b2-archive-events.mjs>) | B2 | `archive-events.js` archiveEvents: the importer-shaped log, judged by DSH's `Session.create` and stored-V4 check; HISTORY.archive | HT-AEV-* | 35 |
| [b2-store.mjs](<b2-store.mjs>) | B2 | `session-store.js` eventsDigest, HistoryStoreError, SessionStore stage / readCold / lease / stat (no retire, restore or remove) over DSH's real persistence, query and workspace; HISTORY's store values | HT-STO-* | 34 |
| [b1-coverage.mjs](<b1-coverage.mjs>) | B1 | `coverage.js` coverage(events, previous, origin): completed boundary, settled attempt (Q4), covered originals through checkpoint ancestry, log-only pairs, `after` ranges, identity through the SeqMap | HT-COV-* | 45 |
| [b1-projection.mjs](<b1-projection.mjs>) | B1 | `projection.js` project(covered, origin): owner text, prose, direct replies, sent / legacy sends, verbatim blocks, turn splitting; `direct-reply.js` exports (smoke) | HT-PRJ-* | 66 |
| [b3-successor.mjs](<b3-successor.mjs>) (data and oracles: [b3-fixtures.mjs](<b3-fixtures.mjs>)) | B3 successor events | `successor-events.js` successorEvents (exact layout and SeqMap per scenario, judged by DSH's stored-V4 check, `Session.create`, `deriveMessages` parity and core's `installDirectReplies(existingOnly)`) and physicalSeqMap (with rebind.js successorSeqOf) | HT-SUC-* | 114 |
| [b5-registry.mjs](<b5-registry.mjs>), [b5-reminders.mjs](<b5-reminders.mjs>), [b5-questions.mjs](<b5-questions.mjs>), [b5-manager.mjs](<b5-manager.mjs>) (data: [b5-fixtures.mjs](<b5-fixtures.mjs>)) | B5 rebind participants and blockers | `rebind.js` REBIND, RebindError, successorSeqOf, createRebindRegistry; the participants of `reminders.js`, `asks/questions.js` and `service.js` (notices, mail-wake) | HT-RBD-* | 116 (55 + 17 + 26 + 18) |
| [b7-verify.mjs](<b7-verify.mjs>) (data and fakes: [b7-fixtures.mjs](<b7-fixtures.mjs>)) | B7 | `verify.js` verifyArchive over plain-object store/query fakes: tiling DT (gap, overlap, reversed, out of order, missing, empty ranges, zero turns), SourceRef dedupe DT, parity EP (one block, reorder, add/drop, not stored, unreadable, other cwd, digest), probe term EP (rarest, case-insensitive, tie → longest → first, digits, marks, CJK, Cyrillic), no-token segments (parity only, no search), session_search request shape and nextCursor paging BVA, search disabled, first-failure order DT/ST; three rows over the real SessionStore + jsonl persistence + sqlite search with T1 fixture turns; verifyContext DT (ids ignored, leading system excluded, content changes, projections, installDirectReplies dry run: cutover/marker/open-turn rejections, Session.create refusals → context) | HT-VER-* | 113 |
| [b6-fence.mjs](<b6-fence.mjs>) (rig and fakes: [b6-fixtures.mjs](<b6-fixtures.mjs>)) | B6 fence | `fence.js` createFence: refusals in order (lock, blockers, lease, head) → history-deferred with the documented reason, fn not run, nothing held; minHead BVA; held while fn runs, released on resolve and reject; dsh-atomic-write's default lock | HT-FEN-* | 14 |
| [b6-rotation.mjs](<b6-rotation.mjs>) | B6 coordinator | `rotation.js` createRotation over the B6 rig: observe trigger ST, notice collapse, job gating (enabled true / false / undefined, paused, no coverage, closed, started generation, search disabled), the full happy path to done (states, journal, pointer, archive, manifest, seqmap, successor, rebind change, write order, end state: source, archive and successor all kept, no backup written), stale plan under the fence, failure policy per state (rolled-back with nothing removed, defer, after publication the flip back unless the successor was written, else paused) | HT-ROT-* | 43 |
| [b6-recovery.mjs](<b6-recovery.mjs>) | B6 recovery and crash points | `recovery.js` recover and the coordinator's recover()/resume(): the §2.10 settle-table rows through both entry points (post-publication rows through the coordinator only); a crash before and after every occurrence of every §2.10 fault point, then recovery and a done generation, nothing deleted | HT-REC-*, HT-CRASH-* | 71 (43 + 28) |
| [t9-integration.mjs](<t9-integration.mjs>) (rig: [t9-fixtures.mjs](<t9-fixtures.mjs>), child: [t9-child.mjs](<t9-child.mjs>)) | T9 integration | `session.js historyPort()` and the coordinator over a real in-process DSH (real compactNow trigger, SessionStore, sqlite search, fence, createRotation / createHistory); §2.8 layers 1–2, §2.10 I6 (a late write after done) and I5 (the pointer moved back); §5.2 HT-INT in core | HT-PORT-*, HT-T9-*, HT-INT-* | 28 |
| [t9-kill.mjs](<t9-kill.mjs>) | T9 real kill | a child process SIGKILLed at a faults barrier (pointer before / after its switch, the fence's lock + lease, the kept old lease), then a fresh process recovers to a done generation; nothing deleted | HT-KILL-* | 4 |
| [t9-faults.mjs](<t9-faults.mjs>) | T9 faults | a corrupt staged archive / journal on the T9 rig; the failed generation's objects kept (HT-ENOSPC, disk full on the backup copy, dropped with the backup) | HT-CORRUPT-* | 2 |
| [t9-review.mjs](<t9-review.mjs>) | T9 review regressions | the findings of the independent review (P1-1 … P3-12) that still hold under v3, on the T9 rig: an uncertain pointer, journal or ownership preserves every copy and stops (P1-3 and the deletion-only rows dropped with deletion, the backup folder's durability row with the backup) | HT-REV-* | 25 |
| [t9-flush.mjs](<t9-flush.mjs>) | T9 flake (§2.9 "Flush before a persistence read") | the live trigger's settled attempt not yet written by DSH when the job reads the manager's log (DSH's batching deadline and the manager's sessions.flush held, except the reader's own flush): a generation starts and reaches done; SessionStore.readCold of a live session with a buffered tail; a 30-run stress loop of the scenarios that flaked | HT-FLUSH-*, HT-STRESS-* | 6 |
| [t9-mailguard.mjs](<t9-mailguard.mjs>) (child: [t9-mailguard-world.mjs](<t9-mailguard-world.mjs>)) | T9 owner decision (§2.9, mail guard) | the five session-query tools called by the manager of a booted DSH with core (../support/core-world.mjs, scripted model, tools offered directly): denied by core's mail guard, with no sessionQuery method executed, exactly while the manager's log holds a mail notice; across rotations (notice archived / carried in the tail) | HT-MAILGUARD-* | 25 |
| [t11-fuzz.mjs](<t11-fuzz.mjs>) (rig: [t9-fixtures.mjs](<t9-fixtures.mjs>)) | v3 fuzz (§2.10 "Expected end states", I1–I7, settle table, flip) | 300 fixed seeds (mulberry32, no deps), 8 side by side, on the real T9 rig (DSH JSONL persistence, workspace, sqlite search, agent loop; core's manager session and historyPort; history's SessionStore, journal, durable, fence, createRotation). Per seed one of four T1 fixtures as the manager, two unrelated sessions (manager cwd, other cwd), half the seeds a second real boundary (owner turns, compactNow, a settled turn) after the first generation settles, and 1–3 faults (the first one reached by a fault-free run): a crash at a faults-port point (journal:<state>, stage:<archive/successor>, backup, seqmap, manifest, pointer, rebind; journal:rolled-back/paused; before/after), a pointer switch error (EIO: aside rename refused / renamed then EIO / link refused / parent-directory fsync after the link), a journal write error (refused / renamed then EIO) at one state, a competing chat.json at the switch (before the aside rename, or in the aside→link gap: EEXIST; naming the same manager or the switch's target), a lease refused once (source / successor), an owner message (DSH resume + followup, or the live manager's turn) to the source / successor / an archive at a faults-port point, reopen or rebind failing once, a late write to the done generation's source. fs faults by intercepting node:fs/promises routed per home. Each fault records whether it was effective (thrown into a real operation, or a message durably accepted); a seed with none fails. Restarts (fresh process: recover in start, activation, resume) until settled, at most 3 after the last eventful process; then a fresh process (trim disabled) and the independent oracle: the latest generation is terminal after the last restart (or start-up refuses with a documented stop); chat.json names the seeded manager or a generation's source or successor (never a fresh manager), exactly one live session = the activated manager = the pointer's, it loads (readSession); every session of the pointer's manifest lineage (archives, previous, recursively) loads; every ledger message (fixture owner text blocks + each unique test message, ledgered only after its user/message line was read back from the session's JSONL) is found by sessionQuery.searchSessions (manager cwd) in the archive chain ({pointer} ∪ lineage ∪ every session any generation's journal names, rolled-back and paused ones included: spec decision 2026-12-06) and readSession shows it as a text block of a genuine owner message (user/message, source kind user, no principal); the main-line ledger (messages accepted while chat.json named their session, fixture included, every occurrence) is a subsequence of the owner messages of the pointer's chain read in generation order (lineage archives oldest first, then the pointed-to session): order and multiplicity (two equal messages, 'approve', must be two occurrences); both unrelated folders byte-identical; at every faults-port call, after each process and at the end, every file ever seen under sessions/ still exists (logs appended only, session.lock present). Failure messages print seed, fixture, faults (what each did) and the violations. HT-V3-FUZZ-CTL (4 fixtures): a fault-free run is done with no violation. HT-V3-FUZZ-NEG: truncating the pointed-to log, removing a required archive, replacing an owner event's text while it stays in metadata (inbox record, title), dropping one of two equal owner messages, swapping two owner messages are each reported by the search/read part of the oracle, and the kept-file check reports a byte violation of its own against a violation-free baseline. Stats (faults drawn / effective per kind) are printed after the suite | HT-V3-FUZZ-ST, -CTL, -NEG | 300 + 4 + 5 |
| [t10-guards.mjs](<t10-guards.mjs>) | v2 guards adapted to v3 (§2.10, re-review of 8ca8ea3e) | review-2 items 1, 2, 3, 5, 7, 9, 11 against §2.10's invariants, its settle table and its kept objects, each with an end state (journal state, durable pointer, stored sessions and their content, no backup written, participants' references, owner messages stored somewhere); T9 rig, plus the B6 rig for the fence's folders | HT-V2-* | 13 + the replay matrices (one subtest per cut) |
| [b8-row.mjs](<b8-row.mjs>) | B8 row | `row.js` loaded by DSH's cordis in a wrapper mount: exports, Config identity, config → frozen `{enabled}` service, scope (DSH `leakedServices`, root realm), two mounts, dispose. Not testable at row level: "a non-manager agent is ignored" (no manager logic in the row; the coordinator filters) | HT-ROW-* | 15 |
| [q6-archive-title.mjs](<q6-archive-title.mjs>) | owner Q6 (history title) | `archive-events.js` historyTitle and HISTORY.title: 'Fishball：' + the start as ISO 8601 UTC to the second (archive: first turn, zero turns: createdAt), time-zone independent, one session/title right after turn 1 | HT-ATT-* | 28 |
| [q11-successor-state.mjs](<q11-successor-state.mjs>) (data: [b3-fixtures.mjs](<b3-fixtures.mjs>)) | owner Q11 (successor state and title) | `successor-events.js`: turn 1 re-seeds every goal/change and the last todo/write, working-directory/change and permission/preset before the cut; the tail carries later ones; the title historyTitle(createdAt); DSH oracles and dsh-goal's foldGoal parity; one B6-rig rotation (title = stored header createdAt) | HT-SST-* | 121 |
| [b5-manager.mjs](<b5-manager.mjs>) (HT-V2-MAILWAKE) | v2 re-review (item 5 tail) | an owner-resumed Stop; a successor carrying the Stop turn (the source's log copied under a new id) published (with the recorded pointer expected) and reopened through core's history port; mail-wake.rebind in the same process or after a restart: the Stop stays unlocked on the successor, no rebind-mail-stop-locked | HT-V2-MAILWAKE-DT-01 | 2 |
| [t10-card.mjs](<t10-card.mjs>) (amenity provider: b5-questions' projectQuestions) | v2 re-review (§2.10 publish row, item 8) | the T9 rig with core's real question cards composed on the process as main/index.js does (first rebind participant); an amenity question projected from a faults point: in the fenced span (backup, seqmap, just before the pointer write) → the pointer does not switch while unsettled, the source stays the manager, nothing rebound; answered → the next boundary rotates to done. After publication (pointer after, rebind before) → done, the question listed for the successor, answered once, in its log | HT-V2-CARD-DT-01, DT-02 | 5 |
| [t10-occ.mjs](<t10-occ.mjs>) | v2 re-review (§2.10 I6) | one tool-call id reused by a compacted root call (split turn / wholly compacted turn) and a retained turn's root call: archive (coverage → project) holds only the compacted send, the successor carries exactly the retained root's dispatches (by SeqMap source seq), no compacted send, storable, verifyContext ok. Failing first on 8ca8ea3e | HT-V2-OCC-* | 2 |
| [t11-keep.mjs](<t11-keep.mjs>) (rigs: [t9-fixtures.mjs](<t9-fixtures.mjs>), b4's spy fs port) | v3 keep (§2.10 I1–I8, review-3 blockers) | failing-first regressions, one group per review-3 blocker (PUB, MOVED, OWN, AGREE, DUR, OCC, PAGE, LATE, R4-BACK, R4-FLIPPAUSE, R4-SAMETARGET, R4-TEMP, R4-REPAIR, R4-OLDPTR, R4-DEADLOCK, NB-NOCOPY, NB-RECORD, NB-LATE, NB-TAMPER, NB-API, R5-CAS, R5-FENCE, R5-STATE, R5-PARITY, R5-PARTIAL, R5-RESTART, R5-LATE-IO); each case asserts an exact end state: journal state and failure code, the durable chat.json, every session still stored (nothing deleted) and byte-identical where required, participants' references, owner messages stored | HT-V3-* | 111 |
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
| EP-01…03 | EP | HISTORY deep-frozen data; the 11 states (none of reopened, rebound, retired, complete, cleaned); the 3 onFailure values (no forward) |
| ST-01 | ST | transition keys are the 8 success-path non-terminal states (pending … published); one row per terminal (done, rolled-back, paused) without an entry |
| ST-02 (8 rows) | ST | each state's next edge and non-empty action |
| DT-01 (8 rows) | DT | each state's failure edge: defer for archive-verified (the fence), roll-back for the other states before published, roll-back-unless-written for published |
| ST-03…05 | ST | walk from pending visits the success order once and stops at done; next/onFailure in their domains; distinct actions |
| EP-04, EP-05, ST-06 (11 rows) | EP/ST | recovery groups reuseArchives, fenced, terminal; disjoint, holding every state but published; each state's group |
| EP-06…11, BVA-01 | EP/BVA | row, pointer field names, files, logCode (distinct `history-*`, five required codes incl. owner-gap and pointer-moved; no removeRefused, notOwned, rollbackInterrupted), event.compactionEnd (DIRECT's names absent, no HISTORY.block), successor (with the Q11 reseed kinds; no title: HISTORY.title is HT-ATT's), checkpointSource, firstGeneration 0, journalVersion 1 |
| EP-12, DT-02 (10 rows), BVA-02 | EP/DT/BVA | HISTORY_CONFIG; Config for absent / true / false / malformed (no, 0, null, 'false', 1, object) values; Config(undefined) |
| EP-13, EP-14 | EP | types.js has no runtime export; schema.js exports six callables |
| EP-15, BVA-03 | EP/BVA | PointerSchema: old `{sessionId}` pointer; generation 0 / -1 / 1.5; empty sessionId or manifest |
| BVA-04, EP-16, BVA-05, EP-17 | BVA/EP | SourceRefSchema, CoverageSchema, SeqMapSchema (naturals at 0 / -1 / 1.5), ManifestSchema (each required field missing) |
| EP-18, BVA-06, EP-19, DT-03, EP-20, DT-04 | EP/BVA/DT | JournalSchema: required fields, truncated journal, version 0/1/2/'1', naturals, all 11 states, the withdrawn ones and unknown ones, archive flags (intent/staged/verified exactly true, digest non-empty), absent optionals stay absent, present optional objects missing a field, failure code ∈ logCode and failure.at a state |

## Case index (HT-DUR)

The fs port is a spy around `node:fs/promises` (exported with the order check for HT-JNL): it logs each call
(FileHandle methods as `handle.<name>`), injects errors and can flip the first byte of a read made after the
rename onto the copy target (the re-read).

| ids | technique | covers |
|---|---|---|
| EP-01…03, EP-09 | EP | DURABLE deep-frozen with the spec's fields; HistoryError (from `errors.js`) an Error subclass thrown by the module, and not exported by `durable.js`; createDurableFiles() frozen with the ten operations, no remove |
| EP-04, ST-01 | EP/ST | writeJson: JSON+newline, 0o600, parents 0o700, no temp left; order temp open → fsync → close → rename → folder open + fsync |
| DT-01 (8 rows) | DT | {ENOSPC on write, ENOSPC on fsync, EIO on fsync, EACCES on rename} × {old file, no file}: ENOSPC is history-no-space with the cause, file unchanged (a temp that never reached its rename is not asserted) |
| BVA-01 (9 rows), EP-05 | BVA/EP | readJson: absent → undefined; length maxChars / maxChars+1 (too-large); maxChars characters of 2-byte text; no limit; empty, truncated, non-JSON (not-json); EISDIR rethrown unchanged |
| ST-02, BVA-02 (3 rows) | ST/BVA | syncDirectory opens and fsyncs; digestOf for empty, one-byte and multi-byte files equals node:crypto sha256 |
| ST-04 (2 rows) | ST | makeDirectory(dir, root): every directory from dir up to the root has its parent fsynced, on a fresh tree and again on every call over an existing one (I7) |
| DT-03 (6 rows) | DT/ST | swap (I2): no pointer + expected none → linked, no .prev, order; expected pointer → switched, .prev keeps it, order temp fsync → aside rename → link → folder fsync; another pointer, a competitor with expected none → history-publish-failed / pointer-moved, theirs kept; check() rejects → same error, unchanged; the link fails → expected pointer restored |

## Case index (HT-JNL)

| ids | technique | covers |
|---|---|---|
| ST-01 (18 rows) | ST | legalTransition for every state × every state (plus unknown and withdrawn from/to states), oracle restated from §2.10: same state, next, rolled-back / paused from pending … published, the retry to planned from pending…archive-verified; done → rolled-back / paused only; nothing leaves rolled-back, paused |
| BVA-01 (4 rows) | BVA | generationOf: absent → 0, 0, 1, 12 |
| EP-01 (4 rows), EP-02 (3 rows) | EP | createJournalStore TypeError for relative or missing paths; paths (folder, journal, manifest, seqMap) and manifestRef for generations 0, 1, 12; frozen store |
| DT-01 (20 rows) | DT/BVA | readPointer: absent; old `{sessionId}` (no generation, generationOf 0); new; 4096 vs 4097 characters; not-json; no usable sessionId → shape (array, null, string, missing / empty / numeric sessionId, empty sessionId with generation -1); a usable sessionId with generation -1 / 1.5 / '1' or an empty manifest → pointer-fields (owner 2026-12-06). The manager-level fail-closed case is HT-PTR-DT-01 in tests/manager/manager-session.mjs |
| DT-02 (3 rows), DT-03 (6 rows), BVA-02 | DT/BVA | writePointer(pointer, expected): JSON+newline, 0o600/0o700, older cores read `sessionId`, 4096-character file; invalid or over-long pointers → history-publish-failed, stored pointer kept; a 4096-character JSON is refused or still readable |
| EP-03, EP-04 (7 rows) | EP | readJournal: absent → undefined; empty, truncated, non-JSON, `{}`, version 2, unknown state, array → history-corrupt (fail closed) |
| EP-05, ST-02, EP-06 | EP/ST | writeJournal: first pending write with updatedAt = now(); a first write in any other state refused (reason transition); schema failure refused; nothing written |
| DT-07 (5 rows), DT-08 (4 rows) | DT | writePointer CAS: expected = stored, none over none → switched (.prev keeps the replaced); expected ≠ stored, none over a pointer → history-publish-failed / pointer-moved, stored kept; check rejects → unchanged. repairPointer over chat.json × chat.json.prev: only .prev → linked back; both, only chat.json, neither → unchanged; .prev kept |
| ST-03 (11 rows), DT-04 (3 rows) | ST/DT | writeJournal over each stored state × each next state matches the oracle, file unchanged on refusal; changing sourceSessionId or trigger is refused |
| DT-05 (4 rows), ST-04 (4 rows) | DT/ST | the pointer goes once through files.swap(pointerFile, pointer, expected), never writeJson, durable as temp fsync → aside → link → folder fsync; journal, manifest and seqmap go once through files.writeJson at their path, durable through the fs port (fsync order) |
| BVA-03 (2 rows), EP-07, DT-06 (6 rows) | BVA/DT | generations (none; 10, 2, 1 ascending; abc, 1a, -1, 1.5 ignored); latestJournal (highest with a journal, corrupt throws); nextGeneration per folders × pointer |
| EP-08…11 | EP | manifest and seqmap round-trip, invalid write and corrupt read → history-corrupt; the store has no removeBackup |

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
| EP-01, EP-03 | EP | HISTORY storedHeader, digest, leaseAccess, the two store log codes; SessionStore offers stage / readCold / lease / stat and no retire, restore or remove |
| BVA-01, EP-02 (8 rows) | BVA/EP | eventsDigest: hex sha256 of `[]` and a log; equal for a copy and reversed key order, different for one character, space, time, event fewer / more, swap |
| ST-01 (3 rows) | ST/BVA | stage of 0, 1, 64 turns: stored V4 header, readCold equal, listed, attached |
| DT-01 (2 rows) | DT | caller version / isSeeded / delegationDepth overridden; agentPreset kept |
| DT-02 (5 rows) | DT | seq gap, seqs from 1, unknown type, turns from 2, head before turn 1 → history-invalid-log, nothing stored |
| ST-02 (3 rows) | ST | re-stage: same, after detach (re-attaches), overridden fixed fields → resolves, log unchanged |
| DT-03 (6 rows), DT-04 (2 rows) | DT | existing id with other events, createdAt, cwd, agentPreset, or an unreadable log → history-id-conflict, stored log unchanged |
| ST-03 | ST | lease free → held (second refused) → released → held; release twice |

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
| ST-02 | ST | one rotation over the B6 rig ([b6-fixtures.mjs](<b6-fixtures.mjs>), used read-only): the done successor's and archive's only titles are historyTitle of their stored header.createdAt |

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
§2.7 / §2.10 define: `FakeSessions` (SessionStore in memory with one real jsonl file per session, so the fence can digest its
bytes; stage validates with DSH's checks; stage / readCold / lease / stat only), `FakeManager` (the session port: quiesce,
which re-adopts the disk pointer when it ends (I5), publish(next, expected, check) through the journal store's swap,
reopen; resuming a staged log appends `session/end-seed`), recording participants, B7's `FakeQuery`, a recording logger. The manager log is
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
| HT-ROT-DT-01 (5 rows), DT-02 | EP/DT | enabled false (silent); undefined (logged once over three jobs); no coverage; latest paused (no job); closed; a started generation continues to done with enabled false |
| HT-ROT-ST-03…11 | ST | happy path: table order pending…done; journal fields (trigger, frozenHead, plannedDigest = eventsDigest([boundary, turns]), flags, stagedHead / digest, frozen bytes / sha256 = the source file, no backup); pointer; archive header and events; manifest and seqmap; successor header and verifyContext; one rebind change per participant (createdAt = stored header, physicalSeqMap) between published and done; publish between successor-staged and published; no backup folder at any write and the source at every write; only stage / readCold / lease / stat on the store; end state: source byte-identical, archive, successor and the unrelated session all kept, no backup; same boundary again → no generation |
| HT-ROT-ST-12 (2 rows) | ST | the log grows before the fence: a later completed compaction → stale, back to planned, new plan at H, the stale plan's archive kept unreferenced; later turns only → no re-plan, successor and manifest at H |
| HT-ROT-DT-03 (15 rows) | DT | failure per state: archive stage rejects (host error, id conflict); probe misses; search disabled (stops later rotations, logged once); defer by blockers / busy / lease (then the same generation finishes to done, archives reused); no space; successor stage rejects; publish rejects → rolled-back with the failure, the pointer on the source, every staged object kept; after publication: reopen rejects / answers another session, a participant rejects → the flip back (rolled-back, the source the manager, participants rebound back); a participant rejects after a successor write → paused; the flip's fence refused → a deferral, the next notice finishes forward to done. Every row: nothing deleted, the source byte-identical, no store operation beyond stage / readCold / lease / stat, no participant touched before publication, the same boundary not retried after a failure |
| HT-REC-DT-01 (23 rows; 20 × 2 entry points, 3 through the coordinator only: done + successor, done / published + source) | DT | §2.10 settle table without a failure: none (pointer / no pointer), done + successor, done + another pointer, rolled-back, paused → nothing; pending, planned, archived, archive-verified + source → keep (nothing changes); fenced, successor-staged + source → rolled-back without failure, nothing deleted; successor-staged + successor → published, then forward to done; published + successor → forward to done; done / published + source → rolled-back history-pointer-moved, participants rebound back; running + another / no pointer, fenced + its successor → history-pointer-unknown, nothing changed; corrupt journal → history-corrupt |
| HT-CRASH-<point>-<before/after> (14 points × 2) | ST | every occurrence of journal:<state> (pending … done), stage:<archive>, stage:<successor>, seqmap, manifest, pointer, rebind: resume() rejects with the crash itself, no failure policy, the coordinator is closed; no backup ever written or journaled, the old log always kept, participants untouched before published, the pointer names a stored session; a fresh process recovers per the settle table, then resume() and the next boundary leave a done generation (the same one, or the next after a cut before the switch from fenced on), its pointer, every session of the crash still there, no backup, the source byte-identical, no session beyond the generations' |

`session.js historyPort()` and `createHistory` wiring are covered by T9 below.

## Case index (T9: HT-PORT, HT-T9, HT-INT, HT-KILL, HT-CORRUPT, HT-REV, HT-FLUSH, HT-STRESS)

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
| HT-PORT-ST-01…03, DT-02 | ST/DT | idle owned quiesce: disposed, X1 absent, fn gets the pointer id, a waiting activate() gets the reopened manager, fn's value / error; publish(next, recorded) adopts the pointer, reopen() returns the successor, the replaced id resolves to it; an invalid pointer → history-publish-failed, nothing written |
| HT-T9-L1-BVA-01 (4 rows), L1-DT-01 (4 rows) | BVA/DT | §2.8 layer 1: from journal:published to the done write (published after, rebind before / after, done before) a resume of the old id is refused (SessionAlreadyOwnedError) and its lease held; then done, the old log kept, its lease free; released after the flip back (the source resumes), a crash at rebind, close() right after the fenced journal write (the source resumes), paused |
| HT-T9-L2-DT-01 (4 rows) | DT | layer 2: resolveAgent(replaced id) after a restart before resume() → the manager; unrelated id, generation 0, unreadable manifest → next |
| HT-T9-L3-DT-01 (2 rows) | DT | §2.10 I6: an owner message stored in the old log after frozenHead of a done generation, the successor unwritten → flipped back: rolled-back history-late-write, the pointer on the source, the message in it, both logs kept; end-seed only → stays done |
| HT-T9-RB-DT-03 | DT | §2.10 I5: published with the pointer moved back to the source → at the next start rolled-back history-pointer-moved, the source resumes, successor and archives kept, no backup |
| HT-INT-01, 03, 04 (2 rows), 05, 07 (2 rows) | ST/DT | compaction → settled turn → rotation to done (the source stored, a workspace member, not archived; no backup) → restart on the successor; a blocker defers, the next boundary continues the generation; createHistory without the row starts nothing but recovers an interrupted generation; enabled false; a second process holding the old lease defers (lease); duplicate or failed compaction/end → no job |
| HT-KILL-ST-01 (4 rows) | ST | SIGKILL at pointer before / after, journal:fenced after (lock + lease held), rebind before (old lease kept): one live writable manager on a done generation, pointer stored, the stored sessions exactly every generation's stored source, archives and successor, no backup, nothing stuck |
| HT-CORRUPT-ST-01, EP-01 | ST/EP | a changed byte in the staged archive → rolled-back (history-verify-failed at archived), the archive kept, the source the manager, resume() does not retry the boundary, the next boundary rotates to done; a truncated journal fails closed at start (history-corrupt) |

| ids | technique | covers (HT-REV, review findings) |
|---|---|---|
| HT-REV-01 (3 rows) | DT | P1-1: the switch succeeded, then the published journal write or publish reports an error → no rolled-back journal over a published pointer, source, successor and backup kept, the successor is the manager after a restart; the disk pointer replaced while the port's cache is not → not overwritten, nothing deleted |
| HT-REV-02 | DT | P1-2: published + another pointer (pointer-unknown): after the refusal, activation, resume() and a notice change nothing (pointer, journal bytes, source, successor) |
| HT-REV-04 | ST | P1-4: a second writer (DSH agents.resume + an owner turn, as a stale tab) appends a unique message to the old log during reopen: an accepted message keeps a durable copy |
| HT-REV-05 (6 rows) | ST | P1-5: a crash at each durable write of the flip back (inverse rebind before / after, previous pointer before / after its switch, rolled-back journal) → after a restart one resumable manager on a stored session and every participant's last change names it; corrupt old bytes → the good successor stays the manager |
| HT-REV-07 (2 rows) | DT | P1-7: the archive intent collides with an unrelated stored session → stage refuses and the rollback leaves it untouched; an archived journal (shape-valid) listing the source as its archive → recovery after a restart leaves the source unchanged |
| HT-REV-06 | ST | P1-6: process A (child) suspended right after staging its archive; process B starts on the same home (recover, activation, resume): A's archive is still stored and B does not rewrite A's journal |
| HT-REV-08 (2 rows) | ST | P1-8: on b5-questions' card world, a projected provider question pending before / arriving after the pre-check while X1 is absent → blockers(recorded manager id) holds rebind-question-waiting (HT-RBD-DT-21's "no manager shown" row changed to the same) |
| HT-REV-09 | ST | P2-9: seqmap.json persistence fails → rolled back, its staged objects kept unreferenced; after a reboot and the next real boundary: a done generation, the stored sessions exactly every generation's, no backup |
| HT-REV-10 | EP | P2-10: a turn split after a program step whose nested dispatches are a delivered send and a private read (b3 SourceLog): the archive holds the send once; the successor carries no dispatch of the compacted root call, no copy of the send, no private payload |
| HT-REV-11 | ST | P2-11: through b4's spy fs port, a fresh generation's first journal: every folder the mkdir created has its parent opened and fsynced before the file's committing rename |
| HT-REV-12 (6 rows) | DT | P3-12: assistant/message, assistant/attempt (settle) and tool/result, user/message, turn/end, step/start (near misses) right after a completed compaction/end: the live trigger (observe → notice, b6 rig) and the restart scan (coverage) agree, and match §2.2. Passes on 655bfe06 too (a divergence guard for the shared predicate) |

| ids | technique | covers (HT-FLUSH, HT-STRESS: the T9 flake, §2.9) |
|---|---|---|
| HT-FLUSH-ST-01 (2 rows) | ST | the first rotation of a new manager, and the next rotation of a successor manager: DSH's live-write batching deadline (dsh-session-persistence-jsonl, a setTimeout from that package) is held and, from the trigger turn's model request until the coordinator's first read of the manager's log settles, every sessions.flush of the manager waits (core's direct-reply flush included) except the one the read itself calls → a generation starts (bounded harness wait) and reaches done, its source the manager |
| HT-FLUSH-EP-01 (2 rows) | EP | SessionStore.readCold of a live (non-manager) session whose tail is still buffered → every event 0 … seq-1, and the stored log now equals it; of a stored session no longer live → its stored log |
| HT-STRESS-ST-01 (2 rows) | ST | HT-CORRUPT-ST-01's scenario (rolled-back, archive kept, the next boundary done) and the HT-REV-09 row (shared functions corruptArchiveRun / leakRun), 30 fresh homes each, run back to back without sleep or retry; every run is executed and the case fails with the count of failed runs |

HT-CORRUPT-ST-01 and HT-REV-09 wait for the next rotation with `T9Home.untilAfter(generation, states)`: right after the
triggering turn the latest journal can still be the earlier, terminal one, so a plain `until` could judge it.

Not covered in T9: HT-INT-02 (live arrivals during the fence) beyond HT-PORT-ST-01's waiting activation; HT-INT-06
(cross-cwd session_event_read); ENOSPC on the successor's seqmap/manifest (written through the port's own journal
store, out of the rig's reach).

## Case index (HT-MAILGUARD)

One scenario (fishball-test-helpers dsh-world `scenario`) boots DSH with core once and walks the manager through the
states below in order. A mail notice is admitted as core's mail wake admits one (an allowing wake policy, then
`fishballInstance.manager.notify` of a `fishball-mail-triage` notice); a rotation is DSH's `compactNow`, one settled
turn and the journal followed to `done`. In each state the scripted model calls each tool once (current session,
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
session id is named by its role (`stage:<archive>`, `stage:<successor>`). A pointer or journal write is observed on every route it can take:
the session port's publish (portWrap), the coordinator's journal store (filesWrap over a spied createDurableFiles) and its durable files
(durablePort). A job, resume() or close() that does not settle within 20 s counts as hung (a failure, never a wait).

| ids | technique | covers |
|---|---|---|
| HT-V2-PUB (2 rows) | DT | I2: a competing chat.json written after the forward / flip switch's temp is fsynced and closed, before its aside rename → not overwritten; source, successor, archives and competitor kept, no backup; the generation stops where it was (successor-staged / published; §2.10 settle "running, neither": history-pointer-unknown); a restart changes neither the pointer nor the journal bytes |
| HT-V2-PUB (2 rows) | ST | publish reports an error after a successful forward switch → journaled published (the disk decides), then either done on the successor in process, or flipped back to the source (settle table) with the source resumed after a restart; nothing deleted, `recorded()` equals the disk; the 'published' journal renamed then EIO (I7: a stop) → never rolled back, after a restart the same generation is done |
| HT-V2-AGREE (2 rows) | DT | I4: a published journal whose manifest lists one more (missing) archive; a published journal whose sourceSessionId names an unrelated 12+-event session → after a restart the generation does not reach done, nothing deleted, the unrelated session byte-for-byte unchanged |
| HT-V2-OWN (3 rows) | DT | I1: an owner message flushed to a staged archive (verification then fails) → rolled-back history-verify-failed, the archive and the message kept, the pointer on the source; an archived journal with the archive's digest missing / mismatched (staged:true) plus an owner message in it → a restart keeps it and the generation never reaches done (a refused corrupt journal unchanged) |
| HT-V2-REPLAY forward / flip (one subtest per cut) | ST | §2.10 settle and "The flip": the fault points of a clean run (forward) and of a run whose post-publication rebind fails (flip, from the first point that differs) are recorded; a crash at each (before and after, every occurrence), then a restart that runs recover() and resume() until idle. Forward before the switch: fenced…successor-staged rolled back without failure, previous pointer, source byte-identical, every session of the crash kept; then a new generation rotates the same boundary to done. After it: the same generation is done. Flip before its switch: forward to done; from it on: rolled-back (history-step-failed or history-pointer-moved), previous pointer, the source's frozen prefix and the generation's objects kept, no backup, participants on the source, the boundary not retried. Every row: the stored sessions exactly every generation's, every owner message stored somewhere, the activatable manager |
| HT-V2-DIR (2 rows) | ST | I7: the fence on a home without history/ (createFence with a spied `durable`; a lock stand-in that creates <file>.lock) creates the folder through the port and fsyncs its parent before the lock file; a full rotation (to done) creates history/<g> with its parent fsynced before its first file (no backup folder any more) |

## Case index (HT-V3: §2.10 v3, nothing is ever deleted)

Failing first on the branch base cebbcb73 (v2 src); "v2" says how each group fails there.

| ids | technique | covers |
|---|---|---|
| HT-V3-PUB-DT-01 (2 rows) | DT | I2 on the T9 rig: a competing chat.json (another stored session) lands at the moment of the forward switch / the flip back (inside the CAS check, after the temp is synced, before the aside rename; route-agnostic: session port publish or journal writePointer) → chat.json keeps its bytes, the generation is rolled-back (history-publish-failed) or stopped (successor-staged / published), never done; source frozen prefix, archives, successor, backup and the competitor kept; forward: no participant rebound; a restart changes neither pointer nor a stopped journal. v2: the competitor is overwritten |
| HT-V3-PUB-ST-02 | ST | I2/I5: start() read no chat.json, then another writer writes one → the first manager's record never overwrites it, the activation opens the session it names. v2: record() overwrites it |
| HT-V3-PUB-DT-03 (4 rows) | DT | durable.swap over a spy fs: competitor before the aside rename, competitor between aside rename and link (EEXIST; the expected pointer stays in chat.json.prev), chat.json already another pointer, expected none but a file exists → history-publish-failed (pointer-moved), chat.json holds the other pointer. v2: no swap (not expressible) |
| HT-V3-PUB-ST-04, DT-05 (4 rows) | ST/DT | swap order (temp fsync → check → aside rename → link, never a rename onto chat.json → folder fsync); a rejecting check renames nothing; first record links; journal.writePointer(p, undefined) over a file refuses; repairPointer links chat.json.prev back. v2: no swap / writePointer overwrites / no repairPointer |
| HT-V3-MOVED-DT-01 (4 rows) | DT | I5: chat.json moved back to the source by something else after done (then the next activation / the next job), after the forward rebind (then the next activation), right after journal 'published' (the job finishes) → the live manager, X1 and every participant's reference on the source, the generation rolled-back (done: history-pointer-moved; earlier: the finishing step's failure, else pointer-moved), chat.json bytes as moved, nothing deleted (source frozen prefix, archives, successor, backup), and a later completed boundary starts no generation in that process. v2: no done (cleaned; harness), the activation keeps the successor, the archive is deleted |
| HT-V3-OWN-ST-01 (2 rows) | ST | I3, review-3 item 2 on the T9 rig: on the live manager, a checkpoint (replace over the latest owner message after the last completed compaction/end, source compact-checkpoint) whose compaction/end carries data.error, appended after archive verification / before the plan → rolled-back {history-owner-gap at fenced (the successor step; at backed-up before the backup was dropped)}, chat.json {sessionId: source}, the source holds the owner text and is the manager, nothing deleted, no participant moved, resume() starts no generation. v2: cleaned (switched without the owner message) |
| HT-V3-OWN-DT-02 (10 rows) | DT | verifyOwners over a b1 Log source (three owner messages, one principal message never accounted for) and a b1 Log successor + SeqMap: archived / earlier coverage / carried combinations → ok; a gap first or last, archived or carried text changed by one character, carried but not named by the SeqMap, archived under another SourceRef → {ok: false, code history-owner-gap, reason owners}. v2: no verifyOwners (not expressible) |
| HT-V3-AGREE-DT-01 (4 rows) | DT | I4 on the T9 rig, a restart after one outside edit: published (crash after journal published) with journal.sourceSessionId / manifest.previous = an unrelated stored session (two owner turns, 12+ events); done with manifest.previous changed and chat.json moved back to the source; done with journal.sourceSessionId changed and chat.json moved to that session → no participant is asked to rebind at all, the unrelated session's bytes and workspace membership (attached, archived) unchanged, journal and chat.json bytes unchanged, every session kept, a history-corrupt refusal / stop logged. v2: participants rebound from the unrelated id; no done (harness) |
| HT-V3-DUR-ST-01 | ST | I2/I7 on the T9 rig (every coordinator route and the port's publish over one spy fs): EIO on chat.json's folder fsync after the successor's chat.json was linked into place → rolled-back (history-publish-failed), chat.json holds the old pointer's bytes, the source is the live manager, nothing deleted, no participant moved. v2: read-back accepted, cleaned |
| HT-V3-DUR-ST-02 | ST | I7: the 'published' journal renames, then reports EIO → the coordinator stops: journal published on disk, chat.json the successor's, no participant moved, another resume() writes nothing; a restart finishes done with every participant on the successor, nothing deleted. v2: carried on to cleaned in process |
| HT-V3-DUR-DT-03 (2 rows), ST-04 | DT/ST | durable.swap: EIO on the folder fsync after the link → rejects with chat.json holding the expected pointer again; the restore failing too → history-pointer-unknown. makeDirectory(<root>/history/7) retried after a failed parent fsync fsyncs <root>/history and <root> again. v2: no swap; the retry skips the existing folders |
| HT-V3-OCC-DT-01 (4 rows) | DT | I8 over a b1 Log (two owner turns, each a native message_user call before the direct-reply cutover): reused id, first delivered + second UNKNOWN_TOOL → only send #1; distinct ids (control) → #1; reused id, first UNKNOWN_TOOL + second delivered → only #2; reused id, both delivered (control) → #1 and #2; exact legacy-sent entries with their own call's SourceRef. v2: both reused-id rows drop every send (the two controls pass) |
| HT-V3-PAGE-ST-01 (2 rows) | ST | I5 on the T9 rig: X1 names the source before the job; a participant's forward rebind / the successor's reopen rejects (host error, successor unwritten) → the flip ends the job rolled-back (history-step-failed), chat.json {sessionId: source}, X1 and the live manager name the source right after the job without another activateAttached, every participant on the source, nothing deleted. v2: X1 absent until the page's next activateAttached |
| HT-V3-LATE-DT-01 (4 rows) | DT | I6 on the T9 rig: after done, a second writer (DSH agents.resume of the old id, as a stale tab's POST) stores an owner message in the old session; successor unwritten / written (an owner turn on the successor first) × detected by the next job in the process / a restart → unwritten: rolled-back (history-late-write), chat.json {sessionId: source}, the source holds the late message and is the manager, every participant names it; written: paused (history-late-write), chat.json the successor's, the successor the manager with its message, the late message still in the source; nothing deleted (source, archives, successor; no backup). v2: no done (cleaned deletes the source; harness) |
| HT-V3-R4-BACK-ST-01 | ST | R4 (a3ff148b review), I5 on the T9 rig: after done, chat.json moved back to the source while the successor manager runs a turn (its model request held): a job then must not stop the coordinator (the quiesce defers); after the turn ends the next job → rolled-back (history-pointer-moved), chat.json bytes as moved, every participant on the source, the source the manager, nothing deleted. a3ff148b: "job failed (history-deferred)" + stopped, the generation stays done with references on the successor |
| HT-V3-R4-FLIPPAUSE-ST-01 | ST | R4, I2 on the T9 rig: a participant's forward rebind fails (successor unwritten), then the flip's switch fails after its aside rename (EIO on linking the previous pointer's temp into chat.json; fs/promises patched process-wide for the case, so core's session.js is reached) → paused, chat.json the successor's pointer, every participant's last accepted reference the successor (none moved back), the successor the manager, nothing deleted. a3ff148b: paused with chat.json on the successor but both participants rebound to the source |
| HT-V3-R4-SAMETARGET-ST-01 | ST | R4 (fuzz seed 7 class), I2 on the T9 rig: a participant's forward rebind fails (successor unwritten); right before the flip's aside rename (fs/promises rename patched for the case) something else writes chat.json byte-equal to the flip's target {sessionId: source} → counts as the switch done: rolled-back (history-step-failed, or history-pointer-moved), chat.json {sessionId: source}, every participant and the manager (live, X1) on the source; a restart activates the source without a recovery refusal and leaves the generation rolled-back; nothing deleted. a3ff148b: stops at published (pointer-moved crash) |
| HT-V3-R4-TEMP-ST-01, DT-02 | ST/DT | R4, I2: the forward switch's temp removal fails with EPERM after the successful link (T9 rig, fs/promises rm patched for the case; the temp still the same inode as chat.json) → done, chat.json the successor's pointer, the next activation and X1 the successor without a restart, every participant on it; durable.swap over a spy fs with the same fault resolves and chat.json holds the new pointer. a3ff148b: swap rejects with the EPERM, session.js does not follow the switched pointer, the generation ends rolled-back (history-step-failed at published) |
| HT-V3-R4-REPAIR-DT-01 (3 rows) | DT | R4, I2 repairPointer on the T9 rig: chat.json absent beside chat.json.prev at start-up — after a rolled-back generation (a completed flip) or a paused one (a flip whose link failed), chat.json removed by hand → not resurrected: no chat.json after recovery and a job, chat.json.prev kept, the next activation creates a new manager (legacy path), nothing deleted; after a done generation, chat.json moved aside (a crash between aside and link) → repaired from chat.json.prev and its session is the manager (control; a running generation's repair is HT-V3-R5-RESTART-ST-01). a3ff148b: both terminal rows resurrect the rolled-back / paused successor's pointer; the control passes |
| HT-V3-R4-OLDPTR-ST-01 | ST | R4, I2 on the T9 rig: after a done rotation chat.json is rewritten as plain {sessionId: successor} (an older core); after a restart the next completed boundary (compactNow + a settled turn) → a new generation ends done with chat.json its full pointer, the earlier generation still done, every participant on the new successor, every session and both backups kept. a3ff148b: rolled-back (history-publish-failed at successor-staged: the CAS expected the full previous pointer) |
| HT-V3-R4-DEADLOCK-ST-01, ST-02 | ST | R4 on the T9 rig with core's real participants (first participant: manager/reminders.js createReminders / t10-card's question cards, composed as main/index.js does): (01) a participant's forward rebind fails (successor unwritten); at the flip's rebind back a one-shot reminder (store written for the successor, where the forward rebind moved it) is due and its delivery holds the reminders' lock while resolving the manager → the job does not hang, ends rolled-back with chat.json {sessionId: source}, and the reminder fires exactly once, on the source (not on the successor); (02) inside the quiesce's stand-down (the manager's runMaintenance, X1 still naming it) an amenity question is projected and answered, the card task waiting on the quiesce with the cards' queue held while the switch re-checks blockers → the job does not hang, the rotation defers (chat.json the source's, no participant moved), the answer is accepted and reaches the amenity once, a later job ends done. a3ff148b: both jobs hang (30 s bound) |
| HT-V3-NB-NOCOPY-ST-01 | ST | owner decision after review 4 (no backup copy) on the T9 rig: a full rotation ends done with no folder or file named backup under <home>/fishball/history, no file there byte-equal (sha256) to the source log file at the fence, no backup field in the journal, never the backed-up state (faults-port journal points) and no backup fault point; every session kept. 489ce2dd: the journal carries backup {path, bytes, sha256} and history/1/backup/ holds the copy |
| HT-V3-NB-RECORD-ST-01 | ST | the fence journals the source's stored log file: journal.frozen = {head (the fenced head), digest, bytes = the file's length, sha256 = its hex digest} as read right after the fenced journal write; after done the untouched file still has exactly those bytes and digest. 489ce2dd: frozen has no bytes / sha256 |
| HT-V3-NB-LATE-DT-01 (2 rows) | DT | I6 without a backup: after done a second writer stores an owner message in the old session (successor unwritten) → rolled-back (history-late-write), chat.json {sessionId: source}, the source the manager with the late message; row 1 a new journal (no backup field, frozen.bytes a number; detected by the next job), row 2 a legacy done journal rewritten as an older core left it (frozen without bytes/sha256, backup {path, bytes, sha256} with its kept file; detected after a restart) — the kept backup file stays present and byte-identical. 489ce2dd: row 1 fails (the new journal carries a backup); row 2 passes (legacy control) |
| HT-V3-NB-TAMPER-ST-01 | ST | I4 by the file prefix: after done one header byte of the source's stored log (inside frozen.bytes; the events and their digest unchanged, checked by a cold read) is changed, then chat.json is moved back to the source and a job runs → halt with history-corrupt before any participant moves: no rebind asked, the done journal byte-identical, chat.json as moved, every session kept. 489ce2dd: the participants are rebound back (the events digest does not see the change) |
| HT-V3-NB-API-EP-01, ST-02, EP-03, EP-04, BVA-05 (5 rows), DT-06 (10 rows) | EP/ST/BVA/DT | the contract without a backup: HISTORY.state = the 10 states (no backed-up); transitions one row per pending … published, fenced → stageSuccessor → successor-staged, no backUp action, next walks to done; no backup fault point (journal:, stage:, seqmap, manifest, pointer, rebind remain), no rotation.spaceCopies, recovery.fenced = [fenced, successor-staged]; createDurableFiles() without copyWithDigest / ensureSpace / freeBytes; digestOf(file, n) = {bytes, sha256} of the first n bytes (0, 1, length - 1, length, omitted = whole); JournalSchema accepts frozen with / without bytes (natural) and sha256 (non-empty string) and a legacy backup, rejects bytes -1 / 1.5 / a string and sha256 empty / a number. 489ce2dd: 12 of 19 fail (the 5 accepting schema rows and the two whole-file digest rows pass) |
| HT-V3-R5-CAS-ST-01, DT-02 (2 rows), DT-03 (7 rows) | ST/DT | Astra round 4, P1-1: (ST-01) a first manager's record and a rotation's swap old → next, two journal stores over gated fs ports interleaved step by step (the record fills its temp after the swap filled its own; the swap's aside rename waits for that; the record's commit waits for the swap; every wait bounded): chat.json never holds the record's value and a fulfilled swap leaves its own; (DT-02) the folder fsync after the swap's link fails (EIO) and another writer installs its pointer before / during the restore → chat.json keeps theirs, the swap rejects history-pointer-unknown; (DT-03) journal.recordPointer(pointer, foreign?) is create-if-absent: no file → written; a valid pointer (with or without foreign) → kept; not JSON / naming no session → replaced only while it holds exactly the foreign (ignored) bytes. ddbb7c0e: ST-01 the record's value on disk after a fulfilled swap; DT-02 publish-failed before, the competitor overwritten during; DT-03 every keep row overwritten |
| HT-V3-R5-FENCE-ST-01 | ST | Astra round 4, P1-2 on the T9 rig: a participant's blocker appears (once) right after the successor-staged journal write, so the switch's blockers re-check under the fence defers → the job ends without a second switch attempt outside the fence: chat.json still the source's, the source the manager; an owner message the source then accepts, before the next attempt, ends in the pointed-to session after the next jobs (the next successor once a generation is done; if an unfenced attempt happens anyway the owner writes to the source right before it). ddbb7c0e: the outer run retries the switch outside the fence and publishes (chat.json on the successor after the deferral) |
| HT-V3-R5-STATE-DT-01 (4 rows) | DT | Astra round 4, P1-3 on the B6 rig with b3's split-turn source log (dsh-goal changes by q11's GoalScript, a plan/mode record): a goal whose admitted round was compacted away (roundsStarted 1 in the source), plan mode active and entered before the cut → not published: rolled-back history-verify-failed, chat.json {sessionId: source}; controls (a goal whose rounds are in the tail, plan mode entered in the tail) → done. ddbb7c0e: both refusing rows end done |
| HT-V3-R5-PARITY-ST-01, ST-02, DT-03 (6 rows) | ST/DT | Astra round 4, P1-4 (in the HT-V3-OWN section, its failed-checkpoint helper and verifyOwners table parametrised): (ST-01, T9) one character of an owner message in the staged archive's stored log changed right after archive-verified → rolled-back, chat.json the source's, the source the manager, the changed archive kept, no participant moved; (ST-02, T9) a failed compaction's checkpoint shadowing a direct-reply-marked assistant reply after archive verification → rolled-back (history-owner-gap or history-verify-failed), the reply still in the source; (DT-03, unit) two owner messages with the same text 'approve' at two seqs: archived / carried in order → ok, the first or the second a gap → owner-gap (controls), archived or carried in reverse order → owner-gap. ddbb7c0e: ST-01 and ST-02 end done; both reverse-order rows answer ok |
| HT-V3-R5-PARTIAL-ST-01 | ST | Astra round 4, P1-5 on the T9 rig with three recording participants (t9-fixtures' new participants option): after publication the successor accepts an owner message (at the forward rebind), then the second participant's forward rebind fails once → not paused with the references split; published, chat.json the successor's; the next job finishes forward: done, all three participants on the successor, the message kept. ddbb7c0e: paused with [successor, source, source] |
| HT-V3-R5-RESTART-ST-01, DT-02 (2 rows) | ST/DT | Astra round 4, P1-6 on the T9 rig: (ST-01) a crash right before the forward switch, chat.json then moved to chat.json.prev (the aside rename done), a restart → the repaired chat.json is not a hard link of chat.json.prev, and the next two rotations (the cut generation's crash rollback retried at once, then a new boundary) each end done with chat.json their successor's pointer (replaces HT-V3-R4-REPAIR's running row); (DT-02) an earlier build's journal with a backup folder (from a cut at journal:fenced, rewritten): running backed-up with the pointer on the source → start-up does not refuse, the generation rolled-back without failure; terminal rolled-back with failure.at backed-up → left byte-identical; the manager activates and the backup file stays byte-identical. ddbb7c0e: ST-01 chat.json and chat.json.prev are one inode; DT-02 both rows refused at start-up (history-corrupt) |
| HT-V3-R5-LATE-IO-DT-01 (2 rows) | DT | Astra round 4, P2 on the T9 rig: after done the old session accepts a late owner message and the successor reaches a new completed boundary; history's own stat of the source log (its direct caller only; fs/promises stat patched for the case) fails with EIO → not "no growth": the done generation stays, no new rotation starts, a deferral is logged; once the stat works the late write is found (the successor written: paused, history-late-write); ENOENT (the source's folder removed by hand, control) → nothing to check, the next rotation runs to done. ddbb7c0e: with EIO a new rotation starts at once, nothing logged |

## Run

```bash
node scripts/test.mjs fishball-core --file=history
```
