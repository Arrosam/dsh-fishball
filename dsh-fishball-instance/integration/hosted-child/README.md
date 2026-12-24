# @dsh-instance/integration-hosted-child

Integration tests of `dsh-instance` with a **real host DSH and a real hosted child**: the instance
linked into a throwaway DSH home's profile, beside the real connector, placing the real Fishball bundles
into a child it launches. **Release only** — never run it during development; see
[Testing](../../../TESTING.md).

## What it tests

| File | Behaviour |
| --- | --- |
| `tests/placement.test.mjs` | Placement (README "Placement"): the set (fishball-core alone since 2026-12-05), its record, on/off rules PLAT-DT-01 1–9, the incompatible-member block, the amenity members placed as dependencies of core rather than as standalone bundles (fishball-board was removed on 2026-11-30), the launch overlay's shape and removal, what the child page serves (HOST-UC-08 A3: the Recommended tab, and nothing that hides DSH's installs), HOST-ST-01 rows 1–3, HOST-UC-01 E2. |
| `tests/child-plugins.test.mjs` | The Fishball tab's routes (README "Plugins for Fishball", "Settings page" Restart): CP-R1…R10 — fences, list, install, use, protected bundles, uninstall, remove-failed, restart (ready, queued, failed), busy and cancel on a registry that never answers, switched off, not-ready. |
| `tests/folder-plugin.test.mjs` | A plugin installed from the owner's folder (plain and scoped name): used, edited, folder moved and back, uninstalled, reinstalled, then replaced by the published package of the same name from a loopback registry; the folder stays unchanged. |
| `tests/child-installs.test.mjs` | Installs on Fishball's own Plugins page (dsh-fishball DESIGN §28): a tarball, a registry package (update included) and a local folder installed and uninstalled through the child's own plugin manager, sharing one pnpm store with the main DSH's installs before and after; the registry is named only in the owner's `.npmrc`; no restart of the child, and kept across one; an ordinary plugin switched off and on. Fishball's own bundles are protected there: listed as management-required, fishball-core not updated, uninstalled or switched off (nothing changes, also after a restart), but switched on again when it is off; the main DSH's own plugin manager does not protect them. |
| `tests/child-install-race.test.mjs` | Both sides at once (dsh-fishball DESIGN §28): the main DSH updates one registry plugin while the child's own plugin manager installs another, with either side's pnpm first and with the update succeeding or its tarball refused. The child's plugin stays installed, the updated one is at its new version or back at its old one, and both run after a child restart. |
| `tests/private-sdk-copy.test.mjs` | A compatible private SDK copy remains in place across child restarts (R4-EP-01, R4-ST-01). |
| `tests/hosted-token.test.mjs` | The hosted token and lifecycle (README "The hosted token", "Ready", "Model sync", "Uninstall"): the first start's one entry and the child's pairing, restart and Reconnect, where the value may appear, model sync and its one automatic run, ready/stop/fatal start, reinstall succession, the uninstall command, the child stopping with its host. |

Every case is registered once per supported SDK (`eachSdk`). One host per SDK per file; the cases
of a file run in order and later ones build on the earlier ones' state (restarts of the same home).

## What it needs

- The installed DSH SDK `0.2.2-rc.3` (`FBTEST_DSH_VERSIONS` moves their folder).
- In-tree sources, **read only**: the connector and its shared library are linked into the host
  profile; Fishball core and its shipped dependencies (the amenities among them) are copied into the child under
  the throwaway home. `DSH_CONNECTOR_REPO` and `FISHBALL_REPO` can override these sources. If either
  source is absent, cases are registered as skipped with the reason.
- `npm` on the PATH, for `npm pack --offline` of the fixtures in `fixtures/` and the folder plugins (written
  into the throwaway home or a temp folder), and `pnpm`. Nothing is downloaded: the registries the tests use are
  loopback ones: one that never answers, one that serves the tests' own packages, and
  `support/held-registry.mjs`, the same with a tarball held or refused on demand so that two pnpm runs overlap.

`support/child-page.mjs` calls the child's own plugin manager as its Plugins page does (DSH's remote envelope over
HTTP with the admitted cookie).

The incompatible-member cases boot once with `FISHBALL_REPO` pointing at a scratch copy of the
Fishball core (its `engines.dsh` made impossible) under the OS temp folder, removed afterwards.

## How to run

Release only. From the monorepo root:

```sh
npm run test:release -- --component=dsh-fishball-instance --only=@dsh-instance/integration-hosted-child
```

Each run gets its own HOME, TMPDIR and test-homes folder. Each case has 180 s, with a separate
20 s cleanup budget for its SDK world. The held install spans two cases and has its own bound;
the fixture closes its socket and cancels outstanding HTTP on cleanup. Deadline failures name the
SDK, case and active stage without logging admissions or credentials. If a timed-out case needs
its shared world torn down, the remaining cases in that world report the missing prerequisite.
A full run takes minutes.

These deadlines are the one exception to the "no time limits" rule in
[writing-tests.md](<../../docs/testing/writing-tests.md>). A hosted child can hang on the DSH SDK's
credential writer lock (see below, now fixed), and each restart could spend 30 s on it; without a bound one stuck
case stalled the whole release run (`support/deadline.mjs`, 9ab17207).

## Fixtures

`fixtures/fbtest-only-b`, `fbtest-only-c` (installed into the child as packed tarballs) and
`fbtest-only` (linked into the main profile only, not selected: a name no installation ships) are
minimal bundles that register nothing.

## Known gaps (registered `todo`)

- `CP-R8 stopped`, `CP-R3 cancel, connection open`, `IREADY-SYSTEM operations`,
  `IREADY-SYSTEM publish-dispose`, `HOST-DT-01 row 7`: not observable from outside (each case says why).
- Hosted-entry restart and Reconnect regressions are tracked as BUG-2, BUG-3 and BUG-4
  ([docs/testing/bugs.md](<../../docs/testing/bugs.md>)); their dedicated cases are active.

## Ownerless credential lock (found and fixed 2026-12-01)

`CP-R8 failed` and `CP-R8 queued` used to end `failed` / `NATIVE_CHILD_EXITED`, with a zero-byte
`.credentials.yaml.lock` in the child's home and a writer-lock timeout in `child-stderr.log`.
Traces of the child (2026-12-01, `0.2.2-rc.3`) showed the cause was in the instance: every child stop
closed the lifetime pipe first, which starts DSH's graceful `appExit` in the child, and then sent
SIGTERM. DSH's launcher treats a SIGTERM during a pending shutdown as an interrupt and calls
`process.exit` at once. When that landed between the credential writer's exclusive create of the
lock and its PID record, which happens right after a child became ready, the lock was left empty.
DSH reclaims only a lock whose recorded PID is gone, so every later start waited 30 s and exited.
`0.2.1-rc.5` to `0.2.2-rc.5` behave the same; the defect was timing-dependent, not SDK-specific.

`stopOwned` (`src/native-runtime/index.js`) no longer sends SIGTERM once the pipe is closed; the
force signal remains the escalation. A child whose graceful exit overruns it can still leave an empty
lock, and DSH still cannot reclaim one. That needs an SDK change, which the fixture leaves to DSH.
The fixture still reports a settled `failed` recovery instead of polling forever, and never deletes
the lock.