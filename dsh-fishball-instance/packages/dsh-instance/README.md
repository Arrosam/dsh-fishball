# dsh-instance

The hosted child, on the DSH side. It runs Fishball in its own private DSH profile, attached to the
DSH it is installed in: started after that DSH is ready, stopped with it. It places the Fishball
plugins in the child, gives the child a token from this DSH's connector once, syncs the model list,
and has its own settings page. It imports no Fishball-side code and has no `dsh-connector` peer: it
looks the connector's services up at runtime (`dshConnectorTokens`).

Version `1.4.0`. Uninstall instructions and the instance index are in the
[instance README](<../../README.md>).

## Installation options

Use [`dsh-fishball-bundle`](https://github.com/Arrosam/dsh-fishball/tree/main) for an all-in-one
install; do not install it alongside `dsh-instance`. To install the components manually, quit DSH,
then install the published `dsh-agent-connector@1.4.0` and `dsh-instance@1.4.0` in
the same profile through the Plugins page, or run (replace `web` with your profile name):

```bash
dsh plugin --profile web add dsh-agent-connector@1.4.0 dsh-instance@1.4.0
```

The published `dsh-instance` places the published Fishball set of the same version, including the
Fishball-only task board.

Missing peer warnings about DSH's own `@deepseek-ai/*` packages are expected; the host provides
these at runtime. For a source or offline install, pack Fishball (`npm run pack:v3` at the monorepo root) and the connector
(`npm run pack` from `dsh-connector/`) first. Then run `npm run pack` from `dsh-fishball-instance/`
and follow the generated release’s `INSTALL.md`.

The compatibility test SDK is **0.3.0-rc.2** (Web or DSH-X); older DSH is no longer supported. Use Node **22.14+**
for packing and **24.9+** for DSH. After starting DSH, open Fishball from the sidebar or from
**DSH → Plugins → Fishball instance → Open Fishball** (the plugin's shown title) and choose a model when prompted.

## The child

- **Where:** `<DSH_HOME>/fishball/runtime`: the child's DSH home `dsh-home` (profile `fishball`),
  `workspace`, `os-home`, `agents-home`, `tmp`, `launches`, the owner marker, the lifecycle secret
  and logs. The DSH home must be a canonical real path, else `INVALID_MAIN_HOME`.
- **How it starts:** with the main process's own executable and arguments (debugger flags
  dropped), `127.0.0.1` with an OS port, DSH's own configuration reload on; modules are watched only in live
  development. The launch overlay carries that, the two instance rows (the lifecycle row and the child-side row `dsh-instance-child`, whose config holds
  the target URL) and the isolation of the child's instructions and skills from yours. No guard row
  and no token: the guards are fishball-core's own patch.
- **Placement:** at every start, before the profile loads, `fishball-core` (which carries the
  Fishball UI) is copied into the child's profile and added to its bundles, alone. Core depends on and
  bundles heartbeat and taskboard, and its patch inserts their rows; they are placed beside
  it as its member libraries. A standalone `fishball-ui` from an earlier instance is still treated as
  the child's own. A `fishball-amenities` an earlier instance placed is withdrawn first, before
  anything is installed: its declaration and `dsh.profile.bundles` entry are removed, a live link is
  unlinked and a copy deleted (its patch would insert core's rows again and stop the child's boot).
  Its rows and saved settings continue under core's patch, so nothing is asked of the user.
  A `fishball-consultant` an earlier instance placed (the Consultant was removed, the owner, 2026-12-22)
  is a retired library like fishball-board: its declaration is dropped, a managed live link unlinked
  and an owned copy deleted. One installed by itself also loses its `dsh.profile.bundles` entry. Sources: the bundled
  tarballs in a packed instance. From a checkout, `FISHBALL_REPO` can explicitly select the monorepo
  root or a legacy Fishball checkout root; it overrides automatic source lookup. In the monorepo,
  core and shared live in `dsh-fishball/packages/`, and the Fishball amenity packages (heartbeat,
  taskboard) live in `amenities/`.
  Only the files each manifest's `files` list ships are copied, read as npm pack reads them: an entry
  starting with `!` excludes that path. The record
  `fishball-placement.json` keeps your switches: a plugin is on at its first placement, a later
  disable survives, and one deleted while off comes back off. An enabled plugin the child cannot
  load fails the start with `PROFILE_INCOMPATIBLE`, naming it, unless it was installed from a folder
  that no longer exists.
- **Ready:** the child's base services are mounted, its `appReady` has fired and its web server
  listens with the admission route registered. States: `disabled`, `waiting`, `starting`, `ready`,
  `stopping`, `stopped`, `failed`.

## Live Fishball development (opt-in)

Set `fishballLiveRepo` on the `dsh-instance` row in the **parent** DSH's profile patch (for Web,
`<DSH_HOME>/profiles/web/cordis.patch.yml`). Merge into the existing row override if there is one:

```yaml
- id: dsh-instance
  config:
    fishballLiveRepo: /absolute/path/to/monorepo
```

Use the absolute path to a trusted monorepo root (not its `dsh-fishball/` component directory),
or to a trusted legacy Fishball checkout root. Start Fishball after the parent loads this setting; an already-running
child needs one restart to change placement. Its five Fishball packages (core, shared and the three amenities) are then absolute `link:`
dependencies, not vendor copies. Old vendor tarballs are not used in this mode. Bundle selections
and data are kept. Remove the setting and start again to restore copy/packed placement.
`FISHBALL_REPO` still selects only a source for copy placement.

Set up the checkout's own `node_modules`: Fishball workspace dependencies (including
`fishball-shared`) must resolve to that checkout's package directories, and the MCP client pinned
by the core manifest must resolve from core for connector features. DSH provides its own
peers. Placement does not install or modify dependencies inside the checkout.

With DSH 0.2.2-rc.3, live mode watches the linked roots for edits to loaded server modules. Web
client HMR independently polls each mounted plugin's exported `./client` entry. If you change only
a browser chunk, regenerate or touch its exported entry too so DSH issues a new revision. DSH does
not compile source or generically reload loose assets or state already captured by a session.
Verify prompt edits in a new session. Restart the hosted child for startup configuration or
resolution changes DSH cannot apply in process.

## The hosted token

The actual parent DSH is the hosted child's reserved first target (`id: parent`, `kind: parent`).
Its URL comes only from `dsh-instance-child.targetUrl`; Fishball keeps it read-only and non-removable.
The instance has no remote-target override. Add other targets inside Fishball instead.

The instance keeps the hosted entry key in `<DSH_HOME>/fishball/hosted.json` and the secret in
DSH’s credential store, not in the launch overlay, command line, or settings page. On every start
it sends the current URL, entry key, and held secret over the authenticated child lifecycle wire.
Fishball only uses that handoff for the reserved parent and for the URL it names. A port change
starts a new routing epoch but reuses the same connector entry, agent ID, and managed sessions.
Manually added targets still lose their old credentials when retargeted to another port.

**Reconnect** hands off the same credential again while the owned entry exists and the secret is
available. A disabled entry must be re-enabled. If the entry was deleted, or neither the host nor
child still has its credential, Reconnect can create a replacement after the connector has released
the old pairing. It does not move the old pairing or managed sessions. The page distinguishes
“re-bound,” “new token stored and paired,” and “token stored, pairing not confirmed.” Storing a
token is not proof that Fishball paired or came online. Retry never creates a token; after you
delete the hosted entry it leaves the notice `hosted-entry-deleted`.

**Reinstall.** When the child has lost its credential (its home was removed, or the instance was
reinstalled) and `hosted.json` already lists an entry the instance made, the new entry becomes that
entry's successor: once the new Fishball has paired, the instance asks the connector (`retire`) to
move the old entry's managed sessions, name, live offers and pending events to it and to delete the
old entry. Until that has happened it is retried at each start and whenever the connector's pairs
change. A deleted or user-made entry is
never succeeded.

## Settings page

DSH → Plugins → `dsh-instance` (`client.js`, `client.status.js`, `client.models.js`; the
Fishball tab is `client.fishball.js`, below):

- the child's status, its failed-start detail, **Retry** (when it failed) and its notice;
- **Restart**: restarts Fishball after a confirmation ("Running work in Fishball stops and the
  Fishball window reloads."). Shown while the instance is on and the child is ready, failed or
  stopped; disabled while it starts or stops and while a Fishball plugin change runs. Route
  `POST /api/dsh-instance/restart` (queued behind other starts and stops; refused with
  `instance-disabled` while the instance is off and `busy` while a Fishball plugin change runs);
- **Reconnect** and **Open Fishball**. Open Fishball uses the same trusted panel as the sidebar
  when the connector UI provides it; otherwise it opens the child in a new tab. Use `127.0.0.1`,
  `localhost` or the configured HTTPS URL below;
- `enabled` (saving it off stops the child at once, on starts it; private data is kept) and
  **Fishball port** (`childPort`, 1–65535, empty = automatic; saved with the same Save, applied at
  the next start: below), with its hint under it;
- **Model for Fishball**: model sync;
- the Fishball port's state in the status line (below): the port in effect ("Automatic" or
  "Listening on <port>"), and **Restart needed** beside **Restart** while the saved port differs
  from the running start's. A saved port that was busy at launch fails the start with
  `CHILD_PORT_BUSY` and its reason (below). `GET /api/dsh-instance/status` carries it as
  `launch: {requestedPort, port, busy, configuredPort}` (`busy` is always false: below).

## Fishball port and public URL

Fishball's own port may be published and bound (settings redesign, Decision 2).

- **Fishball port** is this DSH's setting (the owner, 2026-12-06): the instance row's config key
  `childPort` (1–65535, absent = automatic), set in the instance's settings page beside
  **Enabled** (Plugins → Fishball instance, or Settings → Fishball). It applies at the next Fishball
  start: the instance reads it at each launch, checks that `127.0.0.1:<port>` is free and starts
  Fishball on it. If the port is busy, or is a low port this user may not bind, the start fails:
  the status line shows `failed` with the code `CHILD_PORT_BUSY`, its reason and the port in the
  detail, and **Retry** starts again once the port is free or changed. Fishball never moves to
  another port then: a tunnel pointed at the fixed port would publish whatever process holds it, and
  the framed Quick access URL, which may carry `?token=`, would reach that process (Decision 1, revised
  by the owner on 2026-12-08 after security finding I-01; it used to fall back to an automatic port
  with a warning). Without a saved port Fishball starts on an automatic port, as before. While the
  saved port differs from the running start's, the
  status line shows **Restart needed** beside **Restart**. Fishball's own settings do not show the
  port: Fishball is a complete DSH the instance manages.
- **Public URL** is Fishball's **Quick access URL** (`quickAccessUrl` in core's row; the main DSH's
  Fishball entry frames it). The child-side row reads it through DSH's settings and reports it to this DSH over the authenticated lifecycle wire (channel
  `child-exposure`); this DSH keeps it in `<home>/fishball/runtime/exposure.json` and, at the next
  start, passes a non-loopback host as the child's `--trusted-host`. It is checked with Fishball's
  Quick access rule (http(s), no user or password; a query such as `?token=` is kept); an invalid one counts as unset, so a report is always kept. A `port` field an older child reports
  or an older file holds is ignored.

The hosted Fishball gets exactly these permissions beyond before (the minimal set):

1. it binds a fixed loopback port;
2. it accepts the Quick access URL's host on DSH's /api trust fence.

Unchanged: the child binds `127.0.0.1` only (the tunnel connects to it); DSH's token sign-in is
required on every page (no unauthenticated page is added); debugger flags are still dropped (the
inspector stays off); it has no TLS of its own; plugin operations still run from the main DSH.

In the child, two authenticated routes (page-relative, on DSH's Connection fetch registry) serve
Fishball's settings: `GET api/dsh-instance-child/launch` → `{version: 1, requestedPort, port, busy,
trustedHost}` (the running start's port, for Fishball's read-only display; `trustedHost`: the
authority this start passed as `--trusted-host`, or null), and `POST api/dsh-instance-child/restart`
→ `{ok: true}` or `{ok: false, code}`, which carries the current Quick access URL (kept first, so the
restart never reads an older report) and asks this DSH to restart Fishball as the instance page's
**Restart** does (same refusals). This DSH's own `GET /api/dsh-instance/status` answers `launch` as
`{requestedPort, port, busy, configuredPort}` (`configuredPort`: the saved `childPort` the next start
uses). In both answers `busy` is always false since a busy port fails the start; it is kept so older
readers of version 1 keep working.

## Remote embedding (opt-in)

Set `remoteEmbedUrl` on the host's `dsh-instance` row using an instance patch (profile `cordis.patch.yml` or the invocation's `--patch`). Use the same public **main DSH** root the browser opens, including any mount prefix. This is not the Fishball URL or the MCP target. For example:

```yaml
- id: dsh-instance
  config:
    enabled: true
    remoteEmbedUrl: https://dsh.example.com/ui/
```

Preserve other values in the row if editing an existing override, then restart the main DSH. Without the field (or with an empty string), only the original local access is available.

- For sidebar access, install a connector built with the [companion change](../../patches/dsh-connector-remote-embed.patch). Older connectors refuse non-loopback sidebar admission; the instance settings page's **Open Fishball** does not depend on that change.
- Continue to configure the main DSH's `--trusted-host` and TLS as usual. If an outer reverse proxy terminates TLS, it must preserve `Host`, strip only the main DSH prefix (`/ui` in the example), and forward WebSocket upgrades at `/ui/fishball/api/remote.mux` to the **main** DSH. This relay never needs the child's port; publishing Fishball's own port is the separate path above (Fishball port and public URL). Use the native Node Web host with mount-aware frontend assets and the Connection owner APIs (0.2.2-rc.3 Web SDK contract).
- HTTP requests and WebSocket handshakes require the existing main DSH browser-owner session. The relay exchanges a one-use ticket with the ready child, and keeps the resulting child credential server-side. Connector tokens are not used for webpage authentication.
- **Trust boundary:** the proxied page and its frontend plugins share the main DSH's browser origin. A path prefix is not a JavaScript or browser-storage sandbox; enable this only for Fishball plugins you also trust with the main DSH web session. Child login endpoints, the experimental inspector and requests to register a child Service Worker are not relayed.

## Plugins for Fishball

Plugins are installed, updated and uninstalled from Fishball's own Plugins page or from this DSH
(design §28). Both run the same pnpm with the same settings: at each start the instance hands the
child this DSH's pnpm command and the environment its plugin manager gives it
(`package-manager.json` in the launch directory, `mainPackageManager`), and the child uses them for
package operations only. That page lists Fishball's own bundles read-only (`protectOwnBundles`):
they are updated with the instance, and without them there is no Fishball to open. With its own private home, the child's pnpm refused the store the set
install had linked (`ERR_PNPM_UNEXPECTED_STORE`). A change on Fishball's page applies at once.

For this DSH's side the instance mounts DSH's own plugin manager for the child profile, on first use, in an isolated
scope (`src/host/child-plugins.js`): DSH's inspect, install, cancel, registry fallbacks, progress
and build-script approval run unchanged; it does not reload this DSH and is hidden from the
browser gateway. After a change the child's bundle list is written (with a backup) and the child
restarts; while the instance is switched off the list is still written and the answer (and the
page) says it takes effect the next time Fishball starts. One change runs at a time, until the restart it queued has
settled; the child's bundle list is written under DSH's profile lock.

On DSH's Plugins page (`client.fishball.js`):

- a **Fishball** tab: the child's own plugins (each plugin's own icon as DSH reads it for its
  Installed tab, else DSH's default artwork; name, optional version, source tag, description) with
  an on/off switch and **Uninstall** (confirmed first), plus **Restart** (the settings page's,
  same rules and confirmation) and **Install for Fishball**. Switching off keeps the package
  installed; the switch changes only the child's enabled bundle list. Fishball's own placed
  bundle (fishball-core) follows as a read-only card;
- version checks and updates on that tab (see below): **Check for updates** and **Update all**
  beside the list heading, one status line under it, and **Update to x.y.z** on an eligible card;
- **Install for Fishball** in DSH's Add plugin menu;
- on each bundle's page: **Uninstall from Fishball** when Fishball has it; else **Use in
  Fishball** for an official bundle DSH ships (added to the child's list, no pnpm run); else
  **Install to Fishball** with the bundle's install source. Nothing for the bundles the
  instance owns (the child's base bundles, the Fishball set and its member libraries,
  dsh-instance), which the Host lists as `protected`;
- the install dialog: package field, check, confirmation (name, version, description, source),
  progress with pnpm's output and **Cancel**, then the result (Fishball restarts) or the reason with
  **Retry** (or **Allow these scripts and retry**).

The child's base bundles, the Fishball set, its member libraries (fishball-heartbeat,
fishball-shared, fishball-taskboard) and dsh-instance are never listed or
uninstalled, nor is a withdrawn `fishball-amenities` before the next start removes it. (fishball-board
was removed from the repository on 2026-11-30, fishball-consultant on 2026-12-22.)
Routes (owner-only, same-origin): `GET /api/dsh-instance/plugins`, `POST …/plugins/inspect`
`{spec}`, `…/install` `{spec, requestId, approvedBuilds?}`, `…/cancel` `{requestId}`,
`…/uninstall` `{name}`, `…/use` `{name}`, `…/toggle` `{name, enabled}`. Progress arrives as DSH's own
`plugin-manager/install-state` and `install-log` events. Uninstall first runs `pnpm remove` for
a package the child profile declares, then drops the plugin from the child's list, so a failed
removal (`remove-failed`) changes nothing.

A plugin installed from a local folder is a link to that folder: Fishball loads the code directly
from there, and an edit applies at the next restart. If the folder is moved or deleted, Fishball
starts without the plugin. Links of folder plugins that are no longer installed are removed at
uninstall, before an install or update and at every start, never what they point to. At an install pnpm
makes a file the plugin names under `bin` executable, with Unix line endings in its first line. Before
you install a tarball or Git copy of the same name, uninstall the folder plugin, or pnpm removes the
`node_modules` in your folder; after an uninstall on Fishball's own page, also restart Fishball
first, because DSH's own uninstall leaves the link until the next start. The start does
not inspect installed plugins, their number or their size, as DSH doesn't. If you make
`node_modules/@scope` itself a link to a folder of yours, pnpm works through it, in Fishball as in DSH:
uninstalling a plugin of that scope then deletes that plugin's folder there.

### Updates

Only an owner-added registry plugin under its own name is checked or updated: DSH's own verdict
(`listBundles` `update: 'registry'`, or 0.2.2-rc.1's `updatable`). Local copies, live links, Git,
tarballs, installation copies and Fishball's own bundles never get an Update. The check is DSH's
`listVersions` per package, serially, once on the tab's first open in a page session and on
**Check for updates**; the offered version is the one DSH's own page offers first (highest returned
version that is a bundle, compatible, not deprecated, not a prerelease). A refused lookup is never
"up to date"; with omitted versions and no candidate the tab says no recommendation was found.

**Update** and **Update all** run one host job: the names, versions and answering registries are
frozen at the click, items run in order through DSH's `updateBundle` (no-HMR path), and each result
is verified (the resolved manifest is the expected name and version; no other direct dependency or
the selection changed). The first failure stops the job: later items are not attempted, earlier
verified updates stay. A failed item's package.json, pnpm-lock.yaml and resolved dependencies are
compared with its baseline and, if needed, put back and reinstalled from the frozen lockfile with
DSH's runner; only an equal comparison after a write is reported as rolled back (a refusal before
pnpm ran says "not updated"). Otherwise every package change is refused (`recovery-required`) until
a **Check for updates** restores the files toward that baseline (the same restore and frozen-lockfile
reinstall) and finds them equal again; the instance's Restart and Retry wait meanwhile. If Fishball's own page
changed the files meanwhile, that check keeps the change and only repairs the installed files. Each item, from the
record to the comparison and restore, runs under DSH's profile lock, so a change on that page comes before or after it
and is kept; a plugin changed there while its update waited is not updated (`stale-check`). The baseline is held in
memory only (not journalled): after a reload of the instance row an unverified tree is not known. An
item without a lockfile is refused before anything is written; a run DSH stopped for build scripts
fails as `build-blocked` (no script approval is offered for an update). Any successful install,
use, switch or uninstall drops the held checks, so Update needs a fresh check.

An update changes files only: it never restarts Fishball or this DSH. While verified updates wait
and the instance is on, install, use, switch and uninstall are refused (`restart-pending`) because
each would restart Fishball and apply the updates without the owner's confirmation; the owner uses
the existing **Restart**. The next start that reads the profile after an update clears it from the
staged list when it settles, ready or failed (so a plugin that broke the start can be switched off
or removed). A start waits for a running update job to end before it reads the profile. While the instance is off,
updates apply at its next start and other changes behave as before.

The child manager's scope isolates the main DSH's `hmr` and `pluginPackages` services, so DSH's own
`ownerContext.get('hmr')` finds none there: installs and updates take DSH's no-HMR path and never
call the main DSH's hot reload (remove-then-reinstall, `reconcileProfile`) or republish its runtime
resolution. Every check and update repeats that lookup first; if it ever found an HMR, updates
would stay unavailable. Updates
use the manager's `listVersions`/`updateBundle`, present in every supported DSH.
Routes: `GET …/plugins/updates`, `POST …/plugins/check` `{}`, `POST …/plugins/update` `{names}`.

Limits:
- bundle detail images are not served for Fishball-only bundles: the child manager's
  `connection` is isolated, because DSH's own manager already holds the exact detail-image route
  `/api/plugin-manager/detail-file`;
- the **Restart** and **Install for Fishball** buttons sit at the top of the Fishball tab, not in
  DSH's page header (DSH hides its own header actions on a contributed tab and offers no header slot);
- version exemptions are read from the child profile.

## Model sync

The instance copies the main DSH's API-key providers and model lists into the child. Fishball
always follows its hosting child DSH's current default model (set on startup/restart and on every
change). On first open, if that default model has not been explicitly configured, onboarding lets
you choose it and its reasoning effort and saves it through DSH's `agentDefaultModel`; afterward,
change it in Fishball's settings (DSH default model), which updates Fishball too.

- **Once, automatically, at first install:** when a newly created child first becomes ready, the
  instance runs a Check, then Adds every missing provider (`src/host/initial-sync.js`). The marker
  `initial-model-sync.json` sits in the runtime folder, so a reinstall syncs again. A refused check
  or add writes no marker and is tried at the next start. It never affects the start.
- **Manual after that:** **Check for new models** lists the providers the child lacks; **Add
  selected** adds what you tick. Login providers, providers with custom headers and non-https
  endpoints are not offered. Providers the child already has are kept; nothing is removed. Keys
  never reach the page, the logs or the chat.

## Without the connector

The child still starts, retaining its reserved parent entry as not set/failed rather than replacing
it with an arbitrary remote. Install `dsh-agent-connector` in the parent and press Reconnect; it answers
`connector-missing` while there is none. Additional targets can still be configured inside Fishball.

## Uninstall

DSH has no uninstall hook, so the package ships `uninstall.js`, run with DSH quit before removing
the package. It removes `<DSH_HOME>/fishball/runtime` and nothing else. See the [instance README](../../README.md#install-and-uninstall) for the
command and its refusal codes (`CHILD_RUNNING`, `CHILD_STATE_UNKNOWN`, `UNSAFE_DIRECTORY`, `UNOWNED_RUNTIME`,
`INVALID_MAIN_HOME`).

## Testing

`npm test --workspace dsh-instance` from the monorepo root (or `npm test` in this folder) runs this
package's own tests (`tests/`). The compatibility suites run on DSH 0.3.0-rc.2. Pass a
path to run one area: `node ../../scripts/test-package.mjs . tests/placement`.

| Area | What it covers |
| --- | --- |
| `tests/host` | the hosted token (first start, restarts, Retry, Reconnect, disable and delete), the locator, the admission ticket and route, the credential wire, the status and Open routes, the hosted record, the host row itself |
| `tests/succession` | reinstall succession: pending in `hosted.json`, retire retried at starts and on connector changes, Reconnect retargets |
| `tests/placement` | `shippedFiles` (the `!` exclusions), placement through `composedProfile` into a scratch home, the launch overlay |
| `tests/manifest` | the package's manifest, shipped files and imports (no Fishball-side package) |
| `tests/ready` | readiness of the child, the first model sync, the published surface |
| `tests/pages` | the settings page, Restart, the Fishball tab and the per-bundle buttons, on a scripted DSH page |
| `tests/onboarding` | first-open onboarding and the child model selection, including reasoning effort |
| `tests/fishball-dir-perms` | directory permission checks and host and UI notices |
| `tests/package-manager` | the main DSH's pnpm and environment handed to the child's plugin manager; the instance's own bundles protected in it |
| `tests/hmr-barrier` | host reload and child shutdown ordering |
| `tests/remote-embed` | opt-in remote embedding and the host/child relay contract |
| `tests/stderr-log` | the child's stderr log: line buffering through redaction, one rotation, the cut |
| `tests/uninstall` | `uninstall.js` and `runtime.uninstall()`: removes only a tree proven dead and this home's |

Fakes shared by several areas are in `tests/support/`; generic tools are
[@dsh-instance/test-helpers](<../test-helpers/README.md>). Behaviour that needs a real host DSH, the
real connector, the real fishball-core or a packed release is in the integration packages, run
before a release. How tests are written: [docs/testing/writing-tests.md](<../../docs/testing/writing-tests.md>).
