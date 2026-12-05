# Packaging: plain dependencies instead of amenities umbrellas

Owner decision (2026-12-05): every package stays its own npm package, but installing the connector
or Fishball installs and activates all of its side's plugins, by npm dependency. The umbrella
packages `dsh-connector-amenities` and `fishball-amenities` (and the private integration suite
`fishball-integration-amenities`) are deleted.

## How DSH activates a dependency (0.2.2-rc.3)

- `dsh plugin add X` puts only X (a direct profile dependency with `dsh.bundle`) into
  `dsh.profile.bundles`; only bundle patches are applied. A dependency of X is never a bundle.
- So X's own `cordis.patch.yml` must insert its members' rows (as DSH's `dsh-cua-bundle` does).
  Row names resolve through the bundle's dependency closure (dsh-app-boot `collectProfileScopePackages`).
- Clients load per row package, so a member's own `dsh.client` (taskboard, consultant) loads either way.
- Two bundles inserting the same row id stop the boot (`entry <id> already exists in the target tree`).

## Target graph

```
dsh-fishball-bundle (embedded, parent)  -> dsh-agent-connector, dsh-instance   (patch: every parent row)
dsh-agent-connector (managed DSH)       -> dsh-connector-adapter, dsh-connector-watchdog, dsh-connector-shared
                                           (+ @modelcontextprotocol/client for the adapter: declared, not bundled,
                                            so no zod copy shadows the profile's; owner, 2026-12-06)
dsh-instance (parent)                   -> places fishball-core in the child (bundled/ tarball)
fishball-core (Fishball DSH / child)    -> fishball-heartbeat, fishball-taskboard, fishball-consultant, fishball-shared
```

- Members are `dependencies` **and** `bundleDependencies` of their host, as the umbrellas bundled
  them: one tarball installs offline, and the instance's offline fallback keeps working. Third-party
  packages are not bundled into the connector (its own code imports zod).
- Host patches insert the member rows with **unchanged row ids** (`dsh-connector-adapter`,
  `preset-watchdog`, `dsh-connector-watchdog`, `fishball-heartbeat`, `fishball-taskboard`,
  `fishball-consultant`, `preset-fishball-consultant`), so saved row config survives the move.
  Each member keeps its own patch for a standalone install; host and member rows change together.
- The root bundle drops its direct pins on adapter and watchdog (they come with the connector);
  its patch keeps inserting every parent row (the connector's patch is not applied transitively).
- `fishball-mail-triage` stays out (see Q2).

## Settings pages (previously the umbrellas' browser code)

- Adapter + Watchdog page: `amenities/connector-amenities/client.settings.js` moves to
  `dsh-agent-connector/client.amenities.js` (loader id `dsh-agent-connector`), loaded by the
  connector's client as a part. Its bundle-page hint is dropped (the connector's own settings page
  owns that slot key). The root's `client.amenities.js` stays a generated copy (scripts/client-stamps.mjs).
- Heartbeat page: `amenities/fishball-amenities/client.js` becomes `fishball-heartbeat`'s own
  `client.js` (as consultant already has), keyed for both origins: `fishball-heartbeat#…` and
  `fishball-core#…`. Consultant's second key changes from `fishball-amenities#…` to `fishball-core#…`.

## Deleted

`amenities/connector-amenities`, `amenities/fishball-amenities`,
`dsh-fishball/packages/integration-amenities`; their workspace entries, release keys and install
sets, publish-order and trust entries, lab links, README rows. Their tests move with the pages
(connector and heartbeat suites) or are dropped with the package.

## Names and versions

Published names are unchanged; 13 published packages become 11. Versions stay `1.1.0-alpha.1` in
this branch; the next release bumps all 11 together (docs/RELEASING.md step 1). The two umbrellas
keep their published versions; npm deprecation is the owner's call.

Publish order: dsh-connector-shared, fishball-shared, dsh-connector-adapter, dsh-connector-watchdog,
dsh-agent-connector, fishball-heartbeat, fishball-taskboard, fishball-consultant, fishball-core,
dsh-instance, dsh-fishball-bundle (members before their hosts).

## Migration for installed users

- **Embedded** (`dsh-fishball-bundle`): the parent never had an umbrella. In the child, dsh-instance
  places only `fishball-core` and withdraws `fishball-amenities`: removes it from
  `dsh.profile.bundles` and the manifest before installing, unlinks a live link, deletes a copy.
  Rows and their saved config continue under core's patch. No user action.
- **Standalone** with an umbrella: remove it **before** upgrading the connector or fishball-core
  (`dsh plugin remove dsh-connector-amenities` / `fishball-amenities`), else both patches insert the
  same rows and DSH refuses to boot. Documented in README upgrade notes and INSTALL.md.
- Lab: parent profiles link `dsh-agent-connector` (with its bundled members linked beside it)
  instead of `dsh-connector-amenities`.

## Risks

1. A standalone user who skips the removal step gets a loud boot failure (no data loss; removing
   the umbrella fixes it). Unavoidable once the umbrellas go: rows must keep their ids.
2. Installing a member directly next to its host still duplicates rows (as with the umbrellas).
3. Tarball size: connector and core now carry their members (the umbrellas did before).
4. Concurrent work: settings-page sessions touch the moved client files; taskboard refactor
   touches `DESIGN.md`. Only taskboard's `cordis.patch.yml` comment is edited here.

## Open questions (recommended answer applied)

1. Consultant: fishball side (a subagent of Fishball's session), not the connector. **Applied.**
2. Mail triage: stays private and opt-in. Adding it would publish a new package name and switch on
   an experimental mail pilot for everyone. **Owner, 2026-12-06: not included for now; it still needs testing.**
3. Bundle or plain dependency: bundle (offline install, instance fallback, same bytes as before).
4. Adapter/Watchdog installed alone still have no settings page (unchanged known limit).
5. Deprecate the two umbrellas on npm. **Owner, 2026-12-06: at the first release without them**, a
   release-time step with the users' upgrade steps (docs/RELEASING.md step 6); never run from a branch.
6. Lab controller: the branch updates `tools/local-test-envs`; the installed controller is updated
   only after merge (skill rule). The dev-2 check uses this branch's copy of the controller.
