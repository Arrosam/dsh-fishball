# Integration packages

An integration package tests behaviour that needs more than one package of this repository at
once. Each package under [`packages/`](<../packages>) tests only its own code; when a behaviour only
exists when two packages run together, or when a rule compares all packages with each other, its
suites live here instead.

An integration package is a private npm workspace with no product code: only a `package.json`
(its dependencies are the packages it brings together and
[`dsh-connector-test-helpers`](<../packages/dsh-connector-test-helpers/README.md>)) and a `tests/`
folder laid out like a package's.

**Release only** — never run them during development; see [Testing](../../TESTING.md). Day to day
you run the package you changed (`npm run test:changed` skips integration packages). Before a
release, from the monorepo root:

```bash
npm run test:release -- --component=dsh-connector
npm run test:release -- --component=dsh-connector --only=<npm name>   # one integration package
```

This runs every connector package and integration package on the release matrix.

| Folder | npm name | What it checks |
| --- | --- | --- |
| [`connector-watchdog/`](<connector-watchdog/README.md>) | `dsh-connector-integration-watchdog` | `dsh-connector-watchdog` beside `dsh-agent-connector` in one real DSH (WD-L00…L15). |
| [`package-icons/`](<package-icons/README.md>) | `dsh-connector-integration-package-icons` | The plugin icons of every package together (PI-*). |

See [the testing guide](<../docs/testing/README.md>).
