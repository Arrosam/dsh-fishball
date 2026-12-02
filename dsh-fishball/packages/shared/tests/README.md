# fishball-shared's tests

The package's own tests (docs/testing/README.md). fishball-shared is a library with no DSH row: its
three modules are tested by their published names (`fishball-shared/ui-seam`,
`fishball-shared/instance-follower`, `fishball-shared/session-running`), as its users import them. Run them with

```bash
node scripts/test.mjs fishball-shared
```

| entry | area | what it covers |
|---|---|---|
| `ui-seam.test.mjs` | [ui-seam/](<ui-seam/cases.mjs>) | the fishball-core / fishball-ui seam: the `./ui-seam` export, every export's exact frozen value and shape, SEAM_TARGETS' routes, SEAM_PAGE_STREAM |
| `instance-follower.test.mjs` | [instance-follower/](<instance-follower/cases.mjs>) | `followInstance` (binding to a compatible `fishballInstance`, following its arrival, replacement and removal) and `reportCoreMissing` (one warning) |
| `session-running.test.mjs` | [session-running/](<session-running/cases.mjs>) | `sessionRunning` (the sidebar spinner's running rule for a `sessions_list` summary) and `SESSION_RUNNING` |

Written 2026-11-27 for the test restructure (port-shared). fishball-shared had no tests of its own;
its behaviour was observed only through its users' suites. No row needs a second package of this
repository; the one that does (UI-UC-07 "E1 drift": SEAM_STATUS's restated words equal fishball-core's
`contracts/constants.js`) is an integration row (port-ui-b's mapping).

## ui-seam

**Sources.** UI-UC-07 (moved here from `test/v3/fishball-ui/package` by port-ui-b; interface item 7),
the K3/K3a oracles for SEAM_STATUS's restated words, R-FIX-FUI F1 (SEAM_PAIRING), LOGO-BUTTON /
BRAND-UC-06 (SEAM_BRAND), the K3a-MULTI oracle for SEAM_TARGETS (MULTI-0 freeze and the MULTI-1 list
amendment) and DESIGN.md §34 (SEAM_PAGE_STREAM). The values and their sources are in
[ui-seam/constants.mjs](<ui-seam/constants.mjs>).

**Contracts.** UI-UC-07 checks the manifest, shared member and service names, status words, and no imports.
SEAM-EP-01 checks that all documented exports are present and recursively frozen. SEAM-EP-02 checks
instance identity, pairing, and branding. SEAM-EP-03 and SEAM-EP-04 compare complete published data
against independent oracles: exact routes and methods (no withdrawn routes or ask member), distinct
protocol words, and exactly one page-stream connection. Those exact values already imply the old
route-shape and connection-count assertions.

**How it is observed.** The module's exports as imported by name; the package manifest's `exports`;
the module's source text only for "imports nothing" (comments blanked). `UI_INSTANCE.apiVersion` is
checked for its type only: no requirement fixes its value today (see port-shared-failures.md).

## instance-follower

**Sources.** fishball-shared's README and DESIGN.md §33 (the shared helper, moved unchanged from the
board), the extension points §1 (one versioned `fishballInstance`; a missing service or another
`apiVersion` is an "older instance", nothing attached), R-FB-06 (one `fishball-core-missing` line
per load, at DSH's app ready, or at load on a host without `appReady`), and the rows of the old
amenity suites that observed it (fishball-heartbeat HB-EP-02 rows 1–7, fishball-taskboard TB-EP-08
rows 1–5, which stay in those packages; fishball-board's PLAT-EP-04 row 1 / PEERS-EP-01 row 1 went with
that package, deleted on 2026-11-30). Values:
[instance-follower/constants.mjs](<instance-follower/constants.mjs>).

**Contracts.** FOLLOW-EP-01 and FOLLOW-EP-02 check mismatch at load and representative service
arrivals. FOLLOW-BVA-01 checks v1's lower / exact / upper version boundary; the v2 equality and
compatibility transitions are already in FOLLOW-ST-01/02. The real Cordis lifecycle covers
replacement, removal, re-arrival, incompatible replacement and recovery, unrelated service changes,
a loading provider becoming active, and disposal. CORE-MISSING-DT-01 covers immediate and deferred
warnings, core arrival or removal before ready, already-ready hosts, and no warning after disposal
or repetition after ready.

**How it is observed.** In-process ([instance-follower/world.mjs](<instance-follower/world.mjs>)):
the current DSH's real cordis `Context` (`importDsh('cordis')`); a row plugin calling
`followInstance` / `reportCoreMissing` the way the amenities do; the fake core as its own plugin
fiber providing `fishballInstance`, so its arrival, reload and removal are cordis' own
`internal/service` events; an `appReady` stand-in with DSH's `onReady(fn) → dispose` shape (a late
listener called at once). Oracles: `binding.attached()`, the instances handed to `attach`, each
returned dispose's calls, and `warn`'s calls.

## session-running

**Sources.** The user's requirements of 2026-11-29 (relayed by the lead): R1, the connector's
`sessions_list` summary carries `running` (the root turn runs) and `runningSubagents` (its direct
subagents running now); a session counts as running when `running === true` or `runningSubagents` is
an integer > 0 (DSH's sidebar spinner); a missing field reads 0, a negative or non-integer value
(0.5, `'1'`, NaN, `true`, `null`) does not count, background jobs do not count; R2, the module's
exports `sessionRunning(summary) → boolean` and the frozen `SESSION_RUNNING`
`{runningField: 'running', subagentsField: 'runningSubagents', noSubagents: 0}`, imports nothing,
and a missing or non-object summary is `false`. Values: [session-running/constants.mjs](<session-running/constants.mjs>).

**Contracts.** SR-UC-01 checks published exports and frozen constants. SR-DT-01 covers older summaries
that omit fields. SR-BVA-01 checks the positive integer boundary (−1, 0, 1, 2, a large positive
integer and a positive fraction). SR-EP-01 rejects non-integer counts without stopping a running root;
SR-EP-02 rejects non-boolean root flags. SR-EP-03 covers omitted input and SR-EP-04 proves background
jobs neither start nor suppress a running indicator.

**How it is observed.** The module's exports as imported by name, called with frozen summaries (a
write to the input would throw); the result must be exactly `true` or `false`. The package
manifest's `exports`; the module's source text only for "imports nothing" (comments blanked, the same
import forms as UI-UC-07's `DATA_ONLY`). Its users' behaviour (core's sidebar list,
fishball-taskboard's session state) is observed in their own suites (core SESSIONS-SUBAGENTS,
fishball-taskboard TBS-DT-02 / TBW-EP-05).

**Regression.** No row of any area names a fix commit.

### Waiting (waiting-cases.mjs, SW-*)

**Sources.** The user's requirement of 2026-11-30 (relayed by the lead, "W-A"): a summary's
`pendingInteraction: true` means the session waits on the owner (question, plan review, permission
prompt); new export `sessionWaiting(summary)` is true exactly then; `sessionRunning` is false whenever
it is true (DSH's sidebar: warning beats spinning); a `pendingInteraction` other than exactly `true`
is not waiting; `runningSubagents` is not reduced for waiting subagents; malformed or non-object
summaries (null, undefined, a string, an array) are neither. SESSION_RUNNING may gain
`pendingInteraction`, so SR-UC-01 now checks only its three original fields.

**Contracts.** SW-DT-01 isolates child-only activity: warning suppresses it, and false or absent flags
do not. SW-EP-01 checks that only the exact flag counts; SW-EP-02 rejects malformed summaries even
when an array carries active and waiting fields. SW-ST-01 walks running → waiting → running → idle →
waiting → idle with the same session identity. The UI seam separately pins both session-state words.
