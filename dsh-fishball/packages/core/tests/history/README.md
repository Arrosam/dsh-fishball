# fishball-core tests: history trim

Black-box tests of `src/history/` against [ARCHITECTURE.md](<../../../../../docs/design/history-trim/ARCHITECTURE.md>) §2
(the narrowed design of round 6) and §2.0 (round 8: one atomic attempt). Entry file: [history.test.mjs](<../history.test.mjs>), registered once on the current DSH.
Case names are `<id> <row> [DSH <version>] <title>`; the id's suffix names the technique (EP, BVA, DT, ST, UC).

## Run

```bash
node scripts/test.mjs fishball-core --file=history                                  # everything (~10 min)
node scripts/test.mjs fishball-core --file=history -- --test-name-pattern='HT-ROT'  # one area
node scripts/test.mjs fishball-core --file=history --against=<ref>                 # these tests against another ref's src
```

## How it is observed

- Modules are imported with `fishball-test-helpers/bind`, so DSH peers are the current DSH's; only exports are used.
- Every oracle restates the requirement in the test (`REQ` objects); nothing is read from the implementation.
- HISTORY-SIZE: the rigs take `thresholdBytes` (default `() => 0`: every stored log is larger, so the cases written before the
  threshold still switch); HT-MAILGUARD's world reports stored sizes 50,000,001 bytes larger (its logs are a few KB). HT-SIZE-SW-04
  (the service forwards settledSessionId) is in b5-manager.mjs.
- Each case covers one behaviour at the cheapest level that proves it: pure unit, then the B6 rig (real journal,
  durable files, fence and rebind registry over fakes of the session store and manager port), then the T9 rig (a real
  in-process DSH with core's manager session and history's real modules), then the fuzz.

## Areas

| module | covers | ids | cases |
|---|---|---|---|
| [contracts.mjs](<contracts.mjs>) | `constants.js` HISTORY (states staging / published / done / abandoned and their edges, successor reseed kinds), `config.js` Config, `schema.js`'s six schemas (journal shape, the round-7 states, backed-up and paused are not states) | HT-CON | 73 |
| [b4-durable.mjs](<b4-durable.mjs>) | `durable.js` createDurableFiles over a spy fs port: atomic fsynced JSON, bounded reads, makeDirectory fsyncing every ancestor; no remove | HT-DUR | 18 |
| [b4-journal.mjs](<b4-journal.mjs>) | `journal.js` legalTransition (every state × every state), ids written once (an archive dropped, a successor or frozen log changed, a failed attempt resumed are refused), readPointer per content, writePointer through swap, round trips, fail-closed reads, nextGeneration | HT-JNL | 57 |
| [b2-archive-events.mjs](<b2-archive-events.mjs>) | `archive-events.js` archiveEvents: the importer-shaped log judged by DSH's `Session.create` and stored-V4 check | HT-AEV | 13 |
| [b2-store.mjs](<b2-store.mjs>) | `session-store.js` eventsDigest, SessionStore stage / readCold / lease / stat over DSH's real persistence, query and workspace | HT-STO | 28 |
| [b1-coverage.mjs](<b1-coverage.mjs>) | `coverage.js`: completed boundary, settled attempt (Q4), covered originals through checkpoint ancestry, log-only pairs, `after` ranges, identity through the SeqMap | HT-COV | 29 |
| [b1-projection.mjs](<b1-projection.mjs>) | `projection.js` project: owner text, prose, direct replies, sent / legacy sends, verbatim blocks, turn splitting | HT-PRJ | 50 |
| [b3-successor.mjs](<b3-successor.mjs>) | `successor-events.js` successorEvents (exact layout and SeqMap per scenario, judged by DSH's oracles) and physicalSeqMap | HT-SUC | 23 |
| [q11-successor-state.mjs](<q11-successor-state.mjs>) | turn 1 re-seeds goal/change and plan/mode (all) and the last todo, directory and preset before the cut, its copies in source seq order; dsh-goal and dsh-plan-mode folds equal the source's | HT-SST | 12 |
| [q6-archive-title.mjs](<q6-archive-title.mjs>) | historyTitle: 'Fishball：' + the start as ISO 8601 UTC to the second, one session/title after turn 1 | HT-ATT | 8 |
| [b5-registry.mjs](<b5-registry.mjs>), [b5-reminders.mjs](<b5-reminders.mjs>), [b5-questions.mjs](<b5-questions.mjs>), [b5-manager.mjs](<b5-manager.mjs>) | `rebind.js` successorSeqOf and createRebindRegistry; the participants of reminders, question cards and the manager service (notices, mail wake); HT-V2-MAILWAKE: a Stop stays unlocked on the successor | HT-RBD, HT-V2-MAILWAKE | 91 (44 + 13 + 18 + 16) + 2 |
| [b7-verify.mjs](<b7-verify.mjs>) | `verify.js` verifyArchive (tiling, SourceRef identity, parity, probe term, paging, search disabled, first-failure order; one run over DSH's real store and sqlite search), verifyContext, verifyOwners (DT-05: every owner message accounted for once, in order: gaps, changed text, unnamed copies, other SourceRefs, reply gaps, equal texts, reversed order, duplicates) | HT-VER | 98 |
| [b8-row.mjs](<b8-row.mjs>) | `row.js` in a cordis wrapper mount: Config identity, absent config, scope, dispose | HT-ROW | 4 |
| [b8-patch.mjs](<b8-patch.mjs>) | core's patch through `DshPatchHelper`: session-query-sqlite keys, preset rows `tool-session-query` and `history-trim`, package exports | HT-PAT | 13 |
| [b6-fence.mjs](<b6-fence.mjs>) | `fence.js`: refusals in order (lock, blockers, lease, head) → history-deferred, nothing held; minHead H / H + 1; released on resolve and reject; exclusive() re-entrant only within its own async chain; HT-V2-DIR: the lock's folder made durable first | HT-FEN, HT-V2-DIR | 12 |
| [b6-rotation.mjs](<b6-rotation.mjs>) | `rotation.js` on the B6 rig: observe → jobs, job gating, the happy path in one table case (three journal writes, journal, pointer, archive, manifest, seqmap, successor, rebind, order, end state), deferral storms (ST-20), a compaction between plan and fence (ST-21), the retry backoff (ST-22), failure per point (a deferral before the commit leaves nothing, a failure after it is abandoned, a published one finished forward); round 9: where a job holds the process lock (DT-04), settle meeting a busy lock (ST-23), the switch failing, decided by chat.json (DT-05) | HT-ROT | 43 |
| [b6-recovery.mjs](<b6-recovery.mjs>) | the settle table (one row per state × chat.json class; only a corrupt journal fails closed), published changed by hand, chat.json deleted at every pre-publish point (REC-ST-03), a crash at every faults-port point (CRASH-ST-01), recover() over a busy process lock (REC-BVA-01, round 9) | HT-REC, HT-CRASH | 22 |
| [t9-integration.mjs](<t9-integration.mjs>) | T9 rig: the quiesce slot (PORT-ST-01), the old lease kept from publication to done and released otherwise (L1), the replaced id resolving to the manager (L2), end-seed is not a late write (L3), the real compactNow trigger, createHistory without its row, a second process's lease (INT), core's plugin reload while a job waits for whenIdle (INT-08, round 9), a published pointer moved back by hand and a second process mid-generation (REV) | HT-PORT, HT-T9, HT-INT, HT-REV | 16 |
| [t9-kill.mjs](<t9-kill.mjs>) | a child process SIGKILLed right after the pointer rename; a fresh process carries the generation to done, one manager, no lease stuck | HT-KILL | 1 |
| [t9-flush.mjs](<t9-flush.mjs>) | the live trigger's settled attempt not yet written by DSH when the job reads the log: readCold flushes it, the generation reaches done | HT-FLUSH | 1 |
| [t9-mailguard.mjs](<t9-mailguard.mjs>) | core's mail guard on the session-query tools of a booted DSH: off without a mail notice, on with one (all five tools), and after a rotation off when the notice was archived, on when carried | HT-MAILGUARD | 9 |
| [t10-card.mjs](<t10-card.mjs>) | core's question cards as a participant: a card admitted just before the rename stops the switch until answered; one admitted after publication is answerable on the successor | HT-V2-CARD | 2 |
| [t10-occ.mjs](<t10-occ.mjs>) | one tool-call id reused by a compacted and a retained root call: dispatches travel by occurrence | HT-V2-OCC | 2 |
| [t11-keep.mjs](<t11-keep.mjs>) | the integration regressions (exact end states), see below | HT-V3 | 55 |
| [b9-size.mjs](<b9-size.mjs>) | HISTORY-SIZE (owner, 2026-12-09): `config.js` thresholdBytes / HISTORY_SIZE, main Config `historyTrim.thresholdMB` (default 50, ≥ 1, volatile) and MAIN.setting.historyTrim; on the B6 rig a compaction switches only when the stored log is larger than the threshold (size − 1 / size / size + 1, the default), an unreported size never switches, the threshold read live (raised, lowered), a log that grows past it | HT-SIZE-CON, EP, CFG, BVA, ST | 38 |
| [b9-switch.mjs](<b9-switch.mjs>) | T9 rig: the physical stored file against the threshold; session.js settledSessionId() (at once without a quiesce; waits for the reopen of a held quiesce or rotation: same id, failed fn, successor, declined) | HT-SIZE-T9, HT-SIZE-SW | 8 |
| [b9-route.mjs](<b9-route.mjs>) | `session/route.js` GET reads settledSessionId (waits during a switch, never null; missing member or rejection → 503); POST unchanged | HT-SIZE-ROUTE | 7 |
| [t11-fuzz.mjs](<t11-fuzz.mjs>) | the seeded fault-injection property test, see below | HT-V3-FUZZ | 60 + 4 + 3 + 2 |

Shared, without cases: [b1-log.mjs](<b1-log.mjs>) (a log builder whose every log DSH's `Session.create` accepts),
[b2-fixtures.mjs](<b2-fixtures.mjs>), [b3-fixtures.mjs](<b3-fixtures.mjs>), [b5-fixtures.mjs](<b5-fixtures.mjs>),
[b6-fixtures.mjs](<b6-fixtures.mjs>) (the B6 rig), [b7-fixtures.mjs](<b7-fixtures.mjs>),
[t9-fixtures.mjs](<t9-fixtures.mjs>) (the T9 rig), [t9-child.mjs](<t9-child.mjs>), [t9-mailguard-world.mjs](<t9-mailguard-world.mjs>).

## HT-V3 (t11-keep.mjs)

| group | ids | what it pins |
|---|---|---|
| PUB | PUB-DT-03 (5 rows) | durable.swap over its order (temp fsynced → check → read → rename or link → folder fsync) and the rows no rig case reaches: a pointer spelled differently, already switched, EEXIST on the link, EPERM on the temp |
| OWN, PARITY, WRITTEN | OWN-ST-01, R5-PARITY-ST-01, R6-WRITTEN-ST-01 | I3: a shadowed owner message declines at the plan (appended between plan and fence: that attempt defers first); an archive or the successor changed before the switch → abandoned, verify-failed |
| AGREE | AGREE-DT-01 | I4: a manifest naming an unrelated session → nothing rebound, history-corrupt |
| DUR | DUR-ST-01 (2 rows), ST-04 | R5: folder fsync EIO after the rename stops the coordinator, the next start decides; makeDirectory retried fsyncs again |
| OCC | OCC-DT-01 | I8: an UNKNOWN_TOOL retraction answers its own call occurrence |
| LATE | LATE-DT-01 | R2: a late write to the old session is logged once per size, stays there and is searchable; the next boundary rotates |
| DEADLOCK | R4-DEADLOCK-ST-02 | a card answered during the quiesce: no hang, the rotation defers |
| NB-API | NB-API-BVA-05 | digestOf(file, n) |
| CAS | R5-CAS-ST-01, DT-03 | the first record and a swap serialised on the pointer lock; recordPointer create-if-absent |
| STATE | R5-STATE-DT-01 (6 rows), ST-02, ST-03, ST-04 | R7: plan mode carried (B6 table and T9 with DSH's real units), a decline at the plan step stages nothing, an open turn defers |

## HT-V3-FUZZ (t11-fuzz.mjs)

60 fixed seeds (mulberry32), 8 side by side on the T9 rig (round 8: the faults-port points of §2.0; a shadowed owner message is appended at the quiesce). Per seed: one of four T1 manager fixtures, two unrelated
sessions, plan mode in every 5th seed, a second real boundary in half of them, and 1–3 faults, the first one reached by a
fault-free run: a crash at a faults-port point (the abandoned write included), EIO on the switch's rename or on the folder
fsync after it, EIO on a journal write, a competing chat.json between the switch's read and rename (equivalent, the
switch's own, or a genuinely other session), chat.json deleted or moved to another session or back to the generation-0
source between processes, a refused lease, an owner message to the source, successor or an archive, a failed reopen or
rebind, a late write, a crash inside the plan step's read, and an owner message shadowed by a failed compaction before
the fence. A seed with no effective fault fails. After restarts until settled, a fresh process and the oracle check:
settled or a documented stop; one live manager on a loadable pointer (a fresh or foreign one only after a pointer move);
the manifest lineage loads; every accepted owner message is found by search and read back; main-line order and
multiplicity; every stored archive or successor named by a journal, no text archived more often than accepted by the published
archives, no archive named by two publications, every seeded assistant reply in the chain in order (unbroken main line); every done generation moved each participant; unrelated sessions byte-identical; every session file
keeps its earlier bytes. CTL: a fault-free run per fixture is clean. NEG: a truncated pointed-to log, a removed required
archive and one of two equal owner messages dropped are each reported. SC: two fixed plans (moved back to the source
after done; a shadowed owner message). Mutation runs (review round 7): dropping coverage's identity dedupe fails SC 1
(duplicate), skipping the rebind fails 59 cases (rebind), verifyOwners always OK fails SC 2 and 7 seeds (order).

## Round-6 regressions (failing first on the commit before each change)

| requirement | cases |
|---|---|
| R1 forward only after publication | HT-ROT-DT-03 (published rows), HT-T9-L1-DT-01, HT-JNL-ST-01 |
| R2 a late write is only logged | HT-V3-LATE-DT-01 |
| R3 a done generation never follows the pointer | HT-REC-DT-01 (done and published rows), HT-REV-02 |
| R4 no legacy journals | HT-CON-EP-19, HT-JNL-EP-04 |
| R5 the pointer switch | HT-V3-PUB-DT-03, HT-V3-DUR-ST-01, HT-ROT-DT-03 |
| R6 fence exclusive per async chain | HT-FEN-ST-04 |
| R7 plan mode carried, decline at the plan step | HT-SST-DT-01, HT-V3-R5-STATE-*, HT-V3-OWN-ST-01, HT-VER-DT-05 |

## Round-7 regressions (failing first on the commit before each change)

| finding | cases |
|---|---|
| P1 a fenced-span deferral or crash re-plans a new archive | HT-ROT-ST-13, HT-REC-DT-01 (fenced rows), HT-CRASH-ST-01 (journal:fenced, stage:successor, manifest), HT-JNL-ST-01/03 |
| P2-1 a torn archive write fails the generation | HT-STO-ST-04 |
| P2-2 manifest coverage copied per generation | HT-COV-ST-02, BVA-02, EP-01 |
| P3 moved back to the source, published changed by hand | HT-REC-DT-01 (done rows), HT-REC-ST-02 |
| P2-3 oracle blind to dedupe, rebind, verifyOwners | HT-V3-FUZZ-SC (+ copies and rebind checks on every seed) |

## Round-8 regressions (failing first on 148dbe5b, `--against`)

| finding | cases |
|---|---|
| P1 a re-fence after source growth stages an unrecorded successor | HT-ROT-ST-20 (the log grows during every quiesce), HT-CRASH-ST-01 (every session recorded) |
| P2 a stale re-plan overwrites `archives` | HT-JNL-DT-04 (an archive dropped), HT-ROT-ST-21 |
| P2 chat.json deleted before publication → refused for ever | HT-REC-ST-03, HT-REC-DT-01 (staging rows) |
| P3 the trigger stale after a re-plan | HT-ROT-ST-20 / ST-21 (trigger = the recorded plan's boundary) |
| a deferral storm leaves at most one recorded attempt; retries are spaced | HT-ROT-ST-20, HT-ROT-ST-22 |

## Round-9 regressions (failing first on 7317c1ac, `--against`)

| finding | cases |
|---|---|
| P1 R1 the process lock held while a job waits for whenIdle or plans | HT-ROT-DT-04 (whenIdle, cold read; the commit row is a control that passes on 7317c1ac) |
| P1 R2 recover() rejects on a busy process lock | HT-REC-BVA-01 (busy for tries − 1 takes / for all tries); a corrupt journal still rejects: HT-REC-DT-01 |
| P1 R3 a busy lock at a job's settle stops the coordinator | HT-ROT-ST-23 |
| P1 R4 core's reload: the second core's start refused | HT-INT-08 |
| P2 publish rejects after the pointer switched → abandoned | HT-ROT-DT-05 (after the rename: EIO, a deferral; the before-the-rename and pointer-unknown rows are controls that pass on 7317c1ac) |
