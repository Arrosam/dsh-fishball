# Zero-config phone pairing — LAN direct + Cloudflare tunnel (design)

> **Superseded** by docs/design/zero-config-pairing/ARCH.md (branch `design/phone-pairing-token-first`, owner decisions
> D1–D3, 2026-12-11): QR v1 again, token first, tunnel only. The one-time codes, the code exchange, the phone listener
> (LAN + WebSocket tunnel origin) and mDNS described here were removed on branch `feat/phone-pairing-token-first`.

Status: **architecture approved by the owner** (verbatim: “局域网直连 + 中继一起规划”, “可选局域网或互联网连接”,
hard requirement “用户完全不需要任何配置就能配对手机”). Phase 1 (LAN direct) is implemented and live-tested on
branch `feat/zero-config-pairing`. Phase 2 (internet): the owner chose (2026-12-10, verbatim) **“用 Cloudflare
免费隧道”** instead of a self-hosted relay server; the connector side is implemented (§6) and needs the owner's
one-time tunnel setup (§6.6).
Builds on: [README.md](<README.md>) (M3: QR + redemption + supervised Cloudflare tunnel). This document supersedes
its §3.3 gate (“Pair phone is enabled only when the URL is valid, its host is trusted and a credentials file is
set”) and its §5 QR format (v1). Everything else of M3 (phone entries, the token pipeline, revocation by
Off / Delete, the Access tokens page) is reused unchanged.

---

## 1. Goal

Install Fishball → Settings → Connector → **Pair phone** → a QR is shown at once → the phone scans → paired.
No public URL, no tunnel, no `--trusted-host`, no IP address to type or manage — **nothing to configure** on
the same Wi-Fi. Reaching the computer from other networks uses the owner's Cloudflare named tunnel, which is a
one-time setup of the computer (§6.6), never of the pairing.

The owner can choose how the phone connects (**Connection**: Automatic, Local network, Internet). The default,
Automatic, needs no choice at all.

## 2. Why the M3 button was gated, and what changes

M3 reached the phone only through a Cloudflare named tunnel: a public URL, a credentials file and a
`--trusted-host` entry, so **Pair phone** was disabled until all three were set (`phone.ready`). That is the
opposite of zero-config. The new design needs none of them:

| M3 need | Zero-config replacement |
|---|---|
| Public MCP URL | The computer's own LAN addresses, enumerated automatically and put in the QR (§4) |
| `--trusted-host` | A **separate phone listener** that accepts only its own interface addresses (§3.3) |
| Cloudflare tunnel + credentials | Same Wi-Fi: none. Other networks: the owner's Cloudflare named tunnel, carrying the phone's pinned TLS inside a WebSocket (§6); no `--trusted-host`, no public MCP URL |
| HTTPS certificate from a CA | A self-signed certificate made on first use, pinned by its fingerprint in the QR (§3.2) |

**Pair phone is always enabled** (except while a pair request is in flight or the page is read-only). The M3
Phone card (tunnel) stays under Advanced, unchanged and optional; it no longer gates anything (open question O1).

---

## 3. Phase 1 — LAN direct (same Wi-Fi)

### 3.1 The phone listener

A second HTTPS server owned by the connector, **separate from DSH's web listener**:

| Rule | Value |
|---|---|
| Serves | `POST /api/agent/mcp` (MCP), `POST /api/agent/oauth/token` (hourly renewal; **`client_credentials` only**, other grant types are `unsupported_grant_type`), `POST /api/agent/oauth/pair` (the pairing exchange, §5). Every other path: `404`. **The Web GUI, the approval page and every other `/api` route are never on it.** |
| Handlers | The very same route handlers DSH's listener runs (one MCP endpoint, one token pipeline: limits, failure limiter, presence, sessions are shared). Only the Host rule differs (§3.3) |
| Bind | `0.0.0.0` (all IPv4 interfaces) while the connection mode includes the LAN; the port is chosen by the OS on first use and then kept (stored with the identity) so a saved phone keeps finding it; if it is taken later a new one is chosen and stored |
| TLS | Always. Self-signed certificate (§3.2). Also satisfies Android 9+’s ban on cleartext HTTP |
| Connections | At most 32 LAN sockets at once (far above one phone's racing attempts plus its MCP stream) |
| Opens | When **Pair phone** is pressed (the press is the owner’s consent), before the QR is drawn |
| Stays open | While an enabled phone token exists or a pairing code is still valid |
| Closes | When the last phone token is switched off or deleted and no code is pending; on connector unload |

### 3.2 Identity: certificate and fingerprint

Made once, on the first **Pair phone**, and kept in the connector’s own storage domain
(`dsh_connector_phone`, record `identity`): a random **instance id** (UUID), an ECDSA P-256 key pair, a
self-signed X.509 v3 certificate (CN `fishball`, valid until 9999-12-31: the phone pins the key, not the
dates) and the listener port. The certificate is built by the connector itself (a small DER writer over
`node:crypto`), so no new dependency.

**Fingerprint** `fp` = base64url (no padding) of SHA-256 over the certificate’s DER **SubjectPublicKeyInfo**
— on Android exactly `SHA-256(cert.publicKey.encoded)`. The phone trusts **only** this key: no CA, no host
name check. This prevents a LAN man-in-the-middle and needs no certificate installation.

### 3.3 Host rule on the phone listener

DSH’s gate refuses any `Host` that is not loopback, the bind address or a `--trusted-host` entry. On the phone
listener the connector instead accepts, automatically:

- `<each current LAN IPv4>:<listener port>` (exact authority), and
- `<instance id>.fishball.invalid` (the virtual host used inside the tunnel, §6; `.invalid` is reserved and never resolves).

Loopback names also pass (the shared gate’s rule). This is **not** access control: the gate only reads the
`Host` header, which any LAN client can set to `localhost`. The Host rule is a fence against DNS rebinding
(a browser page whose name was re-pointed at this computer sends its own name); access is the bearer token
or the pairing code, over pinned TLS. A request the phone listener marked while its gate is already gone
(the listener just closed) is refused 403, never judged by DSH’s own gate.

The rule applies only to requests that arrived on the phone listener (they are marked by the listener itself,
not by any header a client could forge), so DSH’s own listener keeps its rule. `Origin` is still refused
(a browser cannot use this door, and it also cannot complete a TLS handshake with a self-signed key). The
addresses are re-read every 10 s while the listener is open (Node has no address-change event), so a DHCP
change is followed without a restart. Protection is TLS pinning + the bearer token + the token pipeline’s limits.

### 3.4 Address candidates

All non-internal IPv4 addresses of all interfaces (Wi-Fi, Ethernet, VPN, virtual bridges), in interface
order, deduplicated. The user never sees or manages them; the phone tries **all of them concurrently** and
keeps the first that completes a pinned TLS handshake. IPv6 is not listed (Phase 1 scope).

### 3.5 mDNS re-discovery

While the listener is bound, the connector answers mDNS (RFC 6762/6763) on `224.0.0.251:5353` for:

| Record | Value |
|---|---|
| PTR `_fishball._tcp.local` | `fishball-<instance id>._fishball._tcp.local` |
| SRV | port = listener port, target `fishball-<instance id>.local` |
| TXT | `v=2`, `id=<instance id>` |
| A | each LAN address |

It announces on start and after an address change, answers queries (QU questions and queries from a
port other than 5353 unicast to the asker, others on the group after a random 20–120 ms), and says
goodbye (TTL 0) on close. Known simplifications: every answer lists the A records of all interfaces,
and an address change re-announces the whole service (goodbye, then announce) rather than only its A records.
Only queries from the local link are answered (RFC 6762 §11): the asker's address must be inside the subnet
of one of this computer's non-internal IPv4 interfaces; anything else is ignored, so the responder is no
reflector and tells no off-link asker the instance id or the LAN addresses.
mDNS is **only for re-discovery** after a DHCP change (Android `NsdManager`); the QR never carries a `.local`
name, because Android resolves those inconsistently. An mDNS failure (port 5353 unavailable) is reported in
the state and does not stop the listener.

### 3.6 Firewall caveat (documented, not solvable by the connector)

The first time the connector listens on a LAN port, **macOS or Windows may ask whether to allow incoming
connections** for the DSH program (Node). If the owner **denies** it, the phone’s LAN attempts silently time
out — the computer cannot detect the denial. Remedies, in order:

1. **Automatic** mode: the phone falls back to the Cloudflare tunnel (§6) by itself, when it is set up;
2. allow the program in the OS firewall settings (macOS: System Settings → Network → Firewall → Options;
   Windows: Allow an app through Windows Defender Firewall);
3. choose **Internet**: the listener is then not bound on the LAN at all, so there is no prompt.

The Pair phone tip (info icon) says this in one sentence.

---

## 4. QR format v2

```
fishball://pair?v=2&id=<instance id>&eps=<endpoints>&fp=<fingerprint>&code=<pairing code>&n=<DSH name>
```

| Field | Meaning |
|---|---|
| `v` | `2`. The app refuses versions it does not know (v1 apps were never shipped) |
| `id` | The instance id (UUID): names this DSH across address changes; matched against mDNS TXT `id` and the tunnel origin's `id` |
| `eps` | Comma-separated endpoint list, each `<type>@<address>`: `lan@192.168.1.20:47321` (IPv4:port), `relay@wss://phone.example.com` (WebSocket base URL: the Cloudflare tunnel hostname, §6). Types the app does not know are skipped, so later types (e.g. IPv6) need no new version |
| `fp` | base64url SHA-256 of the certificate’s SPKI (§3.2) |
| `code` | One-time pairing code: 128 random bits, base64url; valid **5 minutes**, **single use** (§5) |
| `n` | The DSH name, display only |

Every value is percent-encoded. Which endpoint types are listed depends on the connection mode (§6.3). The QR
**holds no long-lived credential**: a photographed QR is worth nothing after 5 minutes or after the first
exchange.

---

## 5. Pairing exchange

`POST /api/agent/oauth/pair`, `application/x-www-form-urlencoded`, **only on the phone listener** (LAN or tunnel),
run on the token endpoint’s pipeline (gate, form rules, limits, failure limiter, per-key queue), like M3’s
redemption (whose own public route, `/api/agent/oauth/ticket`, went with QR v1: it is no longer registered
on DSH’s listener nor published through the tunnel; the exchange runs the redemption internally).

| Step | Rule |
|---|---|
| Form | `client_id` = the phone’s new agent id (`fbm-<random>`, 1–64 of `[A-Za-z0-9_-]`), `code` = the QR’s code |
| No code / no valid id | 400 `invalid_request` / 401 `invalid_client`, not counted |
| Unknown, expired or used code | 400 `invalid_grant`, **counted** by the failure limiter (a guess) |
| id already held by another agent of this DSH | 400 `invalid_grant` (`id-taken`), not counted; the entry made for the attempt is removed and the code put back, still usable. Judged by the pair store when it binds the id (the one source of truth, so two exchanges racing for one id get one success and one `id-taken`, never a 500), after the code, so only a code holder learns whether an id exists |
| Valid code | The code is used up **at once** (before any await: a race has one winner) and is *in flight* until the exchange settles (the listener stays open; its expiry no longer removes it); a phone token entry **Fishball Mobile** is created (so no entry exists for a QR nobody scanned), the id is bound to it as a machine pair, and an access token is issued exactly as `client_credentials` issues one |
| Success | 200, `no-store`: `access_token`, `token_type`, `expires_in`, `scope`, `client_id`, `name`, `mcp_url`, and **`client_secret`** = the long-term `dsht_` token, returned this once over the pinned TLS |
| A failure after the entry was made | The entry is removed again; 500 |

The settings page follows the code: `state.phone.pairings[]` lists each code as `waiting`, `paired` (with its
`entryKey`) or drops it once expired; the dialog then shows “Paired: <name>” with **Done** / **Not you? Remove**
(unchanged), or “This code has expired”.

**Revocation** is unchanged: the phone entry appears in **Access tokens** with the **Phone** tag; **Off** /
**Delete** end it at once. When no enabled phone entry and no valid code remain, the phone listener, mDNS and
the tunnel origin and cloudflared close.

---

## 6. Phase 2 — internet through a Cloudflare named tunnel

### 6.1 Owner decision and why a tunnel works here

Across networks both sides are behind NAT: there is no zero-config direct path, so something public must sit in
between. The owner chose (2026-12-10) **“用 Cloudflare 免费隧道”**: Cloudflare operates the public side (free),
so there is no relay server of our own to run. `cloudflared` dials **out** from the computer, so there is still
no port forwarding and no firewall prompt.

### 6.2 Design: the tunnel publishes a loopback WebSocket origin; pinned TLS runs inside it

A plain HTTP Cloudflare tunnel terminates TLS at Cloudflare's edge with Cloudflare's certificate, so the
phone could not pin the connector's key (§3.2) and Cloudflare would see every token and MCP message. Instead
the tunnel carries **only a WebSocket**, and the phone's own TLS runs **inside** it:

```
phone ──wss://<tunnel host>/v1/connect?id=<id>──▶ Cloudflare edge ──▶ cloudflared (on the computer)
      ──http://127.0.0.1:<origin port>──▶ tunnel origin (connector) ──byte stream──▶ phone listener (§3.1)
      [ inside: TLS pinned to fp + HTTP/1.1, Host <id>.fishball.invalid ]
```

| Piece | Rule |
|---|---|
| Tunnel | A Cloudflare **named** tunnel of the owner's (§6.4), run by the connector's existing cloudflared supervisor (M3 README §3.2: backoff, stop on unload, killed at host exit) with a generated config. The owner's `~/.cloudflared/config.yml` is never read or written |
| Ingress | `hostname: <tunnel host>`, `path: ^(/v1/connect)$` → `http://127.0.0.1:<origin port>`; everything else `http_status:404`. (M3's Public MCP URL rule, if set, is a second rule in the same config while the link is wanted, so the entry a pairing creates never changes the plan and restarts cloudflared under the new phone; O1) |
| Tunnel origin | A connector-owned HTTP server on **127.0.0.1 only** (port chosen by the OS; the generated config follows it). Accepts only a WebSocket upgrade (RFC 6455, version 13) of `GET /v1/connect?id=<this instance id>` **without an `Origin` header** and with a valid IP address in `Cf-Connecting-Ip` (set by Cloudflare's edge); anything else: 404 / 400 / 403; at most 32 WebSockets at once (then 503), at most 8 per client address (then 429), an IPv6 address counting as its /64 (one host is handed a whole /64 and could rotate through it). At most 32 not-yet-upgraded connections at once (more are dropped), each dropped after 10 s of silence. No HTTP route is served |
| Stream | Binary (and continuation) frames are one byte stream (message boundaries mean nothing to TLS); ping is answered, close echoed (an unsendable close code is answered 1002); text frames, unknown opcodes, malformed or > 1 MiB frames, a continuation with no message started and a new message inside an unfinished one (RFC 6455 §5.4) close the socket. The origin pings every 30 s so Cloudflare does not drop an idle long-lived MCP stream; a peer from which nothing at all arrived through two pings is dropped at the third. Node has a WebSocket client but no server; the small codec is the connector's own (no new dependency, as for the certificate writer) |
| Hand-off | Each accepted WebSocket carries the phone's own address (`Cf-Connecting-Ip`) as its `remoteAddress`. The phone link runs the TLS over it itself (same key) and feeds the TLS socket, with that address, to an HTTP server with the **same routes and handlers**, so §3.3–§5 (Host rule with `<id>.fishball.invalid`, routes, pairing exchange, tokens) apply unchanged and the per-address limits (failure limiter, refusal ceiling) keep every Internet caller apart: every stream comes from cloudflared on loopback, so without it they would share one address. (Node's TLS server keeps no link from its socket to an injected Duplex, hence the link's own TLS.) A stream lives in 30 s turns, counted in all (a trickle does not extend one): the first from its start, each next from the end of a **successful (2xx)** response — every phone route answers a success only to a caller it authenticated — while a request is being answered its turn waits. Any other answer (404, 401, a refusal) starts no turn, so a caller with no credential holds a stream about 30 s at most however it spends them (re-audit MED-A) |

**What Cloudflare sees:** only ciphertext. It cannot read tokens or MCP traffic and cannot impersonate the
DSH (no private key; the phone pins `fp`). It can drop or delay traffic, and it sees connection metadata
(the phone's IP, timing, sizes).

**Why not the relay-client protocol on top of the tunnel:** the earlier relay design (DSH dials a relay's
control socket, `challenge`/`hello`/`open`/`accept`) existed because both sides had to dial out to a third
server. With a tunnel, Cloudflare delivers each phone connection to the computer directly, so that host-side
protocol is unnecessary and was removed. The **phone side is unchanged**: the endpoint stays
`relay@wss://<host>`, the phone opens `<base>/v1/connect?id=<id>` and runs pinned TLS inside — exactly
the earlier relay contract's phone steps — so the app needs no tunnel-specific code.

### 6.3 Connection mode (owner: user-selectable)

Setting `phone.connection` (Advanced → Phone → **Connection**):

| Mode | Phone listener on LAN + mDNS | Tunnel origin + tunnel rule | QR `eps` |
|---|---|---|---|
| **Automatic** (default) | yes | yes, when the tunnel is set up (below) | all `lan@…` + `relay@wss://<tunnel host>` |
| **Local network** | yes | no (nothing at all: see below) | `lan@…` only |
| **Internet** | **no** (no firewall prompt; the origin is loopback only) | yes | `relay@wss://<tunnel host>` only |

"Set up" means `phone.tunnelHostname` is a valid hostname **and** `phone.tunnelCredentialsFile` is set. In
Automatic the phone tries every LAN endpoint at once and starts the tunnel endpoint after a 2 s head start or
as soon as every LAN attempt failed (whichever first). With no usable endpoint for the mode (Internet with no
tunnel, Local network with no LAN address), **Pair phone** answers `no-endpoint` and the dialog says why. The
tunnel runs while the link is wanted (an enabled phone entry or a valid code) and stops with it. The card's
Internet line follows cloudflared: connecting, connected, or down (retrying); "set up the tunnel first" in
Internet mode when it is not set up.

**Local network publishes nothing through the tunnel** (owner 2026-12-11, audit M2: “彻底关掉，更隐私”): M3’s older
Public MCP URL rule (DSH’s own listener: `/api/agent/mcp`, `/token` and the two metadata documents) runs only in
Automatic and Internet, so an older Public MCP URL and credentials file still in the settings never expose
DSH’s listener while the owner chose Local network.

### 6.4 URL stability: named tunnel, not quick tunnel

| | Quick tunnel (`cloudflared tunnel --url`, `*.trycloudflare.com`) | **Named tunnel** (chosen) |
|---|---|---|
| Account / domain | none | Cloudflare account (free plan) + a domain on Cloudflare (owner: `areel.org`) |
| URL | **random, new on every cloudflared start** (each DSH restart, each supervisor restart after a crash or network loss) | **stable** hostname of the owner's choice |
| Saved pairing over the internet | breaks at the next restart: the phone's saved `relay@` endpoint is stale and there is no stable place to learn the new one (mDNS re-discovery works only on the same LAN) | keeps working indefinitely |
| Cloudflare terms | "no uptime guarantee", for experiments (cloudflared's own banner); rate-limited (a provisioning attempt during this work got HTTP 429) | supported production use, free |

“Cloudflare 免费隧道” is satisfied by both (named tunnels are free too). Only a named tunnel gives a pairing
that survives restarts, so the connector supports **named tunnels only**. Making quick tunnels usable would need
a stable rendezvous to publish the current URL — i.e. a server of our own, which is what the owner ruled out —
or a re-scan after every restart. Consequence: the internet path is not zero-config; it needs the owner's
one-time computer setup below (the LAN path stays zero-config).

### 6.5 Feasibility on the owner's machine (checked read-only, nothing changed)

`cloudflared` 2026.10.7 is installed (`/opt/homebrew/bin`), `~/.cloudflared/cert.pem` exists (logged in), and
two tunnels' credentials exist. `~/.cloudflared/config.yml` runs tunnel `80c1864a…` for `hhh`, `memos-api`,
`ai`, `omlx.areel.org`. **Do not reuse that tunnel**: replicas of one locally-managed tunnel share its traffic,
so a second cloudflared with the connector's config would receive some of those hostnames' requests (and
answer 404). A dedicated tunnel is required.

### 6.6 Owner's one-time setup (not done by the agent)

```sh
cloudflared tunnel create fishball-phone                      # writes ~/.cloudflared/<NEW-UUID>.json; config.yml untouched
cloudflared tunnel route dns fishball-phone phone.areel.org    # CNAME phone.areel.org → <NEW-UUID>.cfargotunnel.com
```

Then in DSH → Settings → Fishball connector → Advanced → Phone: **Tunnel hostname** `phone.areel.org`,
**Tunnel credentials file** `~/.cloudflared/<NEW-UUID>.json`, **Connection** Automatic. Restart the main DSH
once after installing this connector build. Press **Pair phone**: the QR lists `relay@wss://phone.areel.org`
and the card shows "Cloudflare tunnel connected". The connector runs
`cloudflared tunnel --no-autoupdate --config <private temp>/config.yml run <NEW-UUID>` itself. WebSockets must be on for
the zone (dashboard → Network → WebSockets; default on). Undo: clear the two settings, then
`cloudflared tunnel route dns` removal in the dashboard and `cloudflared tunnel delete fishball-phone`.

## 7. Implementation status

| Piece | Status | Where (connector `src/phone/`) |
|---|---|---|
| Pair phone always enabled | done | `client.js` |
| Identity store, self-signed cert, fingerprint | done | `identity.js`, `cert.js` |
| Address enumeration | done | `addresses.js` |
| Phone listener (routes, Host rule, lifecycle) | done | `link.js`, `gate.js` |
| mDNS responder | done | `mdns.js` |
| One-time codes + exchange | done | `codes.js`, `exchange.js` |
| QR v2 | done | `qr.js` |
| Connection mode setting + selection | done | `src/settings`, `link.js`, Phone card |
| Tunnel origin (loopback WebSocket → phone listener) | done; tested with Node's WebSocket client and TLS inside | `tunnel-origin.js` |
| cloudflared supervisor with ingress rules (tunnel origin + M3) | done (M3 supervisor, plan generalised to rules) | `tunnel.js`, `index.js` |
| Tunnel hostname setting | done (replaces the relay URL) | `src/settings`, `public-url.js`, Phone card |
| Self-hosted relay client | **removed** (owner chose Cloudflare) | — |
| The owner's named tunnel + DNS route | **owner's step** (§6.6) | Cloudflare |
| Phone app (contract §8) | remaining (App milestone) | Android repo |
| IPv6 endpoints | not planned for Phase 1 | — |

## 8. Phone-side contract (the Android app implements this)

1. **Scan** `fishball://pair?…`; refuse unless `v=2` and `id`, `fp`, `code` and at least one known `eps` entry
   are present. Show “Pair with <n>?”.
2. **Generate** a new agent id `fbm-<random>` for this pairing.
3. **Connect**: for every `lan@ip:port`, open `https://ip:port` **concurrently**; start each `relay@R` (WebSocket
   `R/v1/connect?id=<id>`, binary messages, **no `Origin` header**, then TLS over it; `R` is the Cloudflare tunnel
   hostname as `wss://<host>`, verified by the normal CA check for the WebSocket itself) after a 2 s head start or when every LAN attempt failed. Use the
   first connection whose TLS handshake passes the **pin check**; abandon the others.
4. **Pin**: a custom `X509TrustManager` accepting exactly one key: `base64url(SHA-256(cert.publicKey.encoded)) == fp`;
   **no CA check, no host name check** (`HostnameVerifier` returns true only after the pin passed). Never fall
   back to an unpinned connection.
5. **Host header**: LAN → `ip:port` as dialled; `relay@` (tunnel) → `<id>.fishball.invalid`.
6. **Exchange**: `POST /api/agent/oauth/pair` with `client_id`, `code` (form). On 200 store `client_id`,
   `client_secret`, `id`, `fp`, the `eps` list in the Android Keystore-backed storage; use `access_token`.
7. **MCP**: `POST /api/agent/mcp` with `Authorization: Bearer`; no `Origin` header.
8. **Renew** hourly or on 401: `POST /api/agent/oauth/token` `grant_type=client_credentials`, `client_id`,
   `client_secret`, `resource=https://<host header>/api/agent/mcp` (the endpoint in use).
9. **Re-discovery**: when no saved endpoint answers, `NsdManager.discoverServices("_fishball._tcp", PROTOCOL_DNS_SD)`,
   resolve the service whose TXT `id` equals the saved id, connect to its host:port with the **same pin**, and
   save the new endpoint. If not found (other network), use the saved `relay@` endpoint (stable: a named tunnel, §6.4).
10. **Unpaired**: `invalid_client` at renewal = the owner switched the token off or deleted it → “Unpaired on the
    computer”, offer to scan again.

## 9. Security summary

| Threat | Mitigation |
|---|---|
| Photographed QR | Holds only a 5-minute single-use code; the long-term token travels once over pinned TLS |
| LAN MITM / spoofed DSH | Key pinning on `fp`; mDNS answers are only hints (the pin is still checked) |
| Web GUI exposure on the LAN | Separate listener with an exact route list; GUI never served |
| Browser / DNS rebinding | Self-signed key (browser cannot handshake), `Origin` refused, exact Host rule |
| Code guessing | 128-bit code, failure limiter + address ceiling of the token pipeline |
| Cloudflare (tunnel) | Sees ciphertext and connection metadata only; cannot impersonate (no private key, phone pins `fp`); can only drop traffic |
| Tunnel origin abuse | Loopback only; only `/v1/connect` with this instance id (not a secret: it is in the QR and mDNS TXT); `Origin` refused (no browser); it yields only a TLS stream into the phone listener. Each stream keeps the caller's own address (`Cf-Connecting-Ip`), so a stranger's guesses never use up the phone's per-address limits; silent or dead sockets are dropped (pre-upgrade 10 s, WebSocket two unanswered pings, a stream that earns no successful answer within its 30 s turn), plain connections capped at 32, WebSockets at 8 per address (IPv6: per /64) |
| Same Wi-Fi mode | Nothing is published through the tunnel, not even M3's older Public MCP URL rule (owner 2026-12-11, audit M2) |
| Which credentials the phone listener accepts | **Owner decision 2026-12-11 (audit M3: “保持现状”)**: the phone listener runs the full MCP endpoint and `client_credentials` renewal and accepts **any** valid credential of this DSH, not only phone entries. Deliberate, not an oversight: the routes are the very handlers DSH's listener runs (one pipeline, one set of limits), a token is the same power whichever door it uses, and the listener adds reachability (LAN / tunnel), not power. The weighing: a stolen non-phone token becomes usable from the LAN or the tunnel, not only on this computer; it is accepted because every token is revocable (Off / Delete) and the door is TLS-pinned, Origin-refused and limited like DSH's own |
| Stolen phone | **Off** / **Delete** in Access tokens (unchanged) |
| TLS key at rest | In the connector’s DSH storage domain (DSH profile), like the other connector state |

## 10. Open questions for the owner

- **O1** Keep the M3 Cloudflare tunnel card (Advanced → Phone) or remove it now that the QR no longer uses it?
- **O2** ~~Who hosts the relay service~~ — resolved 2026-12-10: the owner's Cloudflare named tunnel (§6). Remaining
  choice: the hostname (suggested `phone.areel.org`) and running the two commands of §6.6.
- **O4** Fishball is public: other users need their own Cloudflare account + domain for the internet path
  (the LAN path stays zero-config). Acceptable, or is a hosted rendezvous wanted later for users without a domain?
- **O3** Any enabled phone entry keeps the phone listener open, so after an upgrade an entry made by M3’s
  tunnel flow also opens it at start (and may trigger the firewall prompt without a Pair phone press).
  No M3 phone app was shipped, so such entries exist only in labs; keep, or count only entries made by
  the exchange?
