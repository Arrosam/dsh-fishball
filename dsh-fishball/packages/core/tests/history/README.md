# fishball-core tests: history trim

The history-trim feature (`src/history/`, design [ARCHITECTURE.md](<../../../../../docs/design/history-trim/ARCHITECTURE.md>) §2,
plan [README.md](<../../../../../docs/design/history-trim/README.md>)). Entry file: [history.test.mjs](<../history.test.mjs>),
registered once on the current DSH. Each block adds one module here and one register call in the entry.

## Areas

| module | block | what it covers | case ids | cases |
|---|---|---|---|---|
| [contracts.mjs](<contracts.mjs>) | contracts (logic-free) | `constants.js` HISTORY, `config.js` Config and HISTORY_CONFIG, `schema.js`'s six schemas, `types.js` | HT-CON-* | 185 |
| [b8-row.mjs](<b8-row.mjs>) | B8 row | `row.js` loaded by DSH's cordis in a wrapper mount: exports, Config identity, config → frozen `{enabled}` service, scope (DSH `leakedServices`, root realm), two mounts, dispose. Not testable at row level: "a non-manager agent is ignored" (no manager logic in the row; the coordinator filters) | HT-ROW-* | 15 |
| [b8-patch.mjs](<b8-patch.mjs>) | B8 patch + exports | core's patch through `DshPatchHelper`: `session-query-sqlite` restates DSH's shipped keys with `openAt: first-search`; `preset-fishball` rows `tool-session-query` (disabled per started bundles) and `history-trim` (once, after `compaction`, config `{}`); `package.json` exports and peer | HT-PAT-* | 20 |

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

## Run

```bash
node scripts/test.mjs fishball-core --file=history
```
