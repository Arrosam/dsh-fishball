<div align="center">

<img src="assets/fishball-icon.svg" alt="Fishball for DSH" width="88">

<h1>Fishball for DSH</h1>

<p><b>A highly extensible personal agent that runs on your own machine and looks after your other AI sessions for you.</b></p>

<p>
  <a href="#why-fishball"><b>Why Fishball</b></a> ·
  <a href="#features"><b>Features</b></a> ·
  <a href="#quick-start-embedded-edition"><b>Quick start</b></a> ·
  <a href="#how-it-works"><b>How it works</b></a> ·
  <a href="#for-integrators-mcp--oauth-21"><b>MCP &amp; OAuth</b></a> ·
  <a href="README.zh-CN.md"><b>中文</b></a>
</p>

<p>
  <a href="https://www.npmjs.com/package/dsh-fishball-bundle"><img alt="npm" src="https://img.shields.io/npm/v/dsh-fishball-bundle?label=npm&color=22d3ee&labelColor=0c1219"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-5eead4?labelColor=0c1219"></a>
  <img alt="DSH 0.2.2 line" src="https://img.shields.io/badge/DSH-%E2%89%A5%200.2.2--rc.3%20(0.2.2%20line)-a78bfa?labelColor=0c1219">
  <img alt="DSH 0.3.0 line" src="https://img.shields.io/badge/DSH-%E2%89%A5%200.3.0--rc.2%20(0.3.0%20line)-a78bfa?labelColor=0c1219">
  <br>
  <img alt="Protocol" src="https://img.shields.io/badge/protocol-MCP%20%2B%20OAuth%202.1-38bdf8?labelColor=0c1219">
  <img alt="Node" src="https://img.shields.io/badge/node-24.22.3%2B%20%7C%2026.13.1%2B-3c873a?logo=nodedotjs&logoColor=white&labelColor=0c1219">
  <a href="https://github.com/Arrosam/dsh-fishball/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/Arrosam/dsh-fishball?color=eab308&labelColor=0c1219"></a>
</p>

</div>

---

## At a glance

Fishball is a personal agent for DeepSeek Harness (DSH). It looks after your other DSH sessions so that you only step in when a session really needs you.

- **Fewer interruptions.** Hand a session to Fishball and it settles routine permission requests, questions and plan reviews within what you asked for.
- **One place to answer.** Whatever needs you arrives as question cards above the composer of Fishball's chat: questions are yellow, notices blue, approvals red. Pick an option or type your answer.
- **A Task Board.** Fishball keeps work and watching tasks in Projects, together with the sessions working on them, so you see what is running, blocked or waiting for you.
- **Project sessions (1.4.0).** Every Project has a session of its own that you can talk to, and each task is led by its own session.
- **Reach it from other agents and your phone.** Claude Code, your own scripts or another DSH connect over MCP with OAuth 2.1, and a phone pairs by scanning a QR code.

**Install in three steps** (macOS or Linux for now; on Windows, please wait for the desktop app)

1. Quit DSH, then add the bundle version for your DSH release:
   - **DSH 0.2.2 line (from `0.2.2-rc.3`):** `dsh plugin --profile web add dsh-fishball-bundle@1.3.0`
   - **DSH 0.3.0 line (from `0.3.0-rc.2`):** `dsh plugin --profile web add dsh-fishball-bundle@1.4.0`

   In **Plugins → Add plugin**, enter the same `package@version` from the matching row.
2. Start DSH and click **Fishball** in the sidebar.
3. Pick Fishball's model in the first-run wizard, then hand a session over from its menu (**Hand over to Fishball**).

**Safety**

- **Local first:** Fishball runs in a private child DSH on your own machine. What it reads goes to the model provider you choose, unless that model runs on your machine. Watches and remote targets can also send data out.
- **No direct file edits:** Fishball reads and passes on information. Its only writes are its own private Skills.
- **Scoped access:** an agent reaches only the sessions it started or that you handed over, and you can take a session back at any time.
- **Secure transport:** plain HTTP is accepted only on loopback addresses, and each access token is shown once.

### Which package do I need?

| You want | Install | Catalog entry |
| --- | --- | --- |
| Fishball on the DSH you work in (most people) | [`dsh-fishball-bundle`](https://www.npmjs.com/package/dsh-fishball-bundle) only. It already contains the connector and places `fishball-core` in its child DSH, so do not install those two as well. | `dsh-fishball` |
| Other agents (Claude Code, scripts, a phone, another DSH) to drive this DSH, without Fishball | [`dsh-agent-connector`](dsh-connector/packages/dsh-connector/README.md) only | `dsh-fishball#dsh-connector` |
| Fishball in its own dedicated DSH that manages one or more other DSHs (advanced) | [`fishball-core`](dsh-fishball/packages/core/README.md) on the dedicated DSH, and `dsh-agent-connector` on each managed DSH. Never install `fishball-core` on the DSH you work in. | `dsh-fishball#core` |

### Screenshots

![Screenshot: Fishball's question deck above the composer, with a yellow question card open in front of two red approval cards and a blue notice](assets/screenshots/a1-question-deck.png)
![Screenshot: Fishball's wrap-up of the sessions it looked after, and the two things that still need you](assets/screenshots/a2-fishball-chat.png)
![Screenshot: the Task Board home with its four counts and the shop-api release and docs Projects](assets/screenshots/a3-task-board.png)
![Screenshot: a session menu open on Hand over to Fishball or Claude Code, beside a session managed by Fishball with Take back](assets/screenshots/a4-hand-over.png)
![Screenshot: the question deck in dark theme](assets/screenshots/a7-question-deck-dark.png)

---

## Why Fishball

### The problem

- **Running many AI sessions drains you.** Every session stops to ask for a permission, an answer or a plan review. Keeping track of all of them costs more attention and energy than the work itself.
- **Proprietary personal agents lock you in.** Their assistant only works inside their framework, with their models and their cloud.
- **AI and tools from different platforms can't work together.** Each agent lives in its own silo, with no common way to hand work across.

### The solution

- **Fishball handles the small stuff.** A dedicated assistant session watches your other DSH sessions. It sums up their progress, passes on or answers routine permission requests, questions and plan reviews, and starts work for you. Your attention goes only where it is needed.
- **A highly extensible framework that connects to what you want.**
  - **Open to DSH plugins:** Fishball is built from DeepSeek Harness (DSH) plugins and can use the wide range of DSH plugins already out there.
  - **Open through MCP:** sessions are exposed over MCP with OAuth 2.1, so almost any agent can manage them: Claude Code, your own bots, scripts, or another DSH.
  - **Plugin-based all the way down:** every part, from the core to each amenity, is a separate plugin. You can add, swap or write your own, so there's no fixed limit on what it can do.

### Make your personal agent truly personal

Fishball is a highly extensible personal agent that **stays on your machine**. Your sessions and tasks are stored there. It sends what it needs to the model you choose, which can be **your own local AI** model. It only reads and passes on information: it never edits your project files directly.

---

## Features

| | What it does for you |
| --- | --- |
| **Hand over / Take back** | Hand any DSH session to Fishball from the session menu, and take it back whenever you want. |
| **Approvals and questions** | Permission requests, questions and plan reviews go from the session to Fishball, and on to you only when they need you. |
| **Watchdog (1.3.0 only)** | `dsh-connector-watchdog` checks a managed session against its goal with its own model, and approves permission requests that fall within the allowed scope. |
| **Progress updates** | Fishball’s final replies and useful worker updates appear directly in chat. The sidebar calls attention to key task changes and new Fishball cards. |
| **Task board and memo pad** | `fishball-taskboard` keeps Fishball's tasks in Projects (folders), with the sessions working on them, in a sidebar tab. You approve, send back, drop or reopen tasks there; Fishball edits the rest. |
| **Second opinions (1.3.0 only)** | `fishball-consultant` gives Fishball advice only (no actions) when a decision needs a second look. |
| **Always warm** | `fishball-heartbeat` keeps Fishball's prompt cache warm with useful turns while it is idle. |
| **Persona, reminders, private Skills** | Shape how your assistant behaves and what it remembers. |
| **Many DSH instances** | Manage several DSH targets, on this computer or on remote servers. |
| **Any agent, any platform** | The same MCP + OAuth 2.1 endpoint works for external agents as well as Fishball. |

---

## Choose an edition

| | **Embedded** (recommended) | **Standalone** |
| --- | --- | --- |
| Where Fishball runs | A private child DSH started and supervised by your main DSH | Its own separate DSH, on the same computer or a server |
| Install | One package: `dsh-fishball-bundle` | `dsh-agent-connector` on each managed DSH, `fishball-core` on the Fishball DSH |
| Best for | One DSH, the simplest setup | Managing several DSH instances, or remote machines |

---

## Quick start (Embedded edition)

### Prerequisites

| Requirement | Detail |
| --- | --- |
| **System** | The plugin version supports macOS and Linux for now. On Windows, please wait for the desktop app. |
| **DSH** | DSH Web or DSH-X on one of the supported release lines below. |
| **Node.js** | DSH 0.3.0 line: `24.22.3` or a later 24.x, or `26.13.1+`. DSH 0.2.2 line: `24.9+`. Package tooling: `22.14+`. |
| **`$DSH_HOME`** | Default `~/.dsh` must be a **real, non-symlink** directory (otherwise `dsh-instance` refuses with `INVALID_MAIN_HOME`). |

| DSH release line | Supported `engines.dsh` range | Fishball version |
| --- | --- | --- |
| 0.2.2 | `>=0.2.2-rc.3 <0.2.3-0` | `1.3.0` |
| 0.3.0 | `>=0.3.0-rc.2 <0.3.1-0` | `1.4.0` |

**Upgrading from 1.3.1?** Back up the whole DSH profile and data folder and read the [1.4.0 upgrade notes](https://github.com/Arrosam/dsh-fishball/blob/v1.4.0/docs/releases/1.4.0.md#upgrade-notes) first: without a full backup there is no way back.

### 1. Install

Quit DSH first. Choose one command for your DSH release (replace `web` with your profile name), or enter the matching `dsh-fishball-bundle@version` in **Plugins → Add plugin**. Keep the version pin so the install does not resolve to a release for another DSH line.

```bash
# DSH 0.2.2 line, from 0.2.2-rc.3
dsh plugin --profile web add dsh-fishball-bundle@1.3.0
# DSH 0.3.0 line, from 0.3.0-rc.2
dsh plugin --profile web add dsh-fishball-bundle@1.4.0
```

*(pnpm may print missing-peer warnings for `@deepseek-ai/*` packages. DSH provides those at runtime, so the warnings are expected.)*

> **Upgrading?** Remove pre-V3 preview packages (`dsh-fishball`, `fishball-connector`, `fishball-instance`, `fishball-embed-ui`, `dsh-fishball-*`) and older separate installs (`dsh-agent-connector`, `dsh-connector-amenities`, `dsh-instance`) first. If you are upgrading from pre-V3, also delete `<DSH_HOME>/fishball/`. The bundle already contains these packages, so installing them separately creates duplicate plugin entries. Fishball's child needs nothing: `dsh-instance` withdraws an old `fishball-amenities` there by itself.

### 2. First start

1. Start DSH and open it at `http://127.0.0.1:<port>` or `http://localhost:<port>` (non-loopback hostnames are restricted for local security).
2. Click the **Fishball** icon in the sidebar (or **Plugins → Fishball → Open Fishball**).
3. Follow the first-run wizard:
   - **Fishball model:** your API-key model providers are synced once and you pick Fishball's model. In 1.4.0 this is the default model of Fishball's own DSH, which Fishball always follows. OAuth/login providers and non-HTTPS endpoints (such as a local model server) are not copied automatically. Add them inside Fishball.
   - **Watchdog model (1.3.0 only):** optionally pick a dedicated model for the Watchdog. It stays off until configured.
   - **Recommended plugins:** optionally install recommended plugins into Fishball.
4. Manage everything later from **Plugins → Fishball**:
   - **Fishball** tab: runtime status, **Open Fishball**, **Reconnect**, model sync and auto-launch.
   - **Connector** tab: MCP tokens (`dsht_...`), approval page port (default `47615`), display name and safety limits.
   - **Components:** settings for `dsh-connector-adapter` (cross-DSH servers) and, in 1.3.0, `dsh-connector-watchdog` (model and patrol limits).

<details>
<summary><b>Uninstall</b></summary>

1. Quit DSH (this stops the embedded Fishball).
2. Remove `<DSH_HOME>/fishball/runtime` (add `--home <path>` if you don't use `~/.dsh`):

   ```bash
   node ~/.dsh/profiles/web/node_modules/dsh-instance/uninstall.js
   ```

3. Remove the bundle:

   ```bash
   dsh plugin --profile web remove dsh-fishball-bundle
   ```

</details>

---

## Standalone edition

Run Fishball in its own DSH and point it at one or more DSH instances you want it to manage.

**1. On each managed DSH:** quit it, then install the connector:

```bash
# DSH 0.2.2 line, from 0.2.2-rc.3
dsh plugin --profile web add dsh-agent-connector@1.3.0
# DSH 0.3.0 line, from 0.3.0-rc.2
dsh plugin --profile web add dsh-agent-connector@1.4.0
```

The connector brings and loads `dsh-connector-adapter` and, in 1.3.0, `dsh-connector-watchdog`; their settings are on its plugin page. If you added `dsh-connector-watchdog` on its own, remove it before you upgrade to 1.4.0.

Start it, open **Plugins → Fishball connector**, and click **New token** under **Tokens**. Enter a label and click **Save**. Copy the `dsht_...` token now, because it is shown only once.

**2. On the Fishball DSH:** quit it, then install Fishball:

```bash
# DSH 0.2.2 line, from 0.2.2-rc.3
dsh plugin --profile fishball add fishball-core@1.3.0
# DSH 0.3.0 line, from 0.3.0-rc.2
dsh plugin --profile fishball add fishball-core@1.4.0
```

`fishball-core` brings and loads `fishball-heartbeat`, `fishball-taskboard` and, in 1.3.0, `fishball-consultant`. If you added `fishball-consultant` on its own, remove it before you upgrade to 1.4.0.

> **Upgrading?** If you installed `dsh-connector-amenities` or `fishball-amenities`, remove them **before** upgrading (`dsh plugin --profile <profile> remove dsh-connector-amenities` / `fishball-amenities`). The connector and `fishball-core` now insert the same plugin rows, so DSH would not start with both. Saved settings carry over.

**3. Link them:** open **Plugins → fishball-core** on the Fishball DSH:

1. Set **Target** to the managed DSH's MCP endpoint, for example `http://127.0.0.1:<port>/api/agent/mcp` or `https://<host>/api/agent/mcp`.
2. Authenticate in one of two ways:
   - **Token:** paste `dsht_...` into **Token for connecting a DSH** and click **Save**.
   - **Browser Connect (OAuth PKCE + CIMD):** enter a hosted [Client ID Metadata Document](#method-b-browser--public-clients-pkce-s256--cimd) URL in **Client metadata URL**, click **Connect**, and enter `dsht_...` on the approval page (default `http://127.0.0.1:47615/authorize`).

> **Loopback vs. remote:** plain HTTP is accepted only on `127.0.0.1`, `localhost` and `[::1]`. Anything else needs **HTTPS**, for example behind a reverse proxy or tunnel with `--trusted-host`.

---

## How it works

```
Main DSH (your workspace & sessions)
  │
  ├── dsh-agent-connector        MCP (/api/agent/mcp) + OAuth 2.1 (/api/agent/oauth)
  │     ├── dsh-connector-ui     Sidebar Fishball entry, portal window, Hand over / Take back
  │     ├── dsh-connector-watchdog  Supervises managed sessions (1.3.0 only)
  │     └── dsh-connector-adapter   Signs this DSH in to other DSH connectors (OAuth PKCE + CIMD)
  └── dsh-instance               Launches & bridges the isolated child DSH
        │
        └── Child DSH (~/.dsh/fishball/runtime)
              └── fishball-core        Assistant runtime, persona, reminders, private Skills
                    ├── fishball-heartbeat    Keeps the prompt cache warm while idle
                    ├── fishball-taskboard    Task board tab
                    └── fishball-consultant   Advice-only second opinions (1.3.0 only)
```

Requests flow **session → its managing agent → you**. Fishball never imports the connector's code. It talks to your DSH only through the public MCP surface, which is the same one any other agent uses.

| Package | Role |
| --- | --- |
| `dsh-instance` | Runs Fishball in its own private DSH profile attached to the main DSH, syncs API-key model providers, and sets up the hosted token. |
| `dsh-agent-connector` | Exposes this DSH's sessions over MCP with OAuth, and renders the Fishball portal and **Hand over / Take back** controls. |
| `dsh-connector-adapter` | Lets this DSH sign in to other DSH connectors through DSH's stock MCP client. Installed with the connector. |
| `dsh-connector-watchdog` | Supervises a managed session and answers permission requests within the allowed scope. Installed with the connector in 1.3.0; removed in 1.4.0. |
| `fishball-core` | The Fishball manager session: preset, persona, reminders, private Skills, linking and the ask cards. |
| `fishball-heartbeat`, `fishball-taskboard`, `fishball-consultant` | Fishball's amenities, each its own package, installed with `fishball-core`. 1.4.0 has no `fishball-consultant`. |

---

## For integrators: MCP + OAuth 2.1

Any MCP-compatible agent can manage sessions on a DSH running `dsh-agent-connector`. Create a dedicated `dsht_...` token in **Plugins → Fishball → Connector** (embedded) or **Plugins → Fishball connector** (standalone).

| Purpose | Path |
| --- | --- |
| MCP Streamable HTTP (`2026-07-28`) | `/api/agent/mcp` |
| OAuth 2.1 issuer / token endpoint | `/api/agent/oauth` (`/api/agent/oauth/token`) |
| Protected Resource Metadata (RFC 9728) | `/.well-known/oauth-protected-resource/api/agent/mcp` |
| Authorization Server Metadata (RFC 8414) | `/.well-known/oauth-authorization-server/api/agent/oauth` |
| Browser approval page (PKCE) | `http://127.0.0.1:47615/authorize` *(port configurable)* |

### Method A: headless agents (`client_credentials`)

1. `POST <origin>/api/agent/oauth/token` with `grant_type=client_credentials`, `client_id=<agent-id>` (`1–64` chars of `[A-Za-z0-9_-]`), `client_secret=<dsht_token>` (Basic or form body) and `resource=<origin>/api/agent/mcp`. You get a 1-hour access token.
2. Connect to `/api/agent/mcp` with `Authorization: Bearer <access_token>`. Do **not** send a browser `Origin` header, because those requests are rejected.
3. The first token has `agent:pair` scope. Call the MCP tool `pair` once (optional `name`) to bind `<agent-id>` to the token. Later tokens for that agent get full `agent` scope.

### Method B: browser / public clients (PKCE `S256` + CIMD)

1. Host a Client ID Metadata Document over public `https://` (no redirects, max 5 KiB, no private or loopback host):

   ```json
   {
     "client_id": "https://example.com/dsh/client.json",
     "client_name": "My Agent",
     "redirect_uris": ["http://127.0.0.1/callback"],
     "token_endpoint_auth_method": "none"
   }
   ```

   `client_id` must match the document URL. `http://127.0.0.1/callback` allows any loopback port.
2. Run OAuth 2.1 Authorization Code + PKCE (`S256`) with your CIMD URL as `client_id`, and approve with your `dsht_...` token. Refresh tokens rotate on use.
3. From another DSH with `dsh-connector-adapter`, set `clientMetadataUrl` and `servers` (`{ serverName, url }`), then ask the agent to call `dsh_connector_sign_in`.

### Sessions and events

- **Scoped access:** an agent sees only sessions it started (`session_start`) or that you handed over.
- **Mailbox:** subscribe to `dsh-agent://events` for change hints, read with `inbox_poll`, acknowledge with `inbox_ack`.
- **Control:** `session_message`, `session_read`, `session_stop`, `session_redirect`, `session_release`, `permission_decide`, `question_answer`, `plan_review_decide`. Subscribe to `dsh-agent://identity` for live DSH name updates.
- **Remote exposure:** route both DSH's web port and the approval port (`47615`) over `https://` behind your reverse proxy or tunnel, and pass `--trusted-host` to DSH.

---

## Privacy and safety

- **Local first:** Fishball runs in a child DSH on your own machine. What it reads goes to the model provider you choose, unless that model runs on your machine. Watches and remote targets can also send data out.
- **No direct file edits:** Fishball reads and passes on information. Its only writes are its own private Skills.
- **Scoped access:** agents only reach sessions they started or that you handed over, and you can take a session back at any time.
- **Secure transport:** plain HTTP is allowed only on loopback addresses. Tokens are shown once.

---

## Status

Fishball 1.3.0 is the first release published without a prerelease tag. Expect changes between releases. Please report problems on [GitHub](https://github.com/Arrosam/dsh-fishball).

## Repository

This repository holds the bundle at its root and the components below. The npm packages keep their own names and are published separately.

| Directory | What lives there |
| --- | --- |
| [`dsh-fishball/`](dsh-fishball) | Fishball core, UI and shared library |
| [`dsh-connector/`](dsh-connector) | DSH-side connector, adapter and shared package |
| [`dsh-fishball-instance/`](dsh-fishball-instance) | Hosted Fishball child runtime |
| [`amenities/`](amenities) | Amenities for the parent and child profiles |

See the [workspace and release guide](docs/layout.md) and [Testing](TESTING.md) for development.

## License

[MIT](LICENSE)
