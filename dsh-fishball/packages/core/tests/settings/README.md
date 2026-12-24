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
uses (dsh-test-support's react-shim has only Children.toArray).

| file | requirement | ids | cases |
|---|---|---|---|
| [tabs.mjs](<tabs.mjs>) | (1) five tabs, purpose line, tabpanel | SET4-TAB-EP-01, ST-01 | 2 |
| [immediate.mjs](<immediate.mjs>) | (2) logo segmented, high-risk switch save at once with ✓ Saved | SET4-IMM-DT-01, EP-01 | 6 |
| [model.mjs](<model.mjs>) | FOLLOWMODEL: the General model/effort control reads and writes the hosting DSH `agent-default-model` form (stale fishball-core.model ignored), no unset option, effort drop/default/hide, en/zh labels | SET4-MOD-* | 9 |
| [task-model.mjs](<task-model.mjs>) | the Task session model card: Follow main / Model default choices, saved in core only, model in use and its source, reset, unsupported effort, unavailable model, refused catalog, zh | SET-TASKMODEL-* | 6 |
| [check-tools.mjs](<check-tools.mjs>) | the card of the connected tools watch checks may use: a switch per connected or named tool, not connected mark, the exact list written, no tools and unreadable list, en/zh | SET-CHECKTOOLS-* | 7 |
| [staged.mjs](<staged.mjs>) | (3) identity, wake, events, links, advanced: dirty dots, Discard / Save, validation, one mutate, leaving a dirty tab | SET4-STG-ST-01/02, DT-01, BVA-01 | 18 |
| [targets.mjs](<targets.mjs>) | (4) list, Add DSH, parent card, folding remote card, token writes, confirmations, Connect / Retry / Cancel | SET4-TGT-* | 17 |
| [connect-races.mjs](<connect-races.mjs>) | R-FIX-FUI F5 / F6 on a target card's Connect (unchanged behaviour, kept) | CONNECT-ST-01…04, CONNECT-DT-01 | 10 |
| [hosted.mjs](<hosted.mjs>) | (5) single sidebar URL: no Exposed URL card, Test on the Quick access URL row; no port row, tunnel target or busy-port bar whatever the launch answer; Restart needed (stored Quick access URL host vs launch.trustedHost) | SET4-HOST-* | 20 |
| [addons.mjs](<addons.mjs>) | (6) Add-ons slot and props, the task board card; (7) Plugins list and switches | SET4-ADD-*, SET4-PLG-* | 6 |
| [config.mjs](<config.mjs>) | core's Config (high-risk, wake) and the brand status snapshot (unchanged, kept) | HIGHRISK-CFG, WAKE-SET-CFG, BRAND-STATUS | 15 |
| ../native-fishball-settings.test.mjs | the two hosts: Settings → Fishball, add-on slot per host, one namespace, Plugin details | SET4-HOSTS-* | 6 |

## Retired (the old page the redesign replaced)

Removed files: cases.mjs (SET3-* form / Save over DSH's SettingsForm stand-in, the summary view, the chunk shape),
multi.mjs (MULTI-SET-*: per-card Save buttons found by behaviour), model-catalog.mjs (EFIX3-SET-*: one option per
effort, "The models could not be read."), brand.mjs (BRAND-SET-*: the data-fishball-brand-style control and
form.set), high-risk.mjs (HIGHRISK-SET-*: the "High-risk approvals need your answer" card), wake.mjs (WAKE-SET-EP /
BVA: inputs that committed on change, the class selects), connect-cases.mjs (moved to connect-races.mjs, zh rows
dropped), and the old native-fishball-settings cases (the Task Board outlet after Sidebar logo, the slots
fishball.settings.core-preferences / fishball.plugins.core-preferences). Their Node rows (HIGHRISK-CFG,
WAKE-SET-CFG, BRAND-STATUS) are in config.mjs unchanged.