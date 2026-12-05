# fishball-amenities' tests

The package's own tests (docs/testing/README.md). Run them with

```bash
node scripts/test.mjs fishball-amenities
```

fishball-amenities is the umbrella: it depends on and bundles fishball-heartbeat,
fishball-taskboard, fishball-consultant and fishball-shared, so its tests reach those by name (their
published exports and manifests) — never another package. Shared reading of them is
[support/](<support/>): `packages.mjs` (the independent expected roster: each package's folder as Node
resolves it from here, and the rows each patch must insert; the consultant overrides only its rows) and
`pack.mjs` (`npm pack --dry-run`). Throwaway folders are fishball-test-helpers' `TempDirsHelper`.

| entry | area | what it covers |
|---|---|---|
| `packages.test.mjs` | [packages/](<packages/README.md>) | the split from the umbrella's side: manifests, patches, DSH's bundle inspection, pack listing, members' shipped imports (AM-*) |
| `icons.test.mjs` | [icons/](<icons/README.md>) | each shipped package's plugin icon: DSH's reader, SVG, self-containment, light/dark render, ICON-SET base (PI-*) |
| `collection-discovery.test.mjs` | [settings-page/](<settings-page/README.md>) | the bundle hint, each configurable row's Configure entry and Settings editor while served, summary, client manifest (PG-*) |
| `heartbeat-editing.test.mjs` | [settings-page/](<settings-page/README.md>) | editing fishball-heartbeat's settings: fields, labels, boundaries, save/unset, states, drafts across placements (PG-*) |

Not here (integration rows; [port-amenities-mapping.tsv](<../../../dsh-fishball/docs/testing/port/port-amenities-mapping.tsv>)): the root workspaces (AM-EP-07), the
umbrella's release tarball carrying its bundled members (the workspace pack bundles nothing; the release
script stages them), and the icon rows that compare with fishball-core's or fishball-ui's icon. The heartbeat
and live-settings suites that lived under `test/v3/fishball-amenities/` are fishball-heartbeat's own tests now.

### Case-id index

AM-EP-01, AM-EP-02, AM-EP-04, AM-EP-06, AM-EP-08, AM-DT-01, AM-DT-02, AM-SC-01…03 (AM-BVA-01 inside AM-EP-01/04; the
former AM-EP-03/05/09 and AM-COLLECTION rows inside AM-EP-02/04) · PI-EP-01…06, PI-DT-01…03, PI-BVA-01, PI-RENDER-01,
PI-CONSIST · PG-EP-01…07, PG-DT-01, PG-ST-01…04, PG-UC-02, PG-UC-03, PG-BVA-01, PG-MF-01.
