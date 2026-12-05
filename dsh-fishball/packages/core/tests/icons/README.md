# fishball-core tests: package icons (PI-*)

fishball-core's icon (the family reference) and the icons of the members it bundles (fishball-heartbeat,
fishball-taskboard, fishball-consultant). Ported on 2026-12-05 from the deleted fishball-amenities'
`tests/icons` and fishball-integration-amenities' family rows: core now depends on the members, so both halves
are this package's. The requirement and DSH's manifest-icon rule (dsh-app-boot `readPluginMeta`: a relative path
inside the package, a regular file ≤ 256 KiB, a base64 data URL) and the ICON-SET base (the user, 2026-11-18) are
quoted in [constants.mjs](<constants.mjs>). Entry [../icons.test.mjs](<../icons.test.mjs>).

**Techniques.** EP per package (PI-EP-01…05), pairwise distinctness (PI-EP-06), DT package kind × icon (PI-DT-01),
the oracle's own checks (PI-DT-02 self-containment, PI-DT-03 visibility, the PI-CONSIST glyph oracle), BVA on DSH's
256 KiB limit through its reader (PI-BVA-01), the light/dark scheme state (PI-RENDER-01), PI-CONSIST (core draws the
ICON-SET base and badge; each member keeps core's base and draws its own glyph).

**How it is observed** ([observe.mjs](<observe.mjs>), [document.mjs](<document.mjs>)). Manifests and icon files
are read from each package's folder; the current DSH's `readPluginMeta` reads them through a throwaway
`node_modules` of links; `npm pack --dry-run` lists what ships; the XML parser is the saxes DSH ships; a headless
Chromium (`fishball-test-helpers/browser`) decodes DSH's data URL in an `<img>` under `prefers-color-scheme` light
and dark. Render rows skip only where no Chromium exists.

**Not here.** fishball-ui's icon asset (core's nested package; core's tests never load it), so PI-EP-06 no longer
compares against it; the repository root's `workspaces` row (AM-EP-07) of the deleted integration package.
