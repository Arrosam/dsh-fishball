# fishball-heartbeat tests: support

Shared by every entry file of [../](<../README.md>); no entry imports another.

| file | what it holds |
|---|---|
| [constants.mjs](<constants.mjs>) | every oracle value (contract words, bounds, sources, turn shapes, fixtures, the compaction seam's vocabulary, the live-settings fixture row), deep-frozen |
| [world.mjs](<world.mjs>) | `SessionLog` (host-shaped records in a real Session), `openLog` (one over a bare SessionStore, for the fold), `labFor` (fake clock, one home) and the row's world |
| [scenario.mjs](<scenario.mjs>) | `HeartbeatScenarioHelper` (open, restart, expectFire, expectSilent, expectEnabled, expectInert); `CoolingScenarioHelper` adds the compaction seam and its observations; `QuietScenarioHelper`/`IncidentScenarioHelper` watch silence in late-tolerance steps (the latter adds fishball-taskboard's reaction to every compaction) |
| [live-row.mjs](<live-row.mjs>) | the fixture row whose apply returns `runWithSettings`, on a real Loader |
| [card.mjs](<card.mjs>) | the settings card's vocabulary (row, order, Configure keys, copy, fields, max timer, compact default) and `openCard` over fishball-test-helpers/addon-card |

## How it is observed

The world is built from the current DSH's real `cordis`, `cordis-plugin-loader`, `dsh-session` and
`dsh-llm` (`importDsh`). No DSH process is launched.

- The row is `index.js` (`rowModule`) mounted as one Loader row, so a config change is a real Loader
  update (a volatile-only change is DSH's live commit, an invalid one is refused by the schema).
- The root context carries `tools` (a recording global registry that must stay empty),
  `profileContext` (a temp home shared by the worlds of one lab, so a restart keeps the focus), DSH's
  real `SessionStore`, optionally `appReady`, and per case the compaction seam (`tokenMeter`,
  `agentPresets.serviceFor(agent, 'compaction')`, a host-plane `compaction`).
- fishball-core is a fake `fishballInstance` on its own fiber: `manager.registerSetup` runs the setup
  on a manager agent context with a fiber-owned `tools.register`; `manager.notify` records each heartbeat
  and answers queued, rejects, or is held until the case refuses it; with `autoTurn` it runs the
  heartbeat turn real core would start.
- Turns, pending input (`agent/inbox/spliced`), compactions and plugin records are written by
  `SessionLog` in dsh-agent-loop's and dsh-compaction-basic's shapes. The decision tables fold those
  same records with `src/turns.js`; the row hears them through the store's `session/event`.
- Time is node:test MockTimers on `setTimeout` and `Date`; real time passes only while the world spins
  on `setImmediate` (`settle`, `until`), so the row's fs work and promise chains can finish.

Oracles: "a heartbeat" is one recorded `notify`; "no timer" is no `notify` over `silenceMs` of fake
time (ten intervals in one tick, or three in 5000 ms steps for the caused cases); "the tool" is
`heartbeat_focus` in the manager scope; "a compaction" is one recorded `compactNow` call; "logged as a
failure" is some warning or error line; "not remounted" is the row's fiber passing through no state.
