# fishball-amenities: the split, from the umbrella's side (AM-*)

Ported from `test/v3/fishball-amenities/packages` (2026-11-22, the test restructure). The requirement (the user's
decision, 2026-11-21) is quoted in [constants.mjs](<constants.mjs>): every amenity is its own package and DSH
bundle at 1.1.0-alpha.1, the umbrella pulls them in and inserts their rows in its own patch, only a package with
browser code carries `dsh.client`, a member installed alone uses its own patch.

**Techniques.** EP per package (AM-EP-01, 02), DT for `dsh.client` × browser code (AM-DT-01) and the
umbrella's rows × each member's own (AM-DT-02), BVA on the pinned version (AM-BVA-01, inside AM-EP-01 and
AM-EP-04), static rows over shipped code (AM-SC-01…03).

**Roster.** [../support/packages.mjs](<../support/packages.mjs>) is the expected roster, written from the
requirements and never read from a manifest or patch: fishball-heartbeat, fishball-taskboard and
fishball-consultant are members and pass every row. `MemberContract.expectedRows()` is the one row a member
inserts; `ConsultantContract` overrides it with `super.expectedRows()` plus its agent preset (config.id and the
nested advisor are compared, not just flattened names); `UmbrellaContract` is its own row plus every member's.
fishball-board was deleted (the user, 2026-11-30).

**How it is observed** ([observe.mjs](<observe.mjs>)). The members and their library are this package's
dependencies, reached by name. Manifests are read as JSON; each `dsh.bundle.patch` is parsed by the current
DSH's own `loadOverlayPatches` (fishball-test-helpers `DshPatchHelper`); DSH's own `PluginManager.inspect` checks
each folder as the Plugins page's "add" does, offline; shipped files are `npm pack --dry-run --json` (scripts
ignored); the import specifiers of each member's SHIPPED JS come from Node's own acorn in one worker
([specifiers-worker.mjs](<specifiers-worker.mjs>)) — tests and bundled copies are not production code, so they
can neither break nor satisfy a boundary.

**Not here.** AM-EP-07 (the repository root's `workspaces`) is about the repository's root manifest, and the
umbrella's release tarball carrying its bundled members needs the release artifact (the workspace pack bundles
nothing): integration rows.

| id | rows |
|---|---|
| AM-EP-01 | each package: DSH's inspection accepts it on its own as bundle name@1.1.0-alpha.1 (exact version: AM-BVA-01) |
| AM-DT-01 | dsh.client (web), exports ./client and a shipped client.js exactly on the packages with browser code (umbrella, taskboard, consultant); none on heartbeat |
| AM-EP-02 | each patch inserts exactly its expected rows (ids, modules; the consultant preset's config.id and advisor) and has no entry for `goal-round-driver` or `ui-goal` (cutover.md) — the former AM-EP-03, AM-EP-09 and AM-COLLECTION rows |
| AM-DT-02 | the umbrella carries every row a member's own patch inserts, unchanged |
| AM-EP-04 | the umbrella depends on every member and fishball-shared, every member on fishball-shared: exactly 1.1.0-alpha.1, bundled once (the former AM-EP-05 and AM-COLLECTION version rows) |
| AM-EP-06 | the umbrella's packed files hold no member folder |
| AM-EP-08 | fishball-shared exports ./instance-follower and ./ui-seam |
| AM-SC-01…03 | a member's shipped code: no import leaves its root, none imports another member (nor does its manifest name one), each imports fishball-shared/instance-follower |
