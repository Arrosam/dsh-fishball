# fishball-core tests: wire

Core's main row wired into DSH (F-WIRE) and its MULTI-1 target collection: core's package surface
(manifest exports, its patch's rows, the model seam and tool tables, no connector-side import), core
alone in a real standalone DSH (service shape, status, the one manager, scoped tools and guards,
persona, Connect's loopback pages, the live model, restart), the MULTI-1 targets (ids, epochs,
credentials, names, namespaced tools, Connect per target, events and asks across targets, bridge and
attention), the hosted parent's lifecycle (credential cleanup, a failing epoch save, drain on close),
the retirement decisions at the link boundary (MULTI-1-FIX), the running managed sessions of a target
and their re-read while a page watches (SESSIONS, SESSIONS-WATCH, DESIGN §35), the persisted brand
config (BRAND-CONFIG) and wake batching seen from the manager (WAKE-SYS, DESIGN §29). The row index
with techniques and oracles is [USE-CASES.md](<USE-CASES.md>) (the old suite's, kept as the requirement
record); entry [../wire.test.mjs](<../wire.test.mjs>).

| file | rows |
|---|---|
| [cases.mjs](<cases.mjs>) | WIRE-EP-01..03, WIRE-DT-01, WIRE-SYS fishball-core |
| [multi.mjs](<multi.mjs>) | MULTI-TGT, -HOST, -CRED, -NAME, -TOOL, -CONN, -EVT-SYS, -ASK-SYS, -SVC |
| [lifecycle.mjs](<lifecycle.mjs>) | MULTI-LIFE-CRED-DT-01, -CRED-ST-02, -SAVE-ST-01, -DRAIN-ST-01..03 |
| [retirement.mjs](<retirement.mjs>) | MULTI-1-FIX (with its sub-cases "replacement probe…", "live retry…") |
| [running-sessions.mjs](<running-sessions.mjs>), [running-sessions-watch.mjs](<running-sessions-watch.mjs>), [running-sessions-subagents.mjs](<running-sessions-subagents.mjs>) | SESSIONS, SESSIONS-WATCH, SESSIONS-SUBAGENTS (unit and createTargets levels) |
| [brand-config.mjs](<brand-config.mjs>) | BRAND-CONFIG-DT-01 (every stored value through core's Config and status, unit; one malformed cold start), -ST-01 |
| [appearance-config.mjs](<appearance-config.mjs>) | APPEARANCE-CONFIG-ST-01 (malformed persisted appearance: cold start and live edits keep core answering); APPEARANCE-SAVE-ST-01 (the settings card's own ops through DSH's settings service: preset and Custom colour read back, also after a restart); APPEARANCE-SAVE-DT-01 (a hand-written `'rocket'`, `7`, `null`, `['x']`, `{icon: 7, color: ['x']}`: identity.name still saves and survives a restart, one appearance save repairs the value for good; the rows share one home) |
| [batch.mjs](<batch.mjs>) | WAKE-SYS-TOOL-01, -EP-01, -EP-02, -ST-01 |
| [permission-handoff.mjs](<permission-handoff.mjs>) | PERMISSION-NODIRECT, MANAGED-WITHDRAW-DT-01, NOTICE-SYS-01 |
| [guard-admission.mjs](<guard-admission.mjs>), [guard-override-silence.mjs](<guard-override-silence.mjs>) | CORE-WIRE-B1, GUARD-SILENT, GUARD-UPGRADE |

## How it is observed

- **System rows** boot the current DSH with fishball-core installed as a bundle and fishball-shared
  beside it as a library (fishball-test-helpers/dsh-world through
  [../support/core-world.mjs](<../support/core-world.mjs>); fishball-shared's folder is resolved by name from
  core's own dependency). Core's ops (`fishballInstance.ui.targets`, `ui.asks`, `bridge`, `attention`,
  `fishballStatus`, the manager's model requests) are the world extension
  [../support/core-world-ext.mjs](<../support/core-world-ext.mjs>). Target DSHs are
  fishball-test-helpers/fake-connector's `startFakeDsh` (one MCP server each, K1 shapes from the vendored
  connector contract); Connect rows use `startConnectFake` and its `approvalBrowser`.
- **The hosted child** is a stand-in for the instance's child-side row ([fixtures/child-row](<fixtures/child-row/index.mjs>):
  the published id `dsh-instance-child`, a volatile `targetUrl`, an optional handoff token written to
  `DSH_AGENT_TOKEN`). As a launch overlay row by default; the lifecycle rows keep it in the home's
  `cordis.patch.yml` (written at every start, changed live and reconciled with dsh-app-boot's public
  `reconcileProfilePatches`). The instance itself is not used (it lives in dsh-fishball-instance).
- **Unit rows** (MULTI-1-FIX, SESSIONS) import core's `src/targets/` bound to the current DSH with core's
  link swapped for a scripted or spying link module ([../support/link-swap.mjs](<../support/link-swap.mjs>));
  no network.
- **Static rows** read core's own manifest, patch (parsed by the current DSH) and shipped source
  ([../support/core-static.mjs](<../support/core-static.mjs>)).
- Expected values come from the frozen contracts, restated in
  [../support/targets-oracle.mjs](<../support/targets-oracle.mjs>) (shared with events, asks, bridge).

## Re-baselined in the port (requirement changes, see .runtime/port/port-core-wire-failures.md)

- MULTI-EVT-SYS-01: DESIGN §29 batches wake events, so the two copies of one eventId may arrive in ONE
  manager message whose id is its first record's `fbe_<handle>`; the row now reads each delivery's
  records (`source.events`) and checks each target's copy is its own record, once, acked on its own target.
- MULTI-TOOL-ST-01, -ST-02, MULTI-SVC-DT-01: core itself calls `sessions_list {limit: 100}` on connect
  (running sessions, 2026-11-21; §35), so the rows count only their own calls (`MULTI.callArgs`).
- WIRE-SYS: only the fishball-core composition stays; fishball-ui + core is an integration row. The
  board stand-in and broken-board compositions were dropped with fishball-board (the user, 2026-11-30). WIRE-EP-02 scans core's folder only (fishball-shared's own rule
  is fishball-shared's test).

## Merged rows

A booted DSH costs seconds, so rows with the same setup run in one world as one state path; each
merged title names every id it carries: MULTI-TGT-EP-01 is in WIRE-SYS's shape row; MULTI-TGT-EP-03 and
MULTI-CRED-EP-02 in MULTI-TGT-EP-02; MULTI-TGT-EP-04 in MULTI-TGT-DT-01; MULTI-NAME-EP-01, -EP-02, -ST-03,
-ST-04, -ST-05 in MULTI-NAME-ST-02; MULTI-SVC-ST-01 in MULTI-TOOL-EP-01; MULTI-TOOL-EP-02 in
MULTI-TOOL-BVA-01; MULTI-SVC-EP-01 in MULTI-ASK-SYS-01; MULTI-ASK-SYS-02 in MULTI-EVT-SYS-01 (window 0 s);
MULTI-LIFE-CRED-DT-01 5 in its row 1; MULTI-LIFE-DRAIN-ST-03 in DRAIN-ST-01 core switched off; WAKE-SYS-TOOL-01
offered and WAKE-SYS-EP-01 in WAKE-SYS-ST-01; PERMISSION-NODIRECT EP-01 and EP-02 in its DT-01;
BRAND-CONFIG-DT-01 deepseek (cold start) in BRAND-CONFIG-ST-01. The MULTI-CONN rows share one booted world
(each on its own fakes and targets).

## Integration rows (moved out)

WIRE-SYS fishball-ui+fishball-core (needs fishball-ui installed beside core); SESSIONS-WATCH SYS S1–S4 (needs
fishball-ui's strip topic on the page stream).
## Regression rows

CORE-WIRE-B1: Team off → on → off never offers Team tools to the Fishball manager. A late
external probe stays visible across the transition. The ordinary native Team-on control and
both execution paths are covered by [scoped-tools.test.mjs](../scoped-tools.test.mjs).

MULTI-1-FIX (fixes ae05cc96 and 9dd1bcec, base 8421cfee): `node scripts/test.mjs fishball-core
--against=8421cfee -- --test-name-pattern=MULTI-1-FIX` fails "parent renewal clears the last writable
token…" and "parent renewal saves a fresh writable token…" with their sub-cases ("renewal: the replacement
origin received ambient A", "cold restart: E2 used a credential other than B"); the three "deferred
continue" rows and the ambient one pass there too (an earlier fix). The normal run passes all of them.
