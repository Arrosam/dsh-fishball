# fishball-heartbeat: tests

The package's own tests (docs/testing/README.md). They are black box: they observe what DSH, the user or
fishball-core can observe (the notices sent, the manager scope's tools, the session log, files under the
profile home, log lines by level, the Loader's fibers, DSH's settings service) and the exported contracts
of `src/turns.js` (`initialTurns`, `foldTurn`), `src/focus.js` (`createFocusStore`) and
`src/live-settings.js`. The settings card cases run this package's `client.js` unread in fishball-test-helpers'
scripted DSH page (`fishball-test-helpers/addon-card`).
They import only `node:`, this package's own files and `fishball-test-helpers/*`;
DSH's packages come through `importDsh`, the code under test through `importBound`/`rowModule`.

| entry | business area |
|---|---|
| [scheduling.test.mjs](<scheduling.test.mjs>) | the timer and delivery: enabling settings, interval and max bounds, firing edge, open turns, late timers, other sessions, the walk to the limit, a refused send |
| [turns.test.mjs](<turns.test.mjs>) | turn classification and replay: the decision tables on the pure fold (with D4's wake-only turns), one real-session mixed-source case, D4 on the row, restart reconstruction |
| [text.test.mjs](<text.test.mjs>) | the heartbeat's text: heading, focus, the wake-notice "Why now" / "Clears when" lines and options A / B, the closing heartbeat_focus line |
| [focus.test.mjs](<focus.test.mjs>) | `heartbeat_focus`, the focus file and its limit, persistence, the store's write order, the end-to-end focus walk |
| [binding.test.mjs](<binding.test.mjs>) | the core seam (X2), disabling and disposal, the row's live settings, `src/live-settings.js` on a fixture row |
| [cooling.test.mjs](<cooling.test.mjs>) | compaction on cooling: threshold, reasons, engines, once per cooling, stale sends |
| [caused.test.mjs](<caused.test.mjs>) | what the heartbeat's own compaction causes is no activity: anchor, count, restarts, the incident of 2026-11-22 |
| [card-placement.test.mjs](<card-placement.test.mjs>) | the settings card (redesign): both add-on slots (order 10, always), the kit chunk, no Settings editor, the Configure page under both bundles, row off → switch only, the head switch and requestRestart (shared cases of fishball-test-helpers/addon-card) |
| [card-editing.test.mjs](<card-editing.test.mjs>) | editing the card: stored values and the compact placeholder, each field's bounds, the one mutate of changed fields (emptied → unset), dirty reports and discard |
| [wake-route.test.mjs](<wake-route.test.mjs>) | the one shared trigger: the heartbeat fires through fishball-shared/idle-wake (static, own source) |
| [support/](<support/README.md>) | constants, the in-process world, the scenario helpers, the live-settings fixture row, the settings card's opener |

## Running

```bash
node scripts/test.mjs fishball-heartbeat                                  # everything, current DSH (about 30 s)
node scripts/test.mjs fishball-heartbeat --file=cooling                   # one area
node scripts/test.mjs fishball-heartbeat -- --test-name-pattern=HB-CAU    # one id prefix
```

Case names are `<ID> <row> [DSH <version>] <title>`.

## Case-id index

| id | technique | entry | what |
|---|---|---|---|
| HB-EP-01 | EP | scheduling | both settings set: tool, firing edge, one notice per gap (with HB-BVA-05 rows 1/4) |
| HB-WAKE-UC-01 | UC | wake-route | createIdleWake imported from fishball-shared/idle-wake (wake-unified; its interval stays the caller gap) |
| HB-BVA-01/02 | BVA | scheduling | intervalSeconds 0 / 1 / max, maxConsecutive 0 (max + 1: HB-LC-BVA-01) |
| HB-BVA-05 | BVA | scheduling | no heartbeat while a turn is open |
| HB-BVA-06 | BVA | scheduling | late timer: 5000 ms sent, 5001 ms dropped with a warning |
| HB-EP-04 | EP | scheduling | another session's turns neither arm, clear nor reset |
| HB-ST-01 | ST | scheduling | a real turn mid-run resets the count |
| HB-INT 2 | INT | scheduling | a rejected notify: warning, no retry, re-armed |
| HB-DT-01 | DT | turns | turn classification on the fold (rows 19/20: HB-EP-05's event batches); `live` and 13 on the row; row 7 (heartbeat + another plugin's notice, no tool call) is a heartbeat turn since D4 |
| HB-D4-DT-01, HB-D4-ST-01 | DT/ST | turns | D4 (2026-12-08): another plugin's notice with no work message and no tool call keeps the count (+1 with a heartbeat notice) and moves the anchor; with a tool call, or beside work, real; on the row at the limit and for the anchor |
| HB-TXT-EP-01 | EP | text | the heartbeat text with and without a focus (wake prompt optimization) |
| HB-CAU-DT/BVA, HB-CAU-ST 7–9 | DT/BVA/ST | turns | caused vs not caused, on the fold (since D4 the turn X calls a tool, so an uncaused notice still makes it real) |
| HB-BVA-04, HB-BVA-07, HB-ST-02 | BVA/ST | turns | restart edge, delay cap after the clock was set back, rebuilt count and anchor, X2 create late, reload keeps the dedupeKey |
| HB-EP-03, HB-BVA-03 | EP/BVA | focus | the tool's callers and arguments; focus 2000/2001 code points through the tool and in a stored file |
| HB-INT 1, 5–7, HB-UC-01 | INT/UC | focus | persistence; write order across stores of one home; the whole flow |

HB-INT 5–7 on the pre-fix code (before 948aa181) stop at their first check, "the store's write went
through its writeFile", because that code ignores the `writeFile` option. The ordering itself was
verified by a mutation: a per-store queue with `writeFile` honoured fails HB-INT 5 with "the later
write waits for the earlier one".
| HB-EP-02, HB-INT 3/4 | EP/INT | binding | the core seam; disabling and X2 disposal |
| HB-LC-SC-01, HB-LC-EP-01, HB-LC-ST-01, HB-LC-BVA-01 | EP/ST/BVA | binding | the row's schema, served namespace, live changes, a refused live max + 1 |
| LS-EP-01/02, LS-UC-01, LS-ST-01, LS-DT-01 | EP/UC/ST/DT | binding | `settingsSnapshot`, `runWithSettings` |
| HB-CMP-EP/BVA/DT/ST/INT | all | cooling | compaction on cooling (ST 9/10: a send refused after a later turn started cools nothing) |
| HB-CAU-ST 1–5, HB-CAU-INT | ST/INT | caused | the row's anchor and count around its own compaction, restarts, the incident |
| HB-CARD-EP-01/02, HB-CARD-ST-01, HB-CARD-DT-01 | EP/ST/DT | card-placement | slots and kit chunk, Configure page = add-on card, row off → title, purpose, switch; switch × answer → requestRestart |
| HB-CARD-EP-03, HB-CARD-BVA-01/02, HB-CARD-DT-02, HB-CARD-ST-02 | EP/BVA/DT/ST | card-editing | stored values and placeholder; invalid → phrase, nothing written; bounds saved; changed fields in one mutate, emptied → unset; dirty → discard |

## Retired rows

HB-LC-SC-02 and HB-LC-EP-01 row 3 read fishball-board's row; they were retired with fishball-board
(deleted, the user, 2026-11-30). Merged in the 2026-12-05 restructuring (each boundary kept): HB-BVA-05
rows 1/4 into HB-EP-01 row 4; HB-EP-04 row 2 into row 1; HB-EP-01 row 6 into HB-LC-ST-01 row 3; HB-ST-02
row 2 into row 4 (the same history plus a neutral empty turn); HB-EP-05 rows 2/3 and the classification
rows of HB-DT-01 and HB-CAU onto the fold (HB-CAU-INT 3/4 became HB-CAU-DT 3/4). The settings page rows PG-* (the
Configure page and Settings editor over DSH's settings form, the summary view, the manifest row) were retired with
that page by the settings redesign (2026-12-06); the HB-CARD rows replace them.
