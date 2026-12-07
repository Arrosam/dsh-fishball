# dsh-connector-test-helpers

Shared test tools for this repository. **Test-only and private**: never packed, never a
dependency of a product package. Every package's tests and every integration package import
their shared tooling from here, and from nowhere else — a package's tests never import another
package's tests or sources.

## What it provides

`./page/chrome` launches through its `./chromium`; `./wait`, `./page/browser-sandbox`, `./page/client-graph`, `./page/react-shim` and `./page/primitives` re-export
[dsh-test-support](<../../../test-support/README.md>), the neutral package both sides share; `./sdk` binds
through its `SdkBinder`. They keep their names here so no suite changes.

| Export | What it is |
| --- | --- |
| `./runner/*` | Not a runner: tests run through the [root testing entry](../../../TESTING.md) (`npm test -w <name>` reaches `scripts/test.mjs`), which links every workspace before any test runs. `run` keeps `suiteFiles(dir)` (a package's `tests/**/*.test.mjs`, a nested workspace's suites excluded), `links` keeps `workspaceDirs()`, and `names-reporter` is the reporter the root runner adds for `DSH_TEST_NAMES`. |
| `./sdk` | DSH version selection and binding: `versions()` (the current DSH, or the release matrix when `DSH_TEST_MATRIX` is set), `importBound(version, file)` / `boundUrl` (a repository module whose `@deepseek-ai/*` imports resolve to that DSH), `importSdk`, `requireSdk`, `runtimeOf`, `sdkFile`. |
| `./cases` | `caseName`, `caseTest`, `withdrawnCase`, `forEachVersion(register)`: one naming scheme, `<id> <row> [SDK <version>] <title>`. |
| `./wait` | `sleep`, `until`, `settle` (harness waits, never oracles). |
| `./repo` | `REPO`, `packageDir(...)`. |
| `./page/*` | A scripted DSH page for client code: `browser-sandbox` (node:vm page), `client-graph` (DSH's client module table), `react-shim` (hooks + host tree queries), `primitives`, `services` (slots, locale, layout), `boot` (boot-page vocabulary), `chrome` (a real headless Chromium for layout rows). |
| `./static/*` | Static package analysis: `packages` (`observe()`: real `npm pack` listings and import specifiers on a throwaway copy), `tokens` (names and strings per file), `icon-set` (the icon rules and SVG reader), `mcp-pins` (the release's MCP SDK pins). |
| `./dsh/*` | `fake-llm` (the scripted model row the connector world's DSH loads: dsh-test-support's `./fake-llm` bound to that DSH's `LlmAdapter`), `fake-llm-constants`, `settings-schema` (a row's served settings), `inspect` (DSH's Plugins-page package inspection). |
| `./connector-world/*` | The real DSH the connector suites boot: `world` (one DSH per scenario and version, with the connector row wired and nothing faked inside it), `worker` (the process that runs it), `interactions` and `steps` (black-box steps over owner HTTP and a stock MCP client), their `*-constants` and `*-extension` modules, `rows`, `ready-probe`, and `fixture-bundle/` (fixture tools installed before the connector). |
| `./homes`, `./withdrawn`, `./legacy`, `./config`, `./constants` | Throwaway homes (`TEST_HOMES`), withdrawn rows kept as skipped cases with their reason, names the moved suites still import, run configuration, fixed vocabulary. |

## Which DSH a run covers

- Day to day: the **current DSH** only — `DSH_TEST_CURRENT`, else the version the DSH shell's
  default launch preset uses (`~/Library/Application Support/DSH/settings.json`).
- Release: `scripts/test-release.mjs` sets `DSH_TEST_MATRIX` to the release matrix
  (`RELEASE_MATRIX` in `src/constants.mjs`); `forEachVersion` then registers every suite once
  per version. A matrix version that is not installed fails the run.
- `DSH_TEST_VERSIONS_DIR` moves the folder DSH versions are read from.

## Structure

```
src/
  constants.mjs  config.mjs  repo.mjs  sdk.mjs  cases.mjs  wait.mjs  homes.mjs  withdrawn.mjs  legacy.mjs
  runner/           run.mjs  links.mjs  names-reporter.mjs
  page/             browser-sandbox.mjs  client-graph.mjs  react-shim.mjs  primitives.mjs  services.mjs  boot.mjs  chrome.mjs
  static/           packages.mjs  tokens.mjs  icon-set.mjs  mcp-pins.mjs  acorn.mjs  specifiers-worker.mjs  tokens-worker.mjs  constants.mjs
  dsh/              fake-llm.mjs  fake-llm-constants.mjs  settings-schema.mjs  inspect.mjs
  connector-world/  world.mjs  worker.mjs  constants.mjs  rows.mjs  ready-probe.mjs  session-list-activity.mjs
                    interactions.mjs  interactions-constants.mjs  interactions-extension.mjs
                    steps.mjs  steps-constants.mjs  multi.mjs  multi-constants.mjs  multi-extension.mjs
                    fixture-bundle/  (index.js  package.json  cordis.patch.yml)
tests/              helpers.test.mjs  independence.test.mjs
```

- **connector-world/** boots a real installed DSH web runtime in a throwaway home, as an ordinary
  profile with this checkout's connector installed as a bundle and a scripted fake model; no
  hosted child is ever launched. The connector suites (`interactions`, `mcp-http`, `oauth-web`,
  `settings-page`, `wire`), the UI component's `layout` suite and `integration/connector-watchdog`
  use it.
- The older host worker (`legacy-host/`) is deleted (the user's decision 2026-12-08): it linked
  `dsh-instance`, which lives in the dsh-fishball-instance repository. The UI component's `shell` and
  `contract/embed` rows that needed it are withdrawn (`WITHDRAWN_BY.legacyHost` in `./withdrawn`).

## Testing

```bash
npm test --workspace dsh-connector-test-helpers
```

`helpers.test.mjs` covers suite discovery (including the nested-package regression), case naming,
the day-to-day versus release version selection, and module binding. `independence.test.mjs`
checks the independence rule on every package: its tests reach other packages only by package name
or through this package, never by a relative path into another package's tests or sources.
