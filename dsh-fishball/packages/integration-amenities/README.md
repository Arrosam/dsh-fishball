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
| `icons.test.mjs` | PI-EP-01…05, PI-RENDER-01 (fishball-core, the reference) | the family reference passes the same icon rules as the amenities (a guard on the rules) | EP (one more partition), state light/dark | manifest, `npm pack --dry-run`, DSH's `readPluginMeta`, DSH's saxes, headless Chromium `<img>` |
| | PI-CONSIST (×3, + glyph oracle) | each amenity's base (tile, fish, ring, chip, glyph frame) equals fishball-core's, and it draws its own glyph (a path with nonblank data) | consistency; oracle partitions | the SVGs as XML |
| | PI-EP-06 (+ asset oracle) | fishball-core's icon and fishball-ui's shipped `assets/fishball-ui-icon.svg` each draw a glyph and differ from each other and from the three amenities' (amenity-only pairs are fishball-amenities' own) | EP pairwise | the SVGs as XML |
| `repository.test.mjs` | AM-EP-07 (members, manifests, layout oracle) | the install root's workspaces (the repository root `package.json`) list the umbrella's, heartbeat's, taskboard's, consultant's and fishball-shared's folders; every listed folder (globs expanded to folders) has a regular package.json | EP per folder; oracle partitions on a throwaway root | the root package.json |

The icon helpers ([icons/](<tests/icons/>)) mirror fishball-amenities' own `tests/icons` (packages'
tests are never imported): `document.mjs` reads the SVG as XML, `observe.mjs` the manifests, DSH's
reader and Chromium (`FamilyIcons` overrides the document source for a named asset).

`settings.test.mjs` (HB-LC-SC-02, HB-LC-EP-01 row 3: fishball-board had no settings) was deleted with
fishball-board (the user, 2026-11-30). The consultant is not an icon subject here.

Sources: [port-amenities-mapping.tsv](<../../docs/testing/port/port-amenities-mapping.tsv>), [port-heartbeat-mapping.tsv](<../../docs/testing/port/port-heartbeat-mapping.tsv>) (rows marked integration).
