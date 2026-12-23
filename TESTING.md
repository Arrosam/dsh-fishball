# Testing Fishball

Run commands from the monorepo root using Node 24 and the installed DSH SDKs. Use a separate worktree for test changes; never point tests at a live DSH home.

## Develop with one package

```sh
npm test -w fishball-core
node scripts/test.mjs dsh-agent-connector
npm test -- dsh-fishball-bundle
node scripts/test.mjs fishball-core --file=contracts -- --test-name-pattern=K3a
```

Name one package, by npm name or workspace directory. Bare root `npm test` does not run the repository. `--list` checks the package boundary and lists its files without starting Node test workers or loading DSH. Existing Fishball `--serial` and `--against=<ref>` controls remain available. The runner gives each package a throwaway home; set `FBTEST_DSH_VERSIONS=/tmp/dsh-030/versions` and `FBTEST_DSH_VERSION=0.3.0-rc.2` for Fishball, connector and instance alike. These take precedence over connector aliases DSH_TEST_VERSIONS_DIR and DSH_TEST_CURRENT; unset DSH_TEST_MATRIX for single-version runs. Keep TMPDIR outside the SDK installation (for example, `/tmp`): instance homes cannot overlap the immutable installation.

## Test areas: everyday work

A full fishball-taskboard run takes about 20 minutes, a fishball-core run longer. Their tests are split into areas; while working, run the ones your change touches, and run the full package once, before a merge.

```sh
npm run --silent test:changed -- --list                    # the areas your change touches, why, and the command
npm run test:changed                                       # run them
node scripts/test.mjs fishball-taskboard --area=review     # repeat --area for more areas
node scripts/test.mjs fishball-taskboard --fast            # only the listed one-second files
npm test -w fishball-taskboard                             # the whole package, before a merge
```

Repeated areas add up; `--file` and `--fast` narrow them. `--list`, `--serial`, `--against` and Node flags after `--` work as for a whole package. An unknown area or a selection without files fails. Packages without areas always run whole. `test:changed --fast` is a quick look only and prints what it leaves out.

[scripts/test-area-map.mjs](scripts/test-area-map.mjs) holds the map: which area owns each test file, and which areas each source, asset, fixture or helper selects. Adding a file that no row covers, or removing the last one a row names, makes `--area`, `--fast` and the runner's own tests fail with a message that says what to add or remove; `test:changed -- --list` prints it and exits 1 when the change touches that package. The first matching row wins, so put a narrower row above a broader one. The map says who a file is known to concern, not everyone it can break: that is why the full run before a merge stays.

## Test changed packages

```sh
npm run test:changed -- --list
npm run test:changed
npm run test:changed -- --base <ref>
```

The default base is the merge base of HEAD and local `staging`; an explicit base is compared directly with HEAD. Staged, unstaged and nonignored untracked changes are included. A file belongs to its deepest workspace. Renames report both old and new paths. Integration workspaces are never selected. Of a package with areas only the areas the changed files select run, and it is also selected when only a package it uses changed; documentation selects none of it. Other packages run whole. Selected packages start in parallel, one worker per package.

Shared changes are reported with affected packages, not silently fanned out. Root package sources/tests select only the bundle; shared runner scripts select its runner tests and list other affected workspaces. Root manifests/lock/config list affected packages for manual selection. Helper edits select the helper itself and every area of the consumers that have areas, and list the other declared consumers. Unmapped paths are reported. With `--list`, the Node entry prints selected npm names to stdout and impact diagnostics to stderr. Use `npm run --silent test:changed -- --list` to omit npm’s banner.

## Agent browser and UI testing

Use `browser-skill` in the user's Chrome and sign in yourself by opening the `admission-link` line printed by `fb-env url SLOT` (after its `# SECRET` warning) in a new tab, as described in the [local test environments skill](.agents/skills/local-test-envs/SKILL.md). Never paste the link's token anywhere; write `<admission-link>` instead. Only touch tabs you opened. Ask the user only if BrowserSkill is not connected at all. Do not run `fb-env open`, Playwright, Chrome MCP/CDP, or any other separate-profile launcher for agent browser testing. To test Fishball's first-run wizard, prepare the slot with `fb-env wipe SLOT --no-onboarding` (or `reinstall`), then restore it without the flag. Choose non-browser checks when verifying code without a connected lab browser; existing headless regression harnesses are not substitutes for BrowserSkill.

For human-only sign-in outside BrowserSkill, the installed controller still accepts `fb-env open SLOT --manual`. That starts an isolated Chrome with extensions disabled and `--use-mock-keychain`; it does not connect a profile to BrowserSkill.

## Before a release only

```sh
npm run test:release -- --list
npm run test:release
```

The release command starts one worker per package, including integrations. It retains each component’s SDK coverage and writes logs, connector case records and the summary to `.runtime/test-release/`. Never run the release tests during regular development.

See [the package inventory comparison](TESTING-INVENTORY.md) for the test-split verification and unchanged known failures.

## Independence

Tests may import their own files or package, Node built-ins, and declared dependencies by package name through their public exports. Declare shared test helpers as dev dependencies in each consumer; [dsh-test-support](<test-support/README.md>) is the neutral one both the Fishball and the connector/instance sides may use. Do not import other workspaces’ source or tests by path, or inherit a nested package’s dependency declarations from its parent. Cross-package scenarios belong in release-only integration workspaces. The runner checks static imports, re-exports, literal `import()` and `require()` calls, common path-literal references, and the existing amenity boundaries before executing the package.

## Client chunk stamps

DSH serves a package's `client.<name>.js` chunks at `?rev=` taken from the file stat of its `client.js` alone, with immutable caching, so a chunk edited on its own would reach browsers only after a hard reload. A chunked package's `client.js` therefore ends with a stamp of its chunks' names and bytes. After editing a chunk, run `node scripts/client-stamps.mjs`; the runner refuses to test (or `--list`) one package whose stamp is stale; `test:changed -- --list` only selects and does not check.
