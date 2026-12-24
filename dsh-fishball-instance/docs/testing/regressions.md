# Regression cases

> **Note (2026-11-30).** `fishball-board` was removed from the repository on 2026-11-30 (the user); the entries below that name it are history. Commands like `node scripts/test-package.mjs …` run from `dsh-fishball-instance/` and delegate to the root runner.

A fix comes with cases that fail on the code before the fix and pass on the fix. This file records,
for each fix, which cases those are and how the before/after run was shown.

## fab3837: `!` entries of a manifest's `files` list are exclusions

**Fix.** `shippedFiles` (packages/dsh-instance/src/native-runtime/placement.js) read fishball-core's
`"!ui/tests/"` as a file name, found no such path, and refused the source with
`PLACEMENT_SOURCE_UNAVAILABLE`, so the Fishball child could not start from a dsh-fishball checkout.
Since fab3837 an entry starting with `!` excludes that path (file or folder, with or without a
trailing slash) and everything under it, in any position, as npm pack reads it; a missing excluded
path is not refused; a name prefix is kept.

**Cases.** `packages/dsh-instance/tests/placement/shipped-files.test.mjs`, 49 per SDK:

- SHIP-DT-01: decision table, entry kind (folder / file / wildcard) × exclusion (none / folder with
  slash / folder without slash / single file / nonexistent / name prefix) × order (exclusion before /
  after the positive entries);
- SHIP-EP-01: exclusion depth, a positive entry after the exclusion, only exclusions, several
  exclusions, file-name prefixes one character short and one character long;
- SHIP-EP-02: the refusals that must stay (a missing positive entry, a symlink in the shipped tree);
- SHIP-UC-01: a fishball-core-shaped listing (`cordis.patch.yml`, `src/`, `ui/`, `!ui/tests/`) in a fake
  checkout. The same check over the real fishball-core checkout is in integration/fishball-core.

**Shown.** `node packages/dsh-instance/tests/placement/before-fix.mjs` extracts packages/dsh-instance
at `fab3837^` with `git archive` into a temp folder and runs the same file against it
(`FBTEST_PLACEMENT_FROM`), then against this checkout. Run on 2026-11-22, both SDKs:

| Code | Cases | Pass | Fail |
| --- | --- | --- | --- |
| `fab3837^` (before the fix) | 98 | 10 | 88 |
| this checkout | 98 | 98 | 0 |

The 5 cases per SDK that pass on both are the three "no exclusion" rules and the two SHIP-EP-02
refusals, which the fix must not change.

## BUG-1: `pack.mjs --check` verifies tarball bytes

**Fix.** The checker previously validated tarball names, layout and archive links without
comparing the tarballs with their SHA-256 digests in the release manifest.

**Case.** [pack-checksum.test.mjs](<../../integration/release/tests/pack-checksum.test.mjs>) runs
`REL-ST-01 tamper` offline without building a release or selecting an SDK. A gzip timestamp-byte
change leaves the archive contents unchanged, so archive inspection alone cannot detect it.
First, middle and last byte flips also require a checksum diagnostic. Restoring the original bytes
makes `--check` succeed again.

**Shown.** Run `node scripts/test-package.mjs integration/release tests/pack-checksum.test.mjs`
with the file selector given as an absolute path (or relative to the package). With the test in
place, the original checker reported the timestamp-altered archive intact; Node reported 0 pass,
5 fail (four subtests plus their parent). After the fix: 5 pass, 0 fail.

## The Fishball set's member libraries are protected

**Fix.** The child profile holds the members the instance places with the Fishball set at every
start (fishball-board, fishball-consultant, fishball-heartbeat, fishball-shared,
fishball-taskboard). The Fishball tab listed them, and its Uninstall ran `pnpm remove` on them in
the child profile, which left the child unable to start. They are now in `CHILD_OWN_BUNDLES` (the
list's `protected` names): never listed, and uninstall, use and either switch answer
`{ok: false, code: 'protected'}` with no pnpm run, no package.json change and no restart.

**Cases.** [child-plugins-protected.test.mjs](<../../packages/dsh-instance/tests/host/child-plugins-protected.test.mjs>),
12 per SDK, on the SDK's real plugin manager with a recording pnpm stand-in:

- CP-EP-PROTECT: the protected set is the earlier set plus exactly the five members; every library
  a set bundle of this checkout (fishball-amenities, fishball-core) bundles at its own version is in it;
- CP-DT-PROTECT-LIST: one row per state the manager reports (declared on / off, enabled but missing,
  placed beside and enabled): neither the members nor the placed set are listed, while a third-party
  bundle and a near-miss name in the same state are;
- CP-DT-PROTECT: name class × operation (uninstall, use, switch on, switch off): members and the
  earlier protected names are refused `protected`; near misses get the ordinary unknown-name refusals;
  a third-party bundle is uninstalled as before (`pnpm remove` for it alone, instance on and off);
- CP-ST-PROTECT: a refused member operation neither sets nor clears the busy state; allowed
  operations before and after it still work.

[child-plugins.test.mjs](<../../packages/dsh-instance/tests/host/child-plugins.test.mjs>)
`CP-EP-TOGGLE refused names` covers the members through the shared `PROTECTED` list.

**Shown.** The two files were run with a module hook that served `src/native-runtime/constants.js` and
`src/host/child-plugins.js` from the commit before the fix, then against this checkout. Run on
2026-11-28, both SDKs:

| Code | Cases | Pass | Fail |
| --- | --- | --- | --- |
| before the fix | 30 | 12 | 18 |
| this checkout | 30 | 30 | 0 |

Before the fix, uninstalling fishball-board answered `{ok: true, applied: 'restarting'}` after
running `pnpm remove`. The cases that pass on both are the two CP-ST-TOGGLE cases, earlier
protected, near misses and the two third-party rows, which the fix must not change.

## fba008e6: an update from the main DSH dropped a plugin installed on Fishball's page

**Fix.** `child-plugin-updates.js` recorded the child profile, updated, compared and restored without holding
DSH's profile lock throughout, so a change made on Fishball's own Plugins page in between was taken for the
update's own mistake and written over. All of it now runs under the one lock DSH takes for the update.

| Cases | Before | After |
|---|---|---|
| `tests/child-plugin-updates/updates-race.test.mjs` | 33 of 46 fail | 46 pass |
| `integration/hosted-child/tests/child-install-race.test.mjs` (real host, child and pnpm) | 6 of 8 fail | 8 pass |

The 13 unit cases that pass on both are guards: the other side's change comes after the update's lock is free.
