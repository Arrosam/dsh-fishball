# @dsh-instance/integration-connector

The instance against the **real** `dsh-agent-connector` from the in-tree connector component.

## What it tests

- `tests/k3-locator.test.mjs`: the K3 contract the connector publishes for the instance
  (`packages/dsh-connector/host-services/child.d.ts`, types only, read as text): the
  `dshInstanceChild` members, `reconnect()`'s refusal codes, `agentEntry()`, `generation()`, the model-sync
  wording. Then the instance's real locator (`src/host/locator.js`, imported bound to each SDK)
  has every declared member. Cases `HOST-ST-01 K`, `AGENT-ENTRY K3`, `GENERATION K3`, `SYNC Q-G7`.
- `tests/succession.test.mjs` (`ISUCC-INT-01`): reinstall succession over the connector's real
  hosted service. A real host DSH (test-helpers `hostedSetup`: the connector, its library and
  this checkout's instance linked into a throwaway home) launches a real hosted child that pairs.
  A session is handed over to the child's agent. Then comes a reinstall (the instance's own
  `uninstall.js` with DSH down, then a start), and the case observes, through the connector's
  own routes (`/api/dsh-connector/settings/state`, `/api/dsh-connector/ui/state`), DSH's session
  API and `<home>/fishball/hosted.json`, that the session, the name and the entry move to the
  successor. A second case restarts with a pending succession whose successor has already paired.
- `tests/main-look.test.mjs` (`MAIN-LOOK-INT-01`): the look the owner chose for Fishball's main session, in a
  connected DSH, with no doubles. A real DSH with the connector and a real standalone Fishball (core with its
  amenities) paired to it by a token (`tests/support/look-pair.mjs`). It checks the listed `embed-ui.identity.set`
  schema, then reads the connector's UI snapshot (route and stream) over: pairing, a saved preset, a custom colour,
  main's own drawing (`set_project_icon`) drawn, redrawn, cleared and drawn again, a restart of each DSH
  (a restarted Fishball never shows the fish before its drawing), and unpairing. No browser: what the shell draws is
  the connector package's own tests.

## What it needs

- In-tree connector and Fishball sources, read only (`DSH_CONNECTOR_REPO` and `FISHBALL_REPO`
  can override them). A missing source registers the cases as skipped, with the reason.
- The installed DSH SDKs (0.3.0-rc.2; `FBTEST_DSH_VERSIONS` moves their folder).
- No network.

## Run

**Release only** — never run it during development; see [Testing](../../../TESTING.md). From the
monorepo root:

```bash
npm run test:release -- --component=dsh-fishball-instance --only=@dsh-instance/integration-connector
```

It also runs with the instance's other packages in `npm run test:release -- --component=dsh-fishball-instance`.

There is one host per SDK for the succession file, and its two cases run in order. The main-look file has one
pair of DSHs per SDK; its cases run in order, and those after one that did not finish are skipped. Its waits have
no deadline, like the others: add `-- --test-timeout=90000` to a run by hand to bound a case.
