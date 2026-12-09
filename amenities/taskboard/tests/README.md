# fishball-taskboard's tests

Black-box tests written from the requirements only, never from the implementation: the contract
[docs/plugins/fishball-taskboard.md](<../../../dsh-fishball/docs/plugins/fishball-taskboard.md>) (C §n), the approved
Task Board v3 design [docs/design/taskboard-v3/README.md](<../../../docs/design/taskboard-v3/README.md>) with its mockup,
and the lead's v3 implementation contract of 2026-12-04 (V3); the board wake's text since the wake prompt optimization
(the lead, 2026-12-08; USE-CASES.md "Wake prompt optimization"). The v3 upgrade is destructive (alpha): the task tree,
progress, cutover / rollback, held imports, legacy shared sessions and binding-snapshot reviews were removed with their
tests and fixtures. Cases and techniques are in [USE-CASES.md](<USE-CASES.md>); oracle values in
[system/constants.mjs](<system/constants.mjs>) (one module per business fixture under system/constants/),
[unit/constants.mjs](<unit/constants.mjs>) and [view/constants.mjs](<view/constants.mjs>).

```bash
npm test -w fishball-taskboard
node dsh-fishball/scripts/test.mjs fishball-taskboard --file=projects
```

**How it is observed.**
- **System** (most rows): each file boots one real standalone DSH (`fishball-test-helpers/dsh-world`) with this package
  installed, the scripted model and a fake Fishball core ([system/fake-core.mjs](<system/fake-core.mjs>)). Rows call the
  real registered manager tools in the manager's own scope and the real owner routes. The fake core records notices
  (wake flag, dedupe key), bridge calls (`sessions_list`, `session_stop`, `session_release`) and the waiting-panel and
  page-topic providers; [system/ext.mjs](<system/ext.mjs>) adds world ops: counting a provider's `onChange`
  (`coreWatch`; with `taskId` it records that task of the page topic's frame inside each board commit, `coreWatchFrames`) and changing the session listing without notifying the host (`coreSessionsQuiet`, a decision-time race).
  Shared steps: [system/world.mjs](<system/world.mjs>) (tools, Projects, moves, the stored board and ended bindings,
  wake / held notices, a held manager turn), [system/cases.mjs](<system/cases.mjs>) (`inputs`: a table inside one case,
  each input labelled in its failure),
  [system/owner.mjs](<system/owner.mjs>), [system/waiting.mjs](<system/waiting.mjs>), [system/judge.mjs](<system/judge.mjs>) (the step judge;
  ext.mjs scripts its model call).
  Each row retires its tasks afterwards (dropping them before targets reconnect or the pause lifts, so retiring never
  wakes Fishball and delays the next row's owner turn); Projects keep unique names. `fresh-install.test.mjs` uses scenario homes seeded
  with old domain files (the fail-closed row needs macOS `chflags` and skips elsewhere).
- **Unit**: the pure `rules.js` and `wake.js` ([unit/subject.mjs](<unit/subject.mjs>)) against an oracle derived from C §3.1.
- **View**: the published `./client` alone in `fishball-test-helpers/scripted-page` ([view/page.mjs](<view/page.mjs>)), fed
  page-stream frames `{managerSessionId, board}`; the card rows' readers are [view/board-readers.mjs](<view/board-readers.mjs>). Home draws no task card, so `boardTab` opens the Default Project (or
  `open`) through its folder rows after the first frame; the v3 rows find folders, breadcrumb, toggle and delete dialog by
  the hooks in `view/constants.mjs` `V3`. Rendered rows skip without Chromium.

Waits are harness timing only (`WAIT`); no oracle depends on them. The one real wait derived from an oracle is the
board's 30 s idle gap (`WAKE_GAP_MS`, wake-unified 2026-12-09): a stop is evaluated only once Fishball has been idle that long
since its latest turn end, so `tb.ownerTurn` is the turn and then `tb.idleGap()` (the wake rows in USE-CASES.md); the
gap's boundaries are fishball-shared's idle-wake rows (IW-BVA-01), the scheduler seam has no gap of its own
([unit/scheduler.mjs](<unit/scheduler.mjs>), wake-persist). Not covered: the composer's own quote serialization,
native keyboard activation in the scripted page, concurrent overlapping deletes and crash recovery mid-delete (no
harness hook to crash between a stop and its release). A crash between a close's commit and its releases is
[close-recovery.test.mjs](<close-recovery.test.mjs>) (the world's `kill()` while a release is held in flight).