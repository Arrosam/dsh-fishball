# Short development runs, unchanged release coverage

**Select files first.** Changing one test currently selects its entire workspace through `test-changes.mjs` → `run(pkg,{})`. Explicit files/legacy paths already work. Reuse `suites()` and `pickFiles`, not a new runner. A representative **review-only** run should take **~145–170 s vs 1,111 s** on the logged taskboard tree: five hosted files sum to ~242 case-seconds (140 + 57 + 19 + 15 + 10); the 140 s `review-cards` file sets the floor even with three lanes. Allow overhead and five light entries. Estimate, not a median or a shared-source promise.

## Evidence before optimisation

Git entry counts `66e460c7` → local staging `2c325cb16` → UI ancestor `153f98e35`: taskboard **3 → 204 → 214**, core **17 → 146 → 148**. The supplied spec logs match the latter counts, not staging; they do not embed a SHA. Timings below use top-level rows only, not nested children or failure reprints; sums by unique registration ID approximate file cost, not parallel wall time.

- `/tmp/fb-taskboard.log`: 3,224 passed, 1,110.54 s. 247 rows at 4–28 s total 2,199 s of ~3,195 summed. `suggestions-model` ~341 s (TBNS-BVA-03 deadline 131, EP-06 structure 44, EP-05 items 41), `review-cards` 140, `suggestions-state` 137, `suggestions-restart` 103 (RS-01 58). Suggestions alone ~638 s summed, **not yet on staging**. `step-judge` TBJ-BVA-02 35; `c07-close-withdraw` C07-TB-3 32.
- `/tmp/fb-test-logs/fishball-core.log` **high load, not a passing baseline**: 3,767 tests, 33 failed, 2,868.30 s. 382 top-level rows at 4–28 s. `project-icon-look` MAIN-LOOK ~1,528 s incl. 16 failed rows (ST-01 77, BVA-01 74); `notify-journal` 252 (BVA below/at limit 169); `work-tools` 231 (W01-DT-01 104); `c05-silent-history-system` 120 and `c05a-copy-ownership-system` 103 are suite totals. Investigate failures separately.

Single-entry samples, one at a time on staging, Node 24.22.2, `FBTEST_DSH_VERSION=0.3.0-rc.2`, `FBTEST_DSH_VERSIONS` pointing at installed versions, `TMPDIR=/tmp node scripts/test.mjs <package> --serial --file=<stem>`. Pin both SDK variables: discarded two stalled A01 probes (default SDK 0.2.2-rc.5; first also had an observer error). All times seconds. Node file duration; temporary external Node diagnostics measured child spawn → first IPC reply (`waitReady`, includes login); timer observations plus minimum stable windows from code. Background load varied, single samples.

| Entry | File | Boots / startup | Known wait | Work + unclassified (max) |
|---|---:|---:|---:|---:|
| T a01-watch-start | 7.76 | 1 / 2.33 | ≥4.80 | 0.63 |
| T c07-close-withdraw | 78.43 | 1 / 2.09 | ≥11.20 | 65.14 |
| C c05-silent-history-system | 49.30 | 7 / 16.52 | 25.00 | 7.78 |
| C notify-journal | 71.75 | 13 / 34.71 | none attributed | 37.04 |
| C work-tools | 219.95 | 1 / 2.66 | ≥100.80 | 116.49 |

Controls: T `rules` (672 cases) took 0.22 s and `watch-contract` (26) 0.13 s; neither started DSH.

**Not mainly startup here:** 23 starts / 58.3 s (14% of 427 s), ≥142 s waits (33%), ≤227 s other (53%: real work, e.g. journal writes, plus teardown and uncounted polling). Not a package extrapolation. T counts only `retire()` per row (100 ms + 1.5 s stable; C07 also calls `quiet()` inside cases). C05 fired ten 2.5 s sleeps. W01-DT-01 alone: 16 cells × 3 tools × 3 quiet windows × 700 ms. The journal is the exception: almost half startup, much of it deliberate restart coverage.

## Corrections made while building step 1

The map now lives in [scripts/test-area-map.mjs](../../../scripts/test-area-map.mjs), and wins over the tables below. The test ownership tables were right. These points were not:

- **Source rows:** "union, not first match" contradicts the rows' own "except above", "other" and "remaining". The first matching row wins; the union is over the changed files.
- **T project sources** left out procedure, but `src/procedures.js` and `src/procedure-service.js` import `src/projects.js`. The row is now ALL.
- **T `client.*`:** only view, review, project, session and watch have a test that renders the page. The page loads every chunk together, and each chunk edit restamps `client.js`, so "`client.js` → ALL" would have cancelled the per-chunk rows. One row now selects those five areas. The core chunks and `client.js` likewise share one row.
- **T server changes → core** left out link, whose `exposure` and `wire` tests also boot core's patch with the task board in it. All core areas are selected. The same `uses` walk covers heartbeat and consultant, which core installs in the same way. Client chunks and the two private watch files select core's surface, whose `members` test scans every shipped task board file.
- **C `src/skills/confined-reader.js`** was narrowed to manager, but `manager/skills-store.js` and `standard-reader.js` import it. It now follows the other skill files.
- **C `tests/asks/`** is imported by cards, tasks, manager, project, wake and link tests, and by no surface test.
- **C `contracts/README.md`** is not plain documentation: the `contracts` test checks its text, so it selects surface.
- **T watch sources** left out review, whose `review-regressions-reaction` tests `fire()` in `src/watches.js`.
- **Core → T** was missing: two T files (project, watch) load core's `src/wake-queue/` and `src/task-admission.js`, and `watch-integration` reads core's patch and `dsh-fishball/docs/plugins/fishball-taskboard.md`. Taskboard's manifest does not declare core, so only a map row can show this.
- **fishball-ui → core** was missing: `tests/project/ps1-world.mjs` loads `client.asks-model.js` and `client.asks-resources.js`; they select C cards and project.
- **Fast list:** C `identity` takes 14 s, so it is not on it.

## One map; no file moves

T = `amenities/taskboard` (fishball-taskboard), C = `dsh-fishball/packages/core` (fishball-core; exclude nested workspaces, especially `ui`). First matching row owns `tests/<stem>.test.mjs`; trailing `*` means prefix including subpaths. Checked against all 350 staging entries. Second count = likely standalone DSH files by tracing local helper calls (`sharedWorld`, `scenario`, `bootCore`, `bootWorld`), excluding utility-only imports and in-process SDK mounts. Static estimate, not executed coverage: **77/204 T, 59/146 C**; expect +7 suggestions and +2 core on the logged tree.

| Area | Files / hosted | Stems in order |
|---|---:|---|
| T / watch | 48 / 4 | `a0* acceptance-watching poll-* v4-watch-hook watch-*` |
| T / procedure | 13 / 10 | `b07-* parallel-steps procedure-* step-*` |
| T / review | 10 / 5 | `acceptance-review-actions approved-review review-* send-back` |
| T / project | 32 / 11 | `l00-project-delete-prune project-* projects ps1* tb2*` |
| T / view | 21 / 2 | `acceptance-board-* home-* host-binding sidebar-* tab-* taskboard-* tbui-* u12-report-view u13-report-open-view view` |
| T / wake | 14 / 6 | `b05-* v4-wakes wake* w0*` |
| T / session | 27 / 14 | `l03-* l06-* l07 l08-* l09-* l10-* l11/* l13-* main-session-change s0* t06-* task-session* u1* work-*` |
| T / owner | 15 / 11 | `acceptance-block-* c0* own-* owner-* p01-* required-start-wording` |
| T / board | 24 / 14 | `b04-* b06-* board caps close* fresh-install inert l00-closing-admission l02-* l04-* no-rewrite q04-* required-task-* role-* rules status-* task-note-* v4-* waiting` |
| C / cards | 29 / 11 | `asks* c0* native-ask-* question-* u13* project/card* project/ps1-asks-*` |
| C / project | 23 / 3 | `project/*` |
| C / tasks | 26 / 22 | `a03* b05* l0* l13* main-task-* restart-* s0* t06* targets-runtime-* task* work-tools` |
| C / wake | 29 / 11 | `events* journal-* legacy-* notify-* p01-pending-* pending-* q0* retire-* w0* wake-*` |
| C / manager | 20 / 9 | `direct-reply f06a* manager* native-calls own-* owner-* p01-role-* persona private-* role-* scoped-* session-* skills* standard-*` |
| C / link | 7 / 2 | `bridge* exposure identity link* wire` |
| C / settings | 7 / 1 | `icons native-fishball-* project-icon settings* start-* status` |
| C / surface | 5 / 0 | `child-* contracts members package ui-*` |

### Source → selected areas (union, not first match)

Within `src/`, omit `.js`; directory slash includes subtree. ALL means every row of that package. Keep the conservative shared rows until a narrower selection passes the defect checks.

| Package | Source | Select |
|---|---|---|
| T | `watch/fixtures watch/trusted-provider-ids` | watch |
| T | `watch/` except above, `watch-routes watch-runner watches` | watch board wake project owner session view |
| T | `procedures procedure-service updater updater-constants` | procedure board review session owner wake project view |
| T | `reviews` | review owner board session procedure project wake view |
| T | `project-icon` | project view board |
| T | `project-entries project-handoff project-prompt project-service project-tools projects` | project session board view owner wake review watch |
| T | `owner owner-words blocks close whole-close handoff sessions task-entries scheduler stall wake` | ALL (shared lifecycle) |
| T | `board board-context config constants constants/ input language limits migration model panels prompt prune routes rules service store tasks tools view` | ALL |
| C | `exposure/probe` | link |
| C | other `exposure/` | link settings surface |
| C | `main-icon/` | settings link surface |
| C | `skills/confined-reader` | manager |
| C | remaining `skills/ manager/skills* manager/standard-skills persona` | manager tasks project cards surface wake |
| C | `asks/` | cards project manager tasks wake link surface |
| C | `manager/project-* project-tool-registry` | project cards tasks manager wake link surface |
| C | `manager/task-* task-* board-tools` | tasks cards project manager wake link surface |
| C | `events/ wake-queue/` | wake project manager cards tasks link surface |
| C | `bridge/ identity/ link/ targets/ settings/ status/ main/ http/ guards/ page/ session/ model/ schedule/`, remaining `manager/`, `refusal tool-*` | ALL |

Package root: T `client.watch.js` → watch + view; `client.procedure.js` → procedure + view; `client.project.js`, `client.directory.js` → project + view; `client.cards.js` → owner + review + procedure + project + view. T `client.board.js`, `client.kit.js`, `client.resources.js`, `client.style.js` → all client consumers (ALL initially); `examples/poll-holiday.sh` → watch. C `client.*.js` → settings + link + surface. Both: `client.js` (even a stamp), `index.js`, manifests, patch, assets, C `contracts/`, notices and screenshots → ALL. Ignore only a verified stamp-only diff when the changed chunks are mapped; otherwise widen.

Entry edits select their area. Non-entry `tests/` helpers → ALL locally unless explicitly scoped (T `tests/watch-slice-a/` → watch; C `tests/asks/` → cards + manager + project + surface). Cross-package: for changes to T server/public surface (except private watch fixtures and provider-ID filtering, tested in T watch) also select C tasks, cards, project, manager, wake, settings and surface (core tests use the published taskboard package); do not fan out on T test-only edits. `fishball-shared` or shared test-helper source → package + ALL areas of transitive non-integration consumers via existing `uses` walk. List release-only consumers without running. Show each path → package:areas → file count on stderr, including why ALL.

One mandatory check in runner tests and before area selection: compare actual `suites()` with disjoint ownership and independently enumerate tracked + nonignored new files by deepest workspace, excluding only documented non-code (README, design docs, LICENSE). Require nonempty valid targets for every source, asset, fixture and test helper. Fail on unknowns, empty areas or stale explicit paths; no fallback wildcard for unknown source roots. Check both sides of renames/deletions against old/new maps; if old ownership unavailable, select ALL in old package and flag. Coverage of paths does not prove coverage of dependencies; review consumers whenever an import, service or host contract changes.

## Proposed interface

```sh
node scripts/test.mjs fishball-taskboard --area=review
npm run test:changed -- --list       # preview, then omit --list
node scripts/test.mjs fishball-taskboard --fast
npm test -w fishball-core            # still whole package
```

Union repeated areas, intersect with exact `--file`, legacy paths and `--fast`. Fast = explicit allowlist of quick host-free entries (start T `rules watch-contract review-regressions*`, C `identity skills-reader`; time before admitting); mixed/new files stay normal. Fail unknown/empty explicit filters. Allow changed + fast as advisory only, print exclusions. Keep `--list` stdout, `--base` and merge-base/staged/unstaged/untracked logic, `--serial`, Fishball `--against`, Node flags after `--`, SDK isolation, stamps, independence, cancellation and current invalid combinations. Keep bundle drift, global/config diagnostics and integration exclusions. Keep ALL-package selections queued one at a time by agreement across worktrees; do not start multiple full packages in parallel. Use existing worker options to pass file selections. Full package and `test:release` bypass filters; retain all SDKs, integrations, records, logs and serial Fishball release files. No new npm script.

Other packages stay whole pending comparable current logs: UI 54 files (historical 56 s for 10), connector 62 and instance 56 have separate harnesses; re-evaluate connector first (historical 561 s). No speculative split or repository-wide development run.

## Small commits and merge gates

1. **Before merges:** add map + validation and explicit area/fast filters only; show proposed changed selections beside current names. No moves, fixture rewrites or removals. Test unknown test/source, shared store → all, two-sided rename, nested UI exclusion, helper fan-out and flag compatibility. Compare union with unfiltered lists, exactly once per file.
2. **At each merge:** inventory again. `integ/ui-batch-20261223` (`3c9d48167`, 216/148): T `suggestions-*` → new suggestions area, `src/suggestions` and constants → suggestions + board/project/view/wake; main-theme → view, new project cases → project; C project-icon-look/status-lights-system → settings. `split/PS1-WORKER` (`21ce7132d`, 230/173): assign T `ps1-worker-*`, `ps1/ps1w-*` and C `project/ps1-worker-*` to worker before broader prefixes; exchanges, failures, project-start, task-lead and C events/starts* → worker + project/tasks (T session/board) + wake/cards (T owner). Expand ALL; reconcile remaining new files and overlapping helpers by behaviour, never by count addition.
3. **After both:** enable changed routing only after checking shared edges and comparing selected failures with unfiltered baselines on the same merged SHA/SDK. Coordinate one full package at a time across Fishball, never release for development. Seed temporary defects independently: accept stale review, drop an answer copy, send after a refused worker call. Changed areas must catch each; restore and rerun clean. Widen on misses.
4. Then one timing change per commit in gain order below. Compare named outcomes, repeat reversed order and after injected failure, re-time. Last, re-audit [REDUNDANT.md](REDUNDANT.md) against merged tests; only owner-approved rows, one area per commit. Break the Home hint and enable background shell: surviving cases must still fail. Compare case-name multisets minus only authorised rows.

## Cheaper fixtures, only if still needed

- **After UI merge:** exercise `suggestions-model` EP-05/06 parser tables directly; retain real model request, malformed and success paths. Saving half their 85 s ≈43 s. Keep the real 120 s abort and 30 s judge checks in full runs; deterministic clock tests alone could miss broken cancellation.
- **W01-DT-01:** remove the outer pre-clear quiet window only if clearing the port log cannot trigger work and the previous post-call drain is proven; 48 × 0.7 ≈34 s. Alternative: move 40 of 48 argument cells to direct port tests (~84 s of waits), retain each tool, allow/refuse, epoch and held-call wiring live. Not additive; delayed sends must still fail.
- **C05:** replace sleeps only with a durable copy/turn-complete barrier plus a negative late-send check. Replacing eight of ten saves up to 20 s. T `retire`: skip the extra poll after acknowledged reset if quiet still catches late events (0.1 s/row). Never just shorten negative assertions.
- **Share last:** `review-findings` + `review-locale` use the default shared world. Only combine registrations in one process if reset also proves clean store, locale, notices, cards and sessions in both orders. One avoided start ~2–3 s, possibly slower wall time from lost parallelism. No daemon; keep isolated if uncertain. Never pool crash, journal, migration, config or first-install rows.
- **Keep three** per Fishball development package (`scripts/test.mjs:61`, not global: changed packages overlap; plain uses Node defaults). This Mac: 64 GiB, 20 CPUs, 38% reported free but 13.5 GiB swap used; sample `/usr/bin/time -l` peaks ~319–424 MiB, not aggregate tree RSS. Four lanes save at most 25% under ideal balance, nothing on a single long file. No safety evidence under concurrent load; require a quiet-machine trial measuring combined RSS, swap growth, timeouts and flakiness before any increase.
