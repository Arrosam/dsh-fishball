# fishball-shared's tests

The package's own tests (docs/testing/README.md). fishball-shared is a library with no DSH row: each
module is imported by its published name (`fishball-shared/<module>`), as its users import it, which
also proves the manifest export. Each business rule is one case asserting a labelled table
([support/table.mjs](<support/table.mjs>)): a failure lists every mismatching row. Shared checks
(deep-frozen data, "imports nothing") live once in [support/module.mjs](<support/module.mjs>).

```bash
npm test -w fishball-shared
node scripts/test.mjs fishball-shared --file=core-missing
```

| entry | area | ids |
|---|---|---|
| `ui-seam.test.mjs` | [ui-seam/](<ui-seam/cases.mjs>): the frozen fishball-core / fishball-ui seam | UI-UC-07, SEAM-EP-01..03 |
| `instance-follower.test.mjs` | [binding-cases](<instance-follower/binding-cases.mjs>): followInstance's binding lifecycle, the v2 host | FOLLOW-EP-01/02, FOLLOW-BVA-01, FOLLOW-ST-01/02, FOLLOW-HOST-01 |
| `instance-follower-contain.test.mjs` | [contain-cases](<instance-follower/contain-cases.mjs>): a throwing `attach` on publish is contained and reported, later rows still attach; at load it still fails the apply | FOLLOW-CONTAIN-* |
| `core-missing.test.mjs` | [core-missing-cases](<instance-follower/core-missing-cases.mjs>): reportCoreMissing's one line, followCore | CORE-MISSING-DT-01, FOLLOW-HOST-02 |
| `session-running.test.mjs` | [session-running/](<session-running/cases.mjs>): running and waiting summaries | SR-UC-01, SR-DT-01, SW-DT-01, SW-EP-02, SW-ST-01 |
| `wall-clock.test.mjs` | [wall-clock/](<wall-clock/cases.mjs>): calendar arithmetic over IANA zones | WC-EP-01..05, WC-BVA-01..03, WC-DT-01 |
| `notify-transport.test.mjs` | [notify-transport/](<notify-transport/cases.mjs>): best-effort sidebar notices | NT-UC-01, NT-DT-01/02, NT-EP-01..04, NT-ST-01, NT-BVA-01 |
| `wake-notice.test.mjs` | [wake-notice/](<wake-notice/cases.mjs>): the shape of a repeating wake, its option letters and ages | WN-UC-01, WN-BVA-01, WN-EP-01/02, WN-DT-01 |

Each area's sources and oracles are in its `constants.mjs`; each `cases.mjs` header lists what its
ids cover. The one cross-package seam row (UI-UC-07 "E1 drift": SEAM_STATUS's restated words equal
fishball-core's `contracts/constants.js`) is an integration row. The users' own behaviour (core's
reminders, asks and sidebar list; the amenities' bindings; taskboard's notices and session state) is
observed in their suites.

**Retired: idle-wake (IW-\*).** The `./idle-wake` suite was removed ahead of the wake-queue cutover
(card O), which deletes the module and its export (card A: "retire idle export at coordinated
cutover"; the wake-queue PLAN deletes the idle-wake utility and every per-source idle check, never
wraps them). No producer decides when Fishball is idle any more, so its API (`createIdleWake`,
`idleDueAt`, `IDLE_WAKE`, `agentIdle`, `onAgentIdle`, `poke` / `still` / `again` / `quiet`) has no
successor to test. Its rules live on in the new owners' suites: the one idle gate (no wake inside a
turn or maintenance, the idle continuation, zero delay meaning next idle) in fishball-core's
`wake-queue.test.mjs` (card C); the heartbeat's own interval in fishball-heartbeat's
`wake-route.test.mjs` (card K); board repeats after each turn in fishball-taskboard's wake suites
(cards G-I).

## How it is observed

- **ui-seam, session-running:** exports by name; the source text only for "imports nothing" (comments
  blanked). `UI_INSTANCE.apiVersion` is checked for its type only: it is the legacy pre-MULTI-0 value.
- **instance-follower:** in-process ([world.mjs](<instance-follower/world.mjs>)): the current DSH's real
  cordis `Context`; a row plugin calling the follower the way the amenities do; the fake core as its
  own plugin fiber, so its arrival, reload and removal are cordis' own `internal/service` events; an
  `appReady` stand-in with DSH's `onReady(fn) → dispose` shape. FOLLOW-ST-02 row 8 (events while
  attach runs: the same instance, a replacement, a removal, the row's disposal) uses a synchronous
  stand-in host, because cordis cannot change a provider inside a listener call.
- **wall-clock, wake-notice:** pure calls with frozen inputs; expected instants worked out by hand from published
  UTC offsets, never from the subject.
- **notify-transport:** a fake targets port recording `callTool` and answering scripted outcomes; no
  network or timers; failures read after `settle()`.

**Regression.** FOLLOW-ST-02 row 7 (a failed attach left `attached()` true and was never retried) and
row 8 (a core removed or a row disposed while attach ran left a stale binding) pin the R3 follower fix.
