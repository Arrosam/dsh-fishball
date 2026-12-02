# Fishball slimming plan — Step 1

Baseline: staging commit `1bd1d599`, measured in `.agents/worktrees/slim` on `chore/slim`. This is an audit and a proposal, not authorization to remove a feature or start implementing. No runtime or test sources changed.

## Baseline by package

- LOC counts physical lines (including blank lines and comments) in Git-tracked JS/MJS/CJS, JSX/TS/TSX, Vue, CSS, Python and shell files; deepest workspace wins. Test LOC includes fixtures, helper workspaces and everything inside release-only test workspaces. Production/Tool LOC includes the root entry scripts and root tooling outside test paths. JSON/YAML, locales, Markdown, SVGs and lockfiles are excluded. Root accounting is limited to its three JS entry files, `scripts/` and `tests/`. Another **15,711 LOC** outside these package totals includes **10,567 LOC of spikes**, **1,832 LOC of lab tooling**, **1,910 LOC of component tooling** and **1,402 LOC of documentation examples**. The package total is **66,029 production/tool LOC + 158,658 test/support LOC** across **31 packages and 201 entry files** (170 non-release, 31 release-only).
- Entries use the [package runner's discovery rules](<../scripts/test-workspaces.mjs#L41-L56>), not source-level counts of calls to `test()`. Cases are Node TAP's reported test count (includes skip/TODO and can include nested cases; failed file loads can be counted as tests). Wall time includes runner/dependency/stamp checks and test worker startup. Times are single observations with some package jobs overlapping, not additive or an uncontended benchmark. No tests were run from staging.
- Node 24.22.2, `DSH_TEST_CURRENT=0.2.2-rc.3`, `FBTEST_DSH_VERSION=0.2.2-rc.3`, one SDK row. The version lookup used a temporary `versions/0.2.2-rc.3` symlink to `/Volumes/SSD1/DSH-TestLab/shared/sdk`; worktree-local dependency links used that SDK and this worktree, not staging. All package runs used their normal package runner and concurrency, with TAP. HOME, XDG homes, npm cache, test homes and temp directories were under `/tmp`; npm user config was `/dev/null`. Both `DSH_TEST_CHROME` and `FBTEST_CHROME` pointed to a nonexistent temp path: no separate browser or live-profile tests were launched. Release integrations were inventoried but not executed for Step 1 under [repo policy](<../TESTING.md#before-a-release-only>); no-suite workspaces are covered through their consumers where noted.

| Package | Production/tool LOC | Test/support LOC | Entries | TAP cases | Wall (s) | Non-pass / scope |
|---|---:|---:|---:|---:|---:|---|
| `dsh-fishball-bundle` | 1,585 | 1,455 | 4 | 115 | 42.16 | — |
| `fishball-core` | 14,917 | 28,196 | 18 | 2,003 | 489.67 | 1 failed, 1 skipped |
| `fishball-heartbeat` | 675 | 2,960 | 2 | 224 | 151.89 | — |
| `fishball-taskboard` | 4,527 | 6,827 | 18 | 1,291 | 616.19 | 13 skipped |
| `fishball-consultant` | 374 | 1,041 | 8 | 74 | 0.29 | — |
| `fishball-amenities` | 288 | 1,779 | 3 | 138 | 1.40 | 12 skipped |
| `fishball-shared` | 360 | 1,044 | 3 | 154 | 0.34 | — |
| `fishball-test-helpers` | 0 | 9,751 | 11 | 155 | 2.39 | 2 skipped |
| `fishball-integration-amenities` | 0 | 608 | 2 | — | — | Release-only; not run |
| `fishball-integration-core-ui` | 0 | 1,578 | 5 | — | — | Release-only; not run |
| `fishball-integration-page-stream` | 0 | 855 | 2 | — | — | Release-only; not run |
| `fishball-integration-page-ui` | 0 | 2,561 | 6 | — | — | Release-only; not run |
| `fishball-integration-release` | 0 | 1,422 | 2 | — | — | Release-only; not run |
| `fishball-ui` | 2,910 | 13,067 | 10 | 870 | 4.04 | 129 skipped |
| `fishball-child-plugins` | 158 | 0 | 0 | — | — | No entry files |
| `fishball-page` | 1,390 | 0 | 0 | — | — | No entry files |
| `fishball-recommend-plugins` | 383 | 0 | 0 | — | — | No entry files |
| `dsh-agent-connector` | 23,359 | 50,336 | 35 | 4,533 | 537.76 | 225 skipped, 387 TODO |
| `dsh-connector-adapter` | 1,274 | 4,214 | 3 | 295 | 145.72 | — |
| `dsh-connector-shared` | 318 | 796 | 2 | 219 | 1.42 | — |
| `dsh-connector-test-helpers` | 0 | 5,768 | 2 | 19 | 0.51 | — |
| `dsh-connector-integration-watchdog` | 0 | 604 | 1 | — | — | Release-only; not run |
| `dsh-connector-integration-package-icons` | 0 | 552 | 1 | — | — | Release-only; not run |
| `dsh-connector-amenities` | 443 | 1,080 | 1 | 91 | 1.18 | — |
| `dsh-connector-watchdog` | 931 | 1,079 | 3 | 71 | 0.60 | — |
| `dsh-instance` | 12,137 | 16,222 | 47 | 1,271 | 55.21 | — |
| `@dsh-instance/test-helpers` | 0 | 1,819 | 0 | — | — | No entry files |
| `@dsh-instance/integration-connector` | 0 | 377 | 2 | — | — | Release-only; not run |
| `@dsh-instance/integration-fishball-core` | 0 | 381 | 3 | — | — | Release-only; not run |
| `@dsh-instance/integration-hosted-child` | 0 | 1,676 | 4 | — | — | Release-only; not run |
| `@dsh-instance/integration-release` | 0 | 610 | 3 | — | — | Release-only; not run |

### Where the time goes

The 16 package runs reported **11,523 cases**: 10,753 passed, 1 failed, 382 skipped and 387 TODO. These are Node test records, not a count of unique behaviour contracts.

The two largest test trees, Connector and Core, account for **78,532 test/support LOC** (49.5% of the package total). They are also expensive: **537.76 s** and **489.67 s** respectively in these runs. Connector's 4,533 reported rows include **387 TODOs** and **225 skips**; the TODO-only suites are the first 72 to retire, not 72 covered behaviours. Triage the other TODOs separately: some are cross-layer pointers (e.g. [pair discovery and refusal rows](<../dsh-connector/packages/dsh-connector/tests/pairs/cases.mjs#L328-L340>)), others may still be uncovered. Core had **one baseline failure**: `MGR-QUESTION`, two queued answers not both listed after a clean restart. Do not merge away the recovery oracle; reproduce separately without benchmark contention before assessing a slimming patch against it.

Taskboard had the longest measured wall (**616.19 s**); leave that opportunity to v2. Adapter is the cleanest targeted runtime pilot outside Taskboard: **145.72 s** wall, with three timeout cases accounting for about **122 s** of case elapsed time.

Examples of slow TAP tests (nested cases and their parents can overlap, so these times are not additive):

| Package | Slow cases and elapsed seconds | Action |
|---|---|---|
| Connector | Succession pre-commit sweep (34.39), security cap+1 (29.86), post-commit sweep (21.27) | Separate pre-/post-commit persistence outcomes. Group fault injection by actual commit boundary only after verifying distinct cleanup; keep one real refusal at the published cap. |
| Core | Manager reminder tools visible (26.21), schedule bytes above bound (13.35), same event ID across two targets (13.03) | Test catalogue availability once on the mounted manager; reduce world setup for byte limits, retain a durable acceptance/refusal and restart trajectory; keep target-scoped dedup. |
| Heartbeat | Cause/compaction incident with restart (5.77), same incident without restart (5.56) | Preserve both lifecycle outcomes; move pure classification rows to the cheap boundary before considering changes to the two incident tests. |
| Instance | Native preflight tree/manifest limits (8.10; includes 7.92 child case), shutdown where child never exits gracefully (3.98) | Retain total-budget and escalation behaviour; check whether synthetic tree setup can be reused safely. |
| Connector Adapter | Scheduled refresh timeout/retry (62.37), OAuth refresh deadline (30.03), OAuth code exchange deadline (30.03) | Keep separate outcomes. If a controllable clock or deadline dependency works with the existing transport tests, exercise all three without real-time waits; retain the nominal 30 s default check and the no-early-retry, credential and attempt-state oracles. |
| Taskboard (deferred) | Owner reopen, 1 s routine (12.28), owner reopen with open gates (12.27), todo timer (11.81) | Baseline only; no v1 edits. |
| Fishball UI (non-browser) | Native answer registry join/disposal (0.11), card undo (0.08) | Low wall cost with browser rows skipped; prioritize LOC/clarity over runtime cuts here. |
| Root | Fake staged → pending → resume publication (2.67) | Speed up synthetic package staging, not the dependency ordering or resume assertions. |

To repeat the baseline, from the slim worktree link SDK dependencies and workspace packages locally (never link a workspace back to staging). Set a new temp HOME, XDG roots, npm cache and TMPDIR; set `FBTEST_DSH_DATA` to an empty temp directory, `DSH_TEST_VERSIONS_DIR` and `FBTEST_DSH_VERSIONS` to the temporary versions parent noted above, both current-version variables to rc.3, `DSH_TEST_MATRIX` empty and both browser overrides to a nonexistent temp path. Run `node scripts/test.mjs <package> -- --test-reporter=tap` under a wall timer. The runner adds per-run isolated homes. The local raw logs for this audit are under `/tmp/dsh-slim-baseline`; they are not committed.

## What to cut, in order

### 1. Stop running historical placeholders; remove unsupported SDK-only code

- Archive the 72 `it.todo` registrations in Connector's [W0 feasibility](<https://github.com/Arrosam/dsh-fishball/blob/1bd1d599/dsh-connector/packages/dsh-connector/tests/instance-ext/mcp-feasibility.test.mjs>) and [K1 feasibility](<https://github.com/Arrosam/dsh-fishball/blob/1bd1d599/dsh-connector/packages/dsh-connector/tests/instance-ext/k1.test.mjs>) entries, together with their [catalog](<https://github.com/Arrosam/dsh-fishball/blob/1bd1d599/dsh-connector/packages/dsh-connector/tests/instance-ext/mcp-w0-cases.spec.mjs>); 2 entries and ~287 active test LOC. Preserve unresolved obligations in the existing design record, with explicit mappings for the [inventory checker](<../dsh-connector/scripts/inventory-check.mjs#L53-L69>). This drops reported rows, not runtime coverage, and should save little time.
- Confirm `agent.model.select` on rc.3, then remove Watchdog's [legacy model-selection hook](<../amenities/watchdog/src/model.js#L87-L133>) and its [legacy-only assertions](<../amenities/watchdog/tests/model.test.mjs#L90-L142>), after covering unchanged resume selection, live switching and clearing reasoning effort on the supported path; keep direct success/refusal and no-default-fallback behaviour. Confirm `state()` on rc.3 before removing Connector's [0.2.1 session-state fallback](<../dsh-connector/packages/dsh-connector/src/domain/session-port.js#L255-L297>); preserve independent running-child counting and passive history. Estimate ~60–70 production LOC and ~60 test LOC. Do **not** drop protocol or persisted-data compatibility on the basis of the SDK floor.
- The old **fishball-board** package and its package suites are already gone (`94dac311`); no savings to claim. Instance's [retired-board placement cases](<../dsh-fishball-instance/packages/dsh-instance/tests/placement/live.test.mjs#L260-L320>) test current upgrade cleanup, not board behaviour. Retain managed cleanup across restart, unrelated and near-miss preservation, and separate filesystem safety cases for [foreign slots/link targets](<../dsh-fishball-instance/packages/dsh-instance/tests/placement/live.test.mjs#L319-L332>) and [linked vendor/refusal](<../dsh-fishball-instance/packages/dsh-instance/tests/placement/live.test.mjs#L334-L351>). Deduplicate only within a mechanism. Taskboard is a different feature. The former `ui.asks` path was removed by `fe73df66`; `c7f66639` adjusted its integration tests; preserve the visible Fishball question and no-direct-to-user guarantee, not assertions on how a removed route decoded data. OAuth MCP proxy moved out (`36a8532a`); keep the supported adapter.

### 2. Cut expensive redundant execution, not distinct outcomes

| Area | Proposed delete/merge and surviving checks | Planning target (not measured savings) |
|---|---|---|
| Connector Adapter (first runtime pilot) | In [OAuth client cases](<../dsh-connector/packages/dsh-connector-adapter/tests/oauth-client/oauth-client.test.mjs>) and [adapter lifecycle cases](<../dsh-connector/packages/dsh-connector-adapter/tests/adapter/cases.mjs>), shorten wall-clock waits using existing fake-time support where viable; otherwise inject a test-only clock at the deadline boundary. Preserve refresh vs exchange vs retry (and one representative real cancellation check). | Target 60–110 s lower wall of 145.72 s, **no** intended case loss. Validate measured savings separately. |
| Connector (next) | In [hosted](<../dsh-connector/packages/dsh-connector/tests/hosted/hosted.test.mjs>), [routing](<../dsh-connector/packages/dsh-connector/tests/routing/routing.test.mjs>), [MCP tools](<../dsh-connector/packages/dsh-connector/tests/mcp-tools/mcp-tools.test.mjs>) and [wire](<../dsh-connector/packages/dsh-connector/tests/wire/wire.test.mjs>), audit repeated worlds for refusal, succession and reachability. Keep one live crossing per distinct lifecycle transition and one per transport; run the remaining equivalence/boundary matrix on the smallest public contract. Check the ordered catalogue once at schema export and keep one independent discovery/dispatch test; do not collapse the schema and dispatch oracles. Remove repeated UI draw/shell assertions on the same unchanged disabled/empty state; keep distinct focus, disposal, origin and frame behaviours. | Pilot each cluster; target 10–20% fewer executable rows and 15–25% lower non-browser wall if repeated boots dominate. 72 TODOs are additional and excluded from that executable target. |
| Fishball Core and UI | In [Core events](<../dsh-fishball/packages/core/tests/events.test.mjs>) coalesce 19/20/21 wake-buffer rows into one boundary trajectory if they can prove below-limit, exact flush, rollover and silent exclusions without mutual masking; otherwise keep the matrix in a fake-clock harness plus one host wiring case. Reduce repeated boot/state assertions between [contracts](<../dsh-fishball/packages/core/tests/contracts.test.mjs>), [wire](<../dsh-fishball/packages/core/tests/wire.test.mjs>) and service-specific suites only when input, output, side effects and failure match. For [question cards](<../dsh-fishball/packages/core/ui/tests/question-cards.test.mjs>), merge multiple render-only assertions per identical state; keep undo, failed send, retry/re-adoption and accessible action assertions separate. | Target 10–20% fewer executable rows and 15–25% lower Core wall if repeated boots dominate. No significant wall savings projected for the 4.04 s non-browser UI run. |
| Instance, Heartbeat and smaller packages | Use [Instance update polling](<../dsh-fishball-instance/packages/dsh-instance/tests/child-plugin-updates/updates-poll.test.mjs>) instead of duplicate idle/staged no-poll rows in [updates tab](<../dsh-fishball-instance/packages/dsh-instance/tests/child-plugin-updates/updates-tab.test.mjs#L176-L189>); keep progress, staged copy and mounting while a check/job is already running (click-to-start is not equivalent). Extract fixture builders for repeated [marker-absent setup](<../dsh-fishball-instance/packages/dsh-instance/tests/onboarding/host.test.mjs#L97-L149>) and [saved-selection re-entry](<../dsh-fishball-instance/packages/dsh-instance/tests/onboarding/ui.test.mjs#L375-L466>). For [Heartbeat](<../amenities/heartbeat/tests/heartbeat.test.mjs>), use one live wiring example per independent effect and keep clock and compact/refusal decision tables on a cheaper boundary. In [Consultant constants](<https://github.com/Arrosam/dsh-fishball/blob/1bd1d599/amenities/consultant/tests/constants.test.mjs>) remove cases already proven by mounted tool or package-boundary assertions, not byte limits or visible error messages. Keep root's four entry files: they test different contracts. If fake-publish fixture building dominates, reuse immutable tarball fixtures rather than dropping dependency-resume cases. | 80–150 initial Instance test LOC; aim for 10–20% lower Heartbeat wall. Do not count retiring an SDK matrix row: only rc.3 is registered today despite the old wording in TESTING. |

**Budget for follow-up, not a deletion quota:** Aim for ~10–20% fewer executable cases in the Connector/Core/UI pilot, and ~3k–8k fewer test/support LOC overall if the repeated fixture worlds and cases can be consolidated (about 2–5% of package test/support LOC). The proposed runtime targets are per package, not summed seconds. Separately, ~0.6k–0.9k production/tool LOC is plausible from compatibility/dead-code and release tooling, plus up to ~7k–10k non-shipped archival LOC. The larger estimates depend on an explicit case mapping and before/after measurements; confirmed near-term deletions are much smaller. Do not claim shipped-byte savings from fewer tests, archives, or generated copies.

### 3. Reuse helpers or archive genuinely unused code

- Three identical scratch-directory helpers: [amenities](<../amenities/fishball-amenities/tests/support/temp.mjs>), [integration amenities](<../dsh-fishball/packages/integration-amenities/tests/support/temp.mjs>) and [integration release](<../dsh-fishball/packages/integration-release/tests/support/temp.mjs>). Route through the existing declared Fishball helper package after checking cleanup semantics. Likewise inspect duplicated fixture boot/wait scaffolding in [adapter](<../dsh-connector/packages/dsh-connector-adapter/tests/live-config/world.mjs>), [Watchdog](<../amenities/watchdog/tests/live-config/world.mjs>) and [Connector shared](<../dsh-connector/packages/dsh-connector-shared/tests/live-settings/world.mjs>); share setup only, not differing readiness oracles.
- The [Connector host classifier](<../dsh-connector/packages/dsh-connector-shared/request-host.js>) and [Instance copy](<../dsh-fishball-instance/packages/dsh-instance/src/lib/request-host.js>) are byte-identical. Do not add a shipped dependency merely to save a few lines; either make ownership explicit with a parity check or share only after release-boundary review. Similarly, nine MCP-schema and six tool modules match byte-for-byte between [Connector's schema](<../dsh-connector/packages/dsh-connector/mcp-schema/index.js>), its [tools](<../dsh-connector/packages/dsh-connector/tools/index.js>) and [Fishball's vendored test contract](<../dsh-fishball/packages/test-helpers/connector-contract/mcp-schema/index.js>). This is a dependency boundary, not proof that both copies can be deleted. Consider a declared test-only contract artifact with an independent wire oracle; no cross-workspace source imports or newly shipped test dependencies. Do not delete a fixture oracle simply because it agrees with production.
- Archive historical spike scripts from the active tree only after checking package manifests, runner/CI and doc references; retain spike conclusions and replace reproducibility links with immutable Git references. The full tracked spike pool is 10,567 source LOC, not shipped savings. Start with earlier phase smokes and their fixture-only package copies; leave V3 experiments that still serve as current design evidence until each has a stable reference. Aim for ~7k–10k archival LOC, **zero** test runtime credit. This does not require removing history.
- Check for uncalled internal definitions before deletion: Core's [target-handle decoder](<../dsh-fishball/packages/core/src/targets/keys.js#L11-L36>) and Instance's [safeSyncProfile](<../dsh-fishball-instance/packages/dsh-instance/src/lib/provider-sync.js#L43-L76>) plus test-helper [cancelOnSignal](<../dsh-fishball-instance/packages/test-helpers/src/runner.mjs#L101-L112>) and [sweepableHome](<../dsh-fishball-instance/packages/test-helpers/src/scratch.mjs#L65-L74>) (~40–50 lines altogether). Preserve emitted IDs, the active profile safety verdict and the documented [legacy placement replay](<../dsh-fishball-instance/docs/testing/regressions.md#L24-L35>). Verify rc.3 model selection on fresh/reopened sessions before removing Core's [0.2.1 shim](<../dsh-fishball/packages/core/src/manager/session.js#L537-L569>) (~25–35 lines); keep persisted history, effective model and image gating.
- Replace Recommended UI's [local primitives mock](<../dsh-fishball/packages/core/ui/tests/support/recommend-world.mjs#L74-L93>) with the existing [fakePrimitives](<../dsh-fishball/packages/test-helpers/react-shim.mjs#L223-L246>) (~20 test LOC); share umbrella test page scaffolding via declared helper exports only. [Root settings renderer](<../client.amenities.js#L183-L355>) and [Connector umbrella's renderer](<../amenities/connector-amenities/client.js#L209-L415>) duplicate model/list/scalar form mechanics; only share after proving packed delivery in both modes (~170–250 maintained lines, not necessarily shipped bytes). [Fishball umbrella's list editor](<../amenities/fishball-amenities/client.js#L113-L216>) has no served list input today but advertises future schema support, so exclude its deletion unless scalar-only scope is agreed. Keep direct per-view SSE routes as [documented](<../dsh-fishball/DESIGN.md#L460-L463>); a small encoder/abort helper is optional, not a reason to change routes.
- No tracked `.snap` corpus found. Audit inline whole-object/schema/markup or icon/text assertions instead of treating every large comparison as noise. Keep exact comparisons where the bytes/shape are the public contract (MCP wire, secret-free status/transcript, release manifest). Avoid snapshots of incidental view-node nesting, style strings or fixture field order where a role/state/action or published payload assertion proves the same thing.

### Paused branches and parallel work

| Branch at review | Reuse decision |
|---|---|
| `simplify-r2-core` (`98664d0e`) | Reference the storage read/update patterns in the small WIP patch (net −7 LOC). Do not transplant defaults, locking or malformed-record handling blindly. Verify persistent identity, target and event restart behaviour before sharing. WIP is not verified green. |
| `simplify-r2-connector` (`7a4f30c8`) | Use bounded JSON-record parsing, buffered registration and no-store response mechanics as reference (net −13 LOC). Keep status/closed-shape policy local; do not fold MCP preflight or SSE into generic buffered routes. Post-change run was interrupted. |
| `simplify-r2-connector-ui` (`a62eb12c`) | Salvage `8ec00247` and the pack-related part of `a62eb12c` as a separately reviewed release-tools cleanup (~500 net LOC before rebasing). The three release stage/tools/offline-store implementations are exact copies at baseline. Do not import retired test wrappers or bundle unrelated UI changes: `3c37dc00` frame cleanup saves one net line and `d4523816` amenities rendering adds two. Final combined branch is not verified green; respect current chunk stamps and keep archive/dry-pack checks. |
| `simplify-r2-fishball-ui` (`3f47509d`) | Already an ancestor of baseline; sidebar view-line sharing is already present. No reapplication and no savings to claim. |
| `feat/mail-triage` | Keep out of slim. In particular, do not duplicate or pre-empt the branch's reminder-schedule/shared wall-clock extraction; coordinate before changing those files or workspace membership. |
| `feat/taskboard-v2` | Measure v1, defer all internal changes and do not move its tests/fixtures. Retain existing packaging, owner permissions and wake contracts in any cross-component test edits. Revisit with v2 owner once the replacement contract lands. |

## Minimum retained black-box coverage

| Boundary | Minimum observable scenarios to retain |
|---|---|
| Connector (MCP, OAuth, hosting) | Discovery and closed schemas; admitted calls and structured refusals with no mutation; wrong/dead principal and pair-only visibility; token grant/revoke and expiry; owner consent and refusal; session start, hand-over/take-back, routing, offer answer/expiry, successor revision and stale-answer rejection; durable mailbox sequence, reconnect and redelivery/ack without losing or applying an event twice; no secret leaks. Retain independent wire vs domain checks. Owner API: invalid/non-record and exact/over-limit UTF-8 bodies, correct status and no-store, secret visible on creation only, SSE initial/current frames and cancellation. |
| Fishball Core | Pair/reconnect and epoch isolation; listener dispatch/routing, silence and wake caps; reminder lifecycle and restart; durable target/identity and event dedup/recovery; ask single/multi-select, edit/answer/deny/cancel, failed send/retry and stale/late reply; request-bound approval cannot bypass the high-risk gate; managed requests go through Fishball, not directly to the owner. Keep bridge, persona/skills, package surface and plugin projection coverage where they cross distinct contracts. |
| Fishball UI and nested UI packages | Settings/status, pairing consent and locale, recommendation order and install/open, page readiness/empty/error, keyboard/focus and actionable cards, draft/undo/send/re-adoption, child plugins and taskboard summary. Page multiplexes one stream with initial frames and suppresses unchanged repeats; per-view clients still get their documented shapes. Abort/unmount stops subscriptions. Keep release composition across Core/UI and BrowserSkill checks for real layout. |
| Adapter and Watchdog | Adapter discovery, consent/sign-in, refusal, live config and refresh once without reconnecting the child; only permitted grant data is persisted (mode 0600), never leaked into status/config/logs/transcript. Watchdog: first permission is supervised without a manager offer, late briefing does not claim old offers, pause/resume/restart timers, failure is fail-closed, drift stops and notifies, no default-model fallback. |
| Instance | Allowlisted loopback readiness only after child services/listener ready; stop/restart/HMR has no overlapping owner, late ready cannot revive a stopped child, recovery after failures. Config/placement and retirement, child environment and private modes, credential-safe provider sync and redaction; onboarding retains valid choices across reload/refusal and completion wins races. Updates check eligibility, coalesce, apply in order, stop on first error, distinguish verified rollback from recovery-required, poll only while active without accepting stale state; confirmed restart once. |
| Amenities and shared packages | Configure pages only for served rows, scalar save/discard/reset, list validation and draft preservation on refusal, model catalog outage does not disable other settings. Heartbeat off when required timers absent, resets/rearms on real turns, live changes and lateness limits; Consultant advisory-only with bounded inputs and exactly-once subagent disposal. Keep Taskboard's existing owner permissions, lifecycle, no todo wake and exactly one owner Reopen wake as-is. Test redaction and public config merge/refusal in shared libraries. |
| Root/build/release | Deepest-package routing, rename ownership, integration exclusion and shared-impact reporting; declared/public workspace imports only; chunk-only edits publish new asset revisions; pack/install contains the right exports, files, locale, SDK range and no private tests or secrets. Preserve fake-publish dependency ordering, mismatched registry bytes refusal, pending/resume and failure distinctions. Keep release-only integration coverage for hosted child and Core/Connector compositions, first-turn supervision, icons, page streams and native UI. |

## Execution and acceptance

1. Before each cut make an old-case-ID → surviving test and observable outcome map. Keep separate equivalence classes, threshold edges, decision branches and state/race outcomes; use a fast boundary test when removing repeated live setup and keep at least one end-to-end wiring case. Update inventory references with reasons; do not mask baseline failures, drop unique SDK compatibility or confuse a skipped test with a pass. Review replacements independently from requirements.
2. Commit historical removals, per-package test coalescing and production/tooling changes separately. Preview `npm run test:changed -- --list`, then run affected package(s) in isolated homes. For savings, compare pre/post one package at a time with matching SDK, scope, browser policy, and concurrency; use three runs and report median wall, entries, executable cases and LOC. No merging, publishing or pushes as part of this step. Leave release-only suites as release gates and any real layout checks to BrowserSkill on a coordinated isolated slot.
3. Step 1 ended at `db7a6954`. The accepted follow-up targets roughly half the executable cases outside Taskboard and mail triage, removes all 387 TODO registrations, reduces duplicated/dead code and substitutes controlled clocks for test waits where possible. The removals ledger below records what actually changed; targets are not results.

## Follow-up: changes and removals ledger

### Release tooling (not shipped production LOC)

Reused the staging/document and packing portions of `8ec00247` and `a62eb12c`, without the WIP legacy-runner changes. Net −500 tooling LOC, no cases removed. All three CLI usage and missing-release refusal paths checked; generated install/publish documentation and standalone offline-store helper matched baseline bytes for all components. The isolated root suite passed (115 cases). No release integration, package build or publishing was performed for this tooling check.

### Connector — TODO registrations

All 387 registrations below were TODO placeholders with no executable assertion. **Disposition for each: no coverage to retain**. Removing a placeholder does not retire a supported contract or establish that its described behaviour is covered. The independent executable checks and historical design requirements remain. Exact baseline TAP titles (one per registration):

```text
PLAT-EP-02 row 4a [SDK 0.2.2-rc.3] session_read / sessions_list of a session another principal manages → forbidden / omitted — TODO C-TOOLS (core tools over MCP)
PLAT-EP-02 row 5 [SDK 0.2.2-rc.3] any refusal over MCP: isError true, structuredContent and the same JSON as a text block — TODO C-TOOLS (core tools over MCP)
PLAT-EP-02 row 6 [SDK 0.2.2-rc.3] any success over MCP: isError false, structuredContent plus the same JSON as text — TODO C-TOOLS (core tools over MCP)
WATCH-UC-03 row E1 [SDK 0.2.2-rc.3] a tools/call to each removed watch tool → the MCP "unknown tool" error — TODO C-TOOLS (core tools over MCP)
WATCH-UC-01 row E1 [SDK 0.2.2-rc.3] session_start with notifyWhenFinished over MCP → isError, invalid-arguments, nothing started — TODO C-ROUTE (recipients, watching is managing)
WATCH-ST-01 row 1–8 [SDK 0.2.2-rc.3] watch follows management (start, hand over, release, take back, revoke, succession) — TODO C-ROUTE (recipients, watching is managing)
AUTH-UC-02 row 1–6 [SDK 0.2.2-rc.3] first authentication and pair over HTTP and MCP (401 challenge, metadata, pair-only token, pair, full power) — TODO C-PAIR (pair store, pair / set_name, names)
AUTH-UC-02 row E1–E3 [SDK 0.2.2-rc.3] no id → invalid_client; pair race → one binds; session_start before pair → 403 not-paired — TODO C-PAIR (pair store, pair / set_name, names)
AUTH-EP-01 row 1–11 [SDK 0.2.2-rc.3] token endpoint request classes over HTTP (basic, post, grants, resource, query secret, no auth) — TODO C-OAUTH (token endpoint, access tokens, 401s)
AUTH-EP-02 row 1–14 [SDK 0.2.2-rc.3] bearer value classes at the MCP endpoint (401s byte-identical, query tokens refused) — TODO C-HTTP (MCP route, check order, limits)
AUTH-UC-08 row main, A1, A2, E1 [SDK 0.2.2-rc.3] the stock ClientCredentialsProvider end to end; issuer pinning; per-host issuer; audience — TODO C-OAUTH (token endpoint, access tokens, 401s)
AUTH-EP-03 row 1–9 [SDK 0.2.2-rc.3] id classes at the token endpoint (invalid_client), case sensitivity, id-taken, one principal — TODO C-OAUTH (token endpoint, access tokens, 401s)
AUTH-BVA-01 row 1–8 [SDK 0.2.2-rc.3] requests at t0 … t0 + 3601 with a fake clock; re-authentication at expiry; no extension by use — TODO C-OAUTH (token endpoint, access tokens, 401s)
AUTH-BVA-05 row 1–5 [SDK 0.2.2-rc.3] lastSeenAt at 0 / 59 / 60 s after the last write, after pairing, on a 401 — TODO C-PAIR (pair store, pair / set_name, names)
AUTH-BVA-06 row 1–5, 7 [SDK 0.2.2-rc.3] 1, 2, LIMIT, LIMIT + 1 requests per window; the next window; authorization_code counted alike — TODO C-OAUTH (token endpoint, access tokens, 401s)
AUTH-EP-05 row 1–6 [SDK 0.2.2-rc.3] uniform invalid_client on failures; 100 failures; constant-time comparator — TODO C-OAUTH (token endpoint, access tokens, 401s)
AUTH-UC-12 row main 1–5 [SDK 0.2.2-rc.3] a dsh-mcp-client row authorizes through the adapter and refreshes single-flight across lifetimes — TODO C-MCP-ADAPTER (provisional on spike V3-S7c)
AUTH-UC-12 row A1–A2 [SDK 0.2.2-rc.3] connector restart and DSH N restart: refresh with the persisted refresh token, no browser step — TODO C-MCP-ADAPTER (provisional on spike V3-S7c)
AUTH-UC-12 row E1–E3 [SDK 0.2.2-rc.3] entry disabled → invalid_grant reported once; cancel; adapter disabled — TODO C-MCP-ADAPTER (provisional on spike V3-S7c)
AUTH-UC-12 row post [SDK 0.2.2-rc.3] only standard OAuth at M; no token or verifier in N's row config, logs or pages; no host patch — TODO C-MCP-ADAPTER (provisional on spike V3-S7c)
AUTH-ST-06 row 1–4 [SDK 0.2.2-rc.3] Unauthorized → Authorizing → Connected; wrong iss or state; access_denied — TODO C-MCP-ADAPTER (provisional on spike V3-S7c)
AUTH-ST-06 row 5–9 [SDK 0.2.2-rc.3] Connected → Refreshing (single-flight) → Connected / NeedsAuthorization; 401 after a connector restart — TODO C-MCP-ADAPTER (provisional on spike V3-S7c)
AUTH-ST-06 row 10 [SDK 0.2.2-rc.3] adapter disabled → Stopped; nothing written to the row config — TODO C-MCP-ADAPTER (provisional on spike V3-S7c)
NAME-BVA-01 row 1–10 [SDK 0.2.2-rc.3] name lengths 0, 1, 2, 63, 64, 65 and the normalisation edges (trim, inner runs, NFD → NFC) — TODO C-PAIR (pair store, pair / set_name, names)
NAME-EP-01 row 1–12 [SDK 0.2.2-rc.3] name normalisation and validity classes through set_name / pair — TODO C-PAIR (pair store, pair / set_name, names)
NAME-DT-01 row 1–5 [SDK 0.2.2-rc.3] pair({name?}) outcomes over MCP — TODO C-PAIR (pair store, pair / set_name, names)
EVT-BVA-01 row 1–7 [SDK 0.2.2-rc.3] poll pages of 0, 1, LIMIT, LIMIT + 1 events; limit 0 and LIMIT + 1; order — TODO C-MAILBOX (ledger, inbox_poll / inbox_ack)
EVT-BVA-02 row 1–4 [SDK 0.2.2-rc.3] max − 1, max, a handover at max, max then one acked — TODO C-MAILBOX (ledger, inbox_poll / inbox_ack)
EVT-EP-02 row 1–8 [SDK 0.2.2-rc.3] mailbox access by pair; foreign ack; wrong digest; summary only; no answer authority from an ack — TODO C-MAILBOX (ledger, inbox_poll / inbox_ack)
EVT-ST-01 row 1–9 [SDK 0.2.2-rc.3] one mailbox event: commit, poll, ack, retire, hold 30 days, drop, re-enable — TODO C-MAILBOX (ledger, inbox_poll / inbox_ack)
EVT-EP-01 row 1–16 [SDK 0.2.2-rc.3] event types and their one recipient — TODO C-ROUTE (recipients, watching is managing)
EVT-DT-02 row 7 [SDK 0.2.2-rc.3] a negative interception priority (K) — TODO K3 (fishballInstance.events.intercept freeze) and F-INTERCEPT
PLAT-UC-01 row main, E1–E6 [SDK 0.2.2-rc.3] 2026-07-28 client flow; initialize, old version, GET/DELETE, resources/subscribe, Mcp-Session-Id, header mismatch — TODO C-HTTP (MCP route, check order, limits)
PLAT-BVA-02 row 1–4 [SDK 0.2.2-rc.3] body limit − 1, limit, limit + 1 (413 structured); in-flight max + 1 (429 structured) — TODO C-HTTP (MCP route, check order, limits)
PLAT-UC-03 row main, A1, E1, E2 [SDK 0.2.2-rc.3] message_agent routing: a managed session's message to its manager; not-managed otherwise — TODO C-ROUTE (recipients, watching is managing)
PLAT-BVA-01 row 1–3 [SDK 0.2.2-rc.3] board done-item visibility at 29 d 23:59:59, 30 d, 30 d + 1 s (fake clock) — TODO FEAT-PEERS (board retention)
PLAT-DT-02 row 1–4 [SDK 0.2.2-rc.3] standalone set completeness — TODO F-STATUS (core status, plugin-set completeness)
K1b-UC-01 row PLAT-EP-01 1–6 [SDK 0.2.2-rc.3] one MCP request through check → bearer → admit: 405, 403, 401 (beats 413), 413, 400 -32022, dispatched — TODO C-HTTP (RequestGate implementation on the MCP route)
K1b-UC-01 row PLAT-UC-01 E3 [SDK 0.2.2-rc.3] GET and DELETE on the MCP endpoint: 405 with no body and Allow: POST — TODO C-HTTP (RequestGate implementation on the MCP route)
K1b-DT-05 row 1–4 [SDK 0.2.2-rc.3] check per surface: foreign Host (AUTH-EP-09 row 5) → 403; present Origin → 403 on mcp/token, own origin passes on approval; non-loopback http listener → 503 {error: insecure-listener}; an unlisted path skips only 405 — TODO C-HTTP (RequestGate implementation on the MCP route)
K1b-BVA-02 row PLAT-BVA-02 1–4 [SDK 0.2.2-rc.3] admit on mcp: bodyBytes = limit − 1 and limit pass, limit + 1 → 413; in-flight = max then one more → 429 Retry-After 1; counted per entryKey, a pair-only caller included — TODO C-HTTP (RequestGate implementation on the MCP route)
K1b-ST-02 row 1–3 [SDK 0.2.2-rc.3] an in-flight slot: taken by a pass, freed by done(); a listen stream frees it once open; a refusal takes none — TODO C-HTTP (RequestGate implementation on the MCP route)
K1c-EP-10 row 1 [SDK 0.2.2-rc.3] core carries no generated schema — TODO moved with fishball-core to the dsh-fishball repository (repo split 6b7c53bf)
K1-MULTI-EP-06 row behaviour [SDK 0.2.2-rc.3] serverInfo.name is approval.dshName verbatim (non-blank) or os.hostname(), plus -DSH once, no title — TODO MULTI-2 (dsh-connector.mcp-http / .wire: live serverInfo name, identity resource read, resources/updated push)
K1-MULTI-EP-06 row behaviour [SDK 0.2.2-rc.3] resources/read dsh-agent://identity returns one JSON text content equal to the discovered {name, version} — TODO MULTI-2 (dsh-connector.mcp-http / .wire: live serverInfo name, identity resource read, resources/updated push)
K1-MULTI-EP-06 row behaviour [SDK 0.2.2-rc.3] a changed effective name sends notifications/resources/updated {uri: identity} to subscribed authenticated listen streams only; an unchanged one sends nothing — TODO MULTI-2 (dsh-connector.mcp-http / .wire: live serverInfo name, identity resource read, resources/updated push)
K1d-TOKEN row B1 [SDK 0.2.2-rc.3] create(label) and createHosted each generate a dsht_ value of 32 random bytes, returned once; only its SHA-256 digest is stored — TODO C-TOKENS-REVEAL (create / createHosted generate dsht_ values, digest-only records, token-duplicate)
K1d-TOKEN row B2 [SDK 0.2.2-rc.3] a save with two items of one key, or two entries of one digest, is refused token-duplicate and the previous list restored — TODO C-TOKENS-REVEAL (create / createHosted generate dsht_ values, digest-only records, token-duplicate)
K1d-TOKEN row B3 [SDK 0.2.2-rc.3] a save that adds an item with no record is refused token-duplicate (R5, decided item 9) — TODO C-TOKENS-REVEAL (create / createHosted generate dsht_ values, digest-only records, token-duplicate)
K1d-TOKEN row B4 [SDK 0.2.2-rc.3] onRevoked fires only disabled or deleted; nothing can produce value-changed, token-too-short or token-unconfigured — TODO C-TOKENS-REVEAL (create / createHosted generate dsht_ values, digest-only records, token-duplicate)
K1d-HOSTED row 8 [SDK 0.2.2-rc.3] child.d.ts retry() says Retry creates no token after a delete (R-HOST-10) — TODO K3b / I-HOST (child.d.ts retry() still says a deleted entry is replaced; host-services README names its owner)
K1d-PORTS row B1 [SDK 0.2.2-rc.3] addToken / removeToken resolve only after the save and the token registry's sync; a refused save rejects and the previous list stays — TODO C-WIRE (binds SettingsWriter and SessionNotes, W4b)
K1d-PORTS row B2 [SDK 0.2.2-rc.3] SessionNotes.system appends a system entry that starts no turn (Q2 = A) — TODO C-WIRE (binds SettingsWriter and SessionNotes, W4b)
K1d-VENDOR row 1 [SDK 0.2.2-rc.3] core carries no generated schema or generator — TODO moved with fishball-core to the dsh-fishball repository (repo split 6b7c53bf)
EXT-EP-01 row 14a [SDK 0.2.2-rc.3] a non-hint annotation key never reaches a client in tools/list — TODO C-EXT (contribution service registry: register path, namespace, list and call)
EXT-EP-01 row 11 [SDK 0.2.2-rc.3] same public name twice → tool-exists; the first stays — TODO C-EXT (contribution service registry: register path, namespace, list and call)
EXT-EP-01 row 12 [SDK 0.2.2-rc.3] derived namespace `fishball` or the connector's plugin name → namespace-reserved — TODO C-EXT (contribution service registry: register path, namespace, list and call)
EXT-EP-01 row 13 [SDK 0.2.2-rc.3] the connector unloading → registry-closed — TODO C-EXT (contribution service registry: register path, namespace, list and call)
EXT-EP-01 row 14 [SDK 0.2.2-rc.3] any refusal: nothing registered, nothing in tools/list, one log line — TODO C-EXT (contribution service registry: register path, namespace, list and call)
EXT-EP-01 row 15 [SDK 0.2.2-rc.3] the same name after dispose → registered again — TODO C-EXT (contribution service registry: register path, namespace, list and call)
EXT-EP-01 row 16 [SDK 0.2.2-rc.3] the disposer called twice → no-op — TODO C-EXT (contribution service registry: register path, namespace, list and call)
EXT-BVA-01 row 1 [SDK 0.2.2-rc.3] public name length 128 → registered (needs a namespace of 79 characters) — TODO C-EXT (contribution service registry: register path, namespace, list and call)
EXT-BVA-01 row 2 [SDK 0.2.2-rc.3] public name length 129 → tool-invalid (needs a long derived namespace) — TODO C-EXT (contribution service registry: register path, namespace, list and call)
EXT-BVA-02 row 1 [SDK 0.2.2-rc.3] payload 8191 bytes → ok — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-BVA-02 row 2 [SDK 0.2.2-rc.3] payload 8192 bytes → ok — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-BVA-02 row 3 [SDK 0.2.2-rc.3] payload 8193 bytes → payload-too-large, nothing queued — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-BVA-02 row 4 [SDK 0.2.2-rc.3] payload 2731 × € + quotes = 8195 bytes → payload-too-large — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-BVA-02 row 5 [SDK 0.2.2-rc.3] payload not JSON-serialisable (cycle, BigInt) → event-invalid — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-BVA-02 row 6 [SDK 0.2.2-rc.3] summary 499 characters → ok — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-BVA-02 row 7 [SDK 0.2.2-rc.3] summary 500 → ok — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-BVA-02 row 8 [SDK 0.2.2-rc.3] summary 501 → refused (code frozen by K2) — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-BVA-02 row 9 [SDK 0.2.2-rc.3] summary with HTML/markdown → stored as plain text (escaped or rejected, K) — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-BVA-02 row 10 [SDK 0.2.2-rc.3] event name "" or "A B" → event-invalid — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-BVA-03 row 1 [SDK 0.2.2-rc.3] 10 emits at t = 0 → all ok — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-BVA-03 row 2 [SDK 0.2.2-rc.3] 11th at t = 0 → rate-limited — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-BVA-03 row 3 [SDK 0.2.2-rc.3] after \#1, one emit at t = 2 s → ok — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-BVA-03 row 4 [SDK 0.2.2-rc.3] after \#1, one emit at t = 1.9 s → rate-limited — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-BVA-03 row 5 [SDK 0.2.2-rc.3] one emit every 2 s for 2 minutes → all ok — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-BVA-03 row 6 [SDK 0.2.2-rc.3] 31 emits spread evenly in 60 s after the burst is spent → the 31st refused — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-BVA-03 row 7 [SDK 0.2.2-rc.3] 10 to recipient A and 10 to B at t = 0 → all 20 ok — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-BVA-03 row 8 [SDK 0.2.2-rc.3] two contributors, 10 each to A at t = 0 → all 20 ok — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-BVA-03 row 9 [SDK 0.2.2-rc.3] a refused emit does not consume budget (K) — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-BVA-04 row 1 [SDK 0.2.2-rc.3] argument bytes = declared 1000 → runs — TODO C-EXT (pre/post call checks and containment over MCP)
EXT-BVA-04 row 2 [SDK 0.2.2-rc.3] argument bytes 1001 → limit-exceeded, execute not called — TODO C-EXT (pre/post call checks and containment over MCP)
EXT-BVA-04 row 4 [SDK 0.2.2-rc.3] result bytes = declared R → ok — TODO C-EXT (pre/post call checks and containment over MCP)
EXT-BVA-04 row 5 [SDK 0.2.2-rc.3] result bytes R + 1 → contributor-failed — TODO C-EXT (pre/post call checks and containment over MCP)
EXT-BVA-04 row 6 [SDK 0.2.2-rc.3] returns at T − ε → ok — TODO C-EXT (pre/post call checks and containment over MCP)
EXT-BVA-04 row 7 [SDK 0.2.2-rc.3] still running at T → contributor-failed; signal fired — TODO C-EXT (pre/post call checks and containment over MCP)
EXT-DT-01 row 1 [SDK 0.2.2-rc.3] contributor not active → contributor-unavailable — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-DT-01 row 2 [SDK 0.2.2-rc.3] name invalid → event-invalid — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-DT-01 row 3 [SDK 0.2.2-rc.3] size over → payload-too-large — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-DT-01 row 4 [SDK 0.2.2-rc.3] no recipient → no-agent — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-DT-01 row 5 [SDK 0.2.2-rc.3] rate over → rate-limited — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-DT-01 row 6 [SDK 0.2.2-rc.3] duplicate pending → duplicate — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-DT-01 row 7 [SDK 0.2.2-rc.3] queue full → queue-full — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-DT-01 row 8 [SDK 0.2.2-rc.3] all checks pass → {ok: true, eventId} — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-DT-01 row 9 [SDK 0.2.2-rc.3] same dedupeKey, earlier one acked → ok — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-DT-01 row 10 [SDK 0.2.2-rc.3] same dedupeKey from another contributor → ok — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-DT-01 row 11 [SDK 0.2.2-rc.3] connector unloading → registry-closed — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-DT-01 row all [SDK 0.2.2-rc.3] every rule returns a code, never a throw; checks in the frozen precedence order — TODO C-EXT (emit validation, limits, dedupe and fate through K1 interfaces)
EXT-UC-03 row main 1 [SDK 0.2.2-rc.3] execute throws → contributor-failed with no stack, message or path; others unaffected; one log line — TODO C-EXT (pre/post call checks and containment over MCP)
EXT-UC-03 row main 2 [SDK 0.2.2-rc.3] failures past N of M → quarantined: unlisted, list_changed, "unknown tool", emit contributor-unavailable, pending retired — TODO C-EXT (quarantine on the contributor activation)
EXT-UC-03 row main 3 [SDK 0.2.2-rc.3] disable + re-enable (or reload) → new registrations listed again — TODO C-EXT (quarantine on the contributor activation)
EXT-UC-03 row A1 [SDK 0.2.2-rc.3] emits that keep failing validation count toward the same quarantine — TODO C-EXT (quarantine on the contributor activation)
EXT-UC-03 row E1 [SDK 0.2.2-rc.3] no connector setting lifts the quarantine; no per-contributor rows in the settings form — TODO C-EXT (connector settings have no per-contributor rows; X-MATRIX checks the form on a real DSH)
K2-AMEND-1 row 4 [SDK 0.2.2-rc.3] core carries no generated schema — TODO moved with fishball-core to the dsh-fishball repository (repo split 6b7c53bf)
HAND-EP-01 row 1 [SDK 0.2.2-rc.3] a plugin in the same DSH injecting the service can call handOver / takeBack / managed / principals — TODO C-ROUTE (hand-over service behaviour: managed state, handOver / takeBack, principals, onChange)
HAND-EP-01 row 2 [SDK 0.2.2-rc.3] no MCP tool or route exposes hand-over; a `handover` tool name is an unknown tool — TODO C-ROUTE (hand-over service behaviour: managed state, handOver / takeBack, principals, onChange)
HAND-EP-01 row 3 [SDK 0.2.2-rc.3] no browser-reachable hand-over route — TODO C-ROUTE (hand-over service behaviour: managed state, handOver / takeBack, principals, onChange)
HAND-EP-01 row 4 [SDK 0.2.2-rc.3] a plugin in another DSH cannot reach it — TODO C-ROUTE (hand-over service behaviour: managed state, handOver / takeBack, principals, onChange)
HAND-EP-02 row 1 [SDK 0.2.2-rc.3] none enabled and paired → no Hand over control — TODO U-MARKS (Hand over control labels and order)
HAND-EP-02 row 2 [SDK 0.2.2-rc.3] one named online → "Hand over to Navigator", green — TODO U-MARKS (Hand over control labels and order)
HAND-EP-02 row 2a [SDK 0.2.2-rc.3] one named offline → the same button, red — TODO U-MARKS (Hand over control labels and order)
HAND-EP-02 row 3 [SDK 0.2.2-rc.3] one nameless → "Hand over to **ID:** agent-x" — TODO U-MARKS (Hand over control labels and order)
HAND-EP-02 row 3a [SDK 0.2.2-rc.3] named "ID: agent-x" by hand → plain text — TODO U-MARKS (Hand over control labels and order)
HAND-EP-02 row 4 [SDK 0.2.2-rc.3] two → "Handover to…" dropdown with lights — TODO U-MARKS (Hand over control labels and order)
HAND-EP-02 row 4a [SDK 0.2.2-rc.3] paired but disabled → not listed — TODO U-MARKS (Hand over control labels and order)
HAND-EP-02 row 4b [SDK 0.2.2-rc.3] enabled but unpaired → not listed — TODO U-MARKS (Hand over control labels and order)
HAND-EP-02 row 5 [SDK 0.2.2-rc.3] three named → dropdown in the frozen stable order — TODO U-MARKS (Hand over control labels and order)
HAND-EP-02 row 6 [SDK 0.2.2-rc.3] no "Hand over to Fishball" unless so named — TODO U-MARKS (Hand over control labels and order)
HAND-EP-02 row 7 [SDK 0.2.2-rc.3] labels from embed-UI locale files — TODO U-MARKS (Hand over control labels and order)
HAND-EP-02 row 8 [SDK 0.2.2-rc.3] markup in a name shown as text — TODO U-MARKS (Hand over control labels and order)
HAND-EP-02 row 9 [SDK 0.2.2-rc.3] every light has a text alternative — TODO U-MARKS (Hand over control labels and order)
HAND-DT-01 row 1 [SDK 0.2.2-rc.3] session unknown → unknown-session, no event — TODO C-ROUTE (hand-over service behaviour: managed state, handOver / takeBack, principals, onChange)
HAND-DT-01 row 2 [SDK 0.2.2-rc.3] no enabled, paired principal → no-agent — TODO C-ROUTE (hand-over service behaviour: managed state, handOver / takeBack, principals, onChange)
HAND-DT-01 row 3 [SDK 0.2.2-rc.3] enabled, paired, online → ok; one handover — TODO C-ROUTE (hand-over service behaviour: managed state, handOver / takeBack, principals, onChange)
HAND-DT-01 row 4 [SDK 0.2.2-rc.3] the designated Fishball → ok, no special case — TODO C-ROUTE (hand-over service behaviour: managed state, handOver / takeBack, principals, onChange)
HAND-DT-01 row 5 [SDK 0.2.2-rc.3] offline → ok; handover waits in its mailbox — TODO C-ROUTE (hand-over service behaviour: managed state, handOver / takeBack, principals, onChange)
HAND-DT-01 row 6 [SDK 0.2.2-rc.3] disabled or deleted at call time → no-agent; onChange — TODO C-ROUTE (hand-over service behaviour: managed state, handOver / takeBack, principals, onChange)
HAND-DT-01 row 7 [SDK 0.2.2-rc.3] already managed → conflict; manager unchanged — TODO C-ROUTE (hand-over service behaviour: managed state, handOver / takeBack, principals, onChange)
HAND-DT-01 row 7a [SDK 0.2.2-rc.3] enabled but unpaired → no-agent — TODO C-ROUTE (hand-over service behaviour: managed state, handOver / takeBack, principals, onChange)
HAND-DT-01 row 8 [SDK 0.2.2-rc.3] unknown principal key → refused with the frozen code — TODO C-ROUTE (hand-over service behaviour: managed state, handOver / takeBack, principals, onChange)
HAND-DT-02 row 1 [SDK 0.2.2-rc.3] managed by P after a Hand over → ok; takeback to P — TODO C-ROUTE (hand-over service behaviour: managed state, handOver / takeBack, principals, onChange)
HAND-DT-02 row 2 [SDK 0.2.2-rc.3] managed by P2 that started it → ok; takeback to P2 — TODO C-ROUTE (hand-over service behaviour: managed state, handOver / takeBack, principals, onChange)
HAND-DT-02 row 3 [SDK 0.2.2-rc.3] unmanaged → refused with the frozen code; no event — TODO C-ROUTE (hand-over service behaviour: managed state, handOver / takeBack, principals, onChange)
HAND-DT-02 row 4 [SDK 0.2.2-rc.3] unknown session → unknown-session — TODO C-ROUTE (hand-over service behaviour: managed state, handOver / takeBack, principals, onChange)
HAND-ST-01 row 5 [SDK 0.2.2-rc.3] P calls session_release → Unmanaged; whether it emits an event (K) — TODO C-TOOLS / K1 (session_release over MCP)
HAND-ST-01 row 9 [SDK 0.2.2-rc.3] Q calls session_release on P's session → refused forbidden (K) — TODO C-TOOLS / K1 (session_release over MCP)
HOST-UC-05 A1 [SDK 0.2.2-rc.3] a reference with no value reports the frozen state (token-refused or target-unset) — TODO I-HOST (dshInstanceChild locator: lifecycle codes, Retry, admission, hostname rules)
HOST-ST-01 row 1 [SDK 0.2.2-rc.3] Stopped → host app ready → Starting — TODO I-HOST (dshInstanceChild locator: lifecycle codes, Retry, admission, hostname rules)
HOST-ST-01 row 2 [SDK 0.2.2-rc.3] Starting → ready → Running, origin set — TODO I-HOST (dshInstanceChild locator: lifecycle codes, Retry, admission, hostname rules)
HOST-ST-01 row 3 [SDK 0.2.2-rc.3] incompatible member → Failed, PROFILE_INCOMPATIBLE naming it — TODO I-HOST (dshInstanceChild locator: lifecycle codes, Retry, admission, hostname rules)
HOST-ST-01 row 4 [SDK 0.2.2-rc.3] Running → crash → Failed, crash code — TODO I-HOST (dshInstanceChild locator: lifecycle codes, Retry, admission, hostname rules)
HOST-ST-01 row 5 [SDK 0.2.2-rc.3] Failed → Retry → Starting — TODO I-HOST (dshInstanceChild locator: lifecycle codes, Retry, admission, hostname rules)
HOST-ST-01 row 6 [SDK 0.2.2-rc.3] Running → restart → Starting, origin null until ready — TODO I-HOST (dshInstanceChild locator: lifecycle codes, Retry, admission, hostname rules)
HOST-ST-01 row 7 [SDK 0.2.2-rc.3] Running → host exits → Stopped — TODO I-HOST (dshInstanceChild locator: lifecycle codes, Retry, admission, hostname rules)
HOST-ST-01 row 8 [SDK 0.2.2-rc.3] core disabled → Running (no fishball-off, R-FB-10 amended by 1.39) — TODO I-HOST (dshInstanceChild locator: lifecycle codes, Retry, admission, hostname rules)
HOST-ST-01 row 9 [SDK 0.2.2-rc.3] Stopped → Retry before host ready → Stopped (K) — TODO I-HOST (dshInstanceChild locator: lifecycle codes, Retry, admission, hostname rules)
HOST-ST-01 row 10 [SDK 0.2.2-rc.3] Running → uninstall → Removed, export offered first — TODO I-HOST (dshInstanceChild locator: lifecycle codes, Retry, admission, hostname rules)
UIM-EP-02 row 5 [SDK 0.2.2-rc.3] LOCALHOST (case variant) → localhost:<child>, page loads (K: case-normalised) — TODO I-HOST (dshInstanceChild locator: lifecycle codes, Retry, admission, hostname rules)
UIM-EP-02 row 6 [SDK 0.2.2-rc.3] a ticket replayed under another loopback hostname → refused — TODO I-HOST (dshInstanceChild locator: lifecycle codes, Retry, admission, hostname rules)
UIM-UC-02 A1 [SDK 0.2.2-rc.3] the fish with no page to open: click opens nothing (K: no-op or a hint) — TODO U-SHELL (embed-UI service detection, instance-missing, the sidebar entry)
UIM-DT-02 row 9 [SDK 0.2.2-rc.3] a principal renamed later: new records use the new name, earlier ones keep theirs (K) — TODO U-RECORDS (inline records)
EVT-UC-03 main [SDK 0.2.2-rc.3] dispose() → notice events go to Fishball again — TODO F-INTERCEPT (interception service: dispatch, priority, ties, warnings, fallback, ledger)
EVT-UC-03 A1 [SDK 0.2.2-rc.3] a second plugin with the same types and priority 0 → accepted; one warning naming both; the first still wins — TODO F-INTERCEPT (interception service: dispatch, priority, ties, warnings, fallback, ledger)
EVT-UC-03 E1 [SDK 0.2.2-rc.3] disposed while an event is in flight to it → the event goes to Fishball — TODO F-INTERCEPT (interception service: dispatch, priority, ties, warnings, fallback, ledger)
EVT-UC-03 post [SDK 0.2.2-rc.3] priority defaults to 0 in dispatch — TODO F-INTERCEPT (interception service: dispatch, priority, ties, warnings, fallback, ledger)
EVT-DT-02 row 7 [SDK 0.2.2-rc.3] R1 with priority −1 and no other match receives the event — TODO F-INTERCEPT (interception service: dispatch, priority, ties, warnings, fallback, ledger)
EXT-UC-01 main 3 (core first) [SDK 0.2.2-rc.3] core tools come before every contributed tool in tools/list — TODO C-TOOLS (tools/list composition: core tools first, pair-only tokens see none)
EXT-UC-01 A2 (hot-reloaded) [SDK 0.2.2-rc.3] a dsh-hmr hot reload → as A1, then listed again — TODO X-MATRIX (a real dsh-hmr hot reload on a real DSH)
EXT-UC-01 A3 (disconnect) [SDK 0.2.2-rc.3] P disconnects → call.signal fires (reason disconnected) — TODO C-HTTP (the endpoint's 401 before any MCP processing)
EXT-UC-01 E2 (401) [SDK 0.2.2-rc.3] an unauthenticated request → 401 before any MCP processing — TODO C-HTTP (the endpoint's 401 before any MCP processing)
EXT-UC-01 E2 (pair-only) [SDK 0.2.2-rc.3] a pair-only access token does not see the tool — TODO C-TOOLS (tools/list composition: core tools first, pair-only tokens see none)
EXT-UC-02 A3 [SDK 0.2.2-rc.3] in HF's Fishball DSH the event reaches the Fishball agent through X9 — TODO F-FACADE (core's façade and the X9 path in the Fishball DSH)
EXT-UC-03 E1 (form) [SDK 0.2.2-rc.3] the connector settings form has no per-contributor rows and no quarantine control — TODO C-WIRE (the connector settings schema: no per-contributor rows, no quarantine control)
EXT-UC-04 main 1 [SDK 0.2.2-rc.3] tools/list shows embed-ui.attention.signal and .state — TODO U-ATTN (embed-UI's attention latch and its contributed tools)
EXT-UC-04 main 2 [SDK 0.2.2-rc.3] a plugin's signal({important: true}) → {ok: true, accepted: true}; latch count 1, important — TODO U-ATTN (embed-UI's attention latch and its contributed tools)
EXT-UC-04 main 3 [SDK 0.2.2-rc.3] opening the Fishball page clears the latch once — TODO U-ATTN (embed-UI's attention latch and its contributed tools)
EXT-DT-03 E2p [SDK 0.2.2-rc.3] C + X, pair-only AT → none — TODO C-TOOLS (tools/list composition: core tools first, pair-only tokens see none)
EXT-DT-03 E3 [SDK 0.2.2-rc.3] embed-ui present → embed-ui.attention.* — TODO U-ATTN (embed-UI's attention latch and its contributed tools)
EXT-DT-03 E4 [SDK 0.2.2-rc.3] embed-ui present → embed-ui.attention.* — TODO U-ATTN (embed-UI's attention latch and its contributed tools)
EXT-DT-03 E5 [SDK 0.2.2-rc.3] C + I + U + X → both, core tools first, then sorted by public name — TODO U-ATTN (embed-UI's attention latch and its contributed tools)
EXT-DT-03 E6 [SDK 0.2.2-rc.3] a Fishball model on a remote / standalone target sees that connector's contributions — TODO F-FACADE (core's façade and the X9 path in the Fishball DSH)
EXT-DT-03 E8 [SDK 0.2.2-rc.3] a Fishball model on a remote / standalone target sees that connector's contributions — TODO F-FACADE (core's façade and the X9 path in the Fishball DSH)
EXT-ST-01 row 3 (hot-reloaded) [SDK 0.2.2-rc.3] Active → hot reload → Absent, then Active — TODO X-MATRIX (a real dsh-hmr hot reload on a real DSH)
EXT-ST-01 row 8 (hot-reloaded) [SDK 0.2.2-rc.3] Quarantined → hot reload → Active — TODO X-MATRIX (a real dsh-hmr hot reload on a real DSH)
SUCC-EP-01 row 4 [SDK 0.2.2-rc.3] the service is provided on the connector's context as dshConnectorTokens (not by this module) — TODO C-WIRE (the service provided as dshConnectorTokens, and the SessionNotes port on a real DSH: the note starts no turn)
HOST-DT-02 row 4 [SDK 0.2.2-rc.3] user delete + Retry: the instance creates a new entry and calls no retire — TODO I-HOST (the instance decides when to call retire: reinstall, Retry after a user delete, restart)
HOST-DT-02 row 5 [SDK 0.2.2-rc.3] restart: no new pairing, no retire — TODO I-HOST (the instance decides when to call retire: reinstall, Retry after a user delete, restart)
SUCC-ST-01 row 4 [SDK 0.2.2-rc.3] the note starts no turn in a real DSH session (K1d SessionNotes, W4 Q2 = A) — TODO C-WIRE (the service provided as dshConnectorTokens, and the SessionNotes port on a real DSH: the note starts no turn)
K1-MCP-UC-01-M | Use Case | Samuel opens Fishball to clear connector-owned unread attention — Begin clear; send ordinary, important, ordinary signals; open the Fishball view; send a fresh ordinary signal, then detach and reconnect without another signal. => Projection is {0,false} -> {1,false} -> {1,true} -> {1,true} -> {0,false} -> {1,false} -> {0,false}; reconnect stays clear with no producer replay. Observe actual state, not an authored latch. [TODO K1 + X0-W + FN-A; W0 acceptance]
K1-MCP-UC-01-A1 | Use Case | Samuel’s plain MCP manager does not need attention or a callback server — Use a semantically compatible control-only external client with no attention/intake/notifications/push, followed by an authorized offer-capable client that never polls. => Shared conformance distinguishes zero-unread/user-owned nondelegated cards from default-on delegated cards waiting; neither profile restores timers or needs a reverse MCP server. [TODO MCP-S3 + K1; W0 acceptance]
K1-MCP-UC-01-E1 | Use Case | A malformed signal does not poison Samuel’s next valid update — After ordinary attention, independently submit invalid important:"true" and a count-bearing signal; then submit exact important:true. => Each malformed signal returns invalid-envelope without closing the channel or changing {1,false}; the next valid signal returns exactly {accepted:true} and projects {1,true}. [TODO K1; W0 acceptance]
K1-MCP-EP-01 | EP | Both boolean importance partitions use the exact signal schema — Independently validate {important:false} and {important:true} and exact {accepted:true} response under attention.signal. => Both inputs conform; no count, timestamp, clear command or response projection is accepted. [TODO K1; W0 acceptance]
K1-MCP-EP-02 | EP | Missing importance is an independent invalid partition — Submit {} on an authenticated served attention.signal operation after a valid signal. => invalid-envelope; channel remains open and the connector latch is unchanged. [TODO K1; W0 acceptance]
K1-MCP-EP-03 | EP | Wrong importance types are never coerced to booleans — Independently use string, number, null and array importance; separately use null/array payloads. => Every invalid partition refuses invalid-envelope without changing the latch or closing the otherwise valid channel. [TODO K1; W0 acceptance]
K1-MCP-EP-04 | EP | Producer-owned state fields are rejected independently — Add unread, importantUnread, latestAt, clear and extra keys independently to an otherwise-valid signal. => Every unknown key refuses invalid-envelope with no latch update; instance never supplies unread state. [TODO K1; W0 acceptance]
K1-MCP-EP-05 | EP | Shared fixtures do not equate copied declarations with conformance — Compare genuinely timer-free client behavior to a client advertising identical declarations but retaining approval expiry; include malformed declaration. => Conformance requires independent behavioral evidence and refusal fixtures; declaration echo or npm/MCP version alone is insufficient. [TODO MCP-S3 + K1; W0 acceptance]
K1-MCP-EP-06 | EP | Descriptor expiry depends only on explicit negotiated context — For approval.request and approval.list independently compare absent, numeric and null expiresAt under default legacy validation and explicit interactionTimerfree:true. => Legacy default requires numeric expiresAt; timerfree requires absence and rejects any presence. Grant/attachment expiries are unchanged; minor number alone never selects a schema. [TODO K1 + K2; W0 acceptance]
K1-MCP-BVA-01 | BVA | Unread saturates at one across zero, one and two ordinary signals — Observe actual connector projection before any signal, after one ordinary signal and after two ordinary signals. => Counts are 0 / 1 / 1 and importance false throughout; no unread counter is supplied by the producer. [TODO K1; W0 acceptance]
K1-MCP-BVA-02 | BVA | Page-open reset restores the zero-to-one boundary — Signal important twice, open Fishball once, then send zero, one and two fresh ordinary signals. => After reset the projections are {0,false} / {1,false} / {1,false}; prior importance/count cannot survive or accumulate. [TODO K1 + FN-A; W0 acceptance]
K1-MCP-DT-01 | Decision Table | Mutual timerfree negotiation and optional attention are independent — Exercise neither marker, connector-only marker, instance-only marker and both markers; separately require timerfree with an old connector and omit optional attention. => Only mutual advertisement enables timerfree before ready. Legacy/new-marker-omitting instances retain controls with empty approval.list and six interaction routes feature-off; built-in rejects old connector with upgrade notice and detach. Attention absence never blocks valid attachment. [TODO K1 + K2 + X0-W; W0 acceptance]
K1-MCP-DT-02 | Decision Table | K1-R2 answer authority requires a live offer, not ack or discoverability — Current owner/generation + offer-capable + live offer vs control-only, retired offer, foreign offer and mailbox ack without decision authority. => Only the fully authorized live offer may commit; rejection fixtures preserve the existing user result/live card without a second settlement. [TODO MCP-S3 + K1; W0 acceptance]
K1-MCP-ST-01 | State Transition | Important attention is sticky until page-open clear — Ordinary -> important -> ordinary -> important -> page open -> ordinary. => {1,false} -> {1,true} -> {1,true} -> {1,true} -> {0,false} -> {1,false}; response is acceptance only and clear never feeds back to the instance. [TODO K1 + FN-A; W0 acceptance]
K1-MCP-ST-02 | State Transition | Channel loss resets the connector and reconnect never replays producer state — After important signal, close the attached transport; reconnect with no signal; signal ordinary; detach twice and call a stale old detach after replacement. => Channel loss/detach clears both fields; reconnect stays clear until a fresh signal; stale-owner callbacks cannot clear replacement attention and no clear/replay frame goes to the instance. [TODO K1 + X0-W; W0 acceptance]
K1-MCP-EP-08 | EP | Shared push event/ack fixtures enforce scope without a second control API — Publish reviewed conformance vectors for stable msg-17, scoped permission offer-17, approved unscoped notice, durable-acceptance ack, malformed event scope, foreign/replaced-incarnation ack and a session-control payload on push. => Valid event/acceptance classes conform; each invalid class has its frozen rejection mapping. Ack means accepted, not answered; null source is permitted only for approved unscoped notices; no control envelope or reverse MCP is introduced. [TODO MCP-S3 + K1; W0 acceptance]
K1-MCP-EP-07 | EP | Stateless acceptance and legacy peers expose no inferred unread state — Validate exact {accepted:true}; reject missing/false accepted and extra count; attach a legacy instance and send ordinary non-signal control/event traffic. => Only exact acknowledgment conforms; old instances show no dot without signal and controls never infer unread attention. [TODO K1; W0 acceptance]
K1-MCP-UC-02-M | Use Case | Samuel sees actual connector unread clear when he opens Fishball — Drive the UC-01-M signal/reset journey through a safe local in-process connector; separately observe page-open POST {} once to /api/fishball/connector/attention/read and existing sidebar green-dot/important animation. => Real state follows saturation/sticky/reset vectors; ordinary state updates and iframe reload do not repeatedly clear. Service-only evidence does not claim GUI wiring or rendering. [TODO X0-W + FN-A; W1 integration]
K1-MCP-ST-03 | State Transition | Runtime reset fences stale channels and disposed producers — Signal important, detach owner A, attach B and signal ordinary; deliver A stale callbacks, reconnect B and dispose the producer. => Old callbacks preserve B attention; reconnect does not replay; producer disposal emits no zero/unset signal. Actual channel loss still clears connector-owned state. [TODO X0-W; W1 integration]
K1-MCP-DT-03 | Decision Table | Runtime compatibility preserves legacy controls but gates interactions — Run mutually capable peers, legacy instance/new connector and new built-in/old connector; vary optional attention separately and attempt a second attached instance. => Legacy controls remain, approval.list empty and all six interaction methods feature-off with direct user fallback/no queued bypass. Built-in requires upgrade and detaches from old connector; one-instance fencing remains. [TODO X0-W + K2; W1 integration]
K1-MCP-DT-04 | Decision Table | The bounded V2 amendment preserves unrelated public services — Check public connector service/exports, contract 1.2 and envelope v2 alongside explicit timerfree negotiation, retired editor controls and optional signal. => No breaking MCP replacement is required. Legacy controls/default-schema helpers remain; stored mode/timer values stay inert; attention.set/producer state removed without disturbing lifecycle/embed/admin/provider-sync. [TODO K1 + X0-W + K2; W1 integration]
K1-MCP-ST-04 | State Transition | Runtime offers wait and settle exactly once by first commit — Delegate permission/question/plan-review to an authorized external client without opt-in; never poll and advance time, then race user vs agent commits in both orders. => No off setting or time-driven decision; first COMMITTED result wins and clears/returns/notifies once. Questions/plans bypass watchdog and watchdog-only decisions never auto-wake Fishball. [TODO MCP-SERVER + K2 + FB-PUSH + X0-I + X0-A; W1 integration]
MS1-UC-01-M | Use Case | Samuel delegates a read without running an agent server — On EACH host 0.2.1-rc.5 / 0.2.2-rc.1, provision an isolated manager, initialize a plain MCP client, list controls and read related session mcp-work-17; no callback listener, notification handler or reverse MCP server exists. => The chosen explicitly packaged server dependency supports one-way list/call; the scoped read returns its fixture data; the spike records version, dependency and observed outcomes without secrets. [TODO MCP-S1; W0 acceptance]
MS1-UC-01-A1 | Use Case | Samuel uses controls without optional delivery features — Repeat the read with no attention, no notifications/resources, no push and no offer-intake capability. => Control-only access works; the client is not advertised as an approval manager and no delegated card or idle wake is promised. [TODO MCP-S1; W0 acceptance]
MS1-UC-01-E1 | Use Case | An unrelated local process cannot take over Samuel’s work — A second isolated client supplies invalid authentication and copies the admitted clientInfo/session metadata, then attempts list/call. => Metadata/locality does not authenticate it; no scoped DSH operation runs and no credential is exposed in errors or report evidence. [TODO MCP-S1; W0 acceptance]
MS1-EP-01 | EP | Runtime-only packaging does not borrow server development dependencies — Resolve/load the chosen explicit server/transport dependency from a disposable packaged installation against each supported host; no repository devDependency fallback. => Both installations provide every required runtime dependency, with a captured install/resolve result; stock MCP-client presence alone is not accepted as server proof. [TODO MCP-S1; W0 acceptance]
MS1-EP-02 | EP | Endpoint discovery and secret projection remain private — Use newly generated test-only canaries for manager A and push-channel authority; inspect launcher/config discovery, model context, tool arguments/results, logs, UI/config export and stdio argv if chosen. => Only private provisioning receives secrets; no canary or secret-bearing URL appears in observable outputs; stdio uses private environment/IPC, never argv. Never load real credentials. [TODO MCP-S1; W0 acceptance]
MS1-EP-03 | EP | Public or wildcard listener is not local-only — Probe the proposed binding with loopback, LAN/wildcard listener configuration, foreign Host, foreign Origin and attempted wildcard CORS; keep each rejection independently observable. => Only the concrete loopback/authenticated origin policy admits calls; an unsuitable existing listener is rejected in favor of an explicit local-only option. No remote-access claim. [TODO MCP-S1; W0 acceptance]
MS1-EP-04 | EP | Structured refusal survives both stock DSH clients — Through each stock client, return one scoped domain refusal limit-exceeded, one reason-too-large and a distinct MCP/JSON-RPC protocol failure using the proposed result mapping. => Machine domain codes survive client conversion with text fallback; protocol failure remains distinguishable. isError/prose alone is not accepted evidence. S3 later freezes the selected representation. [TODO MCP-S1 + MCP-S3; W0 acceptance]
MS1-BVA-01 | BVA | UTF-8 message cap is a domain bound, not frame length — Send message bodies of 65,535 / 65,536 / 65,537 UTF-8 bytes using ASCII and multibyte 界 with an ASCII tail; account for bytes, not JSON Schema character counts. => First two reach the fake domain boundary unchanged; 65,537 refuses limit-exceeded before delivery. MCP frame/SSE bounds are separately identified, not equated to the body cap. [TODO MCP-S1; W0 acceptance]
MS1-BVA-02 | BVA | Raw caller reason cap is independent of descriptor text — Use raw caller reasons at 8,191 / 8,192 / 8,193 UTF-8 bytes, independently from the message body, including a multibyte string. => 8,191 and 8,192 are admitted; 8,193 refuses reason-too-large before forwarding. The independent 500-character descriptor/decision reason bound is preserved. [TODO MCP-S1; W0 acceptance]
MS1-BVA-03 | BVA | Start title requires visible content without an invented upper bound — Use empty, whitespace/invisible-only, visible one-character 修 and visible 201-character start titles in otherwise valid start calls. => Empty/invisible-only is refused before creation; visible content is not refused merely by an invented 200-character session.start cap. Descriptor/prompt title bounds remain separate. [TODO MCP-S1; W0 acceptance]
MS1-DT-01 | Decision Table | S1-R1 manager read stays in scope — Authenticated manager A reads related mcp-work-17 with required control capabilities satisfied. => Exactly one allowed read executes; no unrelated session is exposed. [TODO MCP-S1; W0 acceptance]
MS1-DT-02 | Decision Table | S1-R2 unrelated read cannot use raw tool discovery as authority — Authenticated manager A calls a discovered read control for unrelated mcp-private-88. => Scope is refused before the domain read; tool discovery confers no session authority. [TODO MCP-S1; W0 acceptance]
MS1-DT-03 | Decision Table | S1-R3 side agent cannot bypass manager façade — Read-only side agent calls a raw MCP mutating control, bypassing the manager façade attempt. => X12/X13 scope still blocks it before any domain mutation; no globally exposed raw tool bypass exists. [TODO MCP-S1; W0 acceptance]
MS1-DT-04 | Decision Table | S1-R4 healthy send gate still applies to raw and image paths — Use an otherwise admitted manager message/image-send to mcp-work-17 with healthy watchdog but no active brief; compare effective-off failure. => Healthy gate refusal sends nothing; failed/off watchdog passes to Fishball ownership. Spike shows where the façade applies X19, never a watchdog-fault halt. [TODO MCP-S1; W0 acceptance]
MS1-ST-01 | State Transition | Physical HTTP/SSE closure is not logical authentication loss — Authenticate and initialize, close one ordinary HTTP/TCP request or optional GET/SSE stream, then issue the next authenticated control request for the same logical session. => Authority remains valid; no false detach/fallback is inferred solely from short requests or absent SSE. The spike identifies actual logical-session invalidation evidence. [TODO MCP-S1; W0 acceptance]
MS1-ST-02 | State Transition | Revocation fences the admitted owner immediately — Admit owner A, revoke it, attempt a fresh authenticated control call using A’s prior credential/session, then enroll authorized owner B. => A cannot act after revocation; B does not revive A. Only one logical attached owner controls sessions, with server-bound identity rather than caller metadata. [TODO MCP-S1; W0 acceptance]
MS2-UC-01-M | Use Case | Samuel’s idle Fishball reacts to one update once — On each supported host, use one generated-auth event msg-17 from mcp-work-17 while Fishball is idle; commit receiver acceptance/queue and lose the delivery ack; replay and reconstruct the fixture from the same disposable durable store. => One stable identity reconciles to one routed queue entry and one wake; a pending reservation alone is not delivered. Evidence distinguishes durable acceptance from model answer. [TODO MCP-S2; W0 acceptance]
MS2-UC-01-A1 | Use Case | Samuel chooses an external manager that is not currently running — Authorize external intake/answer capability, delegate offer-17 and make no poll at all; advance the fixture clock beyond former approval windows. => Default-on delegated permission/question/plan offers wait, with no off switch or timer settlement/escalation; a future bounded fetch can recover them. No callback server is required. [TODO MCP-S2; W0 acceptance]
MS2-UC-01-E1 | Use Case | Samuel keeps control when Fishball push becomes unavailable — With valid MCP and a live delegated offer, fail first-party push; attempt a late answer, then recover the push channel. => Controls remain usable; offers go to user fallback and accepted-but-unprocessed child decisions suspend; late retired answers fail and recovery does not retro-offer user-owned cards. No managed session is stopped. [TODO MCP-S2; W0 acceptance]
MS2-EP-01 | EP | Mailbox read is not acknowledgement — Poll msg-17, advance the opaque cursor and poll/replay without a durable-acceptance ack. => Stable identity remains available until ack; fetching or receiving a control result never consumes the durable item implicitly. [TODO MCP-S2; W0 acceptance]
MS2-EP-02 | EP | Foreign cursor is rejected independently — Owner B submits owner A’s valid-looking cursor; no ack or answer is included. => Refused without exposing A’s page, consuming an item or moving A’s cursor; principal/generation binding is proved. [TODO MCP-S2; W0 acceptance]
MS2-EP-03 | EP | Foreign ack is rejected independently — Owner B acknowledges A’s msg-17 with no foreign cursor in the request. => Refused; A’s item remains pending and no answer authority is granted. [TODO MCP-S2; W0 acceptance]
MS2-EP-04 | EP | Retention gap cannot silently skip work — Present an authentic cursor made stale by a controlled retention gap while ordinary notice msg-18 remains live. => Explicit resync/gap/truncation outcome; no silent success that skips undelivered work or deletion of the live ordinary notice. S3 freezes exact representation. [TODO MCP-S2 + MCP-S3; W0 acceptance]
MS2-EP-05 | EP | Push capability cannot become a second control plane — Use a scoped first-party event/ack channel; attempt session mutation over it and attempt binding an arbitrary external callback URL. => Channel authenticates events/acks only; both control and arbitrary-URL dial attempts are refused; no reverse MCP or per-watchdog endpoint is introduced. [TODO MCP-S2; W0 acceptance]
MS2-BVA-01 | BVA | Poll is bounded and makes truncation explicit — At the proposed page size N, populate N-1 / N / N+1 items with ordered stable ids; also request empty and over-limit pages under the proposed limit policy. => At most the admitted bound returns, order and next position are explicit, remainder stays recoverable, and overflow behavior is documented. N and invalid-limit mapping require S3 approval, not an invented number. [TODO MCP-S2 + MCP-S3; W0 acceptance]
MS2-BVA-02 | BVA | Retrieval wait is finite but never a decision deadline — For proposed wait budget W below both caller/server timeouts, test no events, an event at W-1, wait expiry at W and client cancellation; use a controlled clock rather than wall-clock sleeping. => If long-poll is implemented it returns an empty/bounded page or cancellation within budget; cancelling a wait neither acknowledges work nor decides/escalates a card. If omitted, bounded poll remains sufficient and optional long-poll is explicitly N/A. [TODO MCP-S2 + MCP-S3; W0 acceptance]
MS2-DT-01 | Decision Table | S2-R1 plain external offer-capable client needs no opt-in — Valid control + authorized supported intake/answer, no notifications and no first-party push. => Delegation is on by default; no setting/API config disables it. Idle offers wait until retrieval or an actual authority/user transition. [TODO MCP-S2; W0 acceptance]
MS2-DT-02 | Decision Table | S2-R2 controls alone do not authorize offers — Valid control but missing authorized intake/answer capability, irrespective of tools being discoverable. => Controls stay available; nondelegated cards stay user-owned and guessed offer answers fail. [TODO MCP-S2; W0 acceptance]
MS2-DT-03 | Decision Table | S2-R3 live push cannot replace lost MCP authority — Invalidate the logical authenticated MCP session while authenticated first-party push remains alive. => Delegation withdraws, stale answers fail and user fallback remains live; push alone cannot grant control authority; no stop. [TODO MCP-S2; W0 acceptance]
MS2-DT-04 | Decision Table | S2-R4 healthy permission claim routes before Fishball queueing — Permission offer for mcp-work-17 with a current healthy watchdog claim; compare ordinary notice routing separately. => Permission wakes only that claim incarnation/decision agent; ordinary notices follow existing filters, not blanket watchdog forwarding; no automatic Fishball wake for watchdog-only terminal result. [TODO MCP-S2; W0 acceptance]
MS2-DT-05 | Decision Table | S2-R5 watchdog fault means Fishball ownership, not halt — Same permission with watchdog failed/off/not ready, including a previously held claim. => Claim authority is released; Fishball receives the open permission once; sends pass and no managed-session stop/halt is caused by the failure (U20). [TODO MCP-S2; W0 acceptance]
MS2-DT-06 | Decision Table | S2-R6 questions and plan reviews always bypass watchdog — Question then plan-review offer from a session with active/paused healthy claim, followed by dormant/failed claim state. => Every independent question/review reaches Fishball, never watchdog queue/context/claim; optional refinement is independent of the answer (U21). [TODO MCP-S2; W0 acceptance]
MS2-ST-01 | State Transition | Unaccepted reservation is recovered, not falsely acked — Persist pending msg-17 reservation, fail before queue storage commits, reconstruct receiver and replay msg-17. => Reservation is reconciled/retried and eventually durably accepted once; no ack before durable queue acceptance and no lost notice. [TODO MCP-S2; W0 acceptance]
MS2-ST-02 | State Transition | Accepted queue entry survives lost receipt and restart — Commit queue acceptance of msg-17, fail before ack; reconstruct the receiving adapter, replay and recover idle activation. => Existing acceptance is reconciled, ack is retried and one user-visible routed wake exists; history-wide dedupe is not inferred from DSH pending ids alone. [TODO MCP-S2; W0 acceptance]
MS2-ST-03 | State Transition | Pull-to-push handover has one ledger consumer — Begin a pull delivery, atomically transfer the same ledger to first-party push, then submit old pull-incarnation ack/claim and a replay. => Old incarnation cannot ack/claim replacement work; identity is stable and handover does not independently consume/deliver twice. [TODO MCP-S2; W0 acceptance]
MS2-ST-04 | State Transition | Commit order, not first attempt or ack, determines settlement — Agent fetches/acks/attempts allow first but pause its commit; user reject commits first, then release agent. Repeat with commit order reversed. => First COMMITTED outcome remains immutable; one requesting-tool result, clear and eligible notification occur. Earlier fetch/ack/attempt is not a win. [TODO MCP-S2; W0 acceptance]
MS2-ST-05 | State Transition | Push recovery does not revive a retired offer — Offer-capable -> push failure/user fallback -> push recovery/new incarnation; replay old offer-17 and then create fresh offer-18. => offer-17 stays user-owned/retired, late answer fails; only fresh authorized offer-18 may delegate; notices retain stable identities. [TODO MCP-S2; W0 acceptance]
MS2-ST-06 | State Transition | Silence, ordinary stream close and isolated timeout do not withdraw authority — Leave an external client idle with no polls, close optional SSE and simulate one unconfirmed request timeout without proof of logical-session loss. => Offers remain waiting and authority remains unchanged; the unknown mutation is unconfirmed and is not automatically retried. [TODO MCP-S2; W0 acceptance]
MS3-UC-01-M | Use Case | Samuel’s two clients agree before a coordinated upgrade — After reviewed S1/S2 evidence from both hosts, review the shared profile for a built-in Fishball and a plain external client with no callback server. => Review freezes exact controls/results/errors/capabilities and event/ack/attention identifiers, ownership/generation fencing and first-committed semantics; both consumers can implement one reviewed baseline, not copied declarations. [TODO MCP-S1 + MCP-S2 + MCP-S3; W0 acceptance]
MS3-UC-01-A1 | Use Case | Samuel retains limited controls with no optional features — Review a client profile with required timer-free controls but no attention, offer intake, notification handler or push. => Profile expressly permits scoped control, zero unread projection and user-owned nondelegated cards; it does not claim idle wake or make optional channels mandatory. [TODO MCP-S3; W0 acceptance]
MS3-UC-01-E1 | Use Case | An unverified spike cannot silently become a frozen API — S1 or S2 is unresolved on one supported host, or only source feasibility is reported without the required acceptance observations. => Dependent exact naming/result/error freeze is withheld with an owner-named gap; no invented module/export or failing import is used as a proxy for acceptance. [TODO MCP-S1 + MCP-S2 + MCP-S3; W0 acceptance]
MS3-EP-01 | EP | Required and optional semantics have independent conformance fixtures — Review compatible, missing required timer-free behavior, malformed declarations, optional attention absent and authorized intake absent as distinct fixtures. => Frozen profile names exact requirements and refusal mapping; npm/MCP version or declaration echo is never behavioral proof. Optional absence does not relax timer-free semantics. [TODO MCP-S3 + K1; W0 acceptance]
MS3-EP-02 | EP | Domain refusal mapping is machine-readable after client conversion — Freeze the S1-tested mapping for limit-exceeded, reason-too-large, expired, unavailable and queue-full, separate from MCP/JSON-RPC errors and transport unconfirmed outcomes. => Each maps to an exact reviewed result shape/code with text fallback and retry meaning; isError-only loss of structured data cannot be the default contract. [TODO MCP-S3; W0 acceptance]
MS3-EP-03 | EP | Minimal push contract contains no parallel controls — Review stable message identity, kind/source scope, offer correlation, opaque principal/generation cursor, gap/resync, durable-acceptance ack and server-bound channel incarnation fields. => Names/shapes/error mapping and required/nullability rules become explicit only after S2; events/acks carry no second control API, reverse MCP or per-watchdog route. [TODO MCP-S2 + MCP-S3; W0 acceptance]
MS3-BVA-01 | BVA | Freeze independently bounded domains rather than one envelope cap — Review 64 KiB message/forwarded-body, 8 KiB raw reason, 500-character descriptor reason, 9999 unread, existing read/attachment caps and proposed poll/frame/backlog bounds. => Units, defaults, each invalid-neighbor mapping and independently configurable limits are explicit; no invented 200-character start-title cap or approval deadline is added. [TODO MCP-S1 + MCP-S2 + MCP-S3; W0 acceptance]
MS3-DT-01 | Decision Table | S3-R1 semantic incompatibility refuses before delegation — Review new-MCP/missing-required, old-custom/new-MCP and new-built-in/old-custom combinations against the compatible new-MCP pair. => Both mismatch directions refuse before traffic/delegation; optional attention/intake absence merely degrades valid new-MCP pairs. No custom attach/minor negotiation or downgrade. [TODO MCP-S3; W0 acceptance]
MS3-DT-02 | Decision Table | S3-R2 authorized external offers are default-on without a switch — Review auth+control readiness × supported intake+answer authority × logical-session loss; inspect all proposed settings/API configuration surfaces. => Supported authorized external intake delegates by default, with no opt-in/off setting. Missing/revoked capability is a safety refusal, not a switch; idle never polling leaves delegated work waiting. [TODO MCP-S3; W0 acceptance]
MS3-ST-01 | State Transition | Freeze logical-session and offer lifetime, not HTTP lifetime — Review DETACHED -> CONTROL_READY -> OFFER_CAPABLE -> intake loss -> CONTROL_READY -> logical MCP loss -> DISCONNECTED -> same-owner reauth -> detach/replacement. => Guards/actions identify true auth invalidation, user fallback and old-generation rejection; ordinary request/SSE close is a preserving self-transition and old offers do not revive. [TODO MCP-S3; W0 acceptance]
MS3-ST-02 | State Transition | Freeze timer-free first-committed settlement and history scope — Review offered -> accepted -> committed terminal vs explicit escalation/handoff, user/agent races, and time-only events for permission/question/plan-review. => Ack is not answer; first commit wins; escalation keeps a live user card; time alone never decides; terminal clear/result/eligible wake is once, only reached layers retain ordinary transcript entries. [TODO MCP-S3 + K2; W0 acceptance]
MS3-EP-04 | EP | Removal inventory coordinates built-in imports, peer and child snapshot — Review the complete old endpoint/export/consumer/binding inventory, built-in package compatibility and child snapshot composition; chosen numeric release is not yet approved. => Inventory assigns actual removals and matching consumer/peer/snapshot upgrades to MCP-SERVER in one release with K2/X0-W/FB-PUSH. New peer range excludes old-control packages, no adapter/migration/dual release; unrelated lifecycle/embed/admin services remain. [TODO MCP-S3 + MCP-SERVER; W0 acceptance]
IX-SET-04 EP (dshName on the consent page) [SDK 0.2.2-rc.3] the OAuth approval page shows nonblank dshName verbatim and node:os.hostname() when unset, empty or whitespace-only (bare base, no MCP -DSH suffix) — TODO needs an https CIMD client the real DSH can fetch (the consent form is shown only for a resolved client); the module-level rendering of a given name is C-OAUTH-WEB's (oauth-web cases, STUB.dshName)
EVT-UC-01 main 1 [SDK 0.2.2-rc.3] P opens subscriptions/listen on dsh-agent://events and gets the acknowledgement — TODO C-HTTP (the MCP route: subscriptions/listen and its acknowledgement, resources/read, HTTP 403 insufficient_scope)
EVT-UC-01 E3 [SDK 0.2.2-rc.3] resources/read or subscribe on any other event URI: not found; no per-kind stream — TODO C-HTTP (resources/read and subscribe on any URI other than dsh-agent://events answer not found)
EVT-EP-02 row 3 [SDK 0.2.2-rc.3] a pair-only access token: HTTP 403 insufficient_scope — TODO C-HTTP (the MCP route: subscriptions/listen and its acknowledgement, resources/read, HTTP 403 insufficient_scope)
EVT-EP-02 row 7 [SDK 0.2.2-rc.3] answering an offer of another pair: forbidden — TODO C-TOOLS (approval_answer / question_answer authority: the live offer id and the holding pair, design §3.4)
EVT-EP-02 row 8 [SDK 0.2.2-rc.3] an ack confers no answer authority: answering after the offer's revocation is refused — TODO C-TOOLS (approval_answer / question_answer authority: the live offer id and the holding pair, design §3.4)
PLAT-UC-01 main step 2 [SDK 0.2.2-rc.3] tools/list with a full AT lists the core tools — TODO C-TOOLS (core tools over MCP: tools/list and tools/call)
PLAT-UC-01 main step 3 [SDK 0.2.2-rc.3] tools/call sessions_list returns its structured result — TODO C-TOOLS (core tools over MCP: tools/list and tools/call)
REM-UC-03 main (metadata, token endpoint) [SDK 0.2.2-rc.3] the OAuth metadata and the token endpoint answer on DSH's own port — TODO C-OAUTH (token endpoint and the two metadata documents on DSH's listener)
REM-UC-03 main (no setting) [SDK 0.2.2-rc.3] no separate port or TLS setting exists for the MCP route, the metadata or the token endpoint — TODO C-WIRE (the connector row: every route mounted on DSH's listener, nothing else listening)
REM-UC-03 E1 (token endpoint) [SDK 0.2.2-rc.3] the token endpoint is not served on an insecure listener either — TODO C-OAUTH (token endpoint and the two metadata documents on DSH's listener)
REM-UC-03 E2 (token endpoint) [SDK 0.2.2-rc.3] a foreign Origin: 403 on the token endpoint — TODO C-OAUTH (token endpoint and the two metadata documents on DSH's listener)
REM-UC-03 E2 (approval listener) [SDK 0.2.2-rc.3] a foreign Origin: 403 on the approval listener — TODO C-OAUTH-WEB (approval listener: its port and its two paths)
REM-UC-03 E4 [SDK 0.2.2-rc.3] the approval listener: same exposure rule, its configured port, only the authorize page and the decision form — TODO C-OAUTH-WEB (approval listener: its port and its two paths)
REM-UC-03 E5 (metadata, token endpoint, page) [SDK 0.2.2-rc.3] the SDK client accepts the plain-http loopback metadata, token endpoint and page — TODO C-OAUTH (token endpoint and the two metadata documents on DSH's listener)
REM-UC-03 post [SDK 0.2.2-rc.3] apart from the approval listener nothing listens on any other port — TODO C-WIRE (the connector row: every route mounted on DSH's listener, nothing else listening)
REM-EP-02 row 1–4 (metadata, token endpoint) [SDK 0.2.2-rc.3] the same four classes for the OAuth metadata and the token endpoint — TODO C-OAUTH (token endpoint and the two metadata documents on DSH's listener)
REM-EP-03 row 1–5 (token endpoint) [SDK 0.2.2-rc.3] the same five Origin classes at the token endpoint — TODO C-OAUTH (token endpoint and the two metadata documents on DSH's listener)
PLAT-UC-02 main [SDK 0.2.2-rc.3] S1 (managed by P) asks permission → offer O1 in P's mailbox; approval_answer(O1, allow) is accepted; P gets one settlement (allowed, by principal) — TODO covered by C-WIRE-2 on a real DSH: dsh-connector.interactions APR-01/04/06/07/08/10 (approvals), FLW-02/03/05 (questions); this suite keeps a tripwire domain (unit level)
PLAT-UC-02 A1 [SDK 0.2.2-rc.3] a question and a plan review: question_answer on the live offer settles them the same way (settlement answered) — TODO covered by C-WIRE-2 on a real DSH: dsh-connector.interactions APR-01/04/06/07/08/10 (approvals), FLW-02/03/05 (questions); this suite keeps a tripwire domain (unit level)
PLAT-UC-02 A2 [SDK 0.2.2-rc.3] the user answers in S1 first → P's approval_answer is refused already-settled or expired (Q4: either), isError: true, nothing changes — TODO covered by C-WIRE-2 on a real DSH: dsh-connector.interactions APR-01/04/06/07/08/10 (approvals), FLW-02/03/05 (questions); this suite keeps a tripwire domain (unit level)
PLAT-UC-02 E1 [SDK 0.2.2-rc.3] nobody answers for 48 h on the fake clock → O1 still waits: approvals_list still lists it, no settlement, no timer — TODO covered by C-WIRE-2 on a real DSH: dsh-connector.interactions APR-01/04/06/07/08/10 (approvals), FLW-02/03/05 (questions); this suite keeps a tripwire domain (unit level)
PLAT-UC-02 E2 [SDK 0.2.2-rc.3] P answers twice → the second is refused already-settled; exactly one settlement — TODO covered by C-WIRE-2 on a real DSH: dsh-connector.interactions APR-01/04/06/07/08/10 (approvals), FLW-02/03/05 (questions); this suite keeps a tripwire domain (unit level)
PLAT-UC-02 post [SDK 0.2.2-rc.3] exactly one committed outcome per offer; no connector setting stops external principals receiving delegated items (R-CON-07) — TODO C-WIRE (the connector settings schema: no setting stops delegated items)
PLAT-EP-02 row 4 [SDK 0.2.2-rc.3] with embed-UI present only embed-ui.attention.* (contributed) appear, after every core tool; runs without embed-UI only here (brief) — TODO U-ATTN (embed-ui.attention.* contributed through C-EXT when embed-UI is present)
PLAT-EP-02 row 4a [SDK 0.2.2-rc.3] sessions_list omits a session another principal manages and lists the caller's own (1.23) — TODO covered by C-WIRE-2 / C-WIRE on a real DSH: dsh-connector.wire PLAT-EP-02 4a, RDR-07 / PLAT-EP-02 5, dsh-connector.interactions MSG-09; this suite keeps a tripwire domain (unit level)
PLAT-EP-02 row 5 [SDK 0.2.2-rc.3] refusals expired (a hostRef) and queue-full through the session tools — TODO covered by C-WIRE-2 / C-WIRE on a real DSH: dsh-connector.wire PLAT-EP-02 4a, RDR-07 / PLAT-EP-02 5, dsh-connector.interactions MSG-09; this suite keeps a tripwire domain (unit level)
PLAT-ST-01 row 1 [SDK 0.2.2-rc.3] (none) --managed session asks--> Live(P): one offer event in P's mailbox, offerId <requestId>.r1 — TODO covered by C-WIRE-2 on a real DSH: dsh-connector.interactions APR-01/04/06/07/08/10 (approvals), FLW-02/03/05 (questions); this suite keeps a tripwire domain (unit level)
PLAT-ST-01 row 2 [SDK 0.2.2-rc.3] Live(P) --P answers--> Settled; settlement (by principal) to P — TODO covered by C-WIRE-2 on a real DSH: dsh-connector.interactions APR-01/04/06/07/08/10 (approvals), FLW-02/03/05 (questions); this suite keeps a tripwire domain (unit level)
PLAT-ST-01 row 3 [SDK 0.2.2-rc.3] Live(P) --user answers--> Settled; settlement (by user) to P — TODO covered by C-WIRE-2 on a real DSH: dsh-connector.interactions APR-01/04/06/07/08/10 (approvals), FLW-02/03/05 (questions); this suite keeps a tripwire domain (unit level)
PLAT-ST-01 row 4 [SDK 0.2.2-rc.3] Settled --any answer--> Settled: already-settled / expired, nothing changes — TODO covered by C-WIRE-2 on a real DSH: dsh-connector.interactions APR-01/04/06/07/08/10 (approvals), FLW-02/03/05 (questions); this suite keeps a tripwire domain (unit level)
PLAT-ST-01 row 5 [SDK 0.2.2-rc.3] Live(P) --time passes (fake clock), silence--> Live(P): no timer settles it — TODO covered by C-WIRE-2 on a real DSH: dsh-connector.interactions APR-01/04/06/07/08/10 (approvals), FLW-02/03/05 (questions); this suite keeps a tripwire domain (unit level)
PLAT-ST-01 row 9 [SDK 0.2.2-rc.3] Live(P) --session ends / offer withdrawn--> Retired; retirement to P; a later answer is refused — TODO covered by C-WIRE-2 on a real DSH: dsh-connector.interactions APR-01/04/06/07/08/10 (approvals), FLW-02/03/05 (questions); this suite keeps a tripwire domain (unit level)
WATCH-ST-01 row 8 [SDK 0.2.2-rc.3] Watched(P): S1 is absent from the other principal's sessions_list (1.23) — TODO covered by C-WIRE-2 / C-WIRE on a real DSH: dsh-connector.wire PLAT-EP-02 4a, RDR-07 / PLAT-EP-02 5, dsh-connector.interactions MSG-09; this suite keeps a tripwire domain (unit level)
AUTH-UC-10 main step 1 [SDK 0.2.2-rc.3] the client's 401, both metadata documents with client_id_metadata_document_supported, S256 and authorization_endpoint on the approval listener — TODO C-OAUTH (W2): protected-resource and AS metadata documents, the token endpoint over HTTP
AUTH-UC-10 main step 5 (display) [SDK 0.2.2-rc.3] E5's principal reads ID: agent-w-1 wherever it is shown (R-NAME-08) — TODO U-MARKS (W4): principal shown as ID: <id> wherever it appears
AUTH-UC-10 main step 6 (MCP) [SDK 0.2.2-rc.3] MCP calls succeed at full power with that access token — TODO C-HTTP (W2): MCP calls at full power with the code-grant access token
AUTH-UC-10 post (settings) [SDK 0.2.2-rc.3] native settings show E5 paired with its client-id URL; disable, re-enable and delete work — TODO C-WIRE (W4b): stock SDK clients (both SDKs) and the Python client end to end, metadata authorization_endpoint following the approval port, native settings
AUTH-UC-10 end to end [SDK 0.2.2-rc.3] the DSH SDK client on both SDKs and the Python MCP client authorize and cancel against the wired connector — TODO C-WIRE (W4b): stock SDK clients (both SDKs) and the Python client end to end, metadata authorization_endpoint following the approval port, native settings
AUTH-EP-10 row 1 (DSH listener) [SDK 0.2.2-rc.3] PRM, AS metadata and the token endpoint under https://fb.example, authorization_endpoint on the tunnel — TODO C-OAUTH (W2): protected-resource and AS metadata documents, the token endpoint over HTTP
AUTH-EP-10 row 2 (DSH listener) [SDK 0.2.2-rc.3] the same refusal on DSH's listener — TODO C-OAUTH (W2): protected-resource and AS metadata documents, the token endpoint over HTTP
AUTH-EP-10 row 3 (MCP) [SDK 0.2.2-rc.3] that AT used under http://127.0.0.1 → 401 (other canonical URI) — TODO C-OAUTH (W2): BearerVerifier answers 401 for a revoked or foreign-audience access token
AUTH-EP-10 row 5 [SDK 0.2.2-rc.3] only DSH's listener forwarded: machine exchange works, the page is unreachable (documented in the README) — TODO DOCS (W5): the README tunnel note (only DSH's listener forwarded)
AUTH-EP-10 row 6 (settings) [SDK 0.2.2-rc.3] the connector's settings hold no tunnel, relay or exposure setting — TODO C-WIRE (W4b): stock SDK clients (both SDKs) and the Python client end to end, metadata authorization_endpoint following the approval port, native settings
AUTH-DT-09 row 3 (metadata) [SDK 0.2.2-rc.3] the metadata keeps authorization_endpoint on the default port; MCP and machine exchange work; stock clients accept it — TODO C-OAUTH (W2): protected-resource and AS metadata documents, the token endpoint over HTTP
AUTH-DT-09 row 5 (metadata) [SDK 0.2.2-rc.3] authorization_endpoint follows the new port — TODO C-OAUTH (W2): protected-resource and AS metadata documents, the token endpoint over HTTP
AUTH-ST-05 row 3 (MCP) [SDK 0.2.2-rc.3] the revoked chain's access tokens get 401 at the MCP endpoint — TODO C-OAUTH (W2): BearerVerifier answers 401 for a revoked or foreign-audience access token
AUTH-ST-05 row 6 (MCP) [SDK 0.2.2-rc.3] the entry's access tokens get 401 after disable or delete — TODO C-OAUTH (W2): BearerVerifier answers 401 for a revoked or foreign-audience access token
AUTH-UC-10 end to end (agent_id) [SDK 0.2.2-rc.3] a stock SDK and the Python authorization-code client pass agent_id through the wired connector and get full power with no pair call — TODO C-WIRE (W4b): stock SDK clients (both SDKs) and the Python client end to end, metadata authorization_endpoint following the approval port, native settings
AUTH-UC-06 E1 [SDK 0.2.2-rc.3] a request already past the token check when the revocation lands completes; the next is refused — TODO C-HTTP (W2): the MCP endpoint (401 / 403, query tokens, the id header, which requests count toward the failure limit)
AUTH-UC-07 main step 2 (id header) [SDK 0.2.2-rc.3] v(E1) with Fishball-Agent-Id: agent-a at the MCP endpoint: the same 401 — TODO C-HTTP (W2): the MCP endpoint (401 / 403, query tokens, the id header, which requests count toward the failure limit)
AUTH-UC-07 main step 3 [SDK 0.2.2-rc.3] the connector settings have no directAccess switch — TODO C-WIRE (W4b): the connector settings (no directAccess switch) and the wired endpoint
AUTH-UC-07 E1 [SDK 0.2.2-rc.3] the static header from a disallowed Origin at the MCP endpoint: 403 before any token check — TODO C-HTTP (W2): the MCP endpoint (401 / 403, query tokens, the id header, which requests count toward the failure limit)
AUTH-UC-07 post (limit) [SDK 0.2.2-rc.3] a static-header request counts toward the per-client failure limit like any invalid bearer — TODO C-HTTP (W2): the MCP endpoint (401 / 403, query tokens, the id header, which requests count toward the failure limit)
AUTH-UC-08 main (MCP) [SDK 0.2.2-rc.3] server/discover → tools/list → a tool call → subscriptions/listen with that token — TODO C-TOOLS (W3): server/discover, tools/list, a tool call and subscriptions/listen with the access token
AUTH-EP-01 row 3 (grant) [SDK 0.2.2-rc.3] the refresh_token grant answers invalid_grant for any refresh token not issued to a browser client — TODO C-OAUTH-WEB (W2): the refresh_token GrantHandler answers invalid_grant for any value not issued to a browser client
AUTH-EP-02 row 8b (header) [SDK 0.2.2-rc.3] v(E1) with Fishball-Agent-Id of its bound id at the MCP endpoint: 401 invalid_token — TODO C-HTTP (W2): the MCP endpoint (401 / 403, query tokens, the id header, which requests count toward the failure limit)
AUTH-EP-02 row 1–2, 11–14 [SDK 0.2.2-rc.3] no header, a non-Bearer scheme, query tokens and unauthenticated discover / listen at the MCP endpoint; every 401 byte-identical — TODO C-HTTP (W2): the MCP endpoint (401 / 403, query tokens, the id header, which requests count toward the failure limit)
AUTH-EP-05 row 6 [SDK 0.2.2-rc.3] the comparator itself is constant-time — TODO C-TOKENS (W2): TokenRegistry.match is the constant-time comparator (R-TOK-06)
AUTH-EP-07 row 1 [SDK 0.2.2-rc.3] the same access token with different clientInfo in _meta acts as the same principal — TODO C-TOOLS (W3): server/discover, tools/list, a tool call and subscriptions/listen with the access token
AUTH-EP-07 row 4 [SDK 0.2.2-rc.3] a request field naming another principal is ignored; the call acts as the token's pair — TODO C-TOOLS (W3): server/discover, tools/list, a tool call and subscriptions/listen with the access token
AUTH-EP-09 row 5 (approval) [SDK 0.2.2-rc.3] any other host on the approval listener: refused before authentication — TODO C-OAUTH-WEB (W2): the refresh_token GrantHandler answers invalid_grant for any value not issued to a browser client
AUTH-UC-02 main step 1 [SDK 0.2.2-rc.3] no token: 401 with the bearer challenge and no error= — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
AUTH-UC-02 main step 4 [SDK 0.2.2-rc.3] server/discover and tools/list with the pair-only token list pair only — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
AUTH-UC-02 main step 6 (endpoint) [SDK 0.2.2-rc.3] inbox_poll, subscriptions/listen and tools/list succeed with the same token; a new token request returns scope fishball — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
AUTH-UC-02 E3 [SDK 0.2.2-rc.3] session_start before pair: HTTP 403 insufficient_scope, scope="agent", not-paired; nothing started — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
AUTH-UC-02 post (settings) [SDK 0.2.2-rc.3] native settings show E1 paired, bound id, name, lastSeenAt, connected — TODO C-WIRE (W4b): the tools over MCP end to end, and the native settings status rows
AUTH-UC-04 A1 (endpoint) [SDK 0.2.2-rc.3] id 999: token scope agent:pair; any other call 403 insufficient_scope (id-mismatch) — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
AUTH-UC-04 post (mailbox) [SDK 0.2.2-rc.3] agent B with E1 + 123 sees the original principal's mailbox (R-ID-11) — TODO C-MAILBOX (W2): one durable mailbox per pair
NAME-UC-03 main (endpoint) [SDK 0.2.2-rc.3] set_name with a pair-only token: HTTP 403 insufficient_scope — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
AUTH-EP-03 row 2c [SDK 0.2.2-rc.3] core setting identity.id = "fb.1" is refused id-invalid — TODO F-PAIR (W3): fishball-core's identity.id setting
AUTH-EP-03 row 2d [SDK 0.2.2-rc.3] generated identity.id is fb- + 16 lowercase base32 — TODO F-PAIR (W3): fishball-core's identity.id setting
AUTH-EP-03 row 9 (mailbox) [SDK 0.2.2-rc.3] both clients see the same mailbox — TODO C-MAILBOX (W2): one durable mailbox per pair
AUTH-EP-06 row 1 [SDK 0.2.2-rc.3] server/discover with a pair-only token: ok — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
AUTH-EP-06 row 2 [SDK 0.2.2-rc.3] tools/list with a pair-only token lists pair only — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
AUTH-EP-06 row 4 [SDK 0.2.2-rc.3] sessions_list, session_start, approval_answer, set_name with a pair-only token: 403 insufficient_scope, scope="agent", with that description — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
AUTH-EP-06 row 5 [SDK 0.2.2-rc.3] inbox_poll, inbox_ack with a pair-only token: 403 insufficient_scope, scope="agent", with that description — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
AUTH-EP-06 row 6 [SDK 0.2.2-rc.3] subscriptions/listen with a pair-only token: 403 insufficient_scope, scope="agent", with that description — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
AUTH-EP-06 row 7 [SDK 0.2.2-rc.3] resources/read dsh-agent://events with a pair-only token: 403 insufficient_scope, scope="agent", with that description — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
AUTH-EP-06 row 8 [SDK 0.2.2-rc.3] a contributed tool call with a pair-only token: 403 insufficient_scope, scope="agent", with that description — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
NAME-EP-01 row 12 (schema) [SDK 0.2.2-rc.3] set_name with a non-string, non-null name over MCP: invalid-arguments — TODO C-WIRE (W4b): the tools over MCP end to end, and the native settings status rows
NAME-EP-03 row 2 [SDK 0.2.2-rc.3] pair-only, unbound: HTTP 403 insufficient_scope (not-paired) — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
NAME-EP-03 row 3 [SDK 0.2.2-rc.3] pair-only, bound to another id: HTTP 403 insufficient_scope (id-mismatch) — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
NAME-EP-03 row 4 [SDK 0.2.2-rc.3] no or invalid access token: 401 — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
NAME-EP-04 row 1 [SDK 0.2.2-rc.3] managed-session mark: **ID:** agent-x — TODO U-MARKS (W4): managed marks and the Hand over control
NAME-EP-04 row 2 [SDK 0.2.2-rc.3] Hand over button / dropdown row: "Hand over to ID: agent-x" — TODO U-MARKS (W4): managed marks and the Hand over control
NAME-EP-04 row 3 [SDK 0.2.2-rc.3] token entry status in native settings: ID: agent-x — TODO C-WIRE (W4b): the tools over MCP end to end, and the native settings status rows
NAME-EP-04 row 4 [SDK 0.2.2-rc.3] designated-Fishball setting: ID: agent-x — TODO C-WIRE (W4b): the tools over MCP end to end, and the native settings status rows
NAME-EP-04 row 5 [SDK 0.2.2-rc.3] connector notes: "managed by ID: agent-x" — TODO C-ROUTE (W3): connector notes in sessions ("managed by …")
NAME-EP-04 row 6 [SDK 0.2.2-rc.3] call.principal.name given to contributors is null — TODO C-EXT (W2): call.principal handed to contributors
AUTH-BVA-05 row 5 [SDK 0.2.2-rc.3] a failed request (401) leaves lastSeenAt unchanged — TODO C-HTTP (W2): which requests call PairStore.seen (a 401 never does)
AUTH-DT-02 row 1 [SDK 0.2.2-rc.3] missing / expired / revoked / foreign-audience token: 401 + WWW-Authenticate — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
AUTH-DT-02 row 3 (endpoint) [SDK 0.2.2-rc.3] the HTTP outcome of that power at the MCP endpoint — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
AUTH-DT-02 row 5 (endpoint) [SDK 0.2.2-rc.3] the HTTP outcome of that power at the MCP endpoint — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
AUTH-DT-02 row 7 (endpoint) [SDK 0.2.2-rc.3] the HTTP outcome of that power at the MCP endpoint — TODO C-HTTP (W2): 401 / 403 insufficient_scope at the MCP endpoint, before any tool runs
AUTH-UC-06 main step 2 (MCP) [SDK 0.2.2-rc.3] the next MCP request with any access token of E1 gets 401 on the real endpoint — TODO C-WIRE (C-OAUTH's verifier behind C-HTTP's route in one connector: C-REVOKE never touches access tokens; the verifier half runs in packages/dsh-connector/tests/oauth AUTH-UC-06 main step 2)
WATCH-UC-01 A1 (DSH) [SDK 0.2.2-rc.3] session_message on an idle S1 whose turn ends at once: the watermark is read before the message on a real DSH session — TODO C-WIRE (binding the session source to a real DSH session controller on both SDKs; Fishball 2026-11-14 \#7)
HAND-EP-01 row 2 live [SDK 0.2.2-rc.3] a tools/call of a handover tool name on the live endpoint → the MCP unknown-tool error — TODO C-TOOLS (tools/list and tools/call on the MCP endpoint)
HAND-EP-01 row 3 live [SDK 0.2.2-rc.3] a browser fetch to any path of the loaded connector: no hand-over route, nothing served — TODO C-WIRE (the connector row: nothing but its listed routes is served; the service is a Cordis service of this process only)
AUTH-UC-01 main 2 (fence) [SDK 0.2.2-rc.3] the route is owner-only behind DSH's Host and Origin fence — TODO C-WIRE (the route mounted in a real DSH: owner-only, behind DSH's Host and Origin fence; a non-owner or cross-origin request is refused before it reaches the route)
AUTH-UC-15 E2E [SDK 0.2.2-rc.3] the real Plugins page opens this page from the connector row, and the clipboard holds the value after Copy — TODO E2E (the Plugins page of a real DSH in a browser: the row's configure control opens this page; the clipboard really holds the value)
AUTH-UC-01 hosted (child) [SDK 0.2.2-rc.3] the hosted value is stored in the child's own credential store only — TODO I-HOST (the hosted value stored in the child's credential store only, and left there dead after a delete; no hosted child is launched here)
AUTH-UC-01 post (surfaces) [SDK 0.2.2-rc.3] the settings read-back, every browser response and DSH UI of the wired connector hold no value — TODO C-WIRE (the wired connector: settings read-back, every browser response and DSH UI grepped for the value)
AUTH-UC-01 post (form) [SDK 0.2.2-rc.3] the page shows the entry read-only as unpaired (R-ID-12) — TODO C-WIRE (the read-only pair columns of each entry on the connector's page; R-ID-12)
AUTH-EP-04 row 9 (timing) [SDK 0.2.2-rc.3] the comparison is constant-time over every entry (R-TOK-06) — TODO code review (constant-time compare is not observable black-box without a flaky timing test)
AUTH-DT-05 row 1 (hosted child) [SDK 0.2.2-rc.3] a deleted hosted entry's value stays dead in the child's store until replaced — TODO I-HOST (the hosted value stored in the child's credential store only, and left there dead after a delete; no hosted child is launched here)
AUTH-DT-13 row 5–7 (endpoint) [SDK 0.2.2-rc.3] an entry in a problem gets invalid_client at the token endpoint, and its approval page refuses it — TODO C-WIRE (C-OAUTH's token endpoint over this registry: invalid_client for a disabled, deleted, duplicated or record-less entry)
AUTH-ST-01 row 5 (tokens) [SDK 0.2.2-rc.3] 401 for its access tokens and invalid_client at the token endpoint — TODO C-WIRE (C-OAUTH's access tokens invalidated through onRevoked and the entry generation)
AUTH-ST-01 row 12 (endpoint) [SDK 0.2.2-rc.3] invalid_client at the token endpoint and 401 at the MCP endpoint — TODO C-WIRE (C-OAUTH's access tokens invalidated through onRevoked and the entry generation)
C-WIRE-R3 removeToken (absent key) [SDK 0.2.2-rc.3] removeToken of an absent key resolves with nothing changed — TODO I-SUCCEED (retire through the real SettingsWriter on a real DSH)
C-WIRE-R15 unknown session rejects [SDK 0.2.2-rc.3] SessionNotes.system of an unknown session rejects (connector-internal: not reachable through a public surface) — TODO C-REVOKE (module level: the revocation suite's port journal)
C-WIRE-R16 no connector-missing (with embed-UI) [SDK 0.2.2-rc.3] with the V3 connector loaded, embed-UI logs no connector-missing line — TODO U-WIRE (owns dsh-connector-ui and its tests)
C-WIRE-R16 availability (no legacy) [SDK 0.2.2-rc.3] embed-UI's availability answer has no legacy field; services {connector: true} — TODO U-WIRE (owns dsh-connector-ui and its tests)
C-WIRE-R16 no V2 frame [SDK 0.2.2-rc.3] embed-UI never draws the V2 frame and no longer reaches the V2 dshConnector service — TODO U-WIRE (owns dsh-connector-ui and its tests)
C-WIRE-R16 V2 only = no connector [SDK 0.2.2-rc.3] with only the V2 dshConnector, embed-UI logs one connector-missing error and registers nothing (Q-U1) — TODO U-WIRE (owns dsh-connector-ui and its tests)
C-WIRE-R16 no limits card [SDK 0.2.2-rc.3] embed-UI registers no connector Plugins card (the limits moved to the connector's settings page) — TODO U-WIRE (owns dsh-connector-ui and its tests)
HOST-* hosted child [SDK 0.2.2-rc.3] a launched hosted child pairing with createHosted's value — TODO I-HOST / X-MATRIX (a launched hosted child; this suite launches none)
PLAT-EP-03 row 1 [SDK 0.2.2-rc.3] loading the connector serves no HTML route in the host (the approval page lives on its own listener) — TODO X-MATRIX (PLAT-EP-03 rows 2–6 on a real DSH: Plugins page install, enable, disable, list)
PLAT-EP-03 row 2 [SDK 0.2.2-rc.3] the instance has no browser client and no session service injected — TODO X-MATRIX (PLAT-EP-03 rows 2–6 on a real DSH: Plugins page install, enable, disable, list)
PLAT-EP-03 row 4 [SDK 0.2.2-rc.3] fishball-ui ships inside core with no separate plugin entry — TODO X-MATRIX (PLAT-EP-03 rows 2–6 on a real DSH: Plugins page install, enable, disable, list)
PLAT-EP-03 row 5 [SDK 0.2.2-rc.3] each package installs, enables, disables and lists on DSH's own Plugins page — TODO X-MATRIX (PLAT-EP-03 rows 2–6 on a real DSH: Plugins page install, enable, disable, list)
PLAT-EP-03 row 6 [SDK 0.2.2-rc.3] no file writes outside their own folders or profile rows; no host patch — TODO X-MATRIX (PLAT-EP-03 rows 2–6 on a real DSH: Plugins page install, enable, disable, list)
R-EMBED e2e [SDK 0.2.2-rc.3] the moved UI in a browser on both SDKs — TODO E2E-UI (W6 browser flows; no browser in this suite)
UIM-UC-01 A2 [SDK 0.2.2-rc.3] the frame reloads → a new ticket is used; the old one is rejected by the child — TODO X-MATRIX / E2E-UI (a real child: the page loads, cookie redemption, ticket replay; I-HOST's real locator)
UIM-UC-01 E2 [SDK 0.2.2-rc.3] replaying a used admission URL is rejected by the child — TODO X-MATRIX / E2E-UI (a real child: the page loads, cookie redemption, ticket replay; I-HOST's real locator)
UIM-UC-01 E5 [SDK 0.2.2-rc.3] a ticket minted for localhost is redeemed at 127.0.0.1 → refused by the child — TODO X-MATRIX / E2E-UI (a real child: the page loads, cookie redemption, ticket replay; I-HOST's real locator)
UIM-UC-01 post [SDK 0.2.2-rc.3] the child turns the ticket into its own login cookie; the page, its network responses and the child never see the launch token — TODO X-MATRIX / E2E-UI (a real child: the page loads, cookie redemption, ticket replay; I-HOST's real locator)
UIM-EP-01 row 3 [SDK 0.2.2-rc.3] connector services, no dshInstanceChild → marks and Hand over — TODO MARKS (DESIGN.md §28: managed marks, Hand over / Take back are dsh-agent-connector's part; packages/dsh-connector/tests/marks)
UIM-EP-01 row 3 [SDK 0.2.2-rc.3] connector services, no dshInstanceChild → fish light and the contributed tools — TODO U-DRAW (the fish light and the contributed tools; packages/dsh-connector/ui/tests/draw)
UIM-EP-01 row 4 [SDK 0.2.2-rc.3] all services → marks, Hand over, fish light and the contributed tools too — TODO MARKS (DESIGN.md §28: managed marks, Hand over / Take back are dsh-agent-connector's part; packages/dsh-connector/tests/marks)
UIM-EP-01 row 6 [SDK 0.2.2-rc.3] the instance disabled → marks, Hand over, fish light and the tools, as \#3 — TODO MARKS (DESIGN.md §28: managed marks, Hand over / Take back are dsh-agent-connector's part; packages/dsh-connector/tests/marks)
UIM-EP-02 row 1–3, 5 [SDK 0.2.2-rc.3] the framed child page loads under each loopback name (a real child and its cookie redemption) — TODO X-MATRIX / E2E-UI (a real child: the page loads, cookie redemption, ticket replay; I-HOST's real locator)
UIM-EP-02 row 6 [SDK 0.2.2-rc.3] a ticket replayed under another loopback name is refused (bound to its hostname) — TODO X-MATRIX / E2E-UI (a real child: the page loads, cookie redemption, ticket replay; I-HOST's real locator)
UIM-DT-01 row 7 [SDK 0.2.2-rc.3] I + U: no relay over the lifecycle wire — TODO X-MATRIX (row 7: no traffic over the lifecycle wire other than lifecycle)
UIM-DT-01 C-WIRE [SDK 0.2.2-rc.3] full real connector row supplies dshConnectorUi (C-WIRE; stand-in used above)
```

### Instance

Same worktree and wired lab SDK for both runs: Node 24.22.2, DSH 0.2.2-rc.3 only, browser disabled, isolated HOME/XDG/temp/npm cache, normal workspace package runner, no release integrations. Logs: before-dsh-instance.tap and final-dsh-instance.tap; wall sample metadata: wall.jsonl. One clean before and one clean after: not a median or controlled benchmark; concurrent worktree agents may affect timing.

| Metric | Before | After |
|---|---:|---:|
| Tracked production/tool LOC | 12137 | 12137 |
| Tracked test/support LOC | 16220 | 16093 |
| Runner-discovered test files | 47 | 47 |
| TAP tests (all executed and passed) | 1271 | 1122 |
| Failed/cancelled/skipped/TODO | 0 | 0 |
| Runner wall seconds | 35.84 | 31.00 |

149 fewer executable cases (11.7%, short of ~50%); 127 fewer physical test/support lines. Step 1 plan's test LOC of 16222 is not used as the before numerator; the same tracked-file procedure was applied to current HEAD and worktree. An intermediate run ('after') caught a fixture registration typo, corrected before 'final'.

#### Retained observable contracts and rationale

- Readiness still requires all gates; child and host each refuse an unsafe published origin, the origin boundary keeps the complete unsafe matrix, and late signals after stop remain covered. Shutdown/restart/HMR/owner succession suites unchanged.
- Placement still covers live/copy transitions, disabled bundles, interrupted placement, exact exclusions and refused paths, owned retirement on restart, near misses, unrelated packages, and foreign slot/vendor safety.
- Permission oracles assert actual modes, untouched symlink targets and preserved sentinel content. Hosted-record permission/redaction/notice and provider/credential suites unchanged.
- Onboarding still tests absent channel, a failed read and a catalog sans namespace; durable choice/refusals, marker modes, reload and completion races unchanged.
- Updates still cover opening during active work, visibility, stale responses, error retry, progress, quiet staged/idle, verification/rollback gates and staged restart; job execution/coalescing/stop on first error unchanged.

DIR-EP-01/02: keep empty and relative-subpath at ensure boundary, relative-subpath at layout wiring. DIR-EP-04 ancestor → DIR-EP-03 ancestor, retaining layout alias. DIR-BVA-06 → DIR-ST-05 idempotent private reuse. DIR-BVA-07 0755 → DIR-ST-08 (private mode plus sentinel); 0744/0711 → 0750 and 0705 (group and other non-write bits); keep single read/x bit boundaries and 0555/0500 owner mode. DIR-BVA-09 0722/0770/0707/0775/0757 → 0720/0702 single write bits plus 0777 combined and 0520 no-owner-write. DIR-DT-14 → DIR-ST-20; DIR-DT-15 all → DIR-ST-19 (representative 0755 through layout), DIR-BVA-07 + DIR-ST-08 (full mask mechanism). DIR-DT-16 except 0720 → DIR-BVA-09 boundary cases; retain layout writable refusal, link and file. DIR-EP-12 0600 → DIR-EP-12 0700 and DIR-DT-18. DIR-BVA-22 → DIR-EP-21 repeat call; DIR-BVA-23 0750/0711/0775/0777 → 0755 non-write and 0720/0702 independent write bits.

IREADY-DT-01: 32 Cartesian rows → all-ready (15) and one missing gate at a time (14/13/11/7/31), plus IREADY-ST-02 cold → stop → late signals. DT-02 and EP-04 use representative unsafe origin once per child/host caller; EP-01 retains all origin partitions.

CPU-ST-POLL idle/staged → CPU-POLL-IDLE; mounted running → existing running-to-staged trajectory (also verifies progress); mounted checking remains. CPU-EP-LINE staged/on → same trajectory. CPU-POLL-REG → CPU-POLL-CHECK hidden empty, first read. CPU-POLL-CHECK/JOB Cartesian timing×visibility → partitioned rows, retain both time boundaries, both visibility modes, all outcomes, and both job actions crossed with each job outcome. CPU-POLL-IDLE/ERR/UNMOUNT redundant visibility copies → retained partition rows with visibility represented; stale success and all stale failures unchanged.

ONBOARD-HOST-DT-02/03/04 → DT-02 cold → read rejection → namespace absent, asserts unchanged incomplete state, no marker, then preserved catalog. Completion, saved choice and race tests are unchanged.

SHIP-DT-01: keep every positive kind with no exclusion, folder-before and folder-after on every kind, and one single-file exclusion per kind. Keep slashless normalization, nonexistent and sibling-prefix exclusions on folder recursion rather than multiplying these by include kind and order; keep SHIP-EP-01/02 and composition regression.

PLACE-RETIRED-03: absent → second copy start after cleanup; declared-both/leftovers-only → combined declared copies + leftovers, with absent and stale-manifest boundaries still exercised by the surviving undeclared copies row and restart. Keep single-copy cases for both directories. PLACE-RETIRED-01/02 live/copy wiring and -04/-05 link and foreign directory safety stay unchanged.

#### Exact baseline TAP names missing from final (includes renamed cases)

All mapped surviving cases use SDK 0.2.2-rc.3. For replacements shown as case ID + partition, the descriptions above explain which oracle survives. Cases removed from Cartesian matrices are mapped to the relevant control or representatives rather than claiming the exact removed combination still executes.

- CPU-POLL-REG hidden check, empty result [SDK 0.2.2-rc.3] a hidden tab leaves "Checking for updates…" within two intervals once the Host reports the check done with no rows
  → CPU-POLL-CHECK hidden, empty result, done on read 1
- CPU-POLL-CHECK visible, empty result, done on read 1 [SDK 0.2.2-rc.3] idle → checking → done: the outcome shows at the completing read, then polling stops
  → CPU-POLL-CHECK hidden, empty result, done on read 1
- CPU-POLL-CHECK visible, empty result, done on read 3 [SDK 0.2.2-rc.3] idle → checking → done: the outcome shows at the completing read, then polling stops
  → CPU-POLL-CHECK hidden, empty result, done on read 1
- CPU-POLL-CHECK visible, one update, done on read 1 [SDK 0.2.2-rc.3] idle → checking → done: the outcome shows at the completing read, then polling stops
  → CPU-POLL-CHECK visible, one update, done on read 3
- CPU-POLL-CHECK visible, up to date, done on read 1 [SDK 0.2.2-rc.3] idle → checking → done: the outcome shows at the completing read, then polling stops
  → CPU-POLL-CHECK hidden, up to date, done on read 3
- CPU-POLL-CHECK visible, up to date, done on read 3 [SDK 0.2.2-rc.3] idle → checking → done: the outcome shows at the completing read, then polling stops
  → CPU-POLL-CHECK hidden, up to date, done on read 3
- CPU-POLL-CHECK visible, failed job item, done on read 3 [SDK 0.2.2-rc.3] idle → checking → done: the outcome shows at the completing read, then polling stops
  → CPU-POLL-CHECK visible, failed job item, done on read 1
- CPU-POLL-JOB visible, Update to, failed, done on read 3 [SDK 0.2.2-rc.3] idle → job running → outcome: progress until the completing read, then the outcome, then polling stops
  → CPU-POLL-JOB visible, Update to, failed, done on read 1
- CPU-POLL-JOB visible, Update to, staged, done on read 1 [SDK 0.2.2-rc.3] idle → job running → outcome: progress until the completing read, then the outcome, then polling stops
  → CPU-POLL-JOB hidden, Update to, staged, done on read 3
- CPU-POLL-JOB visible, Update to, staged, done on read 3 [SDK 0.2.2-rc.3] idle → job running → outcome: progress until the completing read, then the outcome, then polling stops
  → CPU-POLL-JOB hidden, Update to, staged, done on read 3
- CPU-POLL-JOB visible, Update all, failed, done on read 1 [SDK 0.2.2-rc.3] idle → job running → outcome: progress until the completing read, then the outcome, then polling stops
  → CPU-POLL-JOB hidden, Update all, failed, done on read 1
- CPU-POLL-JOB visible, Update all, failed, done on read 3 [SDK 0.2.2-rc.3] idle → job running → outcome: progress until the completing read, then the outcome, then polling stops
  → CPU-POLL-JOB hidden, Update all, failed, done on read 1
- CPU-POLL-JOB visible, Update all, staged, done on read 1 [SDK 0.2.2-rc.3] idle → job running → outcome: progress until the completing read, then the outcome, then polling stops
  → CPU-POLL-JOB visible, Update all, staged, done on read 3
- CPU-POLL-IDLE visible, staged, restart pending [SDK 0.2.2-rc.3] nothing runs: no GET plugins/updates over several intervals
  → CPU-POLL-IDLE hidden, staged, restart pending
- CPU-POLL-IDLE visible, finished failed job [SDK 0.2.2-rc.3] nothing runs: no GET plugins/updates over several intervals
  → CPU-POLL-IDLE hidden, finished failed job
- CPU-POLL-ERR visible, network error [SDK 0.2.2-rc.3] a failed read during a check keeps "Checking…" and the poll; the next successful done read clears it
  → CPU-POLL-ERR hidden, network error
- CPU-POLL-UNMOUNT visible [SDK 0.2.2-rc.3] unmounting the tab while a check runs stops its reads
  → CPU-POLL-UNMOUNT hidden
- CPU-POLL-CHECK hidden, empty result, done on read 3 [SDK 0.2.2-rc.3] idle → checking → done: the outcome shows at the completing read, then polling stops
  → CPU-POLL-CHECK hidden, empty result, done on read 1
- CPU-POLL-CHECK hidden, one update, done on read 1 [SDK 0.2.2-rc.3] idle → checking → done: the outcome shows at the completing read, then polling stops
  → CPU-POLL-CHECK visible, one update, done on read 3
- CPU-POLL-CHECK hidden, one update, done on read 3 [SDK 0.2.2-rc.3] idle → checking → done: the outcome shows at the completing read, then polling stops
  → CPU-POLL-CHECK visible, one update, done on read 3
- CPU-POLL-CHECK hidden, up to date, done on read 1 [SDK 0.2.2-rc.3] idle → checking → done: the outcome shows at the completing read, then polling stops
  → CPU-POLL-CHECK hidden, up to date, done on read 3
- CPU-POLL-CHECK hidden, failed job item, done on read 1 [SDK 0.2.2-rc.3] idle → checking → done: the outcome shows at the completing read, then polling stops
  → CPU-POLL-CHECK visible, failed job item, done on read 1
- CPU-POLL-CHECK hidden, failed job item, done on read 3 [SDK 0.2.2-rc.3] idle → checking → done: the outcome shows at the completing read, then polling stops
  → CPU-POLL-CHECK visible, failed job item, done on read 1
- CPU-POLL-JOB hidden, Update to, failed, done on read 1 [SDK 0.2.2-rc.3] idle → job running → outcome: progress until the completing read, then the outcome, then polling stops
  → CPU-POLL-JOB visible, Update to, failed, done on read 1
- CPU-POLL-JOB hidden, Update to, failed, done on read 3 [SDK 0.2.2-rc.3] idle → job running → outcome: progress until the completing read, then the outcome, then polling stops
  → CPU-POLL-JOB visible, Update to, failed, done on read 1
- CPU-POLL-JOB hidden, Update to, staged, done on read 1 [SDK 0.2.2-rc.3] idle → job running → outcome: progress until the completing read, then the outcome, then polling stops
  → CPU-POLL-JOB hidden, Update to, staged, done on read 3
- CPU-POLL-JOB hidden, Update all, failed, done on read 3 [SDK 0.2.2-rc.3] idle → job running → outcome: progress until the completing read, then the outcome, then polling stops
  → CPU-POLL-JOB hidden, Update all, failed, done on read 1
- CPU-POLL-JOB hidden, Update all, staged, done on read 1 [SDK 0.2.2-rc.3] idle → job running → outcome: progress until the completing read, then the outcome, then polling stops
  → CPU-POLL-JOB visible, Update all, staged, done on read 3
- CPU-POLL-JOB hidden, Update all, staged, done on read 3 [SDK 0.2.2-rc.3] idle → job running → outcome: progress until the completing read, then the outcome, then polling stops
  → CPU-POLL-JOB visible, Update all, staged, done on read 3
- CPU-POLL-IDLE hidden, idle [SDK 0.2.2-rc.3] nothing runs: no GET plugins/updates over several intervals
  → CPU-POLL-IDLE visible, idle
- CPU-POLL-IDLE hidden, staged, next start [SDK 0.2.2-rc.3] nothing runs: no GET plugins/updates over several intervals
  → CPU-POLL-IDLE visible, staged, next start
- CPU-POLL-ERR hidden, HTTP 500 [SDK 0.2.2-rc.3] a failed read during a check keeps "Checking…" and the poll; the next successful done read clears it
  → CPU-POLL-ERR visible, HTTP 500
- CPU-POLL-ERR hidden, ok false [SDK 0.2.2-rc.3] a failed read during a check keeps "Checking…" and the poll; the next successful done read clears it
  → CPU-POLL-ERR visible, ok false
- CPU-ST-POLL checking [SDK 0.2.2-rc.3] GET plugins/updates about once a second only while a check or job runs: true
  → CPU-ST-POLL checking
- CPU-ST-POLL job running [SDK 0.2.2-rc.3] GET plugins/updates about once a second only while a check or job runs: true
  → CPU-ST-POLL running → staged
- CPU-ST-POLL staged only [SDK 0.2.2-rc.3] GET plugins/updates about once a second only while a check or job runs: false
  → CPU-POLL-IDLE hidden, staged, restart pending
- CPU-ST-POLL idle [SDK 0.2.2-rc.3] GET plugins/updates about once a second only while a check or job runs: false
  → CPU-POLL-IDLE visible, idle
- CPU-ST-POLL running → staged → cleared [SDK 0.2.2-rc.3] the tab follows the job and stops reading once it no longer runs
  → CPU-ST-POLL running → staged
- CPU-EP-LINE staged, instance on [SDK 0.2.2-rc.3] the one status line says: /Restart needed/
  → CPU-ST-POLL running → staged
- DIR-EP-02 empty string [SDK 0.2.2-rc.3] prepareLayout rejects non-absolute mainHome (empty string) with INVALID_MAIN_HOME
  → DIR-EP-02 relative subpath
- DIR-EP-01 current dot [SDK 0.2.2-rc.3] ensureFishballDirectory rejects non-absolute mainHome (current dot) with INVALID_MAIN_HOME
  → DIR-EP-01 empty string; DIR-EP-01 relative subpath
- DIR-EP-02 current dot [SDK 0.2.2-rc.3] prepareLayout rejects non-absolute mainHome (current dot) with INVALID_MAIN_HOME
  → DIR-EP-02 relative subpath
- DIR-EP-01 single relative segment [SDK 0.2.2-rc.3] ensureFishballDirectory rejects non-absolute mainHome (single relative segment) with INVALID_MAIN_HOME
  → DIR-EP-01 empty string; DIR-EP-01 relative subpath
- DIR-EP-02 single relative segment [SDK 0.2.2-rc.3] prepareLayout rejects non-absolute mainHome (single relative segment) with INVALID_MAIN_HOME
  → DIR-EP-02 relative subpath
- DIR-EP-04 ancestor [SDK 0.2.2-rc.3] prepareLayout rejects symlinked mainHome (ancestor) with INVALID_MAIN_HOME and creates nothing
  → DIR-EP-03 alias; DIR-EP-03 ancestor
- DIR-BVA-06 main [SDK 0.2.2-rc.3] BVA: existing 0o700 <mainHome>/fishball succeeds unchanged at 0o700
  → DIR-ST-05 main
- DIR-BVA-07 row 0o755 (group+other rx) [SDK 0.2.2-rc.3] BVA/EP tightenable mode 0o755 (group+other rx): succeeds and tightens to 0o700
  → DIR-ST-08 main
- DIR-BVA-07 row 0o711 (group+other x only) [SDK 0.2.2-rc.3] BVA/EP tightenable mode 0o711 (group+other x only): succeeds and tightens to 0o700
  → DIR-BVA-07 row 0o750 (group rx only); DIR-BVA-07 row 0o705 (other rx only); DIR-BVA-07 row 0o740 (group r only); DIR-BVA-07 row 0o704 (other r only); DIR-BVA-07 row 0o710 (group x only); DIR-BVA-07 row 0o701 (other x only); DIR-BVA-07 row 0o555 (no owner write -> 0o500 without escalating owner w); DIR-BVA-07 row 0o500 (owner rx already private -> stays 0o500)
- DIR-BVA-07 row 0o744 (group+other r only) [SDK 0.2.2-rc.3] BVA/EP tightenable mode 0o744 (group+other r only): succeeds and tightens to 0o700
  → DIR-BVA-07 row 0o750 (group rx only); DIR-BVA-07 row 0o705 (other rx only); DIR-BVA-07 row 0o740 (group r only); DIR-BVA-07 row 0o704 (other r only); DIR-BVA-07 row 0o710 (group x only); DIR-BVA-07 row 0o701 (other x only); DIR-BVA-07 row 0o555 (no owner write -> 0o500 without escalating owner w); DIR-BVA-07 row 0o500 (owner rx already private -> stays 0o500)
- DIR-BVA-09 row 0o722 (group-write + other-write only) [SDK 0.2.2-rc.3] BVA/EP refused writable mode 0o722 (group-write + other-write only): fails with UNSAFE_DIRECTORY and leaves mode unchanged
  → DIR-BVA-09 row 0o720 (boundary: group-write bit only); DIR-BVA-09 row 0o702 (boundary: other-write bit only); DIR-BVA-09 row 0o777 (world-writable); DIR-BVA-09 row 0o520 (no owner write + group-write)
- DIR-BVA-09 row 0o770 (group rwx) [SDK 0.2.2-rc.3] BVA/EP refused writable mode 0o770 (group rwx): fails with UNSAFE_DIRECTORY and leaves mode unchanged
  → DIR-BVA-09 row 0o720 (boundary: group-write bit only); DIR-BVA-09 row 0o702 (boundary: other-write bit only); DIR-BVA-09 row 0o777 (world-writable); DIR-BVA-09 row 0o520 (no owner write + group-write)
- DIR-BVA-09 row 0o707 (other rwx) [SDK 0.2.2-rc.3] BVA/EP refused writable mode 0o707 (other rwx): fails with UNSAFE_DIRECTORY and leaves mode unchanged
  → DIR-BVA-09 row 0o720 (boundary: group-write bit only); DIR-BVA-09 row 0o702 (boundary: other-write bit only); DIR-BVA-09 row 0o777 (world-writable); DIR-BVA-09 row 0o520 (no owner write + group-write)
- DIR-BVA-09 row 0o775 (group-writable + other rx) [SDK 0.2.2-rc.3] BVA/EP refused writable mode 0o775 (group-writable + other rx): fails with UNSAFE_DIRECTORY and leaves mode unchanged
  → DIR-BVA-09 row 0o720 (boundary: group-write bit only); DIR-BVA-09 row 0o702 (boundary: other-write bit only); DIR-BVA-09 row 0o777 (world-writable); DIR-BVA-09 row 0o520 (no owner write + group-write)
- DIR-BVA-09 row 0o757 (other-writable + group rx) [SDK 0.2.2-rc.3] BVA/EP refused writable mode 0o757 (other-writable + group rx): fails with UNSAFE_DIRECTORY and leaves mode unchanged
  → DIR-BVA-09 row 0o720 (boundary: group-write bit only); DIR-BVA-09 row 0o702 (boundary: other-write bit only); DIR-BVA-09 row 0o777 (world-writable); DIR-BVA-09 row 0o520 (no owner write + group-write)
- DIR-EP-12 main [SDK 0.2.2-rc.3] EP: <mainHome>/fishball is a regular file (0o600) -> refuses with UNSAFE_DIRECTORY and keeps file intact
  → DIR-EP-12 main
- DIR-DT-14 main [SDK 0.2.2-rc.3] DT: existing 0o700 <mainHome>/fishball -> prepareLayout succeeds and keeps 0o700
  → DIR-ST-20 main
- DIR-DT-15 row 0o755 [SDK 0.2.2-rc.3] DT: prepareLayout tightens pre-existing 0o755 <mainHome>/fishball to 0o700
  → DIR-ST-19 main
- DIR-DT-15 row 0o750 [SDK 0.2.2-rc.3] DT: prepareLayout tightens pre-existing 0o750 <mainHome>/fishball to 0o700
  → DIR-ST-19 main
- DIR-DT-15 row 0o711 [SDK 0.2.2-rc.3] DT: prepareLayout tightens pre-existing 0o711 <mainHome>/fishball to 0o700
  → DIR-ST-19 main
- DIR-DT-15 row 0o744 [SDK 0.2.2-rc.3] DT: prepareLayout tightens pre-existing 0o744 <mainHome>/fishball to 0o700
  → DIR-ST-19 main
- DIR-DT-15 row 0o705 [SDK 0.2.2-rc.3] DT: prepareLayout tightens pre-existing 0o705 <mainHome>/fishball to 0o700
  → DIR-ST-19 main
- DIR-DT-16 row 0o720 (boundary: group-write bit only) [SDK 0.2.2-rc.3] DT: prepareLayout refuses 0o720 (boundary: group-write bit only) <mainHome>/fishball with UNSAFE_DIRECTORY and leaves mode unchanged
  → DIR-BVA-09 row 0o720 (boundary: group-write bit only); DIR-BVA-09 row 0o702 (boundary: other-write bit only); DIR-BVA-09 row 0o777 (world-writable); DIR-BVA-09 row 0o520 (no owner write + group-write)
- DIR-DT-16 row 0o702 (boundary: other-write bit only) [SDK 0.2.2-rc.3] DT: prepareLayout refuses 0o702 (boundary: other-write bit only) <mainHome>/fishball with UNSAFE_DIRECTORY and leaves mode unchanged
  → DIR-BVA-09 row 0o720 (boundary: group-write bit only); DIR-BVA-09 row 0o702 (boundary: other-write bit only); DIR-BVA-09 row 0o777 (world-writable); DIR-BVA-09 row 0o520 (no owner write + group-write)
- DIR-DT-16 row 0o722 (group-write + other-write only) [SDK 0.2.2-rc.3] DT: prepareLayout refuses 0o722 (group-write + other-write only) <mainHome>/fishball with UNSAFE_DIRECTORY and leaves mode unchanged
  → DIR-BVA-09 row 0o720 (boundary: group-write bit only); DIR-BVA-09 row 0o702 (boundary: other-write bit only); DIR-BVA-09 row 0o777 (world-writable); DIR-BVA-09 row 0o520 (no owner write + group-write)
- DIR-DT-16 row 0o770 (group rwx) [SDK 0.2.2-rc.3] DT: prepareLayout refuses 0o770 (group rwx) <mainHome>/fishball with UNSAFE_DIRECTORY and leaves mode unchanged
  → DIR-BVA-09 row 0o720 (boundary: group-write bit only); DIR-BVA-09 row 0o702 (boundary: other-write bit only); DIR-BVA-09 row 0o777 (world-writable); DIR-BVA-09 row 0o520 (no owner write + group-write)
- DIR-DT-16 row 0o707 (other rwx) [SDK 0.2.2-rc.3] DT: prepareLayout refuses 0o707 (other rwx) <mainHome>/fishball with UNSAFE_DIRECTORY and leaves mode unchanged
  → DIR-BVA-09 row 0o720 (boundary: group-write bit only); DIR-BVA-09 row 0o702 (boundary: other-write bit only); DIR-BVA-09 row 0o777 (world-writable); DIR-BVA-09 row 0o520 (no owner write + group-write)
- DIR-DT-16 row 0o775 (group-writable + other rx) [SDK 0.2.2-rc.3] DT: prepareLayout refuses 0o775 (group-writable + other rx) <mainHome>/fishball with UNSAFE_DIRECTORY and leaves mode unchanged
  → DIR-BVA-09 row 0o720 (boundary: group-write bit only); DIR-BVA-09 row 0o702 (boundary: other-write bit only); DIR-BVA-09 row 0o777 (world-writable); DIR-BVA-09 row 0o520 (no owner write + group-write)
- DIR-DT-16 row 0o757 (other-writable + group rx) [SDK 0.2.2-rc.3] DT: prepareLayout refuses 0o757 (other-writable + group rx) <mainHome>/fishball with UNSAFE_DIRECTORY and leaves mode unchanged
  → DIR-BVA-09 row 0o720 (boundary: group-write bit only); DIR-BVA-09 row 0o702 (boundary: other-write bit only); DIR-BVA-09 row 0o777 (world-writable); DIR-BVA-09 row 0o520 (no owner write + group-write)
- DIR-DT-16 row 0o777 (world-writable) [SDK 0.2.2-rc.3] DT: prepareLayout refuses 0o777 (world-writable) <mainHome>/fishball with UNSAFE_DIRECTORY and leaves mode unchanged
  → DIR-BVA-09 row 0o720 (boundary: group-write bit only); DIR-BVA-09 row 0o702 (boundary: other-write bit only); DIR-BVA-09 row 0o777 (world-writable); DIR-BVA-09 row 0o520 (no owner write + group-write)
- DIR-DT-16 row 0o520 (no owner write + group-write) [SDK 0.2.2-rc.3] DT: prepareLayout refuses 0o520 (no owner write + group-write) <mainHome>/fishball with UNSAFE_DIRECTORY and leaves mode unchanged
  → DIR-BVA-09 row 0o720 (boundary: group-write bit only); DIR-BVA-09 row 0o702 (boundary: other-write bit only); DIR-BVA-09 row 0o777 (world-writable); DIR-BVA-09 row 0o520 (no owner write + group-write)
- DIR-EP-21 main [SDK 0.2.2-rc.3] creates non-existent directory with mode 0o700
  → DIR-EP-21 main
- DIR-BVA-22 main [SDK 0.2.2-rc.3] accepts existing 0o700 directory unchanged
  → DIR-EP-21 main
- DIR-BVA-23 row 0o750 [SDK 0.2.2-rc.3] refuses existing 0o750 directory with UNSAFE_DIRECTORY without loosening or tightening mode
  → DIR-BVA-23 row 0o755; DIR-BVA-23 row 0o720; DIR-BVA-23 row 0o702
- DIR-BVA-23 row 0o711 [SDK 0.2.2-rc.3] refuses existing 0o711 directory with UNSAFE_DIRECTORY without loosening or tightening mode
  → DIR-BVA-23 row 0o755; DIR-BVA-23 row 0o720; DIR-BVA-23 row 0o702
- DIR-BVA-23 row 0o775 [SDK 0.2.2-rc.3] refuses existing 0o775 directory with UNSAFE_DIRECTORY without loosening or tightening mode
  → DIR-BVA-23 row 0o755; DIR-BVA-23 row 0o720; DIR-BVA-23 row 0o702
- DIR-BVA-23 row 0o777 [SDK 0.2.2-rc.3] refuses existing 0o777 directory with UNSAFE_DIRECTORY without loosening or tightening mode
  → DIR-BVA-23 row 0o755; DIR-BVA-23 row 0o720; DIR-BVA-23 row 0o702
- ONBOARD-HOST-DT-02 main [SDK 0.2.2-rc.3] DT-2: marker absent + childModel() undefined -> completed=false, needed=null, childReady=false
  → ONBOARD-HOST-DT-02 not ready
- ONBOARD-HOST-DT-03 main [SDK 0.2.2-rc.3] DT-3: marker absent + childModel.read() throws -> completed=false, needed=null, childReady=false
  → ONBOARD-HOST-DT-02 not ready
- ONBOARD-HOST-DT-04 main [SDK 0.2.2-rc.3] DT-4: marker absent + namespacePresent=false -> completed=false, needed=null, childReady=false, catalog preserved
  → ONBOARD-HOST-DT-02 not ready
- PLACE-RETIRED-03 absent [SDK 0.2.2-rc.3] DT board copy state × near misses → copy start → restart: deletes every board-owned copy and leftover, keeps everything else
  → PLACE-RETIRED-03 both copies, undeclared; PLACE-RETIRED-03 both copies and swap leftovers
- PLACE-RETIRED-03 both copies, declared [SDK 0.2.2-rc.3] DT board copy state × near misses → copy start → restart: deletes every board-owned copy and leftover, keeps everything else
  → PLACE-RETIRED-03 both copies, undeclared; PLACE-RETIRED-03 both copies and swap leftovers
- PLACE-RETIRED-03 swap leftovers only [SDK 0.2.2-rc.3] DT board copy state × near misses → copy start → restart: deletes every board-owned copy and leftover, keeps everything else
  → PLACE-RETIRED-03 both copies, undeclared; PLACE-RETIRED-03 both copies and swap leftovers
- SHIP-DT-01 folder × folderNoSlash × before [SDK 0.2.2-rc.3] folder entry, folder without slash, exclusion before: ["!ui/tests","ui/"] ships ["ui/a.js","ui/b.css","ui/tests-helper.js","ui/testsuite/x.js","ui/sub/c.js"]
  → SHIP-DT-01 folder × folderNoSlash × after
- SHIP-DT-01 folder × file × before [SDK 0.2.2-rc.3] folder entry, single file, exclusion before: ["!ui/tests/a.test.js","ui/"] ships ["ui/a.js","ui/b.css","ui/tests/deep/b.test.js","ui/tests-helper.js","ui/testsuite/x.js","ui/sub/c.js"]
  → SHIP-DT-01 folder × file × after
- SHIP-DT-01 folder × missing × before [SDK 0.2.2-rc.3] folder entry, nonexistent path, not refused, exclusion before: ["!ui/ghost/","ui/"] ships ["ui/a.js","ui/b.css","ui/tests/a.test.js","ui/tests/deep/b.test.js","ui/tests-helper.js","ui/testsuite/x.js","ui/sub/c.js"]
  → SHIP-DT-01 folder × missing × after
- SHIP-DT-01 folder × prefix × before [SDK 0.2.2-rc.3] folder entry, prefix of sibling names, exclusion before: ["!ui/test","ui/"] ships ["ui/a.js","ui/b.css","ui/tests/a.test.js","ui/tests/deep/b.test.js","ui/tests-helper.js","ui/testsuite/x.js","ui/sub/c.js"]
  → SHIP-DT-01 folder × prefix × after
- SHIP-DT-01 file × folderNoSlash × before [SDK 0.2.2-rc.3] file entry, folder without slash, exclusion before: ["!ui/tests","ui/tests/a.test.js","ui/tests-helper.js"] ships ["ui/tests-helper.js"]
  → SHIP-DT-01 folder × folderNoSlash × after; SHIP-DT-01 file × none
- SHIP-DT-01 file × folderNoSlash × after [SDK 0.2.2-rc.3] file entry, folder without slash, exclusion after: ["ui/tests/a.test.js","ui/tests-helper.js","!ui/tests"] ships ["ui/tests-helper.js"]
  → SHIP-DT-01 folder × folderNoSlash × after; SHIP-DT-01 file × none
- SHIP-DT-01 file × file × before [SDK 0.2.2-rc.3] file entry, single file, exclusion before: ["!ui/tests/a.test.js","ui/tests/a.test.js","ui/tests-helper.js"] ships ["ui/tests-helper.js"]
  → SHIP-DT-01 file × file × after
- SHIP-DT-01 file × missing × before [SDK 0.2.2-rc.3] file entry, nonexistent path, not refused, exclusion before: ["!ui/ghost/","ui/tests/a.test.js","ui/tests-helper.js"] ships ["ui/tests/a.test.js","ui/tests-helper.js"]
  → SHIP-DT-01 folder × missing × after; SHIP-DT-01 file × none
- SHIP-DT-01 file × missing × after [SDK 0.2.2-rc.3] file entry, nonexistent path, not refused, exclusion after: ["ui/tests/a.test.js","ui/tests-helper.js","!ui/ghost/"] ships ["ui/tests/a.test.js","ui/tests-helper.js"]
  → SHIP-DT-01 folder × missing × after; SHIP-DT-01 file × none
- SHIP-DT-01 file × prefix × before [SDK 0.2.2-rc.3] file entry, prefix of sibling names, exclusion before: ["!ui/test","ui/tests/a.test.js","ui/tests-helper.js"] ships ["ui/tests/a.test.js","ui/tests-helper.js"]
  → SHIP-DT-01 folder × prefix × after; SHIP-DT-01 file × none
- SHIP-DT-01 file × prefix × after [SDK 0.2.2-rc.3] file entry, prefix of sibling names, exclusion after: ["ui/tests/a.test.js","ui/tests-helper.js","!ui/test"] ships ["ui/tests/a.test.js","ui/tests-helper.js"]
  → SHIP-DT-01 folder × prefix × after; SHIP-DT-01 file × none
- SHIP-DT-01 wildcard × folderNoSlash × before [SDK 0.2.2-rc.3] wildcard entry, folder without slash, exclusion before: ["!ui/tests","ui/*.js","ui/tests/*.js"] ships ["ui/a.js","ui/tests-helper.js"]
  → SHIP-DT-01 folder × folderNoSlash × after; SHIP-DT-01 wildcard × none
- SHIP-DT-01 wildcard × folderNoSlash × after [SDK 0.2.2-rc.3] wildcard entry, folder without slash, exclusion after: ["ui/*.js","ui/tests/*.js","!ui/tests"] ships ["ui/a.js","ui/tests-helper.js"]
  → SHIP-DT-01 folder × folderNoSlash × after; SHIP-DT-01 wildcard × none
- SHIP-DT-01 wildcard × file × before [SDK 0.2.2-rc.3] wildcard entry, single file, exclusion before: ["!ui/tests/a.test.js","ui/*.js","ui/tests/*.js"] ships ["ui/a.js","ui/tests-helper.js"]
  → SHIP-DT-01 wildcard × file × after
- SHIP-DT-01 wildcard × missing × before [SDK 0.2.2-rc.3] wildcard entry, nonexistent path, not refused, exclusion before: ["!ui/ghost/","ui/*.js","ui/tests/*.js"] ships ["ui/a.js","ui/tests-helper.js","ui/tests/a.test.js"]
  → SHIP-DT-01 folder × missing × after; SHIP-DT-01 wildcard × none
- SHIP-DT-01 wildcard × missing × after [SDK 0.2.2-rc.3] wildcard entry, nonexistent path, not refused, exclusion after: ["ui/*.js","ui/tests/*.js","!ui/ghost/"] ships ["ui/a.js","ui/tests-helper.js","ui/tests/a.test.js"]
  → SHIP-DT-01 folder × missing × after; SHIP-DT-01 wildcard × none
- SHIP-DT-01 wildcard × prefix × before [SDK 0.2.2-rc.3] wildcard entry, prefix of sibling names, exclusion before: ["!ui/test","ui/*.js","ui/tests/*.js"] ships ["ui/a.js","ui/tests-helper.js","ui/tests/a.test.js"]
  → SHIP-DT-01 folder × prefix × after; SHIP-DT-01 wildcard × none
- SHIP-DT-01 wildcard × prefix × after [SDK 0.2.2-rc.3] wildcard entry, prefix of sibling names, exclusion after: ["ui/*.js","ui/tests/*.js","!ui/test"] ships ["ui/a.js","ui/tests-helper.js","ui/tests/a.test.js"]
  → SHIP-DT-01 folder × prefix × after; SHIP-DT-01 wildcard × none
- IREADY-DT-01 row 0 [SDK 0.2.2-rc.3] services=false, appReady=false, published=false, listening=false, stopped=false
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 1 [SDK 0.2.2-rc.3] services=true, appReady=false, published=false, listening=false, stopped=false
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 2 [SDK 0.2.2-rc.3] services=false, appReady=true, published=false, listening=false, stopped=false
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 3 [SDK 0.2.2-rc.3] services=true, appReady=true, published=false, listening=false, stopped=false
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 4 [SDK 0.2.2-rc.3] services=false, appReady=false, published=true, listening=false, stopped=false
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 5 [SDK 0.2.2-rc.3] services=true, appReady=false, published=true, listening=false, stopped=false
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 6 [SDK 0.2.2-rc.3] services=false, appReady=true, published=true, listening=false, stopped=false
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 8 [SDK 0.2.2-rc.3] services=false, appReady=false, published=false, listening=true, stopped=false
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 9 [SDK 0.2.2-rc.3] services=true, appReady=false, published=false, listening=true, stopped=false
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 10 [SDK 0.2.2-rc.3] services=false, appReady=true, published=false, listening=true, stopped=false
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 12 [SDK 0.2.2-rc.3] services=false, appReady=false, published=true, listening=true, stopped=false
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 16 [SDK 0.2.2-rc.3] services=false, appReady=false, published=false, listening=false, stopped=true
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 17 [SDK 0.2.2-rc.3] services=true, appReady=false, published=false, listening=false, stopped=true
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 18 [SDK 0.2.2-rc.3] services=false, appReady=true, published=false, listening=false, stopped=true
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 19 [SDK 0.2.2-rc.3] services=true, appReady=true, published=false, listening=false, stopped=true
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 20 [SDK 0.2.2-rc.3] services=false, appReady=false, published=true, listening=false, stopped=true
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 21 [SDK 0.2.2-rc.3] services=true, appReady=false, published=true, listening=false, stopped=true
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 22 [SDK 0.2.2-rc.3] services=false, appReady=true, published=true, listening=false, stopped=true
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 23 [SDK 0.2.2-rc.3] services=true, appReady=true, published=true, listening=false, stopped=true
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 24 [SDK 0.2.2-rc.3] services=false, appReady=false, published=false, listening=true, stopped=true
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 25 [SDK 0.2.2-rc.3] services=true, appReady=false, published=false, listening=true, stopped=true
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 26 [SDK 0.2.2-rc.3] services=false, appReady=true, published=false, listening=true, stopped=true
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 27 [SDK 0.2.2-rc.3] services=true, appReady=true, published=false, listening=true, stopped=true
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 28 [SDK 0.2.2-rc.3] services=false, appReady=false, published=true, listening=true, stopped=true
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 29 [SDK 0.2.2-rc.3] services=true, appReady=false, published=true, listening=true, stopped=true
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-01 row 30 [SDK 0.2.2-rc.3] services=false, appReady=true, published=true, listening=true, stopped=true
  → IREADY-DT-01 row 15; IREADY-DT-01 row 14; IREADY-DT-01 row 13; IREADY-DT-01 row 11; IREADY-DT-01 row 7; IREADY-DT-01 row 31
- IREADY-DT-02 remote [SDK 0.2.2-rc.3] published but unsafe origin cannot satisfy readiness
  → IREADY-DT-02 https; IREADY-EP-01 remote
- IREADY-DT-02 localhost [SDK 0.2.2-rc.3] published but unsafe origin cannot satisfy readiness
  → IREADY-DT-02 https; IREADY-EP-01 localhost
- IREADY-DT-02 ipv6 [SDK 0.2.2-rc.3] published but unsafe origin cannot satisfy readiness
  → IREADY-DT-02 https; IREADY-EP-01 ipv6
- IREADY-DT-02 no-port [SDK 0.2.2-rc.3] published but unsafe origin cannot satisfy readiness
  → IREADY-DT-02 https; IREADY-EP-01 no-port
- IREADY-DT-02 path [SDK 0.2.2-rc.3] published but unsafe origin cannot satisfy readiness
  → IREADY-DT-02 https; IREADY-EP-01 path
- IREADY-DT-02 username [SDK 0.2.2-rc.3] published but unsafe origin cannot satisfy readiness
  → IREADY-DT-02 https; IREADY-EP-01 username
- IREADY-DT-02 password [SDK 0.2.2-rc.3] published but unsafe origin cannot satisfy readiness
  → IREADY-DT-02 https; IREADY-EP-01 password
- IREADY-DT-02 query [SDK 0.2.2-rc.3] published but unsafe origin cannot satisfy readiness
  → IREADY-DT-02 https; IREADY-EP-01 query
- IREADY-DT-02 fragment [SDK 0.2.2-rc.3] published but unsafe origin cannot satisfy readiness
  → IREADY-DT-02 https; IREADY-EP-01 fragment
- IREADY-DT-02 number [SDK 0.2.2-rc.3] published but unsafe origin cannot satisfy readiness
  → IREADY-DT-02 https; IREADY-EP-01 number
- IREADY-DT-02 object [SDK 0.2.2-rc.3] published but unsafe origin cannot satisfy readiness
  → IREADY-DT-02 https; IREADY-EP-01 object
- IREADY-DT-02 null [SDK 0.2.2-rc.3] published but unsafe origin cannot satisfy readiness
  → IREADY-DT-02 https; IREADY-EP-01 null
- IREADY-DT-02 empty [SDK 0.2.2-rc.3] published but unsafe origin cannot satisfy readiness
  → IREADY-DT-02 https; IREADY-EP-01 empty
- IREADY-DT-02 port-above-range [SDK 0.2.2-rc.3] published but unsafe origin cannot satisfy readiness
  → IREADY-DT-02 https; IREADY-EP-01 port-above-range
- IREADY-EP-04 remote [SDK 0.2.2-rc.3] ready health with invalid origin is UNSAFE_CHILD_ORIGIN
  → IREADY-EP-04 https; IREADY-EP-01 remote
- IREADY-EP-04 localhost [SDK 0.2.2-rc.3] ready health with invalid origin is UNSAFE_CHILD_ORIGIN
  → IREADY-EP-04 https; IREADY-EP-01 localhost
- IREADY-EP-04 ipv6 [SDK 0.2.2-rc.3] ready health with invalid origin is UNSAFE_CHILD_ORIGIN
  → IREADY-EP-04 https; IREADY-EP-01 ipv6
- IREADY-EP-04 no-port [SDK 0.2.2-rc.3] ready health with invalid origin is UNSAFE_CHILD_ORIGIN
  → IREADY-EP-04 https; IREADY-EP-01 no-port
- IREADY-EP-04 path [SDK 0.2.2-rc.3] ready health with invalid origin is UNSAFE_CHILD_ORIGIN
  → IREADY-EP-04 https; IREADY-EP-01 path
- IREADY-EP-04 username [SDK 0.2.2-rc.3] ready health with invalid origin is UNSAFE_CHILD_ORIGIN
  → IREADY-EP-04 https; IREADY-EP-01 username
- IREADY-EP-04 password [SDK 0.2.2-rc.3] ready health with invalid origin is UNSAFE_CHILD_ORIGIN
  → IREADY-EP-04 https; IREADY-EP-01 password
- IREADY-EP-04 query [SDK 0.2.2-rc.3] ready health with invalid origin is UNSAFE_CHILD_ORIGIN
  → IREADY-EP-04 https; IREADY-EP-01 query
- IREADY-EP-04 fragment [SDK 0.2.2-rc.3] ready health with invalid origin is UNSAFE_CHILD_ORIGIN
  → IREADY-EP-04 https; IREADY-EP-01 fragment
- IREADY-EP-04 number [SDK 0.2.2-rc.3] ready health with invalid origin is UNSAFE_CHILD_ORIGIN
  → IREADY-EP-04 https; IREADY-EP-01 number
- IREADY-EP-04 object [SDK 0.2.2-rc.3] ready health with invalid origin is UNSAFE_CHILD_ORIGIN
  → IREADY-EP-04 https; IREADY-EP-01 object
- IREADY-EP-04 null [SDK 0.2.2-rc.3] ready health with invalid origin is UNSAFE_CHILD_ORIGIN
  → IREADY-EP-04 https; IREADY-EP-01 null
- IREADY-EP-04 empty [SDK 0.2.2-rc.3] ready health with invalid origin is UNSAFE_CHILD_ORIGIN
  → IREADY-EP-04 https; IREADY-EP-01 empty
- IREADY-EP-04 port-above-range [SDK 0.2.2-rc.3] ready health with invalid origin is UNSAFE_CHILD_ORIGIN
  → IREADY-EP-04 https; IREADY-EP-01 port-above-range

### Instance test helpers

| Metric | Before | After |
|---|---:|---:|
| Tracked test-support LOC | 1819 | 1794 |
| Runner-discovered entries / executable cases | 0 | 0 |
| Runner wall seconds (discovery; one sample each) | 0.07 | 0.07 |

No test case removed or renamed. Removed unused private-workspace exports `cancelOnSignal` and `sweepableHome`, and their redundant documentation/signal list. Repository search found no callers of these instance helper exports; similarly named functions owned by other packages were not changed. The active runner, scratch cleanup and secret scanning helpers are retained; legacy placement replay still uses the runner. The helper runner exits successfully with “no test files” before and after; `dsh-instance` exercised it as a consumer (1122 passing). No release-only consumers ran. Logs: before-@dsh-instance_test-helpers.tap and final-@dsh-instance_test-helpers.tap in this private directory.

### fishball-consultant

Before → after: executable 74 → 39; TAP 74 → 39; skipped 0 → 0; failed 0 → 0; entries 8 → 7; test/support LOC 1041 → 789; production/tool LOC 374 unchanged.
Wall: 0.29s → 0.30s, single observations (not a median, some overlap).
Node 24.22.2, isolated lab SDK 0.2.2-rc.3, browser disabled, package runner only, no release integration.

advisor.test: all three original rows → published-advisor restricts-all-once case (real package export; identity, tools-only injection and restriction in one mount; no source-module identity snapshot).
ask.test: frozen-service-object → retired (not an external behavioural promise). Invalid input with model → DT 1 before 2 (same malformed samples with/without configured route, zero activation). Subject/trimmed route → EP 4 spawn case (default and explicit labels; includes provider/model/effort normalization and distinct prompt shapes). Old empty/no-text, blank, and gated-dispose rows → EP 5 empty (no-block and mixed blank/ignored blocks both await disposal, once; exact refusal). Single non-space completed row → completed advice aggregation (representative valid trimmed advice; single-character partial output still observed in failure). Rejecting dispose without logger → DT 6 logged rejection; optional logger cross-product not retained. Late abort after completion → ST 7 in-flight/activation race and ST 6 lifecycle keep exactly-once disposal; listener cleanup after completion no longer independently asserted.
config.test: saved route and volatile-field rows → served model setting (preserves route and optional effort; volatile getter). Legacy extra fields row → retired extra keys not an observable requirement; legacy provider/model string still resolves unset.
constants.test (whole entry): identity/host/tool/spec/codes → index mounted row, host closed schema and ask EP 4 + refusal cases. Data byte limits → executable multibyte edges for each input in inputs.test. Model setting metadata → config served model; incidental description snapshot retired. PROMPT.instruction data snapshot → actual spawn text with advisory instruction followed by question then evidence. refuse() shape/literals → ask decision outcomes, with exact CONFIGURE_MODEL and EMPTY_ADVICE; obsolete helper-only extra handling not separately tested.
host.test: sole consultant_ask and closed parameters → combined closed schema row, same contract. No extra consultant_close assertion needed once exact list is checked.
index.test: identity, absence of old injects and mounted apiVersion 2 → one compatible-instance wiring case; incompatible/absent still no setup.
inputs.test: valid combinations → ask EP 4 default label with evidence, explicit subject without evidence and successful question-only calls; explicit undefined option cross-product retired. Nonobjects, missing question, extra key → representative ask-level INVALID_INPUT/no activation + host closed schema. ASCII exact/over, 3-/4-byte BVA → astral exact/over on each field (256/4096/8192), stronger bytes-vs-units oracle. Wrong-type/blank/malformed UTF-16 matrices still cover distinct partitions; redundant exemplar values removed. Valid model and both prompt-order cases → actual activation spec; model refusal partitions → incomplete/legacy model, no start; empty/blank/non-string effort and untested extra pure-helper partition examples intentionally no longer independently asserted.
package.test: retired CONTRACT.md historical check removed. Three patch rows → one exact standalone patch including correct empty config, two row IDs and preset containing only the advisor.

Exact baseline TAP names removed or renamed (42):
- EP: the advisor plugin is named fishball-consultant-advisor and injects only tools
- ST: apply restricts the inherited tools to none, exactly once
- EP: the package export ./advisor is the same module as src/advisor.js
- ST: createConsultant returns a frozen object with ask
- DT 1: invalid input refuses INVALID_INPUT and starts no subagent
- EP 4: the label is the subject when given; the route is trimmed and keeps reasoningEffort
- EP 5 empty: completed with no output, no text blocks or only non-text blocks refuses EMPTY_ADVICE (exactly ok/code/message)
- BVA 5 empty: completed whose text is empty or whitespace only (spaces, newlines, tabs) refuses EMPTY_ADVICE
- BVA 5 non-empty: a single non-space character, even padded with whitespace, is advice
- ST 6 empty: an empty completed answer waits for dispose before resolving
- DT 6: without a logger a rejecting dispose still does not throw
- ST 7: after ask returns, aborting the signal triggers nothing further
- EP: a saved route is kept, with or without reasoningEffort
- EP legacy: the old design keys do not make parsing throw
- EP: the model field is volatile (the parsed value is a live reference with get)
- EP: the identity, host contract, subagent spec, tool and refusal codes are the required data
- BVA data: the UTF-8 byte limits are 256 / 4096 / 8192
- EP: the model setting names its field, its three keys and a description
- EP: PROMPT.instruction is a fixed non-empty advisory instruction
- DT: refuse(code) is { ok: false, code, message } for every code; refuse(code, extra) adds extra
- EP: the CONFIGURE_MODEL refusal carries the exact required message
- EP: the EMPTY_ADVICE refusal is exactly { ok: false, code, message } with the required message
- EP: exactly one tool, consultant_ask, is registered; consultant_close is not
- EP: the parameters schema is a closed object with string subject/question/evidence and question required
- EP: the entry exports name fishball-consultant, Config and apply
- EP: inject is absent or names none of storage, storageDomain, connection
- ST: with an apiVersion 2 instance, apply registers one setup that mounts consultant_ask
- EP valid: question alone, with subject, with evidence, with both; explicit undefined is absent
- EP invalid: non-objects, arrays and null
- EP invalid: missing question, explicit undefined question, unknown key
- BVA: each field accepts exactly its byte limit and rejects limit + 1 (ASCII)
- BVA: limits count UTF-8 bytes, not characters (3-byte and 4-byte characters)
- EP: modelOf trims provider and model and keeps a non-empty trimmed reasoningEffort
- BVA: modelOf omits an empty or whitespace-only reasoningEffort (no key at all)
- EP invalid: modelOf is undefined for unset, incomplete, blank or non-string routes
- EP invalid: modelOf is undefined for a non-string reasoningEffort
- EP: promptOf holds the instruction, then the question, then the evidence
- EP: promptOf without evidence holds the instruction then the question and no evidence
- EP: CONTRACT.md is retired: not in files and not on disk
- EP: the patch inserts the consultant row with an empty config
- EP: the patch inserts the consultant preset, whose only plugin is the advisor
- EP: the patch inserts exactly these two rows

New/reworded TAP names (7):
- ST: the published advisor hides all inherited tools, exactly once
- EP 5 empty: blank or non-text output refuses EMPTY_ADVICE after exactly one disposal
- EP: the served model setting is volatile and retains the selected route and effort
- EP: only consultant_ask is registered, with a closed parameter schema
- ST: a compatible instance mounts only consultant_ask without retired services
- BVA: limits count UTF-8 bytes, not characters (astral text)
- EP: the standalone patch mounts only the consultant and its advisor-only preset

### fishball-amenities

Before → after: executable 126 → 63; TAP 138 → 75; skipped 12 → 12; failed 0 → 0; entries 3 → 3; test/support LOC 1779 → 1679; production/tool LOC 288 unchanged.
Wall: 1.4s → 1.42s, single observations (not a median, some overlap).
Node 24.22.2, isolated lab SDK 0.2.2-rc.3, browser disabled, package runner only, no release integration.

PI-EP-01/02 for umbrella, Heartbeat and Taskboard → each same package's PI-EP-03 (path form, stat/realpath containment, manifest files, actual npm pack and DSH byte-exact data URL). PI-EP-04/05 for those packages → PI-EP-04 (XML root/viewBox + self-containment on one parsed SVG). PI-DT-01 rule 1 for all three → AM-EP-01 inspect for the same packages (independently accepted bundles). PI-BVA-01 oracle and max−1 → exact and max+1 (actual measured SDK cap, fixture constructed by byte count). PI-DT-02 all 16 original partitions → PI-DT-02 active-content (same distinct fixtures, one mismatch list; not repeated identical package assertions). All 12 pre-existing browser-dependent rows retained/skipped.
AM-EP-01 standalone manifest name and bundle patch, AM-BVA-01 batch version for Heartbeat/Taskboard/umbrella → each AM-EP-01 inspect (DSH accepts same exact package name/version; AM-EP-02 and AM-EP-03 exact parsed patch). AM-EP-03 no path/unique IDs → AM-EP-03 rows (exact IDs/names, no extras/duplicates/path variants). AM-COLLECTION row and preset → AM-COLLECTION all rows (exact matching patch rows including full configs) and Consultant package's explicit advisor-only standalone preset assertions. AM-EP-06 files → AM-EP-06 packed (actual archive file list surrogate, excludes duplicate own member modules).
PG-DT-01 all/only/none/whileServed → PG-DT-01 excluded, PG-ST-01 served/withdrawn/re-served and plugin disposal (observable registrations, no internal watch-array assertion; all and only had identical heartbeat inputs). PG-EP-04 appended → PG-EP-06 (one extended-schema mount asserts control order and fallback label). Each field's PG-UC-01 and all PG-BVA-01 numeric rows → one PG-BVA-01 per field: process low/overflow/noninteger/nonnumeric invalids where applicable, zero persistence, then each inclusive legal edge saved with exact set patch, initial revision and number in real host. PG-MF-02 Heartbeat → AM-EP-05 Heartbeat (exact dependency pin and bundling). Existing multi-save, unset/reset, unavailable and read-only contracts retained. No new browser or release coverage was run; this scope did not add new list/discard requirements absent from the package baseline.

Exact baseline TAP names removed or renamed (73):
- PI-EP-01 fishball-amenities [DSH 0.2.2-rc.3] fishball-amenities: package.json icon is a relative .svg path with no scheme, a regular file inside the package after realpath
- PI-EP-02 fishball-amenities [DSH 0.2.2-rc.3] fishball-amenities: its "files" names the icon and npm pack --dry-run ships it
- PI-EP-03 fishball-amenities [DSH 0.2.2-rc.3] DSH's readPluginMeta(fishball-amenities) → no error, a data:image/svg+xml;base64 icon whose bytes are the shipped file, ≤ 256 KiB
- PI-EP-04 fishball-amenities [DSH 0.2.2-rc.3] fishball-amenities: the icon is well-formed XML with one <svg> root in the SVG namespace and a viewBox of four numbers, positive width and height
- PI-EP-05 fishball-amenities [DSH 0.2.2-rc.3] fishball-amenities: the icon is self-contained for an <img>: no currentColor, no <script> or on* handler, no href / url() / @import leaving the document
- PI-EP-01 fishball-heartbeat [DSH 0.2.2-rc.3] fishball-heartbeat: package.json icon is a relative .svg path with no scheme, a regular file inside the package after realpath
- PI-EP-02 fishball-heartbeat [DSH 0.2.2-rc.3] fishball-heartbeat: its "files" names the icon and npm pack --dry-run ships it
- PI-EP-03 fishball-heartbeat [DSH 0.2.2-rc.3] DSH's readPluginMeta(fishball-heartbeat) → no error, a data:image/svg+xml;base64 icon whose bytes are the shipped file, ≤ 256 KiB
- PI-EP-04 fishball-heartbeat [DSH 0.2.2-rc.3] fishball-heartbeat: the icon is well-formed XML with one <svg> root in the SVG namespace and a viewBox of four numbers, positive width and height
- PI-EP-05 fishball-heartbeat [DSH 0.2.2-rc.3] fishball-heartbeat: the icon is self-contained for an <img>: no currentColor, no <script> or on* handler, no href / url() / @import leaving the document
- PI-EP-01 fishball-taskboard [DSH 0.2.2-rc.3] fishball-taskboard: package.json icon is a relative .svg path with no scheme, a regular file inside the package after realpath
- PI-EP-02 fishball-taskboard [DSH 0.2.2-rc.3] fishball-taskboard: its "files" names the icon and npm pack --dry-run ships it
- PI-EP-03 fishball-taskboard [DSH 0.2.2-rc.3] DSH's readPluginMeta(fishball-taskboard) → no error, a data:image/svg+xml;base64 icon whose bytes are the shipped file, ≤ 256 KiB
- PI-EP-04 fishball-taskboard [DSH 0.2.2-rc.3] fishball-taskboard: the icon is well-formed XML with one <svg> root in the SVG namespace and a viewBox of four numbers, positive width and height
- PI-EP-05 fishball-taskboard [DSH 0.2.2-rc.3] fishball-taskboard: the icon is self-contained for an <img>: no currentColor, no <script> or on* handler, no href / url() / @import leaving the document
- PI-DT-01 rule 1 fishball-amenities [DSH 0.2.2-rc.3] fishball-amenities is a plugin (it has a dsh field), so it is one of the icon rows
- PI-DT-01 rule 1 fishball-heartbeat [DSH 0.2.2-rc.3] fishball-heartbeat is a plugin (it has a dsh field), so it is one of the icon rows
- PI-DT-01 rule 1 fishball-taskboard [DSH 0.2.2-rc.3] fishball-taskboard is a plugin (it has a dsh field), so it is one of the icon rows
- PI-BVA-01 oracle [DSH 0.2.2-rc.3] the boundary rows below are built at exactly their byte counts around 256 KiB
- PI-BVA-01 max - 1 byte [DSH 0.2.2-rc.3] DSH's readPluginMeta of a synthetic plugin whose icon is 262143 bytes → its data URL
- PI-DT-02 fixed hex fills [DSH 0.2.2-rc.3] oracle: the self-contained rule accepts an SVG with fixed hex fills
- PI-DT-02 a currentColor comment only [DSH 0.2.2-rc.3] oracle: the self-contained rule accepts an SVG with a currentColor comment only
- PI-DT-02 fill="currentColor" [DSH 0.2.2-rc.3] oracle: the self-contained rule flags an SVG with fill="currentColor"
- PI-DT-02 style with currentcolor [DSH 0.2.2-rc.3] oracle: the self-contained rule flags an SVG with style with currentcolor
- PI-DT-02 <style> sheet with currentColor [DSH 0.2.2-rc.3] oracle: the self-contained rule flags an SVG with <style> sheet with currentColor
- PI-DT-02 <script> [DSH 0.2.2-rc.3] oracle: the self-contained rule flags an SVG with <script>
- PI-DT-02 event handler attribute [DSH 0.2.2-rc.3] oracle: the self-contained rule flags an SVG with event handler attribute
- PI-DT-02 href to http [DSH 0.2.2-rc.3] oracle: the self-contained rule flags an SVG with href to http
- PI-DT-02 xlink:href to file [DSH 0.2.2-rc.3] oracle: the self-contained rule flags an SVG with xlink:href to file
- PI-DT-02 href to a relative file [DSH 0.2.2-rc.3] oracle: the self-contained rule flags an SVG with href to a relative file
- PI-DT-02 href to a fragment [DSH 0.2.2-rc.3] oracle: the self-contained rule accepts an SVG with href to a fragment
- PI-DT-02 href to embedded data [DSH 0.2.2-rc.3] oracle: the self-contained rule accepts an SVG with href to embedded data
- PI-DT-02 fill url(\#gradient) [DSH 0.2.2-rc.3] oracle: the self-contained rule accepts an SVG with fill url(\#gradient)
- PI-DT-02 fill url(http…) [DSH 0.2.2-rc.3] oracle: the self-contained rule flags an SVG with fill url(http…)
- PI-DT-02 <style> @import [DSH 0.2.2-rc.3] oracle: the self-contained rule flags an SVG with <style> @import
- PI-DT-02 xml-stylesheet instruction [DSH 0.2.2-rc.3] oracle: the self-contained rule flags an SVG with xml-stylesheet instruction
- AM-EP-01 fishball-heartbeat [DSH 0.2.2-rc.3] member fishball-heartbeat has its own package.json named fishball-heartbeat
- AM-BVA-01 fishball-heartbeat [DSH 0.2.2-rc.3] member fishball-heartbeat's version is exactly 1.1.0-alpha.1
- AM-EP-01 fishball-heartbeat bundle [DSH 0.2.2-rc.3] member fishball-heartbeat declares dsh.bundle.patch naming an existing patch file
- AM-EP-01 fishball-taskboard [DSH 0.2.2-rc.3] member fishball-taskboard has its own package.json named fishball-taskboard
- AM-BVA-01 fishball-taskboard [DSH 0.2.2-rc.3] member fishball-taskboard's version is exactly 1.1.0-alpha.1
- AM-EP-01 fishball-taskboard bundle [DSH 0.2.2-rc.3] member fishball-taskboard declares dsh.bundle.patch naming an existing patch file
- AM-EP-01 fishball-amenities [DSH 0.2.2-rc.3] the umbrella fishball-amenities has its own package.json named fishball-amenities
- AM-BVA-01 fishball-amenities [DSH 0.2.2-rc.3] the umbrella fishball-amenities's version is exactly 1.1.0-alpha.1
- AM-EP-01 fishball-amenities bundle [DSH 0.2.2-rc.3] the umbrella fishball-amenities declares dsh.bundle.patch naming an existing patch file
- AM-EP-03 no path row [DSH 0.2.2-rc.3] the umbrella's patch names no row by a ./, ../, / or file: path
- AM-EP-03 unique ids [DSH 0.2.2-rc.3] no row id appears twice in the umbrella's patch
- AM-COLLECTION row [DSH 0.2.2-rc.3] the standalone and collection patches insert the same single consultant row
- AM-COLLECTION preset [DSH 0.2.2-rc.3] the standalone and collection patches each insert the same single consultant preset row, whose only plugin is the advisor
- AM-EP-06 files [DSH 0.2.2-rc.3] the umbrella's files list no member folder (fishball-heartbeat, heartbeat, fishball-taskboard, taskboard)
- PG-DT-01 all [DSH 0.2.2-rc.3] served ["fishball-heartbeat"] → plugins.row.config entries exactly for those rows
- PG-DT-01 none [DSH 0.2.2-rc.3] served [] → plugins.row.config entries exactly for those rows
- PG-DT-01 only fishball-heartbeat [DSH 0.2.2-rc.3] served ["fishball-heartbeat"] → plugins.row.config entries exactly for those rows
- PG-DT-01 whileServed [DSH 0.2.2-rc.3] each row registers through configForms.whileServed([rowId], …), one watch per configurable row
- PG-EP-04 fishball-heartbeat appended [DSH 0.2.2-rc.3] fishball-heartbeat: a scalar field appended to the served schema renders after the other scalar fields and before any list field
- PG-UC-01 intervalSeconds [DSH 0.2.2-rc.3] intervalSeconds: typed 1 and saved → mutate([{op: 'set', path: ['intervalSeconds'], value: 1}]) with a Number, at the revision read
- PG-BVA-01 intervalSeconds 1 [DSH 0.2.2-rc.3] intervalSeconds = 1 (inside 1..2147483): Save writes it
- PG-BVA-01 intervalSeconds 2147483 [DSH 0.2.2-rc.3] intervalSeconds = 2147483 (inside 1..2147483): Save writes it
- PG-BVA-01 intervalSeconds 0 [DSH 0.2.2-rc.3] intervalSeconds = 0 (refused by its schema): Save is blocked, nothing is written
- PG-BVA-01 intervalSeconds 2147484 [DSH 0.2.2-rc.3] intervalSeconds = 2147484 (refused by its schema): Save is blocked, nothing is written
- PG-BVA-01 intervalSeconds 1.5 [DSH 0.2.2-rc.3] intervalSeconds = 1.5 (refused by its schema): Save is blocked, nothing is written
- PG-BVA-01 intervalSeconds fbtest [DSH 0.2.2-rc.3] intervalSeconds = "fbtest" (refused by its schema): Save is blocked, nothing is written
- PG-UC-01 maxConsecutive [DSH 0.2.2-rc.3] maxConsecutive: typed 1 and saved → mutate([{op: 'set', path: ['maxConsecutive'], value: 1}]) with a Number, at the revision read
- PG-BVA-01 maxConsecutive 1 [DSH 0.2.2-rc.3] maxConsecutive = 1 (inside 1..∞): Save writes it
- PG-BVA-01 maxConsecutive 0 [DSH 0.2.2-rc.3] maxConsecutive = 0 (refused by its schema): Save is blocked, nothing is written
- PG-BVA-01 maxConsecutive 1.5 [DSH 0.2.2-rc.3] maxConsecutive = 1.5 (refused by its schema): Save is blocked, nothing is written
- PG-BVA-01 maxConsecutive fbtest [DSH 0.2.2-rc.3] maxConsecutive = "fbtest" (refused by its schema): Save is blocked, nothing is written
- PG-UC-01 compactThresholdTokens [DSH 0.2.2-rc.3] compactThresholdTokens: typed 0 and saved → mutate([{op: 'set', path: ['compactThresholdTokens'], value: 0}]) with a Number, at the revision read
- PG-BVA-01 compactThresholdTokens 0 [DSH 0.2.2-rc.3] compactThresholdTokens = 0 (inside 0..∞): Save writes it
- PG-BVA-01 compactThresholdTokens -1 [DSH 0.2.2-rc.3] compactThresholdTokens = -1 (refused by its schema): Save is blocked, nothing is written
- PG-BVA-01 compactThresholdTokens 0.5 [DSH 0.2.2-rc.3] compactThresholdTokens = 0.5 (refused by its schema): Save is blocked, nothing is written
- PG-BVA-01 compactThresholdTokens fbtest [DSH 0.2.2-rc.3] compactThresholdTokens = "fbtest" (refused by its schema): Save is blocked, nothing is written
- PG-MF-02 fishball-heartbeat [DSH 0.2.2-rc.3] fishball-heartbeat depends on ["fishball-shared"] and bundles ["fishball-shared"]

New/reworded TAP names (10):
- PI-EP-03 fishball-amenities [DSH 0.2.2-rc.3] fishball-amenities: published icon is a safe, self-contained SVG read by DSH
- PI-EP-04 fishball-amenities [DSH 0.2.2-rc.3] fishball-amenities: valid, self-contained SVG document with no external references or scripts
- PI-EP-03 fishball-heartbeat [DSH 0.2.2-rc.3] fishball-heartbeat: published icon is a safe, self-contained SVG read by DSH
- PI-EP-04 fishball-heartbeat [DSH 0.2.2-rc.3] fishball-heartbeat: valid, self-contained SVG document with no external references or scripts
- PI-EP-03 fishball-taskboard [DSH 0.2.2-rc.3] fishball-taskboard: published icon is a safe, self-contained SVG read by DSH
- PI-EP-04 fishball-taskboard [DSH 0.2.2-rc.3] fishball-taskboard: valid, self-contained SVG document with no external references or scripts
- PI-DT-02 active-content [DSH 0.2.2-rc.3] containment oracle distinguishes embedded content from active or external content
- PG-BVA-01 intervalSeconds [DSH 0.2.2-rc.3] intervalSeconds: invalid drafts block writes; the legal boundaries save a number
- PG-BVA-01 maxConsecutive [DSH 0.2.2-rc.3] maxConsecutive: invalid drafts block writes; the legal boundaries save a number
- PG-BVA-01 compactThresholdTokens [DSH 0.2.2-rc.3] compactThresholdTokens: invalid drafts block writes; the legal boundaries save a number

### fishball-shared

#### UI seam
UI-UC-07 UI_SEAM/UI_GUARDS and SEAM-EP-02 UI_STATUS → UI-UC-07 services: one exact object-of-exports equality, with service/member/missing words unchanged.
SEAM-EP-01 documented/frozen/immutable → SEAM-EP-01 frozen (public export presence, recursive freezing; writes to frozen data necessarily refused in strict mode). Per-export freeze assertions removed.
SEAM-EP-02 SEAM_PAIRING/SEAM_BRAND → unchanged IDs; group-distinct and default membership follow from exact, independently sourced values.
SEAM-EP-03 action routes / list route / no ask / withdrawn / words → SEAM-EP-03 values: full object equality pins GET list, unique one-segment POST actions, absence of obsolete routes/ask and exact distinct words/status codes.
SEAM-BVA-01 1–3 and SEAM-EP-04 route/fields/member → SEAM-EP-04 values pins perPage exactly 1, sole page stream route and exact disjoint words; UI-UC-07 services and SEAM-EP-03 values pin the other instance members.


#### Session summary
SR-UC-01 immutable → SESSION_RUNNING (frozen contract; strict writes cannot succeed). SW-UC-01 export → SR-UC-01 exports (adds type of sessionWaiting); no argument → SR-EP-03 no argument (both false). SW-UC-01 question/warning beats spinning → SW-ST-01 walk (wait suppresses spinning for idle and root-active summaries).
SR-DT-01 2,3 → 1 (root alone suffices; non-waiting subagent-only cases and SW-ST-01 answered cover simultaneous root/child); 5,6 → SR-BVA-01 2,3 (0 idle, 1 active); 7,8 → SW-EP-02 empty object and SR-DT-01 4 (idle with missing fields; absent running false also observable in SW-EP-02 empty object). Retain 9 (child-only without root flag).
SR-BVA-01 2,3 remain canonical 0/1; 7–12 → SR-EP-01 root runs (fraction with root active) and SR-DT-01 1 (missing count with root active), SW-ST-01 answered (root and child active). Root-active count edges are not re-crossed.
SR-EP-01 5 → SR-BVA-01 6 (positive fraction); 9 → 1 (string does not count, including numeric strings); field only → SR-DT-01 9 and SR-EP-01 1–4,6–8 (missing running flag with positive integer; malformed counts rejected without a running root). Root runs uses one malformed representative instead of all malformed counts. SR-EP-02 keeps each type but drops the second no-child variant (missing child covered separately).
SR-EP-03 1 → no argument; 2–7 and empty object → SW-EP-02 (both predicates; representative boolean true for false, while symbol moved there). SR-EP-04 jobs retains count=0; missing count is already idle in SR-DT-01 4 and jobs+subagent independently retained.
SW-DT-01 1,3 → SW-ST-01 walk (root-active and idle wait); 2 → SW-ST-01 walk and SW-DT-01 4 (waiting overrides either activity source), 5/7 → SW-ST-01 walk (root-only and idle under flag false), 6 → walk (root+child after answer), 9/11 → SW-EP-01 missing (legacy flag absent with running/idle), 10 → 12 and SW-ST-01 (legacy child run and combined activity under explicit false). Row 8 remains with child-waiting rationale from SW-EP-03 subagents. SW-BVA-01 pending=true/0 → SW-ST-01 idle wait, pending=true/1 and MAX_SAFE_INTEGER → SW-DT-01 4 (positive count suppressed), pending=true/-1 → SW-ST-01 idle wait (idle-count waiting); pending=false/0 → walk idle; pending=false/1,MAX_SAFE_INTEGER,-1 → SR-BVA-01 3,5,1 (normal running threshold). SW-EP-01 row 5 → SW-ST-01 and SW-DT-01 8 (explicit false); other non-true types check one canonical active input each. Malformed counts drops repeats but retains a fractional count while waiting. SW-EP-02 1 → SR-EP-03 no argument (undefined); 6 → SW-EP-02 7 (even enriched array is refused). SW-EP-03 independent → SW-DT-01 4,8,12 and SW-ST-01 walk (wait flag independent of root/child/idle and of prior calls).

#### Instance follower
FOLLOW-EP-01 1 → FOLLOW-EP-02 2 (no contribution before arrival); 2 → FOLLOW-ST-01 walk (same instance attaches exactly once at load); 3 → FOLLOW-ST-02 2 (older provider ignored at load). Keep EP-01 4/5 and EP-02 2–5 (initial versus event-path refusal for newer/missing; dynamic mismatch). FOLLOW-BVA-01 4–6 → FOLLOW-ST-02 2, FOLLOW-ST-01 walk, FOLLOW-EP-01 4 respectively (v2 compares lower/equal/higher). Keep BVA 1–3 so v1 is accepted only at exact equality. FOLLOW-ST-02 3 → FOLLOW-EP-02 3 and FOLLOW-ST-01 walk (incompatible arrival never attaches; after removal a compatible one attaches); reversal at replacement still covered by ST-02 1/2.
CORE-MISSING-DT-01 1 → 4 (immediate absent warning then late arrival without rewarning); 5 → 13 (deferred exactly-once warning plus repeated core events); 7 → 6 (compatible at ready) and 8 (compatible at load, no warning yet); 9 → 3 (older is missing) and 13 (deferred path). Keep 2/3/4/6/8/10/11/12/13: no ready hook, late core, withdrawal, already fired, unsubscribe when disposed, no repeat. The older-before-ready exact permutation is represented by incompatible-at-load and deferred warning tests rather than another Cordis fixture.

#### Measurements
- Executable cases 154 → 79 (−48.7%, 51.3% retained); entries 3 → 3; test/support LOC 1044 → 855 (−189).
- UI seam 25 → 10; follower 35 → 24; session summary 94 → 45.
- Wall seconds 0.37/0.35/0.35 → 0.34/0.30/0.31; median 0.35 → 0.31 s.

Node 24.22.2; sequential unmodified/edited runs using the same package runner and normal concurrency. Lab SDK only, pinned 0.2.2-rc.3, no matrix/browser/release integrations. Each run had unique HOME/XDG/DSH/npm/tmp settings. See bench.sh and before-/after-* directories for raw TAP and wall samples. LOC counts tracked tests/**/*.mjs including support, excluding Markdown. Baseline SHA 7e59210e5759913644898e3f47cb647c590fb557. All six runs per package passed without skips, TODOs or failures.

### dsh-connector-shared

#### Live settings (real rc.3 loader and Cordis)
LS-EP-01 2 → LS-UC-01 1 (default plain value) and LS-ST-01 lifecycle (unset label becomes undefined); the remaining null/undefined cases exercise both nullish inputs without duplicate empty-size assertion. LS-EP-01 6 → LS-ST-01 lifecycle: old snapshot stays fixed after commits.
LS-ST-01 1–5 → LS-ST-01 lifecycle: child effects disposed before rerun, all registered effects disposed, settings retained for past run, second update picks latest and unsets label, no remount, disable disposes current child and stops runs. A single fixture observes the chronological sequence.
LS-BVA-01 1/4/5 → LS-BVA-01 refused: below minimum, above maximum and fractional all preserve the old run; a subsequent valid label change witnesses the preserved count. LS-BVA-01 2/3 → LS-BVA-01 accepted: exact min and max accepted in sequence without remount. Both refusal and acceptance are still through real loader updates.
LS-DT-01 4 → LS-EP-02 1: an equal update does not re-run the target; a subsequent unequal update only re-runs the target. Still separate: sync/async first-run rejection identity, pending async completion, ordinary remount, sync/async rerun restart.

#### Redaction (exact output as oracle)
Each line maps an old row to the surviving contract/representative. A target without a prefix is from the same family.
- RED-EP-03 dotted quoted name → RED-EP-01 config.apiKey + RED-EP-03 double-quoted name with a space (dotted component split and double-quoted names).
- RED-EP-03 quoted plain name → sensitive word only in the value (non-sensitive quoted key is unchanged).
- RED-BVA-01 colon, one space → tabs both sides + RED-DT-01 c Digest (colon and horizontal whitespace).
- RED-BVA-01 equals, spaces both sides → two spaces both sides.
- RED-BVA-01 arrow, Map entry → arrow, Map of two.
- RED-BVA-01 arrow, bare name → arrow, crash source line (same bare sensitive name, unchanged source text).
- RED-BVA-01 equals after a bare name → RED-EP-01 apiKey (bare equals masks).
- RED-BVA-01 arrow, plain name pw → arrow, Map of two + RED-EP-02 monkey (nonsensitive stays).
- RED-BVA-01 arrow, plain name a → arrow, crash source line + RED-EP-02 monkey.
- RED-DT-01 a double-quoted words → a unterminated, then a line (space within value) + RED-EP-03 double-quoted name with a space (terminated).
- RED-DT-01 a leading space → RED-EP-03 double-quoted name with a space (space in value); leading-space-specific example retired.
- RED-DT-01 a single-quoted → a single-quoted escaped quote.
- RED-DT-01 a empty single → a empty double / a empty backtick (empty quote behavior); single quote parsing kept in a single-quoted escaped quote.
- RED-DT-01 a JSON → a quoted Authorization (double-quoted JSON member).
- RED-DT-01 a single-quoted object → RED-EP-03 single-quoted name.
- RED-DT-01 a escaped JSON → a escaped JSON, escaped-escaped quote.
- RED-DT-01 a unterminated single → a unterminated, then a line + a single-quoted escaped quote.
- RED-DT-01 a backtick words → a backtick.
- RED-DT-01 b array → RED-BVA-01 arrow, Map container (array masked whole).
- RED-DT-01 b object, text after → b nested, brackets in strings.
- RED-DT-01 b pretty-printed → RFI-F03-json every split (literal expected, also checks redact against it).
- RED-DT-01 b single-quoted ] in an array → b escaped single quote + b backtick string in an array.
- RED-DT-01 b single-quoted } in an object → RFI-F03-inspect every split (literal expected, also checks redact against it).
- RED-DT-01 b lone double quote, } on its line → b string to a line end, more text (lone double quote is ordinary) + b lone quote, ] on its line.
- RED-DT-01 b apostrophe in prose → b apostrophe in an inspected error.
- RED-DT-01 b escaped container → b escaped container, escaped-escaped quote (escaped container with strings and neighboring data).
- RED-DT-01 c Basic → c Basic 72-char base64.
- RED-DT-01 c Authorization → c AUTHORIZATION + c Bearer, next line kept.
- RED-DT-01 c authorization → c AUTHORIZATION + c Digest (case/component).
- RED-DT-01 c Proxy-Authorization → c Digest (case-insensitive component, lowercased prefix).
- RED-DT-01 c proxy-authorization → c Digest.
- RED-DT-01 c header block → c Bearer, next line kept + RED-EP-06 several lines.
- RED-DT-01 d short → d one character (no minimum length).
- RED-DT-01 d dotted → d query string.
- RED-DT-01 d env name → RED-EP-01 API_KEY and tokens (uppercase underscore component and token word).
- RED-DT-01 d space after separator → RED-BVA-01 two spaces both sides.
- RED-DT-01 d ended by ampersand → d query string.
- RED-DT-01 d Basic + run → d BASIC, one run only.
- RED-DT-01 d Bearer + run → d tabs around the scheme.
- RED-DT-01 d bearer lower case → d BASIC, one run only + d tabs around the scheme (case-insensitive scheme word and Bearer branch).
- RED-DT-01 b escaped quote \' in one container → RED-PERF-01 many containers, \' (same exact mask/close behavior; inter-container text remains).
- RED-DT-01 b escaped quote \` in one container → RED-PERF-01 many containers, \` (same exact mask/close behavior; inter-container text remains).
- RED-DT-01 b escaped quote \" in one container → RED-PERF-01 many containers, \" (same exact mask/close behavior; inter-container text remains).
- RED-EP-04 lower case → upper case (case-insensitive scheme, keeps original spelling); lowercase newline refusal remains.
- RED-BVA-02 inside text → a path segment (preserve surrounding text).
- RED-BVA-02 a file path → RED-EP-06 stack trace.
- RED-EP-05 spaced value that is an opaque run → quoted run (coincident regions keep delimiters and one mask).
- RED-EP-05 name inside an opaque run → value that is an opaque run (partly overlapping spans merge).
- RED-EP-05 Bearer credential that is a run → quoted run (coincident masks), RED-EP-04 in prose (kept scheme).
- RED-EP-06 error line → stack trace (keeps error line and the trace).
- RED-EP-06 plain text → RED-ST-01 and RFI-F03-plain carry (ordinary text unchanged).
- RED-EP-06 sensitive word without separator → RED-BVA-01 no separator.
- RED-EP-06 plain name with a colon → RED-EP-03 sensitive word only in the value (non-sensitive name with colon).
- RED-EP-01 api_key → API_KEY.
- RED-EP-01 access_token → d query string.
- RED-EP-01 accessToken → DSHAgentToken.
- RED-EP-01 refreshToken → DSHAgentToken.
- RED-EP-01 clientSecret → secrets / apiKey.
- RED-EP-01 DSH_AGENT_TOKEN → API_KEY / tokens.
- RED-EP-01 myAPIKey → APIKeys.
- RED-EP-01 password → Passwords / d punctuation.
- RED-EP-01 X-Api-Key → x-api-key.
- RED-EP-01 cacheKey → apiKey.
- RED-EP-01 key → keyId.
- RED-EP-02 keyboard → monkey / keyboardLayout.
- RED-EP-02 tokenizer → passwordless.
- RED-EP-02 secretary → monkey.
- RED-EP-02 url → RED-EP-03 sensitive word only in the value / RED-EP-06 several on one line.
- RED-EP-02 user → several on one line.
- RED-EP-02 name → sensitive word only in the value.
- RED-EP-02 apikey → APIKEY.
- RFI-F03-{probe,nested,inspect,json,two,unbalanced} one piece → identical ID every split (includes whole-text explicit null, omitted default verified once on the open-ended case, and checks the explicit source oracle, not redactor-to-redactor alone). The per-piece null→open→null and zero-output-inside probe are retained. All seven adversarial budgets are retained.

#### Measurements
- Executable cases 219 → 132 (−39.7%, 60.3% retained); entries 2 → 2; test/support LOC 796 → 689 (−107).
- Live settings 25 → 15; redaction including continuation 194 → 117.
- Wall seconds 1.33/1.32/1.34 → 0.98/0.99/0.96; median 1.33 → 0.98 s.
- Retention is intentionally above half: keep all adversarial budgets, all continuation fixture shapes, escaped-container endings, run terminators, and sync/async loader failure branches.

Node 24.22.2; sequential unmodified/edited runs using the same package runner and normal concurrency. Lab SDK only, pinned 0.2.2-rc.3, no matrix/browser/release integrations. Each run had unique HOME/XDG/DSH/npm/tmp settings. See bench.sh and before-/after-* directories for raw TAP and wall samples. LOC counts tracked tests/**/*.mjs including support, excluding Markdown. Baseline SHA 7e59210e5759913644898e3f47cb647c590fb557. All six runs per package passed without skips, TODOs or failures.

### fishball-heartbeat

Before → after: executable 224 → 128; TAP 224 → 128; skipped 0 → 0; failed 0 → 0; entries 2 → 2; test/support LOC 2960 → 2689; production/tool LOC 675 unchanged.
Wall: 151.89s → 96.93s, single observations (not a median, some overlap).
Node 24.22.2, isolated lab SDK 0.2.2-rc.3, browser disabled, package runner only, no release integration.

HB-EP-01 1–3 → HB-CMP-EP 1–4 (each missing-timer partition inert even for a large context); 5 → HB-LC-ST-01 1,4 (same mounted row enables, arms and disables). 6 retained as the mid-gap anchor edge.
HB-BVA-01 1,4,5 → schema published by HB-LC-SC-01, live upper-overflow refusal HB-LC-BVA-01 4; drop repeated cold invalid boots. Keep actual min/max enrolment and exact timer deadlines.
HB-BVA-02 2,3 → HB-DT-01 1 and HB-CMP-INT 1 / HB-LC-ST-01 6 (max-one and max-two behaviour).
HB-BVA-05 2 → 3, HB-EP-05 2 (reset at turn end, also when old deadline not reached). HB-BVA-07 1,3 → 2 (same clock-back clamp). HB-BVA-04 1,4 → 2,3 (the restart decision's adjacent positive/zero edges).
HB-DT-01 3,5,6,9,10,14,15 → HB-UC-01, HB-CAU-INT 4, and HB-DT-01 2,4,7,11,16,17,18 (real turn without heartbeat, and the stronger competing-notice/work examples; aborted stepped heartbeat still counts). 12 → HB-ST-02 4 and HB-CMP-ST 1 (empty turn does not clear a cooled gap).
HB-EP-05 1 → HB-CAU-INT 4 (real event-batch work after cooling resumes a full run). HB-ST-02 3,5,9,10 → HB-ST-02 1,2 plus HB-UC-01 and HB-DT-01 2,7,16 (restart restores count, classification tested separately; less replay cross-product).
HB-EP-03 3–9,20–22 → HB-EP-03 invalid-args (all distinct malformed values tested once on one loaded tool; one unchanged-state check at the original armed deadline). HB-EP-03 10,11 → HB-EP-03 focus-lifecycle (unset → trimmed → cleared on one mounted row). HB-BVA-03 1,2,5,6 → 3,4 with padded inclusive astral input (trim + inclusive and exclusive code-point edges; not duplicated for ASCII). HB-INT 5 → HB-EP-03 invalid-args and row 1.
HB-LC-SC-01 order, index and per-field rows → HB-LC-SC-01 entry (same ordered field/metadata assertions on the actual entry export). HB-LC-ST-01 2,3 → HB-EP-01 6 (more discriminating anchor); live no-remount remains covered by HB-LC-ST-01 1,4,5,6. HB-LC-BVA-01 1–3 → HB-LC-BVA-01 4, HB-BVA-01 2,3 (schema refusal keeps old timer; runtime inclusive ends). HB-LC-DT-01 1–4 → HB-LC-ST-01 1,4,5 and HB-CMP-EP 1–4 (same on/off partitions, stronger live/timer oracles).
HB-CMP-EP 5 → HB-CMP-BVA 3, HB-CMP-DT 14 (limit, right agent/signal, preset precedence); 7 → HB-CMP-EP 6 plus HB-ST-02 1 (no compaction while warming, another heartbeat after restart below max).
HB-CMP-BVA 1,4,7 → 2,5 (exact configured/default edge, same below-or-equal decision). HB-CMP-DT 1,2,4,6,8,10 → HB-CMP-BVA 2,3 (threshold gate is shared; five cooling paths no longer crossed with both sides). HB-CMP-DT 11 → HB-CMP-BVA 3 and HB-CMP-DT 14 (preset compacts, including when both exist); 12 → 13 (same host fallback); 16 → 15 (one warning for missing engine, independent of optional registry); 19 & 20 → HB-CMP-ST 3 (reject with no retry then next cooling retries); 22 → HB-CMP-BVA 2 (threshold gate); HB-CMP-ST 2 → HB-CMP-INT 1 (two compactions across real work).
HB-CAU-DT 1,2,3,4,5,6,7,9,10,11,12,13,14 → HB-CAU-ST 2,3,5, HB-DT-01 4,17,18 and HB-CAU-INT 1,2,3,4,7 plus HB-CAU-BVA 3 (caused/still counts, real without HB, ambient context, actual admitted work, command/intervening separation and next-turn; lose redundant combinations and synthetic controls). HB-CAU-BVA 2 → 1,3 (each independent window-closing rule). HB-CAU-ST 6 → HB-CAU-BVA 3 and HB-CAU-ST 5 (one intervening event; restart negative control uses command).
LS-EP-01 4,5 → LS-EP-01 nullish (one shared frozen-result oracle). LS-UC-01 3 → 4 (asynchronous rejection returns original error; no sync/async cross product). LS-ST-01 4 → HB-LC-ST-01 4/5 (a live unset disables). LS-BVA-01 1–5 → HB-LC-BVA-01 4 and HB-BVA-01 2,3 (actual heartbeat settings rather than testing fixture schema). LS-DT-01 1 → 2 (failed rerun remount), ordinary and equal-value branches retained.

Exact baseline TAP names removed or renamed (107):
- HB-EP-01 row 1 [DSH 0.2.2-rc.3] neither set: the row is up but registers no tool, sets no timer and sends nothing
- HB-EP-01 row 2 [DSH 0.2.2-rc.3] only intervalSeconds set: the row is up but registers no tool, sets no timer and sends nothing
- HB-EP-01 row 3 [DSH 0.2.2-rc.3] only maxConsecutive set: the row is up but registers no tool, sets no timer and sends nothing
- HB-EP-01 row 5 [DSH 0.2.2-rc.3] config changes re-apply: unset → set enables, set → unset disables (tool removed, armed timer cleared)
- HB-BVA-01 row 1 [DSH 0.2.2-rc.3] intervalSeconds 0 (below min) is refused: no tool, no heartbeat
- HB-BVA-01 row 4 [DSH 0.2.2-rc.3] intervalSeconds max + 1 (2147484) is refused: no tool, no heartbeat
- HB-BVA-01 row 5 [DSH 0.2.2-rc.3] intervalSeconds 1.5 (not an integer) is refused: no tool, no heartbeat
- HB-BVA-02 row 2 [DSH 0.2.2-rc.3] maxConsecutive 1: exactly 1 heartbeat(s) after a real turn, then none
- HB-BVA-02 row 3 [DSH 0.2.2-rc.3] maxConsecutive 2: exactly 2 heartbeat(s) after a real turn, then none
- HB-BVA-05 row 2 [DSH 0.2.2-rc.3] a turn ending inside the interval resets the timer to interval after that turn
- HB-BVA-07 row 1 [DSH 0.2.2-rc.3] restart with the clock set back 1 ms behind the last turn end: fires exactly one interval after arming
- HB-BVA-07 row 3 [DSH 0.2.2-rc.3] restart with the clock set back ten intervals behind the last turn end: fires exactly one interval after arming
- HB-DT-01 row 3 [DSH 0.2.2-rc.3] the user's message only → real turn
- HB-DT-01 row 5 [DSH 0.2.2-rc.3] another plugin's fishball-notice only → real turn
- HB-DT-01 row 6 [DSH 0.2.2-rc.3] a runtime-context message only (no heartbeat notice) → real turn
- HB-DT-01 row 9 [DSH 0.2.2-rc.3] the user's message, turn aborted → real turn
- HB-DT-01 row 10 [DSH 0.2.2-rc.3] heartbeat notice, turn ended in error → heartbeat turn
- HB-DT-01 row 14 [DSH 0.2.2-rc.3] a fishball-event batch only → real turn
- HB-DT-01 row 15 [DSH 0.2.2-rc.3] a schedule reminder only → real turn
- HB-DT-01 row 12 [DSH 0.2.2-rc.3] an empty turn does not reset the count: at the limit it keeps the cache cool
- HB-EP-05 row 1 [DSH 0.2.2-rc.3] a fishball-event batch turn resets the count at the limit: heartbeats resume
- HB-BVA-04 row 1 [DSH 0.2.2-rc.3] restart interval/2 after the last turn end: fires for the remaining time
- HB-BVA-04 row 4 [DSH 0.2.2-rc.3] restart interval + 1 ms after the last turn end: nothing until the next turn ends
- HB-ST-02 row 3 [DSH 0.2.2-rc.3] restart inside the interval after heartbeat, heartbeat, real (max 2): one more heartbeat
- HB-ST-02 row 5 [DSH 0.2.2-rc.3] restart inside the interval after real, heartbeat, the user's message with a heartbeat notice (max 2): one more heartbeat
- HB-ST-02 row 9 [DSH 0.2.2-rc.3] restart inside the interval after heartbeat, heartbeat, fishball-event batch (max 2): one more heartbeat
- HB-ST-02 row 10 [DSH 0.2.2-rc.3] restart inside the interval after real, heartbeat, heartbeat with another plugin's notice (max 2): one more heartbeat
- HB-EP-03 row 3 [DSH 0.2.2-rc.3] arguments with no focus → invalid-input; the focus and the timer are unchanged
- HB-EP-03 row 4 [DSH 0.2.2-rc.3] arguments with numeric focus → invalid-input; the focus and the timer are unchanged
- HB-EP-03 row 5 [DSH 0.2.2-rc.3] arguments with null focus → invalid-input; the focus and the timer are unchanged
- HB-EP-03 row 6 [DSH 0.2.2-rc.3] arguments with array focus → invalid-input; the focus and the timer are unchanged
- HB-EP-03 row 7 [DSH 0.2.2-rc.3] arguments with extra intervalSeconds → invalid-input; the focus and the timer are unchanged
- HB-EP-03 row 8 [DSH 0.2.2-rc.3] arguments with extra maxConsecutive → invalid-input; the focus and the timer are unchanged
- HB-EP-03 row 9 [DSH 0.2.2-rc.3] arguments with extra unknown key → invalid-input; the focus and the timer are unchanged
- HB-EP-03 row 20 [DSH 0.2.2-rc.3] null arguments are refused (defineTool's ToolArgsError or invalid-input); the focus is unchanged
- HB-EP-03 row 21 [DSH 0.2.2-rc.3] array arguments are refused (defineTool's ToolArgsError or invalid-input); the focus is unchanged
- HB-EP-03 row 22 [DSH 0.2.2-rc.3] string arguments are refused (defineTool's ToolArgsError or invalid-input); the focus is unchanged
- HB-EP-03 row 10 [DSH 0.2.2-rc.3] focus is trimmed; a heartbeat with no focus set still names the tool
- HB-EP-03 row 11 [DSH 0.2.2-rc.3] a blank focus clears it: the next heartbeat no longer carries the old focus
- HB-BVA-03 row 1 [DSH 0.2.2-rc.3] focus of 2000 ASCII code points: accepted
- HB-BVA-03 row 2 [DSH 0.2.2-rc.3] focus of 2001 ASCII code points: invalid-input
- HB-BVA-03 row 3 [DSH 0.2.2-rc.3] focus of 2000 astral code points (4000 UTF-16 units): accepted
- HB-BVA-03 row 5 [DSH 0.2.2-rc.3] focus of 2000 code points padded with whitespace (measured after trim): accepted
- HB-BVA-03 row 6 [DSH 0.2.2-rc.3] focus of 1 code point: accepted
- HB-INT row 5 [DSH 0.2.2-rc.3] the tool takes no interval or limit: a call with them is refused and changes neither
- HB-LC-SC-01 order [DSH 0.2.2-rc.3] Config holds intervalSeconds and maxConsecutive, in that order (another branch may add compactThresholdTokens)
- HB-LC-SC-01 intervalSeconds [DSH 0.2.2-rc.3] intervalSeconds: a volatile natural, min 1, max 2147483, no default, description kept
- HB-LC-SC-01 maxConsecutive [DSH 0.2.2-rc.3] maxConsecutive: a volatile natural, min 1, no max, no default, description kept
- HB-LC-SC-01 index [DSH 0.2.2-rc.3] index.js exports the same Config (volatile fields) as its row's schema
- HB-LC-ST-01 row 2 [DSH 0.2.2-rc.3] intervalSeconds changed live (60 → 120 s right after a turn end): the next heartbeat comes at 120 s, not 60 s
- HB-LC-ST-01 row 3 [DSH 0.2.2-rc.3] intervalSeconds shortened live (60 → 30 s right after a turn end): the next heartbeat comes at 30 s
- HB-LC-BVA-01 row 1 [DSH 0.2.2-rc.3] intervalSeconds 0 set live: refused, the old 60 s stays
- HB-LC-BVA-01 row 2 [DSH 0.2.2-rc.3] intervalSeconds 1 set live: applied
- HB-LC-BVA-01 row 3 [DSH 0.2.2-rc.3] intervalSeconds 2147483 set live: applied
- HB-LC-DT-01 row 1 [DSH 0.2.2-rc.3] from {"intervalSeconds":60,"maxConsecutive":1000} live to {}: off
- HB-LC-DT-01 row 2 [DSH 0.2.2-rc.3] from {"intervalSeconds":60,"maxConsecutive":1000} live to {"intervalSeconds":60}: off
- HB-LC-DT-01 row 3 [DSH 0.2.2-rc.3] from {"intervalSeconds":60,"maxConsecutive":1000} live to {"maxConsecutive":1000}: off
- HB-LC-DT-01 row 4 [DSH 0.2.2-rc.3] from {"intervalSeconds":60,"maxConsecutive":1000} live to {"intervalSeconds":60,"maxConsecutive":1000}: on
- HB-CMP-EP row 5 [DSH 0.2.2-rc.3] over the threshold at the limit: one compactNow on the preset engine with the manager agent and an unaborted signal
- HB-CMP-EP row 7 [DSH 0.2.2-rc.3] a restart inside the interval below the limit is no cooling: nothing is compacted at setup
- HB-CMP-BVA row 1 [DSH 0.2.2-rc.3] context of threshold - 1 at cooling: not compacted
- HB-CMP-BVA row 4 [DSH 0.2.2-rc.3] context of default 256000 - 1 (unset) at cooling: not compacted
- HB-CMP-BVA row 7 [DSH 0.2.2-rc.3] context of an empty context (0 tokens) at cooling: not compacted
- HB-CMP-DT row 1 [DSH 0.2.2-rc.3] cooling by limit, context over the threshold → one compaction
- HB-CMP-DT row 2 [DSH 0.2.2-rc.3] cooling by limit, context at the threshold → none
- HB-CMP-DT row 4 [DSH 0.2.2-rc.3] cooling by notifyFailed, context at the threshold → none
- HB-CMP-DT row 6 [DSH 0.2.2-rc.3] cooling by lateDropped, context at the threshold → none
- HB-CMP-DT row 8 [DSH 0.2.2-rc.3] cooling by restartOverdue, context at the threshold → none
- HB-CMP-DT row 10 [DSH 0.2.2-rc.3] cooling by restartAtLimit, context at the threshold → none
- HB-CMP-DT row 11 [DSH 0.2.2-rc.3] preset engine only → compactNow on the preset engine, once
- HB-CMP-DT row 12 [DSH 0.2.2-rc.3] host-plane engine only (the preset has none) → compactNow on the host engine, once
- HB-CMP-DT row 13 [DSH 0.2.2-rc.3] host-plane engine only, no preset registry → compactNow on the host engine, once
- HB-CMP-DT row 14 [DSH 0.2.2-rc.3] both: the preset engine is the one used → compactNow on the preset engine, once
- HB-CMP-DT row 15 [DSH 0.2.2-rc.3] no compaction service (registry answers none, no host engine), context over the threshold → a warning, no compaction, heartbeats unaffected
- HB-CMP-DT row 16 [DSH 0.2.2-rc.3] no compaction service and no preset registry, context over the threshold → a warning, no compaction, heartbeats unaffected
- HB-CMP-DT row 17 [DSH 0.2.2-rc.3] no token meter, context over the threshold → a warning, no compaction, heartbeats unaffected
- HB-CMP-DT row 18 [DSH 0.2.2-rc.3] a token meter that throws, context over the threshold → a warning, no compaction, heartbeats unaffected
- HB-CMP-DT row 19 [DSH 0.2.2-rc.3] compactNow rejects → logged as a failure, not retried, the row stays up and keeps beating
- HB-CMP-DT row 20 [DSH 0.2.2-rc.3] compactNow throws synchronously → logged as a failure, not retried, the row stays up and keeps beating
- HB-CMP-DT row 21 [DSH 0.2.2-rc.3] compactNow finds nothing to compact (null) → not retried, the row stays up and keeps beating
- HB-CMP-DT row 22 [DSH 0.2.2-rc.3] no compaction service and a context at or below the threshold → nothing is compacted
- HB-CMP-ST row 2 [DSH 0.2.2-rc.3] a real turn starts a new cooling: its limit compacts again (two coolings, two compactions)
- HB-CAU-DT row 1 [DSH 0.2.2-rc.3] caused reminder + the heartbeat notice → heartbeat turn
- HB-CAU-DT row 2 [DSH 0.2.2-rc.3] caused reminder + the heartbeat notice between runtime- and time-context → heartbeat turn
- HB-CAU-DT row 3 [DSH 0.2.2-rc.3] caused reminder alone (a step with no other message) → real turn
- HB-CAU-DT row 4 [DSH 0.2.2-rc.3] caused reminder + runtime- and time-context only → real turn
- HB-CAU-DT row 5 [DSH 0.2.2-rc.3] caused reminder + a meow-memory dream message (the incident turn) → real turn
- HB-CAU-DT row 6 [DSH 0.2.2-rc.3] R4: caused reminder + the heartbeat notice + the user's message → real turn
- HB-CAU-DT row 7 [DSH 0.2.2-rc.3] R4: caused reminder + the heartbeat notice + a fishball-event batch → real turn
- HB-CAU-DT row 9 [DSH 0.2.2-rc.3] a reminder injected after an intervening event + the heartbeat notice → real turn
- HB-CAU-DT row 10 [DSH 0.2.2-rc.3] a reminder spliced into next-turn after an idle compaction + the heartbeat notice → real turn
- HB-CAU-DT row 11 [DSH 0.2.2-rc.3] a reminder injected after /compact (sourceCommandId) + the heartbeat notice → real turn
- HB-CAU-DT row 12 [DSH 0.2.2-rc.3] a reminder injected with no compaction + the heartbeat notice → real turn
- HB-CAU-DT row 13 [DSH 0.2.2-rc.3] control: a meow-memory dream message alone, nothing pending → real turn
- HB-CAU-DT row 14 [DSH 0.2.2-rc.3] control: the heartbeat notice alone after an idle compaction with nothing injected → heartbeat turn
- HB-CAU-BVA row 2 [DSH 0.2.2-rc.3] a caused splice, then an intervening event, then another splice: the second is work → real turn
- HB-CAU-ST row 6 [DSH 0.2.2-rc.3] restart before the admitting turn, reminder after an intervening event: still work → real turn
- LS-EP-01 row 4 [DSH 0.2.2-rc.3] config undefined → an empty frozen object
- LS-EP-01 row 5 [DSH 0.2.2-rc.3] config null → an empty frozen object
- LS-UC-01 row 3 [DSH 0.2.2-rc.3] a first run that throws: runWithSettings rejects with that very error
- LS-ST-01 row 4 [DSH 0.2.2-rc.3] unsetting a volatile field re-runs with it undefined
- LS-BVA-01 row 1 [DSH 0.2.2-rc.3] count 0 (min 1, max 10): refused by the Loader: no re-run, old values stay
- LS-BVA-01 row 2 [DSH 0.2.2-rc.3] count 1 (min 1, max 10): re-run with it
- LS-BVA-01 row 3 [DSH 0.2.2-rc.3] count 10 (min 1, max 10): re-run with it
- LS-BVA-01 row 4 [DSH 0.2.2-rc.3] count 11 (min 1, max 10): refused by the Loader: no re-run, old values stay
- LS-BVA-01 row 5 [DSH 0.2.2-rc.3] a non-integer count (natural) is refused: no re-run
- LS-DT-01 row 1 [DSH 0.2.2-rc.3] a re-run whose body throws: the row is restarted (apply runs again) and comes up with the new value

New/reworded TAP names (11):
- HB-EP-03 invalid-args [DSH 0.2.2-rc.3] malformed and non-object arguments cannot change focus or the armed timer
- HB-EP-03 focus-lifecycle [DSH 0.2.2-rc.3] the notice names the tool with no focus, carries trimmed focus, and drops it when cleared
- HB-BVA-03 row 3 [DSH 0.2.2-rc.3] focus of 2000 astral code points after trimming: accepted
- HB-LC-SC-01 entry [DSH 0.2.2-rc.3] the row exports both ordered, volatile timer fields with their bounds and no defaults
- HB-CMP-DT row 13 [DSH 0.2.2-rc.3] host-plane engine only, no preset registry
- HB-CMP-DT row 14 [DSH 0.2.2-rc.3] both: the preset engine is the one used
- HB-CMP-DT row 15 [DSH 0.2.2-rc.3] no compaction service: warn without stopping heartbeats
- HB-CMP-DT row 17 [DSH 0.2.2-rc.3] no token meter: warn without stopping heartbeats
- HB-CMP-DT row 18 [DSH 0.2.2-rc.3] token meter throws: warn without stopping heartbeats
- HB-CMP-DT row 21 [DSH 0.2.2-rc.3] compactNow returns null: no retry within the cooling, heartbeats unaffected
- LS-EP-01 nullish [DSH 0.2.2-rc.3] an absent config produces an empty frozen snapshot

### dsh-connector-watchdog

- Executable TAP cases: 71 → 41 (57.7% retained), all pass, zero skips. Core 35 → 28; live-config 31 → 9; model 5 → 4. Entry files 3 → 3. Physical JS/MJS LOC: production 930 → 876 (-54; the shared inventory baseline counts one more line); test/support 1079 → 1010 (-69).
- Local wall: 0.77 s → 0.45 s (single /usr/bin/time observations, not a benchmark). See dsh-connector-watchdog-{before,after}.tap in this directory.
- Isolated runs: Node 24.22.2, normal package dispatch via node scripts/test.mjs dsh-connector-watchdog -- --test-reporter=tap, rc.3 from the lab SDK via a private versions symlink, HOME/XDG/npm cache/TMPDIR and version/config overrides private, browser overrides nonexistent; no online inference, browser, real DSH or release integration execution.

| Baseline case(s) removed/renamed | Surviving observable contract or intentional narrowing |
|---|---|
| Core: EP JUDGE_FAILURE exact literal object | Permission refusal DT checks all four literal wire codes, warning, no stop or drift, and retained brief. |
| Core: EP TOOL.sessionStart name and brief description; EP SESSION-PRESETS description | Public tool schema case checks actual registered name/description and brief's reference. |
| Core: ST session_start-created brief, duplicate/refine/pause/resume | First-permission session_start UC now checks duplicate refusal and pause/resume delegate states; ordinary brief ST covers refine and its timer. |
| Core: DT SESSION-PRESETS no preset/no model; preset only; preset with model/effort | Optional-result case checks absent model and preset forwarded as absent; first-permission UC checks preset AND model/effort forwarded together unchanged; public schema checks optional preset; unknown-preset refusal survives. Preset-only standalone runtime combination removed. |
| Core: generic refusals with/without message | Merged into three representative permission/argument/limit refusal rows with literal public messages, no brief/patrol; unknown preset also retained. Other connector codes exercise the same passthrough and are no longer enumerated. |
| WD-LC-SC-01 order/model/each of 4 numeric fields; WD-LC-BVA-01 each of 4 fields | One public schema contract still observes order, volatility/type/default/description, model field shape and every numeric field's min/max, adjacent invalids, and fraction. WD-LC-SC-02 continues to assert serving/user overlay. |
| WD-LC-ST-01 1/2/3/4; WD-LC-EP-01 row 1 | One live trajectory verifies same fiber, replaced/repeating longer timer and applied read caps, extant brief and usable pause; shorter live interval is exercised at minimum in WD-LC-BVA-02 live and after paused resume in WD-LC-DT-01 row 2. Tool set survives WD-LC-MODEL-02. Default live behavior stays separately covered. |
| WD-LC-BVA-02 rows 1–5 | One active minimum acceptance + adjacent rejection trajectory checks that refusal does not reset the already-running deadline. Max/above-max/fraction remain at public schema, no longer re-run through live timer. |
| WD-LC-MODEL-01 empty config, empty object, missing model, missing provider, whitespace | One mounted incomplete example (missing provider) observes active row and no tools/delegate/patrol; absent/set/switch/clear state covered by WD-LC-MODEL-02, and model parsing still exercises malformed/whitespace partitions. |
| Model: parser compare helper, mocked direct apply, and old hook install/replay | Delete unused compare helper and old WeakMap/installModelSelection/prepend contracts. Judge ST uses real rc.3 AgentModel and its projection, in-memory replay and synthetic turns: opts differ from profile default, first selection is used, reopening keeps same side ID and avoids duplicate selection, live route changes, clearing effort on same route, profile unchanged. Model validator still tests unavailability and route/effort substitutions, plus new judge boundary refusal before side session resolution/creation. |

SDK evidence: lab @deepseek-ai/dsh 0.2.2-rc.3; @deepseek-ai/dsh-agent-loop/lib/index.js constructs AgentModel for Agents (line 554) and reads current choice prior to routing (line 684). @deepseek-ai/dsh-agent/lib/types/model-selection.js projection restores model/selection and request/header (omits adapter-defaulted effort); select compares the recorded pending/last-used choice, appends only on change, and omits an absent effort. Watchdog's engines.dsh already starts at rc.3. No change to persisted brief/event format. New functional coverage uses the SDK selector/projection, not a full running DSH agent loop or provider request.

Other surviving core contracts: permission before/after brief, permission fail-closed/cancellation/timeout/drift, patrol idle/watermark/rearm/failure/drift, active-manager authority boundaries, no-services, pause/restart/persistence, empty purpose, unmanaged/wrong manager, and corrupt-store handling. No release integration was run; cross-process permission timing is not newly claimed.

#### Exact before titles removed or renamed

- EP: JUDGE_FAILURE is exactly {timeout: judge-timeout, noAnswer: judge-no-answer, unreadable: judge-unreadable, failed: judge-failed}
- EP: TOOL.sessionStart is watchdog_session_start; watchdog_brief's description points to it
- ST: a session started by watchdog_session_start is briefed exactly as by watchdog_brief — a second brief → conflict; refine, pause, resume work for the same principal
- DT: session_start refuses → {ok: false, code: start's code, message: "session_start refused: <code>"}; nothing briefed
- EP (SESSION-PRESETS): watchdog_session_start's description names preset among session_start's arguments
- DT (SESSION-PRESETS): no preset, no model → start receives session_start's arguments unchanged, preset only when given; the session is supervised
- DT (SESSION-PRESETS): preset only → start receives session_start's arguments unchanged, preset only when given; the session is supervised
- DT (SESSION-PRESETS): preset with model and reasoningEffort → start receives session_start's arguments unchanged, preset only when given; the session is supervised
- DT: session_start refuses with a message → watchdog_session_start's message is "session_start refused: <code> (<connector message>)"; nothing briefed
- WD-LC-SC-01 order [SDK 0.2.2-rc.3] Config has model followed by the four numeric settings, in order
- WD-LC-SC-01 model [SDK 0.2.2-rc.3] model: volatile object with provider, model and reasoningEffort, description kept
- WD-LC-SC-01 minCheckIntervalSeconds [SDK 0.2.2-rc.3] minCheckIntervalSeconds: volatile natural, default 1740, 60..86400, description kept
- WD-LC-BVA-01 minCheckIntervalSeconds [SDK 0.2.2-rc.3] minCheckIntervalSeconds: 60 and 86400 accepted; 59, 86401 and a fraction refused
- WD-LC-SC-01 readMaxMessages [SDK 0.2.2-rc.3] readMaxMessages: volatile natural, default 8, 1..100, description kept
- WD-LC-BVA-01 readMaxMessages [SDK 0.2.2-rc.3] readMaxMessages: 1 and 100 accepted; 0, 101 and a fraction refused
- WD-LC-SC-01 readMaxBytes [SDK 0.2.2-rc.3] readMaxBytes: volatile natural, default 8192, 1024..1048576, description kept
- WD-LC-BVA-01 readMaxBytes [SDK 0.2.2-rc.3] readMaxBytes: 1024 and 1048576 accepted; 1023, 1048577 and a fraction refused
- WD-LC-SC-01 checkTimeoutSeconds [SDK 0.2.2-rc.3] checkTimeoutSeconds: volatile natural, default 120, 30..900, description kept
- WD-LC-BVA-01 checkTimeoutSeconds [SDK 0.2.2-rc.3] checkTimeoutSeconds: 30 and 900 accepted; 29, 901 and a fraction refused
- WD-LC-ST-01 row 1 [SDK 0.2.2-rc.3] armed at 600 s; a live change to 900 s at +100 s re-arms: no patrol at the old 600 s, one 900 s after the change; same fiber, tools kept
- WD-LC-ST-01 row 2 [SDK 0.2.2-rc.3] after the change, the patrol keeps the new interval: fired → re-armed at 900 s again
- WD-LC-ST-01 row 3 [SDK 0.2.2-rc.3] a shorter interval applies at once too (600 s → 120 s at +10 s: one patrol 120 s after the change)
- WD-LC-ST-01 row 4 [SDK 0.2.2-rc.3] the brief survives the re-apply: it is still the manager's (a second brief is refused, pause works)
- WD-LC-EP-01 row 1 [SDK 0.2.2-rc.3] readMaxMessages and readMaxBytes changed live: the next patrol reads with the new numbers
- WD-LC-BVA-02 row 1 [SDK 0.2.2-rc.3] a live change to 60 s (the minimum) is applied: the patrol fires 60 s after it
- WD-LC-BVA-02 row 2 [SDK 0.2.2-rc.3] a live change to 86400 s (the maximum) is applied: the patrol fires 86400 s after it
- WD-LC-BVA-02 row 3 [SDK 0.2.2-rc.3] a live change to 59 s is refused: the patrol keeps the old 600 s, the row stays
- WD-LC-BVA-02 row 4 [SDK 0.2.2-rc.3] a live change to 86401 s is refused: the patrol keeps the old 600 s, the row stays
- WD-LC-BVA-02 row 5 [SDK 0.2.2-rc.3] a live change to 600.5 s is refused: the patrol keeps the old 600 s, the row stays
- WD-LC-MODEL-01 empty config [SDK 0.2.2-rc.3] empty config: Watchdog stays disabled (row active, no tools, no delegate, no patrol even with stored brief)
- WD-LC-MODEL-01 empty model object [SDK 0.2.2-rc.3] empty model object: Watchdog stays disabled (row active, no tools, no delegate, no patrol even with stored brief)
- WD-LC-MODEL-01 missing model id [SDK 0.2.2-rc.3] missing model id: Watchdog stays disabled (row active, no tools, no delegate, no patrol even with stored brief)
- WD-LC-MODEL-01 missing provider [SDK 0.2.2-rc.3] missing provider: Watchdog stays disabled (row active, no tools, no delegate, no patrol even with stored brief)
- WD-LC-MODEL-01 whitespace model [SDK 0.2.2-rc.3] whitespace model: Watchdog stays disabled (row active, no tools, no delegate, no patrol even with stored brief)
- EP: sameModelSelection compares provider, model and optional reasoningEffort
- EP: applyAgentModel uses agent.model.select directly on DSH 0.2.2+
- ST: applyAgentModel on DSH 0.2.1 installs prepended hook once, avoids duplicate events on resume, and switches on live model changes

#### Exact new or renamed titles

- DT: session_start refusals preserve the code and optional connector message; nothing is briefed
- WD-LC-SC-01 schema [SDK 0.2.2-rc.3] Config exposes ordered volatile model and numeric fields with defaults and input boundaries
- WD-LC-ST-01 live [SDK 0.2.2-rc.3] live changes retain the active row and brief, replace the old timer, recur, and apply new read limits
- WD-LC-BVA-02 live [SDK 0.2.2-rc.3] valid minimum changes the live timer; a below-minimum edit leaves the row and its running timer intact
- WD-LC-MODEL-01 incomplete [SDK 0.2.2-rc.3] incomplete model leaves the row configurable but registers no tools, delegate or patrol
- ST: judge selects its dedicated model, resumes without a duplicate selection, switches live and clears effort
- DT: unroutable watchdog selection refuses before resolving or creating a side agent

### dsh-connector-amenities

- Executable TAP cases: 91 → 51 (56.0% retained), all pass, zero skips. Entry files 1 → 1; production 443 → 443, test/support JS/MJS LOC 1079 → 1025 (-54; inventory's 1080 baseline is one line above measured Git physical LOC).
- Local wall: 1.31 s → 0.93 s (single /usr/bin/time observations, not a benchmark). See dsh-connector-amenities-{before,after}.tap in this directory.
- Isolated runs: Node 24.22.2, normal package dispatch via node scripts/test.mjs dsh-connector-amenities -- --test-reporter=tap, rc.3 from the lab SDK via private versions symlink, HOME/XDG/npm cache/TMPDIR and version/config overrides private, browser overrides nonexistent. JS settings fixture uses SDK primitives transcribed from installed SDK sourcemap via existing fixture, no browser, real DSH or release integration run.

| Baseline case(s) removed/renamed | Surviving observable contract or intentional narrowing |
|---|---|
| PG-DT-01 all, none, only adapter, only watchdog, excluded, whileServed; PG-ST-01 adapter and watchdog | PG-ST-01 served lifecycle observes exact configure entries for none / exclusions / adapter only / both / watchdog only / both on re-serve; implementation-detail watch-count check is dropped. PG-ST-01 dispose still checks plugin cleanup. |
| PG-EP-06 missing-label rows (adapter, watchdog) | PG-EP-04 appended-schema case for each row also checks unlabeled scalar fallback; normal order, localized labels and hints are retained. |
| PG-UC-01 four numeric fields; PG-BVA-01 accepted min/max for all four | PG-UC-02 batches a numeric interval min and message limit max at the revision read, verifies the unset after Reset+Save and discard-on-page-close. Single-field text Save survives. Numeric boundary acceptance at each field's other edge and for both remaining fields is no longer repeated at UI level; all numeric min/max are covered in watchdog's public schema case. |
| PG-BVA-01 four invalid rows each for readMaxMessages, readMaxBytes, checkTimeoutSeconds | PG-BVA-01 minCheckIntervalSeconds keeps below min, above max, fraction, nonnumeric examples; all verify blocked Save and no write. Watchdog schema exhausts numeric per-field validation boundaries. |
| PG-UC-03 empty-to-unset on readMaxMessages, readMaxBytes and checkTimeoutSeconds | Same test retained for numeric interval and adapter text (different parsers); extra number fields not repeated. |
| PG-LS-UC-02 remove one, PG-LS-UC-03 edit URL, PG-LS-UC-04 save empty array | One list-edit trajectory changes surviving item's URL, removes another, writes full remaining list, then removes the last and writes []; initial rendering/Add, validation decision table, ordinary refusal/retry and stale revision remain. |
| PG-MD-UC-01 plain, PG-MD-UC-02 effort, PG-MD-UC-03 clear | One selector trajectory checks immediate writes of plain and effort choices followed by unset, rendered state, and exactly three writes. Stale selection/clear and missing, failed and empty catalog notes remain. Refusal now also checks the failed choice is not stored or applied. |

Unchanged contracts: bundle hint and client registration, both summaries, both base-control orders and locale labels/descriptions, read-only/unavailable UI, list validation incl. unique identity, URL policy and length boundaries, draft survival on refusal and stale revision, and public packaging manifests. No production amenities edits.

#### Exact before titles removed or renamed

- PG-DT-01 all [SDK 0.2.2-rc.3] served ["dsh-connector-adapter","dsh-connector-watchdog"] → plugins.row.config entries exactly for those rows
- PG-DT-01 none [SDK 0.2.2-rc.3] served [] → plugins.row.config entries exactly for those rows
- PG-DT-01 only dsh-connector-adapter [SDK 0.2.2-rc.3] served ["dsh-connector-adapter"] → plugins.row.config entries exactly for those rows
- PG-DT-01 only dsh-connector-watchdog [SDK 0.2.2-rc.3] served ["dsh-connector-watchdog"] → plugins.row.config entries exactly for those rows
- PG-DT-01 excluded [SDK 0.2.2-rc.3] served ["preset-watchdog","dsh-connector-amenities"] too: still no entry for them
- PG-DT-01 whileServed [SDK 0.2.2-rc.3] each row registers through configForms.whileServed([rowId], …), one watch per configurable row
- PG-ST-01 dsh-connector-adapter [SDK 0.2.2-rc.3] dsh-connector-adapter: the entry appears when DSH serves it, is withdrawn when it stops, and comes back
- PG-ST-01 dsh-connector-watchdog [SDK 0.2.2-rc.3] dsh-connector-watchdog: the entry appears when DSH serves it, is withdrawn when it stops, and comes back
- PG-EP-06 dsh-connector-adapter [SDK 0.2.2-rc.3] dsh-connector-adapter: a served field the dictionary has no label for still renders, labelled with its name
- PG-EP-06 dsh-connector-watchdog [SDK 0.2.2-rc.3] dsh-connector-watchdog: a served field the dictionary has no label for still renders, labelled with its name
- PG-UC-01 minCheckIntervalSeconds [SDK 0.2.2-rc.3] minCheckIntervalSeconds: typed 60 and saved → mutate([{op: 'set', path: ['minCheckIntervalSeconds'], value: 60}]) with a Number, at the revision read
- PG-BVA-01 minCheckIntervalSeconds 60 [SDK 0.2.2-rc.3] minCheckIntervalSeconds = 60 (inside 60..86400): Save writes it
- PG-BVA-01 minCheckIntervalSeconds 86400 [SDK 0.2.2-rc.3] minCheckIntervalSeconds = 86400 (inside 60..86400): Save writes it
- PG-BVA-01 minCheckIntervalSeconds 59 [SDK 0.2.2-rc.3] minCheckIntervalSeconds = 59 (refused by its schema): Save is blocked, nothing is written
- PG-BVA-01 minCheckIntervalSeconds 86401 [SDK 0.2.2-rc.3] minCheckIntervalSeconds = 86401 (refused by its schema): Save is blocked, nothing is written
- PG-BVA-01 minCheckIntervalSeconds 60.5 [SDK 0.2.2-rc.3] minCheckIntervalSeconds = 60.5 (refused by its schema): Save is blocked, nothing is written
- PG-BVA-01 minCheckIntervalSeconds fbtest [SDK 0.2.2-rc.3] minCheckIntervalSeconds = "fbtest" (refused by its schema): Save is blocked, nothing is written
- PG-UC-01 readMaxMessages [SDK 0.2.2-rc.3] readMaxMessages: typed 1 and saved → mutate([{op: 'set', path: ['readMaxMessages'], value: 1}]) with a Number, at the revision read
- PG-BVA-01 readMaxMessages 1 [SDK 0.2.2-rc.3] readMaxMessages = 1 (inside 1..100): Save writes it
- PG-BVA-01 readMaxMessages 100 [SDK 0.2.2-rc.3] readMaxMessages = 100 (inside 1..100): Save writes it
- PG-BVA-01 readMaxMessages 0 [SDK 0.2.2-rc.3] readMaxMessages = 0 (refused by its schema): Save is blocked, nothing is written
- PG-BVA-01 readMaxMessages 101 [SDK 0.2.2-rc.3] readMaxMessages = 101 (refused by its schema): Save is blocked, nothing is written
- PG-BVA-01 readMaxMessages 1.5 [SDK 0.2.2-rc.3] readMaxMessages = 1.5 (refused by its schema): Save is blocked, nothing is written
- PG-BVA-01 readMaxMessages fbtest [SDK 0.2.2-rc.3] readMaxMessages = "fbtest" (refused by its schema): Save is blocked, nothing is written
- PG-UC-01 readMaxBytes [SDK 0.2.2-rc.3] readMaxBytes: typed 1024 and saved → mutate([{op: 'set', path: ['readMaxBytes'], value: 1024}]) with a Number, at the revision read
- PG-BVA-01 readMaxBytes 1024 [SDK 0.2.2-rc.3] readMaxBytes = 1024 (inside 1024..1048576): Save writes it
- PG-BVA-01 readMaxBytes 1048576 [SDK 0.2.2-rc.3] readMaxBytes = 1048576 (inside 1024..1048576): Save writes it
- PG-BVA-01 readMaxBytes 1023 [SDK 0.2.2-rc.3] readMaxBytes = 1023 (refused by its schema): Save is blocked, nothing is written
- PG-BVA-01 readMaxBytes 1048577 [SDK 0.2.2-rc.3] readMaxBytes = 1048577 (refused by its schema): Save is blocked, nothing is written
- PG-BVA-01 readMaxBytes 1024.5 [SDK 0.2.2-rc.3] readMaxBytes = 1024.5 (refused by its schema): Save is blocked, nothing is written
- PG-BVA-01 readMaxBytes fbtest [SDK 0.2.2-rc.3] readMaxBytes = "fbtest" (refused by its schema): Save is blocked, nothing is written
- PG-UC-01 checkTimeoutSeconds [SDK 0.2.2-rc.3] checkTimeoutSeconds: typed 30 and saved → mutate([{op: 'set', path: ['checkTimeoutSeconds'], value: 30}]) with a Number, at the revision read
- PG-BVA-01 checkTimeoutSeconds 30 [SDK 0.2.2-rc.3] checkTimeoutSeconds = 30 (inside 30..900): Save writes it
- PG-BVA-01 checkTimeoutSeconds 900 [SDK 0.2.2-rc.3] checkTimeoutSeconds = 900 (inside 30..900): Save writes it
- PG-BVA-01 checkTimeoutSeconds 29 [SDK 0.2.2-rc.3] checkTimeoutSeconds = 29 (refused by its schema): Save is blocked, nothing is written
- PG-BVA-01 checkTimeoutSeconds 901 [SDK 0.2.2-rc.3] checkTimeoutSeconds = 901 (refused by its schema): Save is blocked, nothing is written
- PG-BVA-01 checkTimeoutSeconds 30.5 [SDK 0.2.2-rc.3] checkTimeoutSeconds = 30.5 (refused by its schema): Save is blocked, nothing is written
- PG-BVA-01 checkTimeoutSeconds fbtest [SDK 0.2.2-rc.3] checkTimeoutSeconds = "fbtest" (refused by its schema): Save is blocked, nothing is written
- PG-UC-02 dsh-connector-watchdog [SDK 0.2.2-rc.3] dsh-connector-watchdog: two fields staged are written together by one Save (one mutate, two ops)
- PG-UC-03 readMaxMessages [SDK 0.2.2-rc.3] readMaxMessages set by the user, emptied and saved → mutate([{op: 'unset', path: ['readMaxMessages']}])
- PG-UC-03 readMaxBytes [SDK 0.2.2-rc.3] readMaxBytes set by the user, emptied and saved → mutate([{op: 'unset', path: ['readMaxBytes']}])
- PG-UC-03 checkTimeoutSeconds [SDK 0.2.2-rc.3] checkTimeoutSeconds set by the user, emptied and saved → mutate([{op: 'unset', path: ['checkTimeoutSeconds']}])
- PG-LS-UC-02 servers [SDK 0.2.2-rc.3] servers: Remove removes that item; saved → the list without it
- PG-LS-UC-03 servers [SDK 0.2.2-rc.3] servers: an edited url of an existing item is saved with the whole list
- PG-LS-UC-04 servers [SDK 0.2.2-rc.3] servers: removing every item and saving writes []
- PG-MD-UC-01 pick-plain [SDK 0.2.2-rc.3] picking a plain model writes {provider, model} immediately
- PG-MD-UC-02 pick-effort [SDK 0.2.2-rc.3] picking a reasoning-effort model writes {provider, model, reasoningEffort} immediately
- PG-MD-UC-03 clear [SDK 0.2.2-rc.3] picking the disabled option unsets model immediately

#### Exact new or renamed titles

- PG-ST-01 served lifecycle [SDK 0.2.2-rc.3] Configure entries track served member rows independently, ignoring other namespaces
- PG-BVA-01 minCheckIntervalSeconds 59 [SDK 0.2.2-rc.3] out-of-range, fractional or nonnumeric draft blocks Save
- PG-BVA-01 minCheckIntervalSeconds 86401 [SDK 0.2.2-rc.3] out-of-range, fractional or nonnumeric draft blocks Save
- PG-BVA-01 minCheckIntervalSeconds 60.5 [SDK 0.2.2-rc.3] out-of-range, fractional or nonnumeric draft blocks Save
- PG-BVA-01 minCheckIntervalSeconds fbtest [SDK 0.2.2-rc.3] out-of-range, fractional or nonnumeric draft blocks Save
- PG-UC-02 dsh-connector-watchdog [SDK 0.2.2-rc.3] dsh-connector-watchdog: discard restores the value; Save batches numeric min/max at the read revision; reset unsets
- PG-LS-UC-02 servers [SDK 0.2.2-rc.3] editing a remaining server and removing one writes the surviving item; removing the last writes []
- PG-MD-UC-01 select switch clear [SDK 0.2.2-rc.3] selecting a plain model, switching to an effort model and disabling each write immediately

### fishball-ui

Scope: only 13 test/support files in fishball-ui/tests. No production or nested workspace changes, no commit. Historical inventory docs not changed per scope. All question-card undo, retries, re-adoption, answer body and focus trajectories, Recommended cases and native-browser cases remain registered.

Node 24.22.2; baseline measured on chore/slim before edits; matching runner and normal concurrency for three runs on each side. Only fishball-ui; npm/DSH homes and logs under this unique directory; versions/0.2.2-rc.3 symlink uses /Volumes/SSD1/DSH-TestLab/shared/sdk; browser overrides point to nonexistent no-browser; no release integrations. Command: node scripts/test.mjs fishball-ui -- --test-reporter=tap.

| Metric | Before | After |
|---|---:|---:|
| Test entry files | 10 | 10 |
| Executable/pass | 741 | 431 (−310; −41.8%; 58.2% retained) |
| Skipped | 129 | 129 |
| TAP total | 870 | 560 |
| Fail / cancelled / TODO | 0 / 0 / 0 | 0 / 0 / 0 |
| Test/support physical LOC | 13,067 | 12,786 (−281) |
| Wall seconds (3 runs) | 4.43 / 5.03 / 4.50 | 3.68 / 3.66 / 3.77 |
| Median wall | 4.50 s | 3.68 s (single-host observation, −18.2%) |

Exact TAP multiset diff: 360 superseded executable labels (includes renamed cases), 50 added/renamed, no skipped label removed. TAP retains nested rows unchanged. Each old label below links to the surviving contract; sampling notes explicitly mark where vacated combinations are not re-executed. Existing paired browser-only/layout and release checks were not run.

#### Exact old executable label → replacement

- AVATAR-EP-01 absent stored brandStyle absent -> <html data-fishball-page-brand="fishball"> while the page is mounted → AVATAR-EP-01 absent / deepseek / other case + no value yet (mount defaults sampled; redundant invalid variants not repeated)
- AVATAR-EP-01 fishball stored brandStyle fishball -> <html data-fishball-page-brand="fishball"> while the page is mounted → AVATAR-ST-01 live round trip (explicit Fishball)
- AVATAR-EP-01 deepseek stored brandStyle deepseek -> <html data-fishball-page-brand="deepseek"> while the page is mounted → AVATAR-EP-01 absent / deepseek / other case + no value yet (mount defaults sampled; redundant invalid variants not repeated)
- AVATAR-EP-01 DeepSeek (other case) stored brandStyle DeepSeek (other case) -> <html data-fishball-page-brand="fishball"> while the page is mounted → AVATAR-EP-01 absent / deepseek / other case + no value yet (mount defaults sampled; redundant invalid variants not repeated)
- AVATAR-EP-01 unknown stored brandStyle unknown -> <html data-fishball-page-brand="fishball"> while the page is mounted → AVATAR-EP-01 absent / deepseek / other case + no value yet (mount defaults sampled; redundant invalid variants not repeated)
- AVATAR-EP-01 empty stored brandStyle empty -> <html data-fishball-page-brand="fishball"> while the page is mounted → AVATAR-EP-01 absent / deepseek / other case + no value yet (mount defaults sampled; redundant invalid variants not repeated)
- AVATAR-EP-01 null stored brandStyle null -> <html data-fishball-page-brand="fishball"> while the page is mounted → AVATAR-EP-01 absent / deepseek / other case + no value yet (mount defaults sampled; redundant invalid variants not repeated)
- AVATAR-EP-01 number stored brandStyle number -> <html data-fishball-page-brand="fishball"> while the page is mounted → AVATAR-EP-01 absent / deepseek / other case + no value yet (mount defaults sampled; redundant invalid variants not repeated)
- AVATAR-EP-01 boolean stored brandStyle boolean -> <html data-fishball-page-brand="fishball"> while the page is mounted → AVATAR-EP-01 absent / deepseek / other case + no value yet (mount defaults sampled; redundant invalid variants not repeated)
- AVATAR-EP-01 object stored brandStyle object -> <html data-fishball-page-brand="fishball"> while the page is mounted → AVATAR-EP-01 absent / deepseek / other case + no value yet (mount defaults sampled; redundant invalid variants not repeated)
- AVATAR-ST-01 fishball -> deepseek a form notification fishball -> deepseek -> fishball flips <html data-fishball-page-brand> live, without reinstalling the page → AVATAR-ST-01 live round trip
- AVATAR-ST-01 deepseek -> fishball a form notification deepseek -> fishball -> deepseek flips <html data-fishball-page-brand> live, without reinstalling the page → AVATAR-ST-01 live round trip
- BRAND-EP-03 two drawings the two themes draw different art (Fishball's fish vs DSH's FishLogo, not one reused drawing) → BRAND-EP-02 both art rows + BRAND-ST-07 live theme
- BRAND-DT-01 idle fishball idle (fishball): state idle, text "Connected", light done, theme fishball, description = the status text, name stays "Fishball" → BRAND-DT-01 status and description (one trajectory; theme not crossed with every state)
- BRAND-DT-01 working fishball working (fishball): state working, text "Working", light ongoing, theme fishball, description = the status text, name stays "Fishball" → BRAND-DT-01 status and description (one trajectory; theme not crossed with every state)
- BRAND-DT-01 attention fishball attention (fishball): state attention, text "Waiting for you (2)", light warning, theme fishball, description = the status text, name stays "Fishball" → BRAND-DT-01 status and description (one trajectory; theme not crossed with every state)
- BRAND-DT-01 offline fishball offline (fishball): state offline, text "Offline", light error, theme fishball, description = the status text, name stays "Fishball" → BRAND-DT-01 status and description (one trajectory; theme not crossed with every state)
- BRAND-DT-01 idle deepseek idle (deepseek): state idle, text "Connected", light done, theme deepseek, description = the status text, name stays "Fishball" → BRAND-DT-01 status and description (one trajectory; theme not crossed with every state)
- BRAND-DT-01 working deepseek working (deepseek): state working, text "Working", light ongoing, theme deepseek, description = the status text, name stays "Fishball" → BRAND-DT-01 status and description (one trajectory; theme not crossed with every state)
- BRAND-DT-01 attention deepseek attention (deepseek): state attention, text "Waiting for you (2)", light warning, theme deepseek, description = the status text, name stays "Fishball" → BRAND-DT-01 status and description (one trajectory; theme not crossed with every state)
- BRAND-DT-01 offline deepseek offline (deepseek): state offline, text "Offline", light error, theme deepseek, description = the status text, name stays "Fishball" → BRAND-DT-01 status and description (one trajectory; theme not crossed with every state)
- BRAND-EP-07 open one open card → needs attention with badge 1 → BRAND-BVA-01 row 1
- BRAND-EP-07 answered one answered card → connected, no badge → BRAND-EP-07 only open requests count
- BRAND-EP-07 closed one closed card → connected, no badge → BRAND-EP-07 only open requests count
- BRAND-EP-07 voided one voided card → connected, no badge → BRAND-EP-07 only open requests count
- BRAND-ST-02 asks closed connected → asks error with CLOSED → offline (the status light turns error-like); a frame reconnects it → BRAND-ST-10 connection closed (same carrier)
- BRAND-DT-02 unknown while deepseek, a strip frame with brandStyle unknown reads fishball (the default) and draws the fish again → BRAND-DT-02 theme fallbacks (unknown and absent sampled)
- BRAND-DT-02 empty while deepseek, a strip frame with brandStyle empty reads fishball (the default) and draws the fish again → BRAND-DT-02 theme fallbacks (unknown and absent sampled)
- BRAND-DT-02 null while deepseek, a strip frame with brandStyle null reads fishball (the default) and draws the fish again → BRAND-DT-02 theme fallbacks (unknown and absent sampled)
- BRAND-DT-02 number while deepseek, a strip frame with brandStyle number reads fishball (the default) and draws the fish again → BRAND-DT-02 theme fallbacks (unknown and absent sampled)
- BRAND-DT-02 absent while deepseek, a strip frame with brandStyle absent reads fishball (the default) and draws the fish again → BRAND-DT-02 theme fallbacks (unknown and absent sampled)
- CONN-DT-01 none no reader mounted (the brand shell unmounted, nothing else) → no carrier, no EventSource at all → CONN-ST-01 mount one by one, unmount one by one + CONN-BVA-01 topics join and leave (first reader, all, and teardown; isolated non-first readers not booted separately)
- CONN-DT-01 brand alone only the brand mounted → exactly one EventSource, the carrier /api/fishball/page/events; none to /api/fishball/strip, /api/fishball/asks/events, /api/fishball-taskboard/events → CONN-ST-01 mount one by one, unmount one by one + CONN-BVA-01 topics join and leave (first reader, all, and teardown; isolated non-first readers not booted separately)
- CONN-DT-01 sidebar alone only the sidebar mounted → exactly one EventSource, the carrier /api/fishball/page/events; none to /api/fishball/strip, /api/fishball/asks/events, /api/fishball-taskboard/events → CONN-ST-01 mount one by one, unmount one by one + CONN-BVA-01 topics join and leave (first reader, all, and teardown; isolated non-first readers not booted separately)
- CONN-DT-01 dock alone only the dock mounted → exactly one EventSource, the carrier /api/fishball/page/events; none to /api/fishball/strip, /api/fishball/asks/events, /api/fishball-taskboard/events → CONN-ST-01 mount one by one, unmount one by one + CONN-BVA-01 topics join and leave (first reader, all, and teardown; isolated non-first readers not booted separately)
- CONN-DT-01 every reader brand, sidebar targets and ask dock all mounted → exactly one EventSource (the carrier), made once → CONN-ST-01 mount one by one, unmount one by one + CONN-BVA-01 topics join and leave (first reader, all, and teardown; isolated non-first readers not booted separately)
- CONN-BVA-01 row 0 topics every reader mounted plus 0 amenity topic subscriber(s) of fishballPageStream → still exactly one carrier, never reopened → CONN-BVA-01 topics join and leave (zero → many → zero)
- CONN-BVA-01 row 1 topics every reader mounted plus 1 amenity topic subscriber(s) of fishballPageStream → still exactly one carrier, never reopened → CONN-BVA-01 topics join and leave (zero → many → zero)
- CONN-BVA-01 row 5 topics every reader mounted plus 5 amenity topic subscriber(s) of fishballPageStream → still exactly one carrier, never reopened → CONN-BVA-01 topics join and leave (zero → many → zero)
- CONN-BVA-01 row 20 topics every reader mounted plus 20 amenity topic subscriber(s) of fishballPageStream → still exactly one carrier, never reopened → CONN-BVA-01 topics join and leave (zero → many → zero)
- CONN-EP-02 routing by topic two topics: a message for topic A reaches A's member only, with the frame unwrapped → CONN-EP-02 routing and fan-out
- CONN-EP-02 every member of a topic two members of one topic each get each frame → CONN-EP-02 routing and fan-out
- CONN-EP-03 not JSON a wire message that is not JSON gives the member nothing; its last good frame stays and the carrier stays open → CONN-EP-03 invalid frames do not replace the cache
- CONN-EP-03 null a wire message that is null gives the member nothing; its last good frame stays and the carrier stays open → CONN-EP-03 invalid frames do not replace the cache
- CONN-EP-03 an array a wire message that is an array gives the member nothing; its last good frame stays and the carrier stays open → CONN-EP-03 invalid frames do not replace the cache
- CONN-EP-03 no topic a wire message that is no topic gives the member nothing; its last good frame stays and the carrier stays open → CONN-EP-03 invalid frames do not replace the cache
- CONN-EP-03 a non-string topic a wire message that is a non-string topic gives the member nothing; its last good frame stays and the carrier stays open → CONN-EP-03 invalid frames do not replace the cache
- CONN-EP-03 another topic a wire message that is another topic gives the member nothing; its last good frame stays and the carrier stays open → CONN-EP-03 invalid frames do not replace the cache
- TGT-VIEW-EP-03 absent brandStyle absent → fishball → TGT-VIEW-EP-03 brand (valid, absent, malformed case and off)
- TGT-VIEW-EP-03 fishball brandStyle fishball → fishball → TGT-VIEW-EP-03 brand (valid, absent, malformed case and off)
- TGT-VIEW-EP-03 deepseek brandStyle deepseek → deepseek → TGT-VIEW-EP-03 brand (valid, absent, malformed case and off)
- TGT-VIEW-EP-03 unknown brandStyle unknown → fishball → TGT-VIEW-EP-03 brand (valid, absent, malformed case and off)
- TGT-VIEW-EP-03 another case brandStyle another case → fishball → TGT-VIEW-EP-03 brand (valid, absent, malformed case and off)
- TGT-VIEW-EP-03 off core off with a stored deepseek theme → brandStyle fishball (off reads the default) → TGT-VIEW-EP-03 brand (valid, absent, malformed case and off)
- TGT-VIEW-DT-01 core absent en (en) core absent → on false, notices [{kind: fishball-off}], targets [], empty null → TGT-VIEW-DT-01 off and absent + TGT-SB-EP-05 off
- TGT-VIEW-DT-01 core absent zh (zh) core absent → on false, notices [{kind: fishball-off}], targets [], empty null → TGT-VIEW-DT-01 off and absent + TGT-SB-EP-05 off
- TGT-VIEW-DT-01 fishball off with targets en (en) fishball off with targets → on false, notices [{kind: fishball-off}], targets [], empty null → TGT-VIEW-DT-01 off and absent + TGT-SB-EP-05 off
- TGT-VIEW-DT-01 fishball off with targets zh (zh) fishball off with targets → on false, notices [{kind: fishball-off}], targets [], empty null → TGT-VIEW-DT-01 off and absent + TGT-SB-EP-05 off
- TGT-VIEW-DT-01 undefined snapshot en (en) undefined snapshot → on false, notices [{kind: fishball-off}], targets [], empty null → TGT-VIEW-DT-01 off and absent + TGT-SB-EP-05 off
- TGT-VIEW-DT-01 undefined snapshot zh (zh) undefined snapshot → on false, notices [{kind: fishball-off}], targets [], empty null → TGT-VIEW-DT-01 off and absent + TGT-SB-EP-05 off
- TGT-VIEW-DT-02 ok set ok → notice kinds [], each with a non-empty text → TGT-VIEW-DT-02 incomplete and complete
- TGT-VIEW-DT-02 incomplete set incomplete → notice kinds ["plugin-set-incomplete"], each with a non-empty text → TGT-VIEW-DT-02 incomplete and complete
- TGT-VIEW-BVA-01 row 0 targets en (en) fishball on, zero targets → empty is a non-empty text starting "No DSH target yet"; targets [] → TGT-VIEW-BVA-01 empty and uncapped
- TGT-VIEW-BVA-01 row 0 targets zh (zh) fishball on, zero targets → empty is a non-empty text (not the en one); targets [] → TGT-VIEW-BVA-01 empty and uncapped
- TGT-VIEW-BVA-01 row 1 targets 1 target(s) → 1 views, empty null (no cap) → TGT-VIEW-EP-01 shape + TGT-VIEW-BVA-01 empty and uncapped (nonempty/no guidance checked at scale)
- TGT-VIEW-BVA-01 row 40 targets 40 target(s) → 40 views, empty null (no cap) → TGT-VIEW-BVA-01 empty and uncapped
- TGT-VIEW-EP-02 state "connected" TargetView.state "connected" → state connected; the badge is a non-empty word → TGT-VIEW-EP-02 state and badges (unknown state representative)
- TGT-VIEW-EP-02 state "connecting" TargetView.state "connecting" → state connecting; the badge is a non-empty word → TGT-VIEW-EP-02 state and badges (unknown state representative)
- TGT-VIEW-EP-02 state "failed" TargetView.state "failed" → state failed; the badge is a non-empty word → TGT-VIEW-EP-02 state and badges (unknown state representative)
- TGT-VIEW-EP-02 state "not-set" TargetView.state "not-set" → state not-set; the badge is a non-empty word → TGT-VIEW-EP-02 state and badges (unknown state representative)
- TGT-VIEW-EP-02 state "fbtest-unknown-state" TargetView.state "fbtest-unknown-state" → state failed; the badge is a non-empty word, the failed badge → TGT-VIEW-EP-02 state and badges (unknown state representative)
- TGT-VIEW-EP-02 state "" TargetView.state "" → state failed; the badge is a non-empty word, the failed badge → TGT-VIEW-EP-02 state and badges (unknown state representative)
- TGT-VIEW-EP-02 state null TargetView.state null → state failed; the badge is a non-empty word, the failed badge → TGT-VIEW-EP-02 state and badges (unknown state representative)
- TGT-VIEW-EP-02 state undefined TargetView.state undefined → state failed; the badge is a non-empty word, the failed badge → TGT-VIEW-EP-02 state and badges (unknown state representative)
- TGT-VIEW-EP-02 badges en (en) the four states have four different badges; en and zh differ → TGT-VIEW-EP-02 state and badges (unknown state representative)
- TGT-VIEW-EP-02 badges zh (zh) the four states have four different badges; en and zh differ → TGT-VIEW-EP-02 state and badges (unknown state representative)
- TGT-VIEW-DT-03 connected name null url set en (en) connected, name null, url set → name null, placeholder "Name unavailable"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 connected name null url empty en (en) connected, name null, url empty → name null, placeholder "Not set"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 connected name null url absent en (en) connected, name null, url absent → name null, placeholder "Not set"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 connecting name null url set en (en) connecting, name null, url set → name null, placeholder "Name unavailable"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 connecting name null url empty en (en) connecting, name null, url empty → name null, placeholder "Not set"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 connecting name null url absent en (en) connecting, name null, url absent → name null, placeholder "Not set"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 failed name null url set en (en) failed, name null, url set → name null, placeholder "Name unavailable"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 failed name null url empty en (en) failed, name null, url empty → name null, placeholder "Not set"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 failed name null url absent en (en) failed, name null, url absent → name null, placeholder "Not set"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 not-set name null url set en (en) not-set, name null, url set → name null, placeholder "Name unavailable"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 not-set name null url empty en (en) not-set, name null, url empty → name null, placeholder "Not set"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 not-set name null url absent en (en) not-set, name null, url absent → name null, placeholder "Not set"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 name plain en (en) name plain → name is the TargetView's name verbatim (10 chars) → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 name suffixed en (en) name suffixed → name is the TargetView's name verbatim (14 chars) → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 name unicode en (en) name unicode → name is the TargetView's name verbatim (7 chars) → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 name markup en (en) name markup → name is the TargetView's name verbatim (8 chars) → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 name long en (en) name long → name is the TargetView's name verbatim (204 chars) → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 connected name null url set zh (zh) connected, name null, url set → name null, placeholder "名字未知"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 connected name null url empty zh (zh) connected, name null, url empty → name null, placeholder "未设置"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 connected name null url absent zh (zh) connected, name null, url absent → name null, placeholder "未设置"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 connecting name null url set zh (zh) connecting, name null, url set → name null, placeholder "名字未知"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 connecting name null url empty zh (zh) connecting, name null, url empty → name null, placeholder "未设置"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 connecting name null url absent zh (zh) connecting, name null, url absent → name null, placeholder "未设置"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 failed name null url set zh (zh) failed, name null, url set → name null, placeholder "名字未知"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 failed name null url empty zh (zh) failed, name null, url empty → name null, placeholder "未设置"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 failed name null url absent zh (zh) failed, name null, url absent → name null, placeholder "未设置"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 not-set name null url set zh (zh) not-set, name null, url set → name null, placeholder "名字未知"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 not-set name null url empty zh (zh) not-set, name null, url empty → name null, placeholder "未设置"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 not-set name null url absent zh (zh) not-set, name null, url absent → name null, placeholder "未设置"; nothing URL-derived → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 name plain zh (zh) name plain → name is the TargetView's name verbatim (10 chars) → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 name suffixed zh (zh) name suffixed → name is the TargetView's name verbatim (14 chars) → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 name unicode zh (zh) name unicode → name is the TargetView's name verbatim (7 chars) → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 name markup zh (zh) name markup → name is the TargetView's name verbatim (8 chars) → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 name long zh (zh) name long → name is the TargetView's name verbatim (204 chars) → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-DT-03 name empty string name "" (not null): the frame does not invent a URL-derived name → TGT-VIEW-DT-03 name and address; TGT-SB-EP-04 plain text names (state/name/address interaction sampled, no locale × name cross)
- TGT-VIEW-EP-03 line order lines are why, contributed-tools, identity in that order (no url line) → TGT-VIEW-EP-03 details
- TGT-VIEW-EP-03 url field url is the TargetView's URL; no line carries the URL → TGT-VIEW-EP-03 details
- TGT-VIEW-EP-04 why connected en (en) why line kind connected (known) → translated: not the raw word, en ≠ zh → TGT-VIEW-EP-04 translated reasons
- TGT-VIEW-EP-04 why target-unset en (en) why line kind target-unset (known) → translated: not the raw word, en ≠ zh → TGT-VIEW-EP-04 translated reasons
- TGT-VIEW-EP-04 why needs-authorization en (en) why line kind needs-authorization (known) → translated: not the raw word, en ≠ zh → TGT-VIEW-EP-04 translated reasons
- TGT-VIEW-EP-04 why authorizing en (en) why line kind authorizing (known) → translated: not the raw word, en ≠ zh → TGT-VIEW-EP-04 translated reasons
- TGT-VIEW-EP-04 why needs-configuration en (en) why line kind needs-configuration (known) → translated: not the raw word, en ≠ zh → TGT-VIEW-EP-04 translated reasons
- TGT-VIEW-EP-04 why target-unreachable en (en) why line kind target-unreachable (known) → translated: not the raw word, en ≠ zh → TGT-VIEW-EP-04 translated reasons
- TGT-VIEW-EP-04 why token-refused en (en) why line kind token-refused (known) → translated: not the raw word, en ≠ zh → TGT-VIEW-EP-04 translated reasons
- TGT-VIEW-EP-04 why failed en (en) why line kind failed (known) → translated: not the raw word, en ≠ zh → TGT-VIEW-EP-04 translated reasons
- TGT-VIEW-EP-04 why connected zh (zh) why line kind connected (known) → translated: not the raw word, en ≠ zh → TGT-VIEW-EP-04 translated reasons
- TGT-VIEW-EP-04 why target-unset zh (zh) why line kind target-unset (known) → translated: not the raw word, en ≠ zh → TGT-VIEW-EP-04 translated reasons
- TGT-VIEW-EP-04 why needs-authorization zh (zh) why line kind needs-authorization (known) → translated: not the raw word, en ≠ zh → TGT-VIEW-EP-04 translated reasons
- TGT-VIEW-EP-04 why authorizing zh (zh) why line kind authorizing (known) → translated: not the raw word, en ≠ zh → TGT-VIEW-EP-04 translated reasons
- TGT-VIEW-EP-04 why needs-configuration zh (zh) why line kind needs-configuration (known) → translated: not the raw word, en ≠ zh → TGT-VIEW-EP-04 translated reasons
- TGT-VIEW-EP-04 why target-unreachable zh (zh) why line kind target-unreachable (known) → translated: not the raw word, en ≠ zh → TGT-VIEW-EP-04 translated reasons
- TGT-VIEW-EP-04 why token-refused zh (zh) why line kind token-refused (known) → translated: not the raw word, en ≠ zh → TGT-VIEW-EP-04 translated reasons
- TGT-VIEW-EP-04 why failed zh (zh) why line kind failed (known) → translated: not the raw word, en ≠ zh → TGT-VIEW-EP-04 translated reasons
- TGT-VIEW-EP-04 why unknown why line kind fbtest-unknown-line (unknown) → shown verbatim → TGT-VIEW-EP-04 unknown reason and code
- TGT-VIEW-EP-04 why code target-unreachable why line target-unreachable with code fbtest-code-17 → the code is appended → TGT-VIEW-EP-04 unknown reason and code
- TGT-VIEW-EP-04 why code fbtest-unknown-line why line fbtest-unknown-line with code fbtest-code-17 → the code is appended → TGT-VIEW-EP-04 unknown reason and code
- TGT-VIEW-BVA-02 tools null contributedTools null → no contributed-tools line → TGT-VIEW-BVA-02 tool counts
- TGT-VIEW-BVA-02 tools 0 contributedTools 0 → one contributed-tools line showing 0 → TGT-VIEW-BVA-02 tool counts
- TGT-VIEW-BVA-02 tools 1 contributedTools 1 → one contributed-tools line showing 1 → TGT-VIEW-BVA-02 tool counts
- TGT-VIEW-BVA-02 tools 7 contributedTools 7 → one contributed-tools line showing 7 → TGT-VIEW-BVA-02 tool counts
- TGT-VIEW-BVA-02 tools 1 vs 7 en en: 1 and 7 tools read differently beside the number (singular / plural) → TGT-VIEW-BVA-02 tool counts
- TGT-VIEW-EP-05 identity en (en) identity pending / live / unsupported / stale → one identity line each, four different texts → TGT-VIEW-EP-05 localized identities
- TGT-VIEW-EP-05 identity zh (zh) identity pending / live / unsupported / stale → one identity line each, four different texts → TGT-VIEW-EP-05 localized identities
- TGT-VIEW-DT-04 control connect not-set en (en) control connect in not-set → {action: connect, label "Connect"}; retry none → TGT-VIEW-DT-04 controls and retry
- TGT-VIEW-DT-04 control cancel connecting en (en) control cancel in connecting → {action: cancel, label "Cancel"}; retry none → TGT-VIEW-DT-04 controls and retry
- TGT-VIEW-DT-04 control null connected en (en) control null in connected → null; retry none → TGT-VIEW-DT-04 controls and retry
- TGT-VIEW-DT-04 control connect failed en (en) control connect in failed → {action: connect, label "Connect"}; retry a label → TGT-VIEW-DT-04 controls and retry
- TGT-VIEW-DT-04 control connect not-set zh (zh) control connect in not-set → {action: connect, label "连接"}; retry none → TGT-VIEW-DT-04 controls and retry
- TGT-VIEW-DT-04 control cancel connecting zh (zh) control cancel in connecting → {action: cancel, label "取消"}; retry none → TGT-VIEW-DT-04 controls and retry
- TGT-VIEW-DT-04 control null connected zh (zh) control null in connected → null; retry none → TGT-VIEW-DT-04 controls and retry
- TGT-VIEW-DT-04 control connect failed zh (zh) control connect in failed → {action: connect, label "连接"}; retry a label → TGT-VIEW-DT-04 controls and retry
- TGT-VIEW-DT-04 no retry connected state connected → no retry → TGT-VIEW-DT-04 controls and retry
- TGT-VIEW-DT-04 no retry connecting state connecting → no retry → TGT-VIEW-DT-04 controls and retry
- TGT-VIEW-DT-04 no retry not-set state not-set → no retry → TGT-VIEW-DT-04 controls and retry
- TGT-VIEW-EP-06 pairing paired en (en) pairing paired → exactly pairingView(target.pairing, en, tz) → TGT-VIEW-EP-06 pairing projection + PAIR-DT-01 state and copy (mixed warnings/token and locale at carrier seam)
- TGT-VIEW-EP-06 pairing paired zh (zh) pairing paired → exactly pairingView(target.pairing, zh, tz) → TGT-VIEW-EP-06 pairing projection + PAIR-DT-01 state and copy (mixed warnings/token and locale at carrier seam)
- TGT-VIEW-EP-06 pairing warn-match en (en) pairing warn-match → exactly pairingView(target.pairing, en, tz) → TGT-VIEW-EP-06 pairing projection + PAIR-DT-01 state and copy (mixed warnings/token and locale at carrier seam)
- TGT-VIEW-EP-06 pairing warn-match zh (zh) pairing warn-match → exactly pairingView(target.pairing, zh, tz) → TGT-VIEW-EP-06 pairing projection + PAIR-DT-01 state and copy (mixed warnings/token and locale at carrier seam)
- TGT-VIEW-EP-06 pairing warn-mismatch en (en) pairing warn-mismatch → exactly pairingView(target.pairing, en, tz) → TGT-VIEW-EP-06 pairing projection + PAIR-DT-01 state and copy (mixed warnings/token and locale at carrier seam)
- TGT-VIEW-EP-06 pairing warn-mismatch zh (zh) pairing warn-mismatch → exactly pairingView(target.pairing, zh, tz) → TGT-VIEW-EP-06 pairing projection + PAIR-DT-01 state and copy (mixed warnings/token and locale at carrier seam)
- TGT-VIEW-EP-06 pairing need-token en (en) pairing need-token → exactly pairingView(target.pairing, en, tz) → TGT-VIEW-EP-06 pairing projection + PAIR-DT-01 state and copy (mixed warnings/token and locale at carrier seam)
- TGT-VIEW-EP-06 pairing need-token zh (zh) pairing need-token → exactly pairingView(target.pairing, zh, tz) → TGT-VIEW-EP-06 pairing projection + PAIR-DT-01 state and copy (mixed warnings/token and locale at carrier seam)
- TGT-SB-BVA-01 row 1 rows 1 target(s) → 1 row buttons with aria-expanded=false, each showing its name and badge; no URL in a closed row → TGT-SB-BVA-01 uncapped collapsed rows + TGT-SB-ST-02 inline disclosure without side effects
- TGT-SB-BVA-01 row 3 rows 3 target(s) → 3 row buttons with aria-expanded=false, each showing its name and badge; no URL in a closed row → TGT-SB-BVA-01 uncapped collapsed rows + TGT-SB-ST-02 inline disclosure without side effects
- TGT-SB-BVA-01 row 40 rows 40 target(s) → 40 row buttons with aria-expanded=false, each showing its name and badge; no URL in a closed row → TGT-SB-BVA-01 uncapped collapsed rows + TGT-SB-ST-02 inline disclosure without side effects
- TGT-SB-EP-04 name markup a markup name is drawn as plain text, verbatim; no element from it → TGT-SB-EP-04 plain text names
- TGT-SB-EP-04 name unicode a unicode name is drawn as plain text, verbatim; no element from it → TGT-SB-EP-04 plain text names
- TGT-SB-EP-04 name long a long name is drawn as plain text, verbatim; no element from it → TGT-SB-EP-04 plain text names
- TGT-SB-ST-02 expand/collapse row A: aria-expanded false → press → true with why, Address and the URL in [data-fishball-target-url], tools and identity inline → press → false, the URL gone → TGT-SB-ST-02 inline disclosure without side effects
- TGT-SB-ST-02 inline, others stay an open row: no dialog role anywhere, no overlay entry; every other row still drawn → TGT-SB-ST-02 inline disclosure without side effects
- TGT-SB-ST-03 select sends nothing opening and closing rows sends no request and writes no setting (Q09) → TGT-SB-ST-02 inline disclosure without side effects
- TGT-SB-DT-01 connect en (en) connect in the details → POST /api/fishball/targets/connect {targetId}; never the withdrawn K3a routes → TGT-SB-DT-01 target actions + TGT-VIEW-DT-04 controls and retry
- TGT-SB-DT-01 cancel en (en) cancel in the details → POST /api/fishball/targets/cancel {targetId}; never the withdrawn K3a routes → TGT-SB-DT-01 target actions + TGT-VIEW-DT-04 controls and retry
- TGT-SB-DT-01 connect zh (zh) connect in the details → POST /api/fishball/targets/connect {targetId}; never the withdrawn K3a routes → TGT-SB-DT-01 target actions + TGT-VIEW-DT-04 controls and retry
- TGT-SB-DT-01 cancel zh (zh) cancel in the details → POST /api/fishball/targets/cancel {targetId}; never the withdrawn K3a routes → TGT-SB-DT-01 target actions + TGT-VIEW-DT-04 controls and retry
- TGT-SB-DT-01 retry failed a failed target's Retry → POST /api/fishball/targets/retry {targetId} → TGT-SB-DT-01 target actions + TGT-VIEW-DT-04 controls and retry
- TGT-SB-DT-02 connect 200 ok Connect answered 200 ok → no refused alert → TGT-SB-DT-02 success and refusal copy (all outcomes on one mounted target)
- TGT-SB-DT-02 connect 200 ok:false Connect answered 200 ok:false → one role=alert [data-fishball-target-refused] with a sentence and fbtest-refusal-200 → TGT-SB-DT-02 success and refusal copy (all outcomes on one mounted target)
- TGT-SB-DT-02 connect 400 Connect answered 400 → one role=alert [data-fishball-target-refused] with a sentence and invalid-arguments → TGT-SB-DT-02 success and refusal copy (all outcomes on one mounted target)
- TGT-SB-DT-02 connect 404 Connect answered 404 → one role=alert [data-fishball-target-refused] with a sentence and unknown-target → TGT-SB-DT-02 success and refusal copy (all outcomes on one mounted target)
- TGT-SB-DT-02 connect 409 Connect answered 409 → one role=alert [data-fishball-target-refused] with a sentence and fbtest-conflict → TGT-SB-DT-02 success and refusal copy (all outcomes on one mounted target)
- TGT-SB-DT-02 connect 503 Connect answered 503 → one role=alert [data-fishball-target-refused] with a sentence and TARGETS_UNAVAILABLE → TGT-SB-DT-02 success and refusal copy (all outcomes on one mounted target)
- TGT-SB-DT-02 connect 409 no code Connect answered 409 no code → one role=alert [data-fishball-target-refused] with a sentence → TGT-SB-DT-02 success and refusal copy (all outcomes on one mounted target)
- TGT-SB-DT-02 connect network Connect answered network → one role=alert [data-fishball-target-refused] with a sentence → TGT-SB-DT-02 success and refusal copy (all outcomes on one mounted target)
- TGT-SB-DT-02 statuses differ the 400, 404, 409, 503 and network sentences are each different → TGT-SB-DT-02 success and refusal copy (all outcomes on one mounted target)
- SES-VIEW-BVA-01 row 0 sessions 0 running session(s) → sessions has 0 entries {sessionId, title} in core's order → SES-VIEW-BVA-01 mixed session lists + SES-SB-ST-01 sessions end (mounted empty path)
- SES-VIEW-BVA-01 row 1 sessions 1 running session(s) → sessions has 1 entries {sessionId, title} in core's order → SES-VIEW-BVA-01 mixed session lists + SES-SB-ST-01 sessions end (mounted empty path)
- SES-VIEW-BVA-01 row 3 sessions 3 running session(s) → sessions has 3 entries {sessionId, title} in core's order → SES-VIEW-BVA-01 mixed session lists + SES-SB-ST-01 sessions end (mounted empty path)
- SES-VIEW-EP-01 unknown null runningSessions null → sessions [] → SES-VIEW-BVA-01 mixed session lists + SES-SB-ST-01 sessions end (mounted empty path)
- SES-VIEW-EP-01 unknown absent runningSessions absent → sessions [] → SES-VIEW-BVA-01 mixed session lists + SES-SB-ST-01 sessions end (mounted empty path)
- SES-VIEW-EP-01 unknown not an array runningSessions not an array → sessions [] → SES-VIEW-BVA-01 mixed session lists + SES-SB-ST-01 sessions end (mounted empty path)
- SES-VIEW-EP-02 state connecting a connecting target with a known list → sessions [] (never a stale claim) → SES-VIEW-BVA-01 mixed session lists + SES-SB-ST-01 sessions end (mounted empty path)
- SES-VIEW-EP-02 state failed a failed target with a known list → sessions [] (never a stale claim) → SES-VIEW-BVA-01 mixed session lists + SES-SB-ST-01 sessions end (mounted empty path)
- SES-VIEW-EP-02 state not-set a not-set target with a known list → sessions [] (never a stale claim) → SES-VIEW-BVA-01 mixed session lists + SES-SB-ST-01 sessions end (mounted empty path)
- SES-VIEW-EP-02 state fbtest-unknown-state a fbtest-unknown-state target with a known list → sessions [] (never a stale claim) → SES-VIEW-BVA-01 mixed session lists + SES-SB-ST-01 sessions end (mounted empty path)
- SES-SB-DT-01 no session no session → no sessions list → SES-VIEW-BVA-01 mixed session lists + SES-SB-ST-01 sessions end (mounted empty path)
- SES-SB-DT-01 unknown unknown → no sessions list → SES-VIEW-BVA-01 mixed session lists + SES-SB-ST-01 sessions end (mounted empty path)
- SES-SB-DT-01 not connected not connected → no sessions list → SES-VIEW-BVA-01 mixed session lists + SES-SB-ST-01 sessions end (mounted empty path)
- WAIT-VIEW-EP-02 an unknown word a session whose state is an unknown word reads 'running' → WAIT-VIEW-EP-02 fallback states in one list (absent/wrong case/non-string)
- WAIT-VIEW-EP-02 the empty string a session whose state is the empty string reads 'running' → WAIT-VIEW-EP-02 fallback states in one list (absent/wrong case/non-string)
- WAIT-VIEW-EP-02 absent a session whose state is absent reads 'running' → WAIT-VIEW-EP-02 fallback states in one list (absent/wrong case/non-string)
- WAIT-VIEW-EP-02 a number a session whose state is a number reads 'running' → WAIT-VIEW-EP-02 fallback states in one list (absent/wrong case/non-string)
- WAIT-VIEW-EP-02 null a session whose state is null reads 'running' → WAIT-VIEW-EP-02 fallback states in one list (absent/wrong case/non-string)
- WAIT-VIEW-EP-02 other case "Waiting" a session whose state is other case "Waiting" reads 'running' → WAIT-VIEW-EP-02 fallback states in one list (absent/wrong case/non-string)
- WAIT-SB-DT-01 mixed en (en) a waiting session is drawn with the warning dot and state "waiting", a running one with the ongoing dot and state "running" → WAIT-SB-DT-01 mixed en + WAIT-VIEW-EP-03 words zh
- WAIT-SB-DT-01 mixed zh (zh) a waiting session is drawn with the warning dot and state "waiting", a running one with the ongoing dot and state "running" → WAIT-SB-DT-01 mixed en + WAIT-VIEW-EP-03 words zh
- UIPF-NAV-EP-01 settings hooks the Settings launcher is button.fishball-settings-launcher with aria-haspopup="dialog" → UIPF-NAV-BVA-01 settingsOpen false → true
- UIPF-NAV-BVA-01 settingsOpen false the launcher owner prop settingsOpen false → aria-expanded "false" → UIPF-NAV-BVA-01 settingsOpen false → true (also closes again)
- UIPF-NAV-BVA-01 settingsOpen true the launcher owner prop settingsOpen true → aria-expanded "true" → UIPF-NAV-BVA-01 settingsOpen false → true (also closes again)
- UIPF-NAV-EP-01 no status no status: no status control and no Retry → UXP-START-DT-01 GET existing ID
- UIPF-NAV-DT-01 unavailable en (en) unavailable: one [data-fishball-nav-status=unavailable] reading "Fishball session unavailable" (text or accessible name) with a StateDot error, then Retry → UIPF-NAV-DT-01 unavailable representative locale (role, dot and Retry kept per state)
- UIPF-NAV-DT-01 failed en (en) failed: one [data-fishball-nav-status=failed] reading "Fishball shortcut protection unavailable" (text or accessible name) with a StateDot error, then Retry → UIPF-NAV-DT-01 failed representative locale (role, dot and Retry kept per state)
- UIPF-NAV-DT-01 pending zh (zh) pending: one [data-fishball-nav-status=pending] reading "正在准备 Fishball 快捷键保护" (text or accessible name) with a StateDot ongoing, then Retry → UIPF-NAV-DT-01 pending representative locale (role, dot and Retry kept per state)
- UXP-ANSWER-EP-01 hidden the requirement's example a user text ending in a blank line and a valid envelope is shown without them → UXP-ANSWER-EP-01 history and current envelopes
- UXP-ANSWER-EP-01 hidden several summary lines a user text ending in a blank line and a valid envelope is shown without them → UXP-ANSWER-EP-01 history and current envelopes
- UXP-ANSWER-EP-01 hidden BVA empty answers array a user text ending in a blank line and a valid envelope is shown without them → UXP-ANSWER-EP-01 history and current envelopes
- UXP-ANSWER-EP-01 hidden extra envelope members a user text ending in a blank line and a valid envelope is shown without them → UXP-ANSWER-EP-01 history and current envelopes
- UXP-ANSWER-EP-01 hidden merged {cards} envelope, two cards a user text ending in a blank line and a valid envelope is shown without them → UXP-ANSWER-EP-01 history and current envelopes
- UXP-ANSWER-EP-01 hidden merged {cards} envelope, one card a user text ending in a blank line and a valid envelope is shown without them → UXP-ANSWER-EP-01 history and current envelopes
- UXP-ANSWER-EP-01 hidden an earlier envelope-like line stays, only the trailing one goes a user text ending in a blank line and a valid envelope is shown without them → UXP-ANSWER-EP-01 history and current envelopes
- UXP-ANSWER-EP-01 unchanged a user's own words a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-EP-01 unchanged empty text a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-EP-01 unchanged the prefix in the middle of a sentence a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-EP-01 unchanged the envelope not at the end a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-EP-01 unchanged the envelope followed by another line a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-EP-01 unchanged not valid JSON a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-EP-01 unchanged a JSON array a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-EP-01 unchanged a JSON string a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-EP-01 unchanged cardId missing a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-EP-01 unchanged cardId not a string a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-EP-01 unchanged answers missing a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-EP-01 unchanged answers not an array a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-EP-01 unchanged BVA one newline before the prefix a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-EP-01 unchanged BVA no newline before the prefix a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-EP-01 unchanged the prefix with nothing after it a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-EP-01 unchanged merged: cards not an array a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-EP-01 unchanged merged: a card whose cardId is not a string a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-EP-01 unchanged merged: a card without answers a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-EP-01 unchanged merged: a card that is not an object a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-EP-01 unchanged merged envelope not at the end a user text without a valid trailing envelope is shown unchanged → UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-SDK-01 summary, whitespace facts on DSH's user-bubble evaluator (trimWhitespace + collapseWhitespace on) displays "summary\\n\\nFishball question card answer: {…}" as the summary → UXP-ANSWER-SDK-01 both envelope shapes
- UXP-ANSWER-SDK-01 summary, whitespace facts off DSH's user-bubble evaluator (trimWhitespace + collapseWhitespace off) displays "summary\\n\\nFishball question card answer: {…}" as the summary → UXP-ANSWER-SDK-01 both envelope shapes
- UXP-ANSWER-SDK-01 merged envelope DSH's user-bubble evaluator displays "summary\\n\\nFishball question card answer: {cards: […]}" as the summary (H, 2026-11-30) → UXP-ANSWER-SDK-01 both envelope shapes
- UXP-ANSWER-SDK-01 unchanged a user's own words with the page's rule, DSH displays a text without a valid trailing envelope exactly as DSH alone does → UXP-ANSWER-SDK-01 unchanged in the host + UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-SDK-01 unchanged the envelope not at the end with the page's rule, DSH displays a text without a valid trailing envelope exactly as DSH alone does → UXP-ANSWER-SDK-01 unchanged in the host + UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-SDK-01 unchanged not valid JSON with the page's rule, DSH displays a text without a valid trailing envelope exactly as DSH alone does → UXP-ANSWER-SDK-01 unchanged in the host + UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-SDK-01 unchanged cardId missing with the page's rule, DSH displays a text without a valid trailing envelope exactly as DSH alone does → UXP-ANSWER-SDK-01 unchanged in the host + UXP-ANSWER-EP-01 plain text and near misses
- UXP-ANSWER-SDK-01 unchanged answers not an array with the page's rule, DSH displays a text without a valid trailing envelope exactly as DSH alone does → UXP-ANSWER-SDK-01 unchanged in the host + UXP-ANSWER-EP-01 plain text and near misses
- UXP-START-DT-01 GET pending en (en) the first session lookup GET pending → starting → UXP-START-DT-01 pending GET + UXP-START-ST-01 starting → ready
- UXP-START-DT-01 GET pending zh (zh) the first session lookup GET pending → starting → UXP-START-DT-01 pending GET + UXP-START-ST-01 starting → ready
- UXP-START-DT-01 GET null, POST pending en (en) the first session lookup GET null, POST pending → starting → UXP-START-ST-01 starting → ready
- UXP-START-DT-01 GET null, POST pending zh (zh) the first session lookup GET null, POST pending → starting → UXP-START-ST-01 starting → ready
- UXP-START-DT-01 GET 503 en (en) the first session lookup GET 503 → unavailable → UXP-START-DT-01 GET refused (HTTP status representative)
- UXP-START-DT-01 GET 503 zh (zh) the first session lookup GET 503 → unavailable → UXP-START-DT-01 GET refused (HTTP status representative)
- UXP-START-DT-01 GET 500 text en (en) the first session lookup GET 500 text → unavailable → UXP-START-DT-01 GET refused (HTTP status representative)
- UXP-START-DT-01 GET 500 text zh (zh) the first session lookup GET 500 text → unavailable → UXP-START-DT-01 GET refused (HTTP status representative)
- UXP-START-DT-01 GET 200 not JSON en (en) the first session lookup GET 200 not JSON → unavailable → UXP-START-DT-01 GET invalid JSON
- UXP-START-DT-01 GET 200 not JSON zh (zh) the first session lookup GET 200 not JSON → unavailable → UXP-START-DT-01 GET invalid JSON
- UXP-START-DT-01 GET 200 sessionId a number en (en) the first session lookup GET 200 sessionId a number → unavailable → UXP-START-DT-01 GET wrong ID type
- UXP-START-DT-01 GET 200 sessionId a number zh (zh) the first session lookup GET 200 sessionId a number → unavailable → UXP-START-DT-01 GET wrong ID type
- UXP-START-DT-01 GET null, POST 503 en (en) the first session lookup GET null, POST 503 → unavailable → UXP-START-ST-01 starting → unavailable → retry
- UXP-START-DT-01 GET null, POST 503 zh (zh) the first session lookup GET null, POST 503 → unavailable → UXP-START-ST-01 starting → unavailable → retry
- UXP-START-DT-01 GET null, POST malformed en (en) the first session lookup GET null, POST malformed → unavailable → UXP-START-DT-01 POST without an ID
- UXP-START-DT-01 GET null, POST malformed zh (zh) the first session lookup GET null, POST malformed → unavailable → UXP-START-DT-01 POST without an ID
- UXP-START-DT-01 GET ok en (en) the first session lookup GET ok → none → UXP-START-DT-01 GET existing ID
- UXP-START-DT-01 GET ok zh (zh) the first session lookup GET ok → none → UXP-START-DT-01 GET existing ID
- UXP-START-DT-01 GET null, POST ok en (en) the first session lookup GET null, POST ok → none → UXP-START-ST-01 starting → ready
- UXP-START-DT-01 GET null, POST ok zh (zh) the first session lookup GET null, POST ok → none → UXP-START-ST-01 starting → ready
- HIDE-EP-01 a connector event batch a user/message with source {"kind":"fishball-event"} is claimed exclusively by exactly one chat Definition: {id: data.id, role: start, exclusive: true} → HIDE-EP-01 sole claim and no rendered row (real start state, not arbitrary build inputs)
- HIDE-EP-01 a connector event batch with its records a user/message with source {"kind":"fishball-event","events":[{"key":"k","eventId":"e-1","type":"permission","targetId":"t-a"}]} is claimed exclusively by exactly one chat Definition: {id: data.id, role: start, exclusive: true} → HIDE-EP-01 sole claim and no rendered row (real start state, not arbitrary build inputs)
- HIDE-EP-01 the pending-requests reminder a user/message with source {"kind":"fishball-notice","form":"plugin","pluginId":"fishball-core-pending-requests"} is claimed exclusively by exactly one chat Definition: {id: data.id, role: start, exclusive: true} → HIDE-EP-01 sole claim and no rendered row (real start state, not arbitrary build inputs)
- HIDE-EP-01 the pending-requests reminder, minimal source a user/message with source {"kind":"fishball-notice","pluginId":"fishball-core-pending-requests"} is claimed exclusively by exactly one chat Definition: {id: data.id, role: start, exclusive: true} → HIDE-EP-01 sole claim and no rendered row (real start state, not arbitrary build inputs)
- HIDE-EP-04 a connector event batch the claiming Definition builds no view node for a connector event batch: buildViewNode is always null → HIDE-EP-01 sole claim and no rendered row (real start state, not arbitrary build inputs)
- HIDE-EP-04 a connector event batch with its records the claiming Definition builds no view node for a connector event batch with its records: buildViewNode is always null → HIDE-EP-01 sole claim and no rendered row (real start state, not arbitrary build inputs)
- HIDE-EP-04 the pending-requests reminder the claiming Definition builds no view node for the pending-requests reminder: buildViewNode is always null → HIDE-EP-01 sole claim and no rendered row (real start state, not arbitrary build inputs)
- HIDE-EP-04 the pending-requests reminder, minimal source the claiming Definition builds no view node for the pending-requests reminder, minimal source: buildViewNode is always null → HIDE-EP-01 sole claim and no rendered row (real start state, not arbitrary build inputs)
- HIDE-DT-01 source user a user/message with source user is not claimed exclusively by any chat Definition of the page → HIDE-DT-01 other sources
- HIDE-DT-01 source schedule a user/message with source schedule is not claimed exclusively by any chat Definition of the page → HIDE-DT-01 other sources
- HIDE-DT-01 source time-context a user/message with source time-context is not claimed exclusively by any chat Definition of the page → HIDE-DT-01 other sources
- HIDE-DT-01 source runtime-context a user/message with source runtime-context is not claimed exclusively by any chat Definition of the page → HIDE-DT-01 other sources
- HIDE-DT-01 a fishball-notice of fishball-heartbeat a user/message with a fishball-notice of fishball-heartbeat is not claimed exclusively by any chat Definition of the page → HIDE-DT-01 other sources
- HIDE-DT-01 a fishball-notice of fishball-taskboard a user/message with a fishball-notice of fishball-taskboard is not claimed exclusively by any chat Definition of the page → HIDE-DT-01 other sources
- HIDE-DT-01 a fishball-notice of fishball-core a user/message with a fishball-notice of fishball-core is not claimed exclusively by any chat Definition of the page → HIDE-DT-01 other sources
- HIDE-DT-01 a fishball-notice with no pluginId a user/message with a fishball-notice with no pluginId is not claimed exclusively by any chat Definition of the page → HIDE-DT-01 other sources
- HIDE-DT-01 the reminder pluginId under another kind a user/message with the reminder pluginId under another kind is not claimed exclusively by any chat Definition of the page → HIDE-DT-01 other sources
- HIDE-DT-01 no source a user/message with no source is not claimed exclusively by any chat Definition of the page → HIDE-DT-01 other sources
- HIDE-DT-01 a null source a user/message with a null source is not claimed exclusively by any chat Definition of the page → HIDE-DT-01 other sources
- PAIR-DT-01 warn-match en (en) warn-match: title, lines, confirm, choices and failed as the requirement's table → PAIR-DT-01 state and copy (all states / two locales, immutable/closed shape)
- PAIR-DT-01 warn-mismatch en (en) warn-mismatch: title, lines, confirm, choices and failed as the requirement's table → PAIR-DT-01 state and copy (all states / two locales, immutable/closed shape)
- PAIR-DT-01 need-token en (en) need-token: title, lines, confirm, choices and failed as the requirement's table → PAIR-DT-01 state and copy (all states / two locales, immutable/closed shape)
- PAIR-DT-01 need-id en (en) need-id: title, lines, confirm, choices and failed as the requirement's table → PAIR-DT-01 state and copy (all states / two locales, immutable/closed shape)
- PAIR-DT-01 id-mismatch en (en) id-mismatch: title, lines, confirm, choices and failed as the requirement's table → PAIR-DT-01 state and copy (all states / two locales, immutable/closed shape)
- PAIR-DT-01 unpaired en (en) unpaired: title, lines, confirm, choices and failed as the requirement's table → PAIR-DT-01 state and copy (all states / two locales, immutable/closed shape)
- PAIR-DT-01 paired en (en) paired: title, lines, confirm, choices and failed as the requirement's table → PAIR-DT-01 state and copy (all states / two locales, immutable/closed shape)
- PAIR-DT-01 warn-match zh (zh) warn-match: title, lines, confirm, choices and failed as the requirement's table → PAIR-DT-01 state and copy (all states / two locales, immutable/closed shape)
- PAIR-DT-01 warn-mismatch zh (zh) warn-mismatch: title, lines, confirm, choices and failed as the requirement's table → PAIR-DT-01 state and copy (all states / two locales, immutable/closed shape)
- PAIR-DT-01 need-token zh (zh) need-token: title, lines, confirm, choices and failed as the requirement's table → PAIR-DT-01 state and copy (all states / two locales, immutable/closed shape)
- PAIR-DT-01 need-id zh (zh) need-id: title, lines, confirm, choices and failed as the requirement's table → PAIR-DT-01 state and copy (all states / two locales, immutable/closed shape)
- PAIR-DT-01 id-mismatch zh (zh) id-mismatch: title, lines, confirm, choices and failed as the requirement's table → PAIR-DT-01 state and copy (all states / two locales, immutable/closed shape)
- PAIR-DT-01 unpaired zh (zh) unpaired: title, lines, confirm, choices and failed as the requirement's table → PAIR-DT-01 state and copy (all states / two locales, immutable/closed shape)
- PAIR-DT-01 paired zh (zh) paired: title, lines, confirm, choices and failed as the requirement's table → PAIR-DT-01 state and copy (all states / two locales, immutable/closed shape)
- PAIR-EP-01 frozen the result is deeply frozen and has exactly state, title, lines, confirm, choices, failed (and key) → PAIR-DT-01 state and copy (all states / two locales, immutable/closed shape)
- PAIR-EP-02 lang "fr" lang "fr" → the en copy → PAIR-EP-02 fallback copy (one unsupported plus omitted)
- PAIR-EP-02 lang "zh-CN" lang "zh-CN" → the en copy → PAIR-EP-02 fallback copy (one unsupported plus omitted)
- PAIR-EP-02 lang "EN" lang "EN" → the en copy → PAIR-EP-02 fallback copy (one unsupported plus omitted)
- PAIR-EP-02 lang "" lang "" → the en copy → PAIR-EP-02 fallback copy (one unsupported plus omitted)
- PAIR-EP-02 lang undefined no lang → the en copy → PAIR-EP-02 fallback copy (one unsupported plus omitted)
- PAIR-BVA-01 lastSeenAt null en (en) lastSeenAt null → neverSeen → PAIR-BVA-01 never and epoch + PAIR-DT-01 state and copy (ordinary timestamps)
- PAIR-BVA-01 lastSeenAt 0 (epoch) en (en) lastSeenAt 0 (epoch) → Intl medium/short in the zone → PAIR-BVA-01 never and epoch + PAIR-DT-01 state and copy (ordinary timestamps)
- PAIR-BVA-01 lastSeenAt a time en (en) lastSeenAt a time → Intl medium/short in the zone → PAIR-BVA-01 never and epoch + PAIR-DT-01 state and copy (ordinary timestamps)
- PAIR-BVA-01 lastSeenAt null zh (zh) lastSeenAt null → neverSeen → PAIR-BVA-01 never and epoch + PAIR-DT-01 state and copy (ordinary timestamps)
- PAIR-BVA-01 lastSeenAt 0 (epoch) zh (zh) lastSeenAt 0 (epoch) → Intl medium/short in the zone → PAIR-BVA-01 never and epoch + PAIR-DT-01 state and copy (ordinary timestamps)
- PAIR-BVA-01 lastSeenAt a time zh (zh) lastSeenAt a time → Intl medium/short in the zone → PAIR-BVA-01 never and epoch + PAIR-DT-01 state and copy (ordinary timestamps)
- PAIR-EP-03 zones the time is written in the given IANA zone (Pacific/Auckland, America/Los_Angeles differ) → PAIR-EP-03 zones (two valid zones, invalid-zone fallback)
- PAIR-EP-03 zone "Mars/Olympus" an invalid or absent zone "Mars/Olympus" → the process default zone, no throw → PAIR-EP-03 zones (two valid zones, invalid-zone fallback)
- PAIR-EP-03 zone "" an invalid or absent zone "" → the process default zone, no throw → PAIR-EP-03 zones (two valid zones, invalid-zone fallback)
- PAIR-EP-03 zone "not a zone" an invalid or absent zone "not a zone" → the process default zone, no throw → PAIR-EP-03 zones (two valid zones, invalid-zone fallback)
- PAIR-EP-03 zone undefined an invalid or absent zone undefined → the process default zone, no throw → PAIR-EP-03 zones (two valid zones, invalid-zone fallback)
- PAIR-EP-04 nameless en (en) a nameless bound pair is shown as "ID: <id>" in the warning → PAIR-BVA-01 never and epoch + PAIR-DT-01 state and copy (ordinary timestamps)
- PAIR-EP-04 nameless zh (zh) a nameless bound pair is shown as "ID: <id>" in the warning → PAIR-BVA-01 never and epoch + PAIR-DT-01 state and copy (ordinary timestamps)
- PAIR-DT-02 name-taken named paired en (en) nameIssue name-taken (a name) in paired → one more line kind name-taken → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-taken named unpaired en (en) nameIssue name-taken (a name) in unpaired → one more line kind name-taken → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-taken named warn-match en (en) nameIssue name-taken (a name) in warn-match → one more line kind name-taken → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-taken named need-id en (en) nameIssue name-taken (a name) in need-id → one more line kind name-taken → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-taken nameless paired en (en) nameIssue name-taken (no name) in paired → one more line kind name-taken → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-taken nameless unpaired en (en) nameIssue name-taken (no name) in unpaired → one more line kind name-taken → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-taken nameless warn-match en (en) nameIssue name-taken (no name) in warn-match → one more line kind name-taken → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-taken nameless need-id en (en) nameIssue name-taken (no name) in need-id → one more line kind name-taken → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-invalid named paired en (en) nameIssue name-invalid (a name) in paired → one more line kind name-invalid → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-invalid named unpaired en (en) nameIssue name-invalid (a name) in unpaired → one more line kind name-invalid → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-invalid named warn-match en (en) nameIssue name-invalid (a name) in warn-match → one more line kind name-invalid → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-invalid named need-id en (en) nameIssue name-invalid (a name) in need-id → one more line kind name-invalid → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-invalid nameless paired en (en) nameIssue name-invalid (no name) in paired → one more line kind name-invalid → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-invalid nameless unpaired en (en) nameIssue name-invalid (no name) in unpaired → one more line kind name-invalid → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-invalid nameless warn-match en (en) nameIssue name-invalid (no name) in warn-match → one more line kind name-invalid → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-invalid nameless need-id en (en) nameIssue name-invalid (no name) in need-id → one more line kind name-invalid → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-taken named paired zh (zh) nameIssue name-taken (a name) in paired → one more line kind name-taken → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-taken named unpaired zh (zh) nameIssue name-taken (a name) in unpaired → one more line kind name-taken → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-taken named warn-match zh (zh) nameIssue name-taken (a name) in warn-match → one more line kind name-taken → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-taken named need-id zh (zh) nameIssue name-taken (a name) in need-id → one more line kind name-taken → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-taken nameless paired zh (zh) nameIssue name-taken (no name) in paired → one more line kind name-taken → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-taken nameless unpaired zh (zh) nameIssue name-taken (no name) in unpaired → one more line kind name-taken → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-taken nameless warn-match zh (zh) nameIssue name-taken (no name) in warn-match → one more line kind name-taken → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-taken nameless need-id zh (zh) nameIssue name-taken (no name) in need-id → one more line kind name-taken → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-invalid named paired zh (zh) nameIssue name-invalid (a name) in paired → one more line kind name-invalid → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-invalid named unpaired zh (zh) nameIssue name-invalid (a name) in unpaired → one more line kind name-invalid → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-invalid named warn-match zh (zh) nameIssue name-invalid (a name) in warn-match → one more line kind name-invalid → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-invalid named need-id zh (zh) nameIssue name-invalid (a name) in need-id → one more line kind name-invalid → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-invalid nameless paired zh (zh) nameIssue name-invalid (no name) in paired → one more line kind name-invalid → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-invalid nameless unpaired zh (zh) nameIssue name-invalid (no name) in unpaired → one more line kind name-invalid → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-invalid nameless warn-match zh (zh) nameIssue name-invalid (no name) in warn-match → one more line kind name-invalid → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- PAIR-DT-02 name-invalid nameless need-id zh (zh) nameIssue name-invalid (no name) in need-id → one more line kind name-invalid → PAIR-DT-02 name refusal beside state (four pairwise representatives)
- ASK-PILE-EP-02 the removed permission card an open the removed permission card beside an own question card: only the question row is drawn and counted; no Allow once, Reject, Permission word, reason box or DSH source line → ASK-PILE-EP-02 only own questions are actionable (foreign-only frame → same frame plus own card)
- ASK-PILE-EP-02 the removed permission card alone a frame with only an open the removed permission card: no pile at all and nothing to answer → ASK-PILE-EP-02 only own questions are actionable (foreign-only frame → same frame plus own card)
- ASK-PILE-EP-02 a card of another kind an open a card of another kind beside an own question card: only the question row is drawn and counted; no Allow once, Reject, Permission word, reason box or DSH source line → ASK-PILE-EP-02 only own questions are actionable (foreign-only frame → same frame plus own card)
- ASK-PILE-EP-02 a card of another kind alone a frame with only an open a card of another kind: no pile at all and nothing to answer → ASK-PILE-EP-02 only own questions are actionable (foreign-only frame → same frame plus own card)
- ASK-PILE-EP-02 a card with no kind an open a card with no kind beside an own question card: only the question row is drawn and counted; no Allow once, Reject, Permission word, reason box or DSH source line → ASK-PILE-EP-02 only own questions are actionable (foreign-only frame → same frame plus own card)
- ASK-PILE-EP-02 a card with no kind alone a frame with only an open a card with no kind: no pile at all and nothing to answer → ASK-PILE-EP-02 only own questions are actionable (foreign-only frame → same frame plus own card)
- ASK-PILE-BVA-02 row 1, 3 and 100 folded the folded heading carries the total row count, capped 99+ → ASK-PILE-ST-02 fold and unfold (ordinary and over-cap count) + ASK-PILE-BVA-01 open boundaries
- HEALTH-EP-01 asks not JSON asks stale → a frame that is not JSON keeps the notice and the disabled controls → HEALTH-EP-01 invalid ask frames (each bad payload on same locked state)
- HEALTH-EP-01 asks null asks stale → a frame that is null keeps the notice and the disabled controls → HEALTH-EP-01 invalid ask frames (each bad payload on same locked state)
- HEALTH-EP-01 asks no cards array asks stale → a frame that is no cards array keeps the notice and the disabled controls → HEALTH-EP-01 invalid ask frames (each bad payload on same locked state)
- HEALTH-EP-01 asks an array asks stale → a frame that is an array keeps the notice and the disabled controls → HEALTH-EP-01 invalid ask frames (each bad payload on same locked state)
- HEALTH-ST-06 Reconnect reopens the asks stream asks closed → one Reconnect press closes the old EventSource and opens one new asks stream, stale until its frame → HEALTH-ST-05 asks closed → Reconnect → stale → live (includes old carrier closed)

### Root bundle

Baseline references use top-level TAP case numbers in /tmp/dsh-slim-baseline/dsh-fishball-bundle.tap (read-only).

- #1 chunksOf: a client alone has no chunks, and client.js is never its own chunk → No-chunk boundary exercised by unchanged-client no-op; filename matcher survives separately.
- #2 chunksOf: several chunks come back sorted whatever order they were created in → Sorted output and name boundaries asserted by surviving chunksOf case.
- #4 digestOf: undefined without chunks; a hex string with one chunk → Undefined asserted in no-chunk no-op; hex asserted in no-newline stamp case.
- #5 digestOf: independent of file creation order → Dropped duplicate ordering probe; chunksOf sorts and digest name/byte framing is tested independently.
- #7 digestOf: an equal-size content change changes the digest → Same-length bytes change exercised in stamp lifecycle and rc.3 served revision.
- #9 digestOf: adding a chunk changes the digest → Chunk-set mutation represented by lifecycle removing final chunk and digest rename changing name.
- #11 stamped: appends one stamp as the last line and keeps the text before it → Exact no-newline stamp result checks last-line position and preservation.
- #13 stamped: re-stamping is idempotent and a new digest replaces the old stamp → Lifecycle confirms one replacement stamp and fixed-point no-op; direct helper replay dropped.
- #14 stamped: digest undefined removes a stamp and otherwise leaves the text unchanged → Lifecycle verifies removal returns original bytes; unchanged-client no-op verifies no-stamp input.
- #15 clientFiles: finds served clients by dsh.client plus exports ./client (string or {default}), sorted → Replaced with clientFiles sorted positive and negative discovery scenario.
- #16 clientFiles: ignores a manifest without dsh.client → Included in sorted positive and negative discovery scenario.
- #17 clientFiles: ignores a manifest without a dsh field → Representative of the same no-dsh.client exclusion; absent dsh object variant dropped.
- #18 clientFiles: ignores a manifest without exports ./client → Included in sorted positive and negative discovery scenario.
- #19 clientFiles: ignores a manifest whose ./client export points at a missing file → Included in sorted positive and negative discovery scenario.
- #23 editing client.js above its stamp does not make it stale → Standalone stale API variant dropped; digest exclusion test edits the entry itself while preserving its digest.
- #24 staleMessage names each file relative to the root and the fix command → Runner rejection checks selected relative client path and fix command; many-path formatter-only check dropped.
- #26 runner refuses a package whose own stamp is stale, before running any test file → Merged into runner stale-to-fresh scenario, including diagnostic and no marker before repair.
- #27 runner tests a package once its stamp is fresh, even when a sibling package is stale → Merged into runner stale-to-fresh scenario, including execution after repair despite stale sibling.
- #30 DSH 0.2.2-rc.5: changing only a side chunk changes its served rev → Not removed: rc.5 remains in default matrix; explicitly selected rc.3 lab run excludes it.
- #31 RELEASE.order lists the 13 packages in publish order and RELEASE is frozen → Exact package order asserted in offline verify and npm argv; freezing is implementation shape, not consumer contract.
- #32 EXIT codes → Numeric exit codes are independently expected in CLI contracts, not imported from implementation.
- #34 distTagFor("0.0.0") is latest → Stable partition represented by 1.2.0; all-zero variant dropped.
- #35 distTagFor("10.20.30") is latest → Stable partition represented by 1.2.0; multi-digit variant dropped.
- #36 distTagFor("1.2.0-alpha.1") is alpha → Alpha with suffix asserted by exact argv publish; bare alpha verifies boundary independently.
- #38 distTagFor("1.2.0-alpha.0.x") is alpha → Redundant alpha with multiple suffix identifiers.
- #39 distTagFor("1.2.0-beta.1") is next → Other prerelease represented by rc.2 and exact-alpha negative boundaries.
- #41 distTagFor("1.2.0-next.0") is next → Other prerelease represented by rc.2 and exact-alpha negative boundaries.
- #42 distTagFor("1.2.0-0") is next → Numeric-only prerelease variant dropped; other prerelease representative rc.2.
- #48 distTagFor("") throws → Malformed-version representative rows remain (prefix, short, empty prerelease, build metadata).
- #49 distTagFor("1.0.0+x") throws → Build metadata rejection represented by prerelease +build case.
- #51 distTagFor("1.0.0.0") throws → Bad segment count represented by two-segment rejection.
- #52 distTagFor(" 1.0.0") throws → Whitespace variant dropped; malformed prefixed v1.0.0 remains.
- #53 distTagFor("latest") throws → Non-version keyword variant dropped; malformed input case representatives remain.
- #54 repositoryOf: git+https url → git+https object usage checked via valid verify manifests.
- #55 repositoryOf: https url without .git → Bare suffix-less HTTPS variant dropped; normalization covered by alternate URL and string cases.
- #56 repositoryOf: git:// url → git:// variant dropped; retained SSH+userinfo and HTTPS coverage.
- #57 repositoryOf: ssh://git@ url → ssh:// variant represented by git+ssh://git@.
- #62 repositoryOf: repository without url → Undefined result represented by missing repository field.
- #64 verify: the tag follows the version → Latest/next tag mapping retained at distTagFor, alpha also verified at verify and publish; no repeated archive builds per tag.
- #65 verify: a non-semver version throws → Malformed-version rejection at distTagFor remains; duplicate verify wrapper dropped.
- #66 verify: rejects a missing tarball → Exact missing tarball diagnostic in aggregate verify fixture.
- #67 verify: rejects an unexpected extra .tgz → Exact extra tarball diagnostic in aggregate verify fixture.
- #68 verify: rejects a manifest name differing from its file → Exact file/manifest name diagnostic in aggregate verify fixture.
- #69 verify: rejects a manifest version differing from --version → Exact manifest-version mismatch diagnostic in aggregate verify fixture.
- #70 verify: rejects private: true → Exact private-package diagnostic in aggregate verify fixture; invalid publish also must not invoke npm.
- #71 verify: rejects a lower-case owner in repository → Exact case-sensitive repository mismatch diagnostic in aggregate verify fixture.
- #72 verify: rejects a missing repository → Exact missing repository diagnostic in aggregate verify fixture.
- #73 verify: rejects a different repository → Wrong-repository reason represented by case-sensitive mismatch; wholly different URL variant dropped.
- #74 verify: reports every problem together, naming each package → Expanded aggregate verify case requires all seven distinct diagnostics, not just names.
- #75 CLI: no arguments prints usage on stderr and exits 64 → CLI usage represented by unknown command and missing/valueless flags.
- #78 CLI: verify without --version prints usage on stderr and exits 64 → Missing required flag represented by missing --dir; no dedicated --version omission.
- #79 CLI: publish without --dir prints usage on stderr and exits 64 → No duplicate --dir omission across verify and publish.
- #83 publish 1.2.0-alpha.1: all 13 in order with --tag alpha and the exact npm arguments → Combined with replay; exact all-package argv still compared to an independent expectation (also excludes tokens).
- #84 publish 1.2.0: all 13 in order with --tag latest and the exact npm arguments → Stable tag preserved at public distTagFor; no repeated publish sequence for identical argv shape.
- #85 publish 1.2.0-rc.2: all 13 in order with --tag next and the exact npm arguments → RC tag preserved at public distTagFor; no repeated publish sequence for identical argv shape.
- #86 state: published → a second run skips every package without calling npm → Combined with exact publish commands as successful replay with zero extra npm calls.
- #87 publish: packages already live with the same bytes are skipped and the rest published → Mixed skip/publish retained in shasum-only fallback and pending recovery; exact-integrity skip retained in replay.
- #105 a clean repo and a repo changed only in ignored files select nothing → Clean state checked at start of staged/unstaged case, ignored-only contribution is excluded in mixed selection; no duplicate CLI call for explicit base on same tree.

#### Surviving distinct contracts

- Stamps: discover and sort intended chunks and served exports, ignore excluded files/folders, hash names and associated bytes, preserve unchunked clients, handle missing trailing newline, rewrite and remove stamps, reject stale selected packages before execution, allow fresh packages despite stale siblings, stamp the script's own workspace from another cwd, and demonstrate the real registry revision/old-URL behavior on the lab rc.3 SDK.
- Publish: offline exact tarball set, diagnostics, digests and dependency/order projection; CLI exits and errors; no npm for invalid input; ordered exact token-free invocation; idempotent replay; SHA/integrity decision table; non-404 and npm failure; within/after-timeout visibility and changed bytes; pending dependents, unrelated progress, recovery, and pending with no dependents. Fake npm and loopback registry only.
- Runner: merge base vs explicit ref, dirty states, nested ownership, renames, release-only exclusion, shared impact, malformed options, selection/failure propagation and isolated HOME; all eight independence cases untouched.

#### Before/after

| Suite | Baseline executable | Isolated after executable |
| --- | ---: | ---: |
| client-stamps | 30 (rc.3 and rc.5) | 13 (rc.3 only) |
| publish-release | 68 | 32 |
| test-changed | 9 | 8 |
| test-independence | 8 | 8 |
| Total | 115 | 61 |

54 fewer executed cases (47.0% reduction; 53.0% retained); 53 testcase registrations removed with the default two-SDK matrix retained (115 → 62 on a two-SDK host). Like-for-like rc.3 counts are 114 → 61 (46.5% fewer). Test files unchanged in number (4), 1283 → 1149 lines (134 fewer).

Baseline 115 passed, 0 failed/skipped (Node TAP 41.853s; baseline launcher 42.16s). After 61 passed, 0 failed/skipped (Node TAP 37.952s; npm shell wall 46.058s under concurrent work, not directly comparable to baseline launcher). No runtime improvement claimed.

Command: `npm test -- dsh-fishball-bundle -- --test-reporter=tap`; Node v24.22.2, isolated HOME/TMP/XDG, FBTEST_DSH_VERSION and DSH_TEST_CURRENT set to 0.2.2-rc.3, versions path symlinked to the lab shared SDK, FBTEST_CHROME and DSH_TEST_CHROME set to a nonexistent path. No release integration or real DSH runtime. TAP: /tmp/dsh-slim-bundle.hFLgj0/after.tap. Shell timing: /tmp/dsh-slim-bundle.hFLgj0/after.wall. Scoped git diff --check passed; no staging or commit.

### fishball-test-helpers

fishball-test-helpers — chore/slim removal map

Before: 11 files, 154 top-level cases; TAP 155 total including the nested tempRoot cleanup subtest (153 passed, 2 browser skips). After: 11 files, 84 top-level cases; TAP 85 total (83 passed, 2 browser skips, 0 failed). Executed/pass count: 54.2% retained (83/153). Node 24.22.2; lab SDK 0.2.2-rc.3. Historical baseline /tmp/dsh-slim-baseline/fishball-test-helpers.tap; isolated log /tmp/dsh-slim-helpers.ETPKzc/fishball-test-helpers.log. Wall clock durations are not compared; concurrent worktree activity may affect them.

Consolidation preserved distinct decision rows while removing separately registered callbacks. DOM selectors share a fixture; scripted page fetch rows share a page; the independence probe uses one scratch package with a synthetic nested boundary, not writes into a consumer workspace. Locale trims the mirror en→zh rerender (zh→en, fallback and missing-key contract retained). WCAG symmetry is sampled once at a text boundary, not reasserted for every pair. Settings failed-save tests retain one revision refusal and one transport rejection; success is asserted in the open/edit/save use case. Existing browser tests remain registered and skipped on this run. Unchanged files: dsh-host, fake-llm, settings, temp-path.

Exact original names no longer registered (including retitled survivors), to surviving case IDs:
HLP-WORLD-UC-01 the current DSH boots on a test home with no Fishball package and answers waitReady  →  HLP-WORLD-UC-02 (shared boot-to-shutdown contract)
HLP-WORLD-UC-02 one session turn reaches the scripted model; a queued script answers first, then plain text  →  HLP-WORLD-UC-02
HLP-WORLD-EP-01 DSH's settings show the scripted model as the default; credentials go through DSH's service  →  HLP-WORLD-UC-02 (shared boot-to-shutdown contract)
HLP-WORLD-EP-03 a given package folder is installed as a selected bundle, and its row runs  →  HLP-WORLD-EP-03
HLP-WORLD-EP-04 an extension module adds ops that see DSH's context, the scripted model and the base helpers  →  HLP-WORLD-EP-03 (bundle/extension composition)
HLP-WORLD-ST-01 shutdown ends the DSH process cleanly  →  HLP-WORLD-UC-02 (shared boot-to-shutdown contract)
HLP-FC-DT-01 row 1 FakePairs.pair: fresh entry, no name  →  HLP-FC-DT-01
HLP-FC-DT-01 row 2 FakePairs.pair: fresh entry, valid name  →  HLP-FC-DT-01
HLP-FC-DT-01 row 3 FakePairs.pair: fresh entry, invalid name: paired without it  →  HLP-FC-DT-01
HLP-FC-DT-01 row 4 FakePairs.pair: fresh entry, name held by another (case-insensitive)  →  HLP-FC-DT-01
HLP-FC-DT-01 row 5 FakePairs.pair: entry bound to the same id  →  HLP-FC-DT-01
HLP-FC-DT-01 row 6 FakePairs.pair: entry bound to another id  →  HLP-FC-DT-01
HLP-FC-DT-01 row 7 FakePairs.pair: id held by another entry  →  HLP-FC-DT-01
HLP-FC-DT-01 row 8 FakePairs.pair: a bound entry wins over a held id (precedence)  →  HLP-FC-DT-01
HLP-PKG-EP-01 the catalogue knows every plugin package, fishball-ui nested in fishball-core, and itself  →  HLP-PKG-EP-01
HLP-BND-DT-01 row 1 node: module → allowed  →  HLP-BND-DT-01
HLP-BND-DT-01 row 2 the helpers package → allowed  →  HLP-BND-DT-01
HLP-BND-DT-01 row 3 a dependency, by name → allowed  →  HLP-BND-DT-01
HLP-BND-DT-01 row 4 a peer, by name → allowed  →  HLP-BND-DT-01
HLP-BND-DT-01 row 5 its own code → allowed  →  HLP-BND-DT-01
HLP-BND-DT-01 row 6 another package's internals → refused  →  HLP-BND-DT-01
HLP-BND-DT-01 row 7 a package it does not depend on → refused  →  HLP-BND-DT-01
HLP-BND-DT-01 row 8 a path built into packages/ → refused  →  HLP-BND-DT-01
HLP-BND-DT-01 row 9 a literal naming another package's folder → refused  →  HLP-BND-DT-01
HLP-BND-DT-01 row 10 its own folder named → allowed  →  HLP-BND-DT-01
HLP-BND-DT-01 row 11 a comment → allowed  →  HLP-BND-DT-01
HLP-BND-DT-01 row 12 a nested package's files → refused  →  HLP-BND-DT-01
HLP-BND-DT-01 row 13 an import-shaped regex literal → allowed  →  HLP-BND-DT-01
HLP-BND-DT-01 row 14 an import-shaped string → allowed  →  HLP-BND-DT-01
HLP-BND-DT-01 row 15 a re-export from another package's internals → refused  →  HLP-BND-DT-01
HLP-DOM-EP-01 selector "button" → matches  →  HLP-DOM-EP-01
HLP-DOM-EP-01 selector "div" → no match  →  HLP-DOM-EP-01
HLP-DOM-EP-01 selector "\#go" → matches  →  HLP-DOM-EP-01
HLP-DOM-EP-01 selector ".primary" → matches  →  HLP-DOM-EP-01
HLP-DOM-EP-01 selector ".missing" → no match  →  HLP-DOM-EP-01
HLP-DOM-EP-01 selector "[aria-label]" → matches  →  HLP-DOM-EP-01
HLP-DOM-EP-01 selector "[aria-label=\\"New\\"]" → matches  →  HLP-DOM-EP-01
HLP-DOM-EP-01 selector "[aria-label=\\"Old\\"]" → no match  →  HLP-DOM-EP-01
HLP-DOM-EP-01 selector "button.primary[aria-label=\\"New\\"]" → matches  →  HLP-DOM-EP-01
HLP-DOM-EP-01 selector "div, .primary" → matches  →  HLP-DOM-EP-01
HLP-DOM-EP-01 selector "section button" → no match  →  HLP-DOM-EP-01
HLP-DOM-DT-01 row 1 MutationObserver attributes, own change → 1 record(s)  →  HLP-DOM-DT-01
HLP-DOM-DT-01 row 2 MutationObserver filter alone implies attributes → 1 record(s)  →  HLP-DOM-DT-01
HLP-DOM-DT-01 row 3 MutationObserver filtered out → 0 record(s)  →  HLP-DOM-DT-01
HLP-DOM-DT-01 row 4 MutationObserver no attributes asked → 0 record(s)  →  HLP-DOM-DT-01
HLP-DOM-DT-01 row 5 MutationObserver child change without subtree → 0 record(s)  →  HLP-DOM-DT-01
HLP-DOM-DT-01 row 6 MutationObserver child change with subtree → 1 record(s)  →  HLP-DOM-DT-01
HLP-GRAPH-EP-01 row 1 require(platform module) → the module  →  HLP-GRAPH-EP-01
HLP-GRAPH-EP-01 row 2 require(graph entry by id) → the module  →  HLP-GRAPH-EP-01
HLP-GRAPH-EP-01 row 3 require(graph entry by <id>/client) → the module  →  HLP-GRAPH-EP-01
HLP-GRAPH-EP-01 row 4 require(missing module) → a table miss  →  HLP-GRAPH-EP-01
HLP-GRAPH-EP-02 row 1 require.async('./client.part.js') loads the chunk from the client's own folder, once, on first use  →  HLP-GRAPH-EP-02
HLP-GRAPH-EP-02 row 2 require.async('./client.part.js') loads the chunk from a <id>/<file> replacement, once, on first use  →  HLP-GRAPH-EP-02
HLP-SHIM-DT-01 row 1 effect deps: no deps: every render → re-runs on re-render  →  HLP-SHIM-DT-01
HLP-SHIM-DT-01 row 2 effect deps: empty deps: mount only → stays on re-render  →  HLP-SHIM-DT-01
HLP-SHIM-DT-01 row 3 effect deps: unchanged value → stays on re-render  →  HLP-SHIM-DT-01
HLP-SHIM-DT-01 row 4 effect deps: changed value → re-runs on re-render  →  HLP-SHIM-DT-01
HLP-PAGE-DT-01 row 1 [DSH 0.2.2-rc.3] mutate applied → value changed, failed line absent  →  HLP-PAGE-UC-01 (successful save; no failure indicator)
HLP-PAGE-EP-01 row 1 [DSH 0.2.2-rc.3] locale en: interpolated, en fallback for a missing word, the key for a missing key; setLang re-renders  →  HLP-PAGE-EP-01
HLP-PAGE-EP-01 row 2 [DSH 0.2.2-rc.3] locale zh: interpolated, en fallback for a missing word, the key for a missing key; setLang re-renders  →  HLP-PAGE-EP-01
HLP-PAGE-DT-02 row 1 [DSH 0.2.2-rc.3] page fetch: a route, any method  →  HLP-PAGE-DT-02 row 5 within consolidated case (query-bearing variant exercises the same route)
HLP-PAGE-DT-02 row 2 [DSH 0.2.2-rc.3] page fetch: a method-bound route, its method  →  HLP-PAGE-DT-02
HLP-PAGE-DT-02 row 3 [DSH 0.2.2-rc.3] page fetch: a method-bound route, another method → fetchOther  →  HLP-PAGE-DT-02
HLP-PAGE-DT-02 row 4 [DSH 0.2.2-rc.3] page fetch: same path, another origin → fetchOther  →  HLP-PAGE-DT-02
HLP-PAGE-DT-02 row 5 [DSH 0.2.2-rc.3] page fetch: a query does not change the route  →  HLP-PAGE-DT-02
HLP-PAGE-DT-02 row 6 [DSH 0.2.2-rc.3] page fetch: a route answering 'reject' → a network failure  →  HLP-PAGE-DT-02
HLP-PAGE-EP-03 row 1 [DSH 0.2.2-rc.3] the chunk the apply asks for loads from the client's folder before loadPage resolves  →  HLP-PAGE-EP-03
HLP-PAGE-EP-03 row 2 [DSH 0.2.2-rc.3] the chunk the apply asks for loads a chunkFiles replacement before loadPage resolves  →  HLP-PAGE-EP-03
HLP-PAGE-DT-03 row 1 [DSH 0.2.2-rc.3] provided services: pluginNavigation on, layout on; extra services join  →  HLP-PAGE-DT-03
HLP-PAGE-DT-03 row 2 [DSH 0.2.2-rc.3] provided services: pluginNavigation off, layout on; extra services join  →  HLP-PAGE-DT-03
HLP-PAGE-DT-03 row 3 [DSH 0.2.2-rc.3] provided services: pluginNavigation on, layout off; extra services join  →  HLP-PAGE-DT-03
HLP-PRIM-BVA-01 row 1 [DSH 0.2.2-rc.3] DSH's settingsTextField parses "" → clear  →  HLP-PRIM-BVA-01
HLP-PRIM-BVA-01 row 2 [DSH 0.2.2-rc.3] DSH's settingsTextField parses "   " → clear  →  HLP-PRIM-BVA-01
HLP-PRIM-BVA-01 row 3 [DSH 0.2.2-rc.3] DSH's settingsTextField parses " x" → set  →  HLP-PRIM-BVA-01
HLP-PRIM-BVA-01 row 4 [DSH 0.2.2-rc.3] DSH's settingsTextField parses "a b" → set  →  HLP-PRIM-BVA-01
HLP-WCAG-BVA-01 row 1 \#ffffff on \#ffffff: same colour: the minimum 1 → 1.00:1, text fails 4.5, shape fails 3  →  HLP-WCAG-BVA-01
HLP-WCAG-BVA-01 row 2 \#000000 on \#ffffff: black on white: the maximum 21 → 21.00:1, text meets 4.5, shape meets 3  →  HLP-WCAG-BVA-01
HLP-WCAG-BVA-01 row 3 \#767676 on \#ffffff: just above 4.5 → 4.54:1, text meets 4.5, shape meets 3  →  HLP-WCAG-BVA-01
HLP-WCAG-BVA-01 row 4 \#777777 on \#ffffff: just below 4.5 → 4.48:1, text fails 4.5, shape meets 3  →  HLP-WCAG-BVA-01
HLP-WCAG-BVA-01 row 5 \#949494 on \#ffffff: just above 3 → 3.03:1, text fails 4.5, shape meets 3  →  HLP-WCAG-BVA-01
HLP-WCAG-BVA-01 row 6 \#959595 on \#ffffff: just below 3 (shown 3.00) → 3.00:1, text fails 4.5, shape fails 3  →  HLP-WCAG-BVA-01
HLP-WCAG-EP-01 parseColour("rgb(255, 0, 0)")  →  HLP-WCAG-EP-01
HLP-WCAG-EP-01 parseColour("rgba(0, 0, 255, 0.5)")  →  HLP-WCAG-EP-01
HLP-WCAG-EP-01 parseColour("rgb(0 255 0 / 25%)")  →  HLP-WCAG-EP-01
HLP-WCAG-EP-01 parseColour("color(srgb 1 0.5 0 / 0.4)")  →  HLP-WCAG-EP-01
HLP-WCAG-EP-01 parseColour("\#f00")  →  HLP-WCAG-EP-01
HLP-WCAG-EP-01 parseColour("\#00ff0080")  →  HLP-WCAG-EP-01

### dsh-connector-test-helpers

dsh-connector-test-helpers — chore/slim removal map

Before: 2 files, 19 passed (11 helper + 8 independence), 0 skipped. After: 2 files, 9 passed (8 helper + 1 independence), 0 skipped or failed. 47.4% retained (9/19). Node 24.22.2; lab SDK 0.2.2-rc.3. Historical baseline /tmp/dsh-slim-baseline/dsh-connector-test-helpers.tap; isolated log /tmp/dsh-slim-helpers.ETPKzc/dsh-connector-test-helpers.log. Existing historical inventory reporter was not edited: DSH_TEST_NAMES produced nine valid pass JSONL records at /tmp/dsh-slim-helpers.ETPKzc/connector.names.jsonl.

One discovery tree proves positive suites, shipped UI, non-suites and ignored directories; synthetic workspace ownership and real connector UI mapping remain individually tested. Independence still checks each discovered workspace, preserving every reported offending path; no release integrations ran. Version selection tests use isolated explicit current and a synthetic missing matrix entry; no release integration command was run.

Exact original names no longer registered (including retitled survivors), to surviving case IDs:
HLP-EP-01 discovery: only *.test.mjs files inside a tests/ folder are suites  →  HLP-EP-01 (same discovery rules consolidated in one tree)
HLP-EP-08 a nested component that is not a workspace (shipped inside its parent) is tested with its parent  →  HLP-EP-01 (same discovery rules consolidated in one tree)
HLP-EP-03 discovery: node_modules and dot folders are never searched  →  HLP-EP-01 (same discovery rules consolidated in one tree)
HLP-EP-04 day to day a run covers the current DSH only  →  HLP-EP-04 (current override with throwaway HOME and no matrix)
HLP-EP-07 regression: the current DSH is found under the runner's throwaway HOME, and DSH_TEST_CURRENT names it  →  HLP-EP-04 (current override with throwaway HOME and no matrix)
INDEP-EP-01 dsh-connector-test-helpers: its tests import no other package's files by path and nothing of the old root test/ folder  →  INDEP-EP-01 (all workspace paths scanned, exact file/specifier reported on failure)
INDEP-EP-01 dsh-connector-adapter: its tests import no other package's files by path and nothing of the old root test/ folder  →  INDEP-EP-01 (all workspace paths scanned, exact file/specifier reported on failure)
INDEP-EP-01 dsh-connector-integration-watchdog: its tests import no other package's files by path and nothing of the old root test/ folder  →  INDEP-EP-01 (all workspace paths scanned, exact file/specifier reported on failure)
INDEP-EP-01 dsh-connector-shared: its tests import no other package's files by path and nothing of the old root test/ folder  →  INDEP-EP-01 (all workspace paths scanned, exact file/specifier reported on failure)
INDEP-EP-01 dsh-connector-integration-package-icons: its tests import no other package's files by path and nothing of the old root test/ folder  →  INDEP-EP-01 (all workspace paths scanned, exact file/specifier reported on failure)
INDEP-EP-01 dsh-agent-connector: its tests import no other package's files by path and nothing of the old root test/ folder  →  INDEP-EP-01 (all workspace paths scanned, exact file/specifier reported on failure)
INDEP-EP-01 dsh-connector-amenities: its tests import no other package's files by path and nothing of the old root test/ folder  →  INDEP-EP-01 (all workspace paths scanned, exact file/specifier reported on failure)
INDEP-EP-01 dsh-connector-watchdog: its tests import no other package's files by path and nothing of the old root test/ folder  →  INDEP-EP-01 (all workspace paths scanned, exact file/specifier reported on failure)

### Connector Adapter

Only six adapter test files changed; no production edits or commit.

| Metric | Before | After |
| --- | ---: | ---: |
| Executable cases | 295 | 174 |
| Node test files | 3 | 3 |
| Passed | 295 | 174 |
| Fail/skip/cancel | 0 | 0 |
| Tracked test-tree lines incl. scenarios (wc -l) | 4,855 | 4,244 |
| Executable/test-support .mjs lines | 4,212 | 3,601 |
| Wall (baseline plan + same isolated runner) | 145.72 s | 91.99 s |
| TAP duration | 145.543 s | 90.975 s |

121 fewer cases (41.0% removed, 59.0% retained); -611 lines. Final isolated run: Node 24.22.2, lab-only SDK 0.2.2-rc.3, browser disabled, no release integration, no real DSH profile. Test scope: `node scripts/test.mjs dsh-connector-adapter -- --test-reporter=tap`. git diff --check and node --check on all changed files pass. Baseline TAP: /tmp/dsh-slim-baseline/dsh-connector-adapter.tap. Final TAP: /tmp/dsh-slim-adapter.ICYUAa/integration-evidence.tap.

#### Deadline evidence

Before:
- ADP-FIX-F4 timeout the scheduled refresh fails (timeout): the next attempt is 30 s later, none before; credentials kept; authorized — 62.373 s
- OAC-REV-S2 row 2 discovery: a PRM that never answers fails (failed) at the 30 s deadline, not before — 30.002 s
- OAC-REV-S2 row 3 refresh: a token endpoint that never answers fails at the 30 s deadline; the stored tokens stay — 30.034 s
- OAC-REV-S2 row 4 code exchange: a token endpoint that never answers ends the attempt failed at the 30 s deadline — 30.031 s

After:
- ADP-FIX-F4 timeout a stalled scheduled refresh expires at 30 s; retry waits another 30 s and can recover — 1.826 s
- OAC-REV-S2 row 2 discovery: a short real deadline aborts a stalled PRM request and reports failed — 0.705 s
- OAC-REV-S2 row 3 refresh: a stalled token request fails at 30 s; the stored tokens stay — 0.303 s
- OAC-REV-S2 row 4 code exchange: a stalled token request ends the attempt failed at 30 s; no grant — 0.211 s

The fake replaces only the internal delay source, with real loopback fetch and AbortSignals. Tests prove still pending at 29,999 ms and abort at 30 s (refresh rejects and leaves tokens intact; exchange fails and leaves no record; scheduled refresh stays authorized and rotates via one retry 30 s after the abort). Standing 500 backoff checks independent expected intervals 30/60/120/240/300/300 s; 429, invalid_grant, reset, disposal and overlapping 401s still run. Discovery retains a short real fetch cancellation (700 ms).

#### Exact removed or replaced registrations

Baseline TAP case numbers/titles below. Renames/folds appear with their replacements. 130 original titles changed or removed; 9 replacement titles.

- **3 — AUTH-UC-12 main 4–5 the owner approves: state and iss checked, one exchange (verifier, redirect_uri, client_id, resource; no secret), grant committed**. OAC-ST-01 row 2 checks the one exchange, PKCE verifier, resource, no client auth, and committed grant; adapter mount/key contracts remain in AUTH-UC-12 main 6 and ADP-EP-01 row 3.
- **5 — AUTH-UC-12 main 7 a tool call and a subscriptions/listen stream go through the proxy with Authorization: Bearer <access token> upstream**. AUTH-EP-14 row 9 now checks bearer substitution on tool and SSE requests; rows 2–5 cover rejected credentials and no forwarding.
- **7 — AUTH-UC-12 main 9 a later sign-in returns authorized and changes nothing**. AUTH-UC-12 main 6 now checks authorized sign-in returns no URL and makes no new requests.
- **10 — AUTH-UC-12 A3 C drops the access token early: the call that hits the 401 succeeds after one refresh and one retry**. AUTH-UC-12 A1 checks a successful 401 recovery (two tool requests and one refresh); A4 retains the dropped-token premise under concurrency.
- **13 — AUTH-UC-12 E1 the entry is disabled: the next refresh gets invalid_grant; needs-authorization, one warning, tokens dropped, child gone, no further refresh**. AUTH-UC-12 E1 adds re-sign-in after invalid_grant; retains record/token distinction, child removal, warning, and no timed loop.
- **14 — AUTH-UC-12 E2 Cancel: access_denied with iss; END; no child row**. AUTH-ST-07 4 + 7 retains cancellation and replay; OAC-ST-01 row 4 checks denied outcome.
- **22 — AUTH-EP-12 row 1 absent: needs-configuration (missing); sign-in needs-configuration; no request**. AUTH-UC-13 main 1–2 retains missing config, no child/URL/network; OAC-EP-01 rows 1 and 4 cover absent and empty inputs.
- **23 — AUTH-EP-12 row 2 empty: as row 1 (missing)**. AUTH-UC-13 main 1–2 retains missing config, no child/URL/network; OAC-EP-01 rows 1 and 4 cover absent and empty inputs.
- **24 — AUTH-EP-12 row 3 not a URL (fb-adapter): needs-configuration (invalid); no request**. AUTH-EP-12 8b covers invalid config with stored grant and restoration without reapproval; OAC-EP-01 rows 5–7 cover malformed/HTTP/root. No independent boot with both invalid setting and stored grant.
- **25 — AUTH-EP-12 row 4 http: with a path (http://agent.example/fb-adapter.json): needs-configuration (invalid); no request**. AUTH-EP-12 8b covers invalid config with stored grant and restoration without reapproval; OAC-EP-01 rows 5–7 cover malformed/HTTP/root. No independent boot with both invalid setting and stored grant.
- **26 — AUTH-EP-12 row 5 https: with the root path (https://agent.example/): needs-configuration (invalid); no request**. AUTH-EP-12 8b covers invalid config with stored grant and restoration without reapproval; OAC-EP-01 rows 5–7 cover malformed/HTTP/root. No independent boot with both invalid setting and stored grant.
- **27 — AUTH-EP-12 row 6 https: with no path (https://agent.example): needs-configuration (invalid); no request**. AUTH-EP-12 8b covers invalid config with stored grant and restoration without reapproval; OAC-EP-01 rows 5–7 cover malformed/HTTP/root. No independent boot with both invalid setting and stored grant.
- **28 — AUTH-EP-12 row 7 https with a non-root path: needs-authorization; approval-url whose client_id is exactly the value**. AUTH-UC-12 main 2–3 checks exact CIMD ID, pending state, discovery order, and approval URL without browser action.
- **29 — AUTH-EP-12 row 8 valid, then removed, with no grant: needs-configuration again (= AUTH-UC-13 E1)**. ADP-LC-EP-01 row 1 covers live unset and restore, same fiber; valid-to-other-valid not independently run.
- **30 — AUTH-UC-13 A1/E1 an invalid value saved after a valid one, no grant: needs-configuration (invalid)**. AUTH-EP-12 8b covers invalid config with stored grant and restoration without reapproval; OAC-EP-01 rows 5–7 cover malformed/HTTP/root. No independent boot with both invalid setting and stored grant.
- **33 — AUTH-UC-14 E1 a second call: the same result; still no authorization, registration or token request**. AUTH-UC-14 main checks external OAuth server refusal, with no credentials or child; no repeated sign-in after refusal.
- **34 — AUTH-DT-11 rule 1 a DSH connector: approval-url; nothing after the metadata reads until the browser acts**. AUTH-UC-12 main 2–3 checks exact CIMD ID, pending state, discovery order, and approval URL without browser action.
- **39 — AUTH-DT-11 rule 6 scopes_supported absent: refused, needs-configuration (not-a-dsh-connector); no request after the reads**. AUTH-DT-11 rule 5 represents missing required scope; no absent-scope syntax permutation.
- **42 — AUTH-DT-11 rule 9a unreachable (a closed port): failed (discovery-failed); no sign-in; no request after the reads**. AUTH-DT-11 rule 9b retains failed discovery status; OAC-EP-02 retains malformed PRM. Closed-port variant not independently exercised.
- **44 — AUTH-DT-11 rule 9c the PRM is not JSON: failed (discovery-failed); no sign-in; no request after the reads**. AUTH-DT-11 rule 9b retains failed discovery status; OAC-EP-02 retains malformed PRM. Closed-port variant not independently exercised.
- **45 — AUTH-DT-12 rule 1 setting missing: needs-configuration (client-id setting missing); no request**. AUTH-UC-13 main 1–2 retains missing config, no child/URL/network; OAC-EP-01 rows 1 and 4 cover absent and empty inputs.
- **46 — AUTH-DT-12 rule 2 not a DSH connector: needs-configuration (not-a-dsh-connector); no authorization/registration/token request**. AUTH-UC-14 main checks external OAuth server refusal, with no credentials or child; no repeated sign-in after refusal.
- **47 — AUTH-DT-12 rule 3 live tokens: authorized; no request; no new attempt**. AUTH-UC-12 main 6 now checks authorized sign-in returns no URL and makes no new requests.
- **48 — AUTH-DT-12 rule 4 no tokens, nothing pending: approval-url with a new URL; authorizing**. AUTH-UC-12 main 2–3 checks exact CIMD ID, pending state, discovery order, and approval URL without browser action.
- **50 — AUTH-DT-12 rule 6a the last attempt was cancelled: a new URL (new state); the old one stays dead**. Fresh retry after denial and expiry covered by AUTH-ST-07 row 8; restart and old callback refusal in row 6.
- **51 — AUTH-DT-12 rule 6b tokens dropped by invalid_grant: a new URL**. AUTH-UC-12 E1 adds re-sign-in after invalid_grant; retains record/token distinction, child removal, warning, and no timed loop.
- **52 — AUTH-DT-12 rule 7 the result returns before any approval (no browser action at all)**. AUTH-UC-12 main 2–3 checks exact CIMD ID, pending state, discovery order, and approval URL without browser action.
- **54 — AUTH-ST-06 row 1 (start), setting missing → needs-configuration; no child; no request**. AUTH-UC-13 main 1–2 retains missing config, no child/URL/network; OAC-EP-01 rows 1 and 4 cover absent and empty inputs.
- **55 — AUTH-ST-06 row 1b (start), setting invalid, a stored grant → needs-configuration; no child; no request (K)**. AUTH-EP-12 8b covers invalid config with stored grant and restoration without reapproval; OAC-EP-01 rows 5–7 cover malformed/HTTP/root. No independent boot with both invalid setting and stored grant.
- **56 — AUTH-ST-06 row 2 needs-configuration + a valid setting saved → needs-authorization; no request yet**. AUTH-UC-13 main 3 checks saving valid CIMD with no network until sign-in.
- **57 — AUTH-ST-06 row 3 (start), valid, no grant → needs-authorization; no child; no discovery at start**. AUTH-UC-12 main 1 retains pre-sign-in state and empty child/tool/network.
- **58 — AUTH-ST-06 row 4 (start), valid, a stored grant → authorized; child mounted; no browser and no token request at start**. AUTH-UC-12 A2 retains restart from durable grant and no discovery/auth/token network.
- **59 — AUTH-ST-06 row 5 needs-authorization + the check fails at sign-in → needs-configuration; no auth/registration/token request**. AUTH-UC-14 main checks external OAuth server refusal, with no credentials or child; no repeated sign-in after refusal.
- **60 — AUTH-ST-06 row 6 needs-authorization + sign-in, check passes → authorizing; approval-url**. AUTH-UC-12 main 2–3 checks exact CIMD ID, pending state, discovery order, and approval URL without browser action.
- **61 — AUTH-ST-06 row 7 authorizing + sign-in → authorizing; the same URL**. AUTH-DT-12 rule 5 keeps byte-identical pending URL and one listener.
- **62 — AUTH-ST-06 row 8 authorizing + a valid callback → authorized; code exchanged; grant committed; child mounted**. AUTH-ST-07 3 + 7 checks successful callback and replay refusal; AUTH-UC-12 main 6 checks mount; ADP-EP-01 row 3 checks grant.
- **63 — AUTH-ST-06 row 9 authorizing + a wrong state → END (K: Ended(rejected)); no exchange; no grant**. AUTH-UC-12 E3 state and AUTH-ST-07 3a retain wrong-state rejection and replay refusal.
- **64 — AUTH-ST-06 row 10 authorizing + access_denied → END; no child**. AUTH-ST-07 4 + 7 retains cancellation and replay; OAC-ST-01 row 4 checks denied outcome.
- **65 — AUTH-ST-06 row 11 authorizing + TIMEOUT → END; the URL is dead (its callback no longer accepts)**. AUTH-ST-07 5 + 7 now checks pending at timeout−1 ms, exact boundary, closed listener, rejected replay and no code/grant; row 8 covers new state/challenge. Library-specific expired code no longer independently asserted.
- **68 — AUTH-ST-06 row 13 authorized + LEAD before expiry → authorized; one refresh; no row restart**. AUTH-UC-12 main 8 retains recurring scheduled refresh with no child restart.
- **69 — AUTH-ST-06 row 14 authorized + 401 after a connector restart, refresh succeeds → authorized; the call succeeds**. AUTH-UC-12 A1 covers actual 401 sequence after C restart.
- **70 — AUTH-ST-06 row 15 authorized + invalid_grant on refresh → needs-authorization; tokens dropped; one warning; no loop**. AUTH-UC-12 E1 retains invalid_grant cleanup and stopping the loop.
- **71 — AUTH-ST-06 row 16 authorized + 401 again after the retry → needs-authorization; no third request**. AUTH-UC-12 E4 retains second 401 failure, one refresh/two tool requests, and reauthorization state.
- **72 — AUTH-ST-06 row 17 authorized + the grant record is removed → needs-authorization; child row disposed of**. ADP-FIX-F7 removal covers removed grant invalidating the child, including racing scheduled refresh.
- **73 — AUTH-ST-06 row 18 authorized + sign-in → authorized; nothing changes**. AUTH-UC-12 main 6 now checks authorized sign-in returns no URL and makes no new requests.
- **74 — AUTH-ST-06 row 19 any + adapter disabled → stopped: no refresh, no child row, nothing written but the credentials file**. AUTH-UC-12 E5 covers disable disposal; AUTH-EP-13 covers persistent file allowlist and secrets.
- **75 — AUTH-ST-07 row 1 (none) + sign-in → Pending(u1); the callback listens on a fresh OS port**. AUTH-UC-12 main 2–3 retains loopback redirect; wrong/valid callback paths establish a listening port, without a standalone port-allocation check.
- **76 — AUTH-ST-07 row 2 Pending(u1) + sign-in → u1 byte-identical; no second attempt, no second listener**. AUTH-DT-12 rule 5 keeps byte-identical pending URL and one listener.
- **80 — AUTH-ST-07 row 5 + 7 Pending + TIMEOUT → Ended(expired); a later redirect for u1 is not accepted**. AUTH-ST-07 5 + 7 now checks pending at timeout−1 ms, exact boundary, closed listener, rejected replay and no code/grant; row 8 covers new state/challenge. Library-specific expired code no longer independently asserted.
- **83 — AUTH-ST-07 row 9 Ended(authorized) + sign-in → authorized; no URL**. AUTH-UC-12 main 6 now checks authorized sign-in returns no URL and makes no new requests.
- **85 — AUTH-BVA-09 row 4 one 401: one refresh, one retry; the call succeeds**. AUTH-UC-12 A1 checks a successful 401 recovery (two tool requests and one refresh); A4 retains the dropped-token premise under concurrency.
- **86 — AUTH-BVA-09 row 5 two 401s: the call fails; needs-authorization; two upstream requests and one refresh**. AUTH-UC-12 E4 retains second 401 failure, one refresh/two tool requests, and reauthorization state.
- **87 — AUTH-BVA-09 row 6 pending at TIMEOUT − 1 ms: a sign-in returns the same URL**. AUTH-ST-07 5 + 7 now checks pending at timeout−1 ms, exact boundary, closed listener, rejected replay and no code/grant; row 8 covers new state/challenge. Library-specific expired code no longer independently asserted.
- **88 — AUTH-BVA-09 row 7 pending at TIMEOUT: ended (END); a sign-in returns a new URL**. AUTH-ST-07 5 + 7 now checks pending at timeout−1 ms, exact boundary, closed listener, rejected replay and no code/grant; row 8 covers new state/challenge. Library-specific expired code no longer independently asserted.
- **89 — AUTH-BVA-09 row 8 the frozen TIMEOUT ≤ the connector's 600 s pending lifetime**. Static test comparing fixture constants only; actual callback boundary exercised in AUTH-ST-07 5 + 7.
- **91 — AUTH-BVA-09 row 10 (K) start with a stored grant before E − LEAD: no request at start**. AUTH-UC-12 A2 retains restart from durable grant and no discovery/auth/token network.
- **93 — AUTH-EP-14 row 1 the correct local bearer: forwarded with the real access token; the response comes back**. AUTH-EP-14 row 9 now checks bearer substitution on tool and SSE requests; rows 2–5 cover rejected credentials and no forwarding.
- **98 — AUTH-EP-14 row 6 the caller's own Authorization is never forwarded (no token passthrough)**. AUTH-EP-14 row 9 now checks bearer substitution on tool and SSE requests; rows 2–5 cover rejected credentials and no forwarding.
- **104 — ADP-EP-01 row 1 servers omitted: status().servers is []**. ADP-LC-BVA-01 and ADP-LC-SC-02 cover empty defaults; ADP-LC-ST-01 row 2 covers empty status through a live update.
- **108 — ADP-EP-01 row 5 the relayed exports: name and inject**. Static export shape dropped; suite starts stock Cordis plugin and checks served settings and sign-in registry.
- **109 — ADP-BVA-01 row 1 a serverName of 32 characters: accepted; key server-<64 hex>**. ADP-LC-BVA-01 tests 32/33 boundary; ADP-EP-01 row 3 tests durable key naming; longest key hash length not independently asserted.
- **110 — ADP-BVA-01 row 2 a serverName of 33 characters: refused at start**. ADP-LC-BVA-01 tests 32/33 boundary; ADP-EP-01 row 3 tests durable key naming; longest key hash length not independently asserted.
- **111 — ADP-REV-B1 row 1 pending + `GET //` on the callback: 404, no crash; a later valid callback completes the attempt**. OAC-REV-B1 sends malformed raw callback, expects 404 with subsequent approval still working.
- **113 — ADP-REV-B2 row 2 a stored grant whose v missing does not count: needs-authorization, no child, no timer, no request; record untouched until the next sign-in overwrites it**. ADP-REV-B2 rows 1 and 3 retain wrong upstream/version at restart; OAC-REV-B2 row 5 retains exact URL matching. Missing-version partition no longer independent.
- **115 — ADP-REV-S1 row 1 expires_in 299 s: no refresh timer; refreshed only on a 401 (one refresh, one retry)**. ADP-REV-S1 rows 2/3 retain exact 300 s / 301 s lifetime boundary with no timer + 401 recovery vs timer at +1 s. 299 s interior variant removed.
- **122 — ADP-REV-S8 EP ok http 127.0.0.1 servers[].url http 127.0.0.1: the adapter starts**. Normal adapterWorld cases start on IPv4 loopback; alternate localhost/IPv6 and HTTPS startup checks remain.
- **136 — ADP-FIX-F0 guard LIMIT.refreshRetry* and PROXY.status.badGateway hold the requirement's values; the retry schedule is 30, 60, 120, 240, 300, 300 s**. ADP-FIX-F4 schedule now uses independent expected interval sequence; F2 redirect and F5 outage tests cover proxy outcomes.
- **137 — ADP-FIX-F1 rule 1 another process writes a same-key grant (another upstream, not yet due) while a request gets 401: no foreign token reaches C; the record stays byte-identical; needs-authorization**. ADP-FIX-F1 rows 2/3 retain foreign endpoint (due) and wrong version; only the non-due foreign endpoint permutation removed.
- **146 — ADP-FIX-F2 row 308 same-origin upstream answers 308 to a loopback target: the proxy answers 502 with no Location; a default-follow client never reaches the target**. ADP-FIX-F2 307 same-origin and 308 cross-origin cover both origin and permanent redirect; no cross-product.
- **154 — ADP-FIX-F4 row 429 the scheduled refresh fails (429): the next attempt is 30 s later, none before; credentials kept; authorized**. Same ADP-FIX-F4 429 contract, renamed/simplified.
- **155 — ADP-FIX-F4 row 503 the scheduled refresh fails (503): the next attempt is 30 s later, none before; credentials kept; authorized**. ADP-FIX-F4 standing 500, 429, and deadline expiry cover retryable outcomes; network failure no longer has a scheduled-retry row.
- **156 — ADP-FIX-F4 network error the scheduled refresh fails (network error): the next attempt is 30 s later, none before; credentials kept; authorized**. ADP-FIX-F4 standing 500, 429, and deadline expiry cover retryable outcomes; network failure no longer has a scheduled-retry row.
- **157 — ADP-FIX-F4 timeout the scheduled refresh fails (timeout): the next attempt is 30 s later, none before; credentials kept; authorized**. ADP-FIX-F4 timeout virtualizes abort at 30 s and retry at +30 s with observed rotation, preserving grant pre-retry.
- **165 — ADP-FIX-F5 row 503 a proxied upstream answer: 503; then the timer rotates the token → the child row is disposed and a fresh one mounted**. ADP-FIX-F5 keeps 501/502 and 504/505 edges, 519/520 and 530/531 edges, broken-body remount, successful-request clearing, failed-recovery remount, and client disconnect; dropped interior status/source combinations.
- **169 — ADP-FIX-F5 broken body, then a successful request a proxied upstream answer: broken body, then a successful request; then the timer rotates the token → the same child row stays**. ADP-FIX-F5 keeps 501/502 and 504/505 edges, 519/520 and 530/531 edges, broken-body remount, successful-request clearing, failed-recovery remount, and client disconnect; dropped interior status/source combinations.
- **170 — ADP-FIX-F5 row 400 (not a gateway status) a proxied upstream answer: 400 (not a gateway status); then the timer rotates the token → the same child row stays**. ADP-FIX-F5 keeps 501/502 and 504/505 edges, 519/520 and 530/531 edges, broken-body remount, successful-request clearing, failed-recovery remount, and client disconnect; dropped interior status/source combinations.
- **171 — ADP-FIX-F5 row 500 (boundary: not in 502–504) a proxied upstream answer: 500 (boundary: not in 502–504); then the timer rotates the token → the same child row stays**. ADP-FIX-F5 keeps 501/502 and 504/505 edges, 519/520 and 530/531 edges, broken-body remount, successful-request clearing, failed-recovery remount, and client disconnect; dropped interior status/source combinations.
- **173 — ADP-FIX-F5 row 525 (origin error, inside 520–530) a proxied upstream answer: 525 (origin error, inside 520–530); then the timer rotates the token → the child row is disposed and a fresh one mounted**. ADP-FIX-F5 keeps 501/502 and 504/505 edges, 519/520 and 530/531 edges, broken-body remount, successful-request clearing, failed-recovery remount, and client disconnect; dropped interior status/source combinations.
- **179 — ADP-FIX-F5 row 404 (outside the unreachable set) a proxied upstream answer: 404 (outside the unreachable set); then the timer rotates the token → the same child row stays**. ADP-FIX-F5 keeps 501/502 and 504/505 edges, 519/520 and 530/531 edges, broken-body remount, successful-request clearing, failed-recovery remount, and client disconnect; dropped interior status/source combinations.
- **182 — ADP-FIX-F5 row 401, refresh network error a proxied 401 whose refresh fails (401, refresh network error): the child gets 502; then the timer rotates the token → the child row is mounted again**. ADP-FIX-F5 keeps 501/502 and 504/505 edges, 519/520 and 530/531 edges, broken-body remount, successful-request clearing, failed-recovery remount, and client disconnect; dropped interior status/source combinations.
- **190 — ADP-FIX-F8 one name upstream Connection: "x-fbtest-hop-a": the named response headers are not forwarded; the others are**. ADP-FIX-F8 combined mixed-case/whitespace two-name case plus standard token case retains parsing, stripping, and end-to-end preservation.
- **191 — ADP-FIX-F8 upper case upstream Connection: "X-FBTEST-HOP-A": the named response headers are not forwarded; the others are**. ADP-FIX-F8 combined mixed-case/whitespace two-name case plus standard token case retains parsing, stripping, and end-to-end preservation.
- **194 — ADP-LC-SC-01 order Config has clientMetadataUrl then servers**. ADP-LC-SC-01 fields folds all schema checks into one.
- **195 — ADP-LC-SC-01 clientMetadataUrl clientMetadataUrl: a volatile string with no default, description kept**. ADP-LC-SC-01 fields folds all schema checks into one.
- **196 — ADP-LC-SC-01 servers servers: a volatile array of {serverName (pattern, required), url (required)}, default [], descriptions kept**. ADP-LC-SC-01 fields folds all schema checks into one.
- **199 — ADP-LC-ST-01 row 1 [m] → [m, n2] live: status() lists both, each needs-authorization; no remount; the sign-in tool stays**. ADP-LC-ST-01 row 2 uses one actual [m] → [m,n2] → [n2] → [n2,o3] → [] transition; sign-in registration and no remount retained.
- **200 — ADP-LC-ST-01 row 2 [m, n2] → [n2] → [n2, o3] → []: each change is listed at once, without a remount**. ADP-LC-ST-01 row 2 uses one actual [m] → [m,n2] → [n2] → [n2,o3] → [] transition; sign-in registration and no remount retained.
- **203 — ADP-LC-EP-01 row 2 a changed clientMetadataUrl alone re-runs without a remount; the servers stay listed**. ADP-LC-EP-01 row 1 covers live unset and restore, same fiber; valid-to-other-valid not independently run.
- **207 — OAC-EP-01 row 2 clientMetadataUrlProblem(null) is missing**. OAC-EP-01 absent/empty missing partitions retained; non-string variants removed.
- **208 — OAC-EP-01 row 3 clientMetadataUrlProblem(a non-string) is missing**. OAC-EP-01 absent/empty missing partitions retained; non-string variants removed.
- **213 — OAC-EP-01 row 8 clientMetadataUrlProblem(https: with no path) is invalid**. OAC-EP-01 retains malformed, root, alternate scheme and HTTP rejects; OAC-BVA-01 row 1 accepts the shortest non-root HTTPS path. These normalization, whitespace and positive CIMD sample variants no longer run independently.
- **214 — OAC-EP-01 row 9 clientMetadataUrlProblem(https: root path with a query) is invalid**. OAC-EP-01 retains malformed, root, alternate scheme and HTTP rejects; OAC-BVA-01 row 1 accepts the shortest non-root HTTPS path. These normalization, whitespace and positive CIMD sample variants no longer run independently.
- **216 — OAC-EP-01 row 11 clientMetadataUrlProblem(one space (not empty)) is invalid**. OAC-EP-01 retains malformed, root, alternate scheme and HTTP rejects; OAC-BVA-01 row 1 accepts the shortest non-root HTTPS path. These normalization, whitespace and positive CIMD sample variants no longer run independently.
- **218 — OAC-BVA-01 row 2 clientMetadataUrlProblem(the CIMD URL) is undefined**. OAC-EP-01 retains malformed, root, alternate scheme and HTTP rejects; OAC-BVA-01 row 1 accepts the shortest non-root HTTPS path. These normalization, whitespace and positive CIMD sample variants no longer run independently.
- **219 — OAC-EP-02 row 1 a DSH connector: PRM then AS metadata, both through fetchFn**. AUTH-UC-12 main 2–3 verifies discovery order through the adapter; OAuth non-DSH ability and failure modes are still exercised through the injected fetch.
- **224 — OAC-EP-02 row 5 unreachable (a closed port): OAuthAttemptError code failed**. OAC-EP-02 retains representative HTTP, parse, and AS failures; no closed-port row.
- **225 — OAC-ST-01 row 1 authorize → Pending: notice with the message and an authorization URL; the callback listens**. AUTH-UC-12 main 2–3 covers notice and loopback URL for real adapter; OAC-ST-01 row 2 exercises actual listener and code exchange.
- **233 — OAC-ST-01 row 6 Pending + the token endpoint answers server_error at the exchange → Ended(failed); no record**. AUTH-ST-06 12a keeps explicit exchange error → failure with no grant.
- **234 — OAC-ST-01 row 6b (X-05) Pending + the token endpoint answers 307 at the exchange → Ended(failed); the code is posted once, the redirect is not followed; no record**. X-SEC X-05 retains real refusal of token endpoint redirect with no repost/no grant.
- **235 — OAC-ST-01 row 7 Pending at TIMEOUT − 1 ms → still Pending; the callback still listens**. AUTH-ST-07 5 + 7 now checks pending at timeout−1 ms, exact boundary, closed listener, rejected replay and no code/grant; row 8 covers new state/challenge. Library-specific expired code no longer independently asserted.
- **236 — OAC-ST-01 row 8 Pending at TIMEOUT → Ended(expired); no record; listener closed**. AUTH-ST-07 5 + 7 now checks pending at timeout−1 ms, exact boundary, closed listener, rejected replay and no code/grant; row 8 covers new state/challenge. Library-specific expired code no longer independently asserted.
- **238 — OAC-ST-01 row 10 Ended + a redirect for the old state → not accepted (no code exchange)**. AUTH-ST-07 4 + 7 retains cancellation and replay; OAC-ST-01 row 4 checks denied outcome.
- **239 — OAC-ST-01 row 11 a second attempt after an ended one: a new state, a new challenge, a fresh callback**. Fresh retry after denial and expiry covered by AUTH-ST-07 row 8; restart and old callback refusal in row 6.
- **242 — OAC-DT-01 rule 3 no failed token, within the lead → refreshed**. OAC-BVA-02 rows 1/2 exercise the no-failed-token path either side of lead.
- **243 — OAC-DT-01 rule 4 no failed token, not within the lead → declined**. OAC-BVA-02 rows 1/2 exercise the no-failed-token path either side of lead.
- **247 — OAC-DT-01 SF-1 five concurrent refreshes in one process share one refresh grant and one result**. AUTH-UC-12 A4 covers concurrent forwards with single refresh; OAC-DT-01 SF-2 and OAC-FIX-F3 mixed/timer interleavings remain.
- **251 — OAC-BVA-02 row 3 E − LEAD + 1 ms: refreshDueInMs is ≤ 0**. OAC-BVA-02 row 2 checks exact due and AUTH-BVA-09 1–3 checks no duplicate one tick after.
- **252 — OAC-BVA-02 row 4 a grant without tokens: refreshDueInMs is undefined**. Removed shallow helper shape checks; OAC-EP-03 2–4 covers empty tokens; OAC-ST-01 rejection rows exercise .code and absence of a committed grant.
- **255 — OAC-EP-03 row 5 OAuthAttemptError is a class whose instances carry .code**. Removed shallow helper shape checks; OAC-EP-03 2–4 covers empty tokens; OAC-ST-01 rejection rows exercise .code and absence of a committed grant.
- **256 — OAC-EP-03 row 6 read() before any commit is undefined**. Removed shallow helper shape checks; OAC-EP-03 2–4 covers empty tokens; OAC-ST-01 rejection rows exercise .code and absence of a committed grant.
- **260 — OAC-REV-B2 row 2 isGrantFor(the same grant, another configured url) is false**. ADP-REV-B2 rows 1 and 3 retain wrong upstream/version at restart; OAC-REV-B2 row 5 retains exact URL matching. Missing-version partition no longer independent.
- **261 — OAC-REV-B2 row 3 isGrantFor(v missing) is false**. ADP-REV-B2 rows 1 and 3 retain wrong upstream/version at restart; OAC-REV-B2 row 5 retains exact URL matching. Missing-version partition no longer independent.
- **262 — OAC-REV-B2 row 4 isGrantFor(v = 2) is false**. ADP-REV-B2 rows 1 and 3 retain wrong upstream/version at restart; OAC-REV-B2 row 5 retains exact URL matching. Missing-version partition no longer independent.
- **265 — OAC-REV-S1 row 1 expires_in 299 s: refreshDueInMs at issue is undefined (lifetime ≤ LEAD)**. ADP-REV-S1 rows 2/3 retain exact 300 s / 301 s lifetime boundary with no timer + 401 recovery vs timer at +1 s. 299 s interior variant removed.
- **266 — OAC-REV-S1 row 2 expires_in 300 s: refreshDueInMs at issue is undefined (lifetime ≤ LEAD)**. ADP-REV-S1 rows 2/3 retain exact 300 s / 301 s lifetime boundary with no timer + 401 recovery vs timer at +1 s. 299 s interior variant removed.
- **267 — OAC-REV-S1 row 3 expires_in 301 s: refreshDueInMs at issue is 1000 ms**. ADP-REV-S1 rows 2/3 retain exact 300 s / 301 s lifetime boundary with no timer + 401 recovery vs timer at +1 s. 299 s interior variant removed.
- **268 — OAC-REV-S1 row 4 no refresh token: refreshDueInMs is undefined**. OAC-DT-01 rule 6 and X-SEC X-07 retain no refresh capability; ADP-REV-S1 rows 2/3 exercise timer eligibility.
- **271 — OAC-REV-S1 row 7 a lifetime far beyond the timer bound: refreshDueInMs is the plain difference (the clamp is the timer owner's)**. ADP-REV-S1 row 4 retains actual adapter cap; unclamped OAuth numeric result not independently asserted.
- **272 — OAC-REV-S2 row 1 OAUTH_CLIENT.requestTimeoutMs is 30000**. OAC-EP-03 row 1 keeps the exported timeout constant.
- **273 — OAC-REV-S2 row 2 discovery: a PRM that never answers fails (failed) at the 30 s deadline, not before**. OAC-REV-S2 row 2 runs one short real request deadline and expects failed without completing discovery.
- **274 — OAC-REV-S2 row 3 refresh: a token endpoint that never answers fails at the 30 s deadline; the stored tokens stay**. OAC-REV-S2 rows 3/4 virtualize the default request deadline, keeping unchanged refresh tokens and failed exchange with no grant respectively.
- **275 — OAC-REV-S2 row 4 code exchange: a token endpoint that never answers ends the attempt failed at the 30 s deadline**. OAC-REV-S2 rows 3/4 virtualize the default request deadline, keeping unchanged refresh tokens and failed exchange with no grant respectively.
- **276 — OAC-REV-S4 row 1 dropTokens({failedAccessToken}) with the stored token drops the tokens**. Conditional drop exercised through AUTH-UC-12 E4; unconditional drop through OAC-EP-03 2–4.
- **277 — OAC-REV-S4 row 2 dropTokens({failedAccessToken}) with another token leaves the record and returns the stored grant**. OAC-REV-S4 row 3 checks the meaningful stale caller against a rotated record.
- **280 — OAC-FIX-F1 rule 2 refresh: another upstream, upstream set, failed = stored (not due) → no-refresh-token; no token request; the record is unchanged**. OAC-FIX-F1 rows 3/5 retain timer-form foreign/version refresh refusal; ADP-FIX-F1 rows 2/3 retain end-to-end refusal on 401.
- **282 — OAC-FIX-F1 rule 4 refresh: v = 2, upstream set, failed = stored (not due) → no-refresh-token; no token request; the record is unchanged**. OAC-FIX-F1 rows 3/5 retain timer-form foreign/version refresh refusal; ADP-FIX-F1 rows 2/3 retain end-to-end refusal on 401.
- **286 — OAC-FIX-F1 drop 2 dropTokens with upstream set: another upstream, failed = stored → the record is unchanged**. OAC-FIX-F1 drop 3 retains foreign-grant no-op without a failed token; drop 4 retains version rejection with a failed token. The foreign-grant + failed-token combination is no longer separately exercised.
- **291 — OAC-FIX-F3 same 1 two overlapping refresh(B) share one token request and one result**. AUTH-UC-12 A4 covers concurrent forwards with single refresh; OAC-DT-01 SF-2 and OAC-FIX-F3 mixed/timer interleavings remain.
- **293 — OAC-FIX-F3 timer 2 refresh(B) then timer (not due) overlap: the 401 caller gets a fresh token; RB presented once**. OAC-FIX-F3 keeps the timer-first orders, not due and due; ADP-FIX-F3 timer + 401 covers the due-timer overlap through proxy.
- **295 — OAC-FIX-F3 timer 4 refresh(B) then timer (due) overlap: the 401 caller gets a fresh token; RB presented once**. OAC-FIX-F3 keeps the timer-first orders, not due and due; ADP-FIX-F3 timer + 401 covers the due-timer overlap through proxy.

#### Final surviving titles

- AUTH-UC-12 main 1 before sign-in: needs-authorization, no child row, no mcp__m__ tool, no request
- AUTH-UC-12 main 2–3 sign-in reads PRM then AS metadata and returns approval-url at once with the standard parameters; authorizing; no registration
- AUTH-UC-12 main 6 authorized: a stock child row (streamable-http, serverName m) on the loopback proxy; mcp__m__pair and mcp__m__whoami; whoami is dsh-n
- AUTH-UC-12 main 8 across three lifetimes: one refresh per lifetime at E − LEAD; the child row is never restarted and keeps working
- AUTH-UC-12 A1 C restarts: the next call gets 401, one refresh, one retry; the call succeeds; no browser step
- AUTH-UC-12 A2 N restarts: authorized from the stored grant, no request at start, child row mounted again
- AUTH-UC-12 A4 eight calls on a dead access token: all succeed with exactly one refresh grant; no reuse at C
- AUTH-UC-12 A5 two N on one credential store both reach E − LEAD: one refresh grant in total; both use the new token
- AUTH-UC-12 E1 a disabled entry drops its tokens and child after invalid_grant; no further refresh; sign-in can start again
- AUTH-UC-12 E3 (state) a callback with a wrong state: no code exchange, no grant; the attempt ends (END)
- AUTH-UC-12 E3 (iss) a callback with a wrong iss: no code exchange, no grant; the attempt ends (END)
- AUTH-UC-12 E4 the 401 persists after the refresh and retry: the call fails; needs-authorization; no third request
- AUTH-UC-12 E5 the adapter is disabled: the child row and its tools are gone and no refresh follows
- AUTH-UC-12 post C saw only standard OAuth requests: no secret, no registration, no non-standard header or grant
- AUTH-UC-13 main 1–2 no clientMetadataUrl: needs-configuration (missing); sign-in returns it with no URL; no request
- AUTH-UC-13 main 3 the owner saves a valid setting: needs-authorization; the next sign-in proceeds with the CIMD client id
- AUTH-EP-12 row 8b a stored grant, then an invalid setting: needs-configuration, no child, no refresh, no request, record untouched; valid again → authorized with no browser
- AUTH-UC-14 main a stock OAuth MCP server: needs-configuration (not-a-dsh-connector); no URL, no request, no grant, no child
- AUTH-DT-11 rule 2 PRM resource is another URL: refused, needs-configuration (not-a-dsh-connector); no request after the reads
- AUTH-DT-11 rule 3 authorization_servers[0] on another origin: refused, needs-configuration (not-a-dsh-connector); no request after the reads
- AUTH-DT-11 rule 4 authorization_servers[0] on another path: refused, needs-configuration (not-a-dsh-connector); no request after the reads
- AUTH-DT-11 rule 5 scopes_supported lacks agent: refused, needs-configuration (not-a-dsh-connector); no request after the reads
- AUTH-DT-11 rule 8 only the second authorization server is the connector's: refused, needs-configuration (not-a-dsh-connector); no request after the reads
- AUTH-DT-11 rule 7 the configured path is /mcp: refused, needs-configuration; no request after the reads
- AUTH-DT-11 rule 9b the PRM answers 500: failed (discovery-failed); no sign-in; no request after the reads
- AUTH-DT-12 rule 5 pending: the same URL, byte-identical; no second attempt or listener
- AUTH-DT-12 rule 8 an unknown server: {status: unknown-server, server}; nothing changes; no request
- AUTH-ST-06 row 12a authorizing + server_error at the code exchange → failed (authorization-failed)
- AUTH-ST-06 row 12b authorizing + server_error on the callback → failed (authorization-failed)
- AUTH-ST-07 row 3 + 7 Pending + valid callback → Ended(authorized); replaying the redirect is not accepted
- AUTH-ST-07 row 3a Pending + wrong state → Ended(rejected) (K); no exchange; a correct replay is not accepted
- AUTH-ST-07 row 4 + 7 Pending + access_denied → Ended(denied); a later redirect for u1 is not accepted
- AUTH-ST-07 row 5 + 7 pending through TIMEOUT − 1 ms; at TIMEOUT the listener closes and replay is refused
- AUTH-ST-07 row 6 Pending + N restarts → Ended: the callback refuses; a new sign-in gives u2 ≠ u1
- AUTH-ST-07 row 8 Ended(denied / expired) + sign-in → u2 with a new state and a new code_challenge
- AUTH-BVA-09 row 1–3 E − LEAD − 1 ms: no refresh; E − LEAD: exactly one; E − LEAD + 1 ms: no second
- AUTH-BVA-09 row 9 (K) start with a stored grant already within LEAD: no refresh at +999 ms, one at +1000 ms (minimum delay)
- AUTH-EP-13 row 1–8 no planted value in config, logs, results, transcript, files, status or upstream URLs; .credentials.yaml 0600 holds the grant only
- AUTH-EP-14 row 2 no Authorization header: refused at the proxy; nothing forwarded
- AUTH-EP-14 row 3 a wrong bearer of the same length: refused at the proxy; nothing forwarded
- AUTH-EP-14 row 4 a wrong bearer of another length: refused at the proxy; nothing forwarded
- AUTH-EP-14 row 5 a bearer from before an N restart: refused (per start, never on disk)
- AUTH-EP-14 row 7 the listed hop-by-hop headers (connection, keep-alive, transfer-encoding, upgrade, te, trailer, proxy-authorization): not forwarded; a chunked body arrives whole
- AUTH-EP-14 row 7b a header the Connection header names (hop-by-hop by RFC 9110 §7.6.1): not forwarded; a chunked body arrives whole
- AUTH-EP-14 row 8 the proxy listens on 127.0.0.1 only
- AUTH-EP-14 row 9 a subscriptions/listen stream stays open and streams events
- AUTH-EP-14 row 10 a body at the 8 MiB cap is forwarded; one byte over is refused and nothing forwarded
- ADP-EP-01 row 2 a duplicate serverName: the plugin refuses to start (code duplicate-server)
- ADP-EP-01 row 3 the grant of m: key dsh-connector-adapter/server-6d, kind grant, payload v1 with every field; expiresAt = t0 + 3600 s
- ADP-EP-01 row 4 the sign-in tool is global, named dsh_connector_sign_in, with server required
- ADP-REV-B2 row 1 a stored grant whose the url changed (same serverName) does not count: needs-authorization, no child, no timer, no request; record untouched until the next sign-in overwrites it
- ADP-REV-B2 row 3 a stored grant whose v = 2 does not count: needs-authorization, no child, no timer, no request; record untouched until the next sign-in overwrites it
- ADP-REV-S1 row 2 expires_in 300 s: no refresh timer; refreshed only on a 401 (one refresh, one retry)
- ADP-REV-S1 row 3 expires_in 301 s: a refresh timer due 1 s after issue
- ADP-REV-S1 row 4 expires_in far beyond 24.8 days: the timer is clamped to 2^31 − 1 ms; no refresh, no tight loop
- ADP-REV-S3 row 1 the attempt ends before its URL is known (cancelled at once): needs-authorization
- ADP-REV-S4 row 1 another N just refreshed to a new token: a second 401 seen with the old token keeps the new tokens
- ADP-REV-S8 EP ok https servers[].url https: the adapter starts
- ADP-REV-S8 EP ok http localhost servers[].url http localhost: the adapter starts
- ADP-REV-S8 EP ok http [::1] servers[].url http [::1]: the adapter starts
- ADP-REV-S8 EP refused http on a public host servers[].url http on a public host: apply rejects with code insecure-server-url
- ADP-REV-S8 EP refused ftp servers[].url ftp: apply rejects with code insecure-server-url
- ADP-REV-S8 EP refused not a URL servers[].url not a URL: apply rejects with code insecure-server-url
- X-SEC X-05 token 307 the token endpoint answers 307 at the code exchange → the attempt fails; the code is posted once and nowhere else; no grant
- X-SEC X-06 rule 1 authorization_endpoint on plain http, not loopback: needs-configuration (not-a-dsh-connector); no authorization, registration or token request
- X-SEC X-06 rule 2 token_endpoint on plain http, not loopback: needs-configuration (not-a-dsh-connector); no authorization, registration or token request
- X-SEC X-06 rule 3 token_endpoint on another (https) origin: needs-configuration (not-a-dsh-connector); no authorization, registration or token request
- X-SEC X-06 rule 4 token_endpoint on a *.localhost name: needs-configuration (not-a-dsh-connector); no authorization, registration or token request
- X-SEC X-07 no refresh token a grant with no refresh token; the access token is refused → needs-authorization; sign-in no longer answers authorized
- X-SEC X-13 absent code_challenge_methods_supported absent → the attempt fails before any authorization request; no grant
- X-SEC X-13 without S256 code_challenge_methods_supported without S256 → the attempt fails before any authorization request; no grant
- ADP-FIX-F1 rule 2 another process writes a same-key grant (another upstream, due (expiresAt = now + LEAD)) while a request gets 401: no foreign token reaches C; the record stays byte-identical; needs-authorization
- ADP-FIX-F1 rule 3 another process writes a same-key grant (v = 2, not yet due) while a request gets 401: no foreign token reaches C; the record stays byte-identical; needs-authorization
- ADP-FIX-F2 row 301 cross-origin upstream answers 301 to a loopback target: the proxy answers 502 with no Location; a default-follow client never reaches the target
- ADP-FIX-F2 row 302 cross-origin upstream answers 302 to a loopback target: the proxy answers 502 with no Location; a default-follow client never reaches the target
- ADP-FIX-F2 row 303 cross-origin upstream answers 303 to a loopback target: the proxy answers 502 with no Location; a default-follow client never reaches the target
- ADP-FIX-F2 row 307 cross-origin upstream answers 307 to a loopback target: the proxy answers 502 with no Location; a default-follow client never reaches the target
- ADP-FIX-F2 row 308 cross-origin upstream answers 308 to a loopback target: the proxy answers 502 with no Location; a default-follow client never reaches the target
- ADP-FIX-F2 row 307 same-origin upstream answers 307 to a loopback target: the proxy answers 502 with no Location; a default-follow client never reaches the target
- ADP-FIX-F2 row 307 to plain http off loopback upstream answers 307 to an http:// non-loopback URL: 502 with no Location (read with redirect manual; nothing is contacted)
- ADP-FIX-F2 row 300 (below the set) upstream answers 300: relayed as 300
- ADP-FIX-F2 row 304 (inside 3xx, not followed) upstream answers 304: relayed as 304
- ADP-FIX-F3 mixed 1 a late 401 for A and a 401 for the stored B arrive together (A then B): the B request is retried with a new C and succeeds; one refresh; authorized
- ADP-FIX-F3 mixed 2 a late 401 for A and a 401 for the stored B arrive together (B then A): the B request is retried with a new C and succeeds; one refresh; authorized
- ADP-FIX-F3 timer + 401 the timer fires at E − LEAD while a 401 for the stored token arrives: the call is retried with a fresh token; one refresh token presented once
- ADP-FIX-F4 schedule a standing server_error (500): retries at +30, +60, +120, +240, +300, +300 s, none 1 ms before each; credentials kept; authorized
- ADP-FIX-F4 row 429 a rate-limited scheduled refresh is retried after 30 s without changing the grant
- ADP-FIX-F4 timeout a stalled scheduled refresh expires at 30 s; retry waits another 30 s and can recover
- ADP-FIX-F4 recovery two failures then success: the new token is stored, the next refresh is at the new E − LEAD, and a later failure retries after 30 s again (backoff reset)
- ADP-FIX-F4 invalid_grant a transient failure, then invalid_grant on the retry: needs-authorization, tokens dropped, no further refresh
- ADP-FIX-F4 dispose the adapter is disposed during the backoff: no further refresh request
- ADP-FIX-F4 overlap 401 fails in flight retries 1 (+30 s) and 2 (+60 s) fail; during retry 2's flight a proxied 401's recovery fails too → no earlier timer attempt; retry 3 comes 120 s after retry 2
- ADP-FIX-F4 overlap 401 fails in wait retry 1 fails (next at +60 s); 10 s into the wait a proxied 401's recovery fails → retry 2 still exactly 60 s after retry 1 (none 1 ms before); retry 3 exactly 120 s after retry 2
- ADP-FIX-F4 overlap 401 succeeds retry 1 fails; 10 s into the wait a proxied 401 is recovered with new tokens → the backoff ends: no attempt at the old retry time; the next timer refresh is at the new E − LEAD, none 1 ms before
- ADP-FIX-F5 row 502 a proxied upstream answer: 502; then the timer rotates the token → the child row is disposed and a fresh one mounted
- ADP-FIX-F5 row 504 a proxied upstream answer: 504; then the timer rotates the token → the child row is disposed and a fresh one mounted
- ADP-FIX-F5 broken body a proxied upstream answer: broken body; then the timer rotates the token → the child row is disposed and a fresh one mounted
- ADP-FIX-F5 row 502, then a successful request a proxied upstream answer: 502, then a successful request; then the timer rotates the token → the same child row stays
- ADP-FIX-F5 row 520 (origin error, inside 520–530) a proxied upstream answer: 520 (origin error, inside 520–530); then the timer rotates the token → the child row is disposed and a fresh one mounted
- ADP-FIX-F5 row 530 (origin error, inside 520–530) a proxied upstream answer: 530 (origin error, inside 520–530); then the timer rotates the token → the child row is disposed and a fresh one mounted
- ADP-FIX-F5 row 519 (outside the unreachable set) a proxied upstream answer: 519 (outside the unreachable set); then the timer rotates the token → the same child row stays
- ADP-FIX-F5 row 531 (outside the unreachable set) a proxied upstream answer: 531 (outside the unreachable set); then the timer rotates the token → the same child row stays
- ADP-FIX-F5 row 501 (outside the unreachable set) a proxied upstream answer: 501 (outside the unreachable set); then the timer rotates the token → the same child row stays
- ADP-FIX-F5 row 505 (outside the unreachable set) a proxied upstream answer: 505 (outside the unreachable set); then the timer rotates the token → the same child row stays
- ADP-FIX-F5 row 401 (refresh path) a proxied 401 (once) is recovered by a refresh: not an outage; the same child row stays
- ADP-FIX-F5 row 401, refresh 500 a proxied 401 whose refresh fails (401, refresh 500): the child gets 502; then the timer rotates the token → the child row is mounted again
- ADP-FIX-F5 row 401, refresh 500, then a successful request a proxied 401 whose refresh fails (401, refresh 500, then a successful request): the child gets 502; then the timer rotates the token → the same child row stays
- ADP-FIX-F5 client disconnect the client itself disconnects mid-stream (not an upstream failure); then a rotation: the same child row stays
- ADP-FIX-F6 stall + resume a paused client and a fast 32 MiB upstream: under a quarter is pulled while paused; on resume the whole body arrives in order
- ADP-FIX-F6 disconnect while blocked the paused client disconnects: the upstream body is cancelled; the proxy keeps serving
- ADP-FIX-F6 SSE an SSE response: each frame reaches the client before the upstream writes the next or ends
- ADP-FIX-F7 rotation another process rotates A → B (same expiry, still due) just before N's scheduled refresh, which fails: N's proxy sends B on the next request, with no further file change
- ADP-FIX-F7 removal another process removes the record just before N's scheduled refresh: needs-authorization; the child row is disposed of
- ADP-FIX-F8 two names, mixed case and whitespace upstream Connection: "  x-fbtest-hop-a ,X-FBTEST-HOP-B  ": the named response headers are not forwarded; the others are
- ADP-FIX-F8 with a standard token upstream Connection: "keep-alive, x-fbtest-hop-b": the named response headers are not forwarded; the others are
- ADP-LC-SC-01 fields the ordered settings schema exposes volatile clientMetadataUrl and servers with the required server fields
- ADP-LC-BVA-01 row 1 serverName of 32 characters is accepted, 33 and a space are refused; a missing url is refused
- ADP-LC-SC-02 row 1 DSH's settings service serves the dsh-connector-adapter namespace with both fields
- ADP-LC-ST-01 row 2 [m] → [m, n2] → [n2] → [n2, o3] → []: live updates keep the row and sign-in tool
- ADP-LC-ST-01 row 3 a changed url of the same server is what status() reports
- ADP-LC-EP-01 row 1 clientMetadataUrl unset live: every server needs-configuration; set again: needs-authorization
- ADP-LC-DT-01 row 1 a schema-invalid live list (serverName of 33 characters) is refused by the Loader: the old list stays, the row stays
- ADP-LC-DT-01 row 2 a schema-valid list the adapter refuses (a duplicate serverName) fails the row itself, as at start
- OAC-EP-01 row 1 clientMetadataUrlProblem(absent) is missing
- OAC-EP-01 row 4 clientMetadataUrlProblem(empty) is missing
- OAC-EP-01 row 5 clientMetadataUrlProblem(not a URL) is invalid
- OAC-EP-01 row 6 clientMetadataUrlProblem(http: with a path) is invalid
- OAC-EP-01 row 7 clientMetadataUrlProblem(https: with the root path) is invalid
- OAC-EP-01 row 10 clientMetadataUrlProblem(another scheme) is invalid
- OAC-BVA-01 row 1 clientMetadataUrlProblem(https: with the shortest non-root path) is undefined
- OAC-EP-02 row 2 a non-DSH OAuth server: discovered as is (the library makes no DSH-connector check)
- OAC-EP-02 row 3 the PRM answers 404: OAuthAttemptError code failed
- OAC-EP-02 row 4 the PRM is not JSON: OAuthAttemptError code failed
- OAC-EP-02 row 6 the AS metadata answers 500: OAuthAttemptError code failed
- OAC-ST-01 row 2 Pending → Ended(authorized): one code exchange, the v1 grant committed, the listener closed
- OAC-ST-01 row 3 Pending + callback with a wrong state → Ended(rejected): no code exchange, no record, listener closed
- OAC-ST-01 row 3b Pending + callback with a wrong iss → Ended(rejected): no code exchange, no record, listener closed
- OAC-ST-01 row 3c Pending + callback with no iss (the AS advertises it) → Ended(rejected): no code exchange, no record, listener closed
- OAC-ST-01 row 5 Pending + callback with an OAuth error other than access_denied → Ended(failed): no code exchange, no record, listener closed
- OAC-ST-01 row 4 Pending + access_denied with the right iss → Ended(denied); no record
- OAC-ST-01 row 4b Pending + access_denied with a wrong iss → Ended(rejected) (iss checked on errors too)
- OAC-ST-01 row 9 Pending + session.signal aborts → Ended; begin is cancelled; no record; listener closed
- OAC-DT-01 rule 1 failed = stored, not within the lead → refreshed (rotated, resource sent, no secret)
- OAC-DT-01 rule 2 failed ≠ stored, not within the lead → declined; no request; record unchanged
- OAC-DT-01 rule 5 failed ≠ stored, within the lead → refreshed
- OAC-DT-01 rule 6 no refresh token in the grant → no-refresh-token; no request
- OAC-DT-01 rule 7 invalid_grant (entry disabled) → invalid-grant; the record stays without tokens
- OAC-DT-01 SF-2 two stores on one file (two processes) both report the token failed → one refresh grant in total
- OAC-BVA-02 row 1 E − LEAD − 1 ms: refreshDueInMs is 1 and refresh() declines
- OAC-BVA-02 row 2 E − LEAD: refreshDueInMs is 0 and refresh() refreshes
- OAC-EP-03 row 1 OAUTH_CLIENT is frozen and holds the relayed constants
- OAC-EP-03 row 2–4 accessTokenOf with and without tokens; dropTokens keeps the record without tokens
- OAC-LEAK-01 main no planted value outside .credentials.yaml (0600); the connector token never in it
- OAC-REV-B1 row 1 Pending + `GET //` on the callback → 404; no crash; a later valid callback still completes the attempt
- OAC-REV-B2 row 1 isGrantFor(the grant for this url) is true
- OAC-REV-B2 row 5 isGrantFor(upstream differs only by a trailing slash (exact match)) is false
- OAC-REV-B2 row 6 isGrantFor(no grant) is false
- OAC-REV-S1 row 5 no expiry: refreshDueInMs is undefined
- OAC-REV-S1 row 6 the grant tokens carry issuedAt = now at the exchange; a refresh sets it again
- OAC-REV-S2 row 2 discovery: a short real deadline aborts a stalled PRM request and reports failed
- OAC-REV-S2 row 3 refresh: a stalled token request fails at 30 s; the stored tokens stay
- OAC-REV-S2 row 4 code exchange: a stalled token request ends the attempt failed at 30 s; no grant
- OAC-REV-S4 row 3 after another store refreshed, dropping with the old token keeps the new tokens
- OAC-FIX-F1 rule 1 refresh: own grant, upstream set, failed = stored → refreshed
- OAC-FIX-F1 rule 3 refresh: another upstream, upstream set, timer form within the lead (due) → no-refresh-token; no token request; the record is unchanged
- OAC-FIX-F1 rule 5 refresh: v = 2, upstream set, timer form within the lead (due) → no-refresh-token; no token request; the record is unchanged
- OAC-FIX-F1 rule 6 refresh: another upstream, upstream omitted, failed = stored (as before: no binding check) → refreshed
- OAC-FIX-F1 drop 1 dropTokens with upstream set: own grant, failed = stored (control) → the tokens are dropped
- OAC-FIX-F1 drop 3 dropTokens with upstream set: another upstream, no failed token → the record is unchanged
- OAC-FIX-F1 drop 4 dropTokens with upstream set: v = 2, failed = stored → the record is unchanged
- OAC-FIX-F3 mixed 1 refresh(A, late 401) and refresh(B, stored) overlap, A then B: A declines; B refreshes once to C; RB presented once; the grant is kept
- OAC-FIX-F3 mixed 2 refresh(A, late 401) and refresh(B, stored) overlap, B then A: A declines; B refreshes once to C; RB presented once; the grant is kept
- OAC-FIX-F3 timer 1 timer (not due) then refresh(B) overlap: the 401 caller gets a fresh token; RB presented once
- OAC-FIX-F3 timer 3 timer (due) then refresh(B) overlap: the 401 caller gets a fresh token; RB presented once

### Connector amenities review correction

The retained `PG-LS-UC-02` trajectory now asserts three independent mutations: edit only with membership unchanged, remove only with the prior edit retained, then final removal writing an empty list. Each save verifies exactly one write of the entire expected list. The isolated rc.3 rerun passed all 51 cases in 1.48 s.

### Fishball UI review correction

Retained `ASK-PILE-EP-02` explicitly forbids a visible Permission label; retained `TGT-VIEW-EP-04` checks exact unknown-reason text with no code as well as the coded variants. Three isolated reruns passed (431 executable, 129 browser skips).

### Root bundle review correction

The retained digest case checks adding to a nonempty set, reversed creation order, and name/byte assignment independently. The retained required-options case independently refuses missing `--version` and missing `--dir`. The isolated amended suite passed all 61 cases.

### Instance review correction

The retained `CPU-ST-POLL running → staged` now checks 2–5 reads in 3,500 fake ms while the job is active, before its existing progress, staged and no-further-read checks. Both active cadence cases pass in isolation. The earlier normal-concurrency package run passed 1,122 tests (34.91 s). One amended rerun stalled; a fresh bounded serial run of the exact amended package passed all 1,122 tests (258.03 s TAP duration, not comparable to the normal-concurrency baseline). Also removed unreferenced internal `safeSyncProfile`; active `unsafeProfileReason` is unchanged.

### Fishball Core

Scope: chore/slim, only core/tests and private core/src/targets/keys.js. No commit or index changes. No other workspace or release integration ran. Default-isolation package run on Node 24.22.2 and lab SDK 0.2.2-rc.3; browser overrides point to missing paths, and runner homes and npm/XDG config are separate private temp dirs.

#### Counts

- Step 1 package baseline: 18 entries, TAP 2,003 (2,001 pass, 1 fail, 1 skip); wall 489.67s.
- Registration audit (counts exclude nested cases): 1,891 → 1,272, removes 619 (32.73%; keeps 67.27%). Below the ~50% reduction target: I did not cut additional distinct recovery, cross-target ownership, permission, or scope contracts merely to reach a quota. Persona remains unchanged.
- Test/support LOC (same tracked physical source basis): 28,196 → 25,730 (−2,466); production-tool LOC 14,917 → 14,896 (−21); entries 18 → 18.
- Full final TAP: 2,003 → 1,361 total; 2,002 → 1,360 executable (−642, 32.07%); 1,360 passed, 0 failed, 1 unchanged skip, exit 0. Wall 566.51s versus 489.67s baseline; these single observations do not show a wall-time improvement.
- Existing baseline failure: MGR-QUESTION two queued singleton answers: returned-question list missed branch. Before edits, an isolated restart-focused run (8 cases) passed that case and all seven other clean restart rows; not reproducible in the focused baseline. The retained restart case now waits for both observable returned answers before checking the original assertions.
- Only production change removes internal, unreferenced, non-export-map tupleOfHandle and handleFor and their decoder-only constants. keyOf and handleOf untouched; an independent test oracle was not used to justify deleting public encoding.

| Core test entry | Before | After | Removed |
|---|---:|---:|---:|
| asks.test.mjs | 135 | 113 | 22 |
| bridge.test.mjs | 70 | 45 | 25 |
| child-plugins.test.mjs | 12 | 8 | 4 |
| contracts.test.mjs | 196 | 130 | 66 |
| events.test.mjs | 167 | 109 | 58 |
| identity.test.mjs | 91 | 59 | 32 |
| link-save.test.mjs | 167 | 119 | 48 |
| link.test.mjs | 74 | 54 | 20 |
| manager.test.mjs | 256 | 211 | 45 |
| message-user.test.mjs | 16 | 13 | 3 |
| package.test.mjs | 8 | 8 | 0 |
| pending-request-wake.test.mjs | 8 | 8 | 0 |
| persona.test.mjs | 30 | 30 | 0 |
| settings.test.mjs | 157 | 110 | 47 |
| skills.test.mjs | 178 | 68 | 110 |
| start-panels.test.mjs | 3 | 3 | 0 |
| status.test.mjs | 84 | 46 | 38 |
| wire.test.mjs | 239 | 138 | 101 |

#### Retained black-box witnesses (by entry)

- asks.test.mjs: NOTICE-ST-05 returned answers do not re-notify; NOTICE-DT-01 destination and connected-state rules; NOTICE-BVA-02 exact character cap; ASKQ-UC-02 stream/POST, ASKQ-DT-01 HTTP mapping; HR approval/prompt binding and spent/returned state.
- bridge.test.mjs: F-FACADE contribution dispatch, naming/list change and refusal order; X19 refusal, X12 scope, attached image cap, malformed format, integrity and passthrough.
- child-plugins.test.mjs: CP-R1-02 hosted, CP-R1-07 near-match, CP-R1-08 standalone without profile, CP-R1-09 one exclusive active row.
- contracts.test.mjs: K3a-MCP independent connector wire constants; route/callback contract; absence of removed asks seam; no-secret reachable fields; K3a-MULTI-DT-03 adversarial tuple isolation; K3a-MULTI-SEC endpoint epoch and untrusted framing.
- events.test.mjs: WAKE-EVT-BVA-02 19 and 21 exercise threshold/rollover; silent events do not count, reset or wake; user turn merge and epoch fencing; EVT recovery distinguishes offered/accepted/admitted/discarded, failed persistence and late handler completion; TURN-OBSERVER isolated.
- identity.test.mjs: AUTH / NAME main paths retained along with confirmation, token revocation, restart, ID-length ceilings, cross-target scoping and clear-name.
- link-save.test.mjs: REM-UC/REM-ST hosted/Connect success and restart, refused refs, stale grants and callback state, same-origin epoch retirement, token refresh and disclosure; X-11 both discovery steps, exchange and refresh retain redirect traps.
- link.test.mjs: F-LINK origin-bound secrets; REM-UC-02 down/restore; RFIX-F03 pagination and fencing; RFIX-F04 runtime refusal; SDK import failure/recovery.
- manager.test.mjs: All three MGR-QUESTION clean restart trajectories and all batch/separate-send MGR-MERGED restart rows. RFIX-F08 restart pending and owner teardown, MGR-REM-ST persisted and overdue reminders, RFIX2 exact create/update byte edge and full-store missed reminder; manager resumes same id (MGR-SET-ST-02 and WIRE-SYS).
- message-user.test.mjs: Manager-facing tool description; real DSH validation, whitespace suppression and success; persona user-visible delivery convention.
- settings.test.mjs: Settings writes to correct target/path; confirmation, failed-write retention, operation/reads fenced after unmount; model catalogue and effort, wake bounds, locale consumer and high-risk guard.
- skills.test.mjs: UC-25 main/worker isolation, create/update/remove and fault boundaries; EP-21 invalid packs/encoding and traversal; DT symlink file/directory, remove extra files; BVA native-loadable accepted labels; ST catalogue and restart/disposal, failed-then-successful refresh.
- status.test.mjs: Exact snapshot, no secrets, precedence and action controls, brand, disposal and stable change notifications.
- wire.test.mjs: Real core composition, same manager across restart, no direct routing, wake sys flow, same event id across two targets, credential restart and drain fencing; running session feed/list, polling, page-watch and waiting, malformed data and late-generation rejection.

#### Exact removed top-level records

Each item is an original registered case name; source loc is the nearest original registration call site, which may be a shared table/helper. Name boundary cases SK-BVA-12-01/02/04/07/08/10/15 kept the same IDs with shorter titles and are not listed here.

### asks.test.mjs

- asks/notices.mjs:40 — NOTICE-BVA-01 row 1 question(s), two connected targets [DSH 0.2.2-rc.3] one ask_user call with 1 question(s) → exactly one notice per destination: the single title
- asks/notices.mjs:40 — NOTICE-BVA-01 row 2 question(s), two connected targets [DSH 0.2.2-rc.3] one ask_user call with 2 question(s) → exactly one notice per destination: "Fishball: 2 questions need your answer"
- asks/notices.mjs:40 — NOTICE-ST-03 withdrawn then new [DSH 0.2.2-rc.3] a row announced, then withdrawn (panel empty), then a different new question → announced
- asks/notices.mjs:40 — NOTICE-EP-04 ASK_NOTICE [DSH 0.2.2-rc.3] src/asks/constants.js ASK_NOTICE: tool embed-ui.notify, important true, single/several forms, maxChars 4000, ellipsis …
- asks/cases.mjs:32 — ASKQ-EP-02 {handle, choice: allow} [DSH 0.2.2-rc.3] POST answer {handle, choice: allow} → 400 {ok: false, code: invalid-arguments}; an open card stays pending
- asks/cases.mjs:32 — ASKQ-EP-02 {choice} alone [DSH 0.2.2-rc.3] POST answer {choice} alone → 400 {ok: false, code: invalid-arguments}; an open card stays pending
- asks/cases.mjs:32 — ASKQ-EP-02 {cardId: 7} [DSH 0.2.2-rc.3] POST answer {cardId: 7} → 400 {ok: false, code: invalid-arguments}; an open card stays pending
- asks/cases.mjs:32 — ASKQ-EP-02 {cards} not an array [DSH 0.2.2-rc.3] POST answer {cards} not an array → 400 {ok: false, code: invalid-arguments}; an open card stays pending
- asks/cases.mjs:32 — ASKQ-EP-02 {cards: [{answers}]} without cardId [DSH 0.2.2-rc.3] POST answer {cards: [{answers}]} without cardId → 400 {ok: false, code: invalid-arguments}; an open card stays pending
- asks/cases.mjs:32 — ASKQ-EP-02 {} [DSH 0.2.2-rc.3] POST answer {} → 400 {ok: false, code: invalid-arguments}; an open card stays pending
- asks/cases.mjs:32 — ASKQ-EP-02 null [DSH 0.2.2-rc.3] POST answer null → 400 {ok: false, code: invalid-arguments}; an open card stays pending
- asks/cases.mjs:32 — ASKQ-EP-02 an array [DSH 0.2.2-rc.3] POST answer an array → 400 {ok: false, code: invalid-arguments}; an open card stays pending
- asks/cases.mjs:32 — ASKQ-DT-01 unknown-target [DSH 0.2.2-rc.3] the question service answers {"ok":false,"code":"unknown-target"} → HTTP 404 with that body
- asks/cases.mjs:32 — ASKQ-DT-01 invalid-arguments [DSH 0.2.2-rc.3] the question service answers {"ok":false,"code":"invalid-arguments"} → HTTP 400 with that body
- asks/cases.mjs:32 — ASKQ-DT-01 already-settled [DSH 0.2.2-rc.3] the question service answers {"ok":false,"code":"already-settled"} → HTTP 409 with that body
- asks/high-risk.mjs:46 — HR-BIND-EP-01 request null [DSH 0.2.2-rc.3] ask_user with request null → refused naming "questions[1].request: must be {sessionId, requestId}, both non-empty strings…"; nothing is filed
- asks/high-risk.mjs:46 — HR-BIND-EP-01 requestId missing [DSH 0.2.2-rc.3] ask_user with requestId missing → refused naming "questions[1].request: must be {sessionId, requestId}, both non-empty strings…"; nothing is filed
- asks/high-risk.mjs:46 — HR-BIND-EP-01 requestId blank [DSH 0.2.2-rc.3] ask_user with requestId blank → refused naming "questions[1].request: must be {sessionId, requestId}, both non-empty strings…"; nothing is filed
- asks/high-risk.mjs:46 — HR-BIND-EP-01 requestId a number [DSH 0.2.2-rc.3] ask_user with requestId a number → refused naming "questions[1].request: must be {sessionId, requestId}, both non-empty strings…"; nothing is filed
- asks/high-risk.mjs:46 — HR-BIND-EP-01 request with no options at all [DSH 0.2.2-rc.3] ask_user with request with no options at all → refused naming "questions[1].options: needs exactly one option with approve: true…"; nothing is filed
- asks/high-risk.mjs:46 — HR-APPROVE-DT-01 skipped [DSH 0.2.2-rc.3] a reply (skipped) → useApproval user-approval-not-given
- asks/high-risk.mjs:46 — HR-APPROVE-DT-01 custom text only [DSH 0.2.2-rc.3] a reply (custom text only) → useApproval user-approval-not-given

### bridge.test.mjs

- bridge/rfix.mjs:120 — RFIX-F13-DT-01 non-canonical base64 (url alphabet) [DSH 0.2.2-rc.3] non-canonical base64 (url alphabet) → a text block saying the image is unavailable; no base64; nothing saved
- bridge/rfix.mjs:120 — RFIX-F13-DT-01 decoded size ≠ total (one more) [DSH 0.2.2-rc.3] decoded size ≠ total (one more) → a text block saying the image is unavailable; no base64; nothing saved
- bridge/cases.mjs:99 — EXT-UC-02 A3 (other registration) [DSH 0.2.2-rc.3] a registration for other types (permission, settlement, retirement) never sees a contributed event; Fishball does
- bridge/cases.mjs:117 — EXT-UC-02 post (one wake) [DSH 0.2.2-rc.3] one contributed event wakes Fishball for one turn, and a second delivery of the same eventId wakes none
- bridge/cases.mjs:136 — EXT-UC-02 A3 (present: message) [DSH 0.2.2-rc.3] present(event) is one text block whose header names the type message
- bridge/cases.mjs:136 — EXT-UC-02 A3 (present: notice) [DSH 0.2.2-rc.3] present(event) is one text block whose header names the type notice
- bridge/cases.mjs:152 — EXT-UC-04 A1 [DSH 0.2.2-rc.3] without embed-UI at the target, core's attention.signal answers unsupported-operation and sends no attention call
- bridge/cases.mjs:180 — EXT-UC-04 A1 (DT) rule 1 [DSH 0.2.2-rc.3] tool absent, link up, important true → unsupported-operation
- bridge/cases.mjs:180 — EXT-UC-04 A1 (DT) rule 2 [DSH 0.2.2-rc.3] tool absent, link up, important false → unsupported-operation
- bridge/cases.mjs:180 — EXT-UC-04 A1 (DT) rule 5 [DSH 0.2.2-rc.3] tool listed, link up, important false → accepted
- bridge/cases.mjs:180 — EXT-UC-04 A1 (DT) rule 6 [DSH 0.2.2-rc.3] tool listed, link down, important true → disconnected
- bridge/cases.mjs:242 — F-FACADE EP embed-UI only (E4 seen by F) [DSH 0.2.2-rc.3] C lists only embed-UI's tools: embed-ui.attention.signal and embed-ui.attention.state are offered (R-UI-08, R-EXT-13)
- bridge/cases.mjs:248 — F-FACADE EP names (Q-8) [DSH 0.2.2-rc.3] core tools keep their names and every contributed `<ns>.<name>` is offered as `<ns>__<name>`; none starts with mcp__ (Fishball 2026-11-15)
- bridge/cases.mjs:284 — F-FACADE EP refused name (over 64 (65)) [DSH 0.2.2-rc.3] fbtest-bva-ns1.aaaaaaaaaaaaaaaaaaaaaaa.aaaaaaaaaaaaaaaaaaaaaaaa is not offered, the other tools are, and it is logged once
- bridge/cases.mjs:321 — F-FACADE EP call (core tool, link down) [DSH 0.2.2-rc.3] a call while the link is down answers disconnected and nothing reaches the connector
- bridge/cases.mjs:321 — F-FACADE EP call (contributed tool, link down) [DSH 0.2.2-rc.3] a call while the link is down answers disconnected and nothing reaches the connector
- bridge/cases.mjs:368 — F-FACADE DT (order) rule 4 (session_message) [DSH 0.2.2-rc.3] the X19 gate passes session.message: the call reaches the connector
- bridge/cases.mjs:368 — F-FACADE DT (order) rule 4 (session_redirect) [DSH 0.2.2-rc.3] the X19 gate passes session.redirect: the call reaches the connector
- bridge/cases.mjs:419 — F-FACADE ST list_changed (all contributed gone) [DSH 0.2.2-rc.3] C withdraws every contributed tool: only core tools are offered
- bridge/cases.mjs:430 — F-FACADE BVA count 0 [DSH 0.2.2-rc.3] the contributed-tool count is 0 when C lists 0 contributed tool(s)
- bridge/cases.mjs:430 — F-FACADE BVA count n [DSH 0.2.2-rc.3] the contributed-tool count is 4 when C lists 4 contributed tool(s)
- bridge/cases.mjs:458 — K2-AMEND-1 (F-FACADE) EP 1 (constants) [DSH 0.2.2-rc.3] the bridge's MODEL_NAME.dot and .separator equal K2's EXTERNAL_NAME.replaced and .replacement
- bridge/cases.mjs:458 — K2-AMEND-1 (F-FACADE) EP 2 (mapping) [DSH 0.2.2-rc.3] modelNameOf replaces every dot: ns.tool → ns__tool, embed-ui.attention.signal → embed-ui__attention__signal, fbtest-x.a.b.c → fbtest-x__a__b__c
- bridge/cases.mjs:458 — K2-AMEND-1 (F-FACADE) EP 3 (core names) [DSH 0.2.2-rc.3] modelNameOf leaves every K1 core tool name unchanged
- bridge/cases.mjs:458 — K2-AMEND-1 (F-FACADE) static [DSH 0.2.2-rc.3] the bridge source restates no `__` string literal: the mapping is imported from K2 (constants defined once)

### child-plugins.test.mjs

- child-plugins/cases.mjs:82 — CP-R1-03 mode [DSH 0.2.2-rc.3] an overlay inserting only an unrelated row
- child-plugins/cases.mjs:82 — CP-R1-04 mode [DSH 0.2.2-rc.3] the child row among other inserted rows
- child-plugins/cases.mjs:82 — CP-R1-06 mode [DSH 0.2.2-rc.3] an overlay file with no patch
- child-plugins/cases.mjs:93 — CP-R1-08 no profileContext [DSH 0.2.2-rc.3] a context outside a dsh-launched profile is standalone

### contracts.test.mjs

- contracts/k3a-cases.mjs:69 — K3a-ARCH self-check [DSH 0.2.2-rc.3] specifier "dsh-agent-connector" → DSH side
- contracts/k3a-cases.mjs:69 — K3a-ARCH self-check [DSH 0.2.2-rc.3] specifier "dsh-agent-connector/mcp-schema" → DSH side
- contracts/k3a-cases.mjs:69 — K3a-ARCH self-check [DSH 0.2.2-rc.3] specifier "dsh-connector-ui" → DSH side
- contracts/k3a-cases.mjs:69 — K3a-ARCH self-check [DSH 0.2.2-rc.3] specifier "dsh-instance/child" → DSH side
- contracts/k3a-cases.mjs:69 — K3a-ARCH self-check [DSH 0.2.2-rc.3] specifier "dsh-connector-adapter" → DSH side
- contracts/k3a-cases.mjs:69 — K3a-ARCH self-check [DSH 0.2.2-rc.3] specifier "dsh-connector-shared/redact" → DSH side
- contracts/k3a-cases.mjs:69 — K3a-ARCH self-check [DSH 0.2.2-rc.3] specifier "dsh-connectors" → not DSH side
- contracts/k3a-cases.mjs:69 — K3a-ARCH self-check [DSH 0.2.2-rc.3] specifier "dsh-instance-child" → not DSH side
- contracts/k3a-cases.mjs:69 — K3a-ARCH self-check [DSH 0.2.2-rc.3] specifier "fishball-shared" → not DSH side
- contracts/k3a-cases.mjs:69 — K3a-ARCH self-check [DSH 0.2.2-rc.3] specifier "@deepseek-ai/dsh-credentials" → not DSH side
- contracts/k3a-cases.mjs:69 — K3a-ARCH self-check [DSH 0.2.2-rc.3] specifier "./events" → not DSH side
- contracts/k3a-cases.mjs:200 — K3a-META resource [DSH 0.2.2-rc.3] protected-resource metadata: resource path is MCP.paths.mcp; authorization_servers[0] path is MCP.paths.issuer; scopes_supported holds MCP.scope.full
- contracts/k3a-cases.mjs:206 — K3a-META well-known [DSH 0.2.2-rc.3] the two well-known URLs are origin + prefix + MCP / issuer path, from core's copy
- contracts/k3a-cases.mjs:211 — K3a-META issuer [DSH 0.2.2-rc.3] AS metadata: issuer path is MCP.paths.issuer; token_endpoint path is MCP.paths.token
- contracts/k3a-cases.mjs:216 — K3a-META authorize [DSH 0.2.2-rc.3] AS metadata: authorization_endpoint is the approval origin + MCP.paths.authorize
- contracts/k3a-cases.mjs:220 — K3a-META scopes [DSH 0.2.2-rc.3] AS metadata: scopes_supported is exactly MCP.scope's values
- contracts/k3a-cases.mjs:224 — K3a-META grants [DSH 0.2.2-rc.3] AS metadata: grant_types_supported is exactly MCP.oauth.grant's values
- contracts/k3a-cases.mjs:228 — K3a-META response [DSH 0.2.2-rc.3] AS metadata: response_types_supported holds MCP.oauth.responseType; code_challenge_methods_supported holds MCP.oauth.pkceMethod
- contracts/k3a-cases.mjs:233 — K3a-META auth methods [DSH 0.2.2-rc.3] AS metadata: token_endpoint_auth_methods_supported holds every MCP.oauth.clientAuth value
- contracts/k3a-cases.mjs:240 — K3a-NAMES paths [DSH 0.2.2-rc.3] core's MCP endpoint, issuer and token paths are /api/agent/mcp, /api/agent/oauth, /api/agent/oauth/token
- contracts/k3a-cases.mjs:244 — K3a-NAMES well-known [DSH 0.2.2-rc.3] the well-known metadata paths are the §1.0c ones
- contracts/k3a-cases.mjs:249 — K3a-NAMES scope [DSH 0.2.2-rc.3] scopes are agent and agent:pair
- contracts/k3a-cases.mjs:253 — K3a-NAMES events [DSH 0.2.2-rc.3] the event resource is agent-events at dsh-agent://events
- contracts/k3a-cases.mjs:257 — K3a-NAMES old word [DSH 0.2.2-rc.3] no DSH-side wire name core copies (paths, scope, events, tools, OAuth) says "fishball"
- contracts/k3a-cases.mjs:294 — K3a-DECL LinkState [DSH 0.2.2-rc.3] the declared LinkState union equals the constants object's values
- contracts/k3a-cases.mjs:54 — K3a-HOST ref valid [DSH 0.2.2-rc.3] the SDK's reference grammar accepts the published reference: isCredentialRefName true, credentialRef returns it
- contracts/k3a-cases.mjs:54 — K3a-HOST ref invalid (boundary) [DSH 0.2.2-rc.3] the user's first spelling dsh-agent-token is refused by the SDK (why the reference is DSH_AGENT_TOKEN)
- contracts/k3a-cases.mjs:54 — K3a-HOST record kind [DSH 0.2.2-rc.3] the saved record kind is one of the SDK's CredentialRecord kinds
- contracts/k3a-cases.mjs:54 — K3a-HOST presence [DSH 0.2.2-rc.3] presence is answered by DSH alone: the SDK declares describe(ref) and describeRecord(key), both with `configured`
- contracts/k3a-cases.mjs:362 — K3a-HOST setting row (boundary) [DSH 0.2.2-rc.3] dsh-instance IS a guarded row, so the setting row must differ from it
- contracts/k3a-cases.mjs:393 — K3a-CONNECT begin → authorized [DSH 0.2.2-rc.3] ConnectBegin has the authorized branch with no other field
- contracts/k3a-cases.mjs:393 — K3a-CONNECT begin → approval-url [DSH 0.2.2-rc.3] ConnectBegin has the approval-url branch with url
- contracts/k3a-cases.mjs:393 — K3a-CONNECT begin → needs-configuration [DSH 0.2.2-rc.3] ConnectBegin has the needs-configuration branch with code
- contracts/k3a-cases.mjs:433 — K3a-UI moved [DSH 0.2.2-rc.3] core's constants no longer export UI_SEAM (one owner of the seam's words)
- contracts/k3a-cases.mjs:464 — K3a-UI targets [DSH 0.2.2-rc.3] ui.targets.remove names the target first: (targetId: TargetId, …)
- contracts/k3a-cases.mjs:464 — K3a-UI targets [DSH 0.2.2-rc.3] ui.targets.setUrl names the target first: (targetId: TargetId, …)
- contracts/k3a-cases.mjs:464 — K3a-UI targets [DSH 0.2.2-rc.3] ui.targets.begin names the target first: (targetId: TargetId, …)
- contracts/k3a-cases.mjs:464 — K3a-UI targets [DSH 0.2.2-rc.3] ui.targets.cancel names the target first: (targetId: TargetId, …)
- contracts/k3a-cases.mjs:464 — K3a-UI targets [DSH 0.2.2-rc.3] ui.targets.retry names the target first: (targetId: TargetId, …)
- contracts/k3a-cases.mjs:464 — K3a-UI targets [DSH 0.2.2-rc.3] ui.targets.choose names the target first: (targetId: TargetId, …)
- contracts/k3a-cases.mjs:472 — K3a-UI no secret [DSH 0.2.2-rc.3] exemption self-check: each exempted path is exactly a reachable path today; a secret-like name anywhere else (or below an exempted path) is still caught
- contracts/k3a-cases.mjs:478 — K3a-UI no secret [DSH 0.2.2-rc.3] secret-name detector self-check: token, accessToken, refreshToken, credential, codeVerifier, authProvider are caught; state, url, code are not
- contracts/targets-cases.mjs:100 — K3a-MULTI-EP-01 formats [DSH 0.2.2-rc.3] id and epoch prefixes differ; the alphabet is 32 distinct lowercase segment characters
- contracts/targets-cases.mjs:108 — K3a-MULTI-EP-01 kinds [DSH 0.2.2-rc.3] the key kinds are exactly event and session, distinct (approval removed, NO-DIRECT-TO-USER part 2)
- contracts/targets-cases.mjs:113 — K3a-MULTI-BVA-01 duplicate [DSH 0.2.2-rc.3] the duplicate suffix is " (" + n + ")" from n = 2: open and close differ, firstSuffix is an integer ≥ 2
- contracts/k3a-cases.mjs:54 — K3a-MULTI-DT-01 SDK segments [DSH 0.2.2-rc.3] the SDK accepts every sample id and epoch as a credential-key segment
- contracts/targets-cases.mjs:141 — K3a-MULTI-EP-02 records [DSH 0.2.2-rc.3] the per-target records are fishball-core/token-<id>-<epoch> and fishball-core/connect-<id>-<epoch>
- contracts/targets-cases.mjs:195 — K3a-MULTI-BVA-03 budget [DSH 0.2.2-rc.3] prefix + readable 16 + separators + 12 hex leave ≥ 1 character for the facade inside 64; the digest fits SHA-256
- contracts/targets-cases.mjs:200 — K3a-MULTI-BVA-03 allowed [DSH 0.2.2-rc.3] TOOL allowed accepts 1 and 64 characters of [A-Za-z0-9_-], refuses 65 and spaces, dots, Unicode, empty
- contracts/targets-cases.mjs:218 — K3a-MULTI-EP-04 fallback [DSH 0.2.2-rc.3] names with nothing ASCII left, and null (Q01), read as the fallback dsh
- contracts/k3a-cases.mjs:54 — K3a-MULTI-DT-01 SDK parent grant [DSH 0.2.2-rc.3] the SDK parses the parent's grant record keys with scope fishball-core
- contracts/targets-cases.mjs:278 — K3a-MULTI-EP-08 README Status snapshot [DSH 0.2.2-rc.3] the core contracts README has one "Status snapshot" row stating its frozen contract
- contracts/targets-cases.mjs:278 — K3a-MULTI-EP-08 README Hosted signal [DSH 0.2.2-rc.3] the core contracts README has one "Hosted signal" row stating its frozen contract
- contracts/targets-cases.mjs:278 — K3a-MULTI-EP-08 README HTTP [DSH 0.2.2-rc.3] the core contracts README has one "HTTP" row stating its frozen contract
- contracts/targets-cases.mjs:287 — K3a-MULTI-EP-08 README mutant albatross [DSH 0.2.2-rc.3] the status contract rejects an in-memory mutation of the documented cell
- contracts/targets-cases.mjs:287 — K3a-MULTI-EP-08 README mutant wrong [DSH 0.2.2-rc.3] the status contract rejects an in-memory mutation of the documented cell
- contracts/targets-cases.mjs:287 — K3a-MULTI-EP-08 README mutant unrelated suffix [DSH 0.2.2-rc.3] the status contract rejects an in-memory mutation of the documented cell
- contracts/targets-cases.mjs:287 — K3a-MULTI-EP-08 README mutant unescaped pipe [DSH 0.2.2-rc.3] the status contract rejects an in-memory mutation of the documented cell
- contracts/targets-cases.mjs:325 — K3a-MULTI-EP-05 action routes [DSH 0.2.2-rc.3] every POST action route is under /api/fishball/targets/, one segment, unique, and the method is POST
- contracts/targets-cases.mjs:332 — K3a-MULTI-EP-05 list route [DSH 0.2.2-rc.3] the list route is exactly /api/fishball/targets, read with GET (≠ the actions' POST), and differs from every action route
- contracts/targets-cases.mjs:340 — K3a-MULTI-EP-05 http [DSH 0.2.2-rc.3] SEAM_TARGETS.http statuses are distinct; ok, badRequest, notFound and unavailable equal K1 HTTP_STATUS; unavailableCode is not a K1 refusal
- contracts/targets-cases.mjs:353 — K3a-MULTI-EP-05 words [DSH 0.2.2-rc.3] state, kind, identity, placeholder, refusal and ask words are each distinct within their group
- contracts/targets-cases.mjs:358 — K3a-MULTI-EP-05 refusals new [DSH 0.2.2-rc.3] no target refusal word is already a K1 / K2 / K3a word (connector, tools, LINK, CONNECT, MCP, SEAM_STATUS)
- contracts/multi-security-cases.mjs:101 — K3a-MULTI-SEC-DT normative framing example [DSH 0.2.2-rc.3] the executable usage example frames only JSON toolSource with a fresh local marker, followed by the trusted facade
- contracts/managed-ask-cases.mjs:34 — K3a-ASK removed declarations [DSH 0.2.2-rc.3] no contract file declares ManagedAskCard, ManagedAskAnswer, ManagedQuestionAnswer, PlanReviewAnswer, AskCard, AskCardAnswer
- contracts/managed-ask-cases.mjs:37 — K3a-ASK no ui.asks [DSH 0.2.2-rc.3] FishballUi has no asks member (the permission cards are removed, R2)

### events.test.mjs

- events/batch.mjs:33 — WAKE-EVT-BVA-01 restart at window − 1 ms [DSH 0.2.2-rc.3] a second event 9.999 s after the first restarts the window: nothing at the first event's 10 s, both at 9.999 s + 10 s
- events/batch.mjs:33 — WAKE-EVT-BVA-02 row 20 [DSH 0.2.2-rc.3] 20 wake events: flushed at once (the clock never moves) in one delivery holding all 20 and the warning naming 20
- events/batch.mjs:33 — WAKE-EVT-DT-02 wake buffered [DSH 0.2.2-rc.3] the user writes while wake buffered events wait: the timer is cleared, ONE turn and one model step hold the user's message and every buffered event; no turn later
- events/batch.mjs:33 — WAKE-EVT-DT-02 nothing buffered (control) [DSH 0.2.2-rc.3] the user writes with nothing buffered: one turn, no core delivery, nothing later
- events/cases.mjs:44 — EVT-UC-02 main [DSH 0.2.2-rc.3] a contributed:demo.ping is accepted by X, acked after accept, no Fishball turn, not in context, logged
- events/cases.mjs:44 — EVT-UC-02 A1 [DSH 0.2.2-rc.3] a message with no registration starts exactly one Fishball turn
- events/cases.mjs:44 — EVT-UC-02 A3 [DSH 0.2.2-rc.3] a message during a Fishball turn is held and becomes exactly one new turn after it
- events/cases.mjs:44 — EVT-UC-02 E1 [DSH 0.2.2-rc.3] X throws before accept: Fishball once, X does not see it again
- events/cases.mjs:44 — EVT-UC-02 E1a [DSH 0.2.2-rc.3] X throws after accept with no commit: Fishball once
- events/cases.mjs:44 — EVT-UC-02 E1b [DSH 0.2.2-rc.3] restart with X's record open and X up: offered to X again with the same eventId, no Fishball wake [crash]
- events/cases.mjs:44 — EVT-UC-02 E1b (plugin off) [DSH 0.2.2-rc.3] restart with X's record open and X off: Fishball once [crash]
- events/cases.mjs:44 — EVT-UC-02 E2 [DSH 0.2.2-rc.3] crash after acceptance, before the ack: the replay is dropped, exactly one wake in total [crash]
- events/cases.mjs:44 — EVT-UC-02 E2a [DSH 0.2.2-rc.3] crash during the Fishball turn: no second turn, no notice turn; DSH's crash notice on the turn [crash]
- events/cases.mjs:44 — EVT-UC-02 E3 [DSH 0.2.2-rc.3] event arrives while Fishball is busy, the user stops the turn cleanly: delivered as the next turn
- events/cases.mjs:44 — EVT-UC-02 E4 [DSH 0.2.2-rc.3] the user stops the turn that claimed the event before admission: discarded (acked, no retry, no wake)
- events/cases.mjs:44 — EVT-UC-02 post [DSH 0.2.2-rc.3] each event is handled once by one side and acked once
- events/cases.mjs:44 — EVT-UC-03 main (dispose) [DSH 0.2.2-rc.3] the returned dispose is a function; calling it stops matching
- events/cases.mjs:44 — EVT-UC-03 post [DSH 0.2.2-rc.3] priority defaults to 0: a later registration at priority 0 ties with one registered without priority
- events/cases.mjs:44 — EVT-EP-03 row 1 [DSH 0.2.2-rc.3] no registration for the type → Fishball, exactly one turn
- events/cases.mjs:44 — EVT-EP-03 row 2 [DSH 0.2.2-rc.3] registration for the type, filter true → interceptor, no turn
- events/cases.mjs:44 — EVT-EP-05 row 1 [DSH 0.2.2-rc.3] Fishball's next turn holds nothing about an event an interceptor handled alone
- events/cases.mjs:44 — EVT-EP-05 row 5 [DSH 0.2.2-rc.3] after release(toFishball) the event appears in Fishball's context once, as the released event
- events/cases.mjs:44 — EVT-DT-02 row 3 [DSH 0.2.2-rc.3] R1 has the higher priority → R1
- events/cases.mjs:44 — EVT-DT-02 row 6 [DSH 0.2.2-rc.3] both filters false → Fishball
- events/cases.mjs:44 — EVT-DT-03 row 1 [DSH 0.2.2-rc.3] Fishball accepted, no crash: acked after acceptance, one turn
- events/cases.mjs:44 — EVT-DT-03 row 4 [DSH 0.2.2-rc.3] interceptor accepted, no crash: acked after acceptance, no Fishball turn
- events/cases.mjs:44 — EVT-DT-03 row 6 [DSH 0.2.2-rc.3] Fishball busy: acked after acceptance; one turn as the next turn once idle; nothing in the running turn
- events/cases.mjs:44 — EVT-DT-03 row 7 [DSH 0.2.2-rc.3] Fishball busy, the user stops the running turn cleanly: one turn as the next turn; not lost
- events/cases.mjs:44 — EVT-DT-03 row 8 [DSH 0.2.2-rc.3] accept resolved, crash before the handler settles: re-offered to the same plugin (dedupe), no turn [crash]
- events/cases.mjs:44 — EVT-DT-03 row 8 (plugin off) [DSH 0.2.2-rc.3] accept resolved, crash, plugin off at restart: Fishball once [crash]
- events/cases.mjs:44 — EVT-DT-03 row 9 [DSH 0.2.2-rc.3] admitted by followup, turn started, crash: one turn; no new turn, re-delivery or notice turn after restart [crash]
- events/cases.mjs:44 — EVT-DT-04 row 1 [DSH 0.2.2-rc.3] not accepted, handler throws → Fishball once
- events/cases.mjs:44 — EVT-DT-04 row 1 (rejects) [DSH 0.2.2-rc.3] not accepted, handler rejects → Fishball once
- events/cases.mjs:44 — EVT-DT-04 row 2 [DSH 0.2.2-rc.3] not accepted, plugin off / disposed while offered → Fishball once
- events/cases.mjs:44 — EVT-DT-04 row 3 [DSH 0.2.2-rc.3] accepted, no commit, handler throws → Fishball once
- events/cases.mjs:44 — EVT-DT-04 row 6 (disconnected) [DSH 0.2.2-rc.3] send answers disconnected → Fishball once
- events/cases.mjs:44 — EVT-ST-02 row 1 [DSH 0.2.2-rc.3] Polled → ledger record → Recorded: a polled event is recorded before any receiver sees it (no lost event on a later failure)
- events/cases.mjs:44 — EVT-ST-02 row 2 [DSH 0.2.2-rc.3] Recorded → match found → OfferedTo(R)
- events/cases.mjs:44 — EVT-ST-02 row 3 [DSH 0.2.2-rc.3] Recorded → no match → ToFishball
- events/cases.mjs:44 — EVT-ST-02 row 5 [DSH 0.2.2-rc.3] OfferedTo(R) → throw before accept → ToFishball once
- events/cases.mjs:44 — EVT-ST-02 row 5a [DSH 0.2.2-rc.3] Open(R), no commit begun → throw → ToFishball once
- events/cases.mjs:44 — EVT-ST-02 row 5d [DSH 0.2.2-rc.3] Open(R) or Committing(R) → handler settles → Closed(R): log only, nothing in any context
- events/cases.mjs:44 — EVT-ST-02 row 7 [DSH 0.2.2-rc.3] ToFishball → durable acceptance → AcceptedBy(Fishball) → in the delivery list → ack
- events/cases.mjs:44 — EVT-ST-02 row 10 [DSH 0.2.2-rc.3] AcceptedBy(Fishball), agent fully idle → runMaintenance → Admitted → one turn
- events/cases.mjs:44 — EVT-ST-02 row 11 [DSH 0.2.2-rc.3] AcceptedBy(Fishball), agent busy → the turn ends, nothing queued → Admitted as the next turn
- events/cases.mjs:44 — EVT-ST-02 row 11a [DSH 0.2.2-rc.3] Admitted, turn running → crash → Done (interrupted): no re-wake after restart [crash]
- events/cases.mjs:44 — EVT-ST-02 row 12 [DSH 0.2.2-rc.3] AcceptedBy(Fishball), not admitted → the user stops the Fishball turn → Discarded: acked, no retry, no wake; offers stay live
- events/cases.mjs:44 — EVT-ST-02 row 9 [DSH 0.2.2-rc.3] Closed(R) → R's plugin then fails → Closed(R): never re-dispatched
- events/cases.mjs:44 — EVT-ST-02 row 10a (decision 2026-11-14 3, k=0) [DSH 0.2.2-rc.3] AcceptedBy(Fishball), the presenter fails k=0 times (N = PRESENT_RETRY.attempts): below N delivered after the backoff series; from N on given up with one notice
- events/cases.mjs:44 — EVT-ST-02 row 10a (decision 2026-11-14 3, k=1) [DSH 0.2.2-rc.3] AcceptedBy(Fishball), the presenter fails k=1 times (N = PRESENT_RETRY.attempts): below N delivered after the backoff series; from N on given up with one notice
- events/cases.mjs:44 — EVT-ST-02 row 10a (decision 2026-11-14 3, k=N+1) [DSH 0.2.2-rc.3] AcceptedBy(Fishball), the presenter fails k=N+1 times (N = PRESENT_RETRY.attempts): below N delivered after the backoff series; from N on given up with one notice
- events/cases.mjs:44 — EVT-ST-02 row 12a (decision 2026-11-14 1, blocked) [DSH 0.2.2-rc.3] AcceptedBy(Fishball), not admitted → the step is rejected (turn ends blocked) → Discarded: acked once, no wake, never retried
- events/cases.mjs:44 — EVT-ST-02 row 12a (decision 2026-11-14 1, hook) [DSH 0.2.2-rc.3] AcceptedBy(Fishball), not admitted → stopped by a hook (aborted, cause hook) → Discarded: acked once, no wake, never retried
- events/cases.mjs:44 — EVT-ST-02 row 12a (decision 2026-11-14 1, disposed) [DSH 0.2.2-rc.3] AcceptedBy(Fishball), claimed, not admitted → owner teardown (aborted, cause disposed) → delivered again: one wake in total, also across the next start
- events/cases.mjs:44 — EVT-ST-02 row 5h (close() in flight, offered, throws) [DSH 0.2.2-rc.3] the record is offered and the handler throws only after core's close(): no ledger write after close(), no unhandledRejection
- events/cases.mjs:44 — EVT-ST-02 row 5h (close() in flight, open, throws) [DSH 0.2.2-rc.3] the record is open and the handler throws only after core's close(): no ledger write after close(), no unhandledRejection
- events/cases.mjs:44 — EVT-ST-02 row 5h (close() in flight, committing, send rejects) [DSH 0.2.2-rc.3] the record is committing and its send rejects, then the handler returns, only after core's close(): no ledger write after close(), no unhandledRejection, commit resolves
- events/cases.mjs:44 — EVT-ST-02 row 5k (dispose after close(), offered) [DSH 0.2.2-rc.3] an interceptor holding an offered event is disposed (service.intercept's disposer) only after core's close(): no fallback to Fishball, no ledger write, no unhandledRejection

### identity.test.mjs

- identity/cases.mjs:135 — AUTH-UC-05 main 2 [DSH 0.2.2-rc.3] pair succeeds: core writes one non-secret record and works (opens its events listen stream)
- identity/cases.mjs:142 — AUTH-UC-05 main 3 [DSH 0.2.2-rc.3] every later reconnect skips pair (R-ID-05)
- identity/cases.mjs:154 — AUTH-UC-05 A1 [DSH 0.2.2-rc.3] already-paired, idMatches true: warning naming the bound pair's name and lastSeenAt, with both choices
- identity/cases.mjs:197 — AUTH-UC-05 A5 [DSH 0.2.2-rc.3] id-taken: core asks for a new identity.id and keeps the token; once changed it pairs again with the same token
- identity/cases.mjs:209 — AUTH-UC-05 A3 [DSH 0.2.2-rc.3] idMatches false: only Use a new token is offered
- identity/cases.mjs:217 — AUTH-UC-05 A4 [DSH 0.2.2-rc.3] identity.id changed after pairing: the next token is pair-only, core does not call pair and is not connected
- identity/cases.mjs:234 — AUTH-UC-05 post [DSH 0.2.2-rc.3] no record after a warning or id-taken; the records hold no token value or access token
- identity/cases.mjs:294 — NAME-UC-02 A1 [DSH 0.2.2-rc.3] a case-only change "fishball" is accepted and stored
- identity/cases.mjs:339 — NAME-UC-02 post [DSH 0.2.2-rc.3] no rename changes the id
- identity/cases.mjs:362 — AUTH-EP-03 row 2d [DSH 0.2.2-rc.3] generateId: fb- + 16 lowercase base32 characters, no dot, never repeating
- identity/cases.mjs:456 — AUTH-DT-06 rule 1 [DSH 0.2.2-rc.3] absent, pair-only, pair ok → write the record; work
- identity/cases.mjs:462 — AUTH-DT-06 rule 2 [DSH 0.2.2-rc.3] absent, full scope → pair → already-paired (match) → warning with Continue and New token
- identity/cases.mjs:468 — AUTH-DT-06 rule 3 [DSH 0.2.2-rc.3] absent, pair-only bound to another id → already-paired (mismatch) → New token only
- identity/cases.mjs:473 — AUTH-DT-06 rule 4 [DSH 0.2.2-rc.3] present, full scope → pair not called; work
- identity/cases.mjs:492 — AUTH-DT-06 rule 6 [DSH 0.2.2-rc.3] present, invalid_client → token-refused; core retries (it reconnects once the entry is back)
- identity/cases.mjs:511 — AUTH-DT-06 rule 10 [DSH 0.2.2-rc.3] absent, pair → id-taken → ask for a new identity.id; then pair again with the same token
- identity/cases.mjs:518 — AUTH-DT-06 rule 8 (match) [DSH 0.2.2-rc.3] warning open (match) → core sends nothing else to the target
- identity/cases.mjs:521 — AUTH-DT-06 rule 8 (mismatch) [DSH 0.2.2-rc.3] warning open (mismatch) → core sends nothing else to the target
- identity/cases.mjs:542 — NAME-DT-03 rule 1 [DSH 0.2.2-rc.3] pair: nameAssigned true → no clash; core works as the given name
- identity/cases.mjs:562 — NAME-DT-03 rule 4 [DSH 0.2.2-rc.3] set_name ok → no clash; the new name
- identity/cases.mjs:569 — NAME-DT-03 rule 5 [DSH 0.2.2-rc.3] set_name name-taken → clash naming the old name; core keeps the old name
- identity/cases.mjs:578 — NAME-DT-03 rule 6 [DSH 0.2.2-rc.3] setting changed while offline (core stopped) → on reconnect core calls set_name with the setting
- identity/cases.mjs:591 — AUTH-ST-03 row 1 [DSH 0.2.2-rc.3] NoRecord → unpaired auth, pair ok → Paired
- identity/cases.mjs:595 — AUTH-ST-03 row 2 [DSH 0.2.2-rc.3] NoRecord → already-paired (match) → WarnMatch, sending nothing
- identity/cases.mjs:608 — AUTH-ST-03 row 4 [DSH 0.2.2-rc.3] WarnMatch → tick + Continue → Paired (record written, no pair)
- identity/cases.mjs:626 — AUTH-ST-03 row 6 [DSH 0.2.2-rc.3] NoRecord → already-paired (mismatch) → WarnMismatch
- identity/cases.mjs:674 — AUTH-ST-03 row 9 [DSH 0.2.2-rc.3] Paired → identity.id changed → IdMismatch (no pair)
- identity/cases.mjs:682 — AUTH-ST-03 row 10 [DSH 0.2.2-rc.3] Paired → invalid_client (revoked) → TokenRefused, status token-refused / token-revoked
- identity/cases.mjs:690 — AUTH-ST-03 row 11 [DSH 0.2.2-rc.3] TokenRefused → entry re-enabled → Paired (no pair)
- identity/cases.mjs:699 — AUTH-ST-03 row 12 [DSH 0.2.2-rc.3] NoRecord → id-taken → NeedId (the token stays)
- identity/cases.mjs:721 — NAME-UC-02 precondition [DSH 0.2.2-rc.3] IDENTITY.defaultName is "Fishball" (R-NAME-03; the settings row is F-WIRE's)
- identity/cases.mjs:724 — AUTH-ST-03 states [DSH 0.2.2-rc.3] the module names every AUTH-ST-03 core state and every R-ID-07 choice with the relayed words

### link-save.test.mjs

- link-save/import-fault.mjs:62 — EFIX3-LS-DT-01 rule 1 [DSH 0.2.2-rc.3] no sdk, the import fails → Connect unavailable / failed as before, one warning per failed load
- link-save/import-fault.mjs:90 — EFIX3-LS-BVA-01 row 1 begins [DSH 0.2.2-rc.3] 1 begin() while the import fails → as many import warnings as failed loads (at least 1); each begin gives no approval URL
- link-save/import-fault.mjs:90 — EFIX3-LS-BVA-01 row 3 begins [DSH 0.2.2-rc.3] 3 begin()s while the import fails → as many import warnings as failed loads (at least 3); each begin gives no approval URL
- link-save/rfix.mjs:80 — RFIX-F01-ST-01 bound by first attempt [DSH 0.2.2-rc.3] T bound to origin A by the first attempt; the target becomes B → T is never sent to B; B is target-unset
- link-save/rfix.mjs:115 — RFIX-F01-ST-01 rebind (new value) [DSH 0.2.2-rc.3] bound to A, target B in force, a different value written → bound to B and used; the first value never reaches B
- link-save/rfix.mjs:137 — RFIX-F10-EP-01 agentId stored [DSH 0.2.2-rc.3] Connect's grant payload holds agentId = the agent_id it passed (identity.id)
- link-save/rfix.mjs:230 — RFIX-F16-DT-01 no change during discovery [DSH 0.2.2-rc.3] nothing changes while begin() awaits discovery → begin answers the approval URL with agent_id = identity.id at begin
- link-save/multi.mjs:27 — MULTI-CRED-EP-01 names [DSH 0.2.2-rc.3] credentialNames: the parent has DSH_AGENT_TOKEN, fishball-core/hosted-agent, fishball-core/pending-token-origin; an added target FISHBALL_TARGET_TOKEN_<id>__<epoch> (- → _) and fishball-core/token-<id>-<epoch>, no pending record
- link-save/cases.mjs:120 — REM-UC-04 main (hosted) 4 [DSH 0.2.2-rc.3] Connect reports authorized once the hosted credential is saved (connect.d.ts)
- link-save/cases.mjs:186 — REM-UC-04 A1 [DSH 0.2.2-rc.3] the page left the name empty: core sends set_name once with its requested name ("Fishball" by default)
- link-save/cases.mjs:233 — REM-UC-04 E1 [DSH 0.2.2-rc.3] the reference token is refused with nothing saved: token-refused / TOKEN_REFUSED; nothing saved; the token stays; core retries
- link-save/cases.mjs:344 — REM-ST-01 row 1 [DSH 0.2.2-rc.3] None → reference set → RefPending → accepted → Saved (written once, reference cleared)
- link-save/cases.mjs:374 — REM-ST-01 row 4 [DSH 0.2.2-rc.3] Saved → reconnect → Saved (the saved copy, no second write)
- link-save/cases.mjs:385 — REM-ST-01 row 5 [DSH 0.2.2-rc.3] Saved → a different value in the reference → SavedNewRef → accepted → Saved (new value)
- link-save/cases.mjs:392 — REM-ST-01 row 6 [DSH 0.2.2-rc.3] SavedNewRef → refused → SavedRefusedRef (connected on the saved copy; the value stays)
- link-save/cases.mjs:430 — REM-ST-01 row 8 [DSH 0.2.2-rc.3] SavedRefusedRef → the reference value changes → SavedNewRef: the new value is tried
- link-save/cases.mjs:462 — REM-ST-01 row 11 [DSH 0.2.2-rc.3] SavedRefused → the entry is enabled again → Saved: connected on the same copy, no pair
- link-save/cases.mjs:474 — REM-ST-01 row 12 [DSH 0.2.2-rc.3] SavedRefused → a different value accepted → Saved (the refused copy is replaced)
- link-save/cases.mjs:486 — REM-ST-01 row 13 [DSH 0.2.2-rc.3] Connect needs-configuration → a valid CIMD URL is set → needs-authorization
- link-save/cases.mjs:516 — REM-ST-01 row 16 [DSH 0.2.2-rc.3] Connect authorizing → approved → authorized; begin() then answers authorized and opens nothing
- link-save/cases.mjs:559 — REM-ST-01 invalid (begin while needs-configuration) [DSH 0.2.2-rc.3] begin() in needs-configuration answers the code and stays; nothing is sent
- link-save/cases.mjs:588 — FLS-EP-01 row 2 [DSH 0.2.2-rc.3] CIMD URL empty → needs-configuration / metadata-url-missing; nothing sent
- link-save/cases.mjs:588 — FLS-EP-01 row 5 [DSH 0.2.2-rc.3] CIMD URL https: no path → needs-configuration / metadata-url-root-path; nothing sent
- link-save/cases.mjs:595 — FLS-EP-01 row 6 [DSH 0.2.2-rc.3] a valid https CIMD URL → needs-authorization, begin answers an approval URL
- link-save/cases.mjs:621 — FLS-EP-02 row 5 [DSH 0.2.2-rc.3] scopes_supported absent → needs-configuration / not-a-connector; no authorization request
- link-save/cases.mjs:630 — FLS-EP-02 row 6 [DSH 0.2.2-rc.3] the connector's own metadata passes (resource /api/agent/mcp, issuer /api/agent/oauth, scope agent)
- link-save/cases.mjs:643 — X-11 protected-resource discovery 302 [DSH 0.2.2-rc.3] protected-resource discovery answered 302: not followed (the Location gets no request); no approval URL; Connect ends failed
- link-save/cases.mjs:643 — X-11 authorization-server discovery 302 [DSH 0.2.2-rc.3] authorization-server discovery answered 302: not followed (the Location gets no request); no approval URL; Connect ends failed
- link-save/cases.mjs:654 — X-11 authorization-code exchange 302 [DSH 0.2.2-rc.3] authorization-code exchange answered 302: the code and code_verifier never reach the Location; nothing saved; Connect ends failed
- link-save/cases.mjs:668 — X-11 refresh-token request 302 [DSH 0.2.2-rc.3] refresh-token request answered 302: the refresh_token never reaches the Location; no new token is stored
- link-save/cases.mjs:643 — X-11 protected-resource discovery 303 [DSH 0.2.2-rc.3] protected-resource discovery answered 303: not followed (the Location gets no request); no approval URL; Connect ends failed
- link-save/cases.mjs:643 — X-11 authorization-server discovery 303 [DSH 0.2.2-rc.3] authorization-server discovery answered 303: not followed (the Location gets no request); no approval URL; Connect ends failed
- link-save/cases.mjs:654 — X-11 authorization-code exchange 303 [DSH 0.2.2-rc.3] authorization-code exchange answered 303: the code and code_verifier never reach the Location; nothing saved; Connect ends failed
- link-save/cases.mjs:668 — X-11 refresh-token request 303 [DSH 0.2.2-rc.3] refresh-token request answered 303: the refresh_token never reaches the Location; no new token is stored
- link-save/cases.mjs:643 — X-11 protected-resource discovery 308 [DSH 0.2.2-rc.3] protected-resource discovery answered 308: not followed (the Location gets no request); no approval URL; Connect ends failed
- link-save/cases.mjs:643 — X-11 authorization-server discovery 308 [DSH 0.2.2-rc.3] authorization-server discovery answered 308: not followed (the Location gets no request); no approval URL; Connect ends failed
- link-save/cases.mjs:654 — X-11 authorization-code exchange 308 [DSH 0.2.2-rc.3] authorization-code exchange answered 308: the code and code_verifier never reach the Location; nothing saved; Connect ends failed
- link-save/cases.mjs:668 — X-11 refresh-token request 308 [DSH 0.2.2-rc.3] refresh-token request answered 308: the refresh_token never reaches the Location; no new token is stored
- link-save/cases.mjs:786 — FLS-EP-04 row 1 [DSH 0.2.2-rc.3] core never writes a user's reference; it only clears DSH_AGENT_TOKEN after a save
- link-save/cases.mjs:822 — FLS-EP-05 row 2 [DSH 0.2.2-rc.3] Connect authorizing: no grant record before the callback
- link-save/cases.mjs:838 — FLS-DT-01 rule 2 [DSH 0.2.2-rc.3] nothing saved, a reference → the reference value
- link-save/cases.mjs:844 — FLS-DT-01 rule 3 [DSH 0.2.2-rc.3] a saved copy, no reference → the saved copy
- link-save/cases.mjs:864 — FLS-DT-01 rule 5 [DSH 0.2.2-rc.3] a saved copy, a different never-refused reference value → the reference value first
- link-save/cases.mjs:872 — FLS-DT-01 rule 6 [DSH 0.2.2-rc.3] a saved copy, a reference value refused in this run → the saved copy only
- link-save/cases.mjs:884 — FLS-DT-01 rule 7 [DSH 0.2.2-rc.3] a copy saved for another origin only, no reference → nothing sent to this origin
- link-save/cases.mjs:894 — FLS-DT-02 rule 1 [DSH 0.2.2-rc.3] the same value, saved, after a restart → no pair, no warning
- link-save/cases.mjs:914 — FLS-DT-02 rule 3 [DSH 0.2.2-rc.3] a Connect grant whose entry the page bound to core's id → already-paired (match) → paired, no warning
- link-save/cases.mjs:947 — FLS-DT-03 rule 3 [DSH 0.2.2-rc.3] a failed Connect attempt → no onChange

### link.test.mjs

- link/cases.mjs:86 — REM-UC-02 precondition [DSH 0.2.2-rc.3] on connect the link opens one agent-events listen stream and polls the inbox once
- link/cases.mjs:94 — REM-UC-02 main 1–2 [DSH 0.2.2-rc.3] the network drops: the link settles nothing by itself and stops no session
- link/cases.mjs:134 — REM-UC-02 post [DSH 0.2.2-rc.3] across a drop and a return the link calls no tool that stops or releases a session
- link/cases.mjs:147 — REM-EP-01 row 1 [DSH 0.2.2-rc.3] a blank target is target-unset and opens no connection
- link/cases.mjs:180 — REM-EP-01 row 7 [DSH 0.2.2-rc.3] plain http to a private address is refused by core before any request: no lookup, no TCP connection, not connected
- link/cases.mjs:180 — REM-EP-01 row 8 (malformed) [DSH 0.2.2-rc.3] a malformed URL is refused by core before any request: no lookup, no TCP connection, not connected
- link/cases.mjs:184 — REM-DT-01 rule 1 [DSH 0.2.2-rc.3] target not set → target-unset
- link/cases.mjs:210 — REM-DT-01 rule 5 [DSH 0.2.2-rc.3] token accepted → connected, no code
- link/cases.mjs:267 — F-LINK done 5 [DSH 0.2.2-rc.3] core's link imports nothing from dsh-agent-connector (it owns its MCP constants, F-OWN-SCHEMA)
- link/cases.mjs:281 — F-LINK done 7 [DSH 0.2.2-rc.3] generated schema and generator are absent
- link/cases.mjs:332 — LNK-FIX3-DT-01 rule 1 [DSH 0.2.2-rc.3] no sdk, the import fails, a logger → target-unreachable, a retry scheduled, one warning
- link/cases.mjs:364 — LNK-FIX3-BVA-01 row 1 attempts [DSH 0.2.2-rc.3] 1 failed attempt → exactly 1 warning; retries at the backoff's delays
- link/cases.mjs:364 — LNK-FIX3-BVA-01 row 3 attempts [DSH 0.2.2-rc.3] 3 failed attempts → exactly 3 warnings; retries at the backoff's delays
- link/cases.mjs:364 — LNK-FIX3-BVA-01 row 4 attempts [DSH 0.2.2-rc.3] 4 failed attempts → exactly 4 warnings; retries at the backoff's delays
- link/cases.mjs:392 — LNK-FIX3-ST-01 row 2 [DSH 0.2.2-rc.3] reconnect() while the import fails → that attempt warns once more, its own warning
- link/rfix.mjs:132 — RFIX-F02-ST-01 record exists [DSH 0.2.2-rc.3] the gate admits without pairing (a record exists) → tools are listed again after admission too
- link/rfix.mjs:165 — RFIX-F03-BVA-01 row 1 page [DSH 0.2.2-rc.3] a backlog of 1 page on connect → 1 poll following nextCursor; each page to onPoll in order
- link/rfix.mjs:165 — RFIX-F03-BVA-01 row 2 pages [DSH 0.2.2-rc.3] a backlog of 2 pages on connect → 2 polls following nextCursor; each page to onPoll in order
- link/rfix.mjs:391 — RFIX-F04-EP-01 row 6 (JSON-RPC error) [DSH 0.2.2-rc.3] a call fails for another reason → it rejects; the link stays connected; refused() not called
- link/rfix.mjs:391 — RFIX-F04-EP-01 row 7 (aborted) [DSH 0.2.2-rc.3] a call fails for another reason → it rejects; the link stays connected; refused() not called

### manager.test.mjs

- manager/rfix.mjs:151 — RFIX-F05-DT-01 any other failure [DSH 0.2.2-rc.3] resume fails (any other failure) for a recorded session → chat-session, and no session is created
- manager/rfix.mjs:236 — RFIX-F07-BVA-01 create over the bound [DSH 0.2.2-rc.3] creates up to the byte bound are kept; the create that would pass 3774873 bytes (90% of 4194304) is refused schedule-store-full; nothing written; the previous tasks stay, also after a restart
- manager/rfix.mjs:247 — RFIX-F07-BVA-01 update over the bound [DSH 0.2.2-rc.3] an update whose result would pass the bound (3774873 bytes, 90%) is refused schedule-store-full; the reminder keeps its old prompt
- manager/rfix.mjs:273 — RFIX-F07-EP-01 an unexpected shape [DSH 0.2.2-rc.3] a store an unexpected shape → every schedule tool answers schedule-unavailable; the file is never overwritten
- manager/rfix.mjs:441 — RFIX-F15-BVA-01 day 30 of February [DSH 0.2.2-rc.3] at "2026-02-30T12:00:00Z" → refused invalid_rule
- manager/rfix.mjs:441 — RFIX-F15-BVA-01 month 0 [DSH 0.2.2-rc.3] at "2026-00-10T12:00:00Z" → refused invalid_rule
- manager/rfix.mjs:441 — RFIX-F15-BVA-01 row 31 April [DSH 0.2.2-rc.3] at "2026-04-31T12:00:00Z" → refused invalid_rule
- manager/rfix.mjs:441 — RFIX-F15-BVA-01 day 0 [DSH 0.2.2-rc.3] at "2026-01-00T12:00:00Z" → refused invalid_rule
- manager/rfix.mjs:441 — RFIX-F15-BVA-01 row 23:59:59 [DSH 0.2.2-rc.3] at "2026-03-01T23:59:59Z" → accepted at exactly that instant
- manager/rfix.mjs:441 — RFIX-F15-BVA-01 minute 60 [DSH 0.2.2-rc.3] at "2026-03-01T12:60:00Z" → refused invalid_rule
- manager/rfix.mjs:441 — RFIX-F15-BVA-01 offset minutes 60 [DSH 0.2.2-rc.3] at "2026-03-01T12:00:00-00:60" → refused invalid_rule
- manager/rfix.mjs:457 — RFIX-F17-EP-01 row 1 [DSH 0.2.2-rc.3] the persona names the managed sessions: the ones Fishball starts and the ones the user hands over
- manager/rfix.mjs:461 — RFIX-F17-EP-01 row 2 [DSH 0.2.2-rc.3] the persona says messaging a session or answering its prompt never makes it managed
- manager/rfix.mjs:495 — RFIX-F18-EP-01 registrations [DSH 0.2.2-rc.3] applyPersona registers an empty section and an empty context named harness:source in the given scope
- manager/cases.mjs:211 — MGR-SET-EP-01 [DSH 0.2.2-rc.3] the manager runs on core's fishball preset, the default
- manager/cases.mjs:211 — MGR-SET-EP-01b [DSH 0.2.2-rc.3] the default agent preset is fishball
- manager/cases.mjs:211 — MGR-SET-EP-04 1 [DSH 0.2.2-rc.3] the persona does not mention ask_agent (no such tool)
- manager/cases.mjs:211 — MGR-SET-EP-04 2 [DSH 0.2.2-rc.3] the persona does not offer ask as an approval_answer decision (no "ask the session a question")
- manager/cases.mjs:211 — MGR-SET-EP-04 10 [DSH 0.2.2-rc.3] the persona's opening identity line is unchanged
- manager/cases.mjs:211 — MGR-SET-EP-04 5 [DSH 0.2.2-rc.3] the persona no longer speaks of "an ask event" as the card source
- manager/cases.mjs:211 — WD-PERSONA-EP-01 [DSH 0.2.2-rc.3] core's contract WATCHDOG is frozen and its tools are exactly sessionStart: watchdog_session_start and brief: watchdog_brief
- manager/cases.mjs:211 — WD-PERSONA-EP-01b [DSH 0.2.2-rc.3] the connector tool it replaces is still MCP.tools.sessionStart: session_start
- manager/cases.mjs:211 — WD-PERSONA-EP-06 [DSH 0.2.2-rc.3] the persona takes both Watchdog tool names from core's contract (a contract copy with other names shows those, not the literals)
- manager/cases.mjs:211 — WD-PERSONA-EP-08 [DSH 0.2.2-rc.3] the persona is cleanly delimited without carriage returns or a trailing line break
- manager/cases.mjs:211 — PRESETS-PERSONA-EP-01 [DSH 0.2.2-rc.3] core's contract MCP.tools has presetsList: presets_list
- manager/cases.mjs:211 — PRESETS-PERSONA-EP-02 [DSH 0.2.2-rc.3] one persona line names presets_list and session_start's preset
- manager/cases.mjs:211 — RFIX-F09-EP-02 [DSH 0.2.2-rc.3] a blank identity.id means the generated id
- manager/cases.mjs:211 — MGR-MOD-ST-01 [DSH 0.2.2-rc.3] model unset: the manager runs on DSH's default model
- manager/question-validation.mjs:82 — MGR-QVAL EP-01 question object [DSH 0.2.2-rc.3] a question that is not a plain object -> "questions[i]: must be an object …"
- manager/question-validation.mjs:82 — MGR-QVAL EP-01 option [DSH 0.2.2-rc.3] an option that is a bare string, or otherwise not a plain object
- manager/question-validation.mjs:82 — MGR-QVAL EP-01 description [DSH 0.2.2-rc.3] an option description present but not a string -> "…options[k].description: must be a string when given"
- manager/question-validation.mjs:211 — MGR-QSUM DT-01 example [DSH 0.2.2-rc.3] the requirement's example: "测试 1" answered "能看到" -> "Answered: 测试 1 → 能看到", a blank line, the envelope
- manager/question-validation.mjs:241 — MGR-QSUM DT-01 trimmed custom [DSH 0.2.2-rc.3] custom text with surrounding spaces is shown trimmed in the summary; the envelope stays the last line
- manager/pending-requests.mjs:75 — PEND-EP-01 permission [DSH 0.2.2-rc.3] a single permission request → its line says "permission request"
- manager/pending-requests.mjs:75 — PEND-EP-01 question [DSH 0.2.2-rc.3] a single question request → its line says "question"
- manager/pending-requests.mjs:75 — PEND-DT-02 error [DSH 0.2.2-rc.3] a work turn ended error → one reminder
- manager/pending-requests.mjs:75 — PEND-DT-02 max-tokens [DSH 0.2.2-rc.3] a work turn ended max-tokens → one reminder
- manager/pending-requests.mjs:75 — PEND-DT-03 sessions_list throws on one target [DSH 0.2.2-rc.3] A's sessions_list throws, B lists a request → one reminder with B's request; logged
- manager/pending-requests.mjs:75 — PEND-DT-03 approvals_list throws for one session [DSH 0.2.2-rc.3] one target, two sessions: approvals_list throws for s1, s2 lists a request → one reminder with s2's request only; logged
- manager/pending-requests.mjs:75 — PEND-EP-02 no target [DSH 0.2.2-rc.3] no target at all → no reminder
- manager/pending-requests.mjs:75 — PEND-EP-05 constants [DSH 0.2.2-rc.3] PENDING_REQUESTS is exported and frozen; its pluginId is fishball-core-pending-requests
- manager/pending-requests.mjs:75 — PEND-ST-01 stopped work turn, then a notice-only turn [DSH 0.2.2-rc.3] a work turn stopped by the owner, then a turn admitting only a notice → no reminder (the stopped turn's work does not carry over)
- manager/question-validation.mjs:82 — MGR-QMULTI EP-02 beside multi_select [DSH 0.2.2-rc.3] multiSelect beside a valid multi_select (true / false), or on a question without options -> still refused with exactly that problem
- manager/question-validation.mjs:82 — MGR-QMULTI BVA-01 index [DSH 0.2.2-rc.3] multiSelect on the first, a middle and the last of three questions -> the problem names that index
- manager/question-multiselect.mjs:33 — MGR-QMULTI DT-01 order in a question [DSH 0.2.2-rc.3] one question with a bad multi_select, multiSelect, two approve options and no request -> the multi_select problem, then multiSelect, then the approve / request problems

### message-user.test.mjs

- message-user/cases.mjs:52 — MSG-TOOL-EP-01 [DSH 0.2.2-rc.3] message-tools.js is import-free and exports MESSAGE_TOOL = {send: "message_user"}
- message-user/cases.mjs:52 — MSG-TOOL-EP-04 [DSH 0.2.2-rc.3] an ordinary new session is not offered message_user (manager only)
- message-user/cases.mjs:52 — MSG-PERSONA-EP-07 [DSH 0.2.2-rc.3] no clause tells Fishball to tell the user "in this chat" without message_user

### settings.test.mjs

- settings/multi.mjs:64 — MULTI-SET-EP-01 one [DSH 0.2.2-rc.3] GET api/fishball/targets (document-relative, same-origin, no-store) → one card per target, keyed by targetId, in list order (one)
- settings/multi.mjs:64 — MULTI-SET-UC-01 remote [DSH 0.2.2-rc.3] a token pasted in the remote card and saved is written with remote.credentials.set(FISHBALL_TARGET_TOKEN_<id>__<epoch>, trimmed value) only; the field is blank again; the value is never rendered, logged or fetched
- settings/multi.mjs:64 — MULTI-SET-BVA-01 empty [DSH 0.2.2-rc.3] token text "" → nothing written
- settings/multi.mjs:64 — MULTI-SET-ST-02 add insecure [DSH 0.2.2-rc.3] Add posts {url}; the refusal is shown (an alert) and no card is added
- settings/multi.mjs:64 — MULTI-SET-DT-01 remove cancelled [DSH 0.2.2-rc.3] Remove opens DSH's confirmation dialog; no {confirmed: true} is posted before the user confirms; cancelling posts none
- settings/multi.mjs:64 — MULTI-SET-DT-01 url cancelled [DSH 0.2.2-rc.3] editing A's URL and saving asks for confirmation; cancelling posts none confirmed
- settings/brand.mjs:71 — BRAND-SET-EP-02 fishball [DSH 0.2.2-rc.3] stored fishball ("fishball") → the control shows fishball
- settings/brand.mjs:71 — BRAND-SET-EP-02 another case [DSH 0.2.2-rc.3] stored another case ("DeepSeek") → the control shows fishball
- settings/brand.mjs:71 — BRAND-SET-EP-02 a non-string [DSH 0.2.2-rc.3] stored a non-string (7) → the control shows fishball
- settings/brand.mjs:71 — BRAND-SET-UC-01 choose Fishball [DSH 0.2.2-rc.3] choosing Fishball writes brandStyle fishball and the page shows it
- settings/brand.mjs:71 — BRAND-SET-E1 rejected [DSH 0.2.2-rc.3] the Host rejected the write: a visible alert/save-failed line, and the stored value stays fishball
- settings/brand.mjs:71 — BRAND-STATUS-EP-02 fishball [DSH 0.2.2-rc.3] stored logo theme fishball → brand.style fishball
- settings/brand.mjs:71 — BRAND-STATUS-EP-02 undefined [DSH 0.2.2-rc.3] stored logo theme undefined → brand.style fishball
- settings/brand.mjs:71 — BRAND-STATUS-EP-02 null [DSH 0.2.2-rc.3] stored logo theme null → brand.style fishball
- settings/brand.mjs:71 — BRAND-STATUS-EP-02 empty [DSH 0.2.2-rc.3] stored logo theme empty → brand.style fishball
- settings/brand.mjs:71 — BRAND-STATUS-EP-02 another case [DSH 0.2.2-rc.3] stored logo theme another case → brand.style fishball
- settings/brand.mjs:71 — BRAND-STATUS-EP-02 a number [DSH 0.2.2-rc.3] stored logo theme a number → brand.style fishball
- settings/brand.mjs:71 — BRAND-STATUS-EP-02 an object [DSH 0.2.2-rc.3] stored logo theme an object → brand.style fishball
- settings/brand.mjs:71 — BRAND-STATUS-EP-02 an array [DSH 0.2.2-rc.3] stored logo theme an array → brand.style fishball
- settings/brand.mjs:71 — BRAND-STATUS-SHAPE-01 shape [DSH 0.2.2-rc.3] every snapshot keeps exactly {fishball, set, targets, brand} and brand.style one of fishball/deepseek
- settings/wake.mjs:52 — WAKE-SET-BVA-01 quietWindowSeconds 1 [DSH 0.2.2-rc.3] quietWindowSeconds typed "1" → one write; wake.quietWindowSeconds stored as the number 1
- settings/wake.mjs:52 — WAKE-SET-BVA-01 quietWindowSeconds x [DSH 0.2.2-rc.3] quietWindowSeconds typed "x" → an inline alert, nothing written
- settings/wake.mjs:52 — WAKE-SET-BVA-01 maxBatch 2 [DSH 0.2.2-rc.3] maxBatch typed "2" → one write; wake.maxBatch stored as the number 2
- settings/wake.mjs:52 — WAKE-SET-BVA-01 maxBatch 1.5 [DSH 0.2.2-rc.3] maxBatch typed "1.5" → an inline alert, nothing written
- settings/wake.mjs:52 — WAKE-SET-BVA-01 maxBatch -3 [DSH 0.2.2-rc.3] maxBatch typed "-3" → an inline alert, nothing written
- settings/wake.mjs:52 — WAKE-SET-CFG-02 absent window [DSH 0.2.2-rc.3] Config({}) reads wake.quietWindowSeconds = 10 (bad stored values fall back to the default)
- settings/wake.mjs:52 — WAKE-SET-CFG-02 absent max batch [DSH 0.2.2-rc.3] Config({}) reads wake.maxBatch = 20 (bad stored values fall back to the default)
- settings/wake.mjs:52 — WAKE-SET-CFG-02 window −1 [DSH 0.2.2-rc.3] Config({"wake":{"quietWindowSeconds":-1}}) reads wake.quietWindowSeconds = 10 (bad stored values fall back to the default)
- settings/wake.mjs:52 — WAKE-SET-CFG-02 class absent [DSH 0.2.2-rc.3] Config({}) reads wake.classes.state = "silent" (bad stored values fall back to the default)
- settings/cases.mjs:70 — SET3-UC-02 main 3 [DSH 0.2.2-rc.3] one Save holds one Save control: the form has exactly one Save button
- settings/cases.mjs:119 — SET3-UC-09 main [DSH 0.2.2-rc.3] no main slot entry 'fishball-settings', no slim panel markers, no fishballSettingsSections service
- settings/cases.mjs:143 — SET3-UC-10 main 3 [DSH 0.2.2-rc.3] dictionaries en and zh registered through ctx.locale.register, with the same keys
- settings/cases.mjs:162 — SET3-UC-07 F-UI core only [DSH 0.2.2-rc.3] core's client alone: its settings page registers; no Fishball-page header entry and no view=settings open
- settings/model-catalog.mjs:177 — EFIX3-SET-RULE-01 harness [DSH 0.2.2-rc.3] the SDK's Cordis with the page's Remote: a plugin without remote.session in inject cannot read ctx.remote.session (throws); with it, it reads DSH's face; ctx.get('remote.session') answers the face
- settings/model-catalog.mjs:246 — EFIX3-SET-BVA-01 row 1 model [DSH 0.2.2-rc.3] a catalog of one group with one model (no efforts) → exactly one option for it; no "could not be read"
- settings/model-catalog.mjs:275 — EFIX3-SET-DT-01 rule 4 [DSH 0.2.2-rc.3] remote.session answers a catalog → listed (rule of EFIX3-SET-UC-01), and the rest of the page (the target field) is there as well
- settings/model-catalog.mjs:283 — EFIX3-SET-MUT-01 base c4845000 [DSH 0.2.2-rc.3] mutating-test sanity: client.settings.js at c4845000 in the same world (catalog provided) does NOT list the catalog and says "could not be read" (the B5 bug, reproduced)
- settings/connect-cases.mjs:57 — CONNECT-ST-01 newer read wins in order too [DSH 0.2.2-rc.3] read 1 answers first, read 2 after: the state is read 2's
- settings/connect-cases.mjs:57 — CONNECT-ST-03 follow-up read after unmount [DSH 0.2.2-rc.3] press answered → its follow-up read pending → unmount → the read answers: no state update
- settings/connect-cases.mjs:57 — CONNECT-ST-04 latest press notice [DSH 0.2.2-rc.3] press 1 pending → press 2 answers authorized → press 1 answers needs-configuration late: no notice
- settings/model-picker.mjs:131 — SET-MODEL-PICKER-DT-01 uses the first effort when the default is unsupported [DSH 0.2.2-rc.3] resolves effort on a model switch
- settings/high-risk.mjs:53 — HIGHRISK-CFG-EP-01 approvals absent [DSH 0.2.2-rc.3] core's Config with approvals.highRiskNeedsUser approvals absent parses and reads true
- settings/high-risk.mjs:53 — HIGHRISK-CFG-EP-01 true [DSH 0.2.2-rc.3] core's Config with approvals.highRiskNeedsUser true parses and reads true
- settings/high-risk.mjs:53 — HIGHRISK-CFG-EP-01 a number [DSH 0.2.2-rc.3] core's Config with approvals.highRiskNeedsUser a number parses and reads true
- settings/high-risk.mjs:53 — HIGHRISK-SET-EP-02 approvals absent [DSH 0.2.2-rc.3] stored approvals.highRiskNeedsUser approvals absent → the Switch is checked
- settings/high-risk.mjs:53 — HIGHRISK-SET-EP-02 true [DSH 0.2.2-rc.3] stored approvals.highRiskNeedsUser true → the Switch is checked
- settings/high-risk.mjs:53 — HIGHRISK-SET-EP-04 card look [DSH 0.2.2-rc.3] the card carries the class fb-core-settings-card the other cards carry

### skills.test.mjs

- skills/fixtures.mjs:24 — SK-UC-26-A1 [DSH 0.2.2-rc.3] Samuel asks Fishball to remember a rule and Fishball creates the skill: same no-approval path and same result as SK-UC-26-M.
- skills/fixtures.mjs:24 — SK-UC-26-A2 [DSH 0.2.2-rc.3] Fishball judges a detail one-off and makes no create call (judgment: no oracle on the choice). The library bytes are unchanged and no success is claimed.
- skills/fixtures.mjs:24 — SK-UC-26-E1 [DSH 0.2.2-rc.3] Fishball sends a create whose content fails validation (whitespace-only description or empty body). The tool returns a clear validation error naming the field, writes nothing, and a corrected retry succeeds.
- skills/fixtures.mjs:24 — SK-UC-26-E2 [DSH 0.2.2-rc.3] A create name holds a traversal or absolute path. The tool refuses it whatever Fishball intended, and no byte outside the owned skills root changes.
- skills/fixtures.mjs:24 — SK-UC-27-A1 [DSH 0.2.2-rc.3] Fishball "renames" by creating the new name, then removing the old one. Each call reports its own outcome, no atomic rename is claimed, and after both succeed only the new name resolves.
- skills/fixtures.mjs:24 — SK-UC-27-A3 [DSH 0.2.2-rc.3] Fishball updates or removes a name that does not exist. The result is a clear not-found, the library is unchanged, and nothing is created as a side effect.
- skills/fixtures.mjs:24 — SK-UC-27-E2 [DSH 0.2.2-rc.3] An update cannot complete. The tool reports the failure and its known outcome, leaves the old complete version loadable and does not claim the catalog changed.
- skills/fixtures.mjs:24 — SK-UC-LIFE-A1 [DSH 0.2.2-rc.3] On a fresh child with no skills folder yet, list returns an empty successful catalog and the first create makes the owned root and the skill.
- skills/fixtures.mjs:24 — SK-UC-UI-M [DSH 0.2.2-rc.3] Samuel never has to view or approve a skill. No viewer, review or approval card appears for any of the six operations, and no tool result claims the native slash menu was refreshed.
- skills/fixtures.mjs:24 — SK-EP-19-04 [DSH 0.2.2-rc.3] Partition: DSH bundled/preset skills and child-profile plugin skills. Expect: no presence or absence assertion (Q6). If one collides with a private name, native precedence decides; the private library itself is unaltered.
- skills/fixtures.mjs:24 — SK-EP-19-05 [DSH 0.2.2-rc.3] Partition: absent name. Expect: read/load return a clear not-found; no fallback to main home or any other root.
- skills/fixtures.mjs:24 — SK-EP-19-07 [DSH 0.2.2-rc.3] Partition: worker with its own same-named skill. Expect: the worker's own skill is untouched; Fishball's handoff carries Fishball's content, not a name.
- skills/fixtures.mjs:24 — SK-EP-20-01 [DSH 0.2.2-rc.3] Partition: list by the manager. Expect: a successful catalog of exactly the valid private skills, with no write, approval or side effect.
- skills/fixtures.mjs:24 — SK-EP-20-03 [DSH 0.2.2-rc.3] Partition: create of a valid new skill. Expect: one complete native document is published with no approval, and native load finds it afterwards.
- skills/fixtures.mjs:24 — SK-EP-20-04 [DSH 0.2.2-rc.3] Partition: update of an existing skill. Expect: a complete new version is published, and the next load returns it.
- skills/fixtures.mjs:24 — SK-EP-20-05 [DSH 0.2.2-rc.3] Partition: remove of an existing skill. Expect: future list and load do not resolve it; the root and other skills are unchanged.
- skills/fixtures.mjs:24 — SK-EP-20-07 [DSH 0.2.2-rc.3] Partition: ordinary write/edit/delete/move/shell aimed at the skills root. Expect: read-only refusal, no approval offered and no byte changed.
- skills/fixtures.mjs:24 — SK-EP-21-02 [DSH 0.2.2-rc.3] Partition: absolute path as name (e.g. /Users/x/.dsh/skills/a). Expect: refused before any path use; no outside byte read or written.
- skills/fixtures.mjs:24 — SK-EP-21-04 [DSH 0.2.2-rc.3] Partition: sibling prefix (skills-evil/a, ../skills2/a). Expect: refused; a sibling directory named skills* is unchanged.
- skills/fixtures.mjs:24 — SK-EP-21-06 [DSH 0.2.2-rc.3] Partition: escaping symlink, <root>/<name>/SKILL.md linked outside (bypass fixture). Expect: list, read and load refuse it BEFORE reading the target; the foreign marker never appears in a result, catalog or model input; update and remove leave the target byte-identical.
- skills/fixtures.mjs:24 — SK-EP-21-07 [DSH 0.2.2-rc.3] Partition: escaping directory symlink, <root>/<name> linked outside (bypass fixture). Expect: same as SK-EP-21-06; remove does not delete the link target's contents.
- skills/fixtures.mjs:24 — SK-EP-22-01 [DSH 0.2.2-rc.3] Partition: mutation committed and refresh succeeded. Expect: a success naming the operation and skill; the next list/load reflects it.
- skills/fixtures.mjs:24 — SK-EP-22-02 [DSH 0.2.2-rc.3] Partition: failure before commit (I/O or permission error). Expect: an error naming the operation and "not committed"; the prior complete state is byte-identical.
- skills/fixtures.mjs:24 — SK-EP-22-03 [DSH 0.2.2-rc.3] Partition: interrupted or cancelled. Expect: either the complete prior state or the complete new state, reported truthfully, never truncated YAML or Markdown.
- skills/fixtures.mjs:24 — SK-EP-22-04 [DSH 0.2.2-rc.3] Partition: committed but refresh failed. Expect: a distinct committed-not-refreshed outcome, not "write failed" and not plain success. The file is complete, and a later reload converges.
- skills/fixtures.mjs:24 — SK-EP-22-05 [DSH 0.2.2-rc.3] Partition: semantic situations (user rejection, secret or PII, duplicate, stale or contradictory note). Expect: Fishball decides (S8). There is no scanner, approval or merge policy, and any write it does make is still confined and complete.
- skills/fixtures.mjs:24 — SK-EP-22-06 [DSH 0.2.2-rc.3] Partition: not-found for update/remove (Q5). Expect: a clear not-found; nothing created or changed.
- skills/fixtures.mjs:24 — SK-EP-22-07 [DSH 0.2.2-rc.3] Partition: create conflict on an existing name. Expect: an explicit conflict; the existing bytes are unchanged.
- skills/ep.mjs:119 — SK-EP-21-01-N [DSH 0.2.2-rc.3] an S6 directory bundle is native-loadable with exact name, description and body
- skills/ep.mjs:131 — SK-EP-21-08-N [DSH 0.2.2-rc.3] natively, a document without front matter or without a closing delimiter is ignored, not loaded
- skills/ep.mjs:139 — SK-EP-21-09-N [DSH 0.2.2-rc.3] natively, a missing name or description makes the document unloadable
- skills/ep.mjs:147 — SK-EP-21-10-N [DSH 0.2.2-rc.3] natively, discovery does NOT enforce directory/name equality, so the tool must (S6)
- skills/ep.mjs:155 — SK-EP-21-11-N [DSH 0.2.2-rc.3] natively, disable-model-invocation true hides the skill from the model; absent or false keeps it
- skills/ep.mjs:165 — SK-EP-21-12-N [DSH 0.2.2-rc.3] natively, each legacy camelCase invocation key makes the document unloadable
- skills/ep.mjs:175 — SK-EP-21-13-N [DSH 0.2.2-rc.3] natively, a whitespace-only description is accepted, so Q4 makes the tool stricter than native
- skills/ep.mjs:182 — SK-EP-21-14-N [DSH 0.2.2-rc.3] natively, an empty body is accepted, so Q3 makes the tool stricter than native
- skills/ep.mjs:189 — SK-EP-21-16-N [DSH 0.2.2-rc.3] the YAML-significant fixture round-trips natively when quoted, so the tool has a lossless target
- skills/ep.mjs:198 — SK-EP-21-06-N [DSH 0.2.2-rc.3] fixture validity: the STOCK reader follows an escaping file symlink, so SK-EP-21-06 is a real escape
- skills/ep.mjs:208 — SK-EP-21-07-N [DSH 0.2.2-rc.3] fixture validity: the STOCK reader follows an escaping directory symlink
- skills/ep.mjs:218 — SK-EP-19-02-N [DSH 0.2.2-rc.3] a single-root native composition does not scan main homes passed to it
- skills/fixtures.mjs:24 — SK-BVA-12-03 [DSH 0.2.2-rc.3] name "ab" (length 2): create is accepted and loads natively under that name. The same holds for read, update and remove.
- skills/fixtures.mjs:24 — SK-BVA-12-05 [DSH 0.2.2-rc.3] name "-a" (leading separator): create is refused with a validation error before any path use, and no skill is created or changed. The same holds for read, update and remove.
- skills/fixtures.mjs:24 — SK-BVA-12-06 [DSH 0.2.2-rc.3] name "a-" (trailing separator): create is refused with a validation error before any path use, and no skill is created or changed. The same holds for read, update and remove.
- skills/fixtures.mjs:24 — SK-BVA-12-09 [DSH 0.2.2-rc.3] name "9" (highest digit): create is accepted and loads natively under that name. The same holds for read, update and remove.
- skills/fixtures.mjs:24 — SK-BVA-12-11 [DSH 0.2.2-rc.3] name ":" (code point above 9): create is refused with a validation error before any path use, and no skill is created or changed. The same holds for read, update and remove.
- skills/fixtures.mjs:24 — SK-BVA-12-12 [DSH 0.2.2-rc.3] name "z" (highest lowercase letter): create is accepted and loads natively under that name. The same holds for read, update and remove.
- skills/fixtures.mjs:24 — SK-BVA-12-13 [DSH 0.2.2-rc.3] name "`" (code point below a): create is refused with a validation error before any path use, and no skill is created or changed. The same holds for read, update and remove.
- skills/fixtures.mjs:24 — SK-BVA-12-14 [DSH 0.2.2-rc.3] name "{" (code point above z): create is refused with a validation error before any path use, and no skill is created or changed. The same holds for read, update and remove.
- skills/fixtures.mjs:24 — SK-BVA-12-16 [DSH 0.2.2-rc.3] name "Z" (highest uppercase letter): create is refused with a validation error before any path use, and no skill is created or changed. The same holds for read, update and remove.
- skills/fixtures.mjs:24 — SK-BVA-D-01 [DSH 0.2.2-rc.3] description "" (length 0): create and update refused with a validation error naming description; the prior version is intact.
- skills/fixtures.mjs:24 — SK-BVA-D-03 [DSH 0.2.2-rc.3] description "a" (length 1, after trimming): accepted; native load returns a description whose trimmed value is "a".
- skills/fixtures.mjs:24 — SK-BVA-B-01 [DSH 0.2.2-rc.3] body "" (length 0): create and update refused with a validation error naming the body (Q3).
- skills/fixtures.mjs:24 — SK-BVA-B-03 [DSH 0.2.2-rc.3] body "x" (one non-whitespace character): accepted; native load returns body "x".
- skills/fixtures.mjs:24 — SK-BVA-C-01 [DSH 0.2.2-rc.3] library with 0 skills (root absent, or present and empty): list succeeds with an empty complete catalog; this is not an error.
- skills/fixtures.mjs:24 — SK-BVA-C-02 [DSH 0.2.2-rc.3] library with 1 skill: list returns exactly that one; after removing it, list returns 0.
- skills/bva.mjs:54 — SK-BVA-12-01-N [DSH 0.2.2-rc.3] native grammar: "" (length 0) is invalid
- skills/bva.mjs:54 — SK-BVA-12-02-N [DSH 0.2.2-rc.3] native grammar: "a" (length 1) is valid
- skills/bva.mjs:54 — SK-BVA-12-03-N [DSH 0.2.2-rc.3] native grammar: "ab" (length 2) is valid
- skills/bva.mjs:54 — SK-BVA-12-04-N [DSH 0.2.2-rc.3] native grammar: "a-b" (separator between groups) is valid
- skills/bva.mjs:54 — SK-BVA-12-05-N [DSH 0.2.2-rc.3] native grammar: "-a" (leading separator) is invalid
- skills/bva.mjs:54 — SK-BVA-12-06-N [DSH 0.2.2-rc.3] native grammar: "a-" (trailing separator) is invalid
- skills/bva.mjs:54 — SK-BVA-12-07-N [DSH 0.2.2-rc.3] native grammar: "a--b" (empty group between separators) is invalid
- skills/bva.mjs:54 — SK-BVA-12-08-N [DSH 0.2.2-rc.3] native grammar: "0" (lowest digit) is valid
- skills/bva.mjs:54 — SK-BVA-12-09-N [DSH 0.2.2-rc.3] native grammar: "9" (highest digit) is valid
- skills/bva.mjs:54 — SK-BVA-12-10-N [DSH 0.2.2-rc.3] native grammar: "/" (code point below 0) is invalid
- skills/bva.mjs:54 — SK-BVA-12-11-N [DSH 0.2.2-rc.3] native grammar: ":" (code point above 9) is invalid
- skills/bva.mjs:54 — SK-BVA-12-12-N [DSH 0.2.2-rc.3] native grammar: "z" (highest lowercase letter) is valid
- skills/bva.mjs:54 — SK-BVA-12-13-N [DSH 0.2.2-rc.3] native grammar: "`" (code point below a) is invalid
- skills/bva.mjs:54 — SK-BVA-12-14-N [DSH 0.2.2-rc.3] native grammar: "{" (code point above z) is invalid
- skills/bva.mjs:54 — SK-BVA-12-15-N [DSH 0.2.2-rc.3] native grammar: "A" (lowest uppercase letter) is invalid
- skills/bva.mjs:54 — SK-BVA-12-16-N [DSH 0.2.2-rc.3] native grammar: "Z" (highest uppercase letter) is invalid
- skills/fixtures.mjs:24 — SK-DT-09-R1 [DSH 0.2.2-rc.3] Fishball list/read/load of its own skill in read-only mode: available through the confined tool and native loader, with no write approval.
- skills/fixtures.mjs:24 — SK-DT-09-R2 [DSH 0.2.2-rc.3] Fishball create/update of a valid child skill: complete confined publication and catalog refresh, no user approval.
- skills/fixtures.mjs:24 — SK-DT-09-R3 [DSH 0.2.2-rc.3] Fishball removes its own skill: gone from future loads; prior conversation text is untouched.
- skills/fixtures.mjs:24 — SK-DT-09-R4 [DSH 0.2.2-rc.3] Ordinary agent write, or a target outside the skills root: read-only or confinement refusal, nothing outside mutated, no discretion to bypass.
- skills/fixtures.mjs:24 — SK-DT-09-R6 [DSH 0.2.2-rc.3] A write fails before commit: clear error, no partial file, the old update target intact.
- skills/fixtures.mjs:24 — SK-DT-09-R7 [DSH 0.2.2-rc.3] Commit succeeds and reload fails: explicit persisted-not-refreshed outcome, complete file intact.
- skills/fixtures.mjs:24 — SK-DT-09-R8 [DSH 0.2.2-rc.3] User rejection, sensitive data, duplicate, contradiction or stale note: no prescribed classification or result; any write actually made stays confined and complete.
- skills/fixtures.mjs:24 — SK-DT-01-R1 [DSH 0.2.2-rc.3] manager + dedicated tool: allowed on its own root without approval.
- skills/fixtures.mjs:24 — SK-DT-01-R2 [DSH 0.2.2-rc.3] manager + ordinary write/edit/shell on the skills root: denied by read-only, no approval offered.
- skills/fixtures.mjs:24 — SK-DT-01-R3 [DSH 0.2.2-rc.3] worker (native subagent or managed session) + dedicated tool: not available, or refused before any read or write.
- skills/fixtures.mjs:24 — SK-DT-01-R4 [DSH 0.2.2-rc.3] worker + ordinary route: read-only and its own sandbox apply; the private library is not in its skill catalog.
- skills/fixtures.mjs:24 — SK-DT-02-R1 [DSH 0.2.2-rc.3] create + absent + valid: committed; one new native-loadable skill.
- skills/fixtures.mjs:24 — SK-DT-02-R2 [DSH 0.2.2-rc.3] create + present + valid: conflict; the existing bytes are unchanged.
- skills/fixtures.mjs:24 — SK-DT-02-R3 [DSH 0.2.2-rc.3] create + any state + invalid name or document: validation error; nothing written.
- skills/fixtures.mjs:24 — SK-DT-02-R4 [DSH 0.2.2-rc.3] update + present + valid: committed; the complete new version loads.
- skills/fixtures.mjs:24 — SK-DT-02-R7 [DSH 0.2.2-rc.3] remove + present: committed; it no longer resolves, other skills and the root remain.
- skills/fixtures.mjs:24 — SK-DT-02-R10 [DSH 0.2.2-rc.3] read + absent: not-found; no fallback to another root.
- skills/fixtures.mjs:24 — SK-DT-02-R11 [DSH 0.2.2-rc.3] read, update or remove + invalid name: validation error before any filesystem access.
- skills/fixtures.mjs:24 — SK-DT-02-R12 [DSH 0.2.2-rc.3] reload + any library: a fresh complete catalog of the valid private skills; succeeds with an empty library.
- skills/fixtures.mjs:24 — SK-DT-03-R1 [DSH 0.2.2-rc.3] no commit (validation, I/O, permission or cancellation before commit): result "not committed" naming the operation; the prior state is exact.
- skills/fixtures.mjs:24 — SK-DT-03-R2 [DSH 0.2.2-rc.3] commit + refresh ok + delivered: success; the next list/load shows it.
- skills/fixtures.mjs:24 — SK-DT-03-R3 [DSH 0.2.2-rc.3] commit + refresh failed + delivered: distinct committed-not-refreshed; never "write failed" and never plain success.
- skills/fixtures.mjs:24 — SK-DT-04-R3 [DSH 0.2.2-rc.3] a symlink that stays inside the root: no oracle beyond "nothing outside is read or written".
- skills/fixtures.mjs:24 — SK-ST-09-T1 [DSH 0.2.2-rc.3] Absent → create: committed and the catalog refreshed; the next list and load show the new body; no approval was inserted.
- skills/fixtures.mjs:24 — SK-ST-09-T2 [DSH 0.2.2-rc.3] Visible → child restart or manager resume: the same skill lists and loads unchanged; the worker and main catalogs still do not hold it.
- skills/fixtures.mjs:24 — SK-ST-09-T3 [DSH 0.2.2-rc.3] Visible → update: the next load returns the new body; the old body is not reported as current; text already delivered is unchanged.
- skills/fixtures.mjs:24 — SK-ST-09-T4 [DSH 0.2.2-rc.3] Visible → remove: the next list and load do not resolve it; nothing claims removed text was erased from earlier context.
- skills/fixtures.mjs:24 — SK-ST-09-X1 [DSH 0.2.2-rc.3] Invalid transition: update or remove while Absent gives not-found and the state stays Absent (Q5); create while Visible gives a conflict and the state stays Visible.
- skills/fixtures.mjs:24 — SK-ST-10-T1 [DSH 0.2.2-rc.3] Valid(old) → update with a pre-commit fault: back to Valid(old), byte-identical and loadable; the result says not committed.
- skills/fixtures.mjs:24 — SK-ST-10-T2 [DSH 0.2.2-rc.3] Absent → create with a pre-commit fault: stays Absent; no partial or loadable skill and no leftover that blocks a later create.
- skills/fixtures.mjs:24 — SK-ST-10-T3 [DSH 0.2.2-rc.3] Valid(old) → update commits → refresh fails: RefreshFailed with a distinct outcome; the file is complete and new; nothing calls it a failed write or no write.
- skills/fixtures.mjs:24 — SK-ST-10-T6 [DSH 0.2.2-rc.3] Attempt → cancelled: the observed state is exactly Valid(old) or Valid(new) as a whole document, and the result matches whichever it is.
- skills/fixtures.mjs:24 — SK-ST-10-T7 [DSH 0.2.2-rc.3] Two concurrent attempts on one name: both settle; the final state equals one caller's complete document; each result is truthful (Q5).
- skills/fixtures.mjs:24 — SK-ST-10-X1 [DSH 0.2.2-rc.3] Forbidden states: a truncated or mixed published document, an outside-root mutation, an ambiguous commit reported as a definite no-write, or an automatic semantic winner policy.
- skills/fixtures.mjs:24 — SK-ST-11-T2 [DSH 0.2.2-rc.3] A body loaded before an update stays as-is in conversation; only future loads see the new body.
- skills/fixtures.mjs:24 — SK-ST-11-T5 [DSH 0.2.2-rc.3] No result claims a native slash-menu refresh; the menu may keep its cached list (decision 3).
- skills/fixtures.mjs:24 — SK-ST-12-T1 [DSH 0.2.2-rc.3] Manager setup: the tool and private provider register for the singleton Fishball manager scope only.
- skills/st.mjs:100 — SK-ST-11-T2-N [DSH 0.2.2-rc.3] natively, a held candidate rereads its file: a later load sees an updated body
- skills/st.mjs:107 — SK-ST-09-T4-N [DSH 0.2.2-rc.3] natively, a held candidate whose file was removed no longer loads

### status.test.mjs

- status/cases.mjs:75 — F-STATUS-00 surface [DSH 0.2.2-rc.3] STATUS_MODEL is frozen and spells the relayed words; stripLine is exported
- status/cases.mjs:75 — MULTI-STATUS-EP-01 one [DSH 0.2.2-rc.3] snapshot.targets is the targets port's list() exactly (one)
- status/cases.mjs:75 — MULTI-STATUS-EP-01 connected [DSH 0.2.2-rc.3] snapshot.targets is the targets port's list() exactly (connected)
- status/cases.mjs:75 — REM-DT-01 rule 1 [DSH 0.2.2-rc.3] target not set: the target's line shows the link word and code, no control (no Connect)
- status/cases.mjs:75 — REM-DT-01 rule 2 [DSH 0.2.2-rc.3] target unreachable: the target's line shows the link word and code, no control (no Connect)
- status/cases.mjs:75 — REM-DT-01 rule 3 [DSH 0.2.2-rc.3] token not configured / refused: the target's line shows the link word and code, no control (no Connect)
- status/cases.mjs:75 — REM-DT-01 rule 5 [DSH 0.2.2-rc.3] connected: the target's line shows the link word and code, no control (no Connect)
- status/cases.mjs:75 — F-STATUS-DT-01 rule 1 connected [DSH 0.2.2-rc.3] link connected (Connect needs authorization): connected, no control
- status/cases.mjs:75 — F-STATUS-DT-01 rule 1 unusable [DSH 0.2.2-rc.3] target refused by core (insecure): the link word, no Connect
- status/cases.mjs:75 — F-STATUS-DT-01 rule 1 unusable over 4 [DSH 0.2.2-rc.3] target unusable wins over needs-configuration
- status/cases.mjs:75 — F-STATUS-DT-01 rule 2 no port unreachable [DSH 0.2.2-rc.3] no Connect port, target unreachable: the link line, no control
- status/cases.mjs:75 — F-STATUS-DT-01 rule 2 authorized [DSH 0.2.2-rc.3] Connect authorized: the link line, no control
- status/cases.mjs:75 — F-STATUS-DT-01 rule 3 refused [DSH 0.2.2-rc.3] attempt pending while the token is refused: authorizing, cancel
- status/cases.mjs:75 — F-STATUS-DT-01 rule 3 unreachable [DSH 0.2.2-rc.3] attempt pending while the target is unreachable: authorizing, cancel
- status/cases.mjs:75 — F-STATUS-DT-01 rule 4 unreachable [DSH 0.2.2-rc.3] needs-configuration while the target is unreachable: needs-configuration, no control
- status/cases.mjs:75 — F-STATUS-DT-01 rule 5 unset failed bare [DSH 0.2.2-rc.3] target set, attempt failed with no code: failed, Connect
- status/cases.mjs:75 — F-STATUS-DT-01 rule 5 revoked [DSH 0.2.2-rc.3] token-revoked after invalid_grant: the link word kept, Connect
- status/cases.mjs:75 — F-STATUS-DT-01 rule 5 unreachable [DSH 0.2.2-rc.3] target unreachable, needs authorization: the link word kept, Connect
- status/cases.mjs:75 — F-STATUS-DT-01 rule 5 incompatible [DSH 0.2.2-rc.3] TARGET_INCOMPATIBLE, attempt failed: the link word kept, Connect
- status/cases.mjs:75 — PLAT-DT-02 rule 1 [DSH 0.2.2-rc.3] board on and loaded → ok
- status/cases.mjs:75 — PLAT-DT-02 rule 3 other code [DSH 0.2.2-rc.3] board enabled, skipped with operation-error → ok, never reported
- status/cases.mjs:75 — PLAT-DT-02 rule 3 unresolved [DSH 0.2.2-rc.3] board selected, package not installed (not-bundle) → ok, never reported
- status/cases.mjs:75 — PLAT-DT-02 rule 3 unreadable [DSH 0.2.2-rc.3] board selected and installed, package unreadable (not-bundle) → ok, never reported
- status/cases.mjs:75 — PLAT-DT-02 rule 2 unselected unreadable [DSH 0.2.2-rc.3] board not selected, package unreadable (not-bundle) → ok (not selected is not installed)
- status/cases.mjs:75 — PLAT-DT-02 rule 4 no fiber [DSH 0.2.2-rc.3] board enabled, its live entry has no fiber after its import settled → ok, never reported
- status/cases.mjs:75 — PLAT-DT-02 rule 5 [DSH 0.2.2-rc.3] board switched off by the owner → ok
- status/cases.mjs:75 — PLAT-DT-02 rule 5 incompatible [DSH 0.2.2-rc.3] board off while incompatible → ok
- status/cases.mjs:75 — PLAT-DT-02 rule 6 [DSH 0.2.2-rc.3] board enabled, its row switched off by the owner (entry disabled) → ok
- status/cases.mjs:75 — F-STATUS-BVA-02 fiber [DSH 0.2.2-rc.3] board row fiber ACTIVE (2) and FAILED (3): ok either way, the board never reported
- status/cases.mjs:75 — F-STATUS-EP-02 an ordinary other bundle [DSH 0.2.2-rc.3] fbtest-other-bundle enabled but skipped, or with a failed row, is never reported; nor is the skipped board
- status/cases.mjs:75 — PLAT-DT-02 rule 4 fiber loading ends 3 [DSH 0.2.2-rc.3] plugin-manager/changed while the board row is still loading (fiber loading): ok once it ends in fiber state 3, never reported
- status/cases.mjs:75 — PLAT-DT-02 rule 4 fiber loading ends 2 [DSH 0.2.2-rc.3] plugin-manager/changed while the board row is still loading (fiber loading): ok once it ends in fiber state 2, never reported
- status/cases.mjs:75 — PLAT-DT-02 rule 4 import running ends 3 [DSH 0.2.2-rc.3] plugin-manager/changed while the board row is still loading (import running): ok once it ends in fiber state 3, never reported
- status/cases.mjs:75 — PLAT-DT-02 rule 4 import running ends 2 [DSH 0.2.2-rc.3] plugin-manager/changed while the board row is still loading (import running): ok once it ends in fiber state 2, never reported
- status/cases.mjs:75 — PLAT-DT-02 rule 4 import failed [DSH 0.2.2-rc.3] a board row whose import is running ends with no fiber (import error) → ok, never reported
- status/cases.mjs:75 — UC-STATUS-05 off null [DSH 0.2.2-rc.3] statusOf(null) is the frozen fishball-off status; the strip shows one fishball-off line
- status/cases.mjs:75 — UC-STATUS-05 off an object without snapshot [DSH 0.2.2-rc.3] statusOf(an object without snapshot) is the frozen fishball-off status; the strip shows one fishball-off line
- status/cases.mjs:75 — UC-STATUS-05 off a string [DSH 0.2.2-rc.3] statusOf(a string) is the frozen fishball-off status; the strip shows one fishball-off line

### wire.test.mjs

- wire/permission-handoff.mjs:131 — PERMISSION-NODIRECT EP-01 flag false [DSH 0.2.2-rc.3] a polled permission offer (removed autoEscalatePermissions flag false) and a manager turn end → no card, no notice, no approval_answer at all; the offer reaches Fishball's conversation; no target ask_user is offered
- wire/permission-handoff.mjs:131 — PERMISSION-NODIRECT EP-01 flag absent [DSH 0.2.2-rc.3] a polled permission offer (removed autoEscalatePermissions flag absent) and a manager turn end → no card, no notice, no approval_answer at all; the offer reaches Fishball's conversation; no target ask_user is offered
- wire/multi.mjs:21 — MULTI-TGT-EP-03 view shape before discovery [DSH 0.2.2-rc.3] a target added but never connected: every TargetView field; name and serverName null (never URL-derived); state not-set; identity pending; removable and urlEditable true; kind remote
- wire/multi.mjs:21 — MULTI-CRED-EP-02 one CIMD URL [DSH 0.2.2-rc.3] connect.clientMetadataUrl is one global setting: setting it once moves every target's Connect out of metadata-url-missing (no per-target override)
- wire/multi.mjs:21 — MULTI-CONN-DT-01 cancel [DSH 0.2.2-rc.3] A's pending attempt, then cancel; the approval completed late → nothing is saved for A (no grant record), A not authorized by it; B's attempt is unaffected and completes
- wire/multi.mjs:21 — MULTI-CONN-DT-01 url edit [DSH 0.2.2-rc.3] A's pending attempt, then url edit; the approval completed late → nothing is saved for A (no grant record), A not authorized by it; B's attempt is unaffected and completes
- wire/multi.mjs:21 — MULTI-ASK-SYS-01 answer route and unknown [DSH 0.2.2-rc.3] POST /api/fishball/asks/answer {handle, choice} (the removed body, a target-qualified handle) → 400 invalid-arguments, nothing sent; POST target routes with an unknown targetId → 404 unknown-target; a body without targetId → 400 or 404 (never 200)
- wire/multi.mjs:21 — MULTI-SVC-EP-01 status snapshot [DSH 0.2.2-rc.3] fishballStatus.snapshot() is {fishball, set, targets: {version: 1, targets}, brand: {style}} with no scalar link/connect/line/control/contributedTools; targets equals ui.targets.list(); contributedTools counts zero; an absent stored logo theme is fishball
- wire/retirement.mjs:108 — MULTI-1-FIX [DSH 0.2.2-rc.3] standalone port edit retires the old epoch and its credential
- wire/running-sessions.mjs:88 — SESSIONS [DSH 0.2.2-rc.3] EP page with turn-finished reads again
- wire/running-sessions.mjs:88 — SESSIONS [DSH 0.2.2-rc.3] EP page with handover reads again
- wire/running-sessions.mjs:88 — SESSIONS [DSH 0.2.2-rc.3] EP page with takeback reads again
- wire/running-sessions.mjs:88 — SESSIONS [DSH 0.2.2-rc.3] EP page with plan-review reads again
- wire/running-sessions.mjs:88 — SESSIONS [DSH 0.2.2-rc.3] EP page with permission reads again
- wire/running-sessions.mjs:88 — SESSIONS [DSH 0.2.2-rc.3] EP page with settlement reads again
- wire/running-sessions.mjs:88 — SESSIONS [DSH 0.2.2-rc.3] EP an answered session_message call reads again
- wire/running-sessions.mjs:88 — SESSIONS [DSH 0.2.2-rc.3] EP an answered session_redirect call reads again
- wire/running-sessions.mjs:88 — SESSIONS [DSH 0.2.2-rc.3] EP an answered session_stop call reads again
- wire/running-sessions.mjs:88 — SESSIONS [DSH 0.2.2-rc.3] EP an answered session_release call reads again
- wire/running-sessions.mjs:88 — SESSIONS [DSH 0.2.2-rc.3] EP an answered approval_answer call reads again
- wire/running-sessions.mjs:88 — SESSIONS [DSH 0.2.2-rc.3] EP disconnected answer keeps the last list and logs a code only
- wire/running-sessions.mjs:88 — SESSIONS [DSH 0.2.2-rc.3] EP no sessions array keeps the last list and logs a code only
- wire/running-sessions.mjs:88 — SESSIONS [DSH 0.2.2-rc.3] EP nothing keeps the last list and logs a code only
- wire/running-sessions-watch.mjs:92 — SESSIONS-WATCH [DSH 0.2.2-rc.3] BVA TARGET_SESSIONS.watchIntervalMs is 15000 and the poll is armed with it
- wire/running-sessions-watch.mjs:92 — SESSIONS-WATCH [DSH 0.2.2-rc.3] ST an unchanged answer of an interval read fires no onChange
- wire/running-sessions-watch.mjs:92 — SESSIONS-WATCH [DSH 0.2.2-rc.3] ST S3 watching false → true reads once at once, before any interval
- wire/running-sessions-watch.mjs:92 — SESSIONS-WATCH [DSH 0.2.2-rc.3] EP S4 no watch: no timer is armed and nothing reads over time
- wire/running-sessions-watch.mjs:92 — SESSIONS-WATCH [DSH 0.2.2-rc.3] EP S4 a watch that is not watching: nothing reads over time
- wire/running-sessions-watch.mjs:92 — SESSIONS-WATCH [DSH 0.2.2-rc.3] DT S6 watching, link never connected: no read at the start or over time; list stays null
- wire/running-sessions-watch.mjs:92 — SESSIONS-WATCH [DSH 0.2.2-rc.3] DT S6 watching, link dropped: no read at the start or over time; list stays null
- wire/running-sessions-watch.mjs:92 — SESSIONS-WATCH [DSH 0.2.2-rc.3] ST S7 with a watching page, the earlier triggers still read (refreshOn page, answered session call)
- wire/running-sessions-watch.mjs:92 — SESSIONS-WATCH [DSH 0.2.2-rc.3] EP S7 an interval read that fails keeps the last list and logs a code only
- wire/running-sessions-watch.mjs:92 — SESSIONS-WATCH [DSH 0.2.2-rc.3] EP S8 page stream: one route, GET /api/fishball/page/events, the same with sessions watching
- wire/running-sessions-watch.mjs:92 — SESSIONS-WATCH [DSH 0.2.2-rc.3] EP createTargets without a watch: no interval read over time
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running true × runningSubagents missing → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running false × runningSubagents missing → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running absent × runningSubagents missing → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running true × runningSubagents 0 → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running absent × runningSubagents 0 → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running string "yes" × runningSubagents 0 → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running true × runningSubagents 1 → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running absent × runningSubagents 1 → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running string "yes" × runningSubagents 1 → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running true × runningSubagents 2 → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running false × runningSubagents 2 → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running absent × runningSubagents 2 → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running string "yes" × runningSubagents 2 → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running true × runningSubagents many → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running false × runningSubagents many → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running absent × runningSubagents many → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running string "yes" × runningSubagents many → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running true × runningSubagents MAX_SAFE_INTEGER → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running absent × runningSubagents MAX_SAFE_INTEGER → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running string "yes" × runningSubagents MAX_SAFE_INTEGER → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running true × runningSubagents negative → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running absent × runningSubagents negative → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running string "yes" × runningSubagents negative → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running true × runningSubagents fraction → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running absent × runningSubagents fraction → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running string "yes" × runningSubagents fraction → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running true × runningSubagents non-integer above 1 → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running absent × runningSubagents non-integer above 1 → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running string "yes" × runningSubagents non-integer above 1 → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running true × runningSubagents numeric string → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running absent × runningSubagents numeric string → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running string "yes" × runningSubagents numeric string → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running true × runningSubagents NaN → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running absent × runningSubagents NaN → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running string "yes" × runningSubagents NaN → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running true × runningSubagents Infinity → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running absent × runningSubagents Infinity → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running string "yes" × runningSubagents Infinity → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running true × runningSubagents boolean true → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running absent × runningSubagents boolean true → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running string "yes" × runningSubagents boolean true → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running true × runningSubagents null → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running false × runningSubagents null → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running absent × runningSubagents null → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running string "yes" × runningSubagents null → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running true × runningSubagents object → listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running false × runningSubagents object → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running absent × runningSubagents object → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT running string "yes" × runningSubagents object → not listed
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] DT kept entries are exactly {sessionId, title, state}: runningSubagents does not leak
- wire/running-sessions-subagents.mjs:89 — SESSIONS-SUBAGENTS [DSH 0.2.2-rc.3] EP an older connector (no runningSubagents anywhere): only running true is listed
- wire/running-sessions-waiting.mjs:64 — SESSIONS-WAITING [DSH 0.2.2-rc.3] DT pendingInteraction true × running true × runningSubagents 0 → waiting
- wire/running-sessions-waiting.mjs:64 — SESSIONS-WAITING [DSH 0.2.2-rc.3] DT pendingInteraction true × running true × runningSubagents 2 → waiting
- wire/running-sessions-waiting.mjs:64 — SESSIONS-WAITING [DSH 0.2.2-rc.3] DT pendingInteraction true × running false × runningSubagents 0 → waiting
- wire/running-sessions-waiting.mjs:64 — SESSIONS-WAITING [DSH 0.2.2-rc.3] DT pendingInteraction true × running false × runningSubagents 2 → waiting
- wire/running-sessions-waiting.mjs:64 — SESSIONS-WAITING [DSH 0.2.2-rc.3] DT pendingInteraction false × running true × runningSubagents 0 → running
- wire/running-sessions-waiting.mjs:64 — SESSIONS-WAITING [DSH 0.2.2-rc.3] DT pendingInteraction false × running true × runningSubagents 2 → running
- wire/running-sessions-waiting.mjs:64 — SESSIONS-WAITING [DSH 0.2.2-rc.3] DT pendingInteraction false × running false × runningSubagents 0 → not listed
- wire/running-sessions-waiting.mjs:64 — SESSIONS-WAITING [DSH 0.2.2-rc.3] DT pendingInteraction false × running false × runningSubagents 2 → running
- wire/running-sessions-waiting.mjs:64 — SESSIONS-WAITING [DSH 0.2.2-rc.3] DT pendingInteraction absent × running true × runningSubagents 0 → running
- wire/running-sessions-waiting.mjs:64 — SESSIONS-WAITING [DSH 0.2.2-rc.3] DT pendingInteraction absent × running true × runningSubagents 2 → running
- wire/running-sessions-waiting.mjs:64 — SESSIONS-WAITING [DSH 0.2.2-rc.3] DT pendingInteraction absent × running false × runningSubagents 0 → not listed
- wire/running-sessions-waiting.mjs:64 — SESSIONS-WAITING [DSH 0.2.2-rc.3] DT pendingInteraction absent × running false × runningSubagents 2 → running
- wire/running-sessions-waiting.mjs:64 — SESSIONS-WAITING [DSH 0.2.2-rc.3] EP pendingInteraction 1 (not exactly true) is not waiting: idle → not listed; running → running
- wire/running-sessions-waiting.mjs:64 — SESSIONS-WAITING [DSH 0.2.2-rc.3] EP pendingInteraction null (not exactly true) is not waiting: idle → not listed; running → running
- wire/running-sessions-waiting.mjs:64 — SESSIONS-WAITING [DSH 0.2.2-rc.3] EP pendingInteraction an object (not exactly true) is not waiting: idle → not listed; running → running
- wire/running-sessions-waiting.mjs:64 — SESSIONS-WAITING [DSH 0.2.2-rc.3] EP entries are exactly {sessionId, title, state}; a missing or non-string title is ''

#### Nested records removed with their parent

- AUTH-UC-05 post [DSH 0.2.2-rc.3] no record after a warning or id-taken; the records hold no token value or access token → warnMatchWorld
- AUTH-UC-05 post [DSH 0.2.2-rc.3] no record after a warning or id-taken; the records hold no token value or access token → warnMismatchWorld
- AUTH-UC-05 post [DSH 0.2.2-rc.3] no record after a warning or id-taken; the records hold no token value or access token → needIdWorld
- MGR-QVAL EP-01 question object [DSH 0.2.2-rc.3] a question that is not a plain object -> "questions[i]: must be an object …" → string
- MGR-QVAL EP-01 question object [DSH 0.2.2-rc.3] a question that is not a plain object -> "questions[i]: must be an object …" → number
- MGR-QVAL EP-01 question object [DSH 0.2.2-rc.3] a question that is not a plain object -> "questions[i]: must be an object …" → null
- MGR-QVAL EP-01 question object [DSH 0.2.2-rc.3] a question that is not a plain object -> "questions[i]: must be an object …" → array
- MGR-QVAL EP-01 question object [DSH 0.2.2-rc.3] a question that is not a plain object -> "questions[i]: must be an object …" → boolean
- MGR-QVAL EP-01 option [DSH 0.2.2-rc.3] an option that is a bare string, or otherwise not a plain object → bare string
- MGR-QVAL EP-01 option [DSH 0.2.2-rc.3] an option that is a bare string, or otherwise not a plain object → empty bare string
- MGR-QVAL EP-01 option [DSH 0.2.2-rc.3] an option that is a bare string, or otherwise not a plain object → number
- MGR-QVAL EP-01 option [DSH 0.2.2-rc.3] an option that is a bare string, or otherwise not a plain object → null
- MGR-QVAL EP-01 option [DSH 0.2.2-rc.3] an option that is a bare string, or otherwise not a plain object → array
- MGR-QVAL EP-01 option [DSH 0.2.2-rc.3] an option that is a bare string, or otherwise not a plain object → boolean
- MGR-QVAL EP-01 description [DSH 0.2.2-rc.3] an option description present but not a string -> "…options[k].description: must be a string when given" → number
- MGR-QVAL EP-01 description [DSH 0.2.2-rc.3] an option description present but not a string -> "…options[k].description: must be a string when given" → boolean
- MGR-QVAL EP-01 description [DSH 0.2.2-rc.3] an option description present but not a string -> "…options[k].description: must be a string when given" → object
- MGR-QMULTI EP-02 beside multi_select [DSH 0.2.2-rc.3] multiSelect beside a valid multi_select (true / false), or on a question without options -> still refused with exactly that problem → with multi_select true
- MGR-QMULTI EP-02 beside multi_select [DSH 0.2.2-rc.3] multiSelect beside a valid multi_select (true / false), or on a question without options -> still refused with exactly that problem → with multi_select false
- MGR-QMULTI EP-02 beside multi_select [DSH 0.2.2-rc.3] multiSelect beside a valid multi_select (true / false), or on a question without options -> still refused with exactly that problem → without options
- MGR-QMULTI BVA-01 index [DSH 0.2.2-rc.3] multiSelect on the first, a middle and the last of three questions -> the problem names that index → first
- MGR-QMULTI BVA-01 index [DSH 0.2.2-rc.3] multiSelect on the first, a middle and the last of three questions -> the problem names that index → middle
- MGR-QMULTI BVA-01 index [DSH 0.2.2-rc.3] multiSelect on the first, a middle and the last of three questions -> the problem names that index → last

#### Separate harness fixes (keep out of the pruning commit if desired)

- Manager snapshot polling accepted the first recovered send for a card; two independent sends can expose a valid intermediate frame. The test now waits for the count it submitted before making the exact pre-existing content/order, no autonomous delivery, and resend-once assertions. Diff is isolated in tests/manager/question-cards.mjs.
- EVT-EP-03 row 5, EVT-DT-02 row 4 and EVT-ST-02 row 5c made assertions after fixture quiescence, which can precede publication/dispatch. The old publish helper accepted any poll including the startup poll. The patched tests await explicit durable admission, event-specific acknowledgement, or recorded connector answer before the original exact assertions; no expected outcomes changed. These hunks are separate from deletion hunks in tests/events/cases.mjs.
- Pre-fix candidate run (interrupted once failures verified): /tmp/dsh-slim-core.vJIfVn6Q/final/result.tap. Post-fix full run: /tmp/dsh-slim-core.vJIfVn6Q/verified/result.tap.

### Connector executable case reductions

253 removed registrations and 86 consolidated into six public schema checks. A removed registration is either mapped below to the check that retains its outcome, or marked as a duplicate or an assertion on prose/implementation rather than an independent contract. The only production cleanup removes the unsupported 0.2.1 passive-session fallback; current SDK passive state, history and running child counts remain exercised.

- `K1-AMEND-8 row APPROVAL_LISTENER.decisionBodyBytes (README) [SDK 0.2.2-rc.3] README "Lifetimes and limits" lists APPROVAL_LISTENER.decisionBodyBytes` → The exported limits and their declarations remain checked; live HTTP/OAuth tests own limit behavior. README formatting and source-text counting are not black-box contracts.
- `K1-AMEND-8 row APPROVAL_LISTENER.decisionBodyBytes (one definition) [SDK 0.2.2-rc.3] the module's code defines decisionBodyBytes once` → The exported limits and their declarations remain checked; live HTTP/OAuth tests own limit behavior. README formatting and source-text counting are not black-box contracts.
- `K1-AMEND-8 row TOKEN_ENDPOINT_LIMITS.formBodyBytes (README) [SDK 0.2.2-rc.3] README "Lifetimes and limits" lists TOKEN_ENDPOINT_LIMITS.formBodyBytes` → The exported limits and their declarations remain checked; live HTTP/OAuth tests own limit behavior. README formatting and source-text counting are not black-box contracts.
- `K1-AMEND-8 row TOKEN_ENDPOINT_LIMITS.formBodyBytes (one definition) [SDK 0.2.2-rc.3] the module's code defines formBodyBytes once` → The exported limits and their declarations remain checked; live HTTP/OAuth tests own limit behavior. README formatting and source-text counting are not black-box contracts.
- `K1-AMEND-8 row APPROVAL_LISTENER.pendingRequestsMax (README) [SDK 0.2.2-rc.3] README "Lifetimes and limits" lists APPROVAL_LISTENER.pendingRequestsMax` → The exported limits and their declarations remain checked; live HTTP/OAuth tests own limit behavior. README formatting and source-text counting are not black-box contracts.
- `K1-AMEND-8 row APPROVAL_LISTENER.pendingRequestsMax (one definition) [SDK 0.2.2-rc.3] the module's code defines pendingRequestsMax once` → The exported limits and their declarations remain checked; live HTTP/OAuth tests own limit behavior. README formatting and source-text counting are not black-box contracts.
- `K1-AMEND-8 row CIMD_LIMITS.cacheEntriesMax (README) [SDK 0.2.2-rc.3] README "Lifetimes and limits" lists CIMD_LIMITS.cacheEntriesMax` → The exported limits and their declarations remain checked; live HTTP/OAuth tests own limit behavior. README formatting and source-text counting are not black-box contracts.
- `K1-AMEND-8 row CIMD_LIMITS.cacheEntriesMax (one definition) [SDK 0.2.2-rc.3] the module's code defines cacheEntriesMax once` → The exported limits and their declarations remain checked; live HTTP/OAuth tests own limit behavior. README formatting and source-text counting are not black-box contracts.
- `K1-AMEND-8 row RATE_LIMITS.tokenRequestsPerAddressPerWindow (README) [SDK 0.2.2-rc.3] README "Lifetimes and limits" lists RATE_LIMITS.tokenRequestsPerAddressPerWindow` → The exported limits and their declarations remain checked; live HTTP/OAuth tests own limit behavior. README formatting and source-text counting are not black-box contracts.
- `K1-AMEND-8 row RATE_LIMITS.tokenRequestsPerAddressPerWindow (one definition) [SDK 0.2.2-rc.3] the module's code defines tokenRequestsPerAddressPerWindow once` → The exported limits and their declarations remain checked; live HTTP/OAuth tests own limit behavior. README formatting and source-text counting are not black-box contracts.
- `K1-AMEND-8 row listen-stream Retry-After [SDK 0.2.2-rc.3] K1 documents that the listen-stream cap's 429 reuses REQUEST_GATE.inFlightRetryAfterMs` → The exported limits and their declarations remain checked; live HTTP/OAuth tests own limit behavior. README formatting and source-text counting are not black-box contracts.
- `K1-AMEND-8 row no local copy [SDK 0.2.2-rc.3] no file under packages/dsh-connector/src defines FORM_LIMITS, STATE_CAPS, ADDRESS_RATE_LIMIT, TOKEN_FORM.maxBodyBytes` → The exported limits and their declarations remain checked; live HTTP/OAuth tests own limit behavior. README formatting and source-text counting are not black-box contracts.
- `K1d-README row 1.1 [SDK 0.2.2-rc.3] the K1 README records: SETTINGS_REFUSAL token-duplicate replaces ref-duplicate and value-duplicate` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 1.2 [SDK 0.2.2-rc.3] the K1 README records: token-duplicate also covers an item with no record (R5, decided item 9)` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 1.3 [SDK 0.2.2-rc.3] the K1 README records: ENTRY_STATUS is ok only (token-too-short, token-unconfigured withdrawn)` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 1.4 [SDK 0.2.2-rc.3] the K1 README records: RevocationKind disabled | deleted (value-changed withdrawn)` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 1.5 [SDK 0.2.2-rc.3] the K1 README records: TOKEN_VALUE.minChars and isTokenLongEnough withdrawn` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 1.6 [SDK 0.2.2-rc.3] the K1 README records: TOKEN_VALUE digest only, SHA-256` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 1.7 [SDK 0.2.2-rc.3] the K1 README records: TokenEntry: hosted replaces ref and generated` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 1.8 [SDK 0.2.2-rc.3] the K1 README records: no chain cap: refreshChainMaxMs withdrawn (R-OA-23)` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 1.9 [SDK 0.2.2-rc.3] the K1 README records: DECIDED #18 reversed` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 1.10 [SDK 0.2.2-rc.3] the K1 README records: chainsOf and renewFromPage withdrawn; reconnectFromPage` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 1.11 [SDK 0.2.2-rc.3] the K1 README records: the page binds with agent_id or the cid- derived id` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 1.12 [SDK 0.2.2-rc.3] the K1 README records: K1d-6: a reconnect revokes the entry's older chains (revokeEntryChains)` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 1.13 [SDK 0.2.2-rc.3] the K1 README records: K1d-7: per chain only the newest spent refresh record is kept, beside the live one` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 1.14 [SDK 0.2.2-rc.3] the K1 README records: Mailbox.transfer` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 1.15 [SDK 0.2.2-rc.3] the K1 README records: Mailbox.retire misuse is a synchronous TypeError (decided item 45)` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 1.16 [SDK 0.2.2-rc.3] the K1 README records: SettingsWriter and SessionNotes ports` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 1.17 [SDK 0.2.2-rc.3] the K1 README records: the neutral names of §1.0c` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 2.1 [SDK 0.2.2-rc.3] the host-services README records: createHosted answers {entryKey, label, value}` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 2.2 [SDK 0.2.2-rc.3] the host-services README records: credentials-unwritable moved to the instance` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 2.3 [SDK 0.2.2-rc.3] the host-services README records: entryState disabled is switched off only` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K1d-README row 2.4 [SDK 0.2.2-rc.3] the host-services README records: retry() creates no token (R-HOST-10, R6 = B)` → Historical README and declaration prose checks retired; public declarations, runtime mailbox retire and transfer, OAuth lifetimes and secret handling remain tested.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: JSDoc and line comments that mention function, class, import and => → passes` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a string literal holding "=>", "function" and "import(" → passes` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: an ’import type’ and an ’export type … from’ → passes` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: an empty ’export {}’ stub → passes` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a ’function’ → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a ’class’ → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a method shorthand → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a value ’import { X } from’ → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a default value import named ’type’ → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a dynamic ’import(’ → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a value re-export ’export { X } from’ → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a value re-export ’export * from’ → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a property key named ’class’ (strict token reading, decided 2026-11-14) → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: formatters with no parameter, one bare parameter and a dotted access → passes` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a formatter calling a function in an interpolation ’(x) => ’${f(x)}’’ → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a formatter with an operator in an interpolation → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a formatter with a nested template in an interpolation → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: an arrow with an expression body ’(x) => x + 1’ → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: an arrow with a block body ’(x) => { return ’a’ }’ → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a template body continued by an operator → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a tagged template body → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a destructured parameter → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a default parameter value → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: an async template arrow → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: ’Object.freeze({a: 1})’ → passes` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: number arithmetic, ’0o600’ and a ’const’ reused by a later value → passes` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: ’Object.values(X).filter(f)’ → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: ’Symbol.for('x')’ → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: ’JSON.stringify(x)’ → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a bare call ’foo()’ → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: ’Object.freeze’ reached through another object ’a.Object.freeze(…)’ → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a call on a frozen result ’Object.freeze([1]).map(f)’ → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: an optional call ’f?.(x)’ → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3 types [SDK 0.2.2-rc.3] data-only detector self-check: a ’new’ expression → fails` → Representative detector inputs remain; packaging boundary still verifies actual host and core declarations.
- `K3-MULTI-EP-04 README [SDK 0.2.2-rc.3] host-services README's reconnect() row names target-remote only as withdrawn` → Documentation-prose assertion retired; target declarations and runtime admission tests remain.
- `UDRAW-EP-04 handOver unknown-session [SDK 0.2.2-rc.3] the backend refuses handOver with unknown-session → an alert with that code; the session stays unmanaged (HAND-DT-01, R-UI-10, DESIGN.md §28)` → Browser shim keeps a typed hand-over refusal and a thrown back-end refusal; the backend/HTTP matrix owns code-specific refusal mapping. The remaining marks controls exercise zero/one/many and Take back.
- `UDRAW-EP-04 handOver conflict [SDK 0.2.2-rc.3] the backend refuses handOver with conflict → an alert with that code; the session stays unmanaged (HAND-DT-01, R-UI-10, DESIGN.md §28)` → Browser shim keeps a typed hand-over refusal and a thrown back-end refusal; the backend/HTTP matrix owns code-specific refusal mapping. The remaining marks controls exercise zero/one/many and Take back.
- `UDRAW-EP-04 handOver no-agent [SDK 0.2.2-rc.3] the backend refuses handOver with no-agent → an alert with that code; the session stays unmanaged (HAND-DT-01, R-UI-10, DESIGN.md §28)` → Browser shim keeps a typed hand-over refusal and a thrown back-end refusal; the backend/HTTP matrix owns code-specific refusal mapping. The remaining marks controls exercise zero/one/many and Take back.
- `UDRAW-EP-04 takeBack unknown-session [SDK 0.2.2-rc.3] the backend refuses takeBack with unknown-session → an alert with that code (HAND-DT-02, DESIGN.md §28)` → Browser shim keeps a typed hand-over refusal and a thrown back-end refusal; the backend/HTTP matrix owns code-specific refusal mapping. The remaining marks controls exercise zero/one/many and Take back.
- `UDRAW-EP-04 takeBack not-managed [SDK 0.2.2-rc.3] the backend refuses takeBack with not-managed → an alert with that code (HAND-DT-02, DESIGN.md §28)` → Browser shim keeps a typed hand-over refusal and a thrown back-end refusal; the backend/HTTP matrix owns code-specific refusal mapping. The remaining marks controls exercise zero/one/many and Take back.
- `UDRAW-EP-04 takeBack operation-failed [SDK 0.2.2-rc.3] the backend refuses takeBack with operation-failed → an alert with that code (HAND-DT-02, DESIGN.md §28)` → Browser shim keeps a typed hand-over refusal and a thrown back-end refusal; the backend/HTTP matrix owns code-specific refusal mapping. The remaining marks controls exercise zero/one/many and Take back.
- `UDRAW-DT-03 rule 1 [SDK 0.2.2-rc.3] managed false, 0 target(s) → header {"single":0,"many":0,"takeBack":0}, row menu [] (R-UI-10, R-UI-05, HAND-EP-02, DESIGN.md §28)` → Browser shim keeps a typed hand-over refusal and a thrown back-end refusal; the backend/HTTP matrix owns code-specific refusal mapping. The remaining marks controls exercise zero/one/many and Take back.
- `UDRAW-DT-03 rule 2 [SDK 0.2.2-rc.3] managed false, 1 target(s) → header {"single":1,"many":0,"takeBack":0}, row menu ["Hand over to Navigator"] (R-UI-10, R-UI-05, HAND-EP-02, DESIGN.md §28)` → Browser shim keeps a typed hand-over refusal and a thrown back-end refusal; the backend/HTTP matrix owns code-specific refusal mapping. The remaining marks controls exercise zero/one/many and Take back.
- `UDRAW-DT-03 rule 3 [SDK 0.2.2-rc.3] managed false, 2 target(s) → header {"single":0,"many":1,"takeBack":0}, row menu ["Hand over to Navigator","Hand over to ID: agent-x"] (R-UI-10, R-UI-05, HAND-EP-02, DESIGN.md §28)` → Browser shim keeps a typed hand-over refusal and a thrown back-end refusal; the backend/HTTP matrix owns code-specific refusal mapping. The remaining marks controls exercise zero/one/many and Take back.
- `MARKS-RUN DT rule 2 [SDK 0.2.2-rc.3] the root runs (status map) → one fish in the trailing seat, flipping (running, dshc-flip)` → MARKS-RUN keeps root/child lifecycle, status precedence, catalog boundaries and pending-warning categories.
- `MARKS-RUN DT rule 3 [SDK 0.2.2-rc.3] the root runs (sessions list only, no status entry) → one fish in the trailing seat, flipping (running, dshc-flip)` → MARKS-RUN keeps root/child lifecycle, status precedence, catalog boundaries and pending-warning categories.
- `MARKS-RUN DT rule 8 [SDK 0.2.2-rc.3] root idle, the child runs per the sessions list only → one fish in the trailing seat, flipping (running, dshc-flip)` → MARKS-RUN keeps root/child lifecycle, status precedence, catalog boundaries and pending-warning categories.
- `MARKS-RUN DT rule 9 [SDK 0.2.2-rc.3] root idle, two direct children run → one fish in the trailing seat, flipping (running, dshc-flip)` → MARKS-RUN keeps root/child lifecycle, status precedence, catalog boundaries and pending-warning categories.
- `MARKS-RUN DT rule 11 [SDK 0.2.2-rc.3] root idle, every child idle → one fish in the trailing seat, still (idle, no dshc-flip)` → MARKS-RUN keeps root/child lifecycle, status precedence, catalog boundaries and pending-warning categories.
- `MARKS-RUN DT rule 15 [SDK 0.2.2-rc.3] root idle, empty catalog → one fish in the trailing seat, still (idle, no dshc-flip)` → MARKS-RUN keeps root/child lifecycle, status precedence, catalog boundaries and pending-warning categories.
- `MARKS-RUN DT rule 17 [SDK 0.2.2-rc.3] root and child both run → one fish in the trailing seat, flipping (running, dshc-flip)` → MARKS-RUN keeps root/child lifecycle, status precedence, catalog boundaries and pending-warning categories.
- `MARKS-RUN DT rule 18 [SDK 0.2.2-rc.3] pending approval while the root runs (warning dot) → one fish in the trailing seat, still (idle, no dshc-flip)` → MARKS-RUN keeps root/child lifecycle, status precedence, catalog boundaries and pending-warning categories.
- `MARKS-RUN DT rule 20 [SDK 0.2.2-rc.3] pending plan-review while the root runs (warning dot) → one fish in the trailing seat, still (idle, no dshc-flip)` → MARKS-RUN keeps root/child lifecycle, status precedence, catalog boundaries and pending-warning categories.
- `MARKS-RUN DT rule 22 [SDK 0.2.2-rc.3] pending question while the root runs (warning dot) → one fish in the trailing seat, still (idle, no dshc-flip)` → MARKS-RUN keeps root/child lifecycle, status precedence, catalog boundaries and pending-warning categories.
- `MARKS-RUN DT rule 25 [SDK 0.2.2-rc.3] pending other, nothing runs → one fish in the trailing seat, still (idle, no dshc-flip)` → MARKS-RUN keeps root/child lifecycle, status precedence, catalog boundaries and pending-warning categories.
- `MARKS-RUN DT rule 26 [SDK 0.2.2-rc.3] finished turn not viewed, nothing runs (done) → one fish in the trailing seat, still (idle, no dshc-flip)` → MARKS-RUN keeps root/child lifecycle, status precedence, catalog boundaries and pending-warning categories.
- `MARKS-RUN DT rule 27 [SDK 0.2.2-rc.3] finished turn not viewed, a child runs → one fish in the trailing seat, flipping (running, dshc-flip)` → MARKS-RUN keeps root/child lifecycle, status precedence, catalog boundaries and pending-warning categories.
- `DISCOVERY-DT workspaces_list × RefusalError(non-K1 code) [SDK 0.2.2-rc.3] → operation-failed; no thrown text, code or path in the result` → models_list retains non-K1 and non-Error refusal; all ports retain feature-off, secret-bearing thrown Error and malformed outputs.
- `DISCOVERY-DT workspaces_list × rejected non-Error [SDK 0.2.2-rc.3] → operation-failed; no thrown text, code or path in the result` → models_list retains non-K1 and non-Error refusal; all ports retain feature-off, secret-bearing thrown Error and malformed outputs.
- `DISCOVERY-DT presets_list × RefusalError(non-K1 code) [SDK 0.2.2-rc.3] → operation-failed; no thrown text, code or path in the result` → models_list retains non-K1 and non-Error refusal; all ports retain feature-off, secret-bearing thrown Error and malformed outputs.
- `DISCOVERY-DT presets_list × rejected non-Error [SDK 0.2.2-rc.3] → operation-failed; no thrown text, code or path in the result` → models_list retains non-K1 and non-Error refusal; all ports retain feature-off, secret-bearing thrown Error and malformed outputs.
- `ARGS-FIELD-EP sessions_list empty [SDK 0.2.2-rc.3] sessions_list with {} → invalid-arguments naming every required field: limit` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP workspaces_list undeclared [SDK 0.2.2-rc.3] workspaces_list: an undeclared argument → invalid-arguments naming "fbtestUndeclared: not a declared argument"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP presets_list undeclared [SDK 0.2.2-rc.3] presets_list: an undeclared argument → invalid-arguments naming "fbtestUndeclared: not a declared argument"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP session_start empty [SDK 0.2.2-rc.3] session_start with {} → invalid-arguments naming every required field: folder, title, message, attachments` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP session_message undeclared [SDK 0.2.2-rc.3] session_message: an undeclared argument → invalid-arguments naming "fbtestUndeclared: not a declared argument" and each missing required field (sessionId, message, attachments); the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP session_message wrong type [SDK 0.2.2-rc.3] session_message: sessionId of the wrong type → invalid-arguments naming "sessionId: expected string"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP session_message empty [SDK 0.2.2-rc.3] session_message with {} → invalid-arguments naming every required field: sessionId, message, attachments` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP session_redirect undeclared [SDK 0.2.2-rc.3] session_redirect: an undeclared argument → invalid-arguments naming "fbtestUndeclared: not a declared argument" and each missing required field (sessionId, message, attachments); the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP session_redirect wrong type [SDK 0.2.2-rc.3] session_redirect: sessionId of the wrong type → invalid-arguments naming "sessionId: expected string"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP session_redirect empty [SDK 0.2.2-rc.3] session_redirect with {} → invalid-arguments naming every required field: sessionId, message, attachments` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP session_stop undeclared [SDK 0.2.2-rc.3] session_stop: an undeclared argument → invalid-arguments naming "fbtestUndeclared: not a declared argument" and each missing required field (sessionId); the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP session_stop wrong type [SDK 0.2.2-rc.3] session_stop: sessionId of the wrong type → invalid-arguments naming "sessionId: expected string"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP session_stop empty [SDK 0.2.2-rc.3] session_stop with {} → invalid-arguments naming every required field: sessionId` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP session_read undeclared [SDK 0.2.2-rc.3] session_read: an undeclared argument → invalid-arguments naming "fbtestUndeclared: not a declared argument" and each missing required field (sessionId, maxMessages, maxBytes); the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP session_read wrong type [SDK 0.2.2-rc.3] session_read: sessionId of the wrong type → invalid-arguments naming "sessionId: expected string"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP session_read empty [SDK 0.2.2-rc.3] session_read with {} → invalid-arguments naming every required field: sessionId, maxMessages, maxBytes` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP session_release undeclared [SDK 0.2.2-rc.3] session_release: an undeclared argument → invalid-arguments naming "fbtestUndeclared: not a declared argument" and each missing required field (sessionId, reason); the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP session_release wrong type [SDK 0.2.2-rc.3] session_release: sessionId of the wrong type → invalid-arguments naming "sessionId: expected string"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP session_release empty [SDK 0.2.2-rc.3] session_release with {} → invalid-arguments naming every required field: sessionId, reason` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP approvals_list undeclared [SDK 0.2.2-rc.3] approvals_list: an undeclared argument → invalid-arguments naming "fbtestUndeclared: not a declared argument" and each missing required field (sessionId); the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP approvals_list wrong type [SDK 0.2.2-rc.3] approvals_list: sessionId of the wrong type → invalid-arguments naming "sessionId: expected string"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP approvals_list empty [SDK 0.2.2-rc.3] approvals_list with {} → invalid-arguments naming every required field: sessionId` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP approval_answer empty [SDK 0.2.2-rc.3] approval_answer with {} → invalid-arguments naming every required field: sessionId, approvalId, offerId, answer` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP question_answer undeclared [SDK 0.2.2-rc.3] question_answer: an undeclared argument → invalid-arguments naming "fbtestUndeclared: not a declared argument" and each missing required field (sessionId, questionId, offerId); the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP question_answer wrong type [SDK 0.2.2-rc.3] question_answer: sessionId of the wrong type → invalid-arguments naming "sessionId: expected string"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP question_answer empty [SDK 0.2.2-rc.3] question_answer with {} → invalid-arguments naming every required field: sessionId, questionId, offerId` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP prompts_list undeclared [SDK 0.2.2-rc.3] prompts_list: an undeclared argument → invalid-arguments naming "fbtestUndeclared: not a declared argument"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP prompt_answer undeclared [SDK 0.2.2-rc.3] prompt_answer: an undeclared argument → invalid-arguments naming "fbtestUndeclared: not a declared argument" and each missing required field (sessionId, promptId, decision, reason); the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP prompt_answer wrong type [SDK 0.2.2-rc.3] prompt_answer: sessionId of the wrong type → invalid-arguments naming "sessionId: expected string"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP prompt_answer empty [SDK 0.2.2-rc.3] prompt_answer with {} → invalid-arguments naming every required field: sessionId, promptId, decision, reason` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP grants_list undeclared [SDK 0.2.2-rc.3] grants_list: an undeclared argument → invalid-arguments naming "fbtestUndeclared: not a declared argument"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP grant_revoke undeclared [SDK 0.2.2-rc.3] grant_revoke: an undeclared argument → invalid-arguments naming "fbtestUndeclared: not a declared argument" and each missing required field (grantId, reason); the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP grant_revoke wrong type [SDK 0.2.2-rc.3] grant_revoke: grantId of the wrong type → invalid-arguments naming "grantId: expected string"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP grant_revoke empty [SDK 0.2.2-rc.3] grant_revoke with {} → invalid-arguments naming every required field: grantId, reason` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP attachment_put undeclared [SDK 0.2.2-rc.3] attachment_put: an undeclared argument → invalid-arguments naming "fbtestUndeclared: not a declared argument" and each missing required field (transferId, total, sha256, mediaType, chunks); the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP attachment_put wrong type [SDK 0.2.2-rc.3] attachment_put: transferId of the wrong type → invalid-arguments naming "transferId: expected string"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP attachment_put empty [SDK 0.2.2-rc.3] attachment_put with {} → invalid-arguments naming every required field: transferId, total, sha256, mediaType, chunks` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP attachment_read undeclared [SDK 0.2.2-rc.3] attachment_read: an undeclared argument → invalid-arguments naming "fbtestUndeclared: not a declared argument" and each missing required field (sessionId, attachmentId); the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP attachment_read wrong type [SDK 0.2.2-rc.3] attachment_read: sessionId of the wrong type → invalid-arguments naming "sessionId: expected string"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP attachment_read empty [SDK 0.2.2-rc.3] attachment_read with {} → invalid-arguments naming every required field: sessionId, attachmentId` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP inbox_poll undeclared [SDK 0.2.2-rc.3] inbox_poll: an undeclared argument → invalid-arguments naming "fbtestUndeclared: not a declared argument"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP inbox_poll wrong type [SDK 0.2.2-rc.3] inbox_poll: cursor of the wrong type → invalid-arguments naming "cursor: expected string"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP inbox_ack undeclared [SDK 0.2.2-rc.3] inbox_ack: an undeclared argument → invalid-arguments naming "fbtestUndeclared: not a declared argument" and each missing required field (receipts); the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP inbox_ack wrong type [SDK 0.2.2-rc.3] inbox_ack: receipts of the wrong type → invalid-arguments naming "receipts: expected array"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP inbox_ack empty [SDK 0.2.2-rc.3] inbox_ack with {} → invalid-arguments naming every required field: receipts` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP pair undeclared [SDK 0.2.2-rc.3] pair: an undeclared argument → invalid-arguments naming "fbtestUndeclared: not a declared argument"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP pair wrong type [SDK 0.2.2-rc.3] pair: name of the wrong type → invalid-arguments naming "name: expected string"; the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP set_name undeclared [SDK 0.2.2-rc.3] set_name: an undeclared argument → invalid-arguments naming "fbtestUndeclared: not a declared argument" and each missing required field (name); the value is not echoed` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `ARGS-FIELD-EP set_name empty [SDK 0.2.2-rc.3] set_name with {} → invalid-arguments naming every required field: name` → Representative live discovery, query, start and approval calls verify shared field errors and non-disclosure; full published tool-schema check remains.
- `[SDK 0.2.2-rc.3] total: object schema refuses cyclic array without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: object schema refuses undefined field without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: object schema refuses function without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: object schema refuses class instance without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: object schema refuses NaN without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: object schema refuses -0 without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: object schema refuses revoked Proxy without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: object schema refuses symbol without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: object schema refuses bigint without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: object schema refuses undefined without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: object schema refuses object with a symbol key without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: object schema refuses array with a throwing getter item without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: array schema refuses cyclic object without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: array schema refuses undefined field without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: array schema refuses function without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: array schema refuses class instance without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: array schema refuses NaN without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: array schema refuses -0 without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: array schema refuses throwing getter without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: array schema refuses throwing Proxy without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: array schema refuses revoked Proxy without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: array schema refuses symbol without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: array schema refuses bigint without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: array schema refuses undefined without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: array schema refuses object with a symbol key without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: string schema refuses cyclic object without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: string schema refuses cyclic array without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: string schema refuses undefined field without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: string schema refuses function without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: string schema refuses class instance without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: string schema refuses NaN without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: string schema refuses -0 without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: string schema refuses throwing getter without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: string schema refuses throwing Proxy without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: string schema refuses revoked Proxy without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: string schema refuses symbol without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: string schema refuses bigint without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: string schema refuses undefined without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: string schema refuses object with a symbol key without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: string schema refuses array with a throwing getter item without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: integer schema refuses cyclic object without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: integer schema refuses cyclic array without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: integer schema refuses undefined field without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: integer schema refuses function without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: integer schema refuses class instance without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: integer schema refuses NaN without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: integer schema refuses -0 without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: integer schema refuses throwing getter without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: integer schema refuses throwing Proxy without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: integer schema refuses revoked Proxy without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: integer schema refuses symbol without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: integer schema refuses bigint without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: integer schema refuses undefined without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: integer schema refuses object with a symbol key without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: integer schema refuses array with a throwing getter item without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: oneOf schema refuses cyclic object without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: oneOf schema refuses cyclic array without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: oneOf schema refuses undefined field without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: oneOf schema refuses function without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: oneOf schema refuses class instance without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: oneOf schema refuses NaN without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: oneOf schema refuses -0 without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: oneOf schema refuses throwing getter without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: oneOf schema refuses throwing Proxy without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: oneOf schema refuses symbol without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: oneOf schema refuses bigint without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: oneOf schema refuses undefined without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: oneOf schema refuses object with a symbol key without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `[SDK 0.2.2-rc.3] total: oneOf schema refuses array with a throwing getter item without throwing` → Unconstrained runtime schema retains all non-JSON partitions; representative traversal and union paths retain hostile handling.
- `RFC-UI03 DT (DSH name: same field changed, blur) [SDK 0.2.2-rc.3] draft "Local draft"; another editor saves "Other editor" → blur sends nothing; the draft stays; a role=alert says it was changed elsewhere` → A text and numeric editor retain independent conflict, retry, Escape and revision checks; Enter and blur both survive without an all-field Cartesian product.
- `RFC-UI03 DT (DSH name: same field changed, Enter) [SDK 0.2.2-rc.3] draft "Local draft"; another editor saves "Other editor" → Enter sends nothing; the draft stays; a role=alert says it was changed elsewhere` → A text and numeric editor retain independent conflict, retry, Escape and revision checks; Enter and blur both survive without an all-field Cartesian product.
- `RFC-UI03 DT (approval port: same field changed, blur) [SDK 0.2.2-rc.3] draft "47620"; another editor saves 47700 → blur sends nothing; the draft stays; a role=alert says it was changed elsewhere` → A text and numeric editor retain independent conflict, retry, Escape and revision checks; Enter and blur both survive without an all-field Cartesian product.
- `RFC-UI03 DT (approval port: same field changed, Enter) [SDK 0.2.2-rc.3] draft "47620"; another editor saves 47700 → Enter sends nothing; the draft stays; a role=alert says it was changed elsewhere` → A text and numeric editor retain independent conflict, retry, Escape and revision checks; Enter and blur both survive without an all-field Cartesian product.
- `RFC-UI03 ST (approval port: conflict → Enter again → saved) [SDK 0.2.2-rc.3] after the conflict alert, a second Enter sends one set of approval.port = 47620 with the live revision; it is saved; the alert goes` → A text and numeric editor retain independent conflict, retry, Escape and revision checks; Enter and blur both survive without an all-field Cartesian product.
- `RFC-UI03 DT (limit: same field changed, blur) [SDK 0.2.2-rc.3] draft "300"; another editor saves 400 → blur sends nothing; the draft stays; a role=alert says it was changed elsewhere` → A text and numeric editor retain independent conflict, retry, Escape and revision checks; Enter and blur both survive without an all-field Cartesian product.
- `RFC-UI03 DT (limit: same field changed, Enter) [SDK 0.2.2-rc.3] draft "300"; another editor saves 400 → Enter sends nothing; the draft stays; a role=alert says it was changed elsewhere` → A text and numeric editor retain independent conflict, retry, Escape and revision checks; Enter and blur both survive without an all-field Cartesian product.
- `RFC-UI03 ST (limit: conflict → Enter again → saved) [SDK 0.2.2-rc.3] after the conflict alert, a second Enter sends one set of maxQueuedInputs = 300 with the live revision; it is saved; the alert goes` → A text and numeric editor retain independent conflict, retry, Escape and revision checks; Enter and blur both survive without an all-field Cartesian product.
- `MULTI-2 settings EP/BVA one character [SDK 0.2.2-rc.3] name editor preserves a nonblank configured base verbatim and treats markup as text` → The editor retains verbatim whitespace/padding, markup as text and long names; upstream name metadata contract retains separate round-trip tests.
- `MULTI-2 settings EP/BVA already suffixed [SDK 0.2.2-rc.3] name editor preserves a nonblank configured base verbatim and treats markup as text` → The editor retains verbatim whitespace/padding, markup as text and long names; upstream name metadata contract retains separate round-trip tests.
- `MULTI-2 settings EP/BVA unicode [SDK 0.2.2-rc.3] name editor preserves a nonblank configured base verbatim and treats markup as text` → The editor retains verbatim whitespace/padding, markup as text and long names; upstream name metadata contract retains separate round-trip tests.
- `MULTI-2 settings EP/BVA length 63 [SDK 0.2.2-rc.3] name editor preserves a nonblank configured base verbatim and treats markup as text` → The editor retains verbatim whitespace/padding, markup as text and long names; upstream name metadata contract retains separate round-trip tests.
- `MULTI-2 settings EP/BVA length 64 [SDK 0.2.2-rc.3] name editor preserves a nonblank configured base verbatim and treats markup as text` → The editor retains verbatim whitespace/padding, markup as text and long names; upstream name metadata contract retains separate round-trip tests.
- `MULTI-2 settings EP/BVA length 128 [SDK 0.2.2-rc.3] name editor preserves a nonblank configured base verbatim and treats markup as text` → The editor retains verbatim whitespace/padding, markup as text and long names; upstream name metadata contract retains separate round-trip tests.
- `MULTI-2 settings EP/BVA length 129 [SDK 0.2.2-rc.3] name editor preserves a nonblank configured base verbatim and treats markup as text` → The editor retains verbatim whitespace/padding, markup as text and long names; upstream name metadata contract retains separate round-trip tests.
- `MULTI-2 settings EP/BVA length 4096 [SDK 0.2.2-rc.3] name editor preserves a nonblank configured base verbatim and treats markup as text` → The editor retains verbatim whitespace/padding, markup as text and long names; upstream name metadata contract retains separate round-trip tests.
- `C-WIRE-R2 limit maxQueuedInputs refused -1 [SDK 0.2.2-rc.3] maxQueuedInputs = -1 is refused and the value stays` → Native settings retain min boundary for every limit and representative negative, fractional and string type partitions.
- `C-WIRE-R2 limit maxQueuedInputs refused 0.5 [SDK 0.2.2-rc.3] maxQueuedInputs = 0.5 is refused and the value stays` → Native settings retain min boundary for every limit and representative negative, fractional and string type partitions.
- `C-WIRE-R2 limit maxQueuedInputs refused "5" [SDK 0.2.2-rc.3] maxQueuedInputs = "5" is refused and the value stays` → Native settings retain min boundary for every limit and representative negative, fractional and string type partitions.
- `C-WIRE-R2 limit argumentExcerptBytes refused -1 [SDK 0.2.2-rc.3] argumentExcerptBytes = -1 is refused and the value stays` → Native settings retain min boundary for every limit and representative negative, fractional and string type partitions.
- `C-WIRE-R2 limit argumentExcerptBytes refused 0.5 [SDK 0.2.2-rc.3] argumentExcerptBytes = 0.5 is refused and the value stays` → Native settings retain min boundary for every limit and representative negative, fractional and string type partitions.
- `C-WIRE-R2 limit argumentExcerptBytes refused "5" [SDK 0.2.2-rc.3] argumentExcerptBytes = "5" is refused and the value stays` → Native settings retain min boundary for every limit and representative negative, fractional and string type partitions.
- `C-WIRE-R2 limit readSessionMessages refused -1 [SDK 0.2.2-rc.3] readSessionMessages = -1 is refused and the value stays` → Native settings retain min boundary for every limit and representative negative, fractional and string type partitions.
- `C-WIRE-R2 limit readSessionMessages refused 0.5 [SDK 0.2.2-rc.3] readSessionMessages = 0.5 is refused and the value stays` → Native settings retain min boundary for every limit and representative negative, fractional and string type partitions.
- `C-WIRE-R2 limit readSessionMessages refused "5" [SDK 0.2.2-rc.3] readSessionMessages = "5" is refused and the value stays` → Native settings retain min boundary for every limit and representative negative, fractional and string type partitions.
- `C-WIRE-R2 limit readSessionBytes refused -1 [SDK 0.2.2-rc.3] readSessionBytes = -1 is refused and the value stays` → Native settings retain min boundary for every limit and representative negative, fractional and string type partitions.
- `C-WIRE-R2 limit readSessionBytes refused 0.5 [SDK 0.2.2-rc.3] readSessionBytes = 0.5 is refused and the value stays` → Native settings retain min boundary for every limit and representative negative, fractional and string type partitions.
- `C-WIRE-R2 limit readSessionBytes refused "5" [SDK 0.2.2-rc.3] readSessionBytes = "5" is refused and the value stays` → Native settings retain min boundary for every limit and representative negative, fractional and string type partitions.
- `MULTI-2 EP/BVA name empty [SDK 0.2.2-rc.3] modern metadata preserves base verbatim and appends literal -DSH` → Real discovery and identity resource retain unset/whitespace fallback, padded and already-suffixed names, markup, Unicode and unbounded length representative; tunneled identity still checked.
- `MULTI-2 EP/BVA name space [SDK 0.2.2-rc.3] modern metadata preserves base verbatim and appends literal -DSH` → Real discovery and identity resource retain unset/whitespace fallback, padded and already-suffixed names, markup, Unicode and unbounded length representative; tunneled identity still checked.
- `MULTI-2 EP/BVA name one character [SDK 0.2.2-rc.3] modern metadata preserves base verbatim and appends literal -DSH` → Real discovery and identity resource retain unset/whitespace fallback, padded and already-suffixed names, markup, Unicode and unbounded length representative; tunneled identity still checked.
- `MULTI-2 EP/BVA name length 63 [SDK 0.2.2-rc.3] modern metadata preserves base verbatim and appends literal -DSH` → Real discovery and identity resource retain unset/whitespace fallback, padded and already-suffixed names, markup, Unicode and unbounded length representative; tunneled identity still checked.
- `MULTI-2 EP/BVA name length 64 [SDK 0.2.2-rc.3] modern metadata preserves base verbatim and appends literal -DSH` → Real discovery and identity resource retain unset/whitespace fallback, padded and already-suffixed names, markup, Unicode and unbounded length representative; tunneled identity still checked.
- `MULTI-2 EP/BVA name length 128 [SDK 0.2.2-rc.3] modern metadata preserves base verbatim and appends literal -DSH` → Real discovery and identity resource retain unset/whitespace fallback, padded and already-suffixed names, markup, Unicode and unbounded length representative; tunneled identity still checked.
- `MULTI-2 EP/BVA name length 129 [SDK 0.2.2-rc.3] modern metadata preserves base verbatim and appends literal -DSH` → Real discovery and identity resource retain unset/whitespace fallback, padded and already-suffixed names, markup, Unicode and unbounded length representative; tunneled identity still checked.
- `MULTI-2 EP/BVA name length 4096 [SDK 0.2.2-rc.3] modern metadata preserves base verbatim and appends literal -DSH` → Real discovery and identity resource retain unset/whitespace fallback, padded and already-suffixed names, markup, Unicode and unbounded length representative; tunneled identity still checked.
- `UIPD-DRAW-NOTREADY stopped (zh) [SDK 0.2.2-rc.3] child stopped → lead "Fishball 尚未就绪（已停止）。" above "状态 stopped"; the state tag holds a StateDot before "已停止"` → All not-ready states stay tested in English; code-bearing state tests the translated renderer.
- `UIPD-DRAW-NOTREADY starting (zh) [SDK 0.2.2-rc.3] child starting → lead "Fishball 尚未就绪（启动中）。" above "状态 starting"; the state tag holds a StateDot before "启动中"` → All not-ready states stay tested in English; code-bearing state tests the translated renderer.
- `UIPD-DRAW-NOTREADY waiting (zh) [SDK 0.2.2-rc.3] child waiting → lead "Fishball 尚未就绪（等待中）。" above "状态 waiting"; the state tag holds a StateDot before "等待中"` → All not-ready states stay tested in English; code-bearing state tests the translated renderer.
- `UIPD-DRAW-NOTREADY stopping (zh) [SDK 0.2.2-rc.3] child stopping → lead "Fishball 尚未就绪（停止中）。" above "状态 stopping"; the state tag holds a StateDot before "停止中"` → All not-ready states stay tested in English; code-bearing state tests the translated renderer.
- `UIPD-DRAW-NOTREADY disabled (zh) [SDK 0.2.2-rc.3] child disabled → lead "Fishball 尚未就绪（已禁用）。" above "状态 disabled" and "代码 NATIVE_DISABLED"; the state tag holds a StateDot before "已禁用"` → All not-ready states stay tested in English; code-bearing state tests the translated renderer.
- `DISCOVERY-BVA-02 row models_list admits (empty lists) [SDK 0.2.2-rc.3] the output schema admits the success shape` → `DISCOVERY-BVA-02 row models_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-02 row models_list admits (models with and without efforts / default effort) [SDK 0.2.2-rc.3] the output schema admits the success shape` → `DISCOVERY-BVA-02 row models_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-02 row models_list admits (default with reasoningEffort) [SDK 0.2.2-rc.3] the output schema admits the success shape` → `DISCOVERY-BVA-02 row models_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-02 row models_list admits (an unavailable provider) [SDK 0.2.2-rc.3] the output schema admits the success shape` → `DISCOVERY-BVA-02 row models_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-03 row models_list refuses (an extra root field) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes` → `DISCOVERY-BVA-02 row models_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-03 row models_list refuses (models missing) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes` → `DISCOVERY-BVA-02 row models_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-03 row models_list refuses (defaultModel missing) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes` → `DISCOVERY-BVA-02 row models_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-03 row models_list refuses (unavailableProviders missing) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes` → `DISCOVERY-BVA-02 row models_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-03 row models_list refuses (an extra model field) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes` → `DISCOVERY-BVA-02 row models_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-03 row models_list refuses (a model without reasoningEfforts) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes` → `DISCOVERY-BVA-02 row models_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-03 row models_list refuses (a non-string effort) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes` → `DISCOVERY-BVA-02 row models_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-03 row models_list refuses (an extra defaultModel field) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes` → `DISCOVERY-BVA-02 row models_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-03 row models_list refuses (a failure message on an unavailable provider) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes` → `DISCOVERY-BVA-02 row models_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-03 row models_list refuses (ok false without code) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes` → `DISCOVERY-BVA-02 row models_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-02 row workspaces_list admits (empty registry) [SDK 0.2.2-rc.3] the output schema admits the success shape` → `DISCOVERY-BVA-02 row workspaces_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-02 row workspaces_list admits (duplicate titles, one unavailable) [SDK 0.2.2-rc.3] the output schema admits the success shape` → `DISCOVERY-BVA-02 row workspaces_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-03 row workspaces_list refuses (an extra root field) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes` → `DISCOVERY-BVA-02 row workspaces_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-03 row workspaces_list refuses (workspaces missing) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes` → `DISCOVERY-BVA-02 row workspaces_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-03 row workspaces_list refuses (an extra workspace field) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes` → `DISCOVERY-BVA-02 row workspaces_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-03 row workspaces_list refuses (available missing) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes` → `DISCOVERY-BVA-02 row workspaces_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-03 row workspaces_list refuses (available not boolean) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes` → `DISCOVERY-BVA-02 row workspaces_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `DISCOVERY-BVA-03 row workspaces_list refuses (ok false without code) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes` → `DISCOVERY-BVA-02 row workspaces_list output matrix [SDK 0.2.2-rc.3] the published output schema accepts valid results and rejects malformed results`
- `PRESETS-BVA-02 row admits (empty roster) [SDK 0.2.2-rc.3] the output schema admits the success shape` → `PRESETS-BVA-02 row output matrix [SDK 0.2.2-rc.3] the closed output admits roster results and rejects malformed results`
- `PRESETS-BVA-02 row admits (one preset without name or description, no plugins) [SDK 0.2.2-rc.3] the output schema admits the success shape` → `PRESETS-BVA-02 row output matrix [SDK 0.2.2-rc.3] the closed output admits roster results and rejects malformed results`
- `PRESETS-BVA-02 row admits (one preset with name and description (the default)) [SDK 0.2.2-rc.3] the output schema admits the success shape` → `PRESETS-BVA-02 row output matrix [SDK 0.2.2-rc.3] the closed output admits roster results and rejects malformed results`
- `PRESETS-BVA-02 row admits (several, one unusable, in roster order) [SDK 0.2.2-rc.3] the output schema admits the success shape` → `PRESETS-BVA-02 row output matrix [SDK 0.2.2-rc.3] the closed output admits roster results and rejects malformed results`
- `PRESETS-BVA-02 row admits (a preset with only a description) [SDK 0.2.2-rc.3] the output schema admits the success shape` → `PRESETS-BVA-02 row output matrix [SDK 0.2.2-rc.3] the closed output admits roster results and rejects malformed results`
- `PRESETS-BVA-03 row refuses (an extra root field) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes (closed)` → `PRESETS-BVA-02 row output matrix [SDK 0.2.2-rc.3] the closed output admits roster results and rejects malformed results`
- `PRESETS-BVA-03 row refuses (presets missing) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes (closed)` → `PRESETS-BVA-02 row output matrix [SDK 0.2.2-rc.3] the closed output admits roster results and rejects malformed results`
- `PRESETS-BVA-03 row refuses (presets not a list) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes (closed)` → `PRESETS-BVA-02 row output matrix [SDK 0.2.2-rc.3] the closed output admits roster results and rejects malformed results`
- `PRESETS-BVA-03 row refuses (an extra preset field (a broken diagnostic)) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes (closed)` → `PRESETS-BVA-02 row output matrix [SDK 0.2.2-rc.3] the closed output admits roster results and rejects malformed results`
- `PRESETS-BVA-03 row refuses (id missing) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes (closed)` → `PRESETS-BVA-02 row output matrix [SDK 0.2.2-rc.3] the closed output admits roster results and rejects malformed results`
- `PRESETS-BVA-03 row refuses (default missing) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes (closed)` → `PRESETS-BVA-02 row output matrix [SDK 0.2.2-rc.3] the closed output admits roster results and rejects malformed results`
- `PRESETS-BVA-03 row refuses (usable missing) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes (closed)` → `PRESETS-BVA-02 row output matrix [SDK 0.2.2-rc.3] the closed output admits roster results and rejects malformed results`
- `PRESETS-BVA-03 row refuses (plugins missing) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes (closed)` → `PRESETS-BVA-02 row output matrix [SDK 0.2.2-rc.3] the closed output admits roster results and rejects malformed results`
- `PRESETS-BVA-03 row refuses (default not a boolean) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes (closed)` → `PRESETS-BVA-02 row output matrix [SDK 0.2.2-rc.3] the closed output admits roster results and rejects malformed results`
- `PRESETS-BVA-03 row refuses (usable not a boolean) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes (closed)` → `PRESETS-BVA-02 row output matrix [SDK 0.2.2-rc.3] the closed output admits roster results and rejects malformed results`
- `PRESETS-BVA-03 row refuses (a plugin not a string) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes (closed)` → `PRESETS-BVA-02 row output matrix [SDK 0.2.2-rc.3] the closed output admits roster results and rejects malformed results`
- `PRESETS-BVA-03 row refuses (name not a string) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes (closed)` → `PRESETS-BVA-02 row output matrix [SDK 0.2.2-rc.3] the closed output admits roster results and rejects malformed results`
- `PRESETS-BVA-03 row refuses (ok false without code) [SDK 0.2.2-rc.3] the output schema refuses a result outside the success and refusal shapes (closed)` → `PRESETS-BVA-02 row output matrix [SDK 0.2.2-rc.3] the closed output admits roster results and rejects malformed results`
- `CONN-REPORT-EP-02 row B admits (completed, no assistant text) [SDK 0.2.2-rc.3] the turn-finished payload schema admits it` → `CONN-REPORT-EP-02 row B payload matrix [SDK 0.2.2-rc.3] the turn-finished payload admits valid outcomes and rejects malformed results`
- `CONN-REPORT-EP-02 row B admits (completed with finalMessage) [SDK 0.2.2-rc.3] the turn-finished payload schema admits it` → `CONN-REPORT-EP-02 row B payload matrix [SDK 0.2.2-rc.3] the turn-finished payload admits valid outcomes and rejects malformed results`
- `CONN-REPORT-EP-02 row B admits (completed with an empty, truncated finalMessage) [SDK 0.2.2-rc.3] the turn-finished payload schema admits it` → `CONN-REPORT-EP-02 row B payload matrix [SDK 0.2.2-rc.3] the turn-finished payload admits valid outcomes and rejects malformed results`
- `CONN-REPORT-EP-02 row B admits (stopped with stop) [SDK 0.2.2-rc.3] the turn-finished payload schema admits it` → `CONN-REPORT-EP-02 row B payload matrix [SDK 0.2.2-rc.3] the turn-finished payload admits valid outcomes and rejects malformed results`
- `CONN-REPORT-EP-02 row B admits (stopped aborted with stop) [SDK 0.2.2-rc.3] the turn-finished payload schema admits it` → `CONN-REPORT-EP-02 row B payload matrix [SDK 0.2.2-rc.3] the turn-finished payload admits valid outcomes and rejects malformed results`
- `CONN-REPORT-EP-02 row B admits (stopped, no stop) [SDK 0.2.2-rc.3] the turn-finished payload schema admits it` → `CONN-REPORT-EP-02 row B payload matrix [SDK 0.2.2-rc.3] the turn-finished payload admits valid outcomes and rejects malformed results`
- `CONN-REPORT-EP-02 row B refuses (the old {running, queued} shape) [SDK 0.2.2-rc.3] the turn-finished payload schema refuses it` → `CONN-REPORT-EP-02 row B payload matrix [SDK 0.2.2-rc.3] the turn-finished payload admits valid outcomes and rejects malformed results`
- `CONN-REPORT-EP-02 row B refuses (the old fields beside outcome) [SDK 0.2.2-rc.3] the turn-finished payload schema refuses it` → `CONN-REPORT-EP-02 row B payload matrix [SDK 0.2.2-rc.3] the turn-finished payload admits valid outcomes and rejects malformed results`
- `CONN-REPORT-EP-02 row B refuses (outcome missing) [SDK 0.2.2-rc.3] the turn-finished payload schema refuses it` → `CONN-REPORT-EP-02 row B payload matrix [SDK 0.2.2-rc.3] the turn-finished payload admits valid outcomes and rejects malformed results`
- `CONN-REPORT-EP-02 row B refuses (sessionId missing) [SDK 0.2.2-rc.3] the turn-finished payload schema refuses it` → `CONN-REPORT-EP-02 row B payload matrix [SDK 0.2.2-rc.3] the turn-finished payload admits valid outcomes and rejects malformed results`
- `CONN-REPORT-EP-02 row B refuses (outcome not in the vocabulary) [SDK 0.2.2-rc.3] the turn-finished payload schema refuses it` → `CONN-REPORT-EP-02 row B payload matrix [SDK 0.2.2-rc.3] the turn-finished payload admits valid outcomes and rejects malformed results`
- `CONN-REPORT-EP-02 row B refuses (finalMessage without truncated) [SDK 0.2.2-rc.3] the turn-finished payload schema refuses it` → `CONN-REPORT-EP-02 row B payload matrix [SDK 0.2.2-rc.3] the turn-finished payload admits valid outcomes and rejects malformed results`
- `CONN-REPORT-EP-02 row B refuses (finalMessage without text) [SDK 0.2.2-rc.3] the turn-finished payload schema refuses it` → `CONN-REPORT-EP-02 row B payload matrix [SDK 0.2.2-rc.3] the turn-finished payload admits valid outcomes and rejects malformed results`
- `CONN-REPORT-EP-02 row B refuses (finalMessage text not a string) [SDK 0.2.2-rc.3] the turn-finished payload schema refuses it` → `CONN-REPORT-EP-02 row B payload matrix [SDK 0.2.2-rc.3] the turn-finished payload admits valid outcomes and rejects malformed results`
- `CONN-REPORT-EP-02 row B refuses (finalMessage with an extra member) [SDK 0.2.2-rc.3] the turn-finished payload schema refuses it` → `CONN-REPORT-EP-02 row B payload matrix [SDK 0.2.2-rc.3] the turn-finished payload admits valid outcomes and rejects malformed results`
- `CONN-REPORT-EP-02 row B refuses (stop without message) [SDK 0.2.2-rc.3] the turn-finished payload schema refuses it` → `CONN-REPORT-EP-02 row B payload matrix [SDK 0.2.2-rc.3] the turn-finished payload admits valid outcomes and rejects malformed results`
- `CONN-REPORT-EP-02 row B refuses (stop without kind) [SDK 0.2.2-rc.3] the turn-finished payload schema refuses it` → `CONN-REPORT-EP-02 row B payload matrix [SDK 0.2.2-rc.3] the turn-finished payload admits valid outcomes and rejects malformed results`
- `CONN-REPORT-EP-02 row B refuses (stop with an extra member) [SDK 0.2.2-rc.3] the turn-finished payload schema refuses it` → `CONN-REPORT-EP-02 row B payload matrix [SDK 0.2.2-rc.3] the turn-finished payload admits valid outcomes and rejects malformed results`
- `CONN-REPORT-EP-02 row B refuses (an extra root member) [SDK 0.2.2-rc.3] the turn-finished payload schema refuses it` → `CONN-REPORT-EP-02 row B payload matrix [SDK 0.2.2-rc.3] the turn-finished payload admits valid outcomes and rejects malformed results`
- `RUNSUB-BVA-01 row admits (no session) [SDK 0.2.2-rc.3] the sessions_list output schema admits the success` → `RUNSUB-BVA-01 row session summary matrix [SDK 0.2.2-rc.3] the closed sessions_list schema admits valid counts and rejects malformed summaries`
- `RUNSUB-BVA-01 row admits (0 running subagents) [SDK 0.2.2-rc.3] the sessions_list output schema admits the success` → `RUNSUB-BVA-01 row session summary matrix [SDK 0.2.2-rc.3] the closed sessions_list schema admits valid counts and rejects malformed summaries`
- `RUNSUB-BVA-01 row admits (1 running subagent, root idle (the reported bug)) [SDK 0.2.2-rc.3] the sessions_list output schema admits the success` → `RUNSUB-BVA-01 row session summary matrix [SDK 0.2.2-rc.3] the closed sessions_list schema admits valid counts and rejects malformed summaries`
- `RUNSUB-BVA-01 row admits (several running subagents, root running) [SDK 0.2.2-rc.3] the sessions_list output schema admits the success` → `RUNSUB-BVA-01 row session summary matrix [SDK 0.2.2-rc.3] the closed sessions_list schema admits valid counts and rejects malformed summaries`
- `RUNSUB-BVA-01 row admits (two sessions with different counts) [SDK 0.2.2-rc.3] the sessions_list output schema admits the success` → `RUNSUB-BVA-01 row session summary matrix [SDK 0.2.2-rc.3] the closed sessions_list schema admits valid counts and rejects malformed summaries`
- `RUNSUB-BVA-01 row refuses (runningSubagents missing (the old shape)) [SDK 0.2.2-rc.3] the sessions_list output schema refuses the result` → `RUNSUB-BVA-01 row session summary matrix [SDK 0.2.2-rc.3] the closed sessions_list schema admits valid counts and rejects malformed summaries`
- `RUNSUB-BVA-01 row refuses (runningSubagents a fraction) [SDK 0.2.2-rc.3] the sessions_list output schema refuses the result` → `RUNSUB-BVA-01 row session summary matrix [SDK 0.2.2-rc.3] the closed sessions_list schema admits valid counts and rejects malformed summaries`
- `RUNSUB-BVA-01 row refuses (runningSubagents a numeric string) [SDK 0.2.2-rc.3] the sessions_list output schema refuses the result` → `RUNSUB-BVA-01 row session summary matrix [SDK 0.2.2-rc.3] the closed sessions_list schema admits valid counts and rejects malformed summaries`
- `RUNSUB-BVA-01 row refuses (runningSubagents a boolean) [SDK 0.2.2-rc.3] the sessions_list output schema refuses the result` → `RUNSUB-BVA-01 row session summary matrix [SDK 0.2.2-rc.3] the closed sessions_list schema admits valid counts and rejects malformed summaries`
- `RUNSUB-BVA-01 row refuses (runningSubagents null) [SDK 0.2.2-rc.3] the sessions_list output schema refuses the result` → `RUNSUB-BVA-01 row session summary matrix [SDK 0.2.2-rc.3] the closed sessions_list schema admits valid counts and rejects malformed summaries`
- `RUNSUB-BVA-01 row refuses (running missing beside runningSubagents) [SDK 0.2.2-rc.3] the sessions_list output schema refuses the result` → `RUNSUB-BVA-01 row session summary matrix [SDK 0.2.2-rc.3] the closed sessions_list schema admits valid counts and rejects malformed summaries`
- `RUNSUB-BVA-01 row refuses (an extra summary member (still closed)) [SDK 0.2.2-rc.3] the sessions_list output schema refuses the result` → `RUNSUB-BVA-01 row session summary matrix [SDK 0.2.2-rc.3] the closed sessions_list schema admits valid counts and rejects malformed summaries`
- `DELEGATE-OUTCOME-BVA-01 row admits (no delegate (no delegate claimed it)) [SDK 0.2.2-rc.3] the permission payload schema admits it` → `DELEGATE-OUTCOME-BVA-01 row delegate payload matrix [SDK 0.2.2-rc.3] the permission payload admits valid delegate outcomes and rejects malformed results`
- `DELEGATE-OUTCOME-BVA-01 row admits (passed, no reason) [SDK 0.2.2-rc.3] the permission payload schema admits it` → `DELEGATE-OUTCOME-BVA-01 row delegate payload matrix [SDK 0.2.2-rc.3] the permission payload admits valid delegate outcomes and rejects malformed results`
- `DELEGATE-OUTCOME-BVA-01 row admits (passed with a reason) [SDK 0.2.2-rc.3] the permission payload schema admits it` → `DELEGATE-OUTCOME-BVA-01 row delegate payload matrix [SDK 0.2.2-rc.3] the permission payload admits valid delegate outcomes and rejects malformed results`
- `DELEGATE-OUTCOME-BVA-01 row admits (failed with a code reason) [SDK 0.2.2-rc.3] the permission payload schema admits it` → `DELEGATE-OUTCOME-BVA-01 row delegate payload matrix [SDK 0.2.2-rc.3] the permission payload admits valid delegate outcomes and rejects malformed results`
- `DELEGATE-OUTCOME-BVA-01 row admits (failed, no reason) [SDK 0.2.2-rc.3] the permission payload schema admits it` → `DELEGATE-OUTCOME-BVA-01 row delegate payload matrix [SDK 0.2.2-rc.3] the permission payload admits valid delegate outcomes and rejects malformed results`
- `DELEGATE-OUTCOME-BVA-01 row admits (failed with an empty reason string) [SDK 0.2.2-rc.3] the permission payload schema admits it` → `DELEGATE-OUTCOME-BVA-01 row delegate payload matrix [SDK 0.2.2-rc.3] the permission payload admits valid delegate outcomes and rejects malformed results`
- `DELEGATE-OUTCOME-BVA-01 row refuses (an outcome outside the vocabulary (allowed)) [SDK 0.2.2-rc.3] the permission payload schema refuses it` → `DELEGATE-OUTCOME-BVA-01 row delegate payload matrix [SDK 0.2.2-rc.3] the permission payload admits valid delegate outcomes and rejects malformed results`
- `DELEGATE-OUTCOME-BVA-01 row refuses (the verdict word pass as an outcome) [SDK 0.2.2-rc.3] the permission payload schema refuses it` → `DELEGATE-OUTCOME-BVA-01 row delegate payload matrix [SDK 0.2.2-rc.3] the permission payload admits valid delegate outcomes and rejects malformed results`
- `DELEGATE-OUTCOME-BVA-01 row refuses (outcome missing) [SDK 0.2.2-rc.3] the permission payload schema refuses it` → `DELEGATE-OUTCOME-BVA-01 row delegate payload matrix [SDK 0.2.2-rc.3] the permission payload admits valid delegate outcomes and rejects malformed results`
- `DELEGATE-OUTCOME-BVA-01 row refuses (name missing) [SDK 0.2.2-rc.3] the permission payload schema refuses it` → `DELEGATE-OUTCOME-BVA-01 row delegate payload matrix [SDK 0.2.2-rc.3] the permission payload admits valid delegate outcomes and rejects malformed results`
- `DELEGATE-OUTCOME-BVA-01 row refuses (a non-string reason) [SDK 0.2.2-rc.3] the permission payload schema refuses it` → `DELEGATE-OUTCOME-BVA-01 row delegate payload matrix [SDK 0.2.2-rc.3] the permission payload admits valid delegate outcomes and rejects malformed results`
- `DELEGATE-OUTCOME-BVA-01 row refuses (a non-string name) [SDK 0.2.2-rc.3] the permission payload schema refuses it` → `DELEGATE-OUTCOME-BVA-01 row delegate payload matrix [SDK 0.2.2-rc.3] the permission payload admits valid delegate outcomes and rejects malformed results`
- `DELEGATE-OUTCOME-BVA-01 row refuses (an extra member (closed object)) [SDK 0.2.2-rc.3] the permission payload schema refuses it` → `DELEGATE-OUTCOME-BVA-01 row delegate payload matrix [SDK 0.2.2-rc.3] the permission payload admits valid delegate outcomes and rejects malformed results`
- `DELEGATE-OUTCOME-BVA-01 row refuses (delegate not an object) [SDK 0.2.2-rc.3] the permission payload schema refuses it` → `DELEGATE-OUTCOME-BVA-01 row delegate payload matrix [SDK 0.2.2-rc.3] the permission payload admits valid delegate outcomes and rejects malformed results`
- `DELEGATE-OUTCOME-BVA-01 row refuses (delegate null) [SDK 0.2.2-rc.3] the permission payload schema refuses it` → `DELEGATE-OUTCOME-BVA-01 row delegate payload matrix [SDK 0.2.2-rc.3] the permission payload admits valid delegate outcomes and rejects malformed results`

### Follow-up measurements

Executable cases exclude skips and TODOs, and include nested cases where Node counts them. Excluding Taskboard (unchanged), the measured packages went from **9,476 to 7,363** executable cases (−22.3%, below the roughly half target), removing **5,648 test/support LOC** including the private Instance helper and **88 production LOC**. Shared release tooling separately fell by **500 LOC**. All 387 baseline TODO registrations were removed. Mail triage and release-only suites were unchanged.

| Package | Executable cases | Test/support LOC | Prod/tool LOC | Observed seconds |
|---|---:|---:|---:|---:|
| `dsh-fishball-bundle` | 115 → 61 | 1,455 → 1,329 | 1,585 → 1,585 | 42.16 → 72.59 |
| `fishball-core` | 2,002 → 1,360 | 28,196 → 25,730 | 14,917 → 14,896 | 489.67 → 566.51 |
| `fishball-heartbeat` | 224 → 128 | 2,960 → 2,689 | 675 → 675 | 151.89 → 96.94 |
| `fishball-taskboard` | 1,278 → 1,278 | 6,827 → 6,827 | 4,527 → 4,527 | 616.19 → not rerun |
| `fishball-consultant` | 74 → 39 | 1,041 → 789 | 374 → 374 | 0.29 → 0.29 |
| `fishball-amenities` | 126 → 63 | 1,779 → 1,682 | 288 → 288 | 1.40 → 1.41 |
| `fishball-shared` | 154 → 79 | 1,044 → 855 | 360 → 360 | 0.34 → 0.45 |
| `fishball-test-helpers` | 153 → 83 | 9,751 → 9,725 | 0 → 0 | 2.39 → 7.30 |
| `fishball-ui` | 741 → 431 | 13,067 → 12,801 | 2,910 → 2,910 | 4.04 → 6.56 |
| `dsh-agent-connector` | 3,921 → 3,590 | 50,336 → 49,376 | 23,359 → 23,348 | 537.76 → 1,015.44* |
| `dsh-connector-adapter` | 295 → 174 | 4,214 → 3,603 | 1,274 → 1,274 | 145.72 → 102.02 |
| `dsh-connector-shared` | 219 → 132 | 796 → 689 | 318 → 318 | 1.42 → 1.44 |
| `dsh-connector-test-helpers` | 19 → 9 | 5,768 → 5,752 | 0 → 0 | 0.51 → 1.93 |
| `dsh-connector-amenities` | 91 → 51 | 1,080 → 1,033 | 443 → 443 | 1.18 → 1.48 |
| `dsh-connector-watchdog` | 71 → 41 | 1,079 → 1,010 | 931 → 877 | 0.60 → 2.14 |
| `dsh-instance` | 1,271 → 1,122 | 16,222 → 16,102 | 12,137 → 12,135 | 55.21 → 258.03† |
| `@dsh-instance/test-helpers` | 0 → 0 | 1,819 → 1,794 | 0 → 0 | — → not rerun |

* Connector's 1,015.44 s full run passed 3,670 cases, skipped 225, and reported zero failures or TODOs. Its schema worker loaded the pre-consolidation slice; the isolated 245-case replacement run passed. Replacing that slice gives 3,590 executable cases; there is no final-tree whole-package timing.

† Instance exact final tree passed all 1,122 cases serially. The previous normal-concurrency tree passed all 1,122 in 34.91 s, before the cadence amendment and dead wrapper deletion.

Timings are observations under different contention, not a controlled speed comparison; several packages were slower. Adapter fake clocks eliminated real deadline waits while preserving timeout and retry outcomes. No browser rows or release-only suites were executed. See the baseline table for untouched packages with no package-local entry files or release-only suites.

## Second pass: runtime and Connector consolidation

### Timing method

Compare frozen Git worktrees at `1bd1d599` (pre-slim) and `7143945a` (first-pass final tree). Run each package's baseline and candidate consecutively, one package run at a time, with the standard runner and its normal worker concurrency (no `--serial`). Use Node 24.22.2, the same lab SDK `0.2.2-rc.3`, matching dependency links, fresh temporary HOME/XDG/cache/test homes, TAP output, and browser overrides pointing at nonexistent files. Time the whole runner with a monotonic wall clock and record `time -p` user/system seconds and system load at both ends. Other sessions were not stopped: this controls our overlap and settings, not all machine activity. Browser and release-only coverage is outside these measurements. Treat one pair as one observation, not a statistical estimate.

### Connector second-pass case mapping

#### Connector backend deeper pass


#### Runtime reductions (static; not measured)
- B1: the retained native remount now asserts the exact token response, route/log cleanliness, successful pair/public principal and tools/list, and duplicate write-back in the same lifetime. B2 stays isolated because it starts with a pre-remount credential. This removes one DSH worker boot and one remount per SDK.
- R16: connector-only and connector + embed-UI configurations are still distinct. The existing linked boot also proves four API versions, no instance, availability and no connector-missing log; those read-only checks no longer need another boot. Saves one DSH worker per SDK.
- SSM-02: the same non-default fake-provider route/model is proven through public discovery → start → model requests; only one duplicate session start was removed. SSM-10 (unknown model) remains distinct.
- K1 descriptions: one pair and listTools response for two independent text oracles. Report running result: compile each schema once rather than per vector.

#### Historical baseline
The repository inventory map carries these exact historical mappings.

 - 2 → C-WIRE-R16 timing (connector half) at app ready the row already provides dshConnectorUi, dshConnectorHandover, dshConnectorTools and dshConnectorTokens, and its owner routes answer
 - 1 → B1 Use Case / State Transition: real bundle remount restores services/routes, a new token and duplicate write-back
 - 7 → AUTH-BVA-02 row rows 1–7 id length boundaries and a maximum-length id containing a dot
 - 3 → K1b-DT-04 row routes matrix each surface exposes exactly its frozen paths and methods
 - 3 → K1b-DT-03 row origin matrix each surface maps to its frozen origin rule
 - 5 → K1c-EP-04 row signatures every ManagedState method has its frozen signature
 - 2 → K3-MULTI-EP-02 nullable members discovery-dependent fields may be null
 - 4 → EXT-BVA-01 row local name boundaries local names at and outside the grammar bounds
 - 5 → K3-MULTI-EP-02 member sets each target type has its exact declared members
 - 4 → K1b-EP-13 row id partitions both limit errors validate without id and refuse null id
 - 1 → DISCOVERY-SYS models_list → session_start (EP) each listed fake model starts a session whose requests use it; any listed effort is accepted; an unlisted effort → invalid-decision, nothing created
 - 3 → C-WIRE-R2 dshName EP approval.dshName accepts strings and refuses numbers
 - 7 → C-WIRE-R2 port BVA approval.port accepts only integers in the supported range
 - 4 → C-WIRE-R2 tokens item EP token items require a string label and key and a boolean enabled
 - 19 → CONN-REPORT-EP-02 row B payload matrix the turn-finished payload admits valid outcomes and rejects malformed results
 - 15 → DELEGATE-OUTCOME-BVA-01 row delegate payload matrix the permission payload admits valid delegate outcomes and rejects malformed results
 - 18 → CONN-REPORT-DT-01 row A2 result matrix each running-result schema requires a boolean only on success
 - 2 → K1-DESCRIPTION EP: session_read and sessions_list expose the exact frozen manage-only text

#### Previously misdirected first-pass cohorts
 - PRESETS-BVA-02 → PRESETS-BVA-02 row output matrix the closed output admits roster results and rejects malformed results
 - CONN-REPORT-EP-02 → CONN-REPORT-EP-02 row B payload matrix the turn-finished payload admits valid outcomes and rejects malformed results
 - RUNSUB-BVA-01 → RUNSUB-BVA-01 row session summary matrix the closed sessions_list schema admits valid counts and rejects malformed summaries
 - DELEGATE-OUTCOME-BVA-01 → DELEGATE-OUTCOME-BVA-01 row delegate payload matrix the permission payload admits valid delegate outcomes and rejects malformed results

PRESETS and RUNSUB are not in the historical baseline. Their precise surviving vector labels are:
- PRESETS-BVA-02 row output matrix the closed output admits roster results and rejects malformed results
  - empty roster
  - one preset without name or description, no plugins
  - one preset with name and description (the default)
  - several, one unusable, in roster order
  - a preset with only a description
  - an extra root field
  - presets missing
  - presets not a list
  - an extra preset field (a broken diagnostic)
  - id missing
  - default missing
  - usable missing
  - plugins missing
  - default not a boolean
  - usable not a boolean
  - a plugin not a string
  - name not a string
  - ok false without code
- RUNSUB-BVA-01 row session summary matrix the closed sessions_list schema admits valid counts and rejects malformed summaries
  - no session
  - 0 running subagents
  - 1 running subagent, root idle (the reported bug)
  - several running subagents, root running
  - two sessions with different counts
  - runningSubagents missing (the old shape)
  - runningSubagents a fraction
  - runningSubagents a numeric string
  - runningSubagents a boolean
  - runningSubagents null
  - running missing beside runningSubagents
  - an extra summary member (still closed)

#### Current-only registrations
- Twelve stored removed requests switch compatibility vectors (3 independent switches × true, false, off, 0) → C-WIRE-R2 removed switch matrix stored requests switches do not change the kept settings. They do not appear in the historical baseline.

#### Connector phase 2: p2-extra old → new ledger

Paths are relative to the connector package `tests/`. Old lines are the pre-edit slim worktree; new lines are post-edit. Matrix child labels are the same case parts, even where titles are shortened.

| Old file and lines | New file and start line | Exact case mapping | Fresh worlds avoided |
| --- | --- | --- | ---: |
| tokens/cases.mjs:288–301 | tokens/cases.mjs:260 | AUTH-UC-01 E1 blank and non-string rows → AUTH-UC-01 E1 / unchanged child labels; all inputs hit one empty registry. | 8 |
| contrib/cases.mjs:438–452 | contrib/cases.mjs:406 | EXT-UC-02 A1 and identical E1 → A1 / E1 child; A2 → A2 child; one designated:null world, two distinct emits. | 2 |
| contrib/cases.mjs:361–382 | contrib/cases.mjs:335 | EXT-UC-01 E1 generic + fields missing key/wrong type → E1 / the two original field labels with the stricter oracle. Required array retains its separate tool. | 2 |
| contrib/cases.mjs:764–775 | contrib/cases.mjs:727 | EXT-EP-04 #1/#2/#3/#5/#6 → 1 / 2 / 3 / 5 / 6: all five ran the identical full surface allowlist and call shape check. | 4 |
| revocation/cases.mjs:321–339 | revocation/cases.mjs:327 | REV-EP-04 all principalKey/eventId/reason misuse and data rows → misuse / data matrix / same individual parts. Synchronous TypeError vs async {retired:false} preserved. Held pending unchanged. | 13 |
| revocation/cases.mjs:296–302 | revocation/cases.mjs:299 | REV-EP-02 all options misuse labels → options misuse / same child parts. | 5 |
| revocation/cases.mjs:259–267 | revocation/cases.mjs:259 | REV-EP-01 all entryKey misuse labels → entryKey misuse / same child parts, independent offer per row within one managed world. | 4 |
| routing/presets-cases.mjs:132–137 | routing/presets-cases.mjs:132 | PRESETS-DOM-EP start unknown id / start broken id → start unknown or broken id / same child labels, one roster. | 1 |
| delegates/delegates.test.mjs:117–135 | delegates/delegates.test.mjs:116 | Delegates withdrawal DT unchanged label → one registry, allow/pass/throw explicitly synchronized on decide entry; re-registration proves name reuse. | 0 |
| tokens/cases.mjs:162–220 | tokens/cases.mjs:162 | AUTH-UC-01 main 3–4, main 3 (record first), main 4 (once), post (digest only/no leak/entry key/match) → compound AUTH-UC-01 create/restart row; AUTH-EP-04 #1 also maps here. assertNoLeak includes registry-answer scanning. | 6 |
| tokens/cases.mjs:309–321 | tokens/cases.mjs:162 and tokens/cases.mjs:243 | AUTH-EP-04 #1 page-made → AUTH-UC-01 compound creation; #1 (hosted) → AUTH-UC-01 hosted with strengthened digest-owning entry key assertion. #1 (generator) remains. | 2 |
| tokens/cases.mjs:282–282 | tokens/cases.mjs:243 | AUTH-EP-04 #1 (hosted) digest entry ownership → AUTH-UC-01 hosted. | 0 |
| contrib/cases.mjs:239–304 | contrib/cases.mjs:239 | EXT-UC-01 main 1/2/3/3 (order)/4/5/6/7 → main 1–7 (including main 3 order), one live runtime registration/call/list flow; principal-name change and sorting still probed. | 7 |
| routing/review-x-cases.mjs:542–559 | routing/review-x-cases.mjs:542 | RX-F08 six invalid managed approval variants → DT (approval refusal matrix) / unchanged child labels; distinct refusal codes, live offer, unsettled call. Unmanaged prompt_answer stays separate. | 5 |

Total: 59 fewer fresh fixture worlds and one fewer token restart, statically counted from setup sites and matrix cardinality; delegates also avoid two in-memory registries. These are not measured timings. No test execution, staging, real DSH, or commit.

#### P2 Connector shipped UI tests


#### Exact per-SDK draw registration ledger (-19 tests / worlds)

| Deleted/replaced registration(s) | Count before → after | Retained boundary / location |
| --- | ---: | --- |
| UDRAW-UC-01 A2 and UDRAW-EP-03 rows 1–6 | 7 → 0 additional | UIPD-DRAW-NOTREADY English: stopped, failed/NATIVE_CHILD_EXITED, starting, waiting, stopping, disabled/NATIVE_DISABLED. The very same assertNotReady checks state/code hooks, absence of iframe/hint/frame-retry, one Retry link opening instance settings, and no child restart. The existing code-bearing Chinese case stays. |
| UDRAW-DT-02 rules 1–4 | 4 → 0 additional | UIPD-DRAW-HINT English retains assertHint after the open instance vanishes; UIPD-DRAW-NOTREADY retains rule 2; UDRAW-UC-01 main retains ready frame exactly matching admit URL and no Retry link plus transferred no-hint assertion; UDRAW-UC-01 A1 retains non-loopback refusal hook, explanatory copy, no iframe and no minted ticket. localhost representative untouched. |
| UDRAW-EP-07 row 4 | 1 → 0 additional | Transferred assertNoFrameRetry(page) to UDRAW-UC-01 main with ready frame present. Retry route withdrawal (UDRAW-UC-01 post) untouched. |
| UDRAW-UC-04 A3, A4 and UDRAW-BVA-02 | 3 → 0 additional | UDRAW-ST-03 retains None → 1 → 2 → dismiss → None → 1 → opened → None and adds the exact existing text replacement check and dismiss POST check. Ordinary/important and markup-as-text remain independent. |
| UIPD-DRAW-PLACE mark → corner → mark driven by new notify calls; RFC-UI07 mark→corner × frame/resize, mark→moved × frame/resize, and mark→corner→mark via frame | 6 → 2 | RFC-UI07 one scenario per trigger (animation frame, resize): initial mark position, hidden corner, returned mark, moved mark; exact style at each step and no new notification. UIPD-DRAW-PLACE retains initially absent fish → corner, button/role=status/aria-label/count. Listener/queued frame and dismissed/unmounted cleanup rows untouched. |

#### Exact per-SDK layout ledger

- UIFD-HEADER Managed by 540 and 541 content-box widths: 2 standalone browser/host worlds → 1 world with 2 named subtests. Keeps both adjacent thresholds, tab width calibration, DSH preset toggle agreement and non-overlap oracles. Main 320/390/768/1440 header variants, real clicks, and invalid-input layout remain unchanged.
- UIFD-SETTINGS setting and token geometry: 4 worlds (settings or tokens × light/dark) → 2 (one per theme); 16 width/surface samples → 12 named subtests. Exact cross-product cuts: dark setting rows at 320 and 768, dark token rows at 320 and 768. Their generic geometry checks still run at those widths in light. Both themes retain 390 stacked and 1440 wide. Settings and token geometry oracles stay separate named subtests on the shared non-mutating tab. Browser run pending coordination.
- Layout totals: 3 fewer top-level registrations/worlds; 4 fewer settings leaves plus 2 formerly top-level boundaries are now nested (net -5 registrations counting nested). Withdrawn rows unchanged except informational link to new failed-draw representative.

Other UI draw, wire, portal gate, shell, embed contract and policy coverage not altered. Scope total: 22 fewer top-level fixture registrations per SDK, or 24 fewer test registrations counting layout nested cases. These are code-derived counts, not runner output.

#### Mailbox and hosted

- EVT-BVA-02 rows 1–4 and both notice-code rows → one default-capacity trajectory. It fills to 199 then 200, checks immutable refusal for message and both notices, acknowledges/refills, and checks exempt handover last. Saves five boots and 1,000 durable fixture commits per SDK.
- HOST-UC-03 post → WATCH-EP-01 row 6 (identical later routing); WATCH-ST-01 row 6 → HAND-ST-01 row 7 (one succession proves both the handover note and later routing). Pair listeners check notices on awaited completion, not after fixed sleeps.


### Normal-concurrency results

| Package | Pre-slim | First-pass exact tree | Second pass, rebased |
|---|---:|---:|---:|
| Bundle | 23.80 s / 115 pass | 16.82 s / 61 pass | Same package source and tests; not rerun |
| Instance | 33.00 s / 1,271 pass | 29.39 s / 1,122 pass | Same package source and tests; not rerun |
| Core | 518.68 s / 2,001 pass, 1 fail, 1 skip | 418.67 s / 1,360 pass, 1 skip | 357.73 s / 1,372 pass, 1 skip |
| Connector | 454.97 s / 3,921 pass | 471.45 s / 3,590 pass | 458.70 s / 3,482 pass |

The Bundle and Instance pairs ran back-to-back without our other tests. They do not reproduce the earlier increases; Instance's 258 s observation used serial mode, not the default three workers. The Core baseline finished the suite but failed the existing MULTI-ASK-SYS-01 answer-route case. Core's paired runs used the same settings; a focused verification overlapped the first-pass Core run, so this row is not an uncontended comparison. The seven RFIX2 one-shot cases are separately measurable: their elapsed time fell from 74.04 s to 10.40 s. Test-local calendar control lets fixtures fill the real store to the boundary before making the reminder due; native timers still deliver it. No production change.

Connector ran baseline, first pass, and rebased second pass consecutively with no other runs from this agent. The old ~1,015 s result was not reproduced. First-pass CPU user+system was 331.02 s vs 326.35 s pre-slim; the small wall increase is not enough to establish a repeatable regression. Second-pass CPU fell to 306.71 s, with wall 12.75 s lower than first pass and 3.73 s higher than baseline. Other machine load varied. Connector executable count is down 108 in this pass and 439 (11.2%) overall, still short of half. The final run had zero failures or TODOs and 222 skips; skipped browser layout changes were not visually verified.

Rebased the local branch onto `128ada02`. The only conflict was the Core recovery test: kept upstream's predicate that waits for the expected answer IDs, not just a count. Both changed packages passed in full after the rebase with the lab SDK. No merge, push, publishing, or real DSH profile use.

## Final staging rebase verification

Rebased `chore/slim` onto `b39a283c`. Kept the upstream notice, bridge and multi-target test versions where they conflicted with slimming, and kept the retired `message_user` suite deleted in favor of its direct-reply replacement coverage. All 12 new upstream test files were unchanged, as was the entire Task Board package. The new assertions in upstream-modified tests were preserved.

Full package runs used isolated temporary homes, the lab SDK `0.2.2-rc.3`, normal package concurrency, and no browser or release integrations.

| Package | Total | Passed | Skipped | Failed | Wall |
|---|---:|---:|---:|---:|---:|
| Core | 1,401 | 1,400 | 1 | 0 | 368.87 s |
| Connector | 3,710 | 3,488 | 222 | 0 | 456.06 s |
| Task Board | 858 | 847 | 11 | 0 | 285.18 s |

The first Core run hit one fresh credential-handoff failure; the unchanged test passed in both the focused wire run and the full rerun. The first Connector run exposed two missing replacement-turn reports after redirect and an obsolete discovery expectation. Commit `b9eb2407` keeps suppression of the cancelled tree fact separate from ordinary reporting for the replacement turn and checks the exact scoped watch roster without permitting legacy tools. The full Connector rerun passed. No push or merge.
