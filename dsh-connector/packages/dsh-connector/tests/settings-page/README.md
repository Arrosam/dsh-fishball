# The connector's settings page (settings redesign)

Black-box cases from the approved design (branch `design/fb-exposed-url`, docs/design/settings-redesign README,
copy.js, mockup.js) and IMPLEMENTATION.md "Connector", run on the connector's real client.js and chunks in the
scripted page of [../support/settings-world.mjs](<../support/settings-world.mjs>) (its routes, forms and plugin
manager are scripted on their public contracts). Route-level cases of the page's host half stay in
[cases.mjs](<cases.mjs>).

| Area (file) | Ids | Technique | What it proves |
| --- | --- | --- | --- |
| Hosts and tabs ([hosts-cases.mjs](<hosts-cases.mjs>)) | SET-HOST-ST-01, SET-HOST-EP-01/02, SET-TABS-EP-01, SET-TABS-ST-01 | ST, EP | plugins.bundle.config keyed dsh-agent-connector, the "Fishball connector" Settings section with its own editor slot, while the row is served; summary view; six tabs in order with their cards in both hosts; leaving a dirty tab asks first |
| Access tokens ([tokens-cases.mjs](<tokens-cases.mjs>)) | SET-TOK-EP-01/02/03/04, SET-TOK-DT-01/02/03/04, SET-TOK-BVA-01, SET-TOK-ST-01/02/03/04/05, SET-TOK-UC-01 | EP, DT, BVA, ST | groups with counts; filter; search; "Show {n} more" after 4; New token (value once, Copy, Done, never stored; refused); enabled switch and ⋯ (Enabled, Delete) as one list write with ✓ Saved or the failure line; Delete unused confirmed; the pencil (owner, 2026-12-10): on every row as "Rename · <label>" (zh 重命名), disabled read-only and while its editor is open; Save or Enter writes only the trimmed label (changed, padded, one character), nothing when unchanged, Save disabled when blank; Cancel / Escape (not mid-IME) write nothing; a refused write keeps the editor; a rename keeps displayName, sidebar, enabled and the pair |
| Sidebar ([sidebar-cases.mjs](<sidebar-cases.mjs>)) | SET-SB-EP-01/02/03/04/05/06, SET-SB-DT-01/02/03/04/05, SET-SB-BVA-01, SET-SB-ST-01/02/03/04/05 | EP, DT, BVA, ST | paired agents in token order; each row titled with the state route's sidebar.name (else hosted "Fishball", another agent "ID: <id>", else the label) and identified by that shown name: "Order · <name> · ↑/↓" and "Show in sidebar · <name>", following it after a Display name change; its sub line "Token: <label>" (empty: "No label" / zh 无标签) · URL · source word, the title following a Display name save at once and set_name at the next poll (owner, 2026-12-10); order buttons and one reorder write; Show in sidebar writes sidebar false / removes it; offline rows dimmed but editable; Edit drawer (Display name = the item's own displayName, never the token label: starts with the saved one or empty, Save writes it trimmed, blank removes it, unchanged writes nothing, the Access tokens row keeps the label; Override URL via the quick-access route, invalid and refused URLs; hosted: From Fishball, Override wins); a saved Display name titles the row and names its controls even when the state route's sidebar.name is missing (an older server) or stale, unset falling back to sidebar.name ▸ hosted "Fishball" ▸ the agent's name ▸ "ID: <id>" with the plain "No display name" tag (zh 未设置显示名称, data-dsh-connector-display-name-unset), title and tag following a save and a clearing at once (owner, 2026-12-10) |
| Advanced ([advanced-cases.mjs](<advanced-cases.mjs>)) | SET-ADV-BVA-01/02, SET-ADV-DT-01, SET-ADV-ST-01/02/03 | BVA, DT, ST | approval port 0–65535 (empty = default); DSH name keeps inner spaces, blank clears; limits ≥ 1; one write per Save; Discard; a refused write keeps the draft |
| Tool overrides, About ([overrides-about-cases.mjs](<overrides-about-cases.mjs>)) | SET-OV-DT-01, SET-OV-EP-01, SET-ABOUT-ST-01 | DT, EP, ST | an override's switch writes disabledOverrides at once; none listed; version, package and the README fold |

The Watchdog and Adapter cards (the same cards as their Configure pages) are in ../amenities-settings.

Retired with the redesign (the old page's cases): page.mjs (old harness), polish-cases.mjs (UI-POLISH-D),
cui-cases.mjs (R-FIX-CUI, RFC-DSHNAME), option-a-cases.mjs (SETTINGS-OPTION-A, SETTINGS-COMPACT-CREATE),
multi-cases.mjs (MULTI-2 settings), host-form-cases.mjs (SETPAGE-FORM-EP-01), and the page rows of cases.mjs
(AUTH-UC-15, AUTH-ST-08, PLAT-EP-03 module / slot / locale / no style / no embed-UI).
