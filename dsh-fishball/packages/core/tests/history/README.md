# fishball-core tests: history trim

The history-trim feature (`src/history/`, design [ARCHITECTURE.md](<../../../../../docs/design/history-trim/ARCHITECTURE.md>) §2,
plan [README.md](<../../../../../docs/design/history-trim/README.md>)). Entry file: [history.test.mjs](<../history.test.mjs>),
registered once on the current DSH. Each block adds one module here and one register call in the entry.

## Areas

| module | block | what it covers | case ids | cases |
|---|---|---|---|---|
| [contracts.mjs](<contracts.mjs>) | contracts (logic-free) | `constants.js` HISTORY, `config.js` Config and HISTORY_CONFIG, `schema.js`'s six schemas, `types.js` | HT-CON-* | 185 |
| [b1-coverage.mjs](<b1-coverage.mjs>) | B1 | `coverage.js` coverage(events, previous, origin): completed boundary, settled attempt (Q4), covered originals through checkpoint ancestry, log-only pairs, `after` ranges, identity through the SeqMap | HT-COV-* | 45 |
| [b1-projection.mjs](<b1-projection.mjs>) | B1 | `projection.js` project(covered, origin): owner text, prose, direct replies, sent / legacy sends, verbatim blocks, turn splitting; `direct-reply.js` exports (smoke) | HT-PRJ-* | 66 |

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
| EP-06…11, BVA-01 | EP/BVA | row, pointer field names, files, logCode (distinct `history-*`, three required codes), event.compactionEnd (DIRECT's names absent, no HISTORY.block), successor, checkpointSource, firstGeneration 0, journalVersion 1 |
| EP-12, DT-02 (10 rows), BVA-02 | EP/DT/BVA | HISTORY_CONFIG; Config for absent / true / false / malformed (no, 0, null, 'false', 1, object) values; Config(undefined) |
| EP-13, EP-14 | EP | types.js has no runtime export; schema.js exports six callables |
| EP-15, BVA-03 | EP/BVA | PointerSchema: old `{sessionId}` pointer; generation 0 / -1 / 1.5; empty sessionId or manifest |
| BVA-04, EP-16, BVA-05, EP-17 | BVA/EP | SourceRefSchema, CoverageSchema, SeqMapSchema (naturals at 0 / -1 / 1.5), ManifestSchema (each required field missing) |
| EP-18, BVA-06, EP-19, DT-03, EP-20, DT-04 | EP/BVA/DT | JournalSchema: required fields, truncated journal, version 0/1/2/'1', naturals, all 15 states and unknown ones, archive flags (intent/staged/verified exactly true, digest non-empty), absent optionals stay absent, present optional objects missing a field, failure code ∈ logCode and failure.at a state |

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

## Run

```bash
node scripts/test.mjs fishball-core --file=history
```
