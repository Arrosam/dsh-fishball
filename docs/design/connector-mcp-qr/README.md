# Connector MCP exposure and QR phone pairing — design (M3)

> **给 owner 的说明**
> 1. 7 个问题你都已回答（决策卡 question-882e936b），记录在 §9 “Decisions made”；正文已按你的答案改写，覆盖了草稿里的推荐方案。
> 2. **隧道由 connector 自己启动和看管**（`cloudflared`）：打开 **Pair phone** 或已有手机令牌时启动，崩溃自动重启，没有手机需要时停止。Cloudflare 凭据文件的位置写在 connector 设置里（不进仓库）。见 §3。
> 3. **二维码里就是 connector 的连接 token + 公网隧道 URL**，不过期；一个 token 一个二维码；扫码并连上就算配对，之后这个 token 只认这台手机；在设置里 Off / Delete 就作废。**安全后果**：被拍下的二维码在撤销前等于一把完整权限的钥匙——你已接受（§6.1）。
> 4. 不做 Cloudflare Access 旁路；隧道只是普通 HTTPS，只放行 `/api/agent/*` 的几条路径，靠 connector 自己的 OAuth 和限流保护。
> 5. M3 = P1–P3，用 curl 模拟手机验收；P4（真机/模拟器端到端）移到 App 里程碑。

> **Superseded in part (2026-12-10):** pairing is now zero-config — LAN direct + relay, QR v2, Pair phone always enabled. See [zero-config-pairing.md](<zero-config-pairing.md>); it replaces §3.3's gate and §5's QR format here.

Status: **owner decisions recorded 2026-12-09 (card question-882e936b); P1–P3 implemented on this branch.** Branch `design/connector-mcp-qr` from local `staging` 811673c6.
Procedure: the standard feature procedure (design → owner decisions → phases, each with black-box tests by a separate subagent, an independent review and a local commit).
Clickable mockup: [mockup/index.html](<mockup/index.html>) (screenshots in [mockup/screens/](<mockup/screens/>)). The mockup predates the decisions: its countdown, "expired" and "New code" states are obsolete (§4.1 is authoritative).

Inputs this builds on:

- [connector README](<../../../dsh-connector/packages/dsh-connector/README.md>) ("What it serves", "Tokens", "Connect an agent", "Plain http only on loopback");
- the phone-manager research `.runtime/spikes/mobile-app-research/PHONE-AS-MANAGER.md` §2.3, §3 (QR v1/v2, Q3, Q4, Q8);
- the phone app design `docs/design/mobile-app/README.md` on branch `design/mobile-app` (not merged).

---

## 1. Goal and non-goals

**Goal.** The owner opens the connector's settings on the computer, presses **Pair phone**, and scans the QR with the Fishball phone app. The app then talks to the main DSH's connector over the internet, through a Cloudflare tunnel the connector runs itself, as its own agent named **Fishball Mobile**, with full power (Q7).

**Non-goals.**

- The phone app itself (scanner, Keystore, manager loop). This milestone delivers the computer side and a written contract the app follows (§5.4).
- Creating the Cloudflare tunnel, its DNS route or the Cloudflare account login: one-time owner setup with `cloudflared` (§3.2). The connector *runs* the tunnel; it does not *create* it.
- Changing the Fishball child's `fb.areel.org` edge. That edge serves the *Fishball web page* with the owner cookie; the phone app is an *MCP agent* of the *main* DSH. Different doors (research §3.4).
- Cloudflare Access in front of the phone's paths (Q2).
- Push / wake-up (FCM) and `session_set_model`. Later milestones.
- P4, the end-to-end run with a scanning app (Q6): moved to the App milestone.

---

## 2. What exists today (facts, with sources)

| Fact | Source |
|---|---|
| The connector serves MCP over **Streamable HTTP** at `/api/agent/mcp` on DSH's own web listener, protocol revision `2026-07-28` only. No stdio transport | README "What it serves"; `mcp-schema/constants.js` `PATHS` |
| OAuth 2.1 authorization server at `/api/agent/oauth`; token endpoint `/api/agent/oauth/token`; RFC 9728 and RFC 8414 metadata under `/.well-known/…` | same |
| **Machine clients** use `client_credentials`: client id = the agent's own id (1–64 of `[A-Za-z0-9_-]`), secret = the `dsht_…` token, `resource` = the MCP URL. First access token is pair-only; one `pair` call binds the id; access tokens last 1 h, no refresh token | README "Connect an agent"; `src/mcp/oauth/client-credentials.js` |
| Once an entry is paired, its token presented with any other client id gets only a pair-only token (`id-mismatch`) and `pair` answers `already-paired`: "a token serves one agent" | `src/pairs/power.js`; README "Tokens" |
| Any request with an `Origin` header is refused. A native app sends none; a PWA/WebView cannot use this door | README "What it serves" |
| The issuer, the canonical MCP URI and the access token's audience are built from the request's **`Host`** (never a forwarded header). A non-loopback host is taken as `https:` | `src/mcp/oauth/origin.js` |
| A non-loopback `Host` must be in DSH's `--trusted-host` list, else refused | README "Plain http only on loopback"; `src/mcp/http/gate.js` |
| Before M3 the connector had no tunnel feature of its own | README (before this branch) |
| Token values are generated only by the connector, shown once, stored only as a SHA-256 digest. Off / Delete revoke (generation bump) and return the agent's sessions to the owner | `src/tokens/registry.js`; README "Tokens" |
| The token endpoint has a per-address refusal ceiling and the shared failure limiter, tuned for "everyone behind a tunnel shares one address" (security review 2026-12-08 F1) | `src/mcp/oauth/token-endpoint.js` |
| Agent names are unique per connector, case-insensitive; a clashing `pair({name})` still pairs and gets a generated readable name | README "Hand over"; `src/pairs/names.js` |

---

## 3. MCP exposure: how the phone reaches the connector

### 3.1 Transport decision

**Streamable HTTP, the endpoint that already exists.** stdio needs the client to spawn the server (impossible from a phone); the legacy HTTP+SSE transport is not offered. The phone sees exactly the tool list any agent sees and only the sessions it manages.

### 3.2 The public route: a tunnel the connector supervises (Q1)

```mermaid
flowchart LR
  Phone["Fishball phone app<br/>(native, no Origin)"] -- "HTTPS<br/>Host: dsh.areel.org" --> CF["Cloudflare edge"]
  CF --> Tun["cloudflared<br/>(child process of the connector)"]
  Tun -- "http://127.0.0.1:&lt;DSH port&gt;<br/>Host preserved, phone paths only" --> DSH["Main DSH web listener"]
  DSH --> Conn["dsh-agent-connector<br/>/api/agent/*"]
```

**One-time owner setup** (documented in the connector README "Pair a phone"; the connector never logs in to Cloudflare):

1. `cloudflared tunnel login`, `cloudflared tunnel create <name>` (writes `~/.cloudflared/<tunnel-id>.json`), `cloudflared tunnel route dns <name> <public host>`.
2. Start DSH with `--trusted-host <public host>`.
3. In the connector's settings, **Advanced → Phone**: **Public MCP URL** `https://<public host>/api/agent/mcp` and **Tunnel credentials file** (the JSON path from step 1). **cloudflared** (the program) is optional: empty runs `cloudflared` from `PATH`.

**Where the Cloudflare credentials live.** The connector's settings (DSH profile, never a repository file) hold only the *location* of the credentials file `cloudflared tunnel create` wrote; the tunnel secret stays in that file (`~/.cloudflared`, outside every repository) and never enters DSH's settings document, the settings page, logs or the QR. The connector reads only its `TunnelID` field.

**The published hostname** is the Public MCP URL's host. The connector writes a private, generated `cloudflared` config (a fresh `0700` temporary folder, file `0600`, removed when the tunnel stops) whose ingress publishes **only** the phone's paths on that host, everything else 404 — so DSH's web UI and the approval port are never on the public host:

| Path (exact) | Why |
|---|---|
| `/api/agent/mcp` | MCP |
| `/api/agent/oauth/token` | hourly `client_credentials` renewal |
| `/api/agent/oauth/ticket` | QR redemption (§5.3) |
| `/.well-known/oauth-protected-resource/api/agent/mcp` | RFC 9728 metadata |
| `/.well-known/oauth-authorization-server/api/agent/oauth` | RFC 8414 metadata |

**Encoded paths (review, confirmed in the 2026-12-09 acceptance).** cloudflared matches the path rule on the *decoded* path, so a percent-encoded form of a phone path (`/api/agent%2Fmcp`, `/api/agent/oauth%2Fticket`, `/api/%61gent/mcp`) passes the tunnel and reaches DSH with its raw path. There no connector route matches (DSH's fetch registry is exact-path), so DSH's own `/api` sign-in wall answers `401 unauthorized`, as for any unknown `/api` route; forms outside `/api/` (`/api%2Fagent%2Fmcp`, `/.well-known%2F…`) get DSH's static 404/405. Nothing beyond the five routes is served; the acceptance script checks these forms.

The origin service is DSH's own listener (its bound address, `127.0.0.1` for a wildcard bind; `https` with `noTLSVerify` on that loopback hop when DSH itself serves TLS). `cloudflared` forwards the public `Host` unchanged (no `httpHostHeader`), which the audience check and `--trusted-host` both need.

**Lifecycle** (`src/phone/tunnel.js`):

| Event | Behaviour |
|---|---|
| *Wanted* | Public MCP URL valid **and** credentials file set **and** at least one **enabled phone entry** exists (an entry made by **Pair phone**, scanned or not yet scanned: the QR has no expiry, so an unscanned code still needs the tunnel). Opening **Pair phone** makes such an entry, so it starts the tunnel; setting the Public MCP URL while phone entries exist starts it too |
| Start | Read the credentials file's `TunnelID`, write the generated config, spawn `cloudflared tunnel --no-autoupdate --grace-period 3s --config <file> run <TunnelID>`. State `starting` → `connected` once cloudflared reports a registered connection |
| Crash / exit while wanted | State `restarting`; restart after 1 s, doubling to at most 60 s; the delay resets once a run stayed up 60 s. A failed start (program missing, credentials unreadable) is `failed` with a reason code and retried on the same schedule |
| Settings change while running | Stop and start with the new values |
| No longer wanted (last phone entry switched off or deleted, URL or credentials cleared) | Stop: `SIGTERM`, `SIGKILL` after 5 s; the generated config is removed. State `off` |
| Connector unload / DSH stop | Stop as above. A DSH process that exits without unloading the connector kills cloudflared synchronously on its way out; a `SIGKILL`ed DSH runs no code, so then cloudflared is left running (documented) |

The settings page shows the state (`off`, `starting`, `connected`, `restarting`, `failed` + reason) in the Phone card and in the pair dialog. cloudflared's output is read only for the connection line; it is never logged.

### 3.3 Settings: the **Phone** card

| Setting (config path) | Rule |
|---|---|
| **Public MCP URL** (`phone.publicMcpUrl`) | Empty (default) or an absolute `https:` URL whose path is exactly `/api/agent/mcp`, no query, no fragment, no userinfo. Anything else is shown invalid and counts as empty |
| **Tunnel credentials file** (`phone.tunnelCredentialsFile`) | Path of the cloudflared credentials JSON. Empty = no tunnel |
| **cloudflared** (`phone.cloudflared`) | Optional program path; empty = `cloudflared` on `PATH` |

The card shows whether the host is in DSH's trusted hosts — by the same matcher the gate uses (`gate.js` `hostTrust`), so page and gate cannot disagree — and the tunnel state. **Pair phone** is enabled only when the URL is valid, its host is trusted and a credentials file is set; otherwise it is disabled with the reason. The connector never calls its own public URL.

---

## 4. The pairing flow

### 4.1 Owner's view

1. Settings → Connector → **Access tokens**: a **Pair phone** button beside **New token** (disabled with the reason when §3.3's conditions are not met).
2. Pressing it creates a new token entry labelled **Fishball Mobile**, marked *phone*, and opens a dialog with its QR, the host it points to, this DSH's name and the tunnel state. One press = one token = one QR (Q4).
3. When the phone redeems the code, the dialog switches to **"Paired: <agent name>"** with **Done** and **Not you? Remove** (deletes the entry at once).
4. **Close** before scanning leaves the entry in the list under *Never paired* with a **Phone** tag. Its QR cannot be shown again (token values are stored as digests only); the code keeps working until the entry is switched off or deleted (no expiry, Q4). Delete it and press **Pair phone** again for a new code.
5. Phone entries are switched off or deleted the usual way (Q7). There is no separate "unpair but keep the token": **Delete** removes the token and its pairing together, so a phone deleted in settings needs a new QR.

### 4.2 Sequence

```mermaid
sequenceDiagram
  autonumber
  participant O as Owner (settings page)
  participant C as Connector (main DSH)
  participant T as cloudflared (child)
  participant P as Phone app
  O->>C: POST /api/dsh-connector/phone/pair (owner-only, same origin)
  C->>C: tokens.createPhone() → entry "Fishball Mobile" (phone) + dsht_ value
  C->>T: tunnel wanted → start / keep running
  C-->>O: {entryKey, svg, host, dshName, payload} (no-store)
  P->>P: scan → parse v=1, check https + path → "Pair with <n> at <host>?"
  P->>P: generate agent id fbm-<random> (kept for life)
  P->>C: POST /api/agent/oauth/ticket client_id + client_secret (= t) (no Origin, via tunnel)
  C->>C: match token → phone entry, unpaired (or paired to this id) → pair(id, "Fishball Mobile")
  C-->>P: {access_token, token_type, expires_in, scope: agent, client_id, name, mcp_url}
  O->>O: state poll: entry paired → "Paired: <name>"
  P->>P: keep t in the Keystore (it is the client secret)
  P->>C: MCP initialize + sessions_list (Bearer)
  Note over P,C: every hour: client_credentials(client_id, t, resource) at /api/agent/oauth/token
```

---

## 5. The QR "ticket": token + URL (Q4)

### 5.1 What it is

- The QR carries the entry's **real `dsht_` token** and the **Public MCP URL**. Nothing is kept besides the usual token entry (digest only); there is no separate ticket store, no expiry, no "one open ticket" rule.
- **One token = one QR**: each **Pair phone** press makes a new entry. The value is returned once, to the dialog, and cannot be shown again.
- **One-shot by pairing**: the first client id that redeems (or pairs through `client_credentials` + `pair`) binds the entry. The token then serves only that phone: another id is refused at the redemption endpoint and gets only pair-only tokens at the token endpoint (the existing rule). It stays so until the owner deletes the entry.
- **Revocation** is the token's: **Off** / **Delete** invalidate the QR and the phone at once (generation bump, live streams end, sessions return to the owner).

### 5.2 The QR payload

```
fishball://pair?v=1&mcp=https%3A%2F%2Fdsh.areel.org%2Fapi%2Fagent%2Fmcp&t=dsht_…&n=Studio%20DSH
```

| Field | Meaning |
|---|---|
| scheme `fishball://pair` | Deep link into the app from the system camera; not `https`, so a camera that opens a browser never puts the token in browser history |
| `v` | Payload version (`1`); the app refuses versions it does not know |
| `mcp` | The Public MCP URL. The redemption endpoint is `<origin>/api/agent/oauth/ticket` |
| `t` | The `dsht_` token |
| `n` | The DSH name (the base name the approval page shows), display only |

Drawn by the npm package **`qrcode`** (Q5) on the connector side as an SVG string (error correction M), so the browser chunk needs no dependency.

### 5.3 Redemption endpoint

`POST /api/agent/oauth/ticket` on DSH's web listener, `application/x-www-form-urlencoded`, served by the token endpoint's own pipeline (gate, query-secret refusal, form cap, repeated-parameter refusal, client authentication, address ceiling, failure limiter, granted-per-key limit, per-key queue): one implementation, two routes. Not an OAuth grant and not in the metadata, so stock MCP clients never try it.

| Step | Rule |
|---|---|
| Gate | As the token endpoint: method POST (405 otherwise), `Host` trusted, **`Origin` refused** (403), insecure listener 503 |
| Client authentication | `client_id` + `client_secret` (form) or HTTP Basic, as the token endpoint; no secret → 401 `invalid_client` (uncounted) |
| Token matches no enabled entry, id not an agent id, entry not a **phone** entry, or entry already paired to **another** id | One answer for all: 401 `invalid_client`, **counted** toward the failure limiter (a guess is a credential guess; the answer never tells which) |
| Entry paired to **this** id | Idempotent success (a retry after a lost response) |
| Unpaired phone entry | Bind the id as a **machine** pair (`client_credentials` keeps working), requesting the name **Fishball Mobile** (a clash follows the existing rule: a generated readable name; the app may `set_name`) |
| Success | 200, `Cache-Control: no-store`: the standard token fields (`access_token`, `token_type`, `expires_in`, `scope: agent`) plus `client_id`, `name`, `mcp_url`. The access token is issued exactly as `client_credentials` issues one (audience = this host's MCP URL) |
| Logs | none with the token, the id or the access token |

### 5.4 Contract for the phone app (what the App milestone implements)

1. Parse the QR; refuse unless `v=1` and `mcp` is `https:` with path `/api/agent/mcp`.
2. Confirm with the user: "Pair with <n> at <host>?".
3. Generate `fbm-<random>` once; POST it with `t` to the redemption endpoint; on success keep `t` in the Keystore.
4. Use the returned access token; renew hourly with `client_credentials` (`client_id`, `t`, `resource` = `mcp`); send no `Origin`.
5. On 401 `invalid_client` at renewal: the entry was switched off or deleted → show "Unpaired on the computer" and offer to scan again.

---

## 6. Security

### 6.1 The QR is a full-power credential (accepted by the owner)

| Threat | Exposure | Mitigation |
|---|---|---|
| **Someone photographs the QR** | **Until the entry is switched off or deleted**, the photo is a full-power credential: whoever redeems it first pairs a device with full manager rights over the sessions it is handed or starts (Q7). Once the owner's phone has paired, the photo only yields pair-only tokens and `already-paired` (the token is bound to the phone's id), but it remains the phone's renewal secret, and any knowledge of the phone's id plus the photo would renew as the phone | Owner-accepted (Q4). The dialog flips to "Paired: <name>" so a stranger's redemption is visible, with **Not you? Remove**; the Tokens list shows every phone entry; **Off** / **Delete** revoke at once |
| Token guessing | 256-bit value; failures counted by the failure limiter and the address ceiling | Same limits as token guesses |
| Token at rest on the computer | Digest only (unchanged) | — |
| Leaked phone secret later | Full manager rights until revoked | Per-phone entry → **Off** / **Delete** |
| Minting via MCP | — | No MCP tool creates phone entries (Q3): only the owner-only settings dialog |
| Public surface | Only the five phone paths on the tunnel host; DSH's UI, every other `/api` route and the approval port are not routed (§3.2) | Generated ingress; plus `--trusted-host` and the `Origin` refusal |

### 6.2 No Cloudflare Access (Q2)

The tunnel is plain HTTPS in front of the phone paths. Protection is the connector's own: OAuth (token + id), the failure limiter, the per-address refusal ceiling, the per-key grant limit and the MCP endpoint's per-entry limits, all designed for one shared tunnel address. No Access token is entered in the app or carried in the QR.

### 6.3 What does not change

The approval page, the child's `fb.areel.org` edge and its owner token, the hosted Fishball's token, and every existing token are untouched. With no phone entry the tunnel never runs; with the Phone settings empty the connector behaves as before (the redemption route then refuses every request, as no phone entry exists).

---

## 7. Components and code touch points

| Piece | Where |
|---|---|
| Phone settings (`phone.*`), Public MCP URL rule | `src/settings/`, `src/phone/public-url.js` |
| Host trust shared by gate and page | `src/mcp/http/gate.js` `hostTrust` |
| Tunnel supervisor | `src/phone/tunnel.js` (spawn, clock and file system injected) |
| Phone entry marker and create | `src/tokens/registry.js` (`createPhone`, record field `phone`, optional so older records stay valid) |
| QR payload and SVG | `src/phone/qr.js` (`qrcode`) |
| Redemption | `src/phone/redeem.js` (handler) + `src/mcp/oauth/token-endpoint.js` `formRoute` (the shared pipeline) |
| Owner-only route `/api/dsh-connector/phone/pair`, state `phone` | `src/settings-page/`, `src/wire/index.js` |
| **Pair phone** dialog, **Phone** tag, **Phone** card (en/zh) | `client.js`, `client.settings-kit.js` |
| Contract rows: `PATHS.ticket`, `REQUEST_GATE.routes.token` | `mcp-schema/constants.js` + README (amendment) |
| README "Pair a phone" | connector README |

### Phases

| Phase | Content | Done when |
|---|---|---|
| P1 | Phone settings + Public MCP URL rule + trusted-host check + tunnel supervisor + README | Black-box tests (lifecycle, restart backoff, stop, config) |
| P2 | Phone entries + QR + redemption route + contract rows | Black-box tests (redeem, idempotent retry, second id refused, uniform refusal, Origin refused, revocation); curl acceptance script |
| P3 | Pair phone dialog + Phone tag + Phone card (en/zh) | UI tests |
| ~~P4~~ | moved to the App milestone (Q6) | — |

Curl acceptance (a "phone" without a camera): [acceptance/phone-curl.sh](<acceptance/phone-curl.sh>).

**Acceptance run 2026-12-09** (lab slot dev-2, fbc3aaf0; evidence `DSH-TestLab/evidence/dev-2/20261209T022500Z-fbc3aaf0-m3-acceptance/`): passed over the public internet through a Cloudflare *quick* tunnel (`trycloudflare.com`, no account or DNS change, owner's choice) running the connector's generated ingress, with DSH started with `--trusted-host <quick host>`; the QR was decoded from the dialog's SVG. The connector's own supervised cloudflared ran with dummy credentials, so its spawn, restart, generated config and stop were observed but it never connected. **Not yet verified:** the named-tunnel hop (`cloudflared tunnel run <id>` with real credentials), the `connected` state and a crash restart of a connected run.

---

## 8. Alternatives considered

| Alternative | Outcome |
|---|---|
| QR with a one-time ticket that holds nothing reusable (the draft) | Not chosen by the owner (Q4): the QR carries the token itself |
| Owner-run tunnel; connector only knows the URL (the draft's Q1 A) | Not chosen (Q1): the connector supervises `cloudflared` |
| Remotely managed tunnel (`cloudflared tunnel run --token`) | Its ingress comes from the Cloudflare dashboard, so the connector could not limit the public host to the phone paths; a locally managed tunnel with a generated config can |
| Store the tunnel secret itself in the connector's settings | It would show in DSH's settings document and forms; the settings hold the file's location only |
| Hand-written QR encoder | Not chosen (Q5): npm `qrcode` |
| A restricted power level for phones | Not chosen (Q7): full power |

---

## 9. Decisions made

The owner answered all seven decision cards (question-882e936b, 2026-12-09). These override the draft's recommendations.

| # | Question | Decision |
|---|---|---|
| **Q1** | Where does the public URL come from? | **The connector itself starts and supervises `cloudflared`** (not owner-run): start on demand (when **Pair phone** opens or the Public MCP URL is set), supervise, restart on crash, stop when no paired phone needs it; Cloudflare credentials referenced from the connector config, never committed; the published hostname is the Public MCP URL's host (§3.2) |
| **Q2** | Cloudflare Access for the phone? | **No separate Access bypass.** The phone pairs by id + token, the connector's existing connection method; once the scan completes, the phone app is bound to that connection and the token stops working for anyone else. No Access token in the app; the tunnel is plain HTTPS in front of `/api/agent/*`, protected by the connector's own OAuth and rate limits (§6.2) |
| **Q3** | Who can create a QR? | **Only the settings page's Pair phone dialog** (no MCP tool) |
| **Q4** | Ticket rules | **The QR contains the connector's connection token and the public tunnel URL. No expiry. One token = one QR. Revoking the token invalidates it. Scanning + connecting = paired. The token is one-shot unless the owner deletes the pairing in settings.** (The draft's 5-minute, single-open, digest-only ticket is dropped.) |
| **Q5** | QR encoder | **The npm package `qrcode`** |
| **Q6** | Where does M3 end? | **P1–P3**, accepted with curl simulating the phone; **P4 moves to the App milestone** |
| **Q7** | Phone power | **Full power, same as other agents**; each phone can be switched off or deleted individually |

**Security consequence of Q4, stated plainly (accepted by the owner):** a photographed QR is a full-power credential until its entry is switched off or deleted. Before the owner's phone pairs, anyone holding the photo can pair their own device with full manager rights; after it pairs, the photo is still the phone's renewal secret. The only defences are noticing ("Paired: <name>" in the dialog, the Tokens list) and revoking (Off / Delete).

Implementation notes on the decisions (not new rules): "deletes the pairing in settings" is the existing **Delete**, which removes token and pairing together, so a re-pair needs a new QR; a closed dialog's QR cannot be shown again because token values are stored as digests only; the draft's `device_label` field was dropped (the app can `set_name`).

---

## 10. Repository changes

- This doc records the owner's answers; [DESIGN.md](<../../../dsh-fishball/DESIGN.md>) is unaffected in code (the phone is a second agent beside the hosted child).
- Connector code and README per §7; `mcp-schema` amendment rows; new black-box suites for the phone module and the redemption route.
