# @dsh-instance/integration-fishball-core

The instance's hosted-child composition with the **real** `fishball-core` from the in-tree Fishball component.

## What it tests

The instance's public `composedProfile` (manifest export `./native-runtime`) does what a start does
without launching anything: layout, placement of fishball-core (which bundles the amenities) from the Fishball sources, profile load and launch overlay. Its result is composed with each SDK's own
`dsh-app-boot`.

- `tests/guards.test.mjs`: the guards come from core's own patch. `LITE-UC-03`, `LITE-EP-13` and
  `SET-EP-12` check effective read-only, guarded rows and shipped presets off, and `/permission`
  read-only only. The overlay sets no sandbox, and an owner's stored wider sandbox wins.
  `HOST-UC-06 post` checks that the overlay disables nothing, leaves DSH's `hmr` row alone and inserts only the two
  instance rows. The guarded rows and shipped presets are read from core's own patch (`cordis.patch.yml`, as each
  SDK parses it); the policy is core's contract README "Guards" (`tests/support/constants.mjs` `POLICY`).
- `tests/core-patch.test.mjs` (`HOST-UC-08 mode`, `HOST-EP-03 row 7`): the instance's own launch file sets DSH's Preview
  Notice version; the Recommended tab runs in both modes; core's patch rows as each SDK parses them (the
  guards path row, the unified UI rows into their own `ui/` packages, no slim rows, the
  `fishball-core/main` row). A placed child enables fishball-core alone, last;
  Fishball UI and the amenity members core bundles are not independent bundles (fishball-board was removed on
  2026-11-30).
- `tests/shipped-files.test.mjs` (`SHIP-UC-01`): the copy placed in the child is exactly
  `npm pack --dry-run --json` of the real core minus `README.md`, so the `!ui/tests/` exclusion
  (commit fab3837) is honoured.

## What it needs

- The in-tree Fishball sources (`dsh-fishball/packages/core` in this monorepo), read only (`FISHBALL_REPO` can override them). When absent, the
  cases are skipped with the reason.
- The installed DSH SDKs, and `npm` on PATH (the dry run writes nothing and runs offline).

## Run

**Release only** — never run it during development; see [Testing](../../../TESTING.md). From the
monorepo root:

```bash
npm run test:release -- --component=dsh-fishball-instance --only=@dsh-instance/integration-fishball-core
```

It also runs with the instance's other packages in `npm run test:release -- --component=dsh-fishball-instance`.