# Zero-config phone pairing — LAN direct + relay (design)

Status: **architecture approved by the owner** (verbatim: “局域网直连 + 中继一起规划”, “可选局域网或互联网连接”,
hard requirement “用户完全不需要任何配置就能配对手机”). Phase 1 (LAN direct) is implemented on branch
`feat/zero-config-pairing`; Phase 2 (relay) has its connector-side client, the selection and the contract, and
needs a deployed relay service (§7).
Builds on: [README.md](<README.md>) (M3: QR + redemption + supervised Cloudflare tunnel). This document supersedes
its §3.3 gate (“Pair phone is enabled only when the URL is valid, its host is trusted and a credentials file is
set”) and its §5 QR format (v1). Everything else of M3 (phone entries, the token pipeline, revocation by
Off / Delete, the Access tokens page) is reused unchanged.

---

## 1. Goal

Install Fishball → Settings → Connector → **Pair phone** → a QR is shown at once → the phone scans → paired.
No public URL, no tunnel, no `--trusted-host`, no IP address to type or manage — **nothing to configure**.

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
| Cloudflare tunnel + credentials | Same Wi-Fi: none. Other networks: an outbound relay link (§6) |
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
- `<instance id>.fishball.invalid` (the relay’s virtual host, §6; `.invalid` is reserved and never resolves).

Loopback names also pass (the shared gate’s rule); only this computer can dial them.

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
mDNS is **only for re-discovery** after a DHCP change (Android `NsdManager`); the QR never carries a `.local`
name, because Android resolves those inconsistently. An mDNS failure (port 5353 unavailable) is reported in
the state and does not stop the listener.

### 3.6 Firewall caveat (documented, not solvable by the connector)

The first time the connector listens on a LAN port, **macOS or Windows may ask whether to allow incoming
connections** for the DSH program (Node). If the owner **denies** it, the phone’s LAN attempts silently time
out — the computer cannot detect the denial. Remedies, in order:

1. **Automatic** mode: the phone falls back to the relay (§6) by itself;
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
| `id` | The instance id (UUID): names this DSH across address changes; matched against mDNS TXT `id` and the relay |
| `eps` | Comma-separated endpoint list, each `<type>@<address>`: `lan@192.168.1.20:47321` (IPv4:port), `relay@wss://relay.example/fishball` (relay base URL). Types the app does not know are skipped, so later types (e.g. IPv6) need no new version |
| `fp` | base64url SHA-256 of the certificate’s SPKI (§3.2) |
| `code` | One-time pairing code: 128 random bits, base64url; valid **5 minutes**, **single use** (§5) |
| `n` | The DSH name, display only |

Every value is percent-encoded. Which endpoint types are listed depends on the connection mode (§6.3). The QR
**holds no long-lived credential**: a photographed QR is worth nothing after 5 minutes or after the first
exchange.

---

## 5. Pairing exchange

`POST /api/agent/oauth/pair`, `application/x-www-form-urlencoded`, **only on the phone listener** (LAN or relay),
run on the token endpoint’s pipeline (gate, form rules, limits, failure limiter, per-key queue), like M3’s
redemption.

| Step | Rule |
|---|---|
| Form | `client_id` = the phone’s new agent id (`fbm-<random>`, 1–64 of `[A-Za-z0-9_-]`), `code` = the QR’s code |
| No code / no valid id | 400 `invalid_request` / 401 `invalid_client`, not counted |
| Unknown, expired or used code | 400 `invalid_grant`, **counted** by the failure limiter (a guess) |
| id already held by another agent of this DSH | 400 `invalid_grant` (`id-taken`), not counted; the code is put back, still usable. Judged after the code, so only a code holder learns whether an id exists |
| Valid code | The code is used up **at once** (before any await: a race has one winner) and is *in flight* until the exchange settles (the listener stays open; its expiry no longer removes it); a phone token entry **Fishball Mobile** is created (so no entry exists for a QR nobody scanned), the id is bound to it as a machine pair, and an access token is issued exactly as `client_credentials` issues one |
| Success | 200, `no-store`: `access_token`, `token_type`, `expires_in`, `scope`, `client_id`, `name`, `mcp_url`, and **`client_secret`** = the long-term `dsht_` token, returned this once over the pinned TLS |
| A failure after the entry was made | The entry is removed again; 500 |

The settings page follows the code: `state.phone.pairings[]` lists each code as `waiting`, `paired` (with its
`entryKey`) or drops it once expired; the dialog then shows “Paired: <name>” with **Done** / **Not you? Remove**
(unchanged), or “This code has expired”.

**Revocation** is unchanged: the phone entry appears in **Access tokens** with the **Phone** tag; **Off** /
**Delete** end it at once. When no enabled phone entry and no valid code remain, the phone listener, mDNS and
the relay link close.

---

## 6. Phase 2 — relay (internet / other networks)

### 6.1 Why

Across networks both sides are behind NAT: there is no zero-config direct path. A relay that **both sides dial
out to** needs no port forwarding, no public URL and no firewall prompt. A self-hosted relay is preferred over a
Cloudflare *quick* tunnel, whose URL changes on every restart and would break a saved pairing.

### 6.2 End-to-end encryption: the relay is a blind pipe

The relay carries **raw bytes**. The phone runs **TLS with the same pinned key** (§3.2) inside its relay
stream, and the connector feeds the relay stream into the **same phone listener** as a LAN connection. So the
relay sees only ciphertext, cannot impersonate the DSH (no private key), and every rule of §3–§5 (Host rule,
routes, pairing exchange, tokens) applies unchanged. Inside the tunnel the phone sends
`Host: <instance id>.fishball.invalid`.

### 6.3 Connection mode (owner: user-selectable)

Setting `phone.connection` (Advanced → Phone → **Connection**):

| Mode | Phone listener on LAN + mDNS | Relay link | QR `eps` |
|---|---|---|---|
| **Automatic** (default) | yes | yes, when a relay is available | all `lan@…` + `relay@…` |
| **Local network** | yes | no | `lan@…` only |
| **Internet** | **no** (no firewall prompt) | yes | `relay@…` only |

In Automatic the phone tries every LAN endpoint at once and starts the relay after a 2 s head start or as soon
as every LAN attempt failed (whichever first) — so a denied firewall prompt or an off-network phone falls back
by itself. With no usable endpoint for the mode (e.g. Internet with no relay, Local network with no LAN
address), **Pair phone** answers `no-endpoint` and the dialog says why.

### 6.4 Relay protocol (connector side implemented; relay service to be deployed)

All messages on WebSocket (`wss://`), base URL `R` = `phone.relayUrl` or the built-in default
(`RELAY.defaultUrl`, **empty until the Fishball relay is deployed**: until then Automatic means LAN only).

| Step | Who | Message |
|---|---|---|
| 1 | DSH → relay | connect `R/v1/host?id=<instance id>` (control socket) |
| 2 | relay → DSH | text `{"t":"challenge","nonce":"<b64url>"}` |
| 3 | DSH → relay | text `{"t":"hello","spki":"<b64url DER SPKI>","sig":"<b64url ECDSA-SHA256, DER-encoded (ASN.1 SEQUENCE r, s), over the UTF-8 text 'fishball-relay-host-v1:<id>:<nonce>'>"}` |
| 4 | relay | binds `id` → `spki` on first use (TOFU) and refuses another key later; answers `{"t":"ready"}` |
| 5 | phone → relay | connect `R/v1/connect?id=<instance id>` (binary) |
| 6 | relay → DSH | `{"t":"open","stream":"<unguessable id>"}` on the control socket |
| 7 | DSH → relay | connect `R/v1/accept?id=<instance id>&stream=<stream>` (binary); the relay splices it to the phone’s socket |
| 8 | both | the phone’s pinned TLS + HTTP/1.1 run through the splice |

The connector reconnects the control socket with a backoff (1 s doubling to 60 s) while the relay is wanted,
accepts at most 32 streams at once, applies send backpressure (1 MiB per stream) and ends every stream when
the link closes.
Relay-side limits (streams per id, bytes, idle time) belong to the relay service.

---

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
| Relay client (control + accept sockets, TLS splice) | done; unit-tested with a fake WebSocket (no relay service exists yet) | `relay.js` |
| **Relay service** (the server of §6.4) and its default URL | **remaining** | a separate deployable |
| Phone app (contract §8) | remaining (App milestone) | Android repo |
| IPv6 endpoints | not planned for Phase 1 | — |

## 8. Phone-side contract (the Android app implements this)

1. **Scan** `fishball://pair?…`; refuse unless `v=2` and `id`, `fp`, `code` and at least one known `eps` entry
   are present. Show “Pair with <n>?”.
2. **Generate** a new agent id `fbm-<random>` for this pairing.
3. **Connect**: for every `lan@ip:port`, open `https://ip:port` **concurrently**; start each `relay@R` (WebSocket
   `R/v1/connect?id=<id>`, then TLS over it) after a 2 s head start or when every LAN attempt failed. Use the
   first connection whose TLS handshake passes the **pin check**; abandon the others.
4. **Pin**: a custom `X509TrustManager` accepting exactly one key: `base64url(SHA-256(cert.publicKey.encoded)) == fp`;
   **no CA check, no host name check** (`HostnameVerifier` returns true only after the pin passed). Never fall
   back to an unpinned connection.
5. **Host header**: LAN → `ip:port` as dialled; relay → `<id>.fishball.invalid`.
6. **Exchange**: `POST /api/agent/oauth/pair` with `client_id`, `code` (form). On 200 store `client_id`,
   `client_secret`, `id`, `fp`, the `eps` list in the Android Keystore-backed storage; use `access_token`.
7. **MCP**: `POST /api/agent/mcp` with `Authorization: Bearer`; no `Origin` header.
8. **Renew** hourly or on 401: `POST /api/agent/oauth/token` `grant_type=client_credentials`, `client_id`,
   `client_secret`, `resource=https://<host header>/api/agent/mcp` (the endpoint in use).
9. **Re-discovery**: when no saved endpoint answers, `NsdManager.discoverServices("_fishball._tcp", PROTOCOL_DNS_SD)`,
   resolve the service whose TXT `id` equals the saved id, connect to its host:port with the **same pin**, and
   save the new endpoint. If not found (other network), use the saved relay.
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
| Relay operator | Sees ciphertext only; cannot impersonate (no private key); can only drop traffic |
| Stolen phone | **Off** / **Delete** in Access tokens (unchanged) |
| TLS key at rest | In the connector’s DSH storage domain (DSH profile), like the other connector state |

## 10. Open questions for the owner

- **O1** Keep the M3 Cloudflare tunnel card (Advanced → Phone) or remove it now that the QR no longer uses it?
- **O2** Who hosts the relay service and at which URL (the built-in default)?
- **O3** Any enabled phone entry keeps the phone listener open, so after an upgrade an entry made by M3’s
  tunnel flow also opens it at start (and may trigger the firewall prompt without a Pair phone press).
  No M3 phone app was shipped, so such entries exist only in labs; keep, or count only entries made by
  the exchange?
