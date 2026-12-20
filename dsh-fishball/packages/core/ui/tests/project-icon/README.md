# fishball-ui / fishball-page tests: project-icon (self-drawn icons)

Entry file: [project-icon.test.mjs](<../project-icon.test.mjs>). Requirements: the lead's relayed requirements (2026-12-20)
and the contract [project-icon.md](<../../../../../../amenities/taskboard/docs/project-icon.md>). fishball-page is a dev
dependency of fishball-ui, so its client is exercised here through the existing navPage harness, as the avatar and
footer-logo rows do.

| file | requirement | ids |
|---|---|---|
| [brand.mjs](<brand.mjs>) | targetsView's `mainIcon` (mirrors core, null when none or off); the sidebar brand draws main's icon over either Logo theme without changing it; the colour seed replaces the theme accent (`--fb-brand-accent`, the computed tag shadow); malicious shapes fall back to the logo; a changed icon fades in, not under reduced motion | TGT-VIEW-EP-04, PI-BRAND-DT-01, EP-01..03, BVA-01, ST-01/02, SEC-01 |
| [page.mjs](<page.mjs>) | fishball-page: the main view's root hooks (`data-fishball-drawn-icon` tile/glyph, `-color`, `-revision`) and the footer control (`data-fishball-nav-drawn`) from main's icon, else the logo; a Project conversation shows its synced record's icon; generated data: URLs carry no unvalidated text | PI-PAGE-DT-01, ST-01, SEC-01, PROJ-01/02, PROJ-SEC-01 |

Levels: brand rows run fishball-ui's real client in the scripted shell (../support/brand-shell.mjs); the accent and fade rows
compute styles in headless Chromium (../brand/motion.mjs) and skip without one. Page rows run fishball-page's real client in
../support/nav-page.mjs with a scripted `fishballPageStream` service (the seam's `subscribe(topic, {frame, health})`), core's
ConfigForm for the Logo theme and the page view's session services. [constants.mjs](<constants.mjs>) holds the icons and the
malicious payloads shared by both.
