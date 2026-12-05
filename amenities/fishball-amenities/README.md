# fishball-amenities

An umbrella that installs the optional Fishball amenities together. Each amenity is its own package and
DSH bundle, installable on its own; this package depends on them and carries their settings pages.
Version `1.1.0-alpha.1`, DSH `>=0.2.2-rc.3 <0.2.3-0`.

## What it does

| Package | What it is |
|---|---|
| [`fishball-heartbeat`](<../heartbeat/README.md>) | Keeps Fishball's prompt cache warm while it is idle with useful heartbeat turns; off until both of its timer settings are set; when it stops, it compacts a long context once. |
| [`fishball-taskboard`](<../taskboard/README.md>) | Fishball's own task board (tasks in Projects) and memo pad, shown in the right sidebar's **Task board** tab. |
| [`fishball-consultant`](<../consultant/README.md>) | Advisory-only second opinions from a tool-less consultant subagent of Fishball's own session, reclaimed after each consultation. |

All three ship through this umbrella (DESIGN §33). Installing `fishball-amenities`
installs all three and loads them: its dependencies bring the packages (bundled in its tarball with
`fishball-shared`), and its own patch inserts their rows (DSH makes only a profile's direct dependencies
bundles, so an umbrella carries its members' rows, as DSH's own `dsh-cua-bundle` does). Install an amenity
on its own instead and its own patch is used. Do not install the umbrella together with an amenity as a
direct dependency: both would insert the same rows.

`fishball-board` (the general work board with `board_read`, `board_write` and `board_search`) was
removed (2026-11-30, the user). Fishball's task board is `fishball-taskboard`.

Installed through the umbrella, the amenities show as its components on its plugin page, under a hint
that names them. Open `fishball-heartbeat` there (the arrow beside its name) to set its settings
(`intervalSeconds`, `maxConsecutive`, `compactThresholdTokens`). A saved change applies at once: the
heartbeat re-applies itself with the new values, without a DSH restart, and the values are kept in the
profile's `cordis.patch.yml`. `fishball-taskboard` has no settings page here: its settings are in
its sidebar.

Known limit: the pages are this umbrella's (`client.js`); the heartbeat has no browser code. Installed
alone, without the umbrella, `fishball-heartbeat` has no settings page: edit its row's `config` in the
profile's `cordis.patch.yml` instead.

The umbrella, Taskboard, and Consultant declare `dsh.client`. Consultant supplies its own settings
page whether installed alone or through the umbrella.

To remove Consultant while keeping the collection, **disable its row**. Its bundled code is still
installed. This Fishball build does not support physically removing a bundled member. A standalone
Consultant package can be uninstalled through DSH; this does not erase installation source or caches.

## Structure

| path | what |
|---|---|
| `package.json` | manifest: depends on and bundles the three amenities and `fishball-shared`; `dsh.client` web |
| `cordis.patch.yml` | inserts `fishball-amenities`, `fishball-heartbeat`, `fishball-taskboard` and `fishball-consultant` by package name, plus the consultant's agent preset |
| `index.js` | the umbrella's own empty row |
| `client.js` | the plugin-page hint and Heartbeat's settings, as a Plugins Configure page and a Settings editor, built from the schema DSH serves |
| `assets/` | the plugin icon |
| `tests/` | its own tests (not shipped) |

## Testing

```bash
node scripts/test.mjs fishball-amenities
node scripts/test.mjs fishball-amenities --file=heartbeat-editing
node scripts/test.mjs fishball-amenities --against=<git-ref>
```

| entry | what it covers |
|---|---|
| `packages.test.mjs` | the split from the umbrella's side: manifests, patches, DSH's bundle inspection, pack listing, members' imports |
| `icons.test.mjs` | each shipped package's plugin icon: DSH's reader, SVG, self-containment, light/dark render, the ICON-SET base |
| `collection-discovery.test.mjs` | the bundle hint, each configurable row's Configure entry and Settings editor while served, its summary, the client manifest |
| `heartbeat-editing.test.mjs` | editing fishball-heartbeat's settings over DSH's real settings service and form: fields, labels, boundaries, save/unset, states, drafts across placements |

`tests/support/packages.mjs` is the independent expected roster: `fishball-heartbeat`, `fishball-taskboard` and
`fishball-consultant` pass every member contract; the consultant differs only in the rows its patch inserts
(its agent preset).

Details and the case-id index: [tests/README.md](<tests/README.md>). Integration:
[`integration-amenities`](<../../dsh-fishball/packages/integration-amenities/README.md>) (the icons as one family with core's and
fishball-ui's, the root workspaces) and
[`integration-release`](<../../dsh-fishball/packages/integration-release/README.md>) (package boundaries, release folder). Rules and runner:
[docs/testing/README.md](<../../dsh-fishball/docs/testing/README.md>).
