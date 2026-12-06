# fishball-core tests: history trim

The history-trim feature (`src/history/`, design [ARCHITECTURE.md](<../../../../../docs/design/history-trim/ARCHITECTURE.md>) §2,
plan [README.md](<../../../../../docs/design/history-trim/README.md>)). Entry file: [history.test.mjs](<../history.test.mjs>),
registered once on the current DSH. Each block adds one module here and one register call in the entry.

## Areas

| module | block | what it covers | case ids | cases |
|---|---|---|---|---|
| [contracts.mjs](<contracts.mjs>) | contracts (logic-free) | `constants.js` HISTORY, `config.js` Config and HISTORY_CONFIG, `schema.js`'s six schemas, `types.js` | HT-CON-* | 185 |
| [b2-archive-events.mjs](<b2-archive-events.mjs>) | B2 | `archive-events.js` archiveEvents: the importer-shaped log, judged by DSH's `Session.create` and stored-V4 check; HISTORY.archive | HT-AEV-* | 35 |
| [b2-store.mjs](<b2-store.mjs>) | B2 | `session-store.js` eventsDigest, HistoryStoreError, SessionStore stage / readCold / lease / stat / retire / remove over DSH's real persistence, query and workspace; HISTORY's store values | HT-STO-* | 41 |

[b2-fixtures.mjs](<b2-fixtures.mjs>) (no cases) holds B2's shared turns, `REQ` and DSH verdict helper.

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

## Case index (HT-AEV)

| ids | technique | covers |
|---|---|---|
| EP-01 | EP | HISTORY.archive: title, model source, roles, message id separator |
| BVA-01, BVA-02 (8 rows each) | BVA/EP | 0, 1 and 64 turns; owner-only, reply-only, three replies, several blocks, mixed: the log equals the requirement-derived importer shape (head turn and system node 0, dense turns and steps, appends, `<id><sep><seq>` ids, title) and DSH accepts it |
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

## Run

```bash
node scripts/test.mjs fishball-core --file=history
```
