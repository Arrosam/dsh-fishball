# fishball-test-helpers

Shared test tools for the Fishball packages. Private, never published or shipped; no package under
test imports it, and it imports no package under test. Each package's tests reach it by name
(`fishball-test-helpers/<module>`). See [docs/testing/README.md](<../../docs/testing/README.md>) for the
rules it serves.

## Modules

Modules marked † live in [dsh-test-support](<../../../test-support/README.md>) (shared with the connector and
instance helpers) and are re-exported here; `./dsh-primitives` and `./dsh-patch` bind them to the current DSH, `./fake-llm` binds the scripted model to `./runtime`'s DSH,
`./bind` uses its `SdkBinder`, `./dsh-host` its `cleanups` and `tempRoot`.

| module | what it gives |
|---|---|
| `./dsh` | the current DSH (`DSH_VERSION`, `DSH_RUNTIME`), the release matrix, `importDsh(name)` |
| `./sdk-location` | the same discovery without requiring DSH (never throws): `optionalRuntime()`, `optionalDshUrl(name)`, `entryOf`, `launcherVersion`, `isInstalled`, `runtimeOf`, `VERSIONS_DIR`, `DSH_ENV` |
| `./bind` | `importBound(file)`: a repository module with its `@deepseek-ai/*` imports bound to the current DSH |
| `./cases` | `caseName` / `caseTest`: `<ID> <row> [DSH <v>] <title>` |
| `./wait` † | `until`, `settle`, `settleFor`, `sleep`, `spin`, `deferred` |
| `./packages` | the package catalogue (`packages`, `packageByName`, `exportPath`, `REPO`, `WORKSPACE_ROOT`) |
| `./runtime` | `RUNTIME` (FBTEST_DSH_RUNTIME, else the current DSH's), `importRuntime(name)`, `runtimeFile(name, file)` |
| `./fake-llm` † | the scripted model row DSH loads (`FAKE_LLM_MODULE`): dsh-test-support's `./fake-llm` bound to `./runtime`'s `LlmAdapter` (`FakeAdapter`, `apply`); its `model`, `chunksFor`, `FAKE`, `FAKE_MODELS`, `FAKE_WINDOW`, `REQUEST_PLACEHOLDER`, `FAKE_LLM`, `FAKE_LLM_ENV` re-exported |
| `./dsh-world` | a booted standalone DSH in a child process: `bootWorld(home, {packages, env, extension, overlay})`, `scenario(label, steps, options)`, `newHome(label)`, `removeHome`; base ops in `dsh-world-child.mjs`; a call settles when the child disconnects |
| `./world-home` | `WorldHomeHelper(root)`: `allocate(label)` (one path component), `contains(home)`, `remove(home)` (own allocations only), `root()`; `TEST_HOMES`, `HOMES` |
| `./fake-connector` | fake connector peers over loopback: `FakeConnector` (base), `startFakeConnector`, `startFakeDsh`, `startConnectFake` + `approvalBrowser`, `startFakeTarget`, `FakePairs`, `RetirablePairs`, `newToken`, `clientOf`; `RPC`, `WEB`, `OAUTH`, `MAILBOX`, `FAKE_DSH`, `REDIRECT`, `HARNESS` |
| `./dsh-host` † | an in-process cordis host with DSH's `dsh-credentials-local` and `dsh-authorization` (+ caller-chosen plugins): `openHost(root, {plugins})`, `tempRoot`, `cleanups`, `canonicalTmp`, `logText` |
| `./temp-dirs` † | `TempDirsHelper`: `make(prefix)`, `remove(dir)`, `removeAll()`, `within(prefix, fn)` (own folders under the canonical temp dir only); `canonicalTmp` |
| `./connector-contract/mcp-schema`, `./connector-contract/tools` | the dsh-connector's published K1 / K2 modules, vendored ([README](<connector-contract/README.md>)) |
| `./fake-dom` † | a DOM for node:vm pages: `createDom()` (elements, simple selectors, capture/bubble events, attribute MutationObservers, `hostRef` for the React shim), `createEvent`, `matchesSelector` |
| `./browser-sandbox` † | `createBrowserSandbox({lang, baseURI, hash, fetch, console, EventSource, media, dom})`: a node:vm page for classic client scripts (`registrations`, `run`, `runFile`, `dispatchWindow`, `setMedia`, `styleTexts`, `clearTimers`) |
| `./tree-queries` † | over a rendered host tree: `textOf`, `walk`, `findAll`, `byAttr`, `subtree`, `contains`, `buttons`, `press`, `edit` |
| `./react-shim` † | `createReactShim(observe, {renderGuard})` (hooks, effects with cleanup, re-render, unmount), `jsxRuntime`, `reactDomModules`, `primitivesModule`, `fakePrimitives`, `markedPrimitives`; the `./tree-queries` (re-exported); `deferred` (./wait), `idempotent`, `effectDisposer` (./dispose), `snapshotStore` |
| `./dsh-primitives` † | `primitivesFor(React, {version, modal, extra})`: the primitives module with DSH's own `SettingsFormModel`/`settingsTextField` (`realFormLogic(version)`) and faithful stand-ins; `STAND_IN`, `DESIGN`, `frontendAssets` |
| `./addon-card` | an add-on package's settings card in the scripted page: `addonWorld({client, rows, namespaces, catalog})` (DSH's plugin manager and model catalog), `loadAddonPage(t, world)` → `placements`, `chunks`, `openAddon(id, slot)` (slot props {registry, hosted, requestRestart}: `world.reports`, `world.restarts`), `openConfigure(key)`, `writes`, `dirty`, `switched`, card queries (shown text, fields by label, head switch, segmented, checkbox, Save/Discard, phrases, ✓ Saved); `registerAddonCases({id, card, open, stored, rowSwitch})`, the cases every add-on card shares (slots, Configure page; with `rowSwitch` row off and the head switch); `ADDON_PAGE` |
| `./remote-method` | `remoteMethod(name, count, answer)`: a faked `remote.pluginManager` method that refuses any other argument count, as DSH's client API does |
| `./scripted-page` | the scripted DSH page: `createWorld({clients: [{id, file}], …})`, `loadPage(t, world)` → page handle, `cordisRemote`, `loadChunkAlone(file)`, `applyOps`, `settle`; `DSH_PAGE`, `SCRIPTED`; `configs: {ns: Config}` makes that namespace's writes follow DSH's own rule (`./settings` `settingsWrite`: one non-volatile path refuses the whole save), a namespace without one takes any path; its `slots` and `locale` are dsh-test-support's `PageServices` bound to the world |
| `./event-source` | `eventSourceClass()` → `{EventSource, opened, live, at}`: a health-aware EventSource stand-in; `SOURCE_STATE` |
| `./browser` (launcher, DevTools, tabs †) | headless Chromium over CDP, loopback only: `chromeBinary`, `launchChromium`, `startEnvironment({origins})`, `attachTab` (blank, configure, then `navigate`), `openTab`, `Devtools`, `keyFor`, `KEYS`; `measure`, `measureIn(devtools, …)`, `sharedBrowser`, `stopBrowser`, `PROBE`; DSH's styles `frontendStyles`, `themeSheets`, `dshSheetCount`, `documentOf`, `htmlOf`; `BROWSER`, `DSH_STYLES` |
| `./dsh-patch` † | `DshPatchHelper({label, shipped})`: `load(file)`, `compose(...layers)`, `walk(rows, predicate)`, `findRows`, `insertedRows`, `rowFile`, `resolve(value, profileContext)`, override `contextFor` (e.g. hmr) via super; `DSH_PATCH` |
| `./instance-launch` | what makes a Fishball hosted: `launchFileOf(home)`, the input table `LAUNCHES`, `launchContext(launch, startedBundles)`, `overLaunches(read, {hosted, standalone})` |
| `./settings` | what DSH's own settings service serves for one plugin row: `servedNamespace({id, Config, raw, inherited})` (the current DSH's `SettingsForms` over a scripted configEditor); `settingsWrite({id, Config, raw, ops})` its answer to one save: `{ok, config, error?}`; `fieldsOf(Config)`, `assertField` (a schemastery Config's top-level fields: type, volatile, default, bounds, description) |
| `./manager-question-cards` | the manager question cards' shared data, deeply frozen: `FORM`, `batch`, `freeBatch`, `batchAnswers`, `freeAnswers` |
| `./sse-wire` | `JsonSseProbe.open(url, {headers})` / `.world(h, route)`: `status`, `type`, `messages`, `error`, `wait(test, ms)`, `close()`; `sseEvents(buffer)` |
| `./frozen` † | `FrozenObjectHelper` / `FrozenDataHelper` (functions rejected too): `unfrozen(value, name)`, `assertDeepFrozen`; `frozenObjects`, `frozenData`; `deepFreeze(value)` |
| `./loopback` (internal) | `LoopbackListener(handler, host)`: re-listenable loopback HTTP listener |
| `./wcag` | WCAG 2.x arithmetic: `parseColour`, `over`, `backdrop`, `luminance`, `contrast`, `meets`, `shown`; `WCAG` |

## Testing

```bash
node scripts/test.mjs fishball-test-helpers
```
