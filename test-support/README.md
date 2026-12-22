# dsh-test-support

Neutral test support for every package in this monorepo — the Fishball side (`dsh-fishball/`,
the Fishball amenities) and the connector / instance side (`dsh-connector/`, `dsh-fishball-instance/`,
the connector amenities). **Private, test-only, never packed or published**; no product file imports it.

## Why a separate package

The independence rule forbids the connector side from importing a Fishball package, so the
connector and instance test helpers kept their own copies of tools fishball-test-helpers already had
(the client module loader, the React shim, its tree queries, the DSH primitives stand-ins, the
SDK binding hook, temp folders, waits). This package is the one home both sides may use.

## Rules

- **Neutral.** No dependency of any kind on a `fishball-*` or `dsh-connector-*` package (or any
  other workspace), and no knowledge of either side: the runner checks every import of this package
  against its manifest, which declares none.
- **No DSH discovery.** Which DSH a run uses is each side's policy (fishball-test-helpers `./dsh`,
  dsh-connector-test-helpers `./config`, @dsh-instance/test-helpers `./constants`). Anything that
  needs an installed DSH takes it from the caller: a versions folder (`SdkBinder`), a frontend
  assets folder (`primitivesFor`), or an overridden lookup (`DshPatchHelper`).
- **Only what both sides use.** A module moves here when the same code exists (or is needed) on both
  sides. Side-specific worlds, fakes, runners, case naming and DSH selection stay in their side's
  helpers, which re-export these modules under their old names so no consumer changes.
- Consumers declare it as a dev dependency, like every shared test helper (TESTING.md).

## Modules

| module | what it gives | was |
|---|---|---|
| `./client-graph` | DSH's browser module table: `moduleTable({page, platform, graph, loadChunk})` (`materialize`, `has`, `required`; a chunk's owner is its registration's own id, so scoped ids work), `applyPlugins(root, graph, table, errors)`, `loadClients(page, clients, {platform, chunkFiles})` | three copies |
| `./browser-sandbox`, `./fake-dom` | a node:vm page for classic client scripts over a small DOM: `createBrowserSandbox({lang, baseURI, hash, fetch, console, EventSource, media, dom})`; `createDom`, `createEvent`, `matchesSelector` | three copies (connector and instance had a stub-DOM subset) |
| `./react-shim` | `createReactShim(observe, {renderGuard})`, `jsxRuntime`, `reactDomModules`, `primitivesModule`, `fakePrimitives` (Button a `<button type="button">`), `markedPrimitives` (Button a `<button data-primitive>`), `snapshotStore`, `SHIM`; the tree queries re-exported | three copies |
| `./tree-queries` | `textOf`, `walk`, `findAll`, `byAttr`, `subtree`, `contains`, `buttons`, `press`, `edit` | three copies |
| `./page-services` | `PageServices(shim, state)` (override `registerLocale`, `localeInfo`, `setLang` with super; `lookup`, `translate`, `changeLang`) and `pageServices(shim, lang)`: a scripted page's `slots` and `locale` services and `setLang` (the connector adds `layout`) | connector and instance copies, Fishball's scripted page |
| `./primitives` | DSH's primitives module for a scripted page: `realFormLogic(assets)` (DSH's own `SettingsFormModel`/`settingsTextField` cut from the frontend bundle in `assets`), `primitivesFor(React, {assets, modal, extra})`, `STAND_IN`, `DESIGN` | two copies |
| `./sdk-binder` | `SdkBinder({tag, versionsDir, roots})`: `url(file, version)`, `import(file, version)`, `versionOf(url)`, `addRoot(dir)`; a module graph whose DSH imports (`fromSdk`, override with super to add more) resolve from one installed version | three copies |
| `./dsh-patch` | `DshPatchHelper({label, shipped})`: `load`, `compose` (hooks `bundlePatchFiles(name)`, `skippedPatch(message)`), `walk`, `findRows`, `insertedRows`, `rowFile`, `resolve`, `contextFor`, `profileContextOf`; a side binds it to its DSH by overriding `dshModule(name)` and `dshPackageDir(name)` | Fishball only; the connector side re-implemented `insertedRows` because it could not import it |
| `./dispose` | `idempotent(fn)`, `effectDisposer(effect)` (a Cordis effect's result as one idempotent disposer) | Fishball; re-implemented (not idempotent) in the connector and instance page services |
| `./leaks` | `filesUnder(dir)`, `leakHits(planted, {places, dirs, allowed})`, `modeOf(file)`, `LEAKS` | instance scratch and the connector adapter's tests |
| `./chromium` | headless Chromium over DevTools on loopback: `chromeBinary(env)`, `launchChromium({env, tempPrefix, startMs, stopMs, pollMs})` → `{devtools, stop}` or null, `Devtools`, `attachTab` / `openTab` (evaluate, call, resize, scheme, beforeLoad, block, hold, move, click, press, type, screenshot, close), `keyFor`, `KEYS`, `CHROMIUM` | three launchers (fishball `browser`, connector `page/chrome`, the connector UI layout suite) |
| `./dsh-host` | `openHost(root, {importPart, plugins, parts})`: an in-process cordis host with DSH's real local credential store and authorization (+ plugins in order), a logger exporter, `close` once; `logText`, `DSH_HOST` | Fishball `dsh-host` and the connector adapter's tests |
| `./pending-requests` | `PendingRequests`: request/reply by id, settled once (reply, timeout, failed send, peer gone) | Fishball (the DevTools client needs it) |
| `./frozen` | `FrozenObjectHelper` / `FrozenDataHelper`, `frozenObjects`, `frozenData`; `deepFreeze(value)` (freezes shared test data in place) | Fishball class; inline copies on the connector side |
| `./temp-path`, `./temp-dirs`, `./scope` | `tempPath(target, {root, allowRoot, boundary})`; `TempDirsHelper`, `canonicalTmp`, `tempRoot(scope, prefix)`; `cleanups(t)` (one LIFO cleanup stack per test) | three copies of cleanups / tempRoot / canonicalTmp (Fishball, instance, connector adapter tests) |
| `./fake-llm`, `./fake-llm-constants` | the scripted model (no network): `model` (one state object per process, on globalThis: queues, approval / question plans, markers, holds, windows, lookup failures), `chunksFor(steps)` (`{text}`, `{tool, args, id?}`, `{tool, rawArgs}`, `{fail}`, `finish: 'max-tokens'`, `{text, deltas, delayMs}`), `fakeLlmRow(LlmAdapter)` → `{FakeAdapter, name, inject, apply}` (the caller passes DSH's base class); `FAKE`, `FAKE_MODELS`, `FAKE_WINDOW`, `REQUEST_PLACEHOLDER`, `FAKE_LLM`, `FAKE_LLM_ENV` in the side-effect-free constants module | two diverged copies (fishball-test-helpers `fake-llm`, the connector helpers' `dsh/fake-llm-row`), merged 2026-12-08 keeping the Fishball superset |
| `./wait` | `sleep`, `until(predicate, timeoutMs, stepMs)`, `untilOrFail(predicate, timeoutMs, what, stepMs)`, `spin`, `settle(rounds)`, `settleFor(ms)`, `deferred()` | two copies |

## What stays out

Anything that names a side or a DSH selection policy: DSH version discovery and release matrices,
case naming (`[DSH v]` vs `[SDK v]`), DSH worlds and workers, fake connectors, the row module DSH loads for
the fake model (each side binds `./fake-llm` to its own DSH's `LlmAdapter`), scripted
pages and their side-specific services (layout, remote, configForms…), what a side does in Chromium (served origins, DSH's styles, measuring, cookies), package catalogues and the runner. The
instance helpers' deadline-free waits (`gate`, `hold`, `until(cond, step)`) have a different
contract from `./wait` and stay there.

## Testing

```bash
npm test -w dsh-test-support
```

Runs without DSH. What needs a real DSH (patch composition, DSH's form logic) is covered through
each side's binding in that side's helper suites.
