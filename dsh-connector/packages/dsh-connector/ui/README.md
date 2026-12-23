# dsh-connector-ui

The Fishball UI part of [`dsh-agent-connector`](<../README.md>). It is a component shipped inside
the `dsh-agent-connector` tarball (`./ui/`), not a package of its own: it has no npm release and no
workspace. The connector's `cordis.patch.yml` inserts its row (`dsh-connector-ui`, loaded from
`./ui/index.js`) beside the connector's own.

## What it does

The connector is the backend and this component its frontend. It draws; every state and operation
is the connector's UI backend (`dshConnectorUi`). It holds no state and stores nothing.

- **Sidebar quick access.** A connected, paired agent other than the hosted one may supply one
  HTTP(S) URL through `set_access_url`. Its optional sidebar entry opens a credentialless, sandboxed frame in DSH's
  main area, with no referrer or backend proxy. The page must permit framing. Browsers without
  credentialless frames show a message instead of loading the URL. Fishball publishes its optional
  **Quick access URL** setting as it changes. The connector owner can set a per-agent **Quick
  access URL override** in Connector settings; it is saved with the pairing. Clearing it resumes
  using the agent’s latest advertised URL, without reconnecting.
- **Hosted Fishball.** The fixed **Fishball** sidebar entry and **Plugins → Fishball instance →
  Open Fishball** open the same trusted portal (in-page onboarding and admission). The sidebar
  entry follows hosted instance availability, not agent connectivity or the Quick access URL.
  When the hosted entry has a URL (the connector's **Override URL** for that token entry, else the
  **Quick access URL** the hosted Fishball sends with `set_access_url`), the entry frames that URL
  on every page name, loopback included, with the view and language in its fragment, and never asks
  for an admission; that page must sign its visitor in itself (for example
  `https://fishball.example.com/?token=…`, redeemed by your edge) and permit framing by your DSH
  address. A change applies without a restart. Without a URL the frame opens through a one-time
  loopback admission, so it works only on a DSH page opened under `127.0.0.1`, `localhost` or
  `[::1]`. **Open in new window** in the header opens a framed URL in its own window (Safari, or a
  site that refuses framing); quick access rows have it too. Use an `https:` address
  when DSH itself is served over HTTPS: browsers block an `http:` frame there as mixed content,
  and the entry shows "Fishball didn't load" after 15 s. A hosted token entry saved with
  `sidebar: false` hides the entry (Open Fishball still opens it). The quick access frame cannot
  serve this purpose: its sandbox gives the page no origin of its own, so DSH's own pages cannot
  sign in there. When the hosted child restarts, an open window moves to the new launch's page by
  itself. With an instance whose locator has `generation()`, it also does so when its browser tab was
  hidden meanwhile, and its header says running again only once that page has loaded, or failed when
  it can't be opened (Refresh tries again).
- **The light and the notify prompt.** A dot on the fish while an agent has lit it or a notice is
  waiting; an important one animates the fish. A notice shows as a bubble beside the fish until you
  click it or open the window.
- **Tools for agents**, declared through the connector's contribution service:
  `embed-ui.notify` (show the user a short notice), `embed-ui.attention.signal` (light the fish),
  `embed-ui.attention.state` (read the light) and `embed-ui.identity.set` (the calling agent's
  look and self-drawn icon, which its sidebar entry and window header then draw in place of the
  fish; Fishball's core sets main's, never its model).
- **An agent's look.** A Fishball sends its main session's icon and theme colour through
  `identity.set`'s `appearance`, and its sidebar entry and window header draw them as its own page
  does: the icon on a rounded tile of the slot's size, light or dark with this DSH. The drawing code
  is Fishball's own, copied in by `scripts/client-stamps.mjs`. Until the page has heard from the connector the slot is an empty seat of the same size, so
  a refresh never shows the fish first. The fish is shown when the connector refuses the stream, or after 5 s of a
  visible page without an answer; the look still replaces it when it comes. The look stays while the agent is
  offline and goes when it is unpaired or the connector restarts, until the agent sends it again.
- **Self-drawn icons.** An older Fishball sends only `icon`: its entry and header draw that icon on
  the same tile in its palette colour, or in the label colour without one. Without one the fish is
  drawn, its eye in the agent's colour when it has one.

Hand over / Take back, "Managed by" and the managed row mark are not here: they are the
connector's own (`client.marks.js`), so every DSH with the connector shows them.

Without a local connector the component logs one `connector-missing` error and draws nothing.
Without a usable `dshInstanceChild` it logs one `instance-missing` warning. If the connector's
browser entry cannot be loaded, it logs one warning and registers nothing.

## Structure

```
packages/dsh-connector/ui/
  index.js                        host half: the row's apply (routes, missing-service report, tools, window offer)
  src/host/constants.js           fixed values: services, routes, admission rule, log lines
  src/host/services.js            looks up dshInstanceChild, dshConnectorUi, dshConnectorTools at run time
  src/host/routes.js              owner-only routes /api/dsh-connector-ui/{services,child/status,child/admit}
  src/client/client.js            browser half: loads the connector's client entry, then the parts below
  src/client/client.shell.js      the sidebar entries, the window, the style sheet and dictionary
  src/client/client.attention.js  the fish's light and the notify prompt
  assets/connector-ui-icon.svg    the component's icon
  locale/                         the Plugins page title
  tests/                          the component's suites
```

`package.json` (name `dsh-connector-ui`, private) lists `dsh-agent-connector` in
`dsh.client.external`: `client.js` loads the connector's client entry (its `ui` export: the
snapshot stream, the POST helper, the value store) before the shell, so a page opens one stream
for both.

## Testing

Its suites belong to the connector package and run with it:

```bash
npm test --workspace dsh-agent-connector
```

To run the component alone:

```bash
node scripts/test-package.mjs packages/dsh-connector/ui
```

| `tests/` folder | What it checks |
| --- | --- |
| `contract/embed` | R-EMBED: manifests, packed listings and import specifiers. Its main-DSH boot rows are withdrawn (see below). |
| `draw` | U-DRAW: it draws, the connector holds every operation and all state (entries, window, light, notify prompt). |
| `layout` | UI-FIX-D: the layout at narrow widths, in real DSH processes drawn by a headless Chromium. |
| `shell` | U-SHELL: the client split, the slots and V2 answer route the shipped code must not name, and the host half's constants. Its host-DSH rows are withdrawn (see below). |
| `wire` | U-WIRE: install combinations, service availability and `apiVersion`. |

The `shell` and `contract/embed` rows that booted a host DSH with `dsh-instance` are withdrawn
(the user's decision 2026-12-08): the instance lives in the dsh-fishball-instance repository, and
the older host worker they used is deleted. They stay listed as skipped under their names. The
component's icon is also checked with every other package's in
[`integration/package-icons`](<../../../integration/package-icons/README.md>).

## Licence

MIT. See `LICENSE` and `THIRD_PARTY_NOTICES.md`.
