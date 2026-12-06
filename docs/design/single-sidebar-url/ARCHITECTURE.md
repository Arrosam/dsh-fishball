# Single sidebar URL — architecture

Companion to [PLAN.md](PLAN.md). Line references are `staging` 44629d81. Round 3 (2026-12-07): sign-in by the
owner's **fixed token** (Q0), no one-time ticket on the public path; Fishball is only a plugin and takes no part in how the
owner runs or reaches the main DSH (Q8).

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
                                                          url ? url#view&lang            (any page name)
                                                              : loopback ? admission : hostname-refused
```

One value, one offer, one rule. The parent target already receives `set_access_url` today
(`core/src/targets/index.js:168-171`); it does not work only because the connector drops it for hosted entries
(`dsh-connector/src/ui/quick-access.js:85-91`) and the UI ignores a URL on a loopback page
(`ui/src/client/client.shell.js:684-690`). Both go.

The URL may carry the owner's fixed public token: `https://fb.areel.org/?token=<owner token>`. Fishball treats it as an
ordinary Quick access URL (any http(s), no user/password, query allowed); only the edge knows what `?token=` means.

## 2. Components

### Connector (`dsh-agent-connector`)
- `createQuickAccess` keeps **one** `createOfferStore` (`admits: () => true`, `parse: parseAccessUrl`).
- `sidebar(entryKey)`: `offered = (hosted ? isCurrentHosted(entryKey) : true) && pair ? access.of(pair) ?? null : null`;
  `[url, source] = override ▸ [offered, 'agent'] ▸ [null, hosted ? 'local' : 'none']`. Returned fields:
  `{hosted, show, url, source, agentUrl}` (`exposedUrl` gone). `effective()` unchanged (hosted excluded).
- MCP: `set_page_url` removed from K1 `TOOLS`, its handler and both schema copies. `set_access_url` unchanged.
- The `currentHosted` rule now gates which hosted entry's **access** offer the Fishball row uses.

### Connector UI (`ui/src/client/client.shell.js`)
- `frameUrl(pageUrl, view, lang)` (today `remoteFrameUrl`) loses its loopback test: a hosted URL is framed as
  `url#view=…&lang=…` on **every** page name. The admit route is asked only when there is no URL (H3); a non-loopback
  page without a URL keeps `hostname-refused` (H4). `CHILD_UI.loopbackHostnames` has no reader left: removed.
- Everything else in `FishballChildFrame` stays: readiness gate, `frameKey` (generation + URL), `AdmittedFrame` ready
  marker from `new URL(src).origin`, 15 s recovery, Refresh.
- **Open in a new window** (Q7): `FrameChrome` takes an optional `openUrl`; when set, a ghost button next to Refresh calls
  `window.open(openUrl, EMBED_UI.openWindow.name, EMBED_UI.openWindow.features)` (`noopener,noreferrer`). Given for the
  hosted row **only when it frames a URL** (never a one-time admission) and for every quick access row (the external-site
  path: a site that refuses framing still opens top-level with its own first-party sign-in). Copy: `embedOpenWindow`
  "Open in new window" / "在新窗口打开".

### Core (`fishball-core`)
- Settings: `quickAccessUrl` only. `exposure` schema removed; stale stored keys are inert.
- Offers: `offersOf(record)` → `quickAccess` only. `settingsChanged` loses `pageUrl`.
- Routes: `POST api/fishball/exposure/test {url}` kept; the URL check becomes the Quick access rule; the probe requests
  the URL **without its query and fragment**, so the Test never presents a token. `GET api/fishball/exposure` removed.
- Page: Connections → "Sidebar links" card = Quick access URL row + **Test**. Restart check compares
  `trustedHostOf(quickAccessUrl)` with the launch's `trustedHost` (`client.settings.js:806-824`, path swap).

### Instance (`dsh-instance`)
- `--trusted-host`: unchanged owner, new source. The child-side row (`src/child/exposure-target.js`) reads
  `fishball-core`'s `quickAccessUrl` (`EXPOSURE.urlPath`) and reports it on `child-exposure`; the host keeps it in
  `exposure.json` (written owner-only, `writePrivate`); `launch()` passes `trustedAuthority(url)` — the URL's host unless
  loopback (`native-runtime/index.js:333-340`, `exposure.js:88-96`). `validUrl` becomes "http(s), no user/password".

## 3. Frame mode and sign-in for the hosted entry

The hosted entry uses the **trusted frame** (`AdmittedFrame`, `client.shell.js:557-592`), never the quick access frame:

| Attribute | Hosted (H1) | Added agent (A1) |
|---|---|---|
| `sandbox` | none (page needs its own origin for cookies, storage, WebSocket) | `allow-scripts` (opaque origin) |
| `credentialless` | **absent** (would drop the sign-in cookie) | present; fail closed without support |
| `referrerpolicy` | `no-referrer` | `no-referrer` |
| `allow` | `clipboard-write *` | none |
| reveal | only after `{type:'fishball:frame-ready',version:1}` from `new URL(src).origin`; 15 s → recovery | immediate |
| header | Refresh + Open in new window | Open in new window |

**One sign-in path.** The frame's first navigation is `https://fb.areel.org/?token=<owner token>#view=chat&lang=<lang>`
(the fragment is not sent). The follower checks the token (the existing owner admission), redeems a child session and
answers 303 to `/` with the child cookie rewritten to `Path=/; HttpOnly; Secure; SameSite=None; Partitioned; <child's Max-Age>`.
The browser keeps the fragment across a redirect whose `Location` has none, so the page still reads `view`/`lang`.
The cookie is a **CHIPS** cookie: kept in a jar keyed by the top-level site of the main DSH page
(`http://127.0.0.1`, `http://localhost`, `https://areel.org` …), apart from the owner's normal cookies; the frame's
own fetches and WebSocket carry it. Every open, Refresh or language change loads the token URL again (one child session
each, as the local admission does today). A URL without `?token=` works only where that jar already holds a cookie.

## 4. Edge requirements (owner's environment `.runtime/fb-token-only`, not repo code)

Current fb.areel.org: Cloudflare tunnel → nginx → follower → hosted child. Owner token: `?token=` accepted only as the
sole parameter of a **top-level** index load; 303 to `/#view=chat&lang=en`. Child cookie `dsh-auth-…`:
`Path=/; HttpOnly; SameSite=Strict`, nginx adds `Secure`. CSP `frame-ancestors 'self' https://dsh.areel.org`; nginx
403s `Sec-Fetch-Site: cross-site`; `?token=` requests limited to 6/min burst 3 (nginx) and 5/min per IP (Cloudflare rule).

| Blocker today | Change | Risk kept bounded by |
|---|---|---|
| nginx 403 on `Sec-Fetch-Site: cross-site` | `map` on `site:method:mode:dest`: cross-site refused except exactly `cross-site:GET:navigate:iframe` and (implementation, lead decision 2026-12-07, Lax-equivalent so Open in new window can sign in) `cross-site:GET:navigate:document` | cross-site fetch/XHR/POST/WS/nested embeds stay 403; the frame's own requests are same-origin |
| follower: `allowedFetchSites` lacks cross-site; `isOwnerTokenRequest` wants `dest document` | accept cross-site only for `GET` + `navigate` + `iframe` or `document`, never an upgrade; a sign-in not typed in the address bar lands on `/` (keeps the caller's fragment); `isOwnerTokenRequest` also accepts `dest iframe` (site same-site or cross-site); the token stays the sole parameter on an index path | wrong token → 401, nothing reaches parent or child (unchanged); Origin rule unchanged |
| landing `/#view=chat&lang=en` would replace the frame's fragment | for an `iframe` redemption the 303 goes to `/` (no fragment); top-level unchanged | — |
| `SameSite=Strict` cookie not sent / not stored in a cross-site frame | the follower writes the login cookie (frame and top-level alike) as `SameSite=None; Secure; Partitioned`, keeping the child's lifetime. nginx cannot add `Partitioned` (`proxy_cookie_flags` has no such flag, nginx trac #2547) | partition key = top-level site; CSRF fence = the fetch-metadata map + the follower's Origin rule + `frame-ancestors` |
| CSP `frame-ancestors` | `'self' https://dsh.areel.org http://127.0.0.1:* http://localhost:*` (CSP cannot name `[::1]`; open the main DSH as 127.0.0.1 or localhost) | other sites cannot frame it |
| rate limits sized for one top-level visit | nginx token zone 30/min burst 10; owner raises the Cloudflare rule to 30/min per IP | the token is 256-bit: guessing stays hopeless at any such rate |
| browser support | Chrome/Edge ≥ 114, Firefox ≥ 141 keep partitioned cookies even with third-party cookies blocked. Safari: CHIPS withdrawn in 18.5; the frame cannot sign in | Safari: **Open in new window** (top-level: the same token URL signs in first-party) |

A partitioned cookie does not replace an unpartitioned one: every token sign-in also expires the old `SameSite=Strict` cookie; every child `dsh-auth-…` cookie passing the follower is rewritten partitioned.

## 5. Security (owner decision Q0, binding)

Accepted by the owner ("登录用固定的 token，用户自己为自己的安全负责"):
- The Quick access URL, token included, goes to **every DSH Fishball connects to** (`set_access_url`): their connector
  memory and settings page, the main page's DOM (frame `src`), the host's `exposure.json` (owner-only file) and
  Cloudflare (as today). Whoever holds it has full owner access to the public Fishball until the owner rotates the token
  (edge README: replace the token file, restart the follower), then re-enters the URL.

Kept:
- Fishball never parses, logs or echoes the URL's query (offer values are never logged: `quick-access.js:33-58`); the
  Test never sends the query.
- The edge accepts the token only as the sole parameter of a GET navigation of the index (document or iframe), never on a
  WebSocket; the 303 is token-free with `referrer-policy: no-referrer`; the frame has `referrerpolicy=no-referrer`;
  nginx and follower logs are off.
- The child cookie is partitioned: a frame under any other top-level site does not get it.
- Cross-site requests reach the child only as iframe GET navigations; everything else is refused at nginx and by the
  follower's Origin rule.
- An offer is accepted only from the verified current pairing (principal, generation, enabled); withdrawn on revoke.
- Only the `currentHosted()` entry's offer reaches the trusted frame; any other agent's URL stays in the sandboxed
  credentialless frame (there a token URL cannot keep a session: opaque origin, `Origin: null` is refused).
- The one-time loopback admission (no URL, H3) is unchanged and is never opened in a new window.

## 6. Risks

- The hosted row depends on the tunnel even when the owner sits at the machine; a dead tunnel shows "Fishball didn't
  load". Clearing the Quick access URL restores the local admission.
- Token exposure as in §5 (accepted).
- An `http:` non-loopback URL in an `https:` main page is blocked as mixed content (15 s recovery), as today for Override URLs.
- `SameSite=None` relies on Fetch Metadata; browsers without it (Safari < 16.4) lose the Strict fence. Accepted: no
  state-changing GET exists and the Origin rule still applies.
- Each open mints a child session; sessions expire after the child's cookie age.

## 7. A separate cookie jar for embedded pages — what exists (owner requirement 2026-12-07)

DSH here is the Web shell (`dsh web`, 0.2.2-rc.3) in the owner's browser. The browser owns cookies; a page cannot give a
frame a cookie store of its own except through the mechanisms below. DSH also has a **Desktop (Electron) shell** (not
installed here) whose Browser tabs use `<webview>`.

| Mechanism | Separate + persistent? | Fishball (we control fb.areel.org) | External sites we do not control (ChatGPT) | Security | Code |
|---|---|---|---|---|---|
| **(a) CHIPS** `Set-Cookie: …; SameSite=None; Secure; Partitioned` | Yes: one jar per top-level site, normal expiry | **Works** (Chrome/Edge ≥ 114, Firefox ≥ 141; not Safari). The edge sets it; the in-frame sign-in is the fixed token in the URL | **No**: the site must set the attribute, and it refuses framing anyway | moves CSRF fence from SameSite to Fetch Metadata/Origin (§4) | repo ≈ 0; edge ≈ +18 |
| **(b) Proxy on the main DSH** with a server-side jar | Server-side jar | Not needed | **Rejected**: must strip `X-Frame-Options`/CSP and rewrite cookies/URLs; the third-party script then runs in DSH's origin (= DSH's API, including bash); bot checks, Google/Apple sign-in and passkeys break; terms of use | worst | large |
| **(c1) Separate top-level window** (`window.open`) | Yes: the site's first-party cookies in the owner's profile | Works everywhere incl. Safari (Q7 button) | **The path** for them: sign-in persists as in any tab | none new | +6 |
| **(c2) Storage Access API** | Unpartitioned cookie, grant ~30 days, prompt/gesture | Possible Safari path later (fishball-page code, a click in the frame) | No: the embedded site must call it, and it must be framable | prompts the owner | +≈40 |
| **(d) `<iframe credentialless>`** | **No**: fresh jar per document, discarded; Chrome only | Unusable for sign-in (used for A1 rows on purpose) | No | good isolation, no persistence | 0 |
| **(e) DSH host APIs** | Web: Browser tab is a plain iframe, no own jar. Desktop: `dshDesktop.browser.acquire(<string>)` → named partition, **in memory**; `persist:` only by patching app.asar (no) | Web: no gain over (a) | Desktop webview ignores `frame-ancestors`: embeddable with its own jar; persistent only after **upstream DSH** offers `persist:` partitions | webview guest is sandboxed by DSH | needs upstream |

**Recommendation.** Fishball now: (a) with the fixed-token URL, plus (c1) as the Q7 button. External sites: (c1) on Web
(the same button on their quick access rows); (e) on Desktop once DSH persists partitions (ask upstream). Never (b).
Talking to external AIs through their APIs/MCP remains the better integration.
