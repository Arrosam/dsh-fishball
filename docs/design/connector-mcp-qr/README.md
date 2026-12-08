# Connector MCP exposure and one-time QR pairing — design draft (M3)

> **给 owner 的说明（先批设计，再开发）**
> 1. **MCP 传输不用新做**：connector 已经在主 DSH 的 web 端口上提供 **Streamable HTTP** MCP（`/api/agent/mcp`，协议 `2026-07-28`，Bearer + OAuth）。手机 App 是原生客户端，正好适用（它拒绝带 `Origin` 的请求，只挡网页/WebView）。stdio 不适用：手机无法启动电脑上的进程。
> 2. **要新做的只有三件事**：connector 设置里的 **Public MCP URL**（公网地址，二维码用它）；**一次性配对票据**（5 分钟、只能用一次、只存在内存里，不含任何可重复使用的东西）；设置页 **Tokens** 卡里的 **Pair phone** 对话框（显示二维码、倒计时、配对结果）。
> 3. **重要的事实出入**：staging 上 connector **没有**打开 Cloudflare 隧道的功能（connector README 原话："The connector has no tunnel feature of its own"），我在所有本地分支里也没找到。之前的决定（研究报告 Q3）是**你自己运行**的隧道主机名（如 `dsh.areel.org`）+ Cloudflare Access。本设计按这个来：connector 只**知道**公网 URL，不**开**隧道。见 Q1。
> 4. 手机扫码后用票据换到一个**新的、只属于这台手机**的 token 条目（"Fishball Mobile · <设备>"），并以 **Fishball Mobile** 配对。撤销就是现有的 Off / Delete。
> 5. 需要你回答的问题见 §9（Q1–Q7），每题已作为决策卡片单独发给你；Q6、Q7 是复审时新发现的。

Status: **draft, waiting for the owner's approval. No product code.** Branch `design/connector-mcp-qr` from local `staging` 811673c6 (the brief named 09912737; `staging` fast-forwarded to 811673c6 with `fishball-identity-name` before this branch was cut, and nothing in that merge touches this design).
Procedure: the standard feature procedure (design first → owner approval → phases, each with black-box tests by a separate subagent, an independent review and a local commit).
Clickable mockup: [mockup/index.html](<mockup/index.html>) (screenshots in [mockup/screens/](<mockup/screens/>)).

Inputs this builds on:

- [connector README](<../../../dsh-connector/packages/dsh-connector/README.md>) ("What it serves", "Tokens", "Connect an agent", "Plain http only on loopback");
- the phone-manager research `.runtime/spikes/mobile-app-research/PHONE-AS-MANAGER.md` §2.3, §3 (QR v1/v2, Q3, Q4, Q8);
- the phone app design `docs/design/mobile-app/README.md` on branch `design/mobile-app` (not merged).

---

## 1. Goal and non-goals

**Goal.** The owner opens the connector's settings on the computer, presses **Pair phone**, and scans the QR with the Fishball phone app. The app then talks to the main DSH's connector over the internet as its own agent named **Fishball Mobile**, with nothing reusable ever shown on the screen.

**Non-goals.**

- The phone app itself (scanner, Keystore, manager loop). This milestone delivers the computer side and a written contract the app follows (§5.4).
- Opening or supervising a tunnel from the connector (see Q1).
- Changing the Fishball child's `fb.areel.org` edge. That edge serves the *Fishball web page* with the owner cookie; the phone app is an *MCP agent* of the *main* DSH. Different doors (research §3.4).
- Push / wake-up (FCM) and `session_set_model`. Later milestones.

---

## 2. What exists today (facts, with sources)

| Fact | Source |
|---|---|
| The connector serves MCP over **Streamable HTTP** at `/api/agent/mcp` on DSH's own web listener, protocol revision `2026-07-28` only. No stdio transport | README "What it serves"; `mcp-schema/constants.js` `PATHS` |
| OAuth 2.1 authorization server at `/api/agent/oauth`; token endpoint `/api/agent/oauth/token`; RFC 9728 and RFC 8414 metadata under `/.well-known/…` | same |
| **Machine clients** use `client_credentials`: client id = the agent's own id (1–64 of `[A-Za-z0-9_-]`), secret = the `dsht_…` token, `resource` = the MCP URL. First access token is pair-only; one `pair` call binds the id; access tokens last 1 h, no refresh token | README "Connect an agent"; `src/mcp/oauth/client-credentials.js` |
| Any request with an `Origin` header is refused. A native app sends none; a PWA/WebView cannot use this door | README "What it serves" |
| The issuer, the canonical MCP URI and the access token's audience are built from the request's **`Host`** (never a forwarded header). A non-loopback host is taken as `https:` (reached only through the user's TLS tunnel) | `src/mcp/oauth/origin.js` |
| A non-loopback `Host` must be in DSH's `--trusted-host` list, else refused | README "Plain http only on loopback"; `src/mcp/http/gate.js` |
| **The connector has no tunnel feature of its own** | README line 248 |
| Token values are generated only by the connector (`create(label)` for the settings page, `createHosted` for the instance), shown once, stored only as a SHA-256 digest. Off / Delete revoke (generation bump) and return the agent's sessions to the owner | `src/tokens/registry.js`; README "Tokens" |
| The token endpoint has a grant registry (`register(handler)`), a per-address refusal ceiling and the shared failure limiter, tuned for "everyone behind a tunnel shares one address" (security review 2026-12-08 F1) | `src/mcp/oauth/token-endpoint.js` |
| Agent names are unique per connector, case-insensitive; a clashing `pair({name})` still pairs and gets a generated readable name | README "Hand over"; `src/pairs/names.js` |
| The settings page's **New token** shows the value once with Copy/Done, through an owner-only route answered `no-store` | `src/settings-page/routes.js`; `client.js` `NewTokenPanel` |
| No QR code anywhere in the repo | research §3.1 |

---

## 3. MCP exposure: how the phone reaches the connector

### 3.1 Transport decision

**Streamable HTTP, the endpoint that already exists.** Nothing about the transport changes.

- stdio needs the client to spawn the server as a child process: impossible from a phone.
- The legacy HTTP+SSE transport is not offered by the connector (only revision `2026-07-28`), and the Koog/Ktor MCP client the app plans to use speaks Streamable HTTP.
- Events keep their current shape: the app opens `subscriptions/listen` on `dsh-agent://events` while in the foreground and drains with `inbox_poll` / `inbox_ack` after a wake-up.
- The phone sees exactly the tool list any agent sees, contributed `<namespace>.<tool>` tools included, and only the sessions it manages.

### 3.2 The public route (owner's environment)

```mermaid
flowchart LR
  Phone["Fishball phone app<br/>(native, no Origin)"] -- "HTTPS<br/>Host: dsh.areel.org" --> CFA["Cloudflare Access<br/>(service token; §6.2)"]
  CFA --> Tun["cloudflared<br/>(owner-run)"]
  Tun -- "http://127.0.0.1:&lt;DSH port&gt;<br/>Host preserved" --> DSH["Main DSH web listener"]
  DSH --> Conn["dsh-agent-connector<br/>/api/agent/*"]
```

Owner-side requirements (documented in the connector README, checked by the page where possible):

1. A tunnel hostname (for example `dsh.areel.org`) to the **main** DSH's port, with ingress for exactly these paths and nothing else (no `/`, no other `/api`, no approval port — machine clients never use the approval page):
   - `/api/agent/mcp`
   - `/api/agent/oauth/token`
   - `/api/agent/oauth/ticket` (new, §5.3)
   - `/.well-known/oauth-protected-resource/api/agent/mcp`
   - `/.well-known/oauth-authorization-server/api/agent/oauth`
2. The tunnel must **preserve the `Host` header** (no `httpHostHeader` rewrite). The audience check compares `resource` with `https://<Host>/api/agent/mcp`; a rewritten Host makes every token request `invalid_target`.
3. The hostname in DSH's `--trusted-host`.

### 3.3 New setting: **Public MCP URL**

The connector cannot learn its public address from a request (only the owner's tunnel knows it), and the QR must carry it. So:

| Item | Rule |
|---|---|
| Name / place | `publicMcpUrl`, a field on the connector's settings page next to **DSH name** |
| Value | Empty (default) or an absolute `https:` URL whose path is exactly `/api/agent/mcp`, no query, no fragment, no userinfo. The page offers the path when only a host is typed |
| Check shown on the page | The host is (or is not) in DSH's trusted hosts — the same matcher the gate uses (`gate.js` `trustedMatcher`), so the page and the gate cannot disagree. A non-trusted host is saved but marked "DSH will refuse this host: add it with `--trusted-host`", and **Pair phone** stays disabled |
| No probing | The connector does not call its own public URL (no outbound requests, like the DSH name watcher). Reachability is proven by the phone's first request, which the dialog reports (§4) |
| Empty | **Pair phone** is disabled with the reason and a link to the field |

---

## 4. The pairing flow

### 4.1 Owner's view (see the [mockup](<mockup/index.html>))

1. Settings → Connector → **Tokens** card: a new **Pair phone** button beside **New token**.
2. The dialog shows the QR, the host it points to, this DSH's name, and a countdown (5:00). Buttons: **New code**, **Close**.
3. When the phone redeems the ticket, the dialog switches to **"Paired: Fishball Mobile · Pixel 7"** with **Done** and a secondary **Not you? Remove** (deletes the new entry at once).
4. On expiry: "This code expired" and **New code**. Closing the dialog voids an open ticket.
5. The new entry appears in the Tokens list like any other, with a **Phone** tag, and is switched off or deleted the usual way.

Mockup states (captured with browser-skill from [mockup/index.html](<mockup/index.html>); the review bar on top switches states, simulates the phone's scan, skips to expiry, and toggles 中文 and dark):

| State | Screenshot |
|---|---|
| Tokens card with **Pair phone** | [01-tokens-ready.png](<mockup/screens/01-tokens-ready.png>) |
| QR open, countdown | [02-qr-open.png](<mockup/screens/02-qr-open.png>) |
| Phone redeemed → paired, new row highlighted | [03-paired.png](<mockup/screens/03-paired.png>) |
| Expired | [04-expired.png](<mockup/screens/04-expired.png>) |
| No Public MCP URL → button disabled with reason | [05-no-public-url.png](<mockup/screens/05-no-public-url.png>) |
| Host not in `--trusted-host` | [06-host-not-trusted.png](<mockup/screens/06-host-not-trusted.png>) |
| 中文, dark | [07-qr-zh-dark.png](<mockup/screens/07-qr-zh-dark.png>) |

![QR dialog](<mockup/screens/02-qr-open.png>)

### 4.2 Sequence

```mermaid
sequenceDiagram
  autonumber
  participant O as Owner (settings page)
  participant C as Connector (main DSH)
  participant P as Phone app
  O->>C: POST settings route pair-ticket/open (owner-only, same origin)
  C->>C: void any open ticket; mint ticket (32 random bytes); keep digest + expiry in memory
  C-->>O: {qrPayload, expiresAt} (no-store)
  O->>O: draw QR, start countdown
  P->>P: scan → parse v=1, check https + path → "Pair with Studio DSH at dsh.areel.org?"
  P->>P: generate agent id fbm-<random> (kept for life)
  P->>C: POST /api/agent/oauth/ticket {ticket, client_id, device_label} (no Origin; through Access)
  C->>C: look up digest; open + unexpired? consume (one use)
  C->>C: tokens.create("Fishball Mobile · <device_label>") → value; bind client_id as a machine pair, name "Fishball Mobile"
  C-->>P: {client_id, client_secret: dsht_…, mcp_url, access_token, expires_in, scope: agent}
  C-->>O: page state: ticket redeemed → entry key + label
  P->>P: store client_secret in Android Keystore
  P->>C: MCP initialize + sessions_list (Bearer access_token)
  Note over P,C: every hour: client_credentials(client_id, client_secret, resource) at /api/agent/oauth/token
```

---

## 5. The one-time ticket

### 5.1 What the ticket is

- **Value:** `dshq_` + 32 random bytes base64url (prefix distinct from `dsht_` so a ticket pasted where a token belongs, or the reverse, is recognisably wrong and is never matched as a token).
- **Kept:** only `{digest (SHA-256, the connector's one digest), expiresAt, state: open | redeemed | void, redeemed?: {entryKey, label}}`, **in memory only**. A restart voids every ticket; nothing about tickets is ever written to disk or settings.
- **Lifetime:** 5 minutes (feature constant; Q4). **At most one open ticket**: opening a new one voids the previous one.
- **Holds nothing reusable:** after its single redemption, or its expiry, or the dialog closing, the ticket opens nothing. The long-lived credential is created **after** redemption and sent only to the redeemer, never shown on any screen.

### 5.2 The QR payload

```
fishball://pair?v=1&mcp=https%3A%2F%2Fdsh.areel.org%2Fapi%2Fagent%2Fmcp&t=dshq_…&n=Studio%20DSH
```

| Field | Meaning |
|---|---|
| scheme `fishball://pair` | Android/iOS deep link into the app from the system camera. Not an `https` URL on purpose: a camera that opens a browser would put the ticket in browser history |
| `v` | Payload version (`1`); the app refuses versions it does not know |
| `mcp` | The Public MCP URL (§3.3). The ticket endpoint is derived from its origin (`<origin>/api/agent/oauth/ticket`) |
| `t` | The ticket |
| `n` | The DSH name (the same base name the approval page shows), only for the app's "Pair with …?" card. Display text, never trusted |

No Cloudflare Access secret is ever in the QR (see Q2). Expiry is not in the payload; the server is the only judge.

### 5.3 Redemption endpoint

`POST /api/agent/oauth/ticket` on DSH's web listener, `application/x-www-form-urlencoded`, beside the token endpoint and sharing its machinery (gate, body cap, failure limiter, address ceiling, keyed queue). It is **not** an OAuth grant in `grant_types_supported`: its response includes a client secret, which no token response may carry, so it follows the shape of an RFC 7591 client-information response instead (an "initial access token" in RFC 7591 §3 is the closest standard idea: the ticket is exactly that). Not advertised in the metadata, so stock MCP clients never try it.

| Step | Rule |
|---|---|
| Gate | Same as the token endpoint: method, `Host` (trusted), **`Origin` refused**, insecure-listener 503 |
| Form | `ticket` (required), `client_id` (required, agent-id grammar), `device_label` (optional, ≤ 40 code points, display only). Ticket in the query string → 400 (as `client_secret` today) |
| Unknown / expired / used / void ticket | One answer for all: 400 `invalid_grant`, **counted** toward the failure limiter (a ticket guess is a credential guess). Never says which |
| `client_id` already paired to another entry | 400 `invalid_client` (an id is one principal); the ticket stays open so the app can retry with a fresh id |
| Success (atomic, on the registry's serial chain) | Consume the ticket → `tokens.create(label)` with label `Fishball Mobile · <device_label>` (or `Fishball Mobile`) and marked `origin: ticket` → bind `client_id` to the new entry as a **machine** pair (so `client_credentials` works; not page-bound) and request the name **Fishball Mobile** (a clash follows the existing rule: generated readable name; the app can `set_name`) → issue the first access token as `client_credentials` would. If any step fails, the entry is deleted again and the ticket stays **void** (owner opens a new one) |
| Response | 200, `Cache-Control: no-store`: `{client_id, client_secret, mcp_url, access_token, token_type, expires_in, scope}` |
| Logs | `phone paired: <label>` at info. Never the ticket, the secret or the access token |

Why mint a **new entry per phone** instead of reusing one: per-device revocation, a visible row per phone, and the existing "one token serves one agent" rule stays true.

### 5.4 Contract for the phone app (what M-app implements)

1. Parse the QR; refuse unless `v=1`, `mcp` is `https:` with path `/api/agent/mcp`.
2. Confirm with the user: "Pair with <n> at <host>?".
3. Generate `fbm-<random>` once; POST the ticket; on success store `client_secret` in the Keystore and drop the ticket.
4. Use the returned access token; renew with `client_credentials` hourly; send no `Origin`; send the Access headers if configured (§6.2).
5. On 401 `invalid_client` at renewal: the entry was switched off or deleted → show "Unpaired on the computer" and offer to scan again.

---

## 6. Security

### 6.1 Ticket blast radius

| Threat | Exposure | Mitigation |
|---|---|---|
| Someone photographs the QR | Within ≤ 5 min and before the owner's phone redeems it, they can pair **one** device with full manager rights | One use; 5 min; one open ticket; dialog visibly flips to "Paired: <device>" so a stranger's redemption is noticed at once, with **Not you? Remove** one click away; plus Access (§6.2) means a photo alone does not reach the endpoint |
| Ticket guessing | 256-bit value; failures counted by the existing failure limiter and address ceiling | Same limits as token guesses |
| Ticket at rest | None: memory only, digest only | Restart voids |
| Replay after redemption | None | State `redeemed` answers the uniform `invalid_grant` |
| Leaked phone secret later | Full manager rights until revoked | Per-phone entry → **Off** / **Delete** in Tokens (generation bump, live streams end, sessions return to the owner); unchanged revocation path |
| Minting via MCP | — | No MCP tool creates tickets (Q3): a stolen agent token cannot mint further long-lived credentials that survive its own revocation |

### 6.2 Cloudflare Access

Access in front of `dsh.areel.org` keeps scanners away from the OAuth endpoints. The app must present Access credentials, and the pairing QR must not carry a reusable secret, so the Access service token reaches the phone another way (Q2). The connector's own limits (above) are designed to stay safe even without Access; Access is defence in depth.

### 6.3 What does not change

The approval page, the child's `fb.areel.org` edge and its owner token, the hosted Fishball's token, and every existing token are untouched. With **Public MCP URL** empty the connector behaves exactly as today; the ticket route then answers 404.

---

## 7. Components and code touch points (after approval)

| Piece | Where | New / changed |
|---|---|---|
| `publicMcpUrl` setting, validation and trusted-host check | `src/settings/`, `src/settings-page/`, gate's matcher exported | New field |
| Ticket store (memory, one open, expiry, digest) | `src/tickets/` (new folder, own constants) | New |
| Ticket route `/api/agent/oauth/ticket` | `src/mcp/oauth/ticket-endpoint.js`, reusing token-endpoint helpers (body read, form parse, limiter) — shared code extracted, not copied | New + small refactor |
| Entry origin marker `ticket` and machine-pair binding from a route | `src/tokens/registry.js`, `src/pairs/store.js` | Changed (one field, one call path) |
| Owner-only page routes: open / void ticket, state | `src/settings-page/routes.js` | Changed |
| **Pair phone** dialog, QR drawing, **Phone** tag | `client.js` (settings kit components) | New UI |
| Contract rows: path, refusal codes, limits, ticket prefix | `mcp-schema/constants.js` + README (K1 amendment) | Changed |
| README: "Pair a phone", "Reach the connector from a phone" (tunnel paths, Host, trusted host, Access) | connector README | Docs |

### Phases

| Phase | Content | Done when |
|---|---|---|
| P1 | Public MCP URL setting + trusted-host check + README exposure section | Black-box tests; a curl "phone" through a lab tunnel/Host header gets tokens with `client_credentials` |
| P2 | Ticket store + redemption route + pairing binding + contract rows | Black-box tests (expiry boundary, one use, uniform refusal, limiter, rollback); curl redeem → MCP `sessions_list` |
| P3 | Pair phone dialog + QR + Phone tag (en/zh) | UI tests; browser-skill screenshots on a lab instance |
| P4 | End-to-end lab run with the Android emulator once the app side has a scanner | Paired, renewed, revoked |

Each phase: tests by a separate subagent from the requirements, an independent review, a local commit.

---

## 8. Alternatives considered

| Alternative | Why not |
|---|---|
| QR v1: put the `dsht_` token itself in the QR (research §3.2) | A photo of the screen is a permanent credential. The brief asks for a ticket that holds nothing reusable |
| Redeem as a new OAuth grant at `/api/agent/oauth/token` | A token response cannot carry a client secret; the phone would have no way to renew without a refresh token, which machine clients deliberately do not get (R-OA-07) |
| Use the approval page (PKCE + CIMD) from the phone | Needs a hosted CIMD, the approval port in the tunnel, and a browser round trip; page-bound entries refuse `client_credentials`. Heavier for no gain |
| Connector spawns `cloudflared` | See Q1 |
| Phone shows a code, owner confirms on the computer | Stronger against a photographed QR, one more click. Kept as Q4 option B |

---

## 9. Open questions (recommended answer first)

**Decisions pending.** Review round 1 came back with "有问题就发卡片给我": each question below is sent to the owner as its own decision card (Chinese, recommended option first). This table is updated with her answers before any phase starts. Q6 and Q7 were found while re-reading the draft for that review.

| # | Question | Options (recommended first) |
|---|---|---|
| **Q1** | **Where does the public URL come from?** The brief says the connector "already can open a Cloudflare Access tunnel per earlier decision", but staging has no tunnel code (README: "The connector has no tunnel feature of its own") and no local branch adds one. The earlier decision I found (research Q3) is an owner-run hostname + Access | **A** Owner runs the tunnel (`dsh.areel.org`); the connector gets a **Public MCP URL** setting (§3.3). **B** The connector starts and supervises `cloudflared` itself (process supervision, Cloudflare credentials on the computer, a new failure surface). **C** There is a tunnel feature I have not found: point me to the branch/session and I fold it in |
| **Q2** | **How does the phone get past Cloudflare Access without a reusable secret in the QR?** | **A** The owner enters the Access service-token id/secret in the app once (Settings → Connection); the QR stays secret-free. **B** Access *Bypass* on `/api/agent/oauth/ticket` only; the connector holds the Access service token and returns it once in the redemption response (one-scan pairing, but the connector stores a Cloudflare secret). **C** No Access on `/api/agent/*`; rely on the connector's OAuth and limits |
| **Q3** | **Who can create a ticket?** The brief allows "a new connector tool or dialog" | **A** Only the owner-only settings dialog. **B** Also an MCP tool `pair_ticket_create` so desktop Fishball can show the QR in chat (any full-power agent could then mint new long-lived phone credentials that outlive its own revocation) |
| **Q4** | **Ticket policy** | **A** 5 minutes, one open ticket, voided when the dialog closes, no confirm step (owner sees "Paired: <device>" with **Not you? Remove**). **B** As A, plus the owner presses **Confirm** in the dialog before the phone's secret is released (defeats a photographed QR; one more click). **C** 10 minutes |
| **Q5** | **QR encoder** (the repo has no build step and avoids dependencies) | **A** Hand-written byte-mode encoder in the connector (~300 lines, fixed ECC level M, tested against known vectors), drawn as inline SVG. **B** The `qrcode` npm package (MIT; pulls `pngjs`, `dijkstrajs`, `yargs`) |
| **Q6** | **Where does M3 end?** P4 (end-to-end with the emulator) needs the phone app's scanner, which is another milestone | **A** M3 closes after P1–P3, accepted with a curl "phone" through a lab Host/tunnel; P4 moves to the app milestone. **B** M3 includes P4 and stays open until the app can scan |
| **Q7** | **What power does a paired phone get?** The connector has only two levels today: pair-only (before `pair`) and full (`pairs/power.js`). Phone = full manager rights over the sessions it manages | **A** Full power, like every other agent; revoked per phone with Off / Delete. **B** A new restricted level (e.g. read-only) for ticket-born entries: a new scope in the MCP contract and per-tool checks, a larger milestone |

---

## 10. What changes in the repository after approval

- This doc gets the owner's answers; [DESIGN.md](<../../../dsh-fishball/DESIGN.md>) gains a short "Phone pairing" row pointing here (Fishball-side impact: none in code; the phone is a second agent beside the hosted child).
- Connector code and README per §7; `mcp-schema` amendment rows; the connector's `settings-page`, `oauth` and `pairs` suites gain the black-box cases.
