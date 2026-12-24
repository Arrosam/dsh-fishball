# fishball-integration-core-ui

Integration tests (private, never shipped) for **fishball-core with fishball-ui**. fishball-ui is core's
`./ui/` component: its own package and manifest, but its rows live in core's `cordis.patch.yml` and DSH loads
it from core's folder. So whatever fishball-ui looks like in a DSH is decided by the two packages together.

Integrates: fishball-core, fishball-ui, fishball-shared (by name: `fishball-test-helpers/packages`,
`exportPath`, `createRequire` from this package; never a folder string).

## Run

**Release only** — never during development; see [TESTING.md](<../../../TESTING.md>). Run it with the
release tests, from the repository root (the booted rows take several minutes):

```bash
npm run test:release -- --component=dsh-fishball --only=fishball-integration-core-ui
```

## Cases

| entry | level | ids | what |
|---|---|---|---|
| `patch.test.mjs` ([patch/](<tests/patch/cases.mjs>)) | unit / integration (DSH's patch loader, composer and Loader `interpolate`) | UI-UC-08 (UI-BVA-01, UI-DT-01 rows), UI-EP-03 (startedBundles × HMR), UI-UC-06, UI-DT-01 composed (NOCORE-ARCH), UI-EP-02 reverse, UI-UC-07 E1 | core's patch inserts fishball-ui's component rows (path rows into ./ui/) and its 8 UI guard rows as bare `{id, disabled: true}` in order; composed by DSH; core never names fishball-ui; ui-seam equals core's contracts; core's client loads only its own chunks |
| `notice.test.mjs` ([notice/](<tests/notice/cases.mjs>)) | integration (DSH's composer and Loader `interpolate`) | EFIX3-UI-SHAPE-01, EFIX3-UI-DT-01 / EP-01 / EP-02, NOCORE-NOTICE, EFIX3-UI-OWNER-01 | DSH's Preview Notice only when a patch file of the launch is the instance's own launch file: the shared launch table (EP, BVA) × started bundles; the owner layer wins |
| `asks.test.mjs` ([asks/](<tests/asks/cases.mjs>)) | component (scripted page) | ASK-UI-01 (6), ASK-UC-04 main 1/2 | Fishball's own question cards on the `asks` topic drawn by fishball-ui's dock; markup (inert tag names) as text; the removed permission AskCard shape draws nothing; client.asks.js is a chunk of fishball-ui's client |
| `entries.test.mjs` ([entries/](<tests/entries/cases.mjs>)) | component (scripted page, both clients) | SET3-UC-07, SET3-BVA-03, SET3-DT-02/03/04, SET3-UC-08, SET3-EP-05, SET3-ST-04, SET3-UC-10, UIPF-ENTRY-EP-01/ST-01 | fishball-ui's two header entries open core's settings page and DSH's Settings launcher; `#view=settings` and the session mark; icon-only buttons with Tooltips in en/zh |
| `system.test.mjs` ([system/](<tests/system/facts.mjs>)) | system (one booted DSH) | UI-UC-01 (MODEL-SYS-01), EFIX3-UI-SYS-01, PLAT-DT-02 (WIRE-SYS SHELVE), WIRE-SYS, STRIP-SYS-01, STRIP-DT-02, MODEL-ST-03 | composition (rows, boot graph, Recommended route, service shape, status, manager tools) and the model dialog / strip (first SSE frame, per-target Connect, core switched off live) |
| `sessions-watch.test.mjs` ([sessions-watch/](<tests/sessions-watch/cases.mjs>)) | system (booted DSH + fake target) | SESSIONS-WATCH SYS S1–S4 | the §35 watch over one real interval: no read without a page, a read at once on open, a self-started session in ui.targets and the strip topic, gone, reads stop (≈45 s of interval sleeps: select it apart) |
| `guards.test.mjs` ([guards/](<tests/guards/scenarios.mjs>)) | system (booted DSHs, stand-in bundles in [fixtures/](<tests/fixtures/README.md>)) | PLAT-DT-04 rules 1–6, PLAT-UC-04 main/A1/A2/E1/post, UIM-DT-01 9/10b/all rows | one set of worlds read by three areas: reorder (guards/reorder.mjs), owner policy and core off (guards/owner.mjs), controller sessions (guards/sessions.mjs) |
| `oracles.test.mjs` | unit (no DSH) | — | the suite's own pass conditions: a missing row is never off or on, the empty strip, markup elements |

The default-install rows also cover [CORE-WIRE-B1](<../../docs/testing/failures.md>): with Team mode off,
DSH's registered `team_task_*` tools are not model-reachable.

Techniques: EP, BVA, DT, ST, UC as each file's header states. Observation: DSH's own loader, settings, plugin
manager, credential and session services; core's published `fishballInstance` / `fishballStatus` and
contracts; the profile manifest and reorder record; owner routes; the page's boot graph; the scripted model. This
package's world ops are in `tests/support/world-ext.mjs`; row states are judged by `tests/support/rows.mjs`.

The message_user page rows in Chromium (MSG-PAGE-*, MSG-PAGING-*, MSG-STREAM-*) and the child-plugins rows
(CP-R2…R5) are in [fishball-integration-page-ui](<../integration-page-ui/README.md>).
