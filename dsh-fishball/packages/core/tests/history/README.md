# fishball-core tests: history trim

The history-trim feature (`src/history/`, design [ARCHITECTURE.md](<../../../../../docs/design/history-trim/ARCHITECTURE.md>) §2,
plan [README.md](<../../../../../docs/design/history-trim/README.md>)). Entry file: [history.test.mjs](<../history.test.mjs>),
registered once on the current DSH. Each block adds one module here and one register call in the entry.

## Areas

| module | block | what it covers | case ids | cases |
|---|---|---|---|---|
| [contracts.mjs](<contracts.mjs>) | contracts (logic-free) | `constants.js` HISTORY, `config.js` Config and HISTORY_CONFIG, `schema.js`'s six schemas, `types.js` | HT-CON-* | 185 |
| [b5-registry.mjs](<b5-registry.mjs>), [b5-reminders.mjs](<b5-reminders.mjs>), [b5-questions.mjs](<b5-questions.mjs>), [b5-manager.mjs](<b5-manager.mjs>) (data: [b5-fixtures.mjs](<b5-fixtures.mjs>)) | B5 rebind participants and blockers | `rebind.js` REBIND, RebindError, successorSeqOf, createRebindRegistry; the participants of `reminders.js`, `asks/questions.js` and `service.js` (notices, mail-wake) | HT-RBD-* | 116 (55 + 17 + 26 + 18) |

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
| EP-06…11, BVA-01 | EP/BVA | row, pointer field names, files, logCode (distinct `history-*`, three required codes), event.compactionEnd (DIRECT's names absent, no HISTORY.block), successor, checkpointSource, firstGeneration 0, journalVersion 1 |
| EP-12, DT-02 (10 rows), BVA-02 | EP/DT/BVA | HISTORY_CONFIG; Config for absent / true / false / malformed (no, 0, null, 'false', 1, object) values; Config(undefined) |
| EP-13, EP-14 | EP | types.js has no runtime export; schema.js exports six callables |
| EP-15, BVA-03 | EP/BVA | PointerSchema: old `{sessionId}` pointer; generation 0 / -1 / 1.5; empty sessionId or manifest |
| BVA-04, EP-16, BVA-05, EP-17 | BVA/EP | SourceRefSchema, CoverageSchema, SeqMapSchema (naturals at 0 / -1 / 1.5), ManifestSchema (each required field missing) |
| EP-18, BVA-06, EP-19, DT-03, EP-20, DT-04 | EP/BVA/DT | JournalSchema: required fields, truncated journal, version 0/1/2/'1', naturals, all 15 states and unknown ones, archive flags (intent/staged/verified exactly true, digest non-empty), absent optionals stay absent, present optional objects missing a field, failure code ∈ logCode and failure.at a state |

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

## Run

```bash
node scripts/test.mjs fishball-core --file=history
```
