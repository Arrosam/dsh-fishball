# Single sidebar URL — architecture

Companion to [PLAN.md](PLAN.md). Line references are `staging` 44629d81.

## 1. Data flow (after)

```
hosted child DSH                                  main DSH
fishball-core  quickAccessUrl ──set_access_url──▶ dsh-agent-connector  access offer store (per token entry)
   │ (same value to every target, offer.js)            │  sidebar(entry): Override ▸ access offer ▸ none
   │                                                   │  hosted: only for currentHosted() (hosted/index.js:323)
   ▼                                                   ▼
dsh-instance child row ──child-exposure {exposedUrl}─▶ dsh-instance host: exposure.json ─▶ next launch --trusted-host
(reads fishball-core.quickAccessUrl)                   connector UI snapshot hosted:{show,url}
                                                       └▶ client.shell.js FishballChildFrame:
                                                          url ? trusted frame(url#view&lang) : loopback ? admit : hostname-refused
```

One value, one offer, one rule. The parent target already receives `set_access_url` today
(`core/src/targets/index.js:168-171`); the only reasons it does not work are the connector dropping it for
hosted entries (`dsh-connector/src/ui/quick-access.js:85-91`) and the UI ignoring a URL on a loopback page
(`ui/src/client/client.shell.js:684-690`).

## 2. Components

### Connector (`dsh-agent-connector`)
- `createQuickAccess` keeps **one** `createOfferStore` (`admits: () => true`, `parse: parseAccessUrl`).
- `sidebar(entryKey)`: `offered = (hosted ? isCurrentHosted(entryKey) : true) && pair ? access.of(pair) ?? null : null`;
  `[url, source] = override ▸ [offered, 'agent'] ▸ [null, hosted ? 'local' : 'none']`. Returned fields:
  `{hosted, show, url, source, agentUrl}` (`exposedUrl` gone). `effective()` unchanged (hosted excluded).
- MCP: `set_page_url` removed from K1 `TOOLS`, its handler and both schema copies. `set_access_url` unchanged.
- The `currentHosted` rule now gates which hosted entry's **access** offer the Fishball row uses (the role it
  played for `set_page_url` acceptance); `set_access_url` acceptance itself stays open to any current pairing.

### Connector UI (`ui/src/client/client.shell.js`)
- `remoteFrameUrl(pageUrl, view, lang)`: returns `pageUrl#view=…&lang=…` whenever `pageUrl` is a string
  (the `CHILD_UI.loopbackHostnames` test is removed). Everything else in `FishballChildFrame` stays: readiness
  gate, `frameKey` per URL, `AdmittedFrame` ready marker, 15 s recovery, Refresh.

### Core (`fishball-core`)
- Settings: `quickAccessUrl` only. `exposure` schema removed; stale stored keys are inert.
- Offers: `offersOf(record)` → `quickAccess` only. `settingsChanged` loses `pageUrl`.
- Routes: `POST api/fishball/exposure/test {url}` kept (probe.js unchanged; the URL check becomes
  "absolute http(s), no credentials", the Quick access rule); `GET api/fishball/exposure` removed.
- Page: Connections → "Sidebar links" card = Quick access URL row + **Test**. Restart check compares
  `trustedHostOf(quickAccessUrl)` with the launch's `trustedHost` (`client.settings.js:806-824`, path swap).

### Instance (`dsh-instance`)
- **Who derives `--trusted-host`:** unchanged owner, new source. The child-side row
  (`src/child/exposure-target.js`) reads `fishball-core`'s `quickAccessUrl` (`EXPOSURE.urlPath`) and reports it on
  `child-exposure`; the host keeps it in `exposure.json`; `launch()` passes `trustedAuthority(url)` — the URL's
  `host` unless loopback (`native-runtime/index.js:333-340`, `exposure.js:88-96`). `validUrl` becomes
  "http(s), no user/password" (query allowed: only the authority is used).
- Not needed behind the fb.areel.org follower (it rewrites `Host`/`Origin` to the child's loopback authority);
  needed for a tunnel straight to a fixed `childPort`. Kept for both.
- The main DSH's own `remoteEmbedUrl` relay (`src/host/remote-embed.js`) is a separate opt-in path: untouched.

## 3. Frame mode for the hosted entry

The hosted entry must use the **trusted frame** (`AdmittedFrame`, `client.shell.js:557-592`), never the quick access frame:

| Attribute | Hosted (H1/H2) | Added agent (A1) |
|---|---|---|
| `sandbox` | none (page needs its own origin for cookies, storage, WebSocket) | `allow-scripts` (opaque origin) |
| `credentialless` | **absent** (would drop the sign-in cookie) | present; fail closed without support |
| `referrerpolicy` | `no-referrer` | `no-referrer` |
| `allow` | `clipboard-write *` | none |
| reveal | only after `{type:'fishball:frame-ready',version:1}` from `new URL(src).origin`; 15 s → recovery | immediate |

Sign-in never happens inside the frame: the fb.areel.org follower admits `?token=` only on a top-level
document navigation (`Sec-Fetch-Site` none/same-origin, `Sec-Fetch-Dest` document). The owner signs in once per
browser in a tab; the frame then rides the child's session cookie. The token must **not** be put in the Quick
access URL: that value goes to every connected DSH and is shown in settings.

## 4. Edge requirements (owner's environment, not repo code)

Current fb.areel.org (`.runtime/fb-token-only`): Cloudflare tunnel → nginx `127.0.0.1:13085` → follower →
hosted child. Child cookie `dsh-auth-…`: `Path=/; HttpOnly; SameSite=Strict`, nginx adds `Secure`.
CSP `frame-ancestors 'self' https://dsh.areel.org`; nginx 403s `Sec-Fetch-Site: cross-site`.

### 4a. Main DSH at `https://dsh.areel.org` (H2) — works with today's edge
`dsh.areel.org` and `fb.areel.org` are same-site (`areel.org`): the frame navigation is `same-site` (passes
nginx), `SameSite=Strict` cookies are sent, CSP lists the parent. HTTPS parent + HTTPS frame: no mixed content.

### 4b. Main DSH at `http://127.0.0.1:<port>` (H1) — cross-site; needs Spike S1
| Blocker | Change (recommended) | Risk kept bounded by |
|---|---|---|
| nginx 403 on `Sec-Fetch-Site: cross-site` | allow cross-site only for `GET` + `Sec-Fetch-Mode: navigate` + `Sec-Fetch-Dest: iframe`; everything else stays 403 | fetch/XHR/WS/POST from other sites still refused; follower's Origin check on WS unchanged |
| CSP `frame-ancestors` | add `http://127.0.0.1:<main port> http://localhost:<main port>` | exact ports, not `:*` |
| `SameSite=Strict` cookie not sent in a cross-site frame | `proxy_cookie_flags ~ secure samesite=none` (follower's own check reads the child's Strict answer before nginx rewrites it) | the fetch-metadata rule above is the CSRF fence; follower still requires top-level `?token=` |
| browser third-party cookie policy | Chrome default: allowed. Safari: blocked; Firefox: partitioned (a top-level sign-in is not visible in the frame) | if blocked: open the main DSH via `https://dsh.areel.org` (4a). `Partitioned` + in-frame sign-in is possible but changes the follower's top-level-only token rule — not recommended |

`--trusted-host` is irrelevant behind the follower. A loopback `http:` parent may frame an `https:` page (no mixed content).

## 5. Security invariants kept

- The admit route (one-time ticket) is reached only for a loopback page **without** a URL; a URL is never sent to it
  and a ticket never leaves loopback (`client.shell.js:731-733`, `ui/src/host/routes.js:84-93`).
- An offer is accepted only from the verified current pairing (principal, generation, enabled); withdrawn on revoke;
  never logged or echoed (`quick-access.js:33-58`).
- Only the `currentHosted()` entry's offer can reach the trusted frame; any other agent's URL stays in the
  sandboxed credentialless frame.
- The frame is revealed only on the readiness marker from the URL's own origin.

## 6. Risks

- H1 now depends on the tunnel even when the owner sits at the machine; a dead tunnel shows "Fishball didn't load".
  Clearing the Quick access URL (or a connector Override URL) restores the local admission. This is the owner's choice.
- An `http:` non-loopback URL in an `https:` main page is blocked as mixed content (15 s recovery), as today for Override URLs.
- Every connected non-parent DSH also sees the URL as a sandboxed quick access row that cannot sign in (unchanged).
