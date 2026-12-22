# fishball-ui / fishball-page tests: main-appearance (main session icon and theme colour)

Entry file: [main-appearance.test.mjs](<../main-appearance.test.mjs>). Requirements: the lead's "Main-session appearance"
(2026-12-21) and its answers of the same day; the approved design is docs/design/main-session-appearance. Every expected
value is the requirement's ([constants.mjs](<constants.mjs>): icons, colours, the drawn-icon palette pairs, the 16% / 40%
mix and its exact oracle); the product code is not read. Preset glyph paths come from MAIN_APPEARANCE's exported value
(root tests/tbui-project-icons-parity.test.mjs ties them to the Task board's). The settings card itself is fishball-core's (its own tests).

| file | covers | ids |
|---|---|---|
| [model.mjs](<model.mjs>) | src/main-appearance.js in Node: MAIN_APPEARANCE; isAppearanceHex (BVA of the digit count, #, spaces, the alphabet); appearanceChoiceOf (DT: stored icon — each preset, drawing, thirteen ways of nothing valid stored — × candidate or none: a stored drawing stays the choice without one, nothing valid → drawing / fishball; stored colour × drawing colour × legacy brandStyle; independent fields; frozen); appearanceLookOf (accent lowercase #rrggbb, palette pairs by key only, the mix for every other colour incl. a custom hex equal to a palette seed, worked values, icon drawing → fishball without a candidate, frozen); ST: the drawing gone and back keeps the choice, only the look falls back (MA-MODEL-ST-02) | MA-MODEL-* |
| [brand.mjs](<brand.mjs>) | the sidebar brand: each icon in the tile (16px glyph), each colour on data-fishball-logo-accent / --fb-brand-accent (mark and name) / the fish eye; DT of stored × candidate × legacy brandStyle; never FishLogo, no theme hook, the strip's brandStyle ignored; ST: redraws never change a saved choice, a saved drawing follows the latest candidate, live form changes; (Chromium) the tag shadow is the accent and the pill stays #D40063 | MA-BRAND-* |
| [page.mjs](<page.mjs>) | fishball-page: <html data-fishball-main-icon>, --fishball-theme, --fishball-fish-eye, --fishball-main-avatar-light / -dark per icon and colour; the main row's data-fishball-nav-icon and 16px glyph (wide and rail); DT stored × candidate; ST redraws, live changes, a task view, unmount cleanup; data-fishball-page-brand / data-fishball-nav-drawn never set; other Project rows unchanged; (Chromium) the reply avatar per view, DT view (main / Project with a built-in icon / Project with its own drawing / task) × light / dark × four saved looks: main's tile only in the main view (MA-PAGE-DT-02); the six built-in Project icons draw the presets' paths in the sessions list and the conversation avatar (MA-PAGE-EP-05) | MA-PAGE-* |
| [unanswered.mjs](<unanswered.mjs>) | fishball-page before core's settings answered (2026-12-23): nothing on <html>, an empty 24px icon seat in the main row, nothing painted as main's reply avatar (MA-WAIT-ST-01/02, EP-01; seat and avatar in Chromium); the saved look is the first one published, also after an early drawing (ST-03); a failed read → the default, a later answer replaces it (ST-04/05); no form / unserved / undecodable section / no describe() → the default (DT-01, ST-06); Project and task avatars as ever while waiting (DT-02); loading again keeps an icon (ST-07); unmount while waiting (ST-08) | MA-WAIT-* |

Updated rows elsewhere (removed behaviour replaced): ../brand/ (cases, avatar-cases, footer-logo-cases), ../project-icon/
(the drawing is a candidate only), ../fish-eye.test.mjs (the eye is the accent, always set), ../brand-state-motion.test.mjs
(an appearance change is not a state change). Harnesses: ../support/appearance-brand.mjs (the brand shell with core's form
served through the scripted page's ConfigForm) and ../support/appearance-page.mjs (fishball-page with the form, the page
stream and an <html> keeping inline custom properties). MA-PAGE-DT-02 lays that <html> and the page's own rules out with
../brand/avatar.mjs measureRows, so the winning rule is measured, not its text.
