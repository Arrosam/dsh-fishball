# fishball-core tests: settings (core's own settings page, settings redesign)

Entry files: [settings.test.mjs](<../settings.test.mjs>) (the page on DSH's Plugins page, and core's Node half)
and [native-fishball-settings.test.mjs](<../native-fishball-settings.test.mjs>) (the two hosts), each registered
once on the current DSH.

Requirements: the approved design (branch design/fb-exposed-url, docs/design/settings-redesign/README.md and
copy.js, 2026-12-06), docs/design/settings-redesign/IMPLEMENTATION.md, and the lead's requirement list (E 1–7).
Words come from the kit's English copy. The cases read only public surfaces: data attributes, the routes, the
settings paths, DSH's slots and services.

## How

Core's real client.js (it loads client.settings.js and client.settings-kit.js) alone in
fishball-test-helpers/scripted-page, applied by the current DSH's Cordis. [page.mjs](<page.mjs>) adds core's
namespace, the hosted child's dsh-instance-child namespace (listed as DSH 0.2.2-rc.3 lists namespaces), the model
catalog, DSH's plugin manager, core's target / Test routes and the instance's launch / restart routes, DSH's
child-slot outlet (renderSlot) and the finders (tabs, cards, fields by label, visibility under the kit's
collapses, ✓ Saved, the dirty dot). It also gives the scripted React stand-in the React.Children.map the kit
uses (dsh-test-support's react-shim has only Children.toArray). Core's real Config is given to the page's settings
form (scripted-page `configs`), so a write DSH would refuse is refused here too.

| file | requirement | ids | cases |
|---|---|---|---|
| [tabs.mjs](<tabs.mjs>) | (1) five tabs, purpose line, tabpanel; General's purpose names the main session's appearance (en, zh) and no Sidebar logo copy or key is left | SET4-TAB-EP-01/02/03, ST-01 | 5 |
| [immediate.mjs](<immediate.mjs>) | (2) the high-risk switch saves at once with ✓ Saved; no Sidebar logo control any more | SET4-IMM-DT-01, EP-01, EP-02, U11-IMM-ST-01 | 8 |
| [model.mjs](<model.mjs>) | FOLLOWMODEL: the General model/effort control reads and writes the hosting DSH `agent-default-model` form (stale fishball-core.model ignored), no unset option, effort drop/default/hide, en/zh labels | SET4-MOD-* | 9 |
| [task-model.mjs](<task-model.mjs>) | the Task session model card: Follow main / Model default choices, saved in core only, model in use and its source, reset, unsupported effort, unavailable model, refused catalog, zh | SET-TASKMODEL-* | 6 |
| [check-tools.mjs](<check-tools.mjs>) | the card of the connected tools watch checks may use: a switch per connected or named tool, not connected mark, the exact list written, no tools and unreadable list, en/zh | SET-CHECKTOOLS-* | 7 |
| [staged.mjs](<staged.mjs>) | (3) identity, wake, events, links, advanced: dirty dots, Discard / Save, validation, one mutate, leaving a dirty tab | SET4-STG-ST-01/02, DT-01, BVA-01 | 18 |
| [targets.mjs](<targets.mjs>) | (4) list, Add DSH, parent card, folding remote card, token writes, confirmations, Connect / Retry / Cancel | SET4-TGT-* | 17 |
| [connect-races.mjs](<connect-races.mjs>) | R-FIX-FUI F5 / F6 on a target card's Connect (unchanged behaviour, kept) | CONNECT-ST-01…04, CONNECT-DT-01 | 10 |
| [hosted.mjs](<hosted.mjs>) | (5) single sidebar URL: no Exposed URL card, Test on the Quick access URL row; no port row, tunnel target or busy-port bar whatever the launch answer; Restart needed (stored Quick access URL host vs launch.trustedHost) | SET4-HOST-* | 20 |
| [addons.mjs](<addons.mjs>) | (6) Add-ons slot and props, the task board card; (7) Plugins list and switches | SET4-ADD-*, SET4-PLG-* | 6 |
| [config.mjs](<config.mjs>) | core's Config (high-risk, wake, appearance: kept as stored; malformed never throws) and the brand status snapshot (unchanged, kept); core's form in the scripted page refuses what DSH refuses for the real Config (`identity`, `wake`, `connect` whole, an unknown field, a mixed save) | HIGHRISK-CFG, WAKE-SET-CFG, APPEARANCE-CFG, BRAND-STATUS, CORE-WRITE-DT-01 | 47 |
| [appearance.mjs](<appearance.mjs>) | Main-session appearance card (2026-12-21, replaces Sidebar logo): initial draft decision table, drawing row, native radio groups, Save / Discard, custom hex BVA, one mutate, failure → retry, candidate redraws, external changes, leaving a dirty tab without a question (draft dropped), the 665px container query; fishball-ui's `fishballPageStream` stubbed (strip frame `mainIcon`); defect fixes D1 (DT: draft icon × clean/dirty × new drawing / same revision / changed elsewhere → the stale notice “Changed elsewhere. Check before saving.”, status `stale`, draft kept, preview draws the new drawing) and D2 (ST: edited back to the saved values is clean and follows a change elsewhere; stale → clean → a later edit shows the ordinary dirty status); the save lock (ST: pending Save → a new drawing arrives → the write completes: the controls stay disabled until the write ends, no second write); audit fixes 2026-12-22: R1 Save is one mutate of two ops (every row that saves), R2 a saved drawing while main has none (ST: shown as Fishball, a colour save keeps icon `drawing`), R3 main clears a chosen, unsaved drawing (DT: edits × clear; ST: then Save, and during a Save, whose success clears `stale`), R4 a Save refused by a conflict (DT: the saved value moves before / after the answer × refused / transport failure → `stale`, not `failed`; ST: each way out, then a later edit is `dirty`); the stand-in 2026-12-23 (Fishball shown checked for a missing saved drawing): a click or Space, as each browser sends it, is one edit to Fishball (DT, counted in React state updates), an ordinary pick is one edit too, the draft's own icon and other keys update nothing, nothing happens during a Save; every state check also counts exactly one checked icon and colour | APPEAR-*, APPEAR-STALE-DT-01, APPEAR-CLEAN-ST-01/02, APPEAR-LOCK-ST-01, APPEAR-SAVE-ST-02, APPEAR-MISSING-ST-01/02, APPEAR-CLEAR-DT-01, APPEAR-CLEAR-ST-01/02/03, APPEAR-CONFLICT-DT-01/EP-01/ST-01, APPEAR-STANDIN-DT-01/02, APPEAR-STANDIN-EP-01/02, APPEAR-STANDIN-ST-01 | 120 |
| [appearance-live.mjs](<appearance-live.mjs>) | the stand-in with trusted mouse and Space input, on the card live ([live-card.mjs](<live-card.mjs>): a real DSH, its real web UI in headless Chromium, Settings → Fishball; one DSH and tab per file): chosen, saved and stored; no effect during a Save; skipped without Chromium | APPEAR-LIVE-ST-01/02 | 3 |
| [appearance-layout.mjs](<appearance-layout.mjs>) | the card in headless Chromium (DSH light/dark styles, documentOf): D5 a chosen Custom's tick is primary ink on the card paper, 2px padding, round (white / black hex), a chosen preset's tick white with no backing; D6 the 665px / 380px container tiers of prototype index.html 114-137 (BVA 666 / 665 / 381 / 380) and no swatch label overflowing in a 256px container; R6a the chosen Custom's tick with its backing is 16px, inside the 22px and 18px dots; R6b the card's surface / ink and the chosen options' outline, glyph and tick backing are the theme's pair (light / dark × palette / mixed colour), and so are the preview's brand and main-row tiles' fill and glyph (2026-12-23); skipped without Chromium | APPEAR-TICK-EP-01, APPEAR-TICK-BVA-01, APPEAR-PAIR-DT-01/02, APPEAR-NARROW-BVA-01/02 | 17 |
| [appearance-focus.mjs](<appearance-focus.mjs>) | the focus after a late Save answer, on the live card (DT: moved to Identity's Name or not × saved / refused by DSH): kept in Name, else moved from the body to the status line; skipped without Chromium | APPEAR-FOCUS-DT-01 | 4 |
| ../native-fishball-settings.test.mjs | the two hosts: Settings → Fishball, add-on slot per host, one namespace, Plugin details | SET4-HOSTS-* | 6 |

## Retired by Main-session appearance (2026-12-21)

The Sidebar logo card (fb.card.logo): its Fishball / DeepSeek segmented control written at once (SET4-IMM-DT-01 "logo",
SET4-IMM-EP-01's logo column). Its counterpart is appearance.mjs; SET4-IMM-EP-02 checks the control is gone.

## Retired (the old page the redesign replaced)

Removed files: cases.mjs (SET3-* form / Save over DSH's SettingsForm stand-in, the summary view, the chunk shape),
multi.mjs (MULTI-SET-*: per-card Save buttons found by behaviour), model-catalog.mjs (EFIX3-SET-*: one option per
effort, "The models could not be read."), brand.mjs (BRAND-SET-*: the data-fishball-brand-style control and
form.set), high-risk.mjs (HIGHRISK-SET-*: the "High-risk approvals need your answer" card), wake.mjs (WAKE-SET-EP /
BVA: inputs that committed on change, the class selects), connect-cases.mjs (moved to connect-races.mjs, zh rows
dropped), and the old native-fishball-settings cases (the Task Board outlet after Sidebar logo, the slots
fishball.settings.core-preferences / fishball.plugins.core-preferences). Their Node rows (HIGHRISK-CFG,
WAKE-SET-CFG, BRAND-STATUS) are in config.mjs unchanged.