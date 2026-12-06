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
                                                          loopback ? (url ? admit rebased onto url : admit)
                                                                   : (url ? url#view&lang : hostname-refused)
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
- Loopback page: `useAdmission` as today (one ticket per open, Refresh, language change). With a hosted URL the
  answer's path + query + fragment are rebased onto that URL (its base path kept): `https://fb.areel.org/api/dsh-instance/admit?ticket=…`.
  Without a URL the answer is used as is (H3).
- Non-loopback page: `url#view=…&lang=…`, the admit route never asked (H2); no URL → hostname-refused (H4).
- Everything else in `FishballChildFrame` stays: readiness gate, `frameKey`, `AdmittedFrame` ready marker from
  `new URL(src).origin` (now the public origin for H1), 15 s recovery, Refresh.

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

Two sign-in paths, both ending in the same child cookie, written by the follower as
`Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=<child's>` (a CHIPS cookie: the browser keeps it in a jar
keyed by the **top-level site** of the main DSH page, apart from the owner's normal cookies):
- **H1, loopback page — in-frame, automatic.** The frame's first navigation is the public admission
  `<url>/api/dsh-instance/admit?ticket=…`. The follower redeems the ticket at the child and answers 303 to the landing
  with the partitioned cookie. Jar: `http://127.0.0.1` (or `http://localhost`), any port.
- **H2 — top-level `?token=` once per browser (30 days), unchanged rule.** Jar: `https://areel.org`, which is also the
  jar of a frame under `https://dsh.areel.org` (same site), so the top-level sign-in reaches the frame.
The owner token is still only accepted top-level. Neither the token nor a ticket goes into the Quick access URL: that
value goes to every connected DSH and is shown in settings.

## 4. Edge requirements (owner's environment, not repo code)

Current fb.areel.org (`.runtime/fb-token-only`): Cloudflare tunnel → nginx `127.0.0.1:13085` → follower →
hosted child. Child cookie `dsh-auth-…`: `Path=/; HttpOnly; SameSite=Strict`, nginx adds `Secure`.
CSP `frame-ancestors 'self' https://dsh.areel.org`; nginx 403s `Sec-Fetch-Site: cross-site`.

### 4a. Main DSH at `https://dsh.areel.org` (H2) — works with today's edge
`dsh.areel.org` and `fb.areel.org` are same-site (`areel.org`): the frame navigation is `same-site` (passes
nginx), `SameSite=Strict` cookies are sent, CSP lists the parent. HTTPS parent + HTTPS frame: no mixed content.

### 4b. Main DSH at `http://127.0.0.1:<port>` (H1) — cross-site; edge change, Spikes S1a–c
| Blocker today | Change | Risk kept bounded by |
|---|---|---|
| nginx 403 on `Sec-Fetch-Site: cross-site` | `map` on `site:method:mode:dest`: cross-site refused except exactly `cross-site:GET:navigate:iframe` (the redirect after the ticket is the same shape) | cross-site fetch/XHR/POST/WS/top-level stay 403; the frame's own requests are same-origin |
| follower `allowedFetchSites` lacks cross-site; refuses `?ticket=` and `/api/dsh-instance/admit` publicly | accept `GET /api/dsh-instance/admit?ticket=<t>` only as a navigation (`mode navigate`, `dest iframe`/`document`), `ticket` the sole parameter, never on an upgrade; forward with `Host` = the ticket's own `aud` when it is a loopback name with the target's port (so localhost/[::1] pages work; the child still checks signature, generation, audience, expiry, single use); reuse `admit()`'s target checks and `loginCookie()` | the ticket is 30 s, single-use, signed by the child; logs off; `referrer-policy: no-referrer` on the 303 |
| `SameSite=Strict` cookie not sent / not stored in a cross-site frame | the follower writes the login cookie (ticket and token admission alike) as `SameSite=None; Secure; Partitioned`. nginx cannot add `Partitioned` (`proxy_cookie_flags` has no such flag, nginx trac #2547), so the follower does | partition key = top-level site; CSRF fence = the fetch-metadata map + the follower's Origin rule + `frame-ancestors` |
| CSP `frame-ancestors` | add `http://127.0.0.1:<main> http://localhost:<main> http://[::1]:<main>` (Q8: `:*` only if the port is not fixed) | other local pages cannot render it |
| browser support | Chrome/Edge ≥ 114 and Firefox ≥ 141 keep partitioned cookies even with third-party cookies blocked. Safari: CHIPS shipped in 18.4 and was withdrawn in 18.5; Safari blocks the cookie (S1a re-checks) | Safari: Q7's "Open in a new window", or the main DSH at `https://dsh.areel.org` (4a) |

`--trusted-host` is irrelevant behind the follower. A loopback `http:` parent may frame an `https:` page (no mixed content).
Existing `SameSite=Strict` cookies stay valid top-level; they are replaced at the next sign-in.

## 5. Security invariants kept

- The admit route (one-time ticket) is reached only from a loopback page (`ui/src/host/routes.js:84-93`, unchanged); a URL is
  never sent to it. **Changed (Q0):** with a hosted URL the ticket travels from that page to the URL's own origin (HTTPS,
  30 s, single-use, generation + audience bound) instead of the loopback child. It is never put in a setting, an offer, a
  log or a Referer.
- The child cookie is partitioned: a frame under any other top-level site (or a top-level visit for H1's jar) does not get it.
- Cross-site requests reach the child only as iframe GET navigations; everything else is refused at nginx and by the
  follower's Origin rule.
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
- `SameSite=None` relies on Fetch Metadata; browsers without it (Safari < 16.4) lose the Strict fence. Accepted: no
  state-changing GET exists and the Origin rule still applies.
- Each H1 open mints a child session (as H3 does today); sessions expire after the child's cookie age.

## 7. A separate cookie jar for embedded pages — what exists (owner requirement 2026-12-07)

DSH here is the Web shell (`dsh web`, 0.2.2-rc.3) in the owner's browser. The browser owns cookies; a page cannot give a
frame a cookie store of its own except through the mechanisms below. DSH also has a **Desktop (Electron) shell** (not
installed here) whose Browser tabs use `<webview>`.

| Mechanism | Separate + persistent? | Fishball (we control fb.areel.org) | External sites we do not control (ChatGPT) | Security | Code |
|---|---|---|---|---|---|
| **(a) CHIPS** `Set-Cookie: …; SameSite=None; Secure; Partitioned` | Yes: one jar per top-level site, normal expiry | **Works** (Chrome/Edge ≥ 114, Firefox ≥ 141; not Safari). Needs the edge to set it and an in-frame sign-in → H1 ticket | **No**: the site must set the attribute, and it refuses framing anyway | moves CSRF fence from SameSite to Fetch Metadata/Origin (§4b) | repo +6; edge ≈ +45 |
| **(b) Same-site proxy on the main DSH** with a server-side jar | Server-side jar; DSH holds the session | Exists for the local child as opt-in `remoteEmbedUrl` relay (`dsh-instance/src/host/remote-embed.js`): child cookie in memory only, page shares the **main DSH origin** (trust boundary in its README). Pointless for a public target: it routes back to the same local child | **Rejected**: must strip `X-Frame-Options`/CSP and rewrite cookies/URLs; the third-party script then runs in DSH's origin (= DSH's API, including bash); Cloudflare bot checks, Google/Apple sign-in and passkeys (RP ID) break; a server-held ChatGPT session; terms of use | worst | large |
| **(c1) Separate top-level window/tab** (`window.open(url, 'dsh-agent-<key>')`) | Yes: the site's first-party cookies in the owner's profile | Works everywhere incl. Safari (Q7 link); not inside the sidebar | **The fallback** for all of them; sign-in persists as in any tab | none new | +8 |
| **(c2) Storage Access API** `document.requestStorageAccess()` | Unpartitioned cookie, grant ~30 days, prompt/gesture | Possible Safari path later: needs fishball-page code, a click in the frame and a prior top-level visit | No: the embedded site must call it, and it must be framable | prompts the owner | +≈40 (page) |
| **(d) `<iframe credentialless>`** | **No**: fresh jar per document, discarded; Chrome only | Unusable for sign-in (already used for A1 rows on purpose) | No | good isolation, no persistence | 0 |
| **(e) DSH host APIs** | Web: Browser tab is a plain iframe (`ctx.sidebarRight.openTab('browser', {params:{url}})`), no own jar. Desktop: `dshDesktop.browser.acquire(<string>)` → named partition, **in memory** (lost on restart); `persist:` only by patching app.asar (no) | Web: no gain over (a) | Desktop webview ignores `frame-ancestors`: ChatGPT can be embedded with its own jar; persistent only after **upstream DSH** offers `persist:` partitions for plugin leases | webview guest is sandboxed by DSH | needs upstream |

**Recommendation.** Fishball now: (a), signed in by the H1 ticket. External sites: (c1) on Web — an "open mode: window" for
agents whose page refuses framing (separate plan, reuses Q7's link); (e) on Desktop once DSH persists partitions (ask
upstream). Never (b) for third-party sites. Talking to external AIs through their APIs/MCP remains the better integration.
