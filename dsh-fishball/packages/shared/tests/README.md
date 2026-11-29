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

**Techniques.** Use Case UI-UC-07 (main, UI_SEAM, UI_GUARDS, SEAM_STATUS, data only); Equivalence
Partitioning over the exports (SEAM-EP-01: every export deeply frozen data, writes refused), the word
sets (SEAM-EP-02), SEAM_TARGETS' route classes (SEAM-EP-03: GET list vs POST actions, withdrawn
routes, distinct words) and SEAM_PAGE_STREAM (SEAM-EP-04); Boundary Value Analysis on the page's
connection count, 0 / 1 / 2 (SEAM-BVA-01). 24 cases.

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

**Techniques.**
- Equivalence Partitioning over the instance met at load (FOLLOW-EP-01 rows 1–5: none, compatible,
  older, newer, no `apiVersion`) and arriving after load (FOLLOW-EP-02 rows 2–5);
- Boundary Value Analysis on `apiVersion` (FOLLOW-BVA-01 rows 1–6: v − 1, v, v + 1 for the two
  versions the amenities bind, 1 and 2);
- State Transitions: the walk present → replaced → removed → present (FOLLOW-ST-01), and one row per
  further transition (FOLLOW-ST-02 rows 1–6: compatible ↔ older, a late core after an older one, an
  unrelated service event, a provider still loading, the row disposed while bound);
- Decision Table for the warning (CORE-MISSING-DT-01 rows 1–13): appReady (none / live / already
  fired) × core at load (none / compatible / older) × later events (ready, a core arriving or leaving
  before ready, the row disposed before ready, repeated core events after ready).
35 cases.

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

**Techniques.**
- Use Case SR-UC-01 (main, exports, SESSION_RUNNING, immutable, data only);
- Decision Table SR-DT-01 rows 1–9: `running` true / false / absent × `runningSubagents` absent / 0 / 1;
- Boundary Value Analysis SR-BVA-01 rows 1–12: `runningSubagents` -1, 0, 1, 2, MAX_SAFE_INTEGER, 0.5,
  each under `running` false (rows 1–6) and true (rows 7–12);
- Equivalence Partitioning: malformed counts (SR-EP-01 rows 1–9: `'1'`, NaN, `true`, `null`, 1.5,
  Infinity, an object, an array, `''`; plus "root runs" and "field only"), a `running` other than
  `true` (SR-EP-02 rows 1–4), non-object summaries (SR-EP-03 rows 1–7: undefined, null, a string, a
  number, true, false, a symbol; plus "no argument" and "empty object"), background-job members
  (SR-EP-04 "jobs", "jobs and a subagent": test data, no connector field).
52 cases.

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

**Techniques.** SW-UC-01 (export, question, warning beats spinning, no argument); SW-DT-01 rows 1–12
(pendingInteraction true / false / absent × running true / false × runningSubagents 0 / 2); SW-BVA-01
(runningSubagents -1, 0, 1, MAX_SAFE_INTEGER under pendingInteraction true and false); SW-EP-01 (not
exactly true: "true", 1, null, {}, false, missing; malformed counts while waiting); SW-EP-02 (non-objects,
including an array carrying the fields); SW-EP-03 (waiting subagents still count; sessionWaiting
independent of the running fields); SW-ST-01 (one session over six reads). The ui-seam oracle gains
`SEAM_TARGETS.sessionState` {running, waiting} (W-B).

## Case-id index

UI-UC-07 (main, UI_SEAM, UI_GUARDS, SEAM_STATUS, data only) · SEAM-EP-01 (documented, frozen,
immutable) · SEAM-EP-02 (UI_STATUS, UI_INSTANCE, SEAM_PAIRING, SEAM_BRAND) · SEAM-EP-03 (values,
action routes, list route, withdrawn, words) · SEAM-EP-04 (values, route, fields, member) ·
SEAM-BVA-01 (rows 1–3) · FOLLOW-EP-01 (rows 1–5) · FOLLOW-EP-02 (rows 2–5) · FOLLOW-BVA-01 (rows 1–6) ·
FOLLOW-ST-01 (walk) · FOLLOW-ST-02 (rows 1–6) · CORE-MISSING-DT-01 (rows 1–13) · SR-UC-01 (main, exports,
SESSION_RUNNING, immutable, data only) · SR-DT-01 (rows 1–9) · SR-BVA-01 (rows 1–12) · SR-EP-01 (rows 1–9,
root runs, field only) · SR-EP-02 (rows 1–4) · SR-EP-03 (rows 1–7, no argument, empty object) ·
SR-EP-04 (jobs, jobs and a subagent).
