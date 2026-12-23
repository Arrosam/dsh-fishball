# fishball-ui / fishball-page tests: project-icon (self-drawn icons)

Entry file: [project-icon.test.mjs](<../project-icon.test.mjs>). Requirements: the lead's relayed requirements (2026-12-20)
and the contract [project-icon.md](<../../../../../../amenities/taskboard/docs/project-icon.md>). fishball-page is a dev
dependency of fishball-ui, so its client is exercised here through the existing navPage harness, as the avatar and
footer-logo rows do.

| file | requirement | ids |
|---|---|---|
| [brand.mjs](<brand.mjs>) | targetsView's `mainIcon` (mirrors core, null when none or off) and `mainIconBoard` (TGT-VIEW-EP-08, 2026-12-23: core's word, `absent` when off, undefined from an older core); re-baselined 2026-12-21 (main-session appearance): main's drawing is a candidate, drawn in the tile when nothing valid is stored or the drawing is chosen; its colour is the accent (`--fb-brand-accent` on mark and name, the computed tag shadow) only while no colour is stored, else magenta / the stored colour; malicious shapes fall back to the fish; a changed icon fades in, not under reduced motion | TGT-VIEW-EP-04, PI-BRAND-DT-01, EP-01..03, BVA-01, ST-01/02, SEC-01 |
| [page.mjs](<page.mjs>) | fishball-page: re-baselined 2026-12-21: the main view sets no `data-fishball-drawn-icon` hooks; the main row shows the candidate (`data-fishball-nav-icon="drawing"`) only under the choice rules, never `data-fishball-nav-drawn`; a Project conversation shows its synced record's icon (unchanged) while main's hooks stay; generated data: URLs carry no unvalidated text | PI-PAGE-DT-01/02, ST-01, SEC-01, EP-01, PROJ-01/02, PROJ-SEC-01 |

Levels: brand rows run fishball-ui's real client in the scripted shell (../support/brand-shell.mjs, ../support/appearance-brand.mjs); the accent and fade rows
compute styles in headless Chromium (../brand/motion.mjs) and skip without one. Page rows run fishball-page's real client in
../support/appearance-page.mjs (over ../support/nav-page.mjs) with a scripted `fishballPageStream` service (the seam's
`subscribe(topic, {frame, health})`), core's ConfigForm (main's appearance) and the page view's session services. [constants.mjs](<constants.mjs>) holds the icons and the
malicious payloads shared by both.
