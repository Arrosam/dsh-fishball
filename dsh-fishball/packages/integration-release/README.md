# fishball-integration-release

Integration tests (private, never shipped) for **every Fishball package together**: the package
boundaries between them and the release folder `node scripts/pack-v3.mjs` writes. Ported from the old
`test/v3/contract/package-boundaries` and `test/v3/release/pack`. Their entry files and `release/pack/cases.mjs`
were deleted in 6b7c53bf, so none of these rows ran in the 0377153f baseline. This package re-registers them
for this repository (the DSH-side packages left in 6b7c53bf).

Integrates (manifest `dependencies`, each found by name through `fishball-test-helpers/packages`):
fishball-shared, fishball-core, fishball-ui, fishball-heartbeat, fishball-taskboard, fishball-consultant,
fishball-mail-triage. fishball-board was deleted (the user, 2026-11-30); the fishball-amenities umbrella was
deleted on 2026-12-05 (fishball-core depends on and bundles the amenities).

## Run

**Release only** — never during development; see [TESTING.md](<../../../TESTING.md>). Run it with the
release tests, from the repository root:

```bash
npm run test:release -- --component=dsh-fishball --only=fishball-integration-release   # boundaries always; release rows skip without a release
node dsh-fishball/scripts/pack-v3.mjs --out <dir>/1.0.0-alpha.1                        # a throwaway release (needs the registry once)
FBTEST_RELEASE_DIR=<dir>/1.0.0-alpha.1 npm run test:release -- --component=dsh-fishball --only=fishball-integration-release
FBTEST_RELEASE_REQUIRED=1 npm run test:release -- --component=dsh-fishball --only=fishball-integration-release   # the old release-check gate: missing release fails
```

The rows that read a release folder (`.runtime/release/1.0.0-alpha.1`, or `FBTEST_RELEASE_DIR`) **skip with
the reason** "release folder missing: run `node scripts/pack-v3.mjs` first" when it is absent.

The history-trim end to end (`history.test.mjs`) boots real DSH worlds (several minutes light; the heavy run
writes the 28 MB fixture and takes much longer). Run it alone, with an isolated HOME and TMPDIR:

```bash
H=$(mktemp -d /tmp/ht-e2e-XXXX); mkdir -p $H/home
HOME=$H/home TMPDIR=$H node scripts/test.mjs fishball-integration-release --file=history                    # light: unit fixture, N = 1
HOME=$H/home TMPDIR=$H FBTEST_HEAVY=1 FBTEST_E2E_REPORT=$PWD/dsh-fishball/packages/integration-release/tests/history/E2E-RESULTS.md \
  node scripts/test.mjs fishball-integration-release --file=history                                      # heavy: manager-28mb, N = 3, the report
```

## Cases

One row covers a whole table: every partition (package, tarball, sample, state) is still checked, and a
failing row names each failing partition (`support/report.mjs` `everyPartition`).

| entry | area ([module](<tests>)) | ids | what |
|---|---|---|---|
| `history.test.mjs` | [history e2e](<tests/history/e2e.mjs>) (world: [world.mjs](<tests/history/world.mjs>), child [world-ext.mjs](<tests/history/world-ext.mjs>); numbers [report.mjs](<tests/history/report.mjs>), heavy run [E2E-RESULTS.md](<tests/history/E2E-RESULTS.md>)) | HT-E2E-ST-01, EP-01…04, DT-01, UC-01, UC-02 | history trim T9 (docs/design/history-trim ARCHITECTURE.md §5.4, §8.1 step 5) on one throwaway home: the T1 fixture (light: unit without its open card; FBTEST_HEAVY=1: manager-28mb) installed as the manager's log with chat.json; N cold starts with trim opted out, one rotation, N cold starts after, then a cold search process. ST-01 the restart scan starts it, the success path to done (§2.10 v3), the pointer and manifest; EP-01 DSH's stored-V4 check on the successor and each archive; EP-02 everything kept (§2.10: the old id stored, listed, a workspace member and not archived, its log byte-identical to the journal's frozen bytes/sha256, no backup copy, archives and successor present, no session deleted); EP-03 no archive or replaced-log bytes read by a cold open; DT-01 caller cwd × session_search / session_event_read; EP-04 disk parts (no backup, replaced log kept, growth = successor + archives); UC-01 the numbers (median, range); UC-02 (heavy only) every after run faster than every before run |
| `observation.test.mjs` | the oracles themselves (no release needed) | REL-ORACLE, PLAT-EP-07 6 rule, SHELVE-EP-01 rule, REL-TESTS rule/controlled, REL-DT-01 range | runTool (exit vs no own exit), the tar reader (every entry kind; damaged metadata throws), the INSTALL.md add-command parser, parseFiles/observePackages (unparsable shipped JS rejects); junk, SHA256SUMS, publish-line, board-mention, tests-folder and library-users rules on their samples; engines.dsh BVA |
| `boundaries.test.mjs` | [library](<tests/boundaries/library.mjs>) | PLAT-EP-07 4, 5, 6, HOST-EP-03 | fishball-shared is no bundle (no dsh field; DSH's own inspection refuses it), every importer (or its carrier) depends on and bundles it, every module used by ≥ 2 packages, no live copy elsewhere; skills-store.js and core take nothing REMOVE-V2b moved |
| | [dependencies](<tests/boundaries/dependencies.mjs>) | PLAT-EP-07 1, 2, 3/7b, 7c, SHELVE-EP-01 | one row per package from `BOUNDARY_POLICY` (core ↔ ui; no amenity — heartbeat, taskboard, consultant — reaches core, ui or another amenity; only core names amenities; the library reaches nothing); published exports only; `dsh.client` exactly where a client entry ships; core and ui name the board nowhere |
| | [shipping](<tests/boundaries/shipping.mjs>) | REL-TESTS, REL-HELPERS | no package's `npm pack` listing holds a tests/ folder; fishball-test-helpers and dsh-test-support are private and reached by no shipped file or runtime field |
| `release.test.mjs` | [artifact](<tests/release/artifact.mjs>) | REL-CONSULTANT, REL-ORACLE tar, REL-EP-01…05, 06, 08, 09, 14, REL-DT-01…03 | layout, SHA256SUMS, PUBLISH.md, every tarball manifest, no links, no junk or tests/, dry-run listing equals the tarball, byte-identical library copies, core's closure and MCP client |
| | [check](<tests/release/check.mjs>) | REL-ST-01 | `--check`: absent folder fails; a copy: valid → each damage (byte flipped first/middle/last, tarball removed, stray tarball reported unexpected, each document removed) fails → undone passes |
| | [install](<tests/release/install.mjs>) | REL-SYS-02, 03, REL-DT-04 | each distinct ordered set (every tarball alone, every INSTALL.md set) installed once offline with the current DSH's CLI; core with an empty store |
| | [docs](<tests/release/docs.mjs>) | REL-EP-10, REL-ST-02 | INSTALL.md: per set the online add before its one `--offline` block, only released operands; each offline block run as written, twice, then a later `--offline` add from elsewhere, no network request (counting proxy) |

Techniques of observation: `npm pack --dry-run --ignore-scripts` offline (under the runner's isolated HOME and
cache), Node's built-in acorn in a worker (`--expose-internals`) for specifiers and tokens, a gzip + ustar/pax
reader for the tarballs, DSH's own `PluginManager.inspect` and CLI of the current DSH, `pack-v3.mjs --check`
in a child process. No product module is loaded and nothing in the checkout is written.

Retired from the old suites ([integration-2-mapping.tsv](<../../docs/testing/port/integration-2-mapping.tsv>) has the reasons): every row on
dsh-instance, dsh-connector, dsh-connector-ui, dsh-connector-adapter and dsh-connector-shared (6b7c53bf), the
hosted set and `bundled/` rows, and REL-SHELVE's release half (the board shipped from 2e1dbfd4 until it was
deleted, the user, 2026-11-30). The board's own install set and tarball went with it.