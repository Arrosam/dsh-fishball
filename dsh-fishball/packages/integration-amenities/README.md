# fishball-integration-amenities

Integration tests (private, never shipped) for the Fishball amenities **beside fishball-core,
fishball-ui and the repository root**: the facts that no single package's own tests can check, because
they compare two packages or read the repository's layout
([docs/testing/README.md](<../../docs/testing/README.md>) rule 3).

Integrates (manifest `dependencies`, all reached by name through `fishball-test-helpers/packages`):
fishball-amenities, fishball-heartbeat, fishball-taskboard, fishball-consultant, fishball-core,
fishball-ui, fishball-shared.

## Run

**Release only** — never during development; see [TESTING.md](<../../../TESTING.md>). Run it with the
release tests, from the repository root:

```bash
npm run test:release -- --component=dsh-fishball --only=fishball-integration-amenities
```

## Cases

| entry | ids | what | technique | observed through |
|---|---|---|---|---|
| `icons.test.mjs` ([icons/](<tests/icons/cases.mjs>)) | PI-EP-01…05, PI-RENDER-01 (fishball-core, the reference) | the family reference passes the same icon rules as the amenities (a guard on the rules) | EP (one more partition), state light/dark | manifest, `npm pack --dry-run`, DSH's `readPluginMeta`, DSH's saxes, headless Chromium `<img>` |
| | PI-CONSIST (×3) | each amenity's base (tile, fish, ring, chip, glyph frame) equals fishball-core's, and it draws its own glyph | consistency | the SVGs as XML |
| | PI-EP-06 | the five icons (the umbrella, two amenities, fishball-core, fishball-ui's shipped `assets/fishball-ui-icon.svg`) are pairwise different drawings and glyphs | EP pairwise | the SVGs as XML |
| `repository.test.mjs` ([repository/](<tests/repository/cases.mjs>)) | AM-EP-07 (×5) | the root workspaces list each amenity's folder (the umbrella, heartbeat, taskboard, consultant) and fishball-shared's, and every listed folder (globs expanded) has a package.json | EP per folder | the root package.json |

The icon helpers ([icons/](<tests/icons/>)) are copies of fishball-amenities' own (`tests/icons`), less its
BVA and oracle rows, plus `baseOf`; packages' tests are never imported.

`settings.test.mjs` (HB-LC-SC-02, HB-LC-EP-01 row 3: fishball-board had no settings) was deleted with
fishball-board (the user, 2026-11-30). The consultant is not an icon subject here.

Sources: [port-amenities-mapping.tsv](<../../docs/testing/port/port-amenities-mapping.tsv>), [port-heartbeat-mapping.tsv](<../../docs/testing/port/port-heartbeat-mapping.tsv>) (rows marked integration).
