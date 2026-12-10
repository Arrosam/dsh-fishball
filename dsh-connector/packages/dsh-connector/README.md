# dsh-agent-connector

A DeepSeek Harness (DSH) plugin that lets external agents manage this DSH's sessions. It serves a
generic MCP endpoint with its own OAuth 2.1 authorization server. An agent with a token can start
sessions, message them, read them, and answer their permission requests, questions and plan
reviews. Fishball is one such agent, but any standard MCP client can connect.

Its browser code is its own settings page, the settings pages of its bundled amenities and the
hand-over marks (see [Hand over and Take back](#hand-over-and-take-back)), so every DSH with the
connector shows them.
The sidebar entries, their windows, the light and the notify prompt come from optional
[`dsh-connector-ui`](https://www.npmjs.com/package/dsh-connector-ui). It shows a **Fishball**
entry for the hosted instance, independent of pairing and Quick access; it opens the hosted entry's
Override URL, else the Quick access URL its agent sends (`set_access_url`), on any page name. Other connected agents with an effective Quick access URL get separate rows,
labelled with their agent names. A token entry saved with `sidebar: false` gets no sidebar entry
(Hand over menus still list its agent).

## Requirements

- DSH **0.2.2-rc.3** up to the end of the 0.2.2 line (`engines.dsh >=0.2.2-rc.3 <0.2.3-0`).
- Node 22.14 or later. DSH itself needs Node 24.9 or later.
- **DSH's web app** (`@deepseek-ai/dsh-web-app`) in the same profile. The connector serves its
  routes on DSH's web server and uses the web app's session services. Without the web app, the
  plugin stays pending in DSH's missing-dependency state.

## Install

Quit DSH, then add the plugin to your profile (`--profile` is required; `web` is an example):

```bash
dsh plugin --profile web add dsh-agent-connector
```

Start DSH. pnpm may report DSH's own packages as missing peers. DSH provides them at run time, so
you can ignore that warning.

The connector depends on and bundles
[`dsh-connector-adapter`](https://www.npmjs.com/package/dsh-connector-adapter) and
[`dsh-connector-watchdog`](https://www.npmjs.com/package/dsh-connector-watchdog), and its patch
inserts their rows, so this one install loads both; their settings are on its Plugins page. Do not
also add either of them directly, and remove an older `dsh-connector-amenities` before upgrading
(`dsh plugin --profile web remove dsh-connector-amenities`): both would insert the same rows and
DSH would not start. Saved settings carry over (the row ids are unchanged).

## Uninstall

Remove it on DSH's Plugins page, or quit DSH and run:

```bash
dsh plugin --profile web remove dsh-agent-connector
```

DSH runs no plugin code when a plugin is removed. The connector's settings and stored data stay in
the profile. Agents that used it lose access at once.

## What it serves

All routes are on DSH's own web listener, except the approval page.

| Path | What it is |
| --- | --- |
| `/api/agent/mcp` | The MCP endpoint (Streamable HTTP, protocol revision `2026-07-28` only). |
| `/api/agent/oauth` | The OAuth issuer. The token endpoint is `/api/agent/oauth/token`. |
| `/api/agent/oauth/ticket` | Phone pairing through a tunnel: a token-carrying v1 QR is redeemed here. |
| `/api/agent/oauth/pair` | Phone pairing: the one-time code exchange, on the phone listener only (see [Pair a phone](#pair-a-phone)). |
| `/.well-known/oauth-protected-resource/api/agent/mcp` | Protected-resource metadata (RFC 9728). |
| `/.well-known/oauth-authorization-server/api/agent/oauth` | Authorization-server metadata (RFC 8414). |
| `/authorize` on the approval port | The approval page, where a person authorizes a browser client. |

Every MCP request needs `Authorization: Bearer <access token>`. Scopes are `agent` (full power) and
`agent:pair` (pairing only). A request that carries an `Origin` header is refused, so web pages
cannot call these routes from a browser.

Events reach an agent through its own mailbox. The agent subscribes to the resource
`dsh-agent://events` to get change hints, reads events with `inbox_poll` and confirms them with
`inbox_ack`. An agent counts as **connected** while it holds an open listen stream on that resource.

A listen stream lives no longer than the access token that opened it. The connector ends it when
that token expires, when the token's sign-in is ended (a reused refresh token, or the agent
authorized again on the approval page), and when the token entry is switched off or deleted. The
agent then opens a new stream with a current access token. A stream opened with a client-credentials
token ends at that token's expiry and with its entry only.

## Settings

Open DSH → Plugins and open the connector's settings. The same fields are in DSH's own settings
form for the plugin. Every change applies at once, without a restart.

### Tokens

Each agent gets its own token. A token is the only credential: whoever presents a valid token gets
manager rights over this DSH's sessions.

- **New token** opens a blank entry in the same editor as **Edit**. Enter a label and press **Save**
  to create the token, or **Cancel** to discard the draft. **Override URL** is unavailable until the
  token has a connected, enabled pair. The value (it starts with `dsht_`) is shown **once**, in a
  dialog with **Copy**. After you close it, nobody can view or edit the value. If you lose a token,
  delete it and create a new one.
- Each entry shows the token label, the paired agent and its status, and the effective quick-access
  URL with its source. The pencil beside the label renames the token: **Save** (or Enter) stores the
  new label at once, **Cancel** (or Escape) keeps the old one. Renaming never revokes the token and
  never changes the agent's sidebar name. In **Sidebar**, **Edit** expands **Display name** and **Override URL** for the
  agent. **Save** stores the edits and closes the editor; **Cancel** discards them. **Display name**
  changes only the name on the agent's sidebar button (empty: the agent's own name). It never renames
  the token, the agent or its Hand over entry.
- On a connected, enabled pair, **Override URL** shows the Fishball publication as its placeholder.
  Leave the field empty or choose **Use Fishball URL**, then save to follow the Fishball publication.
- Each entry keeps its **On** switch, **Delete** and reorder buttons. Press the list's **Save**
  to store those changes.
- **Off** refuses the agent until you switch the token on again. **Delete** removes it for good.
  Either way the agent loses its sessions: they return to you, and any request waiting for that
  agent is shown to you in its session.
- A token serves **one** agent. The first agent to pair with it keeps it.
- Tokens that are duplicated or added by hand refuse service; the page names them. Delete them and
  create new ones.

`dsh-instance`, when installed, creates its own token entry for its hosted Fishball. That entry
appears in the same list.

### Approval page port

The port of the approval page that browser clients sign in on. The default is **47615**. It binds
the same host as DSH (and uses DSH's TLS when DSH has it). The page shows the listener's status. If
the port is in use, the connector tries again every 30 seconds. Choose another port, or free this
one. Port `0` lets the system choose a free port; an empty field is not saved.

The page re-reads the pairing states and the listener's status about once a second while it is
open. If they cannot be read, the page says so and offers **Retry**.

A field is saved when you leave it or press Enter; Esc discards your change. If someone changes the
same setting elsewhere while you are editing it, the page tells you and keeps your text. Leave the
field or press Enter again to save it anyway, or press Esc to keep the other change.

### DSH name

Optional. MCP discovery advertises `<name>-DSH`, where `<name>` is this setting verbatim, or
`node:os.hostname()` (the OS device name) when unset, empty or whitespace-only. Nonblank names
keep Unicode, spaces and special characters unchanged. The literal suffix is always appended,
including to a name that already ends in `-DSH`. The approval page shows the same base name,
without the appended suffix; neither identity is derived from an address or request Host.

**Fishball's decision:** while the setting is blank, a small local watcher checks the OS hostname
every 30 seconds and detects changes through the same local trigger as a setting rename. It makes
no network requests. Setting a nonblank name stops the watcher; clearing it starts the watcher
again. Disposing the connector stops it. A live identity read also observes hostname changes
without waiting for the next check.

Full-power clients can list/read `dsh-agent://identity` (`dsh-identity`, `application/json`). Its
single JSON text content is the same live `{name, version}` as modern MCP discovery at
`result._meta['io.modelcontextprotocol/serverInfo']`. Include that URI in the existing
`subscriptions/listen` filter to receive standard `notifications/resources/updated {uri}` hints.
A setting rename or observed hostname change broadcasts only to subscribed authenticated clients;
unchanged effective names send nothing. Rediscover/read on a hint and after reopening the stream:
hints are not durable replay. Renames do not remount the endpoint, change tools or OAuth, or require
re-pairing. Pair-only clients retain their existing restricted surface.

The settings page and the server preserve nonblank names verbatim, including leading/trailing
spaces. A whitespace-only setting counts as unset.

### Phone

Settings for pairing the Fishball phone app (see [Pair a phone](#pair-a-phone)). All are optional.

- **Connection** (`phone.connection`): `auto` (default), `lan` or `internet`; see [Pair a phone](#pair-a-phone).
- **Tunnel hostname** (`phone.tunnelHostname`): the hostname your Cloudflare **named** tunnel
  publishes for phones on other networks (a bare name such as `phone.example.com`; see
  [Internet through a Cloudflare tunnel](#internet-through-a-cloudflare-tunnel)). Empty: same Wi-Fi only.
- **Tunnel credentials file** and **cloudflared**: below; the Internet path needs the credentials file too.

The Public MCP URL is for reaching DSH's own listener through Cloudflare (the older M3 way) and is not needed to pair:

- **Public MCP URL** (`phone.publicMcpUrl`): `https://<public host>/api/agent/mcp`. Only an
  `https` URL with exactly that path and no query, fragment or user name counts; anything else is
  shown as invalid. Its host is the name the connector's tunnel publishes. The card shows whether
  DSH trusts that host (`--trusted-host`, the same rule DSH's routes use).
- **Tunnel credentials file** (`phone.tunnelCredentialsFile`): the file `cloudflared tunnel create`
  wrote, such as `~/.cloudflared/<tunnel id>.json`. The connector reads only its tunnel id; the
  secret stays in that file and never enters DSH's settings.
- **cloudflared** (`phone.cloudflared`): the program to run. Empty: `cloudflared` from `PATH`.

**The tunnel.** The connector runs one `cloudflared` itself while a credentials file is set and
something needs it: the Internet path (a valid **Tunnel hostname**, **Connection** Automatic or
Internet, and a paired phone or a valid pairing code) and/or the older Public MCP URL (valid, with a
switched-on phone token). It writes a private config that publishes only the phone's paths and
answers every other path 404, so DSH's own pages and the approval port are never on it: on the
tunnel hostname, `/v1/connect` (the phone's WebSocket, to the connector's loopback tunnel origin);
on the Public MCP URL's host, `/api/agent/mcp`, `/api/agent/oauth/token`, `/api/agent/oauth/ticket`,
`/.well-known/oauth-protected-resource/api/agent/mcp` and
`/.well-known/oauth-authorization-server/api/agent/oauth` (to DSH's listener; cloudflared forwards
the public `Host` unchanged). It never reads or changes `~/.cloudflared/config.yml`. If cloudflared stops, the connector starts it again after 1 second, then waits twice as
long each time, up to 60 seconds; after a run of 60 seconds the wait starts again at 1 second. A
settings change restarts it with the new values. When nothing needs it any more (the last phone token
switched off or deleted and no code left, or the settings cleared), the connector stops it (`SIGTERM`, then `SIGKILL` after 5
seconds). If DSH exits without unloading the connector, the connector kills cloudflared on the way
out; if DSH itself is killed (`SIGKILL`), cloudflared is left running and must be stopped by hand.
The card shows the tunnel's state: off, starting, connected, restarting or failed (with
the reason: `cloudflared-missing`, `credentials-unreadable`, `config-unwritable`,
`spawn-failed`).

### Automatic rejection of incomplete permission requests

Always on. For a managed session, the connector rejects a new permission request before asking
anyone if its arguments are truncated or unavailable and no standing grant already covers the call.
The requesting session is told why and to split the work into shorter calls, in the tool result when possible.
Otherwise, the connector queues best-effort feedback for the session's next step without waking it. The connector logs the rejection at info level
without including the arguments. There is no approval prompt, Fishball card, or action notification.
There is no setting to turn this off (the user, 2026-11-30); a stored
`requests.autoRejectIncompleteArguments` is ignored.

**Truncated** means the recorded argument text exceeds `argumentExcerptBytes` in UTF-8 bytes
(default 8,192). **Unavailable** means the connector cannot match the approval to a logged call by
both call ID and tool name. The advice to keep shell commands well under 2,000 characters is not a
separate limit.

### Limits

Each limit is a whole number of at least 1, with no maximum.

| Setting | Default | Meaning |
| --- | --- | --- |
| `maxQueuedInputs` | 200 | Events waiting for an agent that it has not taken yet (messages, finish notices, contributed events). Past it those events are refused with `queue-full`. Permission offers, questions and their outcomes are exempt from this queue limit. |
| `argumentExcerptBytes` | 8192 | How much of a requested tool call the managing agent sees, in bytes. |
| `maxMessageBytes` | 65536 | The size of one message to or from a managed session, in bytes. |
| `readSessionMessages` | 12 | The number of messages `session_read` returns. |
| `readSessionBytes` | 12288 | The number of bytes `session_read` returns. |
| `approvalPendingPerClient` | 16 | Sign-in requests one client can have open on the approval page at once. Each expires after 10 minutes. One more is refused (HTTP 429) until one ends. The page holds at most 256 in all. |

## Connect an agent

Create a token first (see [Tokens](#tokens)). Then use one of two ways.

### Machine clients: client credentials

For an agent that runs without a browser.

1. Request an access token at `<origin>/api/agent/oauth/token` with `grant_type=client_credentials`.
   The client id is the agent's own id: 1 to 64 characters of `A–Z`, `a–z`, `0–9`, `_` and `-`
   (case-sensitive). The client secret is the token. Send them with `client_secret_basic` or
   `client_secret_post`, and set `resource` to the MCP endpoint's URL.
2. The first access token can only pair. Call the MCP tool `pair` (optionally with a `name`) once to
   bind your id to the token. From then on, that id's access tokens, the current one included,
   have full power.
3. An access token lasts one hour, and there is no refresh token. Request a new one when it expires.

### Browser clients: authorization code with PKCE

For a client that signs in through a person's browser, such as
[`dsh-connector-adapter`](https://www.npmjs.com/package/dsh-connector-adapter).

- The client is public (no secret). Its client id is the https URL of a **Client ID Metadata
  Document (CIMD)** that you host. The connector fetches that document over https only, from a
  public address (private and loopback addresses are refused), with no redirects and a 5 KiB limit.
  The document needs `client_id` equal to its own URL, a `client_name` and `redirect_uris`. It must
  hold no secret, and `token_endpoint_auth_method` must be `none` or absent. Loopback redirects
  (`http://127.0.0.1/...`) may use any port.
- The flow is the authorization code grant with PKCE `S256`. The authorization endpoint is the
  approval page. There a person enters a token and, optionally, a name for the agent, then presses
  **Authorize**. The page shows the client's name (marked unverified), the redirect host and this
  DSH's name, and it warns that authorizing grants full manager rights.
- The agent may pass its id in the `agent_id` request parameter. Without one, the connector derives
  a fixed id from the client id (`cid-…`). The page pairs the token at once, so no `pair` call is
  needed. A token paired on the page refuses client credentials.
- Refresh tokens rotate. If a client presents a refresh token that has already been used, the
  connector ends that sign-in.

Repeated failed credentials are rate-limited (HTTP 429). A valid credential always passes.

Behind a tunnel every client reaches the connector from the same address, so no limit lets a
stranger's requests lock out an agent with a valid credential:

- **Token endpoint.** Refused requests of one address (a bad form, an unknown grant, a refused
  grant other than a wrong credential) count up to 150 a minute. Past that, a further refused
  request gets 429 instead of its error, but a request with a valid credential is still granted.
  Wrong credentials keep their own limit (above). Separately, one
  client id is granted at most 30 tokens a minute from one address; only its own granted requests
  count toward that.
- **MCP endpoint.** A refused access token always gets 401 `invalid_token`, even while its address
  is limited, so a client whose token expired still refreshes. While limited, the 401 also carries
  `Retry-After`.
- **Approval page.** Opening `/authorize` for a client whose document was usable recently is
  limited to 30 a minute per address and client id, so a flood under other client ids never blocks
  it. Requests naming any other client id (each makes the connector fetch a document) share 150 a
  minute per address. An open request is never pushed out by new ones: past the per-client cap
  (`approvalPendingPerClient`) or the overall cap of 256, the new request is refused instead, and a
  page already open keeps working. A valid token typed on the page is never refused by a limit.
  The page cannot tell the owner's browser from a stranger's before the token is typed, so a flood
  that names the owner's own client id can still keep new sign-ins for that client refused while it
  lasts.

### Plain http only on loopback

`localhost`, `127.0.0.1` and `[::1]` may use plain `http`. Every other host must use `https`: start
DSH with TLS, or put it behind your own tunnel. The connector runs a tunnel itself only for phone
pairing, and that tunnel publishes only the phone's paths (see [Pair a phone](#pair-a-phone)). Add
each public host name to DSH's `--trusted-host` list; requests to any other host are refused. If
DSH listens on a non-loopback address over plain http, every connector route answers 503
(`insecure-listener`).

Behind a tunnel, route both DSH's port and the approval port under one public host name, using path
routing.

## Pair a phone

The Fishball phone app connects to this DSH as its own agent, **Fishball Mobile**, with full power
like any other agent. **Nothing has to be set up**: press **Pair phone** in **Access tokens**, scan
the QR code with the app, done. (Design: docs/design/connector-mcp-qr/zero-config-pairing.md.)

**How the phone reaches this computer.** Pressing **Pair phone** opens a separate HTTPS listener
for the phone. It serves only `/api/agent/mcp`, `/api/agent/oauth/token` and the pairing exchange
`/api/agent/oauth/pair`; DSH's own pages are never on it. Its certificate is made by the connector
on first use; the QR carries the certificate key's fingerprint, and the app trusts only that key.
**Advanced → Phone → Connection** chooses the way:

- **Automatic** (default): the same Wi-Fi first (every IPv4 address of this computer is in the QR,
  and the app tries them all at once), the internet (Cloudflare tunnel) when that fails.
- **Same Wi-Fi**: the local network only. After a network change the app finds this computer
  again over mDNS (`_fishball._tcp`) without a new scan.
- **Internet**: through your Cloudflare named tunnel only; nothing listens on the LAN. It needs a
  one-time setup (below); until then **Internet** has no way to pair and **Automatic** means the same Wi-Fi.

**Firewall.** The first time the listener opens, macOS or Windows may ask whether to allow incoming
connections. If you deny it, the phone cannot reach this computer over Wi-Fi and the computer cannot
tell; allow the program in the firewall settings, or use **Internet** (no prompt).

**The QR** (`fishball://pair?v=2&id=…&eps=…&fp=…&code=…&n=…`) holds no long-lived credential:
only a one-time code that works once, for 5 minutes. The phone exchanges it, over the pinned TLS, for
its own token; only then is the token entry **Fishball Mobile** (tagged **Phone**) created. The
dialog follows the code and shows **Paired** with the agent's name (**Not you? Remove** deletes it at
once), or that the code expired. **Off** and **Delete** work as for every token; when no switched-on
phone token and no unused code is left, the phone listener closes.

**What the app does** (the contract for the app): parse the QR (refuse unless `v=2`); try every
`lan@ip:port` endpoint at once with TLS accepting only the key whose
`base64url(SHA-256(SubjectPublicKeyInfo))` equals `fp` (no CA or host name check), and a
`relay@<url>` one after 2 seconds; POST `client_id=<new id>&code=<code>` (form) to
`/api/agent/oauth/pair`. The answer (`no-store`) is a standard token response plus `client_id`,
`name`, `mcp_url` and `client_secret` (the long-term token, returned this once). Refusals:
400 `invalid_request` (no code), 401 `invalid_client` (no valid id), 400 `invalid_grant` (an
unknown, used or expired code, counted like a wrong token; or `id-taken`, not counted). From then
on it renews hourly with client credentials at `/api/agent/oauth/token` on the same listener, with
`resource` = the MCP URL of the endpoint in use, and sends no `Origin`. For `relay@wss://<host>` it
opens a WebSocket to `wss://<host>/v1/connect?id=<id>` (no `Origin`), runs the same pinned TLS
inside its binary messages, and sends `Host: <id>.fishball.invalid`.

### Internet through a Cloudflare tunnel

The phone reaches this computer from other networks through a Cloudflare **named** tunnel (free on
Cloudflare's Zero Trust free plan) on a domain you have on Cloudflare. A quick tunnel
(`trycloudflare.com`, no account) is not supported: its address changes every time cloudflared
starts, and a paired phone would lose this computer.

Cloudflare sees only encrypted bytes: the phone's TLS runs inside the WebSocket and is pinned to the
connector's own key, not to Cloudflare's certificate. The connector's tunnel origin listens on
`127.0.0.1` only (no firewall prompt) and accepts only `/v1/connect` with this DSH's instance id.

One-time setup, on the computer that runs DSH (`cloudflared` installed and logged in with
`cloudflared tunnel login` for your domain):

1. `cloudflared tunnel create fishball-phone`: writes `~/.cloudflared/<tunnel id>.json`. Use a tunnel
   of its own: two cloudflareds running one tunnel with different configs would share its traffic.
2. `cloudflared tunnel route dns fishball-phone phone.example.com`: the hostname, on your domain.
3. In **Advanced → Phone**: **Tunnel hostname** `phone.example.com`, **Tunnel credentials file**
   `~/.cloudflared/<tunnel id>.json`, **Connection** Automatic (or Internet).
4. Press **Pair phone**: the QR now also lists `relay@wss://phone.example.com`, and the card shows
   "Cloudflare tunnel connected" once cloudflared is up.

The connector runs `cloudflared tunnel run` itself with a generated config; your
`~/.cloudflared/config.yml` and your other tunnels are not touched. WebSockets must be enabled for
the zone (Cloudflare dashboard → Network → WebSockets; on by default).

The older route `/api/agent/oauth/ticket` and the **Public MCP URL** stay for a phone reaching
DSH's own listener through a Cloudflare tunnel; they are optional and no longer needed to pair.

## Session routing

- **An agent sees and operates only the sessions it manages.** It manages a session that it started
  with `session_start`, or one you handed to it with **Hand over** (see below).
  `sessions_list` omits every other session, and every session tool refuses one it does not manage.
- **The agent hears only what its own tool calls did not tell it.** When a managed session comes to a
  standstill (no running turn or subagent, nothing queued), the agent gets one `turn-finished` with
  the session's final reply (cut to 4 KB) or the reason it stopped. Background jobs can keep running.
  Nothing is sent when the agent stopped the session itself, and no event repeats the agent's own
  answer or the session's running state (the tools return it). For eligible turns, the event also
  carries turn-scoped `turnFinal` and `assignment` provenance. Consumers can check whether that
  proof is still current with `session_read` using `checkTurn: { assignmentId, turnSeq }` and
  setting `maxMessages` and `maxBytes` to zero; this returns `{ current }` without session history.
- **Offers from a managed session go to its agent.** The agent answers questions and plan reviews
  with `question_answer`, and permission offers with `approval_answer`. Offers wait without a timer
  or cap, whether or not the agent is connected. A standing grant (`grant` answer) allows matching
  calls later without asking again. Incomplete permission requests are always rejected before an offer.
- **Questions and plan reviews also open your card in the session, and the first answer counts.** If
  you answer first, the agent receives your answer as the outcome.
- **A permission request waits for the agent, and only the agent decides it.** The agent cannot
  hand it to you: when it wants your view, it asks you itself, in its own words, and then decides
  with `allow`, `grant` or `reject`. Your own prompt shows only when the session leaves the
  agent's management (or the connector stops).
- **An agent may allow a high-risk request.** Deciding when that is right is the agent's
  responsibility. Each `allow`, `grant` and `reject` names a non-empty `reason`, and `allow` and
  `grant` also name a `risk` (`low` or `high`). A high-risk allow covers that one call only, and
  DSH's log gets one line for it with the session, the tool, the request, the agent and its reason
  (a secret-looking value in the reason is masked there). A standing grant is always low risk
  (`grant-needs-low-risk`): it covers later calls nobody has seen, and a prefix grant covers longer
  commands too. The connector has no switch for high-risk allows (removed 2026-11-30; a stored
  `requests.allowHighRisk` is ignored); a managing agent may apply its own policy, and Fishball by
  default asks you before it allows a high-risk request. High-risk allows via `prompt_answer` follow the same rules.
- A session's management ends with `session_release` (the agent's own), **Take back** (yours), or
  when its token is switched off or deleted. Requests still waiting then go to you.
- Inside a managed session, the model has the tool `message_agent` for writing to its agent.
- Sessions nobody manages behave as plain DSH: their requests and questions go to you only.

## Hand over and Take back

The connector adds these to DSH's own session UI, with or without `dsh-connector-ui`:

- **Hand over to <agent>** in a session's header and in its sidebar row menu, for every enabled,
  paired token entry, online or not, each with a green (online) or red (offline) light. With more
  than one agent, the header shows a **Handover to…** menu. A dialog takes an optional note. The
  dialog hands over to the agent you picked; if that agent renames itself while the dialog is open,
  the title shows its new name.
- Agent names are unique per connector, ignoring letter case. A second Fishball that asks for a
  name already in use (such as the default "Fishball") still pairs, without a name, and shows as
  **ID:** and its id until it gets a free name.
- **Managed by <agent>** beside a managed session's title, and **Take back** in its header and row
  menu.
- Fishball's V1 fish (body in the text colour, magenta eye; dsh-fishball v0.1.0's mark) in a
  managed session's sidebar row, in every row state: in the leading cell while the row is idle,
  after the time label while DSH's own dot takes that cell (running, subagents running, waiting
  for an answer, a finished turn not yet viewed). It flips exactly while DSH's own dot in that row
  spins (the session's turn or one of its subagents running), and holds still when motion is reduced.
- An agent without a name shows as **ID:** and its id. A subagent's header acts on its root session.

The words are in English and Chinese. Nothing shows while the connector row is not loaded.

Notes for maintainers (DESIGN.md §28, decided 2026-11-20):
- Its hooks, classes and ids are the connector's own: `data-dsh-connector-*` attributes, `dshc-*`
  classes, slot entries `dsh-connector-hand-over`, `dsh-connector-hand-over-notice` and
  `dsh-connector-managed`, and the dictionary `dsh-connector-marks`.
- DSH serves a package's images only from a built `./lib/assets/*` export, and this repository has
  no build step. So `client.marks.js` draws the row's fish inline (`FISH_MARK`, V1's FishMark
  restated). The approval page's icon stays `assets/connector-icon.svg`, restated in
  `src/mcp/oauth-web/page-theme.js` `MARK_SHAPE`: change those two together.
- `client.js` exports `ui`, the one home of the browser helpers over the UI backend (the snapshot
  stream, the POST helper, the value store). `dsh-connector-ui` lists `dsh-agent-connector` in its
  `dsh.client.external` and loads this entry before its shell, so a page opens one stream for both
  packages. If that load fails, `dsh-connector-ui` logs one warning and registers nothing, as it
  does without a local connector.

## MCP tools

| Group | Tools |
| --- | --- |
| Sessions | `sessions_list`, `workspaces_list`, `models_list`, `presets_list`, `session_start`, `session_message`, `session_redirect`, `session_stop`, `session_read`, `session_release` |
| Requests | `approvals_list`, `approval_answer`, `question_answer`, `prompts_list`, `prompt_answer` |
| Grants | `grants_list`, `grant_revoke` |
| Attachments | `attachment_put`, `attachment_read` |
| Events | `inbox_poll`, `inbox_ack` |
| Identity | `pair`, `set_name` |

`session_stop` (and the cancel part of `session_redirect`) stops the whole session: its running
turn, its running subagents and its running background jobs (`src/domain/tree-stop.js`), so the
session comes to a standstill and DSH's sidebar no longer shows it busy. A manager's stop still
reports no `turn-finished`; the settlement notices of the stopped work wake nothing.

`sessions_list` returns only the sessions the agent manages, each with its id, title, `workspaceId`
(null when ungrouped), whether its own turn is running or waiting on a request, and how many of its
direct subagents are running (`runningSubagents`). `workspaces_list` returns
every registered workspace (`workspaceId`, title, absolute path, and whether the directory exists
now), so an agent can pass a valid `folder` to `session_start` and name a session's workspace.
`models_list` returns the models DSH's live catalog offers now, each with the exact
`provider/model` string `session_start`'s `model` takes and the `reasoningEffort` values it
accepts, plus the default model and any provider whose catalog could not be read.
`presets_list` returns DSH's agent presets: each `id` (what `session_start`'s optional `preset`
takes), its name and description when it has them, whether it is the default and usable now, and the
plugins it composes. A preset sets a session's persona, tools, prompt sections and skills, not its
model, so an explicit `model` and `reasoningEffort` still apply. An unknown or unusable `preset` is
`invalid-arguments`, its message listing the usable ids, and no session is created. Without DSH's
preset roster the list is empty and any `preset` is refused. If DSH cannot read its roster at that
moment, `presets_list` and a `session_start` that names a `preset` both answer `feature-off`.

Other plugins in the same DSH can add tools and events through the contribution service. Their
names are `<namespace>.<tool>`, and they are listed after the connector's own tools.
[`./tools`](<tools/README.md>) describes the contribution interface, and
[`./mcp-schema`](<mcp-schema/README.md>) the full contract: schemas, events, codes and limits. Both
are the maintainers' contract notes, with the history of each decision; this README is the
user-facing description.

## Structure

```
packages/dsh-connector/
  index.js           the dsh-connector row; composes src/wire/
  client.js          browser half: the settings page, loads client.marks.js and client.amenities.js, exports `ui`
  client.marks.js    Hand over / Take back, "Managed by", the managed row mark
  client.amenities.js  the adapter's and Watchdog's settings pages (Configure and Fishball settings card)
  cordis.patch.yml   inserts the dsh-connector and dsh-connector-ui rows, then the members'
                     dsh-connector-adapter, preset-watchdog and dsh-connector-watchdog rows
  src/               host code (table below)
  mcp-schema/        ./mcp-schema: the K1 contract (schemas, events, codes, limits)
  tools/             ./tools: the K2 contribution contract and defineTool
  host-services/     the K3 host-only service types (*.d.ts)
  ui/                the dsh-connector-ui component (see its README)
  assets/  locale/   the icon; the Plugins page titles
  tests/             the package's suites
```

| `src/` folder | What it holds |
| --- | --- |
| `wire/` | The row's composition: domain, mailbox and session source wired together. |
| `mcp/http/` | The MCP endpoint, the request gate, the listen streams. |
| `mcp/oauth/` | The authorization server: token store, token endpoint, client credentials, bearer verifier, failure limiter. |
| `mcp/oauth-web/` | The approval listener and page, CIMD, PKCE, the `authorization_code` and `refresh_token` grants. |
| `mcp/tools/` | The core MCP tools and their dispatch. |
| `domain/` | What the session tools do: approvals, questions, prompts, grants, attachments, tree stop. |
| `tokens/` | The token entries. |
| `pairs/` | The pair store: agent ids and names. |
| `mailbox/` | Each agent's mailbox. |
| `routing/` | Managed state, the router, the offer ledger. |
| `handover/` | The `dshConnectorHandover` service. |
| `hosted/` | The `dshConnectorTokens` service: hosted tokens and succession. |
| `revocation/` | What switching off or deleting a token entry does. |
| `delegates/` | Permission delegates of managed sessions (`dshConnectorSessions.delegates`). |
| `contrib/` | The contribution service `dshConnectorTools`. |
| `ui/` | The UI backend `dshConnectorUi` that `client.marks.js` and `dsh-connector-ui` draw from. |
| `settings/`, `settings-page/` | The settings schema; the host half of the settings page. |
| `schema-value/` | The one JSON Schema value check. |

Files directly in `src/` are shared helpers: config, constants, errors, the model catalog and
selection, session facts, the serial chain, text helpers.

## Testing

```bash
npm test --workspace dsh-agent-connector
```

This runs the suites below and the suites of the UI component in [`ui/tests/`](<ui/README.md#testing>),
on the current DSH. Each folder has one `*.test.mjs` entry. See
[the testing guide](<../../docs/testing/README.md>) for options and the release run.

| `tests/` folder | What it checks |
| --- | --- |
| `contract/k1-mcp-schema` | K1: the frozen values of `./mcp-schema` (tool names and schemas, result envelope, refusal codes, event types, OAuth metadata, limits) and its K1b/K1c amendments. |
| `contract/k1d-amendments` | K1d: the amendments to K1 and `host-services/tokens.d.ts` (token reveal, page id, `Mailbox.transfer`, `SettingsWriter`, `SessionNotes`). |
| `contract/k2-tools` | K2: the frozen values of `./tools` (apiVersion, signatures, codes, `defineTool`). |
| `contract/k3-host-services` | K3: the host-only service contracts, cross-checked against a copy of fishball-core's contracts (`fixtures-fishball-core/`). |
| `contrib` | The contribution service: registration, namespaces, limits, `emit`, calls. |
| `delegates` | Permission delegates: the step before a managed session's request goes to its manager. |
| `hosted` | `dshConnectorTokens` (`createHosted`, `entryState`, `retire`), succession, `Mailbox.transfer`. |
| `instance-ext` | The W0 MCP use cases, registered as `todo` rows ([use cases](<../../docs/test-design/instance-ext-w0-mcp-use-cases.md>)). |
| `interactions` | Managed sessions on a real booted DSH: approvals, questions, prompts, grants, messaging, restart, delegates, `session_start`. |
| `mailbox` | The mailbox module over real DSH storage. |
| `marks` | Hand over / Take back, "Managed by" and the managed row mark (`client.marks.js`). |
| `mcp-http` | The MCP route: check order, Host and Origin, bearer 401s, body and in-flight limits, listen streams. |
| `mcp-tools` | The core MCP tools: result envelope, closed inputs, refusals for sessions another agent manages. |
| `oauth` | Token store, failure limiter, bearer verifier, token endpoint, `client_credentials`, metadata documents. |
| `oauth-web` | The approval listener and page, CIMD, PKCE, `authorization_code` and `refresh_token`, the page id. |
| `pairs` | The pair store, `pair` and `set_name`, names and ids. |
| `report` | `turn-finished` without waiting for background jobs, plus turn-scoped final text and its provenance. |
| `revocation` | Routing's `endPrincipal` and `Mailbox.retire` misuse. |
| `routing` | Managed state, the router, `message_agent`, the offer ledger, the hand-over service. |
| `schema-value` | `validateValue(schema, value)` against DSH's own JSON Schema check. |
| `settings-page` | The settings page (`client.js`) and its routes: create a token and show it once. |
| `tokens` | The token registry: create, reveal, match, list saves. |
| `ui` | The UI backend: marks, Hand over targets and lights, attention latch, notify, owner-only routes, event stream, contributed tools. |
| `wire` | The row wired in a real DSH web profile: discovery, identity and the DSH name ([MULTI-2](<tests/wire/README-MULTI-2.md>)); `wire/review` holds the review regressions. |

Behaviour across packages is tested in the integration packages:
[`connector-watchdog`](<../../integration/connector-watchdog/README.md>) (Watchdog beside the
connector in one DSH) and [`package-icons`](<../../integration/package-icons/README.md>) (the
connector's icon is the reference the other icons are checked against). They run before a release.

## Licence

MIT. See `LICENSE` and `THIRD_PARTY_NOTICES.md`.
