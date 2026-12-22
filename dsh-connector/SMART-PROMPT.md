# SMART-PROMPT workspace knowledge

> Current connector guidance is in the [connector README](README.md).

## Project vocabulary
- `dsh-fishball/` is the Fishball component in this monorepo. It talks to the connector only over the public MCP surface; sharing a checkout did not introduce runtime imports.
- Watchdog (`dsh-connector-watchdog`) was removed (owner decision, PS1-ADVISOR); supervision is done by Fishball's session hierarchy. Its [notes](docs/watchdog-project-notes.md) are kept as history.
- The adapter remains a connector package. The connector UI ships inside `dsh-agent-connector`; it is not a separate workspace.
- Shorthand: "connector amenities" = `dsh-connector-amenities` (likewise "connector adapter" / "connector ui" for the other packages).

## Conventions
- Per-package tests: each package keeps its suites in its own `tests/<suite>/` folder (one `<suite>.test.mjs` entry each) and runs them alone with `npm test --workspace <npm name>`, from the monorepo root, on the current DSH. The UI component `packages/dsh-connector/ui` runs with `dsh-agent-connector`.
- Shared test tooling lives only in `packages/dsh-connector-test-helpers` (runner, DSH version binding, case naming, scripted pages, the real-DSH worlds); a package's tests never import another package's tests or sources.
- Behaviour across packages goes in an integration package under `integration/` (`package-icons`); these run only before a release.
- `npm run test:release -- --component=dsh-connector` from the monorepo root (or `npm run test:release` from `dsh-connector/`) runs the connector family’s packages and integration packages in parallel on its release matrix; logs are under the repository root’s `.runtime/test-release/<run>/`. Release only, never during development (see [Testing](../TESTING.md)).
